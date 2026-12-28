//! 甩窗口要听的事件，Windows 上的写法。触控板的轻扫系统不给，所以没有。

use std::sync::atomic::{AtomicBool, Ordering};

use super::{Keys, with};
use crate::{
    hooks::{self, CONTROL, OPTION, What},
    tools::runner::on_main,
};

/// 放掉就不听了。
pub struct Ears;

impl Drop for Ears {
    fn drop(&mut self) {
        hooks::forget("throw");
    }
}

pub fn listen(throw: bool, _: bool) -> Ears {
    /// `Ctrl+Alt` 正按着。平时的按键和移动不用告诉主线程。
    static HOT: AtomicBool = AtomicBool::new(false);
    /// 已经排了一次移动，不用再排。
    static MOVED: AtomicBool = AtomicBool::new(false);
    if throw {
        hooks::listen("throw", true, true, |event| {
            match event.what {
                What::KeyDown { again: true, .. } => {}
                What::KeyDown { code, .. } | What::KeyUp(code) if hooks::modifier(code) => {
                    const OURS: u8 = CONTROL | OPTION;
                    let keys = match event.held {
                        OURS => Keys::Ours,
                        0 => Keys::None,
                        held if held & OURS == OURS => Keys::More,
                        _ => Keys::Less,
                    };
                    let hot = event.held & OURS == OURS;
                    if HOT.swap(hot, Ordering::Relaxed) || hot {
                        on_main(move |main| with(|state| state.keys(main, keys)));
                    }
                }
                What::Move if HOT.load(Ordering::Relaxed) => {
                    if !MOVED.swap(true, Ordering::Relaxed) {
                        on_main(|main| {
                            MOVED.store(false, Ordering::Relaxed);
                            with(|state| state.moved(main));
                        });
                    }
                }
                // 按了别的键或点了鼠标，这次就不是甩窗口
                What::KeyDown { .. } | What::Down { .. } if HOT.load(Ordering::Relaxed) => on_main(|main| with(|state| state.cancel(main))),
                _ => {}
            }
            false
        });
    }
    Ears
}
