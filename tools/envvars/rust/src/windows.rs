//! 当前用户的环境变量，在注册表的 `HKCU\Environment`。整台电脑共用的那份要管理员，只看不改。

use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::Path,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, say};
use winreg::{
    RegKey, RegValue,
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE, REG_EXPAND_SZ, REG_SZ},
    types::{FromRegValue, ToRegValue},
};

use crate::Change;

/// 改之前是什么样，恢复用。`None` 是原来没有。
#[derive(Default, Serialize, Deserialize)]
struct Before {
    vars: BTreeMap<String, Option<(String, bool)>>,
    drop: Vec<String>,
    added: Vec<String>,
}
fn note() -> std::path::PathBuf {
    data_folder().join("before.json")
}
fn before() -> Result<Before> {
    match fs::read_to_string(note()) {
        Ok(text) => Ok(serde_json::from_str(&text)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Before::default()),
        Err(error) => Err(error.into()),
    }
}
fn user(access: u32) -> Result<RegKey> {
    Ok(RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags("Environment", access)?)
}
fn machine() -> Result<RegKey> {
    Ok(RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags("SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", KEY_READ)?)
}
/// 名字、原样的值、要不要展开 `%…%`。
fn all(key: &RegKey) -> Vec<(String, String, bool)> {
    key.enum_values().flatten().filter_map(|(name, value)| Some((name, String::from_reg_value(&value).ok()?, value.vtype == REG_EXPAND_SZ))).collect()
}
fn get(key: &RegKey, name: &str) -> Option<(String, bool)> {
    all(key).into_iter().find(|one| one.0.eq_ignore_ascii_case(name)).map(|(_, value, expand)| (value, expand))
}
fn put(key: &RegKey, name: &str, value: &str, expand: bool) -> Result<()> {
    let value = value.to_owned();
    let bytes = value.to_reg_value().bytes;
    Ok(key.set_raw_value(name, &RegValue { bytes, vtype: if expand { REG_EXPAND_SZ } else { REG_SZ } })?)
}
fn dirs(key: &RegKey) -> Vec<String> {
    get(key, "Path").map_or(vec![], |(text, _)| text.split(';').filter(|dir| !dir.is_empty()).map(str::to_owned).collect())
}
fn same(a: &str, b: &str) -> bool {
    a.trim_end_matches('\\').eq_ignore_ascii_case(b.trim_end_matches('\\'))
}
/// `%SystemRoot%` 这类换成真的位置，只用来看文件夹在不在。
fn expanded(text: &str) -> String {
    let parts: Vec<&str> = text.split('%').collect();
    parts.iter().enumerate().map(|(n, part)| match n % 2 {
        0 => (*part).into(),
        // 最后一个 `%` 没有配对，原样留着
        _ if n + 1 == parts.len() => format!("%{part}"),
        _ => std::env::var(part).unwrap_or_else(|_| format!("%{part}%")),
    }).collect()
}
pub fn read() -> Result<Value> {
    let (mine, theirs, before) = (user(KEY_READ)?, machine()?, before()?);
    let own = all(&mine);
    let mut vars: Vec<Value> = own.iter().filter(|one| !one.0.eq_ignore_ascii_case("Path")).map(|(name, value, _)| {
        let ours = before.vars.contains_key(&name.to_uppercase());
        json!({ "name": name, "value": value, "from": if ours { "Atlas".into() } else { say("当前用户", "Your account") }, "mine": ours })
    }).collect();
    vars.extend(all(&theirs).into_iter().filter(|(name, ..)| !name.eq_ignore_ascii_case("Path") && !own.iter().any(|one| one.0.eq_ignore_ascii_case(name))).map(|(name, value, _)| json!({ "name": name, "value": value, "from": say("整台电脑", "This PC"), "mine": false })));
    vars.sort_by_key(|one| one["name"].as_str().unwrap_or("").to_uppercase());
    let mut seen = HashSet::new();
    // Windows 总是先用整台电脑的，再用自己的
    let path: Vec<Value> = dirs(&theirs).into_iter().chain(dirs(&mine)).map(|dir| {
        json!({ "there": Path::new(&expanded(&dir)).exists(), "twice": !seen.insert(dir.trim_end_matches('\\').to_lowercase()), "mine": before.added.iter().any(|one| same(one, &dir)), "dir": dir })
    }).collect();
    let gone: Vec<&String> = before.vars.iter().filter(|(name, old)| old.is_some() && get(&mine, name).is_none()).map(|(name, _)| name).collect();
    Ok(json!({ "file": say("当前用户的环境变量", "your account’s environment variables"), "unset": gone, "drop": before.drop, "vars": vars, "path": path }))
}
pub fn folder(dir: &str) -> Result<String> {
    let dir = match dir.strip_prefix('~') {
        Some(rest) => format!("%USERPROFILE%{}", rest.replace('/', "\\")),
        None => dir.into(),
    };
    if !Path::new(&expanded(&dir)).is_absolute() || dir.contains([';', '"', '\n']) {
        return Err(Problem::new("要写完整的文件夹位置，不能带分号", "Write a full folder path without semicolons"));
    }
    Ok(dir)
}
pub fn edit(what: Change) -> Result<()> {
    let (key, mut old) = (user(KEY_READ | KEY_WRITE)?, before()?);
    let mut list = dirs(&key);
    let expand = get(&key, "Path").is_none_or(|(_, expand)| expand);
    let path = |list: &[String]| put(&key, "Path", &list.join(";"), expand || list.iter().any(|dir| dir.contains('%')));
    // 原来的样子先记下来再改：中间断了，也还能恢复
    let remember = |old: &mut Before, name: &str| {
        old.vars.entry(name.to_uppercase()).or_insert_with(|| get(&key, name));
        save(old)
    };
    match what {
        Change::Set(name, value) => {
            remember(&mut old, &name)?;
            put(&key, &name, &value, false)?;
        }
        Change::Unset(name) => {
            if get(&key, &name).is_none() {
                return Err(Problem::new("这是整台电脑共用的变量，要管理员在系统设置里改", "This variable belongs to the whole PC. An administrator can change it in Settings"));
            }
            remember(&mut old, &name)?;
            key.delete_value(&name)?;
        }
        Change::Revert(name) => {
            match old.vars.get(&name.to_uppercase()) {
                Some(Some((value, expand))) => put(&key, &name, value, *expand)?,
                Some(None) if get(&key, &name).is_some() => key.delete_value(&name)?,
                _ => {}
            }
            old.vars.remove(&name.to_uppercase());
        }
        Change::Front(ref dir) | Change::Back(ref dir) => {
            if !list.iter().any(|one| same(one, dir)) && !old.added.contains(dir) {
                old.added.push(dir.clone());
            }
            list.retain(|one| !same(one, dir));
            old.drop.retain(|one| !same(one, dir));
            let at = if matches!(what, Change::Front(_)) { 0 } else { list.len() };
            list.insert(at, dir.clone());
            path(&list)?;
        }
        Change::Drop(dir) => {
            if !list.iter().any(|one| same(one, &dir)) {
                return Err(Problem::new("这是整台电脑共用的，要管理员在系统设置里改", "This belongs to the whole PC. An administrator can change it in Settings"));
            }
            list.retain(|one| !same(one, &dir));
            let count = old.added.len();
            old.added.retain(|one| !same(one, &dir));
            if old.added.len() == count {
                old.drop.push(dir);
                save(&old)?;
            }
            path(&list)?;
        }
        Change::Keep(dir) => {
            if !list.iter().any(|one| same(one, &dir)) {
                list.push(dir.clone());
                path(&list)?;
            }
            old.drop.retain(|one| !same(one, &dir));
        }
    }
    save(&old)?;
    announce();
    Ok(())
}
fn save(before: &Before) -> Result<()> {
    Ok(fs::write(note(), serde_json::to_string(before)?)?)
}
/// 告诉别的程序变量变了，新开的终端才拿得到。
fn announce() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE};
    let what: Vec<u16> = "Environment\0".encode_utf16().collect();
    // SAFETY: 字符串以 0 结尾，活到调用结束
    unsafe { SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, what.as_ptr() as isize, SMTO_ABORTIFHUNG, 2000, std::ptr::null_mut()) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders() {
        assert_eq!(folder("C:\\a").unwrap(), "C:\\a");
        assert!(folder("a\\b").is_err() && folder("C:\\a;C:\\b").is_err());
        assert!(same("C:\\A\\", "c:\\a"));
        assert_eq!(expanded("%NOPE_X%\\a%"), "%NOPE_X%\\a%");
        assert!(read().unwrap()["path"].as_array().is_some_and(|all| !all.is_empty()));
    }
}
