//! 用户在别的应用里选中的内容。

use std::{sync::atomic::Ordering, thread::sleep, time::{Duration, Instant}};

use serde_json::{Value, json};

use crate::{clipboard::{BORROWING, board}, typing, windows::ax};

/// 再长就不算"选中一段"了。
const LIMIT: usize = 200_000;

/// 直接问应用，不动剪贴板。面板开着时也能问。
pub fn text() -> Option<String> {
    ax::selected_text().filter(|text| !text.trim().is_empty() && text.len() <= LIMIT)
}

/// 问不到就替用户按一次复制，读完把剪贴板还原。面板要先收起。
/// 返回 `text` 或 `files`，都没有就是没选中。
pub fn read() -> Result<Value, String> {
    if ax::allowed() == ax::Allowed::None {
        return Err("system:accessibility".into());
    }
    if let Some(text) = text() {
        return Ok(json!({ "text": text }));
    }
    typing::wait_until_away();
    // 原来的内容读不出来就还原不了，那就不借
    let Ok(before) = board::read() else { return Ok(json!({})) };
    BORROWING.store(true, Ordering::SeqCst);
    let start = board::count();
    typing::copy();
    let asked = Instant::now();
    while board::count() == start && asked.elapsed() < Duration::from_millis(500) {
        sleep(Duration::from_millis(15));
    }
    let mut found = json!({});
    if board::count() != start {
        sleep(Duration::from_millis(40)); // 有的应用分几次放
        if let Ok(copied) = board::read() {
            let files = copied.files();
            found = if files.is_empty() { json!({ "text": copied.plain().filter(|t| t.len() <= LIMIT) }) } else { json!({ "files": files }) };
        }
        board::write(&before, false);
    }
    BORROWING.store(false, Ordering::SeqCst);
    Ok(found)
}
