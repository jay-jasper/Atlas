//! 用户自己的脚本：列出来、看内容、运行、新建。
use std::{
    cmp::Ordering,
    fs,
    io::{self, BufRead, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio, exit},
    sync::Mutex,
    thread,
};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::{Problem, Result, give_up, name_of, once, open_file, say, tell};

#[cfg(not(windows))]
const KINDS: &[&str] = &["sh", "bash", "zsh", "fish", "py", "rb", "js", "mjs", "ts", "pl", "php", "swift", "applescript", "scpt", "lua", "command"];
#[cfg(windows)]
const KINDS: &[&str] = &["ps1", "bat", "cmd", "sh", "bash", "py", "rb", "js", "mjs", "ts", "pl", "php", "lua"];

fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}
fn mine() -> PathBuf {
    home().join(say("Atlas 脚本", "Atlas Scripts"))
}
/// `~` 换成个人文件夹。
fn whole(path: &str) -> PathBuf {
    path.strip_prefix('~').filter(|rest| rest.is_empty() || rest.starts_with(['/', '\\'])).map_or_else(|| path.into(), |rest| home().join(rest.trim_start_matches(['/', '\\'])))
}
fn end_of(path: &Path) -> String {
    path.extension().unwrap_or_default().to_string_lossy().to_lowercase()
}
fn hash(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|byte| format!("{byte:02x}")).collect()
}
fn read(path: &Path) -> Result<Vec<u8>> {
    let mut data = vec![];
    fs::File::open(path).and_then(|file| file.take(2_000_000).read_to_end(&mut data)).ok().filter(|size| *size < 2_000_000)
        .ok_or_else(|| Problem::new(format!("读不了 {}", name_of(path)), format!("Couldn’t read {}", name_of(path))))?;
    Ok(data)
}
/// 第一行写了用什么跑就用它，没写就看扩展名。
fn runner(path: &Path, text: &str) -> Result<Vec<String>> {
    let file = path.to_string_lossy().into_owned();
    if let Some(line) = text.strip_prefix("#!") {
        let mut parts: Vec<String> = line.lines().next().unwrap_or("").split(' ').filter(|part| !part.is_empty()).map(str::to_owned).collect();
        let Some(first) = parts.first().cloned() else { return Err(Problem::new("第一行写得不对", "The first line is malformed")) };
        let name = name_of(Path::new(&first));
        // Windows 上没有 /usr/bin，只取程序的名字
        if cfg!(windows) {
            if name == "env" { parts.remove(0); } else { parts[0] = name; }
        } else if first != "/usr/bin/env" && !Path::new(&first).exists() {
            parts.splice(..1, ["/usr/bin/env".into(), name]);
        }
        if parts.is_empty() {
            return Err(Problem::new("第一行写得不对", "The first line is malformed"));
        }
        parts.push(file);
        return Ok(parts);
    }
    let words: &[&str] = match (end_of(path).as_str(), cfg!(windows)) {
        ("ps1", true) => &["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File"],
        ("bat" | "cmd", true) => &["cmd", "/c"],
        ("sh" | "bash", true) => &["bash"],
        ("py", true) => &["python"],
        ("bash", false) => &["bash"],
        ("sh" | "zsh" | "command", false) => &["zsh"],
        ("fish", false) => &["fish"],
        ("py", false) => &["python3"],
        ("swift", false) => &["swift"],
        ("applescript" | "scpt", false) => &["osascript"],
        ("rb", _) => &["ruby"],
        ("js" | "mjs", _) => &["node"],
        ("ts", _) => &["deno", "run"],
        ("pl", _) => &["perl"],
        ("php", _) => &["php"],
        ("lua", _) => &["lua"],
        _ => return Err(Problem::new("不知道用什么跑它。第一行写上 #!/bin/zsh 这样的", "Don’t know how to run it. Start the file with a line like #!/bin/zsh")),
    };
    let env = if cfg!(windows) { None } else { Some("/usr/bin/env") };
    Ok(env.into_iter().chain(words.iter().copied()).map(str::to_owned).chain([file]).collect())
}

