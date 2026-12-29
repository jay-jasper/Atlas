//! Windows 上各个浏览器放在哪。没在真机上跑过。
use std::{env, os::windows::process::CommandExt, path::{Path, PathBuf}, process::Command};

use serde_json::{Value, json};
use tool::{Result, open_link};

use crate::{Browser, Kind};

fn place(name: &str) -> PathBuf {
    env::var_os(name).map(PathBuf::from).unwrap_or_default()
}
pub fn browsers() -> Vec<Browser> {
    let (local, roaming) = (place("LOCALAPPDATA"), place("APPDATA"));
    [
        ("Chrome", r"Google\Chrome\Application\chrome.exe", local.join(r"Google\Chrome\User Data"), Kind::Chromium),
        ("Edge", r"Microsoft\Edge\Application\msedge.exe", local.join(r"Microsoft\Edge\User Data"), Kind::Chromium),
        ("Brave", r"BraveSoftware\Brave-Browser\Application\brave.exe", local.join(r"BraveSoftware\Brave-Browser\User Data"), Kind::Chromium),
        ("Arc", r"Microsoft\WindowsApps\Arc.exe", local.join(r"Packages\TheBrowserCompany.Arc_ttt1ap7aakyb4\LocalCache\Local\Arc\User Data"), Kind::Chromium),
        ("Vivaldi", r"Vivaldi\Application\vivaldi.exe", local.join(r"Vivaldi\User Data"), Kind::Chromium),
        ("Opera", r"Programs\Opera\opera.exe", roaming.join(r"Opera Software\Opera Stable"), Kind::Chromium),
        ("Chromium", r"Chromium\Application\chrome.exe", local.join(r"Chromium\User Data"), Kind::Chromium),
        ("Firefox", r"Mozilla Firefox\firefox.exe", roaming.join(r"Mozilla\Firefox\Profiles"), Kind::Firefox),
        ("Zen", r"Zen Browser\zen.exe", roaming.join(r"zen\Profiles"), Kind::Firefox),
    ].map(|(name, app, folder, kind)| Browser { name, app, folder, kind }).into()
}
/// 装在哪：给所有人装的在 Program Files，只给自己装的在 LOCALAPPDATA。
pub fn app(browser: &Browser) -> Option<PathBuf> {
    // 应用商店装的是一个特别的链接，不能跟过去看
    ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"].iter().map(|name| place(name).join(browser.app)).find(|path| path.symlink_metadata().is_ok())
}
pub fn open(url: &str, app: Option<&Path>) -> Result<Value> {
    let Some(app) = app else { return open_link(url) };
    // 浏览器会一直开着，不等它
    Command::new(app).arg(url).creation_flags(0x0800_0000).spawn()?;
    Ok(json!(true))
}
/// 只有 Safari 要这个权限。
pub fn allow() -> Result<Value> {
    Ok(json!(true))
}
