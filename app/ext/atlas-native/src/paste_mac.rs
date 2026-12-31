//! 接管 `⌘V`，别的按键一概不看。

use std::{ffi::c_void, ptr::{NonNull, null_mut}, sync::{Once, atomic::{AtomicBool, Ordering}}, time::Duration};

use block2::RcBlock;
use objc2_app_kit::{NSWindowDidBecomeKeyNotification, NSWindowDidResignKeyNotification};
use objc2_foundation::{NSNotification, NSNotificationCenter};
use objc2_core_foundation::{CFRunLoop, kCFRunLoopDefaultMode};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags as Flags, CGEventTapProxy, CGEventType,
};

use super::caught;
use crate::{guard::guard, tap::Tap, typing};

const KEYS: Flags = Flags(Flags::MaskCommand.0 | Flags::MaskControl.0 | Flags::MaskAlternate.0 | Flags::MaskShift.0);

thread_local! {
    static TAP: Tap = const { Tap::new() };
}

/// 出错就把按键放过去，不能锁住键盘和鼠标。
unsafe extern "C-unwind" fn event(_: CGEventTapProxy, kind: CGEventType, event: NonNull<CGEvent>, _: *mut c_void) -> *mut CGEvent {
    guard("听按键", || judge(kind, event)).unwrap_or(event.as_ptr())
}

fn judge(kind: CGEventType, event: NonNull<CGEvent>) -> *mut CGEvent {
    if kind == CGEventType::TapDisabledByTimeout || kind == CGEventType::TapDisabledByUserInput {
        TAP.with(Tap::wake);
        return event.as_ptr();
    }
    let e = Some(unsafe { event.as_ref() });
    let field = |f| CGEvent::integer_value_field(e, f);
    let theirs = field(CGEventField::EventSourceUserData) != typing::OURS;
    let paste = field(CGEventField::KeyboardEventKeycode) == i64::from(typing::v()) && CGEvent::flags(e) & KEYS == Flags::MaskCommand;
    if theirs && paste && caught(field(CGEventField::KeyboardEventAutorepeat) != 0) { null_mut() } else { event.as_ptr() }
}

/// 在这条线上听；系统不让就是 `false`。
pub fn listen() -> bool {
    follow();
    TAP.with(|tap| tap.listen(1u64 << CGEventType::KeyDown.0, Some(event)))
}

/// Atlas 自己有窗口收着键盘。收按键的那条线不能等主线程，所以跟着通知记下来。
static OURS: AtomicBool = AtomicBool::new(false);

/// 按键会不会进 Atlas 自己的窗口。
pub fn ours() -> bool {
    OURS.load(Ordering::Relaxed)
}

fn follow() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        OURS.store(typing::keyboard().ours, Ordering::Relaxed);
        for (name, on) in [(unsafe { NSWindowDidBecomeKeyNotification }, true), (unsafe { NSWindowDidResignKeyNotification }, false)] {
            let note = RcBlock::new(move |_: NonNull<NSNotification>| OURS.store(on, Ordering::Relaxed));
            // 一直听着，不用取消
            std::mem::forget(unsafe { NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(Some(name), None, None, &note) });
        }
    });
}

pub fn stop() {
    TAP.with(Tap::stop);
}

/// 收着按键等一会儿。
pub fn wait(time: Duration) {
    CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, time.as_secs_f64(), false);
}
