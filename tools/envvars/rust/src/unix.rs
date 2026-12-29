//! 只写启动文件里自己那一段。

use std::{
    collections::{BTreeMap, HashSet},
    env, fs,
    io::Read,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, keep, name_of, quoted, temporary};

use crate::Change;

const OPEN: &str = "# >>> Atlas >>>";
const CLOSE: &str = "# <<< Atlas <<<";
/// 不列出来的：shell 自己管的，和单独改的 PATH。
const QUIET: [&str; 10] = ["_", "SHLVL", "PWD", "OLDPWD", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "PATH"];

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
        let user = env::var("USER").or_else(|_| tool::run("/usr/bin/id", &["-un"]).map(|done| done.out.trim().to_owned()))?;
        // 从程序坞打开的应用不一定有 SHELL，问系统
        let shell = env::var("SHELL").ok().filter(|one| !one.is_empty()).or_else(|| {
            let said = tool::run("/usr/bin/dscl", &[".", "-read", &format!("/Users/{user}"), "UserShell"]).ok()?.out;
            Some(said.split_whitespace().last()?.to_owned())
        });
        Ok(Self { folder: env::home_dir().ok_or_else(|| Problem::new("找不到个人文件夹", "Couldn’t find your home folder"))?, shell: shell.unwrap_or_else(|| "/bin/zsh".into()), user })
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
    let name = name_of(file);
    String::from_utf8(fs::read(file)?).map_err(|_| Problem::new(format!("{name} 不是 UTF-8 编码，没敢动"), format!("{name} isn’t UTF-8, so it was left alone")))
}
fn split<'a>(text: &'a str, name: &str) -> Result<(&'a str, Edits, &'a str)> {
    let Some(from) = text.find(&format!("{OPEN}\n")) else { return Ok((text, Edits::default(), "")) };
    let inside = &text[from + OPEN.len() + 1..];
    let Some(end) = inside.find(CLOSE) else {
        return Err(Problem::new(format!("{name} 里 Atlas 那段的结尾不见了，没敢动"), format!("The end of the Atlas section in {name} is missing, so it was left alone")));
    };
    // 第一行是给自己看的数据
    let Some(mine) = inside[..end].lines().find_map(|line| line.strip_prefix("# ").filter(|data| data.starts_with('{'))).and_then(|data| serde_json::from_str(data).ok()) else {
        return Err(Problem::new(format!("{name} 里 Atlas 那段被改过，看不懂了，没敢动"), format!("The Atlas section in {name} was edited and can’t be read, so it was left alone")));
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
fn ask(home: &Home, extra: &str) -> Result<BTreeMap<String, String>> {
    let mark = format!("ATLAS-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_nanos()));
    let mut child = Command::new(&home.shell)
        .args(["-l", "-i", "-c", &format!("{extra}\nprintf '%s' '{mark}'; /usr/bin/env -0; printf '%s' '{mark}'")])
        .env_clear()
        .env("HOME", &home.folder)
        .envs([("USER", &home.user), ("LOGNAME", &home.user), ("SHELL", &home.shell)])
        .envs([("TERM", "dumb"), ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut out = child.stdout.take().expect("接着输出");
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut data = vec![];
        let _ = out.read_to_end(&mut data);
        let _ = send.send(data);
    });
    // 启动文件卡住了就不等
    let data = receive.recv_timeout(Duration::from_secs(15)).unwrap_or_default();
    let _ = child.kill();
    let _ = child.wait();
    let text = String::from_utf8_lossy(&data);
    let parts: Vec<&str> = text.split(&mark).collect();
    if parts.len() < 3 {
        return Err(Problem::new("终端的启动文件跑不完，读不到变量。先在终端里看看有没有报错", "Your shell’s startup files didn’t finish, so variables can’t be read. Check for errors in Terminal"));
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
pub fn read() -> Result<Value> {
    let home = Home::find()?;
    let file = home.file();
    let text = whole(&file)?;
    let (now, (_, mine, _), from) = (ask(&home, "")?, split(&text, &name_of(&file))?, origins(&home));
    let mut seen = HashSet::new();
    Ok(json!({
        "file": format!("~/{}", name_of(&file)), "unset": mine.unset, "drop": mine.drop,
        "vars": now.iter().filter(|(name, _)| !QUIET.contains(&name.as_str())).map(|(name, value)| json!({ "name": name, "value": value, "from": from.get(name).map_or("", String::as_str), "mine": mine.set.contains_key(name) })).collect::<Vec<_>>(),
        "path": now.get("PATH").map_or("", String::as_str).split(':').map(|dir| json!({ "dir": dir, "there": Path::new(dir).exists(), "twice": !seen.insert(dir), "mine": mine.front.iter().chain(&mine.back).any(|one| one == dir) })).collect::<Vec<_>>(),
    }))
}
pub fn folder(dir: &str) -> Result<String> {
    let dir = match dir.strip_prefix('~') {
        Some(rest) => format!("{}{rest}", env::home_dir().unwrap_or_default().display()),
        None => dir.into(),
    };
    if !dir.starts_with('/') || dir.contains([':', '\n']) {
        return Err(Problem::new("要写完整的文件夹位置，不能带冒号", "Write a full folder path without colons"));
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
pub fn edit(what: Change) -> Result<()> {
    let home = Home::find()?;
    let file = home.file();
    let (text, name) = (whole(&file)?, name_of(&file));
    let (before, mut mine, after) = split(&text, &name)?;
    change(&mut mine, what);
    let made = section(&mine)?;
    // 先试一遍，不能把终端弄坏
    if !made.is_empty() {
        ask(&home, &made)?;
    }
    let next = format!("{before}{}{made}{after}", if before.is_empty() || before.ends_with('\n') { "" } else { "\n" });
    if next == text {
        return Ok(());
    }
    if !text.is_empty() {
        let backups = data_folder().join("backups");
        fs::create_dir_all(&backups)?;
        fs::write(backups.join(format!("{name} {}.txt", SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_secs()))), &text)?;
        let mut old: Vec<PathBuf> = fs::read_dir(&backups)?.flatten().map(|one| one.path()).collect();
        old.sort_by(|a, b| b.cmp(a));
        for one in old.iter().skip(20) {
            let _ = fs::remove_file(one);
        }
    }
    // 先写好再换上去，断电也不会剩半个文件
    let fresh = temporary(&file);
    fs::write(&fresh, next)?;
    let mode = fs::metadata(&file).map_or(0o644, |about| about.permissions().mode());
    fs::set_permissions(&fresh, fs::Permissions::from_mode(mode))?;
    if file.exists() { fs::rename(&fresh, &file)? } else { keep(&fresh, &file).map(|_| ())? }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
