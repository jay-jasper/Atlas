//! Claude Code 和 Codex 的会话在忙、在等，还是做完了：在它们的设置里加几行钩子，钩子把状态写成小文件，这里看着。
//!
//! 改哪个文件、加哪几行、钩子运行什么，都写死在这里：工具只能说“连”和“断”，不能让它们运行别的，也看不到设置里的内容。
//! 每个工具有自己的一份钩子，放在自己的数据文件夹里，路径就是认自己那几行的标记。

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::mpsc::{RecvTimeoutError, channel},
    time::{Duration, UNIX_EPOCH},
};

use notify::{EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use serde_json::{Value, json, ser::PrettyFormatter};

use crate::{Done, Trouble, Work, backup, place};

/// 只取编号、文件夹、发生了什么、是哪个进程，和终端自己的联系地址（用来跳回去）；说了什么一个字都不留。
/// 不改变状态的通知（登录好了、插件说句话）在这里就跳过：文件是整份换掉的，写进去就把原来的状态盖没了。
/// 写不成也不出声、不报错：它坏了，不能连累用户的会话。
/// Windows 上是 `win/hook_main.rs` 编出来的小程序，记的一样。
#[cfg(not(windows))]
const SCRIPT: &str = r#"#!/bin/sh
# Atlas：告诉 Atlas 这个 AI 会话在忙、在等你，还是做完了。不记内容，不影响它。
F="${0%/*}/events"
[ -d "$F" ] || exit 0
D=$(/bin/cat)
g() { printf %s "$D" | /usr/bin/plutil -extract "$1" raw -o - - 2>/dev/null; }
S=$(g session_id)
case "$S" in ''|*[!A-Za-z0-9-]*) exit 0 ;; esac
E=$(g hook_event_name); W=$(g cwd); N=
if [ "$E" = Notification ]; then
  N=$(g notification_type)
  case "$N" in
    permission_prompt|elicitation_dialog|elicitation_url_dialog|elicitation_complete|elicitation_response|agent_needs_input|agent_completed|quota_auto_resume_fired|quota_auto_resume_stale) ;;
    idle_prompt) { read -r _; read -r A; read -r B; } < "$F/$S"
      case "$A $B" in Stop*|Interrupt*|*agent_completed*) exit 0 ;; esac ;;
    *) exit 0 ;;
  esac
fi
printf '%s\n%s\n%s\n%s\n%s\n%s\n%s\n%s\n' "$1" "$E" "$N" "$PPID" "$W" "${TMUX%%,*}" "$WEZTERM_UNIX_SOCKET" "$KITTY_LISTEN_ON" > "$F/.$S.$$" && /bin/mv -f "$F/.$S.$$" "$F/$S"
exit 0
"#;

/// Claude Code 从哪一版起认得，照官方更新说明（github.com/anthropics/claude-code 的 CHANGELOG.md）。
/// 旧版遇到不认识的名字：2.1.101 以前整份设置都不算，之后到加进来以前每次打开都弹警告
/// （code.claude.com/docs/en/hooks 的 PreSkillShellCommand 一节、settings 的 Fix a broken settings file）。所以没到那一版的不写。
const CLAUDE: &[(&str, &str)] = &[
    ("SessionStart", ""), ("UserPromptSubmit", ""), ("PostToolUse", ""), ("Notification", ""), ("Stop", ""),
    ("SessionEnd", "1.0.85"), ("PermissionRequest", "2.0.45"), ("StopFailure", "2.1.78"), ("PostToolUseFailure", "2.1.119"), ("Interrupt", "2.1.335"),
];
/// Codex 遇到不认识的名字会直接跳过（openai/codex 的 HookEventsToml 不拒绝多出来的），不用看版本。
const CODEX: &[&str] = &["SessionStart", "UserPromptSubmit", "PostToolUse", "PermissionRequest", "Stop", "SessionEnd", "Interrupt"];

