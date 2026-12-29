//! 本机的 claude、codex 命令。
use std::{
    collections::{BTreeSet, HashMap},
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{LazyLock, Mutex},
    thread,
    time::Duration,
};

use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, say, tell};

use crate::{Ask, failed, words};

/// 正在答的。还没开起来也可能就取消了；取消了的先记着，等它真的走了再拿掉。
#[derive(Default)]
struct Running {
    child: Option<Child>,
    canceled: bool,
}
static RUNNING: LazyLock<Mutex<HashMap<String, Running>>> = LazyLock::new(Mutex::default);

/// 客气地让它停，它自己会收拾。
fn end(child: &Child) {
    // SAFETY: 是我们开的，锁着的时候还没有收回，编号不会给别的程序
    #[cfg(unix)]
    unsafe { libc::kill(child.id().cast_signed(), libc::SIGTERM) };
    #[cfg(windows)]
    let _ = tool::run("taskkill", &["/PID", &child.id().to_string(), "/T", "/F"]);
}
pub fn stop(id: &str) {
    if let Some(one) = RUNNING.lock().unwrap().get_mut(id) {
        one.canceled = true;
        one.child.iter().for_each(end);
    }
}
pub fn stop_all() {
    RUNNING.lock().unwrap().values().filter_map(|one| one.child.as_ref()).for_each(end);
}

/// 应用从程序坞启动时没有终端里的 PATH，要自己找。
#[cfg(unix)]
pub fn find(name: &str) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    let home = env::home_dir()?;
    let usual = [".local/bin", "/opt/homebrew/bin", "/usr/local/bin", ".bun/bin", ".volta/bin", ".npm-global/bin", ".claude/local"].map(|folder| home.join(folder).join(name));
    if let Some(one) = usual.into_iter().find(|path| path.metadata().is_ok_and(|about| about.is_file() && about.permissions().mode() & 0o111 != 0)) {
        return Some(one);
    }
    let shell = env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let said = tool::run(&shell, &["-lic", &format!("command -v {name}")]).ok()?.out;
    said.lines().last().filter(|line| line.starts_with('/')).map(PathBuf::from)
}
#[cfg(windows)]
pub fn find(name: &str) -> Option<PathBuf> {
    let mut folders = vec![env::home_dir()?.join(".local\\bin")];
    folders.extend(env::var_os("APPDATA").map(|place| Path::new(&place).join("npm")));
    folders.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
    folders.iter().flat_map(|folder| ["exe", "cmd"].map(|end| folder.join(format!("{name}.{end}")))).find(|path| path.is_file())
}
pub fn have() -> Value {
    ["claude", "codex"].into_iter().filter(|name| find(name).is_some()).collect()
}

