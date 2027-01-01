//! 最前面的浏览器正开着哪一页。对应 `app/senses/Browsing.swift`。
//! 读的是网页那一块自己报的地址，不是地址栏里的字：那里常常省掉开头，用户也可能正在改。火狐也答得出来。

use std::{thread::sleep, time::Duration};

use serde_json::{Value, json};
use windows::{
    Win32::{System::Variant::VARIANT, UI::Accessibility::*},
    core::BSTR,
};

use super::{
    Job,
    front::{self, app_of},
    menus, once,
};
use crate::{Done, Work};

const BROWSERS: [&str; 10] = ["chrome.exe", "msedge.exe", "brave.exe", "vivaldi.exe", "opera.exe", "arc.exe", "chromium.exe", "firefox.exe", "zen.exe", "librewolf.exe"];

fn browser(id: &str) -> bool {
    let id = id.to_lowercase();
    BROWSERS.contains(&&*id) || id.starts_with("thebrowsercompany.arc")
}
fn page(ask: &IUIAutomation, top: &IUIAutomationElement) -> Option<(String, String)> {
    // SAFETY: 这条线已经说过要用系统组件；对方没了就答失败
    unsafe {
        let wanted = ask.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_DocumentControlTypeId.0)).ok()?;
        let seen = ask.CreatePropertyCondition(UIA_IsOffscreenPropertyId, &VARIANT::from(false)).ok()?;
        let one = top.FindFirst(TreeScope_Descendants, &ask.CreateAndCondition(&wanted, &seen).ok()?).ok()?;
        let url = BSTR::try_from(&one.GetCurrentPropertyValue(UIA_ValueValuePropertyId).ok()?).ok()?.to_string();
        let title = one.CurrentName().map(|name| name.to_string().trim().to_owned()).unwrap_or_default();
        url.starts_with("http").then_some((url, title))
    }
}
/// 最前面的不是浏览器，或者没开着网页，是空的。
fn tab(_: &Value, _: &Work) -> Done {
    let Ok(window) = menus::target(&Value::Null) else { return Ok(Value::Null) };
    let app = app_of(window);
    if !browser(&app.id) {
        return Ok(Value::Null);
    }
    let Some(ask) = front::automation() else { return Ok(Value::Null) };
    // 有人来问，浏览器才开始准备这些，第一次常常答不上
    for _ in 0..4 {
        // SAFETY: 窗口没了就答失败
        if let Some((url, title)) = unsafe { ask.ElementFromHandle(window) }.ok().and_then(|top| page(&ask, &top)) {
            let title = if title.is_empty() { url.clone() } else { title };
            return Ok(json!({ "url": url, "title": title, "browser": app.id }));
        }
        sleep(Duration::from_millis(150));
    }
    Ok(Value::Null)
}
pub const JOBS: &[Job] = &[once("browser.tab", tab)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_asks_browsers() {
        assert!(browser("chrome.exe") && browser("Firefox.exe") && browser("TheBrowserCompany.Arc_ttt1ap7aakyb4!Arc"));
        assert!(!browser("notepad.exe") && !browser("code.exe"));
    }
}
