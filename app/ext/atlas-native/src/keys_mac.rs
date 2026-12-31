//! 听用户打字，Mac 上的写法。只听，不拦。

use std::{cell::RefCell, ffi::c_void, ptr::NonNull, sync::LazyLock, time::Duration};

use dispatch2::{DispatchQueue, DispatchRetained, DispatchTime};
use objc2_core_foundation::{CFMachPort, CFRetained, CFRunLoop, kCFRunLoopCommonModes, kCFRunLoopDefaultMode};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventTapProxy, CGEventType,
};

use super::{Key, heard};
use crate::{guard::guard, typing};

thread_local! {
    /// 只在听按键的线程上用。
    static TAP: RefCell<Option<CFRetained<CFMachPort>>> = const { RefCell::new(None) };
}

/// 看光标的事都排在这一条线上，免得两边同时问同一个应用。
fn queue() -> &'static DispatchQueue {
    static QUEUE: LazyLock<DispatchRetained<DispatchQueue>> = LazyLock::new(|| DispatchQueue::new("dev.atlas.expand", None));
    &QUEUE
}

pub fn later(after: Duration, f: impl FnOnce() + Send + 'static) {
    _ = queue().after(DispatchTime::NOW.time(after.as_nanos() as i64), || _ = guard("看光标", f));
}

pub fn now<R: Send>(f: impl FnOnce() -> Option<R> + Send) -> Option<R> {
    let mut found = None;
    queue().exec_sync(|| found = guard("看光标", f).flatten());
    found
}

/// 出错就把按键放过去，不能锁住键盘和鼠标。
unsafe extern "C-unwind" fn event(_: CGEventTapProxy, kind: CGEventType, event: NonNull<CGEvent>, _: *mut c_void) -> *mut CGEvent {
    guard("听按键", || judge(kind, event)).unwrap_or(event.as_ptr())
}

fn judge(kind: CGEventType, event: NonNull<CGEvent>) -> *mut CGEvent {
    let e = Some(unsafe { event.as_ref() });
    if kind == CGEventType::TapDisabledByTimeout || kind == CGEventType::TapDisabledByUserInput {
        TAP.with_borrow(|tap| _ = tap.as_ref().map(|tap| CGEvent::tap_enable(tap, true)));
        return event.as_ptr();
    }
    if CGEvent::integer_value_field(e, CGEventField::EventSourceUserData) == typing::OURS {
        return event.as_ptr();
    }
    let shortcut = CGEvent::flags(e).intersects(CGEventFlags::MaskCommand | CGEventFlags::MaskControl);
    heard(match CGEvent::integer_value_field(e, CGEventField::KeyboardEventKeycode) {
        _ if kind != CGEventType::KeyDown || shortcut => Key::Away,
        // Esc、Tab、Home、PageUp、End、PageDown、方向键
        53 | 48 | 115 | 116 | 119 | 121 | 123..=126 => Key::Away,
        51 => Key::Back,
        _ => Key::Letter,
    });
    event.as_ptr()
}

/// 在这条线上听；系统不让就是 `false`。
pub fn listen() -> bool {
    if TAP.with_borrow(Option::is_some) {
        return true;
    }
    let mask = [CGEventType::KeyDown, CGEventType::LeftMouseDown, CGEventType::RightMouseDown, CGEventType::OtherMouseDown];
    let mask = mask.iter().fold(0, |all, kind| all | 1u64 << kind.0);
    let tap = unsafe {
        CGEvent::tap_create(
            CGEventTapLocation::SessionEventTap, CGEventTapPlacement::HeadInsertEventTap, CGEventTapOptions::ListenOnly, mask,
            Some(event), std::ptr::null_mut(),
        )
    };
    let Some(tap) = tap else { return false };
    let source = CFMachPort::new_run_loop_source(None, Some(&tap), 0);
    if let Some(run_loop) = CFRunLoop::current() {
        run_loop.add_source(source.as_deref(), unsafe { kCFRunLoopCommonModes });
    }
    TAP.set(Some(tap));
    true
}

pub fn stop() {
    if let Some(tap) = TAP.take() {
        CGEvent::tap_enable(&tap, false);
        tap.invalidate();
    }
}

/// 收着按键等一会儿。
pub fn wait(time: Duration) {
    CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, time.as_secs_f64(), false);
}
