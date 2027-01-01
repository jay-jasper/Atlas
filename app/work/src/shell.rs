//! 跑命令和脚本。工具只能跑清单里写死的命令（Atlas 已经把参数填好、核对过），或者用户自己的脚本。

use std::{
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::name_of;

use crate::{Done, Trouble, Work, place::{Roots, home}};

/// 收着的输出最多这么多，再多的扔掉，免得一个停不下来的命令把内存占满。
const MOST: usize = 16 << 20;
/// 脚本再大多半选错了。
const SCRIPT: u64 = 2 << 20;

/// 从图形界面打开的应用拿不到终端里的 PATH，装在这些地方的命令要自己找。
fn folders() -> Vec<PathBuf> {
    let home = home();
    let mut all: Vec<PathBuf> = if cfg!(windows) { vec![] } else {
        ["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from).into_iter().chain([".local/bin", "bin", ".cargo/bin"].map(|one| home.join(one))).chain(["/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from)).collect()
    };
    all.extend(std::env::var_os("PATH").iter().flat_map(std::env::split_paths).filter(|one| one.is_absolute()).filter(|one| !all.contains(one)).collect::<Vec<_>>());
    all
}
/// 一个命令装在哪；没装是 `None`。
pub fn find(name: &str) -> Option<PathBuf> {
    if Path::new(name).is_absolute() {
        let ends = if cfg!(windows) { [".exe", ""] } else { ["", ""] };
        return ends.iter().map(|end| PathBuf::from(format!("{name}{end}"))).find(|path| path.is_file());
    }
    let ends: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    folders().iter().flat_map(|folder| ends.iter().map(move |end| folder.join(format!("{name}{end}")))).find(|path| path.is_file())
}

/// 第一行写了用什么跑就用它，没写就看扩展名。返回程序和前面几个参数。
fn runner(end: &str, text: &str) -> Result<Vec<String>, Trouble> {
    if let Some(line) = text.strip_prefix("#!") {
        let mut parts: Vec<String> = line.lines().next().unwrap_or("").split_whitespace().map(str::to_owned).collect();
        let first = parts.first().cloned().ok_or_else(|| Trouble("failed:firstLine".into()))?;
        let name = name_of(Path::new(&first));
        if name == "env" {
            parts.remove(0);
            parts.retain(|part| part != "-S");
        } else if cfg!(windows) || !Path::new(&first).exists() {
            parts[0] = name; // 写的位置没有，就按名字找
        }
        return if parts.is_empty() { Err(Trouble("failed:firstLine".into())) } else { Ok(parts) };
    }
    let words: &[&str] = match (end, cfg!(windows)) {
        ("ps1" | "powershell", true) => &["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File"],
        ("bat" | "cmd", true) => &["cmd", "/c"],
        ("sh" | "bash", true) => &["bash"],
        ("py" | "python", true) => &["python"],
        ("bash", false) => &["bash"],
        ("sh" | "zsh" | "command", false) => &["zsh"],
        ("fish", false) => &["fish"],
        ("py" | "python", false) => &["python3"],
        ("swift", false) => &["swift"],
        ("applescript" | "scpt", false) => &["osascript"],
        ("rb", _) => &["ruby"],
        ("js" | "mjs" | "node", _) => &["node"],
        ("ts", _) => &["deno", "run"],
        ("pl", _) => &["perl"],
        ("php", _) => &["php"],
        ("lua", _) => &["lua"],
        _ => return Err(Trouble("failed:noRunner".into())),
    };
    Ok(words.iter().map(|word| (*word).to_owned()).collect())
}

fn words<'a>(data: &'a Value, key: &str) -> Vec<&'a str> {
    data[key].as_array().into_iter().flatten().filter_map(Value::as_str).collect()
}

/// Atlas 已经从清单里填好的：`{program, args}`。
pub fn run(data: &Value, work: &Work) -> Done {
    let name = data["program"].as_str().unwrap_or_default();
    let program = find(name).ok_or_else(|| Trouble(format!("gone:{name}")))?;
    let mut command = Command::new(program);
    command.args(words(data, "args")).current_dir(home());
    follow(command, data, work)
}

