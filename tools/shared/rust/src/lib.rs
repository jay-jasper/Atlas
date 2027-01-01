//! 工具自带的 Rust 程序都用得上的：读参数、说 JSON、报错、处理一批文件。
//! 和 `shared/native/` 里 Swift 的那份说同一种话，界面分不出是谁写的。

#[cfg(feature = "files")]
pub mod files;
#[cfg(all(windows, feature = "keys"))]
pub mod keys;
#[cfg(feature = "net")]
pub mod net;
#[cfg(feature = "pictures")]
#[cfg_attr(not(target_os = "macos"), path = "pictures_win.rs")]
pub mod pictures;

use std::{
    env, fs, io,
    io::{BufRead, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio, exit},
    sync::{LazyLock, Mutex, atomic::{AtomicUsize, Ordering}},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

static CHINESE: LazyLock<bool> = LazyLock::new(|| env::var("ATLAS_LANGUAGE").map_or(true, |tag| tag.starts_with("zh")));
pub fn say(zh: impl Into<String>, en: impl Into<String>) -> String {
    if *CHINESE { zh.into() } else { en.into() }
}

/// 做不成的原因，直接给用户看。
#[derive(Debug, PartialEq)]
pub struct Problem(pub String);
impl Problem {
    pub fn new(zh: impl Into<String>, en: impl Into<String>) -> Self {
        Self(say(zh, en))
    }
}
impl From<io::Error> for Problem {
    fn from(error: io::Error) -> Self {
        use io::ErrorKind::*;
        match error.kind() {
            NotFound => Self::new("找不到这个文件，可能已经移走了", "This file is no longer there"),
            PermissionDenied => Self::new("没有权限动这个文件", "You don’t have permission to use this file"),
            IsADirectory => Self::new("这是文件夹，不是文件", "This is a folder, not a file"),
            StorageFull => Self::new("磁盘满了", "The disk is full"),
            ReadOnlyFilesystem => Self::new("这个磁盘是只读的", "This disk is read-only"),
            _ => Self(error.to_string()),
        }
    }
}
impl From<serde_json::Error> for Problem {
    fn from(error: serde_json::Error) -> Self {
        Self(error.to_string())
    }
}
pub type Result<T> = std::result::Result<T, Problem>;

/// 给工具一行 JSON。
pub fn tell(value: &Value) {
    // 对方没了就写不进去，不用管
    let _ = writeln!(io::stdout().lock(), "{value}");
}
pub fn give_up(problem: &Problem) -> ! {
    eprint!("{}", problem.0);
    exit(1)
}
/// 工具自己的数据文件夹。
pub fn data_folder() -> PathBuf {
    env::var_os("ATLAS_DATA").map_or_else(env::temp_dir, PathBuf::from)
}
/// 标准输入里的全部内容。
pub fn given() -> Result<String> {
    let mut text = String::new();
    io::stdin().read_to_string(&mut text)?;
    Ok(text)
}
/// 标准输入里的第一行。`program.start` 开着的程序，输入一直不关，等不到头。
pub fn given_line() -> Result<String> {
    let mut line = String::new();
    io::stdin().lock().read_line(&mut line)?;
    Ok(line)
}

/// 一直开着的程序：一行一条 JSON 地听，对方关了就回来。
pub fn listen(mut handle: impl FnMut(Value)) {
    for line in io::stdin().lock().lines().map_while(io::Result::ok) {
        if let Ok(message) = serde_json::from_str(&line) {
            handle(message);
        }
    }
}
/// 界面停它时发的是 SIGTERM；不接住，它开的命令和写了一半的文件就留下了。
#[cfg_attr(windows, allow(unused_variables))]
pub fn on_leave(job: impl FnOnce() + Send + 'static) {
    #[cfg(unix)]
    if let Ok(mut signals) = signal_hook::iterator::Signals::new([signal_hook::consts::SIGTERM, signal_hook::consts::SIGINT, signal_hook::consts::SIGHUP]) {
        thread::spawn(move || if signals.forever().next().is_some() {
            job();
            exit(0)
        });
    }
}

pub struct Output {
    pub ok: bool,
    pub out: String,
    pub err: String,
}
/// 运行系统自带的程序，等它做完。Windows 上不闪黑窗口。
pub fn run(path: &str, args: &[&str]) -> Result<Output> {
    let mut command = Command::new(path);
    command.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let done = command.output()?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
    Ok(Output { ok: done.status.success(), out: text(&done.stdout), err: text(&done.stderr) })
}
/// 放进命令里不会被拆开、也不会被当成命令。Windows 上给 PowerShell 用。
pub fn quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', if cfg!(windows) { "''" } else { "'\\''" }))
}
/// 用管理员身份运行一段脚本：Mac 上是 sh，Windows 上是 PowerShell。系统会弹窗问用户，`why` 写在 Mac 的弹窗里。
pub fn as_admin(script: &str, why: &str) -> Result<()> {
    let canceled = || Problem::new("已取消，什么都没改", "Canceled. Nothing was changed");
    #[cfg(not(windows))]
    {
        let quote = |text: &str| format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""));
        let done = run("/usr/bin/osascript", &["-e", &format!("do shell script {} with prompt {} with administrator privileges", quote(script), quote(why))])?;
        if !done.ok {
            return Err(if done.err.contains("-128") { canceled() } else { Problem(done.err.trim().into()) });
        }
    }
    #[cfg(windows)]
    {
        let _ = why;
        // 用 UTF-16 的 base64 传，路径里有什么字都不会坏
        let code = |text: &str| base64(&text.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>());
        let outer = format!(
            "try {{ $p = Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-EncodedCommand','{}'; exit $p.ExitCode }} catch {{ exit 1223 }}",
            code(&format!("$ErrorActionPreference = 'Stop'; try {{ {script}; exit 0 }} catch {{ exit 1 }}"))
        );
        let mut command = Command::new("powershell");
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
        match command.args(["-NoProfile", "-EncodedCommand", &code(&outer)]).stdin(Stdio::null()).status()?.code() {
            Some(0) => {}
            Some(1223) => return Err(canceled()),
            _ => return Err(Problem::new("管理员身份的那一步没做成", "The administrator step failed")),
        }
    }
    Ok(())
}
pub fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    bytes.chunks(3).flat_map(|part| {
        let all = part.iter().fold(0u32, |sum, byte| sum << 8 | u32::from(*byte)) << (8 * (3 - part.len()));
        (0..4).map(move |n| if n > part.len() { '=' } else { LETTERS[(all >> (18 - 6 * n) & 63) as usize] as char })
    }).collect()
}
/// 用系统默认的应用打开文件或文件夹。
pub fn open_file(path: &Path) -> Result<bool> {
    #[cfg(not(windows))]
    let done = Command::new("/usr/bin/open").arg(path).status()?.success();
    #[cfg(windows)]
    let done = Command::new("rundll32").arg("url.dll,FileProtocolHandler").arg(path).status()?.success();
    Ok(done)
}
/// 用系统默认的应用打开网址。只认网页和写邮件的，别的可能会启动程序。
pub fn open_link(link: &str) -> Result<Value> {
    if ["https://", "http://", "mailto:"].iter().any(|start| link.starts_with(start)) {
        #[cfg(not(windows))]
        run("/usr/bin/open", &[link])?;
        #[cfg(windows)]
        run("rundll32", &["url.dll,FileProtocolHandler", link])?;
    }
    Ok(json!(true))
}

