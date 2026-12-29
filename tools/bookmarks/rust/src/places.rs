//! Mac 上各个浏览器放在哪。
use std::{env, path::{Path, PathBuf}};

use serde_json::{Value, json};
use tool::{Result, pictures, run};

use crate::{Browser, Kind};

pub fn browsers() -> Vec<Browser> {
    let home = env::home_dir().unwrap_or_default();
    [
        ("Safari", "com.apple.Safari", "Safari", Kind::Safari),
        ("Chrome", "com.google.Chrome", "Google/Chrome", Kind::Chromium),
        ("Edge", "com.microsoft.edgemac", "Microsoft Edge", Kind::Chromium),
        ("Brave", "com.brave.Browser", "BraveSoftware/Brave-Browser", Kind::Chromium),
        ("Arc", "company.thebrowser.Browser", "Arc/User Data", Kind::Chromium),
        ("Dia", "company.thebrowser.dia", "Dia/User Data", Kind::Chromium),
        ("Vivaldi", "com.vivaldi.Vivaldi", "Vivaldi", Kind::Chromium),
        ("Opera", "com.operasoftware.Opera", "com.operasoftware.Opera", Kind::Chromium),
        ("Chromium", "org.chromium.Chromium", "Chromium", Kind::Chromium),
        ("Firefox", "org.mozilla.firefox", "Firefox/Profiles", Kind::Firefox),
        ("Zen", "app.zen-browser.zen", "zen/Profiles", Kind::Firefox),
    ].map(|(name, app, folder, kind)| Browser { name, app, kind, folder: home.join(if kind == Kind::Safari { "Library" } else { "Library/Application Support" }).join(folder) }).into()
}
/// 装在哪。没装就不看，留下的旧数据不算。
pub fn app(browser: &Browser) -> Option<PathBuf> {
    pictures::app(browser.app)
}
pub fn open(url: &str, app: Option<&Path>) -> Result<Value> {
    let app = app.map(Path::to_string_lossy);
    let args = app.as_deref().map_or(vec![url], |app| vec!["-a", app, url]);
    Ok(json!(run("/usr/bin/open", &args)?.ok))
}
/// 系统设置里的“完全磁盘访问权限”。
pub fn allow() -> Result<Value> {
    Ok(json!(run("/usr/bin/open", &["x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles"])?.ok))
}
