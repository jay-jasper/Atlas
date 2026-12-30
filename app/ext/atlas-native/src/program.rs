//! 工具自带的本地程序：运行一次拿结果，或者一直开着、一行行说话。
//! 程序放在包里的 `bin/<系统>-<架构>/`，脚本放 `bin/any/`。

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        LazyLock, Mutex, MutexGuard,
        atomic::{AtomicU32, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::tools::{calls::Reply, package, runner, store::Source, with_store};

#[cfg_attr(windows, path = "win/child.rs")]
#[cfg_attr(target_os = "macos", path = "child_mac.rs")]
pub mod child;
#[cfg(target_os = "macos")]
pub use child::allow_more_files;
use child::{Group, end};

/// 一次运行最多收这么多输出。
const LIMIT: u64 = 32 << 20;
/// 没写时限的，最多跑这么久。
const LONGEST: u64 = 10 * 60;
/// 一个工具同时最多开几个。
const MOST: usize = 8;

#[derive(Deserialize)]
struct Wanted {
    name: String,
    #[serde(default)]
    args: Vec<String>,
    /// 从标准输入给它的文字。
    #[serde(default)]
    input: Option<String>,
    /// 最多等几秒。
    #[serde(default)]
    seconds: Option<u64>,
}

struct Running {
    tool: String,
    group: Group,
    #[cfg_attr(windows, expect(dead_code, reason = "见 `memory`"))]
    pid: u32,
    input: Option<ChildStdin>,
}

static RUNNING: LazyLock<Mutex<HashMap<u32, Running>>> = LazyLock::new(Mutex::default);
static NEXT: AtomicU32 = AtomicU32::new(1);

fn running() -> MutexGuard<'static, HashMap<u32, Running>> {
    RUNNING.lock().unwrap_or_else(|e| e.into_inner())
}

/// 程序在哪。名字只能是文件名，不能带路径。
fn locate(folder: &Path, name: &str) -> Result<PathBuf, String> {
    let ok = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
    if name.is_empty() || name.starts_with('.') || !name.chars().all(ok) {
        return Err("program:name".into());
    }
    let places = [package::platform(), "any".into()];
    let ends: &[&str] = if cfg!(windows) { &[".exe", ".cmd"] } else { &[""] };
    let files = places.iter().flat_map(|place| ends.iter().map(move |end| folder.join("bin").join(place).join(format!("{name}{end}"))));
    files.into_iter().find(|file| file.is_file()).ok_or_else(|| "program:missing".into())
}

fn spawn(tool: &str, folder: &Path, data: &Path, wanted: &Wanted) -> Result<Child, String> {
    let file = locate(folder, &wanted.name)?;
    std::fs::create_dir_all(data).map_err(|e| e.to_string())?;
    let mut command = Command::new(&file);
    command.args(&wanted.args).current_dir(data).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).env_clear();
    for name in child::KEEP {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command.env("ATLAS_DATA", data).env("ATLAS_LANGUAGE", runner::language(tool));
    // shortcut: 只看是不是官方工具；有了正式证书以后，还要查程序的签名和 Atlas 一致
    child::prepare(&mut command, with_store(|store| store.get(tool).map(|t| t.source)) == Ok(Some(Source::Official)))?;
    command.spawn().map_err(|e| format!("program:{e}"))
}

/// 记下来，工具停了要一起停。
fn keep(tool: &str, child: &mut Child) -> Result<u32, String> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let mut all = running();
    if all.values().filter(|r| r.tool == tool).count() >= MOST {
        _ = child.kill();
        return Err("program:tooMany".into());
    }
    all.insert(id, Running { tool: tool.to_owned(), group: Group::of(child), pid: child.id(), input: child.stdin.take() });
    Ok(id)
}

fn text(from: impl Read) -> String {
    let mut bytes = vec![];
    _ = from.take(LIMIT).read_to_end(&mut bytes);
    String::from_utf8_lossy(&bytes).into_owned()
}