#[derive(Clone, Copy, PartialEq, Debug)]
enum Who {
    Claude,
    Codex,
}
impl Who {
    const ALL: [Who; 2] = [Who::Claude, Who::Codex];
    fn of(data: &Value) -> Result<Self, Trouble> {
        Self::ALL.into_iter().find(|who| data["who"] == who.name()).ok_or_else(|| Trouble("failed:who".into()))
    }
    fn name(self) -> &'static str {
        match self { Self::Claude => "claude", Self::Codex => "codex" }
    }
    fn settings(self, home: &Path) -> PathBuf {
        home.join(match self { Self::Claude => ".claude/settings.json", Self::Codex => ".codex/hooks.json" })
    }
    fn events(self, version: &str) -> Vec<&'static str> {
        match self {
            Self::Codex => CODEX.to_vec(),
            Self::Claude => CLAUDE.iter().filter(|(_, since)| reached(version, since)).map(|(event, _)| *event).collect(),
        }
    }
}
fn numbers(version: &str) -> [u32; 3] {
    let mut all = version.split('.').map(|part| part.parse().unwrap_or(0));
    std::array::from_fn(|_| all.next().unwrap_or(0))
}
/// `a` 到没到 `b` 这一版。不知道的（空的）只当最旧的。
fn reached(a: &str, b: &str) -> bool {
    b.is_empty() || numbers(a) >= numbers(b)
}

// ---- 只改自己那几行 ----

/// 一个对象或者一串里的一样：`from` 是开头（对象的从名字算），`value` 到 `to` 是值。
struct Part {
    key: String,
    from: usize,
    value: usize,
    to: usize,
}
struct Parts {
    open: usize,
    /// `}` 或 `]` 的位置。
    close: usize,
    all: Vec<Part>,
}
impl Parts {
    /// 同名的写了两次，算后面那个，和它们自己读的时候一样。
    fn get(&self, key: &str) -> Option<usize> {
        self.all.iter().rposition(|one| one.key == key)
    }
}
fn broken() -> Trouble {
    // 出错的话里不带内容
    Trouble("failed:notJson".into())
}
/// `at` 是 `{` 或 `[` 的位置。整份要已经能读懂。
fn parts(text: &str, at: usize) -> Result<Parts, Trouble> {
    let bytes = text.as_bytes();
    let blank = |mut i: usize| { while bytes.get(i).is_some_and(u8::is_ascii_whitespace) { i += 1; } i };
    // 值交给 serde 走一遍，不自己数引号和括号
    let end = |from: usize| {
        let mut words = serde_json::Deserializer::from_str(&text[from..]).into_iter::<serde::de::IgnoredAny>();
        words.next().and_then(Result::ok).map(|_| from + words.byte_offset()).ok_or_else(broken)
    };
    let named = bytes.get(at) == Some(&b'{');
    let (mut all, mut i) = (vec![], blank(at + 1));
    while !matches!(bytes.get(i), Some(b'}' | b']')) {
        let from = i;
        let (mut key, mut value) = (String::new(), i);
        if named {
            let to = end(i)?;
            key = serde_json::from_str(&text[i..to]).map_err(|_| broken())?;
            value = blank(blank(to) + 1);
        }
        let to = end(value)?;
        all.push(Part { key, from, value, to });
        i = blank(to);
        if bytes.get(i) == Some(&b',') {
            i = blank(i + 1);
        }
    }
    Ok(Parts { open: at, close: i, all })
}
/// 去掉第几样，连同一个逗号。
fn cut(text: &str, all: &Parts, n: usize) -> String {
    let (from, to) = match (n, all.all.get(n + 1)) {
        (0, None) => (all.open + 1, all.close),
        (0, Some(next)) => (all.all[0].from, next.from),
        _ => (all.all[n - 1].to, all.all[n].to),
    };
    format!("{}{}", &text[..from], &text[to..])
}
/// 加在最后。`deep` 是第几层，`tab` 是一层缩进多少。
fn put(text: &str, all: &Parts, piece: &str, deep: usize, tab: &str) -> String {
    let piece = piece.replace('\n', &format!("\n{}", tab.repeat(deep)));
    match all.all.last() {
        Some(last) => format!("{},\n{}{piece}{}", &text[..last.to], tab.repeat(deep), &text[last.to..]),
        None => format!("{}\n{}{piece}\n{}{}", &text[..=all.open], tab.repeat(deep), tab.repeat(deep - 1), &text[all.close..]),
    }
}