/// 用户的脚本：`{file, sha256}` 或者 `{text, with}`。
pub fn script(data: &Value, work: &Work) -> Done {
    // 直接给的文字先存成文件；`draft` 活到跑完
    let draft;
    let (file, text) = if let Some(file) = data["file"].as_str() {
        let file = Roots::of(data).whole(file)?;
        if file.metadata()?.len() > SCRIPT {
            return Err(Trouble(format!("limit:{}", file.display())));
        }
        let bytes = std::fs::read(&file)?;
        // 用户看过的是哪一版就只跑哪一版
        if let Some(seen) = data["sha256"].as_str() && seen != crate::read::hex(Sha256::digest(&bytes)) {
            return Err(Trouble("failed:changed".into()));
        }
        (file, String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).into_owned())
    } else {
        let text = data["text"].as_str().unwrap_or_default();
        draft = Draft::of(text, data["with"].as_str().unwrap_or("sh"))?;
        (draft.0.clone(), text.to_owned())
    };
    let end = data["with"].as_str().map_or_else(|| file.extension().unwrap_or_default().to_string_lossy().to_lowercase(), str::to_owned);
    let line = runner(&end, &text)?;
    let program = find(&line[0]).ok_or_else(|| Trouble(format!("gone:{}", line[0])))?;
    let mut command = Command::new(program);
    let beside = if data["file"].is_string() { file.parent().map(Path::to_owned).unwrap_or_default() } else { home() };
    let folder = data["folder"].as_str().unwrap_or_default();
    let folder = folder.strip_prefix('~').filter(|rest| rest.is_empty() || rest.starts_with(['/', '\\'])).map_or_else(|| beside.join(folder), |rest| home().join(rest.trim_start_matches(['/', '\\'])));
    command.args(&line[1..]).arg(&file).args(words(data, "args")).current_dir(folder);
    follow(command, data, work)
}

// ---- 快捷指令 ----

const SHORTCUTS: &str = "/usr/bin/shortcuts";
/// 一行是 `名字 (编号)`。名字里也可能有括号，所以从后面找。
fn shortcut(line: &str) -> Option<Value> {
    let (name, id) = line.strip_suffix(')')?.rsplit_once(" (")?;
    is_id(id).then(|| json!({ "id": id, "name": name }))
}
/// 只收编号：名字可能是 `--help` 这样的，会被当成参数。
fn is_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') && !id.starts_with('-')
}
pub fn shortcuts(work: &Work) -> Done {
    let mut command = Command::new(SHORTCUTS);
    command.args(["list", "--show-identifiers"]);
    let done = follow(command, &json!({ "seconds": 30 }), work)?;
    if done["code"] != 0 {
        return Err(Trouble(format!("failed:{}", done["err"].as_str().unwrap_or_default().trim())));
    }
    Ok(done["out"].as_str().unwrap_or_default().lines().filter_map(shortcut).collect())
}
/// `{id, text?, files?, seconds?}`。交给它的字先存成文件；它给的是字才交回去。
pub fn run_shortcut(data: &Value, work: &Work) -> Done {
    let id = data["id"].as_str().filter(|id| is_id(id)).ok_or_else(|| Trouble("gone:shortcutItem".into()))?;
    let mut command = Command::new(SHORTCUTS);
    command.args(["run", id]).current_dir(home());
    let input = data["text"].as_str().map(|text| Draft::of(text, "txt")).transpose()?;
    let roots = Roots::of(data);
    let files = words(data, "files").into_iter().map(|file| roots.whole(file)).collect::<Result<Vec<_>, _>>()?;
    for file in input.iter().map(|one| &one.0).chain(&files) {
        command.arg("--input-path").arg(file);
    }
    let out = Draft::of("", "out")?;
    _ = std::fs::remove_file(&out.0); // 有没有这个文件，就是它有没有给东西
    command.arg("--output-path").arg(&out.0);
    let done = follow(command, &json!({ "seconds": data["seconds"] }), work)?;
    if work.stopped() {
        return Err(Trouble("failed:stopped".into()));
    }
    if done["code"] != 0 {
        return Err(Trouble(format!("failed:{}", done["err"].as_str().unwrap_or_default().trim())));
    }
    let size = out.0.metadata().map_or(0, |one| one.len());
    if size > MOST as u64 {
        return Err(Trouble("limit:shortcut".into()));
    }
    Ok(json!({ "text": std::fs::read(&out.0).ok().and_then(|bytes| String::from_utf8(bytes).ok()) }))
}

