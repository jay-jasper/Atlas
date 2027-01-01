//! 本机装好的 AI 命令。用户自己装、自己登录，这里只运行它，不碰它的登录，也不给它动手的能力。

use std::{
    collections::{BTreeMap, HashMap},
    env, fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{LazyLock, Mutex},
    thread,
    time::Duration,
};

use serde_json::{Value, json};
use tool::{Output, data_folder, tell};

use crate::{Answer, Ask, Done, Trouble, add, agent, answered, api::picture, words, shape};

pub struct Known {
    pub kind: &'static str,
    /// 命令叫什么。
    pub bin: &'static str,
    pub name: &'static str,
    /// 怎么登录。
    login: &'static [&'static str],
    /// 用通用的 ACP 协议说话时的参数；空的是自己有一套。
    pub agent: &'static [&'static str],
    /// 自己放东西的地方，在用户文件夹里。写了的就用系统的沙盒关起来，只有这些让它读写；
    /// `claude` 没有任何动手的工具，不用关。
    pub own: &'static [&'static str],
}
pub const ALL: &[Known] = &[
    Known { kind: "claude", bin: "claude", name: "Claude Code", login: &["auth", "login"], agent: &[], own: &[] },
    Known { kind: "codex", bin: "codex", name: "Codex", login: &["login"], agent: &[], own: &[".codex"] },
    #[cfg(target_os = "macos")]
    Known { kind: "agy", bin: "agy", name: "Antigravity", login: &["login"], agent: &["acp"], own: &[".gemini", ".antigravity", ".antigravitycli"] },
    #[cfg(target_os = "macos")]
    Known { kind: "copilot", bin: "copilot", name: "GitHub Copilot", login: &["login"], agent: &["--acp"], own: &[".copilot", ".config/github-copilot"] },
    // 不接共用的后台程序，它在限制外面
    #[cfg(target_os = "macos")]
    Known { kind: "grok", bin: "grok", name: "Grok", login: &["login"], agent: &["agent", "--no-leader", "stdio"], own: &[".grok"] },
    #[cfg(target_os = "macos")]
    Known { kind: "opencode", bin: "opencode", name: "OpenCode", login: &["auth", "login"], agent: &["acp"], own: &[".config/opencode", ".local/share/opencode", ".local/state/opencode", ".opencode"] },
];
/// Claude Console 的官方命令，只用来拿短期令牌。
const CONSOLE: Known = Known { kind: "console", bin: "ant", name: "Claude Console", login: &["auth", "login"], agent: &[], own: &[] };
pub fn known(kind: &str) -> Option<&'static Known> {
    ALL.iter().find(|one| one.kind == kind)
}

/// 正在答的。还没开起来也可能就取消了；取消了的先记着，等它真的走了再拿掉。
#[derive(Default)]
struct Running {
    child: Option<Child>,
    canceled: bool,
}
static RUNNING: LazyLock<Mutex<HashMap<String, Running>>> = LazyLock::new(Mutex::default);

