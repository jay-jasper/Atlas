//! 甩窗口和轻扫要听的事件，Mac 上的写法。

use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags as Flags, NSEventPhase, NSEventType};
use objc2_foundation::MainThreadMarker;

use super::{Keys, with};

/// 放掉就不听了。
pub struct Ears(Option<Retained<AnyObject>>);

impl Drop for Ears {
    fn drop(&mut self) {
        _ = self.0.take().map(|monitor| unsafe { NSEvent::removeMonitor(&monitor) });
    }
}

pub fn listen(throw: bool, swipe: bool) -> Ears {
    let mut mask = NSEventMask::empty();
    if throw {
        mask |= NSEventMask::FlagsChanged | NSEventMask::MouseMoved | NSEventMask::KeyDown | NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown;
    }
    if swipe {
        mask |= NSEventMask::ScrollWheel;
    }
    let handler = RcBlock::new(|event: std::ptr::NonNull<NSEvent>| {
        // 系统给的事件，在这次调用里一直有效
        _ = MainThreadMarker::new().map(|main| heard(main, unsafe { event.as_ref() }));
    });
    Ears(NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &handler))
}

fn heard(main: MainThreadMarker, event: &NSEvent) {
    match event.r#type() {
        NSEventType::ScrollWheel => {
            let phase = event.phase();
            // 统一成手指移动的方向，不管有没有开"自然滚动"
            let sign = if event.isDirectionInvertedFromDevice() { 1.0 } else { -1.0 };
            let by = (event.scrollingDeltaX() * sign, event.scrollingDeltaY() * sign);
            with(|state| state.swipe(main, by, phase.contains(NSEventPhase::Began), phase.contains(NSEventPhase::Ended)));
        }
        NSEventType::FlagsChanged => {
            let held = event.modifierFlags() & (Flags::DeviceIndependentFlagsMask - Flags::CapsLock);
            let ours = Flags::Control | Flags::Option;
            let keys = if held == ours {
                Keys::Ours
            } else if held.is_empty() {
                Keys::None
            } else if held.contains(ours) {
                Keys::More
            } else {
                Keys::Less
            };
            with(|state| state.keys(main, keys));
        }
        NSEventType::MouseMoved => with(|state| state.moved(main)),
        // 按了别的键或点了鼠标，这次就不是甩窗口
        _ => with(|state| state.cancel(main)),
    }
}
