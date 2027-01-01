//! 右键菜单在注册表里的读、写、删。只动自己写过记号（`AtlasTool`）的，别人的和用户自己加的不碰。
//! `atlas-work` 和 `atlas-menu` 都用。

use std::io;

use winreg::{RegKey, enums::{HKEY_CURRENT_USER, KEY_READ}};

use super::context_rules::{Entry, everywhere};

/// 只改当前用户的，不用管理员。
pub fn root() -> io::Result<RegKey> {
    Ok(RegKey::predef(HKEY_CURRENT_USER).create_subkey(r"Software\Classes")?.0)
}
fn shell(class: &str) -> String {
    format!(r"{class}\shell")
}
/// 已经写着的：哪一类、叫什么、是哪个工具的、哪一项。
pub struct Mine {
    pub class: String,
    pub key: String,
    pub item: String,
}
/// `tool` 是空的就是每个工具的。
pub fn mine(root: &RegKey, tool: Option<&str>) -> Vec<Mine> {
    everywhere().into_iter().flat_map(|class| {
        let all = root.open_subkey_with_flags(shell(&class), KEY_READ);
        let keys: Vec<String> = all.iter().flat_map(|all| all.enum_keys().flatten().filter(|key| key.starts_with("Atlas."))).collect();
        keys.into_iter().filter_map(|key| {
            let one = all.as_ref().ok()?.open_subkey_with_flags(&key, KEY_READ).ok()?;
            let owner: String = one.get_value("AtlasTool").ok()?;
            tool.is_none_or(|tool| tool == owner).then(|| Mine { class: class.clone(), item: one.get_value("AtlasItem").unwrap_or_default(), key })
        }).collect::<Vec<_>>()
    }).collect()
}
fn same(root: &RegKey, entry: &Entry) -> bool {
    let Ok(key) = root.open_subkey_with_flags(format!(r"{}\{}", shell(&entry.class), entry.key), KEY_READ) else { return false };
    let text = |key: &RegKey, name: &str| key.get_value::<String, _>(name).ok();
    entry.values.iter().all(|(name, value)| text(&key, name).as_ref() == Some(value)) && key.open_subkey_with_flags("command", KEY_READ).ok().and_then(|key| text(&key, "")).as_ref() == Some(&entry.command)
}
/// 写上，一样的不动。返回有没有变。
pub fn put(root: &RegKey, entry: &Entry) -> io::Result<bool> {
    if same(root, entry) {
        return Ok(false);
    }
    let (key, _) = root.create_subkey(format!(r"{}\{}", shell(&entry.class), entry.key))?;
    // 先写记号：写到一半断了，也找得回来
    for (name, value) in entry.values.iter().rev() {
        key.set_value(name, value)?;
    }
    key.create_subkey("command")?.0.set_value("", &entry.command)?;
    Ok(true)
}
pub fn remove(root: &RegKey, one: &Mine) -> io::Result<()> {
    root.open_subkey_with_flags(shell(&one.class), winreg::enums::KEY_ALL_ACCESS)?.delete_subkey_all(&one.key)
}
/// 告诉资源管理器变了，不用重新登录。
pub fn refresh() {
    use windows::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};
    // SAFETY: 这一种通知不带东西
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
}
