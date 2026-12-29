//! 改 Hosts 文件里归我们管的那一段，别的一个字节都不动。

use std::{
    fs,
    net::{Ipv4Addr, Ipv6Addr},
    path::PathBuf,
};

use chrono::{Duration, Local, NaiveDateTime};
use serde_json::{Value, json};
use tool::{Problem, Result, as_admin, data_folder, given, once, quoted, say, temporary};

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
    String::from_utf8(fs::read(path)?).map_err(|_| Problem::new("Hosts 文件不是 UTF-8 编码，没敢动", "The hosts file isn’t UTF-8, so it was left alone"))
}
/// 拿掉我们自己那段，剩下的一个字节都不变。
fn base(text: &str) -> Result<String> {
    let Some(from) = text.find(OPEN) else { return Ok(text.into()) };
    let Some(end) = text[from..].find(CLOSE) else {
        return Err(Problem::new("Hosts 里 Atlas 那段的结尾不见了。手动看一下 hosts 文件", "The end of the Atlas section in the hosts file is missing. Check the file by hand"));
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
/// 哪几行写得不对。
fn wrong(text: &str) -> Vec<usize> {
    let bad = |line: &str| {
        let mut words = line.split('#').next().unwrap_or("").split_whitespace();
        let Some(ip) = words.next() else { return false };
        let good = ip.parse::<Ipv4Addr>().is_ok() || ip.split('%').next().unwrap_or("").parse::<Ipv6Addr>().is_ok();
        let names: Vec<&str> = words.collect();
        !good || names.is_empty() || !names.iter().all(|name| name.chars().all(|c| c.is_alphanumeric() || "-._".contains(c)))
    };
    text.split('\n').enumerate().filter(|(_, line)| bad(line)).map(|(n, _)| n + 1).collect()
}
fn backups() -> PathBuf {
    data_folder().join("backups")
}
/// 备份的名字，新的在前。
fn list() -> Vec<String> {
    let mut all: Vec<String> = fs::read_dir(backups()).into_iter().flatten().flatten().filter_map(|one| Some(one.file_name().to_str()?.strip_suffix(".txt")?.to_owned())).collect();
    all.sort_by(|a, b| b.cmp(a));
    all
}
/// 先备份，再整个换掉，最后读回来对一遍。
fn write(text: &str) -> Result<Value> {
    let now = fs::read(place())?;
    if now == text.as_bytes() {
        return Ok(json!(true));
    }
    let folder = backups();
    fs::create_dir_all(&folder)?;
    fs::write(folder.join(format!("{}.txt", Local::now().format(STAMP))), &now)?;
    // 十五天前的不留，至少留三份
    let oldest = Local::now().naive_local() - Duration::days(15);
    for old in list().iter().skip(3).filter(|name| NaiveDateTime::parse_from_str(name, STAMP).is_ok_and(|at| at < oldest)) {
        let _ = fs::remove_file(folder.join(format!("{old}.txt")));
    }
    let file = temporary(&folder.join("x"));
    fs::write(&file, text)?;
    let from = quoted(&file.to_string_lossy());
    // 只换内容，文件的主人和权限不变
    as_admin(
        &if cfg!(windows) {
            format!("[IO.File]::WriteAllBytes({}, [IO.File]::ReadAllBytes({from})); ipconfig /flushdns | Out-Null", quoted(&place().to_string_lossy()))
        } else {
            format!("/bin/cat {from} > /etc/hosts && /usr/bin/dscacheutil -flushcache; /usr/bin/killall -HUP mDNSResponder; true")
        },
        &say("Atlas 要改 Hosts 文件", "Atlas wants to change the hosts file"),
    )?;
    if fs::read(place())? != text.as_bytes() {
        let folder = folder.display();
        return Err(Problem::new(format!("没有写进去。原来的备份在 {folder}"), format!("It wasn’t written. A backup is in {folder}")));
    }
    Ok(json!(true))
}
fn main() {
    once(&[
        ("read", |_| {
            let text = read(place())?;
            Ok(json!({ "base": base(&text)?, "all": text, "backups": list() }))
        }),
        ("wrong", |_| Ok(json!(wrong(&given()?)))),
        // {base?, plans: [{name, text}]}
        ("apply", |_| {
            let input: Value = serde_json::from_str(&given()?)?;
            let Some(plans) = input["plans"].as_array() else { return Err(Problem::new("没有给内容", "Nothing to write")) };
            let old = match input["base"].as_str() {
                Some(text) => text.into(),
                None => base(&read(place())?)?,
            };
            let parts: Vec<_> = plans.iter().map(|plan| (plan["name"].as_str().unwrap_or(""), plan["text"].as_str().unwrap_or(""))).collect();
            write(&with(&old, &parts))
        }),
        ("restore", |args| {
            // 只认列出来的名字，不拿参数拼路径
            let Some(found) = args.first().and_then(|name| list().into_iter().find(|one| one == name)) else { return Err(Problem::new("没有这份备份", "No such backup")) };
            write(&read(backups().join(format!("{found}.txt")))?)
        }),
    ])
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
    #[test]
    fn finds_wrong_lines() {
        assert_eq!(wrong("127.0.0.1 a b\n# x\n\n999.1.1.1 c\n1.1.1.1\n::1 d # e\r\nfe80::1%lo0 f\n1.1.1.1 a$b"), [4, 5, 8]);
    }
}