static LEFTOVERS: Mutex<Vec<PathBuf>> = Mutex::new(vec![]);
/// 临时文件，取消或失败时删掉。放在目标旁边，最后改个名就行，不用再抄一遍。
pub fn temporary(beside: &Path) -> PathBuf {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |at| at.as_nanos());
    let file = beside.with_file_name(format!(".atlas-{}-{stamp}", std::process::id()));
    LEFTOVERS.lock().unwrap().push(file.clone());
    file
}
/// 临时文件做好了，换成正式的名字；已经有同名的就加编号，不盖掉别人的。
pub fn keep(file: &Path, wanted: &Path) -> Result<PathBuf> {
    let place = fresh(wanted);
    fs::rename(file, &place)?;
    LEFTOVERS.lock().unwrap().retain(|one| one != file);
    Ok(place)
}
pub fn clean() {
    for file in LEFTOVERS.lock().unwrap().drain(..) {
        let _ = if file.is_dir() { fs::remove_dir_all(&file) } else { fs::remove_file(&file) };
    }
}
/// 没人用过的名字：有同名的就加编号。
pub fn fresh(wanted: &Path) -> PathBuf {
    let there = |path: &Path| path.symlink_metadata().is_ok();
    if !there(wanted) {
        return wanted.into();
    }
    let (base, end) = (wanted.file_stem().unwrap_or_default().to_string_lossy(), wanted.extension().map_or(String::new(), |end| format!(".{}", end.to_string_lossy())));
    (2..).map(|n| wanted.with_file_name(format!("{base} {n}{end}"))).find(|path| !there(path)).unwrap()
}
/// 和访达一样，一千进一位。
pub fn size_text(bytes: u64) -> String {
    if bytes < 1000 {
        return say(format!("{bytes} 字节"), if bytes == 1 { "1 byte".into() } else { format!("{bytes} bytes") });
    }
    let (mut size, mut unit) = (bytes as f64 / 1000.0, 0);
    while size >= 999.5 && unit < 3 {
        size /= 1000.0;
        unit += 1;
    }
    let digits = [0, 1, 2, 2][unit];
    let text = format!("{size:.digits$}");
    let text = if digits > 0 { text.trim_end_matches('0').trim_end_matches('.') } else { &text };
    format!("{text} {}", ["KB", "MB", "GB", "TB"][unit])
}

