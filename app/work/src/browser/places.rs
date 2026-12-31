//! Mac 上各个浏览器放在哪。
use std::path::{Path, PathBuf};

use serde_json::json;
use tool::{pictures, run};

use super::{Browser, Kind};
use crate::Done;

pub fn browsers() -> Vec<Browser> {
    let home = crate::place::home();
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
pub fn open(url: &str, app: Option<&Path>) -> Done {
    let app = app.map(Path::to_string_lossy);
    let args = app.as_deref().map_or(vec![url], |app| vec!["-a", app, url]);
    Ok(json!(run("/usr/bin/open", &args)?.ok))
}