/// 跑一次，等它做完。
fn once(tool: &str, folder: &Path, data: &Path, wanted: &Wanted) -> Result<Value, String> {
    let mut child = spawn(tool, folder, data, wanted)?;
    let (out, err) = (child.stdout.take().ok_or("program")?, child.stderr.take().ok_or("program")?);
    let id = keep(tool, &mut child)?;
    let input = running().get_mut(&id).and_then(|r| r.input.take());
    let given = wanted.input.clone().unwrap_or_default();
    // 三头分开，哪头先满都不会互相等死
    thread::spawn(move || input.map(|mut to| to.write_all(given.as_bytes())));
    let err = thread::spawn(move || text(err));
    let group = running().get(&id).map(|r| r.group.clone());
    let (done, wait) = std::sync::mpsc::channel::<()>();
    let limit = Duration::from_secs(wanted.seconds.unwrap_or(LONGEST).clamp(1, 24 * 3600));
    let clock = thread::spawn(move || {
        let late = wait.recv_timeout(limit) == Err(std::sync::mpsc::RecvTimeoutError::Timeout);
        if late {
            _ = group.as_ref().map(end);
        }
        late
    });
    let out = text(out);
    let status = child.wait().map_err(|e| e.to_string());
    drop(done);
    running().remove(&id);
    if clock.join().unwrap_or(false) {
        return Err("program:slow".into());
    }
    Ok(json!({ "code": status?.code().unwrap_or(-1), "out": out, "err": err.join().unwrap_or_default() }))
}

/// 一直开着。它每写一行，就告诉工具。
fn stay(tool: &str, folder: &Path, data: &Path, wanted: &Wanted) -> Result<Value, String> {
    let mut child = spawn(tool, folder, data, wanted)?;
    let (out, err) = (child.stdout.take().ok_or("program")?, child.stderr.take().ok_or("program")?);
    let id = keep(tool, &mut child)?;
    if let Some(text) = &wanted.input {
        write(tool, id, text);
    }
    let errors = thread::spawn(move || text(err));
    let tool = tool.to_owned();
    thread::spawn(move || {
        let started = Instant::now();
        for line in BufReader::new(out).split(b'\n').map_while(Result::ok) {
            // 工具停了就不再说，不然又把它叫起来
            if running().contains_key(&id) {
                runner::send(tool.clone(), "program.line".into(), json!({ "id": id, "line": String::from_utf8_lossy(&line) }));
            }
        }
        let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(-1);
        // 自己停的不用再说
        if running().remove(&id).is_some() {
            let err = errors.join().unwrap_or_default();
            runner::send(tool, "program.end".into(), json!({ "id": id, "code": code, "err": err, "seconds": started.elapsed().as_secs_f64() }));
        }
    });
    Ok(json!(id))
}

fn write(tool: &str, id: u32, text: &str) -> bool {
    let mut all = running();
    let input = all.get_mut(&id).filter(|r| r.tool == tool).and_then(|r| r.input.as_mut());
    input.is_some_and(|to| to.write_all(text.as_bytes()).and_then(|()| to.flush()).is_ok())
}

pub fn call(tool: &str, folder: &Path, data: &Path, name: &str, body: Value, reply: Reply) {
    let id = body["id"].as_u64().unwrap_or_default() as u32;
    match name {
        "program.write" => reply(Ok(json!(write(tool, id, body["text"].as_str().unwrap_or_default())))),
        "program.stop" => {
            let mut all = running();
            let mine = all.get(&id).is_some_and(|r| r.tool == tool);
            if let Some(found) = mine.then(|| all.remove(&id)).flatten() {
                end(&found.group);
            }
            reply(Ok(json!(mine)));
        }
        _ => {
            let wanted: Wanted = match serde_json::from_value(body) {
                Ok(wanted) => wanted,
                Err(error) => return reply(Err(error.to_string())),
            };
            if name == "program.start" {
                return reply(stay(tool, folder, data, &wanted));
            }
            let (tool, folder, data) = (tool.to_owned(), folder.to_owned(), data.to_owned());
            thread::spawn(move || reply(once(&tool, &folder, &data, &wanted)));
        }
    }
}