#[derive(Serialize)]
struct Group {
    hooks: [Hook; 1],
}
#[derive(Serialize)]
struct Hook {
    r#type: &'static str,
    command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    args: Option<[&'static str; 1]>,
    timeout: u8,
}
/// 脚本不在了（Atlas 的数据删掉了）也不报错，照样算做完。要用 `exec`：脚本靠上一级是谁认会话，中间不能隔着一个马上就没的 shell。
fn command(hook: &str, who: Who) -> String {
    let hook = tool::quoted(hook);
    format!("[ -x {hook} ] || exit 0; exec {hook} {}", who.name())
}
/// Windows 上怎么写，两家不一样。没在真机上跑过。
/// Claude Code 2.1.139 起能直接启动一个程序（`args`），不经过 shell；更早的用 Git Bash。看不出是哪一版的也用新写法，旧版会当成没带参数，小程序照样认作 Claude。
/// Codex 看用户用的是哪个 shell，可能是 cmd 也可能是 PowerShell，这一句两个都认。
fn on_windows(hook: &str, who: Who, version: &str) -> (String, Option<[&'static str; 1]>) {
    let straight = hook.replace('\\', "/");
    match who {
        Who::Codex => (format!("cmd /d /c \"{hook}\" {}", who.name()), None),
        Who::Claude if version.is_empty() || reached(version, "2.1.139") => (straight, Some([who.name()])),
        Who::Claude => { let hook = format!("'{}'", straight.replace('\'', "'\\''")); (format!("[ -x {hook} ] || exit 0; exec {hook} {}", who.name()), None) }
    }
}
fn pretty(value: &impl Serialize, tab: &str) -> Result<String, Trouble> {
    let mut out = vec![];
    value.serialize(&mut serde_json::Serializer::with_formatter(&mut out, PrettyFormatter::with_indent(tab.as_bytes())))?;
    Ok(String::from_utf8_lossy(&out).into_owned())
}

/// 整份能读懂，钩子那一项的样子也对，才敢动。
fn check(text: &str) -> Result<Value, Trouble> {
    let all: Value = serde_json::from_str(text).map_err(|_| broken())?;
    let fine = all.is_object() && match &all["hooks"] {
        Value::Null => all.get("hooks").is_none(),
        Value::Object(hooks) => hooks.values().all(Value::is_array),
        _ => false,
    };
    if fine { Ok(all) } else { Err(broken()) }
}
fn on_windows_ours(command: &str, hook: &str) -> bool {
    let plain = |text: &str| text.replace("'\\''", "'").replace('\\', "/").to_lowercase();
    plain(command).contains(&plain(hook))
}
fn ours(group: &Value, hook: &str) -> bool {
    group["hooks"].as_array().into_iter().flatten().filter_map(|one| one["command"].as_str()).any(|command| if cfg!(windows) { on_windows_ours(command, hook) } else { command.contains(&tool::quoted(hook)) })
}
/// 现在装着自己的有哪几个。
fn installed(all: &Value, hook: &str) -> Vec<String> {
    all["hooks"].as_object().into_iter().flatten().filter(|(_, groups)| groups.as_array().is_some_and(|groups| groups.iter().any(|one| ours(one, hook)))).map(|(event, _)| event.clone()).collect()
}
fn root(text: &str) -> usize {
    text.find('{').unwrap_or_default()
}
fn without(text: &str, hook: &str) -> Result<String, Trouble> {
    let mut text = text.to_owned();
    // 去掉一样，位置就都变了，所以每次重新找
    'again: loop {
        let all = parts(&text, root(&text))?;
        let Some(at) = all.get("hooks") else { return Ok(text) };
        let hooks = parts(&text, all.all[at].value)?;
        for (n, event) in hooks.all.iter().enumerate() {
            let groups = parts(&text, event.value)?;
            for (m, group) in groups.all.iter().enumerate() {
                if !ours(&serde_json::from_str(&text[group.value..group.to]).map_err(|_| broken())?, hook) {
                    continue;
                }
                // 只剩自己的，就连外面那层一起去掉
                text = if groups.all.len() > 1 { cut(&text, &groups, m) } else if hooks.all.len() > 1 { cut(&text, &hooks, n) } else { cut(&text, &all, at) };
                continue 'again;
            }
        }
        return Ok(text);
    }
}
/// 改好的整份。读不懂就不碰它。
fn change(text: &str, who: Who, hook: &str, on: bool, version: &str) -> Result<String, Trouble> {
    let text = if text.trim().is_empty() { "{}\n" } else { text };
    check(text)?;
    let clean = without(text, hook)?;
    if !on {
        check(&clean)?;
        return Ok(clean);
    }
    let tab = clean.split('\n').skip(1).find_map(|line| line.split_once('"').map(|(gap, _)| gap).filter(|gap| !gap.is_empty() && gap.trim().is_empty())).unwrap_or("  ").to_owned();
    let mut new = clean.clone();
    for event in who.events(version) {
        // 这两个 Codex 最多给 3 秒
        let timeout = if who == Who::Codex && (event == "SessionEnd" || event == "Interrupt") { 3 } else { 5 };
        let (command, args) = if cfg!(windows) { on_windows(hook, who, version) } else { (command(hook, who), None) };
        let group = Group { hooks: [Hook { r#type: "command", command, args, timeout }] };
        let all = parts(&new, root(&new))?;
        new = match all.get("hooks") {
            None => put(&new, &all, &format!("\"hooks\": {}", pretty(&json!({ event: [group] }), &tab)?), 1, &tab),
            Some(at) => {
                let hooks = parts(&new, all.all[at].value)?;
                match hooks.get(event) {
                    None => put(&new, &hooks, &format!("\"{event}\": {}", pretty(&[group], &tab)?), 2, &tab),
                    Some(at) => put(&new, &parts(&new, hooks.all[at].value)?, &pretty(&group, &tab)?, 3, &tab),
                }
            }
        };
    }
    // 再对一遍：除了自己那几行，别的都没变
    check(&new)?;
    if check(&without(&new, hook)?)? != check(&clean)? {
        return Err(Trouble("failed:hooks".into()));
    }
    Ok(new)
}

// ---- 读写 ----

fn hook_of(data: &Value) -> Result<PathBuf, Trouble> {
    let home = data["home"].as_str().filter(|home| !home.is_empty()).ok_or_else(|| Trouble("failed:home".into()))?;
    Ok(Path::new(home).join(if cfg!(windows) { "hook.exe" } else { "hook.sh" }))
}
fn text_of(path: &Path) -> Result<Option<String>, Trouble> {
    match fs::read(path) {
        // 读不了要说，不能当成空的
        Ok(data) => String::from_utf8(data).map(Some).map_err(|_| broken()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}
/// 先写到旁边再换上去。`same` 是看着没变才换。
fn save(path: &Path, text: &str, mode: Option<u32>, same: impl Fn() -> Result<bool, Trouble>) -> Result<(), Trouble> {
    let draft = tool::temporary(path);
    let done = (|| {
        let mut file = fs::File::create(&draft)?;
        // 权限照旧；新的脚本要能运行
        if let Ok(old) = path.metadata() {
            file.set_permissions(old.permissions())?;
        }
        #[cfg(unix)]
        if let Some(mode) = mode {
            file.set_permissions(std::os::unix::fs::PermissionsExt::from_mode(mode))?;
        }
        #[cfg(windows)]
        let _ = mode;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        if !same()? {
            return Err(Trouble("failed:changedFile".into()));
        }
        Ok(fs::rename(&draft, path)?)
    })();
    if done.is_err() {
        _ = fs::remove_file(&draft);
    }
    done
}
/// 脚本和放状态的文件夹。Atlas 更新了，已经连着的也换成新的脚本。
fn ready(hook: &Path) -> Result<PathBuf, Trouble> {
    let events = hook.with_file_name("events");
    fs::create_dir_all(&events)?;
    #[cfg(not(windows))]
    if fs::read(hook).ok().as_deref() != Some(SCRIPT.as_bytes()) {
        save(hook, SCRIPT, Some(0o755), || Ok(true))?;
    }
    #[cfg(windows)]
    {
        let new = fs::read(std::env::current_exe()?.with_file_name("atlas-hook.exe")).map_err(|_| Trouble("failed:atlas-hook is missing".into()))?;
        if fs::read(hook).ok().as_ref() != Some(&new) {
            // 正在运行的能改名、不能盖
            let old = hook.with_extension("old.exe");
            _ = fs::remove_file(&old);
            _ = fs::rename(hook, &old);
            fs::write(hook, new)?;
        }
    }
    Ok(events)
}

/// 装的是哪一版：只看安装的位置和它的 package.json，不运行它，不读它的设置。装了几份就取最旧的，有一份看不出来就当都不知道。
#[cfg(windows)]
fn version_of(who: Who, home: &Path, _: &[&str]) -> Option<String> {
    let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let program = format!("{}.exe", who.name());
    let alone = [Some(home.join(".local/bin")), var("LOCALAPPDATA").map(|at| at.join("Microsoft/WinGet/Links"))].into_iter().flatten().map(|at| at.join(&program)).filter(|at| at.exists());
    let newest = || fs::read_dir(home.join(".local/share").join(who.name()).join("versions")).ok()?.flatten().filter_map(|one| version_in(&one.file_name().to_string_lossy())).max_by_key(|one| numbers(one));
    let alone = alone.map(|at| crate::win::version(&at).and_then(|one| version_in(&one.split('.').take(3).collect::<Vec<_>>().join("."))).or_else(newest));
    let package = match who { Who::Claude => "@anthropic-ai/claude-code", Who::Codex => "@openai/codex" };
    let shared = [var("APPDATA").map(|at| at.join("npm")), var("ProgramFiles").map(|at| at.join("nodejs")), var("NVM_SYMLINK")].into_iter().flatten().map(|at| at.join("node_modules").join(package).join("package.json")).filter(|at| at.exists());
    let shared = shared.map(|at| serde_json::from_slice::<Value>(&fs::read(at).ok()?).ok()?["version"].as_str().map(str::to_owned));
    let all: Option<Vec<String>> = alone.chain(shared).collect();
    all?.into_iter().min_by_key(|version| numbers(version))
}
#[cfg(not(windows))]
fn version_of(who: Who, home: &Path, system: &[&str]) -> Option<String> {
    let mut places: Vec<PathBuf> = [".local/bin", ".claude/local", ".bun/bin", ".npm-global/bin", "Library/pnpm", ".volta/bin"].iter().map(|one| home.join(one)).chain(system.iter().map(PathBuf::from)).collect();
    for root in [".nvm/versions/node", ".local/share/mise/installs/node", ".local/share/fnm/node-versions"] {
        for one in fs::read_dir(home.join(root)).into_iter().flatten().flatten() {
            places.extend([one.path().join("bin"), one.path().join("installation/bin")]);
        }
    }
    let one = |place: PathBuf| {
        let real = place.canonicalize().ok()?;
        for folder in real.ancestors().skip(1).take(4) {
            let about: Option<Value> = fs::read(folder.join("package.json")).ok().and_then(|data| serde_json::from_slice(&data).ok());
            if let Some(about) = about.filter(|about| about["name"].as_str().is_some_and(|name| name.contains(who.name()))) {
                return about["version"].as_str().map(str::to_owned);
            }
        }
        // 位置里 node 自己的版本号不算
        let real = real.to_string_lossy().into_owned();
        if real.contains("node") { None } else { version_in(&real) }
    };
    let all: Option<Vec<String>> = places.into_iter().map(|place| place.join(who.name())).filter(|place| place.exists()).map(one).collect();
    all?.into_iter().min_by_key(|version| numbers(version))
}
/// `2.1.335` 这样的号，从安装的位置里找。
fn version_in(path: &str) -> Option<String> {
    let fine = |part: &&str| { let all: Vec<&str> = part.split('.').collect(); all.len() == 3 && all.iter().all(|one| !one.is_empty() && one.bytes().all(|c| c.is_ascii_digit())) };
    path.split(|c: char| !c.is_ascii_digit() && c != '.').find(fine).map(str::to_owned)
}
const SYSTEM: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

/// 装没装、连没连、要不要更新。设置里写了什么，一个字也不说。
pub fn look(data: &Value) -> Done {
    let (who, hook) = (Who::of(data)?, hook_of(data)?);
    let (home, hook) = (place::home(), hook.to_string_lossy().into_owned());
    let path = who.settings(&home);
    let version = version_of(who, &home, SYSTEM).unwrap_or_default();
    let mut now = match text_of(&path)?.filter(|text| !text.trim().is_empty()) {
        Some(text) => installed(&check(&text)?, &hook),
        None => vec![],
    };
    let mut wanted: Vec<_> = who.events(&version).into_iter().map(str::to_owned).collect();
    (now.sort(), wanted.sort());
    // 少了新的，或者装着它不认识的。版本看不出来时不催
    let old = !now.is_empty() && now != wanted && (who == Who::Codex || !version.is_empty());
    Ok(json!({ "installed": path.parent().is_some_and(Path::exists), "on": !now.is_empty(), "old": old, "version": version }))
}
fn turn(who: Who, hook: &Path, on: bool) -> Result<(), Trouble> {
    let home = place::home();
    // 设置文件可能是个替身，改它指着的那个，替身留着
    let path = who.settings(&home);
    let path = path.canonicalize().unwrap_or(path);
    let old = text_of(&path)?;
    if on {
        if !path.parent().is_some_and(Path::exists) {
            return Err(Trouble("gone:".into()));
        }
        ready(hook)?;
    } else if old.is_none() {
        return Ok(());
    }
    let version = version_of(who, &home, SYSTEM).unwrap_or_default();
    let new = change(old.as_deref().unwrap_or_default(), who, &hook.to_string_lossy(), on, &version)?;
    if old.as_ref() == Some(&new) || (!on && old.as_ref().is_some_and(|old| old.trim().is_empty())) {
        return Ok(());
    }
    if let (Some(old), Some(home)) = (&old, hook.parent()) {
        backup::keep(old, &format!("{} {}", who.name(), tool::name_of(&path)), home)?;
    }
    save(&path, &new, None, || Ok(text_of(&path)? == old))
}
pub fn connect(data: &Value) -> Done {
    turn(Who::of(data)?, &hook_of(data)?, true)?;
    Ok(Value::Null)
}
/// 没写哪一家就是两家都断。一家没成不耽误另一家。
pub fn disconnect(data: &Value) -> Done {
    let hook = hook_of(data)?;
    let all = if data["who"].is_null() { Who::ALL.to_vec() } else { vec![Who::of(data)?] };
    all.into_iter().map(|who| turn(who, &hook, false)).fold(Ok(()), |all, one| all.and(one))?;
    Ok(Value::Null)
}

/// 钩子写下的一份。后三样是 tmux、WezTerm、kitty 的联系地址，没有就是空的。
fn note(path: &Path) -> Option<Value> {
    let id = path.file_name()?.to_str().filter(|name| !name.starts_with('.'))?;
    let text = fs::read_to_string(path).ok()?;
    let lines: Vec<&str> = text.split('\n').collect();
    let at = path.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
    let line = |n: usize| lines.get(n).copied().unwrap_or_default();
    (lines.len() >= 5).then(|| json!({ "id": id, "who": line(0), "event": line(1), "kind": line(2), "pid": line(3).parse::<u32>().unwrap_or(0), "folder": line(4), "tmux": line(5), "wezterm": line(6), "kitty": line(7), "at": at }))
}
/// 全部会话，新的在前。结束了的收走。
fn notes(events: &Path) -> Vec<Value> {
    let mut all: Vec<Value> = fs::read_dir(events).into_iter().flatten().flatten().filter_map(|one| {
        let note = note(&one.path())?;
        if note["event"] == "SessionEnd" {
            _ = fs::remove_file(one.path());
            return None;
        }
        Some(note)
    }).collect();
    all.sort_by_key(|one| std::cmp::Reverse(one["at"].as_u64()));
    all
}
/// 一开始说一次全部，之后有变化马上说。
pub fn listen(data: &Value, work: &Work) -> Done {
    let events = ready(&hook_of(data)?)?;
    let trouble = |error: notify::Error| Trouble(format!("failed:{error}"));
    let (to, from) = channel();
    let mut watcher = notify::recommended_watcher(move |event| _ = to.send(event)).map_err(trouble)?;
    watcher.watch(&events, RecursiveMode::NonRecursive).map_err(trouble)?;
    let mut last = None;
    while !work.stopped() {
        let now = notes(&events);
        if last.as_ref() != Some(&now) {
            work.say(json!(now));
            last = Some(now);
        }
        // 等到有变化为止。一次钩子会来好几条，攒一小下再读
        while !work.stopped() {
            match from.recv_timeout(Duration::from_millis(500)) {
                Ok(Ok(event)) if matches!(event.kind, EventKind::Access(_)) => {}
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Err(Trouble("failed:watch".into())),
                _ => {
                    std::thread::sleep(Duration::from_millis(30));
                    while from.try_recv().is_ok() {}
                    break;
                }
            }
        }
    }
    Ok(Value::Null)
}
/// 进程已经没了的会话，它的那份收走。
pub fn forget(data: &Value) -> Done {
    let id = data["id"].as_str().filter(|id| !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')).ok_or_else(|| Trouble("gone:".into()))?;
    _ = fs::remove_file(hook_of(data)?.with_file_name("events").join(id));
    Ok(Value::Null)
}

#[cfg(all(test, unix))]
mod tests {
    use std::process::{Command, Stdio};

    use super::*;
    use crate::tests::scratch;

    const HOOK: &str = "/a b/it's/hook.sh";
    fn events(text: &str) -> Vec<String> {
        installed(&check(text).unwrap(), HOOK)
    }

    #[test]
    fn added_then_removed_leaves_every_letter_as_it_was() {
        let mine = r#"{"hooks": [{"type": "command", "command": "mine"}]}"#;
        for text in [
            "{\n  \"model\": \"x\",\n  \"hooks\": {\n    \"Stop\": [\n      {\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": \"mine\"\n          }\n        ]\n      }\n    ]\n  },\n  \"z\": 1\n}\n".to_owned(),
            // 写得不整齐的、带密钥的、名字里有括号的，也一个字符都不动
            format!("{{ \"env\": {{\"KEY\":   \"}}, \\\"hooks\\\": {{\"}}, \"n\": 1.0,\n\t\"hooks\": {{ \"Stop\": [{mine},{mine}], \"Other\": [ {mine} ] }} }}"),
            format!("{{\"hooks\":{{\"Notification\":[{mine}]}},\"a\":[1,2]}}"),
            "{\n    \"model\": \"中文\"\n}".into(), "{\"a\":1}".into(), "{}\n".into(), "{ }".into(),
        ] {
            for who in Who::ALL {
                let on = change(&text, who, HOOK, true, "2.1.335").unwrap();
                assert_eq!(events(&on).len(), who.events("2.1.335").len(), "{on}");
                assert_eq!(change(&on, who, HOOK, true, "2.1.335").unwrap(), on, "再连一次不多加");
                let off = change(&on, who, HOOK, false, "").unwrap();
                assert_eq!(off.replace("{ }", "{}"), text.replace("{ }", "{}"));
            }
        }
        assert_eq!(change(&change("", Who::Codex, HOOK, true, "").unwrap(), Who::Codex, HOOK, false, "").unwrap(), "{}\n");
    }

    #[test]
    fn a_file_it_cannot_read_is_left_alone() {
        for bad in ["{ bad", "[]", "{\"hooks\":[]}", "{\"hooks\":null}", "{\"hooks\":{\"Stop\":{}}}", "{\"a\":1} // 说明"] {
            assert_eq!(change(bad, Who::Claude, HOOK, true, ""), Err(broken()), "{bad}");
        }
    }

    #[test]
    fn only_what_this_version_knows() {
        let at = |version: &str| events(&change("", Who::Claude, HOOK, true, version).unwrap());
        let has = |version: &str, event: &str| at(version).iter().any(|one| one == event);
        assert!(has("2.1.334", "StopFailure") && has("2.1.334", "PostToolUseFailure") && !has("2.1.334", "Interrupt") && has("2.1.335", "Interrupt") && !has("2.0.44", "PermissionRequest"));
        // 看不出是哪一版，只写最早就有的
        assert_eq!(at("").len(), 5);
        assert!(!reached("2.1.99", "2.1.335") && reached("3.0.0", "2.1.335"));
        // 更新：多的去掉，少的加上
        let old = change("", Who::Claude, HOOK, true, "2.1.335").unwrap();
        assert_eq!(events(&change(&old, Who::Claude, HOOK, true, "2.1.77").unwrap()), at("2.1.77"));
        let codex: Value = serde_json::from_str(&change("", Who::Codex, HOOK, true, "").unwrap()).unwrap();
        let seconds = |event: &str| codex["hooks"][event][0]["hooks"][0]["timeout"].clone();
        assert_eq!((seconds("Interrupt"), seconds("SessionEnd"), seconds("Stop")), (json!(3), json!(3), json!(5)));
        assert!(codex["hooks"].get("Notification").is_none());
    }

    #[test]
    fn windows_lines_need_no_shell_or_suit_both() {
        let hook = r"C:\Users\a b\hook.exe";
        assert_eq!(on_windows(hook, Who::Claude, "2.1.335"), ("C:/Users/a b/hook.exe".into(), Some(["claude"])));
        assert_eq!(on_windows(hook, Who::Claude, "2.1.100"), ("[ -x 'C:/Users/a b/hook.exe' ] || exit 0; exec 'C:/Users/a b/hook.exe' claude".into(), None));
        assert_eq!(on_windows(hook, Who::Codex, "").0, r#"cmd /d /c "C:\Users\a b\hook.exe" codex"#);
        for hook in [hook, r"C:\Users\it's\hook.exe"] {
            for (who, version) in [(Who::Claude, "2.1.335"), (Who::Claude, "2.1.100"), (Who::Codex, "")] {
                assert!(on_windows_ours(&on_windows(hook, who, version).0, hook));
            }
        }
        assert!(!on_windows_ours("powershell -File other.ps1", hook));
    }

    #[test]
    fn finds_the_version_without_running_it() {
        assert_eq!(version_in("/x/claude/versions/2.1.335").as_deref(), Some("2.1.335"));
        assert_eq!((version_in("/opt/homebrew/bin/claude"), version_in("/x/1.2.3.4/claude")), (None, None));
        let (_keep, home) = scratch("work-agents-version");
        let put = |path: &str, text: &str| { let path = home.join(path); fs::create_dir_all(path.parent().unwrap()).unwrap(); fs::write(path, text).unwrap(); };
        put("lib/versions/2.1.335", "");
        fs::create_dir_all(home.join(".local/bin")).unwrap();
        std::os::unix::fs::symlink(home.join("lib/versions/2.1.335"), home.join(".local/bin/claude")).unwrap();
        assert_eq!(version_of(Who::Claude, &home, &[]).as_deref(), Some("2.1.335"));
        put(".nvm/versions/node/v22.1.0/bin/claude", "");
        assert_eq!(version_of(Who::Claude, &home, &[]), None, "有一份看不出来");
        put(".nvm/versions/node/v22.1.0/package.json", r#"{"name":"@anthropic-ai/claude-code","version":"2.0.9"}"#);
        assert_eq!(version_of(Who::Claude, &home, &[]).as_deref(), Some("2.0.9"), "取最旧的");
    }

    /// 钩子收到一条，返回它记下了什么。
    fn hear(hook: &Path, event: &str, kind: Option<&str>) -> Value {
        let mut said = json!({ "session_id": "s-1", "hook_event_name": event, "cwd": "/假的/项目", "prompt": "不该留下的话", "message": "不该留下的话" });
        if let Some(kind) = kind {
            said["notification_type"] = json!(kind);
        }
        let mut child = Command::new("/bin/sh").args(["-c", &command(&hook.to_string_lossy(), Who::Claude)]).env("TMUX", "/tmp/a b,12,0").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        _ = child.stdin.take().unwrap().write_all(said.to_string().as_bytes());
        let done = child.wait_with_output().unwrap();
        assert!(done.status.success() && done.stdout.is_empty() && done.stderr.is_empty(), "{event}: {}", String::from_utf8_lossy(&done.stderr));
        notes(&hook.with_file_name("events")).pop().unwrap_or_default()
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn the_hook_keeps_the_state_and_nothing_else() {
        let (_keep, base) = scratch("work-agents 'hook");
        let hook = base.join("hook.sh");
        // 还没有脚本、没有放状态的文件夹：不出声，也不报错
        assert_eq!(hear(&hook, "Stop", None), Value::Null);
        fs::write(&hook, SCRIPT).unwrap();
        fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        assert_eq!(hear(&hook, "Stop", None), Value::Null);
        ready(&hook).unwrap();
        let first = hear(&hook, "PermissionRequest", None);
        assert_eq!(first["pid"], std::process::id(), "认得出是谁叫起来的");
        assert_eq!((&first["who"], &first["event"], &first["folder"], &first["tmux"]), (&json!("claude"), &json!("PermissionRequest"), &json!("/假的/项目"), &json!("/tmp/a b")));
        assert!(!fs::read_to_string(base.join("events/s-1")).unwrap().contains("不该留下"));
        // 不改状态的：原来是什么还是什么
        for kind in ["auth_success", "plugin_notification", "没见过的"] {
            assert_eq!(hear(&hook, "Notification", Some(kind))["event"], "PermissionRequest", "{kind}");
        }
        assert_eq!(hear(&hook, "Notification", Some("agent_needs_input"))["kind"], "agent_needs_input");
        // 做完一分钟后的“还闲着”不能把出错、停下盖成做完；老版本没有别的信号时才算
        for (event, stays) in [("StopFailure", true), ("Interrupt", true), ("Stop", true), ("UserPromptSubmit", false)] {
            hear(&hook, event, None);
            assert_eq!(hear(&hook, "Notification", Some("idle_prompt"))["event"], if stays { event } else { "Notification" });
        }
        assert_eq!(hear(&hook, "SessionEnd", None), Value::Null);
        assert_eq!(fs::read_dir(base.join("events")).unwrap().count(), 0, "没留下东西");
    }
}