struct Draft(PathBuf);
impl Draft {
    fn of(text: &str, end: &str) -> io::Result<Self> {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let end = match end { "powershell" => "ps1", "python" => "py", "node" => "js", other => other };
        let one = Self(std::env::temp_dir().join(format!("atlas-script-{}-{}.{end}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed))));
        // Windows 自带的 PowerShell 5 要看到这个开头才按 UTF-8 读，不然中文是乱的
        let mark = if cfg!(windows) && end == "ps1" { "\u{feff}" } else { "" };
        std::fs::write(&one.0, format!("{mark}{text}"))?;
        Ok(one)
    }
}
impl Drop for Draft {
    fn drop(&mut self) {
        _ = std::fs::remove_file(&self.0);
    }
}

/// 开起来，边跑边说（`live`）或者跑完一起给。
fn follow(mut command: Command, data: &Value, work: &Work) -> Done {
    command.env("PATH", std::env::join_paths(folders()).unwrap_or_default());
    if cfg!(unix) && std::env::var_os("LANG").is_none() {
        command.env("LANG", if data["language"] == "zh" { "zh_CN.UTF-8" } else { "en_US.UTF-8" });
    }
    for (name, value) in data["env"].as_object().into_iter().flatten() {
        command.env(name, value.as_str().unwrap_or_default());
    }
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let mut child = Running::start(command)?;
    if let Some(mut feed) = child.0.stdin.take() {
        let text = data["input"].as_str().unwrap_or_default().to_owned();
        thread::spawn(move || _ = feed.write_all(text.as_bytes())); // 它不读也没关系
    }
    let live = data["live"] == true;
    let until = data["seconds"].as_f64().map(|seconds| Instant::now() + Duration::from_secs_f64(seconds.clamp(0.1, 86_400.0)));
    let (out, err) = (child.0.stdout.take(), child.0.stderr.take());
    let kept = [Mutex::new(String::new()), Mutex::new(String::new())];
    let (mut code, mut late) = (-1, false);
    let hear = |key: &'static str, kept: &Mutex<String>, text: String| {
        if live {
            work.say(json!({ key: text }));
        } else {
            let mut kept = kept.lock().unwrap();
            if kept.len() + text.len() <= MOST {
                kept.push_str(&text);
            }
        }
    };
    thread::scope(|scope| {
        scope.spawn(|| out.map(|out| pour(out, |text| hear("out", &kept[0], text))));
        scope.spawn(|| err.map(|err| pour(err, |text| hear("err", &kept[1], text))));
        loop {
            match child.0.try_wait() {
                Ok(Some(status)) => {
                    code = status.code().unwrap_or(-1);
                    // 它留在后台的还占着输出，不等：收掉才能走
                    child.end();
                    break;
                }
                Ok(None) => {}
                Err(_) => break,
            }
            late = until.is_some_and(|until| Instant::now() > until);
            if work.stopped() || late {
                child.stop();
                break;
            }
            thread::sleep(Duration::from_millis(15));
        }
    });
    if late {
        return Err(Trouble("limit:time".into()));
    }
    let [out, err] = kept.map(|one| one.into_inner().unwrap());
    Ok(json!({ "code": code, "out": out, "err": err }))
}

/// 开着的一个，连同它自己开的。
struct Running(Child);
impl Running {
    fn start(mut command: Command) -> Result<Self, Trouble> {
        let name = name_of(Path::new(command.get_program()));
        command.spawn().map(Self).map_err(|error| if error.kind() == io::ErrorKind::NotFound { Trouble(format!("gone:{name}")) } else { error.into() })
    }
    #[cfg(unix)]
    fn signal(&self, signal: i32) {
        // SAFETY: 组号是我们自己开的那个进程；组里没人了就什么也不发生
        unsafe { libc::killpg(self.0.id().cast_signed(), signal) };
    }
    /// 先客气地说，两秒后还在就强行结束。
    fn stop(&mut self) {
        #[cfg(unix)]
        {
            self.signal(libc::SIGTERM);
            let until = Instant::now() + Duration::from_secs(2);
            while Instant::now() < until && matches!(self.0.try_wait(), Ok(None)) {
                thread::sleep(Duration::from_millis(20));
            }
        }
        self.end();
        _ = self.0.wait();
    }
    fn end(&mut self) {
        #[cfg(unix)]
        self.signal(libc::SIGKILL);
        #[cfg(windows)]
        {
            _ = tool::run("taskkill", &["/PID", &self.0.id().to_string(), "/T", "/F"]);
        }
    }
}

/// 汉字可能正好断在中间，留到下一段。
fn pour(mut from: impl Read, mut hear: impl FnMut(String)) {
    let (mut rest, mut part) = (vec![], [0; 16384]);
    while let Ok(count @ 1..) = from.read(&mut part) {
        rest.extend_from_slice(&part[..count]);
        let end = match std::str::from_utf8(&rest) {
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            _ => rest.len(),
        };
        if end > 0 {
            hear(String::from_utf8_lossy(&rest[..end]).into_owned());
            rest.drain(..end);
        }
    }
    if !rest.is_empty() {
        hear(String::from_utf8_lossy(&rest).into_owned());
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn picks_what_runs_a_script() {
        assert_eq!(runner("sh", "#!/usr/bin/env python3 -u\n").unwrap(), ["python3", "-u"]);
        assert_eq!(runner("x", "#!/没有这里/zsh -f\n").unwrap(), ["zsh", "-f"]);
        assert_eq!(runner("x", "#!/bin/sh").unwrap(), ["/bin/sh"]);
        assert_eq!(runner("py", "print(1)").unwrap(), ["python3"]);
        assert_eq!(runner("txt", "hi").unwrap_err().0, "failed:noRunner");
        assert_eq!(runner("sh", "#!\n").unwrap_err().0, "failed:firstLine");
    }

    #[test]
    fn runs_only_the_version_that_was_read() {
        let (_keep, base) = scratch("work-script");
        let file = base.join("a.sh");
        std::fs::write(&file, "#!/bin/sh\necho \"$1 $X\"; cat; pwd >&2; exit 3").unwrap();
        let sum = crate::read::hex(Sha256::digest(std::fs::read(&file).unwrap()));
        let ask = |sum: &str| script(&json!({ "roots": [base], "file": file, "sha256": sum, "args": ["你好"], "env": { "X": "x" }, "input": "进来的" }), &idle());
        assert_eq!(ask(&sum).unwrap(), json!({ "code": 3, "out": "你好 x\n进来的", "err": format!("{}\n", base.display()) }));
        assert_eq!(ask("旧的").unwrap_err().0, "failed:changed");
    }

    #[test]
    fn reads_the_list_of_shortcuts_and_takes_only_ids() {
        let id = "0A1B2C3D-0000-4000-8000-00000000000F";
        assert_eq!(shortcut(&format!("开会 (勿扰) ({id})")), Some(json!({ "id": id, "name": "开会 (勿扰)" })));
        assert!(shortcut("没有编号").is_none() && shortcut("假的 (x)").is_none());
        for bad in ["--help", "开会", ""] {
            assert_eq!(run_shortcut(&json!({ "id": bad }), &idle()).unwrap_err().0, "gone:shortcutItem");
        }
    }

    #[test]
    fn stops_everything_it_started() {
        let work = idle();
        let (stop, began) = (work.clone(), Instant::now());
        thread::spawn(move || { thread::sleep(Duration::from_millis(200)); stop.stop(); });
        let done = script(&json!({ "text": "sleep 30 & sleep 30", "with": "sh" }), &work).unwrap();
        assert_eq!(done["code"], -1);
        assert!(began.elapsed() < Duration::from_secs(3));
        assert_eq!(script(&json!({ "text": "sleep 30", "seconds": 0.2 }), &idle()).unwrap_err().0, "limit:time");
        // 留在后台的不拖住我们
        let began = Instant::now();
        assert_eq!(script(&json!({ "text": "sleep 30 & echo ok" }), &idle()).unwrap()["out"], "ok\n");
        assert!(began.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn says_when_a_command_is_missing() {
        assert_eq!(run(&json!({ "program": "atlas-no-such" }), &idle()).unwrap_err().0, "gone:atlas-no-such");
        assert_eq!(run(&json!({ "program": "echo", "args": ["a b", "$HOME"] }), &idle()).unwrap()["out"], "a b $HOME\n");
    }
}