/// 还有程序在跑，工具就不算空闲。
pub fn busy(tool: &str) -> bool {
    running().values().any(|r| r.tool == tool)
}

/// 每个工具自己的程序一共占多少内存，字节。
#[cfg(target_os = "macos")]
pub fn memory() -> HashMap<String, u64> {
    /// 系统的 `rusage_info_v0`。
    #[repr(C)]
    #[derive(Default)]
    struct Usage {
        id: [u8; 16],
        before: [u64; 7],
        footprint: u64,
        times: [u64; 2],
    }
    unsafe extern "C" {
        fn proc_pid_rusage(pid: i32, flavor: i32, out: *mut Usage) -> i32;
    }
    let mut found = HashMap::new();
    for one in running().values() {
        let mut usage = Usage::default();
        // SAFETY: 第 0 版写进去的正好是 `Usage` 这么大
        if unsafe { proc_pid_rusage(one.pid as i32, 0, &mut usage) } == 0 {
            *found.entry(one.tool.clone()).or_default() += usage.footprint;
        }
    }
    found
}
#[cfg(not(target_os = "macos"))]
pub fn memory() -> HashMap<String, u64> {
    HashMap::new() // shortcut: Windows 上不显示，要显示时读 `GetProcessMemoryInfo`
}

/// 工具停了，或者收回了权限。
pub fn forget(tool: &str) {
    for (_, gone) in running().extract_if(|_, r| r.tool == tool) {
        end(&gone.group);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn tool(name: &str, script: &str) -> PathBuf {
        let folder = crate::data::tests::temp(name);
        let bin = folder.join("bin/any");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("run"), format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(bin.join("run"), std::fs::Permissions::from_mode(0o755)).unwrap();
        folder
    }
    fn wanted(name: &str, input: Option<&str>, seconds: u64) -> Wanted {
        Wanted { name: name.into(), args: vec!["a b".into()], input: input.map(Into::into), seconds: Some(seconds) }
    }

    #[test]
    fn runs_once_with_input_and_a_clean_environment() {
        let folder = tool("program-once", "cat; echo \"[$1]\"; echo oops >&2; echo $CARGO_MANIFEST_DIR; exit 3");
        let big = "字".repeat(100_000);
        let done = once("a.once", &folder, &folder.join("data"), &wanted("run", Some(&big), 20)).unwrap();
        assert_eq!((done["code"].as_i64(), done["err"].as_str()), (Some(3), Some("oops\n")));
        assert_eq!(done["out"].as_str().unwrap(), format!("{big}[a b]\n\n"));
        std::fs::remove_dir_all(folder).unwrap();
    }

    /// 不是官方的程序走单独那条路，环境、参数、输入输出都要一样。苹果收走那个接口时，这里会先坏。
    #[test]
    fn others_run_on_their_own_name() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "echo \"$A $0\"; pwd", "b c"]).env_clear().env("A", "一").current_dir("/usr").stdout(Stdio::piped());
        child::disclaim(&mut command).unwrap();
        assert_eq!(String::from_utf8(command.output().unwrap().stdout).unwrap(), "一 b c\n/usr\n");
        let mut missing = Command::new("/nope");
        child::disclaim(&mut missing).unwrap();
        assert!(missing.spawn().is_err());
    }

    #[test]
    fn stops_what_takes_too_long_and_everything_it_started() {
        let folder = tool("program-slow", "sleep 30 & wait");
        let start = Instant::now();
        assert_eq!(once("a.slow", &folder, &folder.join("data"), &wanted("run", None, 1)).unwrap_err(), "program:slow");
        assert!(start.elapsed() < Duration::from_secs(5));
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_runs_files_inside_the_package() {
        let folder = tool("program-names", "true");
        for name in ["", "../run", "/bin/sh", "a/b", ".hidden", "nope"] {
            assert!(locate(&folder, name).is_err(), "{name}");
        }
        assert!(locate(&folder, "run").is_ok());
        std::fs::remove_dir_all(folder).unwrap();
    }
}