/// 文件名，给用户看。
pub fn name_of(path: &Path) -> String {
    path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned()
}

/// 一个文件做成了什么样。`out` 是新文件，没有就是没写；`note` 是给用户看的一句话。
#[derive(Default)]
pub struct Made {
    pub out: Option<PathBuf>,
    pub note: String,
}
pub type Done = Vec<(PathBuf, Result<Made>)>;

/// 做到哪了，0 到 1。说得太勤就跳过。
pub fn progress(at: f64, text: &str) {
    static SAID: Mutex<Option<Instant>> = Mutex::new(None);
    let mut said = SAID.lock().unwrap();
    if said.is_none_or(|when| when.elapsed() > Duration::from_millis(100)) {
        *said = Some(Instant::now());
        tell(&json!({ "at": at.clamp(0.0, 1.0), "text": text }));
    }
}
/// 一个一个做，边做边说到哪了。一个失败不影响别的。
pub fn each(files: &[PathBuf], mut one: impl FnMut(&Path, &mut dyn FnMut(f64)) -> Result<Made>) -> Done {
    let count = files.len();
    let mut results = vec![];
    for (n, file) in files.iter().enumerate() {
        let text = if count > 1 { format!("{}/{count}  {}", n + 1, name_of(file)) } else { name_of(file) };
        let mut step = |part: f64| progress((n as f64 + part) / count as f64, &text);
        step(0.0);
        results.push((file.clone(), one(file, &mut step)));
    }
    results
}
/// 同时做几个。适合上传这种多半在等的；吃处理器的用 `each`。
pub fn each_many(files: &[PathBuf], many: usize, one: impl Fn(&Path, &mut dyn FnMut(f64)) -> Result<Made> + Sync) -> Done {
    let count = files.len();
    let (next, parts) = (AtomicUsize::new(0), Mutex::new(vec![0.0; count]));
    let results: Mutex<Vec<Option<Result<Made>>>> = Mutex::new(files.iter().map(|_| None).collect());
    let work = || while let Some((n, file)) = { let n = next.fetch_add(1, Ordering::Relaxed); files.get(n).map(|file| (n, file)) } {
        let mut step = |part: f64| {
            let at = { let mut parts = parts.lock().unwrap(); parts[n] = part; parts.iter().sum::<f64>() / count as f64 };
            let ready = results.lock().unwrap().iter().flatten().count();
            progress(at, &if count > 1 { format!("{}/{count}  {}", ready + 1, name_of(file)) } else { name_of(file) });
        };
        step(0.0);
        let result = one(file, &mut step);
        parts.lock().unwrap()[n] = 1.0;
        results.lock().unwrap()[n] = Some(result);
    };
    thread::scope(|scope| for _ in 0..many.min(count) { scope.spawn(work); });
    files.iter().cloned().zip(results.into_inner().unwrap().into_iter().flatten()).collect()
}

