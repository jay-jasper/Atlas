//! 工具的悬浮窗里 NSH 做不到的几样，Windows 上的写法。
//! 垫在桌面上、跟着指针走还没有，答 `false`，由 SDK 换一种做法。

use serde::Deserialize;
use serde_json::{Value, json};
use windows::{Win32::{Foundation::HWND, UI::WindowsAndMessaging::*}, core::HSTRING};

use crate::{tools::{calls::Reply, runner::on_main}, windows::ax};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wanted {
    window: String,
    under: Option<u32>,
}

pub fn spot(what: &str, reply: Reply) {
    if what == "caret" {
        std::thread::spawn(move || reply(Ok(ax::typing_at().map_or(Value::Null, |found| {
            let (kind, r) = match found { ax::Typing::Caret(r) => ("caret", r), ax::Typing::Window(r) => ("window", r) };
            let (r, screen) = ax::for_window(r);
            json!({ "kind": kind, "x": r.x, "y": r.y, "width": r.w, "height": r.h, "screen": screen })
        }))));
        return;
    }
    let (x, y, screen) = ax::mouse();
    reply(Ok(json!({ "kind": "pointer", "x": x, "y": y, "width": 0, "height": 0, "screen": screen })));
}

pub fn place(wanted: Wanted, reply: Reply) {
    on_main(move |_| {
        let Some(under) = wanted.under else { return reply(Ok(json!(false))) };
        let done = unsafe {
            FindWindowW(None, &HSTRING::from(wanted.window)).and_then(|window| SetWindowPos(window, Some(HWND(under as usize as *mut _)), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE))
        };
        reply(Ok(json!(done.is_ok())));
    });
}
