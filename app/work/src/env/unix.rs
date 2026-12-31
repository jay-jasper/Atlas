//! 只写启动文件里自己那一段。写以前先试跑、先备份。

use std::{
    collections::{BTreeMap, HashSet},
    env, fs,
    io::{Read, Write},
    os::unix::{fs::{OpenOptionsExt, PermissionsExt}, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc::{RecvTimeoutError, channel},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tool::{name_of, quoted, temporary};

use super::{Change, Result, no, var};
use crate::{Trouble, Work};

const OPEN: &str = "# >>> Atlas >>>";
const CLOSE: &str = "# <<< Atlas <<<";
/// 不列出来的：shell 自己管的，和单独改的 PATH。
const QUIET: [&str; 10] = ["_", "SHLVL", "PWD", "OLDPWD", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "PATH"];
/// 启动文件卡住了，最多等这么久。
const LONGEST: Duration = Duration::from_secs(15);

#[derive(Default, PartialEq, Debug, Serialize, Deserialize)]
struct Edits {
    back: Vec<String>,
    drop: Vec<String>,
    front: Vec<String>,
    set: BTreeMap<String, String>,
    unset: Vec<String>,
}
struct Home {
    folder: PathBuf,
    shell: String,
    user: String,
}
impl Home {
    fn find() -> Result<Self> {
        let user = match env::var("USER") {
            Ok(user) => user,
            Err(_) => tool::run("/usr/bin/id", &["-un"])?.out.trim().to_owned(),
        };
        // 从程序坞打开的应用不一定有 SHELL，问系统
        let shell = env::var("SHELL").ok().filter(|one| !one.is_empty()).or_else(|| {
            let said = tool::run("/usr/bin/dscl", &[".", "-read", &format!("/Users/{user}"), "UserShell"]).ok()?.out;
            Some(said.split_whitespace().last()?.to_owned())
        });
        Ok(Self { folder: crate::place::home(), shell: shell.unwrap_or_else(|| "/bin/zsh".into()), user })
    }
    fn bash(&self) -> bool {
        self.shell.ends_with("bash")
    }
    /// 我们写的那个文件。是快捷方式就写它指着的那个，不把快捷方式换成文件。
    fn file(&self) -> PathBuf {
        let file = self.folder.join(if self.bash() { ".bash_profile" } else { ".zshrc" });
        file.canonicalize().unwrap_or(file)
    }
}
fn whole(file: &Path) -> Result<String> {
    if !file.exists() {
        return Ok(String::new());
    }
    String::from_utf8(fs::read(file)?).or_else(|_| no(&format!("encoding {}", name_of(file))))
}
fn split<'a>(text: &'a str, name: &str) -> Result<(&'a str, Edits, &'a str)> {
    let Some(from) = text.find(&format!("{OPEN}\n")) else { return Ok((text, Edits::default(), "")) };
    let inside = &text[from + OPEN.len() + 1..];
    let Some(end) = inside.find(CLOSE) else { return no(&format!("end {name}")) };
    // 第一行是给自己看的数据
    let Some(mine) = inside[..end].lines().find_map(|line| line.strip_prefix("# ").filter(|data| data.starts_with('{'))).and_then(|data| serde_json::from_str(data).ok()) else {
        return no(&format!("odd {name}"));
    };
    let after = &inside[end + CLOSE.len()..];
    Ok((&text[..from], mine, after.strip_prefix('\n').unwrap_or(after)))
}
fn section(edits: &Edits) -> Result<String> {
    if *edits == Edits::default() {
        return Ok(String::new());
    }
    let mut out = vec![OPEN.to_owned(), format!("# {}", serde_json::to_string(edits)?)];
    // 不用外部命令，两种 shell 都认
    for one in edits.drop.iter().map(|dir| quoted(dir)) {
        out.push(format!("PATH=\":$PATH:\"; while case \"$PATH\" in *:{one}:*) true;; *) false;; esac; do PATH=\"${{PATH%%:{one}:*}}:${{PATH#*:{one}:}}\"; done; PATH=\"${{PATH#:}}\"; PATH=\"${{PATH%:}}\""));
    }
    let all = |dirs: &[String]| dirs.iter().map(|dir| quoted(dir)).collect::<Vec<_>>().join(":");
    if !edits.front.is_empty() {
        out.push(format!("PATH={}:\"$PATH\"", all(&edits.front)));
    }
    if !edits.back.is_empty() {
        out.push(format!("PATH=\"$PATH\":{}", all(&edits.back)));
    }
    if !(edits.drop.is_empty() && edits.front.is_empty() && edits.back.is_empty()) {
        out.push("export PATH".into());
    }
    out.extend(edits.set.iter().map(|(name, value)| format!("export {name}={}", quoted(value))));
    out.extend(edits.unset.iter().map(|name| format!("unset {name}")));
    out.push(CLOSE.into());
    Ok(out.join("\n") + "\n")
}
/// 新开一个终端会有的变量。`extra` 是还没存的写法，先试一遍。
fn ask(home: &Home, extra: &str, work: &Work) -> Result<BTreeMap<String, String>> {
    let mark = format!("ATLAS-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_nanos()));
    let mut command = Command::new(&home.shell);
    command
        .args(["-l", "-i", "-c", &format!("{extra}\nprintf '%s' '{mark}'; /usr/bin/env -0; printf '%s' '{mark}'")])
        .env_clear()
        .env("HOME", &home.folder)
        .envs([("USER", &home.user), ("LOGNAME", &home.user), ("SHELL", &home.shell)])
        .envs([("TERM", "dumb"), ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // SAFETY: `setsid` 能在 fork 以后调用。自成一组，启动文件开的别的程序也能一起停
    unsafe { command.pre_exec(|| { libc::setsid(); Ok(()) }) };
    let mut child = command.spawn()?;
    let mut out = child.stdout.take().expect("接着输出");
    let (send, receive) = channel();
    thread::spawn(move || {
        let mut part = vec![0; 64 << 10];
        while let Ok(count @ 1..) = out.read(&mut part) {
            if send.send(part[..count].to_vec()).is_err() {
                break;
            }
        }
    });
    let (start, mut data) = (Instant::now(), vec![]);
    let marks = |data: &[u8]| data.windows(mark.len()).filter(|one| *one == mark.as_bytes()).count();
    // 说完就走，不等它留在后台的
    while marks(&data) < 2 && start.elapsed() < LONGEST && !work.stopped() {
        match receive.recv_timeout(Duration::from_millis(100)) {
            Ok(part) => data.extend(part),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    // SAFETY: 还没有收尸，这个编号还是它的
    unsafe { libc::kill(-child.id().cast_signed(), libc::SIGKILL) };
    _ = child.wait();
    if work.stopped() {
        return Err(Trouble("failed:stopped".into()));
    }
    let text = String::from_utf8_lossy(&data);
    let parts: Vec<&str> = text.split(&mark).collect();
    if parts.len() < 3 {
        return no("shell");
    }
    Ok(parts[1].split('\0').filter_map(|one| one.split_once('=')).map(|(name, value)| (name.into(), value.into())).collect())
}
/// 这一行有没有给变量赋值，给了哪个。
fn assigned(line: &str) -> Option<&str> {
    let line = line.trim_start();
    let rest = ["export", "typeset -x", "declare -x"].iter().find_map(|word| line.strip_prefix(word))?;
    let name = rest.trim_start().split('=').next().filter(|name| name.len() < rest.trim_start().len())?;
    let good = rest.starts_with(char::is_whitespace) && name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    good.then_some(name)
}
/// 哪个文件的第几行写了它。
fn origins(home: &Home) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for name in if home.bash() { &[".profile", ".bash_profile", ".bashrc"][..] } else { &[".zshenv", ".zprofile", ".zshrc", ".zlogin"] } {
        let Ok(text) = fs::read_to_string(home.folder.join(name)) else { continue };
        let mut inside = false;
        for (n, line) in text.split('\n').enumerate() {
            inside = line == OPEN || inside && line != CLOSE;
            if let Some(found) = assigned(line) {
                out.insert(found.to_owned(), if inside { "Atlas".into() } else { format!("~/{name}:{}", n + 1) });
            }
        }
    }
    out
}
pub fn read(_: &Path, work: &Work) -> Result<Value> {
    read_in(&Home::find()?, work)
}
fn read_in(home: &Home, work: &Work) -> Result<Value> {
    let file = home.file();
    let text = whole(&file)?;
    let ((_, mine, _), now, from) = (split(&text, &name_of(&file))?, ask(home, "", work)?, origins(home));
    let mut seen = HashSet::new();
    Ok(json!({
        "file": format!("~/{}", name_of(&file)), "unset": mine.unset, "drop": mine.drop,
        "vars": now.iter().filter(|(name, _)| !QUIET.contains(&name.as_str())).map(|(name, value)| var(name, value, from.get(name).map_or("", String::as_str), mine.set.contains_key(name))).collect::<Vec<_>>(),
        "path": now.get("PATH").map_or("", String::as_str).split(':').map(|dir| json!({ "dir": dir, "there": Path::new(dir).exists(), "twice": !seen.insert(dir), "mine": mine.front.iter().chain(&mine.back).any(|one| one == dir) })).collect::<Vec<_>>(),
    }))
}
pub fn value(name: &str, work: &Work) -> Result<Option<String>> {
    Ok(ask(&Home::find()?, "", work)?.remove(name))
}
pub fn folder(dir: &str) -> Result<String> {
    let dir = match dir.strip_prefix('~') {
        Some(rest) => format!("{}{rest}", crate::place::home().display()),
        None => dir.into(),
    };
    if !dir.starts_with('/') || dir.contains([':', '\n']) {
        return no("folder");
    }
    Ok(dir)
}
fn change(mine: &mut Edits, what: Change) {
    let away = |list: &mut Vec<String>, one: &str| list.retain(|each| each != one);
    match what {
        Change::Set(name, value) => {
            away(&mut mine.unset, &name);
            mine.set.insert(name, value);
        }
        Change::Unset(name) => {
            mine.set.remove(&name);
            away(&mut mine.unset, &name);
            mine.unset.push(name);
            mine.unset.sort();
        }
        Change::Revert(name) => {
            mine.set.remove(&name);
            away(&mut mine.unset, &name);
        }
        Change::Front(ref dir) | Change::Back(ref dir) => {
            for list in [&mut mine.front, &mut mine.back, &mut mine.drop] {
                away(list, dir);
            }
            if matches!(what, Change::Front(_)) { &mut mine.front } else { &mut mine.back }.insert(0, dir.clone());
        }
        Change::Drop(dir) => {
            let own = mine.front.contains(&dir) || mine.back.contains(&dir);
            for list in [&mut mine.front, &mut mine.back, &mut mine.drop] {
                away(list, &dir);
            }
            if !own {
                mine.drop.push(dir);
                mine.drop.sort();
            }
        }
        Change::Keep(dir) => away(&mut mine.drop, &dir),
    }
}
pub fn edit(what: Change, data: &Path, work: &Work) -> Result<()> {
    edit_in(&Home::find()?, what, data, work)
}
fn edit_in(home: &Home, what: Change, data: &Path, work: &Work) -> Result<()> {
    let file = home.file();
    let (text, name) = (whole(&file)?, name_of(&file));
    let (before, mut mine, after) = split(&text, &name)?;
    change(&mut mine, what);
    let made = section(&mine)?;
    // 先试一遍，不能把终端弄坏
    if !made.is_empty() {
        ask(home, &made, work)?;
    }
    let next = format!("{before}{}{made}{after}", if before.is_empty() || before.ends_with('\n') { "" } else { "\n" });
    if next == text {
        return Ok(());
    }
    // 试跑的那一会儿，别人改过就不写
    if whole(&file)? != text {
        return Err(Trouble("failed:changedFile".into()));
    }
    if !text.is_empty() {
        crate::backup::keep(&text, &name, data)?;
    }
    // 先写好再换上去，断电也不会剩半个文件
    let fresh = temporary(&file);
    let done = (|| {
        let mode = fs::metadata(&file).map_or(0o644, |about| about.permissions().mode() & 0o7777);
        let mut new = fs::OpenOptions::new().write(true).create_new(true).mode(mode).open(&fresh)?;
        new.write_all(next.as_bytes())?;
        new.sync_all()?;
        fs::set_permissions(&fresh, fs::Permissions::from_mode(mode))?;
        if file.exists() { fs::rename(&fresh, &file)? } else { tool::keep(&fresh, &file).map(|_| ())? }
        Ok(())
    })();
    if done.is_err() {
        _ = fs::remove_file(&fresh);
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    fn some() -> Edits {
        Edits { set: [("A_B".into(), "it's $HOME \"x\"".into())].into(), unset: vec!["LANG".into()], front: vec!["/a b".into()], back: vec!["/z".into()], drop: vec!["/none".into(), "/usr/bin".into()] }
    }
    #[test]
    fn written_part_reads_back_and_runs() {
        let text = format!("one\n{}two\n", section(&some()).unwrap());
        let (before, mine, after) = split(&text, "x").unwrap();
        assert_eq!((before, after), ("one\n", "two\n"));
        assert_eq!(mine, some());
        assert_eq!(section(&Edits::default()).unwrap(), "");
        assert!(split(OPEN, "x").is_ok() && split(&format!("{OPEN}\n"), "x").is_err() && split(&format!("{OPEN}\n{CLOSE}"), "x").is_err());
        for shell in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
            let Ok(done) = tool::run(shell, &["-c", &format!("PATH=/usr/bin:/bin:/usr/bin:/opt/usr/bin\n{}echo \"$PATH|$A_B|${{LANG-none}}\"", section(&some()).unwrap())]) else { continue };
            assert_eq!(done.out, "/a b:/bin:/opt/usr/bin:/z|it's $HOME \"x\"|none\n", "{shell}");
        }
    }
    #[test]
    fn changes() {
        let mut mine = Edits::default();
        change(&mut mine, Change::Set("A".into(), "1".into()));
        change(&mut mine, Change::Unset("A".into()));
        assert_eq!((mine.set.len(), mine.unset.len()), (0, 1));
        change(&mut mine, Change::Revert("A".into()));
        change(&mut mine, Change::Drop("/x".into()));
        change(&mut mine, Change::Front("/x".into()));
        assert_eq!((mine.drop.len(), mine.front.len()), (0, 1));
        // 自己加的，去掉就是不加了
        change(&mut mine, Change::Drop("/x".into()));
        assert_eq!(mine, Edits::default());
    }
    #[test]
    fn finds_assignments() {
        assert_eq!(assigned("  export A_1=2"), Some("A_1"));
        assert_eq!(assigned("typeset -x  B=\"a=b\""), Some("B"));
        assert_eq!((assigned("exportA=1"), assigned("export A"), assigned("A=1"), assigned("export 1A=1")), (None, None, None, None));
    }
    /// 全在假的个人文件夹里：读、改、备份、还原。
    #[test]
    fn a_whole_round_in_a_pretend_home() {
        let (_keep, base) = scratch("env");
        let (home, data) = (Home { folder: base.join("home"), shell: "/bin/zsh".into(), user: "someone".into() }, base.join("data"));
        fs::create_dir_all(&home.folder).unwrap();
        let file = home.folder.join(".zshrc");
        let own = "export EDITOR=vim\nexport MY_API_KEY=not-a-real-one\nsleep 30 &\n";
        fs::write(&file, own).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        let find = |all: &Value, name: &str| all["vars"].as_array().unwrap().iter().find(|one| one["name"] == name).cloned();
        let start = Instant::now();
        let seen = read_in(&home, &idle()).unwrap();
        assert!(start.elapsed() < Duration::from_secs(10), "留在后台的不等");
        assert_eq!(find(&seen, "EDITOR").unwrap(), json!({ "name": "EDITOR", "value": "vim", "from": "~/.zshrc:1", "mine": false }));
        assert_eq!(find(&seen, "MY_API_KEY").unwrap()["secret"], true);
        assert!(!seen.to_string().contains("not-a-real-one"));
        edit_in(&home, Change::Set("ATLAS_T".into(), "it's".into()), &data, &idle()).unwrap();
        let seen = read_in(&home, &idle()).unwrap();
        assert_eq!(find(&seen, "ATLAS_T").unwrap(), json!({ "name": "ATLAS_T", "value": "it's", "from": "Atlas", "mine": true }));
        assert!(fs::read_to_string(&file).unwrap().starts_with(own));
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o640);
        let kept = fs::read_dir(data.join("backups")).unwrap().next().unwrap().unwrap();
        assert_eq!((fs::read_to_string(kept.path()).unwrap(), kept.metadata().unwrap().permissions().mode() & 0o777), (own.into(), 0o600));
        // 去掉自己的，和原来一模一样；没留下临时文件
        edit_in(&home, Change::Revert("ATLAS_T".into()), &data, &idle()).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), own);
        assert_eq!(fs::read_dir(&home.folder).unwrap().count(), 1);
        // 跑不完的启动文件：不改
        fs::write(&file, "exit 3\n").unwrap();
        assert_eq!(edit_in(&home, Change::Set("A".into(), "1".into()), &data, &idle()), Err(Trouble("failed:env shell".into())));
        assert_eq!(fs::read_to_string(&file).unwrap(), "exit 3\n");
    }
}