/// 停下来的时候把没做完的临时文件也收走。
fn stop() -> ! {
    clean();
    exit(1)
}
/// 第一个参数是要做什么，后面是给它的。做完把结果写出去就退出。
pub fn once(jobs: &[Job]) -> ! {
    let args: Vec<String> = env::args().skip(1).collect();
    let (name, rest) = args.split_first().map_or(("", &[][..]), |(name, rest)| (name.as_str(), rest));
    finish(pick(jobs, name, rest))
}
fn pick(jobs: &[Job], name: &str, rest: &[String]) -> Result<Value> {
    jobs.iter().find(|job| job.0 == name).map_or_else(|| Err(Problem(format!("unknown: {name}"))), |job| job.1(rest))
}
fn finish(result: Result<Value>) -> ! {
    clean();
    match result {
        Ok(value) => tell(&value),
        Err(problem) => give_up(&problem),
    }
    exit(0)
}
pub type Job = (&'static str, fn(&[String]) -> Result<Value>);
/// 处理文件的程序的开头：`work` 做活，`reveal` 在访达里显示，别的在 `jobs` 里。
///
/// `work` 的标准输入第一行是 `{"files": […], 别的选项}`；之后标准输入关了，就是不要了，马上停。
pub fn files_tool(jobs: &[Job], work: impl FnOnce(&[PathBuf], &Value) -> Result<Done>) -> ! {
    let args: Vec<String> = env::args().skip(1).collect();
    let (name, rest) = args.split_first().map_or(("", &[][..]), |(name, rest)| (name.as_str(), rest));
    finish(match name {
        "work" => start(work),
        "reveal" => reveal(rest),
        _ => pick(jobs, name, rest),
    })
}
fn start(work: impl FnOnce(&[PathBuf], &Value) -> Result<Done>) -> Result<Value> {
    let input: Value = serde_json::from_str(&given_line()?)?;
    // 界面说停就是 SIGTERM；不接住，做到一半的临时文件就留在用户的文件夹里了
    #[cfg(unix)]
    {
        let mut signals = signal_hook::iterator::Signals::new([signal_hook::consts::SIGTERM])?;
        thread::spawn(move || if signals.forever().next().is_some() { stop() });
    }
    thread::spawn(|| {
        let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
        stop()
    });
    let files: Vec<PathBuf> = input["files"].as_array().into_iter().flatten().filter_map(Value::as_str).map(PathBuf::from).collect();
    let done = work(&files, &input)?;
    Ok(json!({ "done": done.into_iter().map(|(file, result)| match result {
        Ok(made) => {
            let size = made.out.as_ref().and_then(|out| fs::metadata(out).ok()).map_or(0, |about| about.len());
            json!({ "file": file, "out": made.out.unwrap_or_default(), "note": made.note, "size": size })
        }
        Err(problem) => json!({ "file": file, "failed": problem.0 }),
    }).collect::<Vec<_>>() }))
}
/// 在访达里显示。
pub fn reveal(paths: &[String]) -> Result<Value> {
    #[cfg(target_os = "macos")]
    Command::new("/usr/bin/open").arg("-R").args(paths).status()?;
    // shortcut: 资源管理器一次只能指着一个文件；要全选中得用 SHOpenFolderAndSelectItems
    #[cfg(windows)]
    if let Some(path) = paths.first() {
        use std::os::windows::process::CommandExt;
        Command::new("explorer").raw_arg(format!("/select,\"{path}\"")).status()?;
    }
    Ok(json!(true))
}

/// 测试用的空文件夹，用完就删。
#[doc(hidden)]
pub struct Scratch(pub PathBuf);
impl Scratch {
    pub fn new(name: &str) -> Self {
        let place = env::temp_dir().join(format!("atlas-{name}-{}", std::process::id()));
        fs::create_dir_all(&place).expect("临时文件夹");
        Self(place)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
