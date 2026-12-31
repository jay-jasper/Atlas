//! 拦下鼠标，Mac 上的写法。

use std::{
    ffi::c_void,
    ptr::{NonNull, null_mut},
    sync::atomic::{AtomicBool, Ordering},
};

use objc2_core_foundation::{CFRunLoop, kCFRunLoopDefaultMode};
use objc2_core_graphics::{CGEvent, CGEventFlags as Flags, CGEventTapProxy, CGEventType};

use crate::{guard::guard, tap::Tap};

use super::{COMMAND, CONTROL, Keys, Mouse, OPTION, SHIFT, heard, let_go, wanted};

static RUNNING: AtomicBool = AtomicBool::new(false);

thread_local! {
    static TAP: Tap = const { Tap::new() };
}

/// 关掉时那条线自己会发现。
pub fn listen(on: bool) {
    if on && !RUNNING.swap(true, Ordering::Relaxed) {
        _ = std::thread::Builder::new().name("window-drag".into()).spawn(watch);
    }
}

fn watch() {
    let kinds = [
        CGEventType::LeftMouseDown, CGEventType::LeftMouseDragged, CGEventType::LeftMouseUp, CGEventType::RightMouseDown,
        CGEventType::RightMouseDragged, CGEventType::RightMouseUp,
    ];
    let mask = kinds.iter().fold(0, |all, kind| all | 1u64 << kind.0);
    while wanted() {
        if !TAP.with(|tap| tap.listen(mask, Some(event))) {
            // 还没授权，过一会儿再试
            std::thread::sleep(std::time::Duration::from_secs(3));
            continue;
        }
        CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, 1.0, false);
    }
    TAP.with(Tap::stop);
    RUNNING.store(false, Ordering::Relaxed);
}

fn keys(flags: Flags) -> Keys {
    [(Flags::MaskCommand, COMMAND), (Flags::MaskControl, CONTROL), (Flags::MaskAlternate, OPTION), (Flags::MaskShift, SHIFT)]
        .iter()
        .filter(|(flag, _)| flags.contains(*flag))
        .fold(0, |all, (_, key)| all | key)
}

/// 出错就把按键放过去，不能锁住键盘和鼠标。
unsafe extern "C-unwind" fn event(_: CGEventTapProxy, kind: CGEventType, event: NonNull<CGEvent>, _: *mut c_void) -> *mut CGEvent {
    guard("听按键", || judge(kind, event)).unwrap_or(event.as_ptr())
}

fn judge(kind: CGEventType, event: NonNull<CGEvent>) -> *mut CGEvent {
    if kind == CGEventType::TapDisabledByTimeout || kind == CGEventType::TapDisabledByUserInput {
        TAP.with(Tap::wake);
        let_go();
        return event.as_ptr();
    }
    let e = Some(unsafe { event.as_ref() });
    let at = CGEvent::location(e);
    let mouse = match kind {
        CGEventType::LeftMouseDown | CGEventType::RightMouseDown => Mouse::Down(kind == CGEventType::RightMouseDown),
        CGEventType::LeftMouseDragged | CGEventType::RightMouseDragged => Mouse::Drag,
        _ => Mouse::Up,
    };
    if heard(mouse, keys(CGEvent::flags(e)), at.x, at.y) { null_mut() } else { event.as_ptr() }
}
