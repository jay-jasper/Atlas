//! 改 Hosts 文件里归我们管的那一段，别的一个字节都不动。

use std::{
    fs,
    path::{Path, PathBuf},
};

use chrono::{Duration, Local, NaiveDateTime};
use serde_json::{Value, json};
use tool::{quoted, temporary};

use crate::{Done, Trouble};

type Result<T> = std::result::Result<T, Trouble>;

const OPEN: &str = "# >>> Atlas：下面由 Atlas 管理，关掉方案会删掉 >>>";
const CLOSE: &str = "# <<< Atlas <<<";
const STAMP: &str = "%Y-%m-%d %H.%M.%S";

fn place() -> PathBuf {
    if cfg!(windows) {
        PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32\\drivers\\etc\\hosts")
    } else {
        "/etc/hosts".into()
    }
}
fn read(path: PathBuf) -> Result<String> {
    String::from_utf8(fs::read(path)?).map_err(|_| Trouble("failed:notText".into()))
}
/// 拿掉我们自己那段，剩下的一个字节都不变。
fn base(text: &str) -> Result<String> {
    let Some(from) = text.find(OPEN) else { return Ok(text.into()) };
    let Some(end) = text[from..].find(CLOSE) else {
        return Err(Trouble("failed:hostsEnd".into()));
    };
    let after = &text[from + end + CLOSE.len()..];
    let after = after.strip_prefix("\r\n").or(after.strip_prefix('\n')).unwrap_or(after);
    // 写的时候前面加过一个空行
    let before = &text[..from];
    let before = if before == "\n" || before.ends_with("\n\n") { &before[..before.len() - 1] } else { before };
    Ok(format!("{before}{after}"))
}
fn with(base: &str, parts: &[(&str, &str)]) -> String {
    if parts.is_empty() {
        return base.into();
    }
    let body: Vec<String> = parts.iter().map(|(name, text)| format!("# {}\n{}", name.replace(['\r', '\n'], " "), text.trim_matches(['\r', '\n']))).collect();
    format!("{base}{}\n{OPEN}\n{}\n{CLOSE}\n", if base.is_empty() || base.ends_with('\n') { "" } else { "\n" }, body.join("\n\n"))
}
/// 工具自己的数据文件夹里。
fn backups(home: &Path) -> PathBuf {
    home.join("backups")
}
/// 备份的名字，新的在前。
fn list(folder: &Path) -> Vec<String> {
    let mut all: Vec<String> = fs::read_dir(folder).into_iter().flatten().flatten().filter_map(|one| Some(one.file_name().to_str()?.strip_suffix(".txt")?.to_owned())).collect();
    all.sort_by(|a, b| b.cmp(a));
    all
}
/// 先备份，再整个换掉，最后读回来对一遍。
fn write(text: &str, data: &Value) -> Done {
    let now = fs::read(place())?;
    if now == text.as_bytes() {
        return Ok(json!(true));
    }
    let folder = backups(home(data));
    fs::create_dir_all(&folder)?;
    fs::write(folder.join(format!("{}.txt", Local::now().format(STAMP))), &now)?;
    // 十五天前的不留，至少留三份
    let oldest = Local::now().naive_local() - Duration::days(15);
    for old in list(&folder).iter().skip(3).filter(|name| NaiveDateTime::parse_from_str(name, STAMP).is_ok_and(|at| at < oldest)) {
        let _ = fs::remove_file(folder.join(format!("{old}.txt")));
    }
    let file = temporary(&folder.join("x"));
    fs::write(&file, text)?;
    let from = quoted(&file.to_string_lossy());
    // 只换内容，文件的主人和权限不变
    let script = if cfg!(windows) {
        format!("[IO.File]::WriteAllBytes({}, [IO.File]::ReadAllBytes({from})); ipconfig /flushdns | Out-Null", quoted(&place().to_string_lossy()))
    } else {
        format!("/bin/cat {from} > /etc/hosts && /usr/bin/dscacheutil -flushcache; /usr/bin/killall -HUP mDNSResponder; true")
    };
    let why = if data["why"].as_str().is_some_and(|why| !why.is_empty()) { data["why"].as_str().unwrap_or_default() } else { "Atlas: hosts" };
    let done = tool::as_admin(&script, why);
    _ = fs::remove_file(&file);
    done.map_err(|error| Trouble(if error.0.contains("已取消") || error.0.contains("Canceled") { "failed:canceled".into() } else { format!("failed:{}", error.0) }))?;
    if fs::read(place())? != text.as_bytes() {
        return Err(Trouble("failed:notApplied".into()));
    }
    Ok(json!(true))
}
fn home(data: &Value) -> &Path {
    Path::new(data["home"].as_str().unwrap_or_default())
}

pub fn look(data: &Value) -> Done {
    let text = read(place())?;
    Ok(json!({ "base": base(&text)?, "all": text, "backups": list(&backups(home(data))) }))
}
/// `{base?, plans: [{name, text}]}`
pub fn set(data: &Value) -> Done {
    let Some(plans) = data["plans"].as_array() else { return Err(Trouble("failed:plans".into())) };
    let old = match data["base"].as_str() {
        Some(text) => text.into(),
        None => base(&read(place())?)?,
    };
    let parts: Vec<_> = plans.iter().map(|plan| (plan["name"].as_str().unwrap_or(""), plan["text"].as_str().unwrap_or(""))).collect();
    write(&with(&old, &parts), data)
}
pub fn restore(data: &Value) -> Done {
    let folder = backups(home(data));
    // 只认列出来的名字，不拿参数拼路径
    let Some(found) = list(&folder).into_iter().find(|one| data["name"] == **one) else { return Err(Trouble("gone:".into())) };
    write(&read(folder.join(format!("{found}.txt")))?, data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_our_part_changes() {
        let old = "127.0.0.1\tlocalhost\r\n# 注释\n::1  localhost";
        let made = with(old, &[("开发", "127.0.0.1 a.test\n"), ("二", "10.0.0.1 b.test")]);
        assert!(made.contains("# 开发\n127.0.0.1 a.test\n\n# 二\n10.0.0.1 b.test\n"));
        assert_eq!(base(&made).unwrap(), format!("{old}\n"));
        let again = with(&base(&made).unwrap(), &[("三", "1.1.1.1 c.test")]);
        assert_eq!(base(&again).unwrap(), format!("{old}\n"));
        assert_eq!(with(old, &[]), old);
        for whole in ["", "a\n", "a\r\n", "a\n\n"] {
            assert_eq!(base(&with(whole, &[("x", "1.1.1.1 y")])).unwrap(), whole);
            assert_eq!(base(&format!("{}后面的\n", with(whole, &[("x", "1.1.1.1 y")]))).unwrap(), format!("{whole}后面的\n"));
        }
        assert!(base(OPEN).is_err());
    }
}