/// 客气地让它停，它自己会收拾。
fn end(child: &Child) {
    // SAFETY: 是我们开的，自成一组，锁着的时候还没有收回，编号不会给别的程序
    #[cfg(unix)]
    unsafe { libc::kill(-child.id().cast_signed(), libc::SIGTERM) };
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

/// 应用从程序坞启动时没有终端里的 PATH，要自己找。常见的地方都没有，再问一次终端。
#[cfg(unix)]
fn find(names: &[&'static str]) -> BTreeMap<&'static str, PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    let runs = |path: &Path| path.metadata().is_ok_and(|about| about.is_file() && about.permissions().mode() & 0o111 != 0);
    let home = env::home_dir().unwrap_or_default();
    let usual = [".local/bin", "/opt/homebrew/bin", "/usr/local/bin", ".bun/bin", ".volta/bin", ".npm-global/bin", ".claude/local", ".opencode/bin", ".grok/bin"].map(|folder| home.join(folder));
    let mut found: BTreeMap<_, _> = names.iter().filter_map(|name| Some((*name, usual.iter().map(|folder| folder.join(name)).find(|path| runs(path))?))).collect();
    let rest: Vec<_> = names.iter().filter(|name| !found.contains_key(*name)).copied().collect();
    if !rest.is_empty() {
        let shell = env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let asked = rest.iter().map(|name| format!("command -v {name}")).collect::<Vec<_>>().join("; ");
        let said = tool::run(&shell, &["-lic", &asked]).map(|done| done.out).unwrap_or_default();
        for path in said.lines().map(Path::new).filter(|path| path.is_absolute() && runs(path)) {
            if let Some(name) = rest.iter().find(|name| path.file_name().is_some_and(|file| file == **name)) {
                found.insert(name, path.into());
            }
        }
    }
    found
}
#[cfg(windows)]
fn find(names: &[&'static str]) -> BTreeMap<&'static str, PathBuf> {
    let mut folders: Vec<PathBuf> = env::home_dir().map(|home| home.join(".local\\bin")).into_iter().collect();
    folders.extend(env::var_os("APPDATA").map(|place| Path::new(&place).join("npm")));
    folders.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
    names.iter().filter_map(|name| Some((*name, folders.iter().flat_map(|folder| ["exe", "cmd"].map(|end| folder.join(format!("{name}.{end}")))).find(|path| path.is_file())?))).collect()
}
fn place(one: &'static Known) -> Done<PathBuf> {
    static SEEN: LazyLock<Mutex<HashMap<&str, PathBuf>>> = LazyLock::new(Mutex::default);
    if let Some(path) = SEEN.lock().unwrap().get(one.kind).filter(|path| path.is_file()) {
        return Ok(path.clone());
    }
    let path = find(&[one.bin]).remove(one.bin).ok_or_else(|| Trouble::new("missing", format!("在这台电脑上找不到 {}", one.name), format!("{} isn’t on this computer", one.name)))?;
    SEEN.lock().unwrap().insert(one.kind, path.clone());
    Ok(path)
}

/// 在空文件夹里跑，不让它读到别的项目。
fn prepare(program: &Path, path: &Path) -> Done<Command> {
    let empty = data_folder().join("empty");
    fs::create_dir_all(&empty)?;
    let mut folders = vec![path.parent().unwrap_or(Path::new("/")).to_owned()];
    if cfg!(unix) {
        folders.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    }
    folders.extend(env::split_paths(&env::var_os("PATH").unwrap_or_else(|| "/usr/bin:/bin".into())));
    let mut command = Command::new(program);
    command.current_dir(empty).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Ok(all) = env::join_paths(folders) {
        command.env("PATH", all);
    }
    #[cfg(unix)]
    {
        command.env("HOME", env::home_dir().unwrap_or_default());
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    Ok(command)
}
/// 要关起来的，用系统的沙盒开。
fn caged(one: &Known, path: &Path) -> Done<Command> {
    if one.own.is_empty() || !cfg!(target_os = "macos") {
        return prepare(path, path);
    }
    let mut command = prepare(Path::new("/usr/bin/sandbox-exec"), path)?;
    command.args(agent::cage(path, one.own, &data_folder().join("empty"))).arg(path);
    Ok(command)
}
/// 跑一条很快就完的，例如看登没登录。
fn quick(path: &Path, args: &[&str]) -> Done<Output> {
    let done = prepare(path, path)?.args(args).stdin(Stdio::null()).output()?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
    Ok(Output { ok: done.status.success(), out: text(&done.stdout), err: text(&done.stderr) })
}

/// 登没登录，用的是套餐还是密钥。只取这两样，账号是谁不看。没有办法知道的是空的。
pub fn status(kind: &str) -> Value {
    let one = if kind == CONSOLE.kind { Some(&CONSOLE) } else { known(kind) };
    let Some(path) = one.and_then(|one| place(one).ok()) else { return json!({ "kind": kind, "missing": true }) };
    let (signed, how) = match kind {
        "claude" => {
            let said: Value = quick(&path, &["auth", "status", "--json"]).ok().and_then(|done| serde_json::from_str(&done.out).ok()).unwrap_or_default();
            (said["loggedIn"].as_bool(), said["authMethod"].as_str().map(|how| if how == "claude.ai" { "plan" } else { "key" }))
        }
        "codex" => {
            let done = quick(&path, &["login", "status"]).ok();
            let said = done.as_ref().map(|done| format!("{}{}", done.out, done.err)).unwrap_or_default();
            (done.map(|done| done.ok), if said.contains("ChatGPT") { Some("plan") } else { said.contains("API key").then_some("key") })
        }
        "console" => (Some(console_token().is_ok()), Some("key")),
        _ => (None, None),
    };
    json!({ "kind": kind, "signed": signed, "how": how })
}
/// 这台电脑上装着哪些。
pub fn found() -> Value {
    let names: Vec<_> = ALL.iter().chain([&CONSOLE]).map(|one| one.bin).collect();
    let have = find(&names);
    let kinds: Vec<_> = ALL.iter().chain([&CONSOLE]).filter(|one| have.get(one.bin).is_some_and(|path| one.kind != CONSOLE.kind || ours(path))).map(|one| one.kind).collect();
    let asked: Vec<_> = kinds.into_iter().map(|kind| thread::spawn(move || status(kind))).collect();
    asked.into_iter().filter_map(|one| one.join().ok()).collect()
}
/// 同名的还有 Apache Ant，它是做别的事的。
fn ours(path: &Path) -> bool {
    quick(path, &["--version"]).is_ok_and(|done| done.ok && !done.out.contains("Apache"))
}
/// 要一张短期令牌，不存。
pub fn console_token() -> Done<String> {
    let path = place(&CONSOLE)?;
    let done = if ours(&path) { quick(&path, &["auth", "print-credentials", "--access-token"])? } else { Output { ok: false, out: String::new(), err: String::new() } };
    let token = done.out.trim();
    if done.ok && !token.is_empty() { Ok(token.into()) } else { Err(Trouble::new("signin", "需要重新登录 Claude Console", "Sign in to Claude Console again")) }
}
/// 在终端里登录：登录是用户和它之间的事，这里不经手。
pub fn sign_in(kind: &str) -> Done<Value> {
    let one = if kind == CONSOLE.kind { &CONSOLE } else { known(kind).ok_or_else(|| Trouble::new("missing", "找不到此命令", "Command not found"))? };
    let path = place(one)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let file = data_folder().join("sign-in.command");
        fs::create_dir_all(data_folder())?;
        fs::write(&file, format!("#!/bin/sh\ncd ~\nexec {} {}\n", tool::quoted(&path.to_string_lossy()), one.login.join(" ")))?;
        fs::set_permissions(&file, fs::Permissions::from_mode(0o700))?;
        tool::open_file(&file)?;
    }
    #[cfg(windows)]
    Command::new("cmd").args(["/c", "start", "", "cmd", "/k"]).arg(&path).args(one.login).status()?;
    Ok(json!(true))
}

/// 用它自己的命令登记 Atlas 这个 MCP 服务，空的是去掉。不直接改它的设置文件。
pub fn register(kind: &str, server: &Value) -> Done<Value> {
    let one = known(kind).filter(|one| ["claude", "codex"].contains(&one.kind)).ok_or_else(|| Trouble::new("missing", "找不到此命令", "Command not found"))?;
    let path = place(one)?;
    let server: Vec<&str> = server.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let user: &[&str] = if one.kind == "claude" { &["-s", "user"] } else { &[] };
    // 原来的先去掉，有的命令不肯盖掉同名的；没有时它会报错，不用管
    let gone = quick(&path, &[&["mcp", "remove"], user, &["atlas"]].concat())?;
    if server.is_empty() {
        return Ok(json!(gone.ok));
    }
    let done = quick(&path, &[&["mcp", "add"], user, &["atlas", "--"], &server[..]].concat())?;
    if done.ok { Ok(json!(true)) } else { Err(Trouble { why: "other", text: done.err.trim().to_owned() }) }
}

/// 命令的参数，和从标准输入给它的话。
fn line(ask: &Ask) -> Done<(Vec<String>, String)> {
    let Some((last, _)) = ask.turns.split_last() else { return Ok(Default::default()) };
    let mut text = told(ask);
    let mut args: Vec<&str>;
    if ask.link.kind == "claude" {
        // 用户自己的钩子、技能、插件都不带：那些会动手，也会改变回答
        args = vec!["-p", "--safe-mode", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--strict-mcp-config", "--tools", ""];
        if !ask.keep {
            args.push("--no-session-persistence");
        }
        for (name, value) in [("--append-system-prompt", &ask.system), ("--model", &ask.model), ("--resume", &ask.session)] {
            if !value.is_empty() {
                args.extend([name, value]);
            }
        }
        if !last.images.is_empty() {
            args.extend(["--input-format", "stream-json"]);
            let mut parts = vec![];
            for path in &last.images {
                if let Some(png) = picture(path)? {
                    parts.push(json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": png } }));
                }
            }
            parts.push(json!({ "type": "text", "text": text }));
            text = format!("{}\n", json!({ "type": "user", "message": { "role": "user", "content": parts } }));
        }
    } else {
        args = vec!["exec"];
        if !ask.session.is_empty() {
            args.push("resume");
        }
        // 用户自己配的 MCP 会动手，不带
        args.extend(["--json", "--skip-git-repo-check", "--ignore-user-config", "-c", "sandbox_mode=\"read-only\""]);
        if !ask.keep {
            args.push("--ephemeral");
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
    Ok((args.into_iter().map(str::to_owned).collect(), text))
}
/// 要说的话。上次的会话还在就只说新的，不在就把前面说过的都带上。
pub fn told(ask: &Ask) -> String {
    let Some((last, before)) = ask.turns.split_last() else { return String::new() };
    let text = words(&last.text);
    if !ask.session.is_empty() || before.is_empty() {
        return text;
    }
    let said: Vec<_> = before.iter().map(|one| format!("{}: {}", if one.role == "user" { "User" } else { "Assistant" }, one.text)).collect();
    format!("{}\n\nUser: {text}", said.join("\n\n"))
}
/// 听它说的一行。
#[derive(Default)]
struct Heard {
    answer: Answer,
    said: String,
    wrong: String,
}
impl Heard {
    /// 返回新说的字。
    fn line(&mut self, claude: bool, d: &Value) -> String {
        if let Some(id) = d["session_id"].as_str().or(d["thread_id"].as_str()) {
            self.answer.session = id.into();
        }
        let of = |value: &Value| value.as_str().unwrap_or("").to_owned();
        let mut text = String::new();
        if d["type"] == "result" || d["type"] == "turn.completed" {
            let count = |key: &str| d["usage"][key].as_u64().unwrap_or_default();
            let cached = if claude { count("cache_read_input_tokens") + count("cache_creation_input_tokens") } else { 0 };
            self.answer.used = [count("input_tokens") + cached, count("output_tokens")];
        }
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
/// 它说做不成，看看是哪一种。
fn trouble(one: &Known, why: &str) -> Trouble {
    let low = why.to_lowercase();
    let has = |all: &[&str]| all.iter().any(|word| low.contains(word));
    let name = one.name;
    if has(&["/login", "not logged in", "log in", "login", "sign in", "authenticat", "401", "unauthorized"]) {
        Trouble::new("signin", format!("需要重新登录 {name}"), format!("Sign in to {name} again"))
    } else if has(&["usage limit", "rate limit", "limit reached", "quota", "429", "credit"]) {
        Trouble { why: "limit", text: format!("{}\n{why}", tool::say(format!("{name} 的用量已达上限"), format!("{name} is out of usage"))) }
    } else if why.is_empty() {
        Trouble::new("other", format!("{name} 没有返回内容"), format!("{name} didn’t return anything"))
    } else {
        Trouble { why: "other", text: why.into() }
    }
}

/// 开起来，记着，随时能停。
fn open(id: &str, mut command: Command) -> Done<(std::process::ChildStdin, std::process::ChildStdout, thread::JoinHandle<String>)> {
    let mut child = command.spawn()?;
    let (into, out, err) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    if let Some(one) = RUNNING.lock().unwrap().get_mut(id) {
        if one.canceled {
            end(&child);
        }
        one.child = Some(child);
    }
    let errors = thread::spawn(move || {
        let mut all = vec![];
        let _ = err.map(|err| err.take(1 << 20).read_to_end(&mut all));
        String::from_utf8_lossy(&all).into_owned()
    });
    into.zip(out).map(|(into, out)| (into, out, errors)).ok_or_else(|| Trouble { why: "other", text: "stdio".into() })
}
/// 说完了不等于走了；锁着才看，免得正好被停掉的是别的程序。
fn leave(id: &str) {
    while RUNNING.lock().unwrap().get_mut(id).and_then(|one| one.child.as_mut()).is_some_and(|child| matches!(child.try_wait(), Ok(None))) {
        thread::sleep(Duration::from_millis(10));
    }
}
/// 找命令可能要问一遍终端，不挡着别的。
pub fn start(ask: Ask) {
    RUNNING.lock().unwrap().insert(ask.id.clone(), Running::default());
    thread::spawn(move || {
        let one = known(&ask.link.kind).expect("认识才会来");
        let mut ask = ask;
        let done = place(one).and_then(|path| {
            let go = |ask: &Ask| if one.agent.is_empty() { run(ask, one, &path) } else { talk(ask, one, &path) };
            shape::begin(&mut ask)?;
            let first = go(&ask)?;
            match shape::settle(&mut ask, first, None)? {
                Ok(done) => Ok(done),
                Err(used) => {
                    let second = go(&ask)?;
                    shape::settle(&mut ask, second, Some(used))?.map_err(|_| shape::failed(&ask.link.name))
                }
            }
        });
        shape::forget(&ask.id);
        let canceled = RUNNING.lock().unwrap().remove(&ask.id).is_none_or(|one| one.canceled);
        if canceled { tell(&json!({ "id": ask.id, "failed": "", "why": "stopped" })) } else { answered(&ask.id, done) }
    });
}
fn run(ask: &Ask, one: &Known, path: &Path) -> Done<Answer> {
    let (mut args, text) = line(ask)?;
    // .cmd 的参数里不能换行
    if path.extension().is_some_and(|end| end == "cmd") {
        args.iter_mut().for_each(|one| *one = one.replace(['\r', '\n'], " "));
    }
    let mut command = caged(one, path)?;
    command.args(args);
    let (mut into, out, errors) = open(&ask.id, command)?;
    thread::spawn(move || into.write_all(text.as_bytes()));
    let mut heard = Heard { answer: Answer { session: ask.session.clone(), ..Answer::default() }, ..Heard::default() };
    for line in BufReader::new(out).split(b'\n').map_while(std::io::Result::ok) {
        let Ok(d) = serde_json::from_slice(&line) else { continue };
        let text = heard.line(ask.link.kind == "claude", &d);
        if !text.is_empty() {
            add(&ask.id, &text);
        }
    }
    leave(&ask.id);
    if heard.said.is_empty() || !heard.wrong.is_empty() {
        return Err(trouble(one, &if heard.wrong.is_empty() { last_lines(&errors.join().unwrap_or_default()) } else { heard.wrong }));
    }
    if !ask.keep {
        heard.answer.session.clear();
    }
    Ok(heard.answer)
}
fn last_lines(errors: &str) -> String {
    let lines: Vec<_> = errors.lines().filter(|line| !line.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(3)..].join("\n")
}
/// 用 ACP 说话的那几个。
fn talk(ask: &Ask, one: &Known, path: &Path) -> Done<Answer> {
    let mut command = caged(one, path)?;
    command.args(one.agent);
    let (into, out, errors) = open(&ask.id, command)?;
    let done = agent::ask(ask, into, BufReader::new(out), &data_folder().join("empty"));
    if let Some(child) = RUNNING.lock().unwrap().get(&ask.id).and_then(|one| one.child.as_ref()) {
        end(child);
    }
    leave(&ask.id);
    done.map_err(|error| match error {
        agent::Wrong::Known(known) => known,
        agent::Wrong::Said(why) => trouble(one, &if why.is_empty() { last_lines(&errors.join().unwrap_or_default()) } else { why }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(kind: &str, session: &str, keep: bool, images: &[&str]) -> Ask {
        Ask::new(&json!({ "id": "1", "link": { "kind": kind }, "model": "m", "system": "S", "session": session, "keep": keep, "turns": [
            { "role": "user", "text": "a" }, { "role": "assistant", "text": "b" }, { "role": "user", "text": "c", "images": images },
        ] }))
    }
    #[test]
    fn asks_in_the_words_each_command_knows() {
        let (args, text) = line(&ask("claude", "", false, &[])).unwrap();
        assert_eq!(args.join(" "), "-p --safe-mode --output-format stream-json --verbose --include-partial-messages --strict-mcp-config --tools  --no-session-persistence --append-system-prompt S --model m");
        assert_eq!(text, "User: a\n\nAssistant: b\n\nUser: c");
        // 图直接放在话里，不给它读文件的工具
        let (args, text) = line(&ask("claude", "s", true, &["/没有/1.png"])).unwrap();
        assert!(args.windows(2).any(|two| two == ["--tools", ""]) && args.ends_with(&["--input-format".into(), "stream-json".into()]) && !args.contains(&"--no-session-persistence".into()));
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap()["message"]["content"][0]["text"], "c");
        let (args, text) = line(&ask("codex", "s1", true, &["/x/1.png"])).unwrap();
        assert_eq!((args.join(" ").as_str(), text.as_str()), ("exec resume --json --skip-git-repo-check --ignore-user-config -c sandbox_mode=\"read-only\" -m m -i /x/1.png s1 -", "c"));
        let (args, text) = line(&ask("codex", "", false, &[])).unwrap();
        assert!(args.join(" ") == "exec --json --skip-git-repo-check --ignore-user-config -c sandbox_mode=\"read-only\" --ephemeral -m m -" && text.starts_with("S\n\nUser: a"));
    }
    #[test]
    fn hears_both_commands() {
        let mut one = Heard::default();
        let mut hear = |claude, d: Value| one.line(claude, &d);
        assert_eq!(hear(true, json!({ "session_id": "s", "event": { "type": "content_block_start", "content_block": { "type": "text" } } })), "");
        assert_eq!(hear(true, json!({ "event": { "delta": { "type": "text_delta", "text": "你" } } })), "你");
        assert_eq!(hear(true, json!({ "event": { "type": "content_block_start", "content_block": { "type": "text" } } })), "\n\n");
        assert_eq!(hear(true, json!({ "type": "result", "result": "你", "usage": { "input_tokens": 1, "cache_read_input_tokens": 2, "output_tokens": 3 } })), "");
        assert_eq!(hear(false, json!({ "type": "item.completed", "item": { "type": "agent_message", "text": "b" } })), "\n\nb");
        hear(false, json!({ "type": "error", "message": "坏了" }));
        assert_eq!((one.answer.session.as_str(), one.wrong.as_str(), one.answer.used), ("s", "坏了", [3, 3]));
    }
    #[test]
    fn tells_signing_in_from_running_out() {
        let why = |said: &str| trouble(&ALL[0], said).why;
        assert_eq!((why("Not logged in · Please run /login"), why("You've hit your usage limit"), why("boom"), why("")), ("signin", "limit", "other", "other"));
    }
    #[cfg(unix)]
    #[test]
    fn runs_a_command_and_hears_why_it_failed() {
        use std::os::unix::fs::PermissionsExt;
        let file = env::temp_dir().join(format!("atlas-fake-{}", std::process::id()));
        let go = |script: &str| {
            fs::write(&file, format!("#!/bin/sh\ncat > /dev/null\n{script}\n")).unwrap();
            fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
            RUNNING.lock().unwrap().insert("1".into(), Running::default());
            run(&ask("claude", "", true, &[]), &ALL[0], &file)
        };
        let done = go(r#"echo '{"session_id":"s","type":"result","result":"好","usage":{"output_tokens":2}}'"#).unwrap();
        assert_eq!((done.session.as_str(), done.used), ("s", [0, 2]));
        assert_eq!(go("echo 'Not logged in. Please run /login' >&2; exit 1").err().unwrap().why, "signin");
        assert_eq!(go("exit 1").err().unwrap().why, "other");
        fs::remove_file(file).unwrap();
    }
}
