//! 按住修饰键，在窗口任意处拖动来移动，右键拖动来改大小。只有按着修饰键时才拦下鼠标。

use std::{
    ffi::c_void,
    ptr::{NonNull, null_mut},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use objc2_core_foundation::{CFMachPort, CFRetained, CFRunLoop, kCFRunLoopDefaultMode};
use objc2_core_graphics::{CGEvent, CGEventFlags, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventTapProxy, CGEventType};

use super::{
    ax::{self, Handle},
    geometry::Rect,
    snap::ignored,
};

const KEYS: CGEventFlags = CGEventFlags(
    CGEventFlags::MaskCommand.0 | CGEventFlags::MaskControl.0 | CGEventFlags::MaskAlternate.0 | CGEventFlags::MaskShift.0,
);

struct Wanted {
    flags: CGEventFlags,
    ignore: Vec<String>,
}

struct Held {
    window: Handle,
    start: Rect,
    x: f64,
    y: f64,
    resize: bool,
    /// 接下来要放到哪。
    next: Option<Rect>,
}

static WANTED: Mutex<Option<Wanted>> = Mutex::new(None);
static HELD: Mutex<Option<Held>> = Mutex::new(None);
static RUNNING: AtomicBool = AtomicBool::new(false);
static MOVING: AtomicBool = AtomicBool::new(false);

thread_local! {
    static TAP: std::cell::RefCell<Option<CFRetained<CFMachPort>>> = const { std::cell::RefCell::new(None) };
}

fn lock<T>(of: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    of.lock().unwrap_or_else(|e| e.into_inner())
}

/// `keys` 例如 `ctrl+alt`；空的是关掉。
pub fn set(keys: &str, ignore: Vec<String>) {
    let mut flags = CGEventFlags::empty();
    for key in keys.split('+') {
        flags |= match key {
            "cmd" => CGEventFlags::MaskCommand,
            "ctrl" => CGEventFlags::MaskControl,
            "alt" => CGEventFlags::MaskAlternate,
            "shift" => CGEventFlags::MaskShift,
            _ => CGEventFlags::empty(),
        };
    }
    *lock(&WANTED) = (!flags.is_empty()).then_some(Wanted { flags, ignore });
    if !flags.is_empty() && !RUNNING.swap(true, Ordering::Relaxed) {
        _ = std::thread::Builder::new().name("window-drag".into()).spawn(watch);
    }
}

fn watch() {
    let kinds = [
        CGEventType::LeftMouseDown, CGEventType::LeftMouseDragged, CGEventType::LeftMouseUp, CGEventType::RightMouseDown,
        CGEventType::RightMouseDragged, CGEventType::RightMouseUp,
    ];
    let mask = kinds.iter().fold(0, |all, kind| all | 1u64 << kind.0);
    while lock(&WANTED).is_some() {
        if TAP.with_borrow(Option::is_none) {
            let tap = unsafe {
                CGEvent::tap_create(
                    CGEventTapLocation::SessionEventTap, CGEventTapPlacement::HeadInsertEventTap, CGEventTapOptions::Default, mask, Some(event),
                    null_mut(),
                )
            };
            let Some(tap) = tap else {
                // 还没授权，过一会儿再试
                std::thread::sleep(std::time::Duration::from_secs(3));
                continue;
            };
            let source = CFMachPort::new_run_loop_source(None, Some(&tap), 0);
            _ = CFRunLoop::current().map(|r| r.add_source(source.as_deref(), unsafe { kCFRunLoopDefaultMode }));
            TAP.set(Some(tap));
        }
        CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, 2.0, false);
    }
    _ = TAP.take().map(|tap| tap.invalidate());
    RUNNING.store(false, Ordering::Relaxed);
}

unsafe extern "C-unwind" fn event(_: CGEventTapProxy, kind: CGEventType, event: NonNull<CGEvent>, _: *mut c_void) -> *mut CGEvent {
    if kind == CGEventType::TapDisabledByTimeout || kind == CGEventType::TapDisabledByUserInput {
        TAP.with_borrow(|tap| _ = tap.as_ref().map(|tap| CGEvent::tap_enable(tap, true)));
        *lock(&HELD) = None;
        return event.as_ptr();
    }
    let e = Some(unsafe { event.as_ref() });
    let at = CGEvent::location(e);
    let taken = match kind {
        CGEventType::LeftMouseDown | CGEventType::RightMouseDown => grab(CGEvent::flags(e), at.x, at.y, kind == CGEventType::RightMouseDown),
        CGEventType::LeftMouseDragged | CGEventType::RightMouseDragged => drag(at.x, at.y),
        _ => lock(&HELD).take().is_some(),
    };
    if taken { null_mut() } else { event.as_ptr() }
}

fn grab(flags: CGEventFlags, x: f64, y: f64, resize: bool) -> bool {
    let wanted = lock(&WANTED);
    let Some(wanted) = wanted.as_ref().filter(|w| flags & KEYS == w.flags) else { return false };
    let Some(under) = ax::listed().into_iter().find(|w| w.bounds.contains(x, y)) else { return false };
    if ignored(&wanted.ignore, under.pid) {
        return false;
    }
    let Ok(window) = ax::handle(under.id) else { return false };
    window.raise();
    *lock(&HELD) = Some(Held { window, start: under.bounds, x, y, resize, next: None });
    true
}

fn drag(x: f64, y: f64) -> bool {
    let mut held = lock(&HELD);
    let Some(h) = held.as_mut() else { return false };
    h.next = Some(if h.resize { stretch(h.start, h.x, h.y, x - h.x, y - h.y) } else { Rect { x: h.start.x + x - h.x, y: h.start.y + y - h.y, ..h.start } });
    drop(held);
    // 移动窗口要等对方回答，不能在这里等，不然鼠标会卡
    if !MOVING.swap(true, Ordering::AcqRel) {
        dispatch2::DispatchQueue::global_queue(dispatch2::GlobalQueueIdentifier::QualityOfService(dispatch2::DispatchQoS::UserInteractive))
            .exec_async(follow);
    }
    true
}

fn follow() {
    loop {
        let next = lock(&HELD).as_mut().and_then(|h| Some((h.next.take()?, h.window.clone(), h.resize)));
        let Some((to, window, resize)) = next else { break };
        window.put(to, resize);
    }
    MOVING.store(false, Ordering::Release);
}

/// 从离指针最近的那个角改大小。
fn stretch(r: Rect, x: f64, y: f64, dx: f64, dy: f64) -> Rect {
    const LEAST: f64 = 80.0;
    let (left, top) = (x < r.x + r.w / 2.0, y < r.y + r.h / 2.0);
    let w = (if left { r.w - dx } else { r.w + dx }).max(LEAST);
    let h = (if top { r.h - dy } else { r.h + dy }).max(LEAST);
    Rect { x: if left { r.right() - w } else { r.x }, y: if top { r.bottom() - h } else { r.y }, w, h }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resizes_from_the_nearest_corner() {
        let r = Rect { x: 100.0, y: 100.0, w: 400.0, h: 300.0 };
        assert_eq!(stretch(r, 480.0, 380.0, 10.0, 20.0), Rect { w: 410.0, h: 320.0, ..r });
        assert_eq!(stretch(r, 110.0, 110.0, 10.0, 20.0), Rect { x: 110.0, y: 120.0, w: 390.0, h: 280.0 });
        // 再小也留一块，而且对面那个角不动
        assert_eq!(stretch(r, 110.0, 380.0, 900.0, -900.0), Rect { x: 420.0, y: 100.0, w: 80.0, h: 80.0 });
    }
}