/// 命令的参数，和从标准输入给它的话。
fn line(ask: &Ask) -> (Vec<String>, String) {
    let Some((last, before)) = ask.turns.split_last() else { return Default::default() };
    let mut text = words(&last.text);
    // 上次的会话还在就接着，不在就把前面说过的都带上
    if ask.session.is_empty() && !before.is_empty() {
        let said: Vec<_> = before.iter().map(|one| format!("{}: {}", if one.role == "user" { "User" } else { "Assistant" }, one.text)).collect();
        text = format!("{}\n\nUser: {text}", said.join("\n\n"));
    }
    let mut args: Vec<&str>;
    if ask.kind == "claude" {
        args = vec!["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--strict-mcp-config", "--tools", if last.images.is_empty() { "" } else { "Read" }];
        if !last.images.is_empty() {
            text += &format!("\n\n{}", last.images.iter().map(|path| format!("[image: {path}]")).collect::<Vec<_>>().join("\n"));
            args.extend(["--allowedTools", "Read", "--add-dir"]);
            args.extend(last.images.iter().filter_map(|path| Path::new(path).parent()?.to_str()).collect::<BTreeSet<_>>());
        }
        for (name, value) in [("--append-system-prompt", &ask.system), ("--model", &ask.model), ("--resume", &ask.session)] {
            if !value.is_empty() {
                args.extend([name, value]);
            }
        }
    } else {
        args = vec!["exec"];
        if !ask.session.is_empty() {
            args.push("resume");
        }
        args.extend(["--json", "--skip-git-repo-check"]);
        if ask.session.is_empty() {
            args.extend(["-s", "read-only"]);
        }
        if !ask.model.is_empty() {
            args.extend(["-m", &ask.model]);
        }
        args.extend(last.images.iter().flat_map(|path| ["-i", path]));
        if ask.session.is_empty() {
            if !ask.system.is_empty() {
                text = format!("{}\n\n{text}", ask.system);
            }
        } else {
            args.push(&ask.session);
        }
        args.push("-");
    }
    (args.into_iter().map(str::to_owned).collect(), text)
}
/// 听它说的一行。
#[derive(Default)]
struct Heard {
    session: String,
    said: String,
    wrong: String,
}
impl Heard {
    /// 返回新说的字。
    fn line(&mut self, claude: bool, d: &Value) -> String {
        if let Some(id) = d["session_id"].as_str().or(d["thread_id"].as_str()) {
            self.session = id.into();
        }
        let of = |value: &Value| value.as_str().unwrap_or("").to_owned();
        let mut text = String::new();
        if claude {
            let event = &d["event"];
            if event["delta"]["type"] == "text_delta" {
                text = of(&event["delta"]["text"]);
            }
            if event["type"] == "content_block_start" && !self.said.is_empty() && event["content_block"]["type"] == "text" {
                text = "\n\n".into();
            }
            if d["type"] == "result" {
                if d["is_error"] == true { self.wrong = of(&d["result"]) } else if self.said.is_empty() { text = of(&d["result"]) }
            }
        } else {
            if d["type"] == "item.completed" && d["item"]["type"] == "agent_message" {
                text = format!("{}{}", if self.said.is_empty() { "" } else { "\n\n" }, of(&d["item"]["text"]));
            }
            if d["type"] == "turn.failed" || d["type"] == "error" {
                self.wrong = of(if d["error"]["message"].is_string() { &d["error"]["message"] } else { &d["message"] });
            }
        }
        self.said += &text;
        text
    }
}
/// 找命令可能要问一遍终端，不挡着别的。
pub fn start(ask: Ask) {
    RUNNING.lock().unwrap().insert(ask.id.clone(), Running::default());
    thread::spawn(move || {
        let done = find(&ask.kind).ok_or_else(|| Problem::new(format!("没有找到 {} 命令。先把它装好、登录好", ask.kind), format!("Couldn’t find the {} command. Install it and sign in first", ask.kind))).and_then(|path| run(&ask, &path));
        let canceled = RUNNING.lock().unwrap().remove(&ask.id).is_none_or(|one| one.canceled);
        match done {
            _ if canceled => {}
            Ok(session) => tell(&json!({ "id": ask.id, "done": true, "session": session })),
            Err(problem) => failed(&ask.id, &problem),
        }
    });
}
/// 问完了返回会话的编号。
fn run(ask: &Ask, path: &Path) -> Result<String> {
    // 在空文件夹里跑，不让它读到别的项目；也不给它动手的工具
    let place = data_folder().join("empty");
    fs::create_dir_all(&place)?;
    let (mut args, text) = line(ask);
    // .cmd 的参数里不能换行
    if path.extension().is_some_and(|end| end == "cmd") {
        args.iter_mut().for_each(|one| *one = one.replace(['\r', '\n'], " "));
    }
    let mut folders = vec![path.parent().unwrap_or(Path::new("/")).to_owned()];
    if cfg!(unix) {
        folders.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    }
    folders.extend(env::split_paths(&env::var_os("PATH").unwrap_or_else(|| "/usr/bin:/bin".into())));
    let mut command = Command::new(path);
    command.args(args).current_dir(place).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Ok(all) = env::join_paths(folders) {
        command.env("PATH", all);
    }
    #[cfg(unix)]
    command.env("HOME", env::home_dir().unwrap_or_default());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let mut child = command.spawn()?;
    let (into, out, err) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    if let Some(one) = RUNNING.lock().unwrap().get_mut(&ask.id) {
        if one.canceled {
            end(&child);
        }
        one.child = Some(child);
    }
    thread::spawn(move || into.map(|mut into| into.write_all(text.as_bytes())));
    let errors = thread::spawn(move || {
        let mut all = vec![];
        let _ = err.map(|mut err| err.read_to_end(&mut all));
        String::from_utf8_lossy(&all).into_owned()
    });
    let mut heard = Heard { session: ask.session.clone(), ..Heard::default() };
    if let Some(out) = out {
        for line in BufReader::new(out).split(b'\n').map_while(std::io::Result::ok) {
            let Ok(d) = serde_json::from_slice(&line) else { continue };
            let text = heard.line(ask.kind == "claude", &d);
            if !text.is_empty() {
                tell(&json!({ "id": ask.id, "add": text }));
            }
        }
    }
    // 说完了不等于走了；锁着才看，免得正好被停掉的是别的程序
    while RUNNING.lock().unwrap().get_mut(&ask.id).and_then(|one| one.child.as_mut()).is_some_and(|child| matches!(child.try_wait(), Ok(None))) {
        thread::sleep(Duration::from_millis(10));
    }
    let errors = errors.join().unwrap_or_default();
    if heard.said.is_empty() || !heard.wrong.is_empty() {
        let lines: Vec<_> = errors.lines().filter(|line| !line.is_empty()).collect();
        let why = if heard.wrong.is_empty() { lines[lines.len().saturating_sub(3)..].join("\n") } else { heard.wrong };
        return Err(if why.is_empty() { Problem(say(format!("{} 没有回答", ask.kind), format!("{} sent nothing back", ask.kind))) } else { Problem(why) });
    }
    Ok(heard.session)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(kind: &str, session: &str, images: &[&str]) -> Ask {
        Ask::new(&json!({ "id": "1", "kind": kind, "model": "m", "system": "S", "session": session, "turns": [
            { "role": "user", "text": "a" }, { "role": "assistant", "text": "b" }, { "role": "user", "text": "", "images": images },
        ] }))
    }
    #[test]
    fn asks_in_the_words_each_command_knows() {
        let (args, text) = line(&ask("claude", "", &["/x/1.png", "/x/2.png"]));
        assert_eq!(args.join(" "), "-p --output-format stream-json --verbose --include-partial-messages --strict-mcp-config --tools Read --allowedTools Read --add-dir /x --append-system-prompt S --model m");
        assert_eq!(text, format!("User: a\n\nAssistant: b\n\nUser: {}\n\n[image: /x/1.png]\n[image: /x/2.png]", words("")));
        let (args, text) = line(&ask("codex", "s1", &["/x/1.png"]));
        assert_eq!((args.join(" ").as_str(), text), ("exec resume --json --skip-git-repo-check -m m -i /x/1.png s1 -", words("")));
        let (args, text) = line(&ask("codex", "", &[]));
        assert!(args.join(" ") == "exec --json --skip-git-repo-check -s read-only -m m -" && text.starts_with("S\n\nUser: a"));
    }
    #[test]
    fn hears_both_commands() {
        let mut one = Heard::default();
        let mut hear = |claude, d: Value| one.line(claude, &d);
        assert_eq!(hear(true, json!({ "session_id": "s", "event": { "type": "content_block_start", "content_block": { "type": "text" } } })), "");
        assert_eq!(hear(true, json!({ "event": { "delta": { "type": "text_delta", "text": "你" } } })), "你");
        assert_eq!(hear(true, json!({ "event": { "type": "content_block_start", "content_block": { "type": "text" } } })), "\n\n");
        assert_eq!(hear(true, json!({ "type": "result", "result": "你" })), "");
        assert_eq!(hear(false, json!({ "type": "item.completed", "item": { "type": "agent_message", "text": "b" } })), "\n\nb");
        hear(false, json!({ "type": "error", "message": "坏了" }));
        assert_eq!((one.session.as_str(), one.wrong.as_str()), ("s", "坏了"));
    }
}
