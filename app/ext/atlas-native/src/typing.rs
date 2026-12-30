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

/// 最前面的还是不是 `target`。应用换到前面要一点时间，所以多看几次。
fn still(target: Option<i32>, mut front: impl FnMut() -> Option<i32>) -> bool {
    target.is_some() && (0..10).any(|n| {
        if n > 0 {
            sleep(Duration::from_millis(20));
        }
        front() == target
    })
}

/// 放进用户正在用的应用，再把光标往回退 `back` 个字。`restore` 是借用剪贴板，用完放回原来的内容。
/// 等的时候用户换了应用就不放，内容留在剪贴板里，返回 `false`。
pub fn insert(content: &Snapshot, restore: bool, back: usize) -> bool {
    insert_into(step_back(), content, restore, back)
}

/// 同 `insert`，已经知道要放进哪个应用。
pub fn insert_into(target: Option<i32>, content: &Snapshot, restore: bool, back: usize) -> bool {
    wait_until_away();
    if !still(target, front) {
        board::write(content, false);
        return false;
    }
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
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_same_app_gets_it() {
        assert!(still(Some(7), || Some(7)));
        assert!(!still(Some(7), || Some(8)));
        // 不知道原来是谁，就不放
        assert!(!still(None, || None));
        // 刚要换过去，等一下就到
        let mut seen = [Some(1), None, Some(7)].into_iter();
        assert!(still(Some(7), || seen.next().flatten()));
    }
}