/// 正在跑的那个的编号。
static CHILD: Mutex<Option<u32>> = Mutex::new(None);
/// 用户按了停：先客气地说，两秒后还在就强行结束。
fn stop() -> ! {
    if let Some(pid) = *CHILD.lock().unwrap() {
        #[cfg(unix)]
        {
            let pid = pid.cast_signed();
            // SAFETY: pid 是我们自己开的，还没有收回，编号不会给别的程序
            unsafe { libc::kill(pid, libc::SIGTERM) };
            thread::sleep(std::time::Duration::from_secs(2));
            // SAFETY: 同上。它已经走了的话，主线程会先让整个程序退出
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
        #[cfg(windows)]
        let _ = tool::run("taskkill", &["/PID", &pid.to_string(), "/T", "/F"]);
    }
    exit(0)
}
/// 边跑边说。汉字可能正好断在中间，留到下一段。
fn pour(mut from: impl Read, key: &str) {
    let (mut rest, mut part) = (vec![], [0; 16384]);
    while let Ok(count @ 1..) = from.read(&mut part) {
        rest.extend_from_slice(&part[..count]);
        let end = match std::str::from_utf8(&rest) {
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            _ => rest.len(),
        };
        if end > 0 {
            tell(&json!({ key: String::from_utf8_lossy(&rest[..end]) }));
            rest.drain(..end);
        }
    }
    if !rest.is_empty() {
        tell(&json!({ key: String::from_utf8_lossy(&rest) }));
    }
}
/// {path, hash, arguments, folder, text, files}
fn start(d: &Value) -> Result<Child> {
    let path = Path::new(d["path"].as_str().unwrap_or(""));
    let data = read(path)?;
    // 用户看过的是哪一版就只跑哪一版
    if d["hash"] != hash(&data) {
        return Err(Problem::new("脚本刚被改过，再看一眼再运行", "The script just changed. Review it before running"));
    }
    let line = runner(path, &String::from_utf8_lossy(&data[..data.len().min(4096)]))?;
    let words = |key: &str| d[key].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>();
    let beside = path.parent().unwrap_or(Path::new("/"));
    let text = d["text"].as_str().unwrap_or("").to_owned();
    let mut command = Command::new(&line[0]);
    command.args(&line[1..]).args(words("arguments")).current_dir(beside.join(whole(d["folder"].as_str().unwrap_or(""))))
        .env_remove("ATLAS_DATA").env("ATLAS_SELECTION", &text).env("ATLAS_FILES", words("files").join("\n")).env("RAYCAST", "0")
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    {
        let home = home().display().to_string();
        command.env("PATH", format!("/opt/homebrew/bin:/usr/local/bin:{home}/.local/bin:{home}/bin:{home}/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin"));
        if std::env::var_os("LANG").is_none() {
            command.env("LANG", "zh_CN.UTF-8");
        }
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let mut child = command.spawn().map_err(|error| if error.kind() == io::ErrorKind::NotFound { Problem::new(format!("这台电脑上没有 {}", line[0]), format!("{} isn’t installed", line[0])) } else { error.into() })?;
    *CHILD.lock().unwrap() = Some(child.id());
    // 选中的文字也从标准输入给它；它不读也没关系
    if let Some(mut feed) = child.stdin.take() {
        thread::spawn(move || { let _ = feed.write_all(text.as_bytes()); });
    }
    Ok(child)
}
fn work() -> ! {
    #[cfg(unix)]
    if let Ok(mut signals) = signal_hook::iterator::Signals::new([signal_hook::consts::SIGTERM]) {
        thread::spawn(move || if signals.forever().next().is_some() { stop() });
    }
    let mut line = String::new();
    let _ = io::stdin().lock().read_line(&mut line);
    // 对方关了也是停
    thread::spawn(|| {
        let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
        stop()
    });
    match serde_json::from_str(&line).map_err(Problem::from).and_then(|d| start(&d)) {
        Err(problem) => tell(&json!({ "problem": problem.0 })),
        Ok(mut child) => {
            let (out, err) = (child.stdout.take(), child.stderr.take());
            thread::scope(|scope| {
                scope.spawn(|| out.map(|out| pour(out, "out")));
                scope.spawn(|| err.map(|err| pour(err, "err")));
            });
            let code = child.wait().ok().and_then(|status| status.code()).unwrap_or(-1);
            tell(&json!({ "done": code }));
        }
    }
    exit(0)
}
/// 名字里的数字按大小排，`2` 在 `10` 前面，和访达一样。
fn by_name(a: &str, b: &str) -> Ordering {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    let (mut x, mut y) = (a.as_str(), b.as_str());
    let digits = |text: &str| text.find(|c: char| !c.is_ascii_digit()).unwrap_or(text.len());
    loop {
        let (m, n) = (digits(x), digits(y));
        if m > 0 && n > 0 {
            let (p, q) = (x[..m].trim_start_matches('0'), y[..n].trim_start_matches('0'));
            let order = p.len().cmp(&q.len()).then_with(|| p.cmp(q));
            if order.is_ne() {
                return order;
            }
            (x, y) = (&x[m..], &y[n..]);
        } else {
            match (x.chars().next(), y.chars().next()) {
                (Some(p), Some(q)) if p == q => (x, y) = (&x[p.len_utf8()..], &y[q.len_utf8()..]),
                (p, q) => return p.cmp(&q),
            }
        }
    }
}
fn list(folder: &Path) -> Vec<Value> {
    let mut names: Vec<String> = fs::read_dir(folder).into_iter().flatten().flatten().map(|one| one.file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.') && !name.contains(".template.") && KINDS.contains(&end_of(Path::new(name)).as_str())).collect();
    names.sort_by(|a, b| by_name(a, b));
    names.into_iter().filter_map(|name| {
        let path = folder.join(&name);
        let data = read(&path).ok()?;
        Some(json!({ "path": path, "name": name, "hash": hash(&data), "head": String::from_utf8_lossy(&data[..data.len().min(6000)]) }))
    }).collect()
}
fn first(args: &[String]) -> Result<&str> {
    args.first().map(String::as_str).ok_or_else(|| Problem::new("没有给脚本", "No script given"))
}
fn fresh(name: &str, end: &str) -> PathBuf {
    (1..).map(|n| mine().join(if n == 1 { format!("{name}.{end}") } else { format!("{name} {n}.{end}") })).find(|path| !path.exists()).expect("总有一个没用过的名字")
}
fn main() {
    if std::env::args().nth(1).as_deref() == Some("run") {
        work()
    }
    if std::env::home_dir().is_none() {
        give_up(&Problem::new("找不到个人文件夹", "Couldn’t find your home folder"))
    }
    once(&[
        // 文件夹…：里面的脚本，开头一段用来读注释
        ("list", |args| Ok([mine()].into_iter().chain(args.iter().map(|one| whole(one))).flat_map(|folder| list(&folder)).collect())),
        ("text", |args| {
            let data = read(Path::new(first(args)?))?;
            Ok(json!({ "text": String::from_utf8_lossy(&data), "hash": hash(&data) }))
        }),
        ("folder", |_| {
            fs::create_dir_all(mine())?;
            open_file(&mine())?;
            Ok(json!(mine()))
        }),
        ("edit", |args| {
            #[cfg(not(windows))]
            let done = tool::run("/usr/bin/open", &["-t", first(args)?])?;
            #[cfg(windows)]
            let done = { Command::new("notepad").arg(first(args)?).spawn()?; tool::Output { ok: true, out: String::new(), err: String::new() } };
            if done.ok { Ok(json!(true)) } else { Err(Problem(done.err.trim().into())) }
        }),
        // 名字：放一个写好开头的新脚本
        ("new", |args| {
            fs::create_dir_all(mine())?;
            let title = first(args)?.replace('\n', " ");
            let name = title.replace(['/', ':', '\\', '*', '?', '"', '<', '>', '|'], "-");
            let (top, end, show, var) = if cfg!(windows) { ("", "ps1", "$env:ATLAS_SELECTION", "$env:") } else { ("#!/bin/zsh\n", "sh", "echo \"$ATLAS_SELECTION\"", "$") };
            let about = say(
                format!("选中的文字从标准输入来，也在 {var}ATLAS_SELECTION 里；选中的文件在 {var}ATLAS_FILES 里，一行一个"),
                format!("Selected text arrives on standard input and in {var}ATLAS_SELECTION. Selected files are in {var}ATLAS_FILES, one per line"),
            );
            let more = say("把上面的 show 改成 replace，输出就会替换选中的文字；改成 copy 就复制", "Change show above to replace to swap the selected text with the output, or to copy");
            // Windows 自带的 PowerShell 没有 BOM 就当成本地编码，中文会乱
            let mark = if cfg!(windows) { "\u{feff}" } else { "" };
            let path = fresh(&name, end);
            fs::write(&path, format!("{mark}{top}# @raycast.title {title}\n# @raycast.mode fullOutput\n# @atlas.output show\n\n# {about}\n# {more}\n{show}\n"))?;
            Ok(json!(path))
        }),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_how_to_run() {
        let run = |path: &str, text: &str| runner(Path::new(path), text).map(|all| all.join(" "));
        assert!(run("/a/x.rb", "puts 1").unwrap().ends_with("ruby /a/x.rb"));
        assert!(run("/a/x.zzz", "").is_err() && run("/a/x.sh", "#! \n").is_err());
        #[cfg(unix)]
        {
            assert_eq!(run("/a/x.sh", "#!/bin/sh -e\necho").unwrap(), "/bin/sh -e /a/x.sh");
            assert_eq!(run("/a/x.py", "#!/没有/python9\r\n").unwrap(), "/usr/bin/env python9 /a/x.py");
        }
        #[cfg(windows)]
        assert_eq!(run("/a/x.py", "#!/usr/bin/env python3\r\n").unwrap(), "python3 /a/x.py");
    }
    #[test]
    fn numbers_sort_by_size() {
        let mut all = ["b", "a10", "a2", "A1"];
        all.sort_by(|a, b| by_name(a, b));
        assert_eq!(all, ["A1", "a2", "a10", "b"]);
    }
}
