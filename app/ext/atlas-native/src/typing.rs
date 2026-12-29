//! 把文字或任何内容放进用户正在用的应用。

use std::{thread::sleep, time::Duration};

use crate::clipboard::board::{self, Snapshot};

#[cfg_attr(windows, path = "win/typing.rs")]
#[cfg_attr(target_os = "macos", path = "typing_mac.rs")]
mod system;
pub use system::*;

/// 多短算短。
const SHORT: usize = 100;
const MOST_STEPS: usize = 5000;
/// [实测] 从按下粘贴起至少等这么久，慢的应用才取完内容。
const TAKEN: Duration = Duration::from_millis(400);

/// 短的一行文字。输入法开着时不能打，它会把字接过去，所以仍然粘贴。
fn short(content: &Snapshot) -> Option<String> {
    let text = content.plain().filter(|_| !content.is_rich() && content.files().is_empty())?;
    (text.encode_utf16().count() <= SHORT && !text.contains(char::is_control) && keyboard().layout).then_some(text)
}

/// 按一次粘贴，等对方取完内容。
pub fn paste() {
    press_paste();
    sleep(TAKEN);
}

/// 放进用户正在用的应用，再把光标往回退 `back` 个字。`restore` 是借用剪贴板，用完放回原来的内容。
pub fn insert(content: &Snapshot, restore: bool, back: usize) {
    step_back();
    wait_until_away();
    if let Some(text) = restore.then(|| short(content)).flatten() {
        write(&text);
    } else {
        let before = restore.then(board::read);
        let written = board::write(content, restore);
        press_paste();
        if restore || back > 0 {
            sleep(TAKEN);
        }
        // 这会儿用户又复制了别的，就不能盖掉。原来的内容太大读不出来，或者系统不让读，也只能不还原
        if let (Some(Ok(before)), true) = (before.filter(|b| b.as_ref().is_ok_and(|b| !b.0.is_empty())), board::count() == written) {
            board::write(&before, false);
        }
    }
    left(back.min(MOST_STEPS));
}
