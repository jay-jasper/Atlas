//! 听用户在别的应用里怎么动鼠标，不拦。都在主线程上。

use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSScreen};
use objc2_foundation::MainThreadMarker;

use crate::tools::runner::Main;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Down,
    Drag,
    Up,
    Move,
}

/// 放掉就不听了。
pub struct Watch(Retained<AnyObject>);

impl Drop for Watch {
    fn drop(&mut self) {
        unsafe { NSEvent::removeMonitor(&self.0) };
    }
}

/// 听左键和拖动，或者只听移动。`name` 只有 Windows 用。
pub fn watch(_name: &str, buttons: bool, f: impl Fn(Main, Kind) + 'static) -> Option<Watch> {
    let mask = if buttons { NSEventMask::LeftMouseDown | NSEventMask::LeftMouseDragged | NSEventMask::LeftMouseUp } else { NSEventMask::MouseMoved };
    let handler = RcBlock::new(move |event: std::ptr::NonNull<NSEvent>| {
        // 系统给的事件，在这次调用里一直有效
        let kind = match unsafe { event.as_ref() }.r#type() {
            NSEventType::LeftMouseDown => Kind::Down,
            NSEventType::LeftMouseDragged => Kind::Drag,
            NSEventType::LeftMouseUp => Kind::Up,
            _ => Kind::Move,
        };
        _ = MainThreadMarker::new().map(|main| f(main, kind));
    });
    NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &handler).map(Watch)
}

/// 主屏的高度，和指针在哪。坐标从主屏左上角算。
pub fn pointer(main: Main) -> (f64, f64, f64) {
    let height = NSScreen::screens(main).firstObject().map_or(0.0, |s| s.frame().size.height);
    let at = NSEvent::mouseLocation();
    (height, at.x, height - at.y)
}

/// 有鼠标键按着。
pub fn pressed() -> bool {
    NSEvent::pressedMouseButtons() != 0
}

/// 正按着 `⇧`。
pub fn shift() -> bool {
    NSEvent::modifierFlags_class().contains(NSEventModifierFlags::Shift)
}
