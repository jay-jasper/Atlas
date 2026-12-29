//! 连按两下某个修饰键。只在用户自己打开以后才听，不拦。

use std::{cell::RefCell, time::{Duration, Instant}};

/// 一下按多久、两下隔多久以内才算。
const TAP: Duration = Duration::from_millis(250);
const GAP: Duration = Duration::from_millis(350);

#[derive(Default)]
struct Taps {
    down: Option<Instant>,
    last: Option<Instant>,
}
impl Taps {
    /// `alone`：现在按着的只有这个键。松开第二下时返回 `true`。
    fn flags(&mut self, alone: bool, none: bool, now: Instant) -> bool {
        if alone {
            self.down = Some(now);
            return false;
        }
        let quick = none && self.down.take().is_some_and(|down| now - down < TAP);
        if !quick {
            *self = Self::default();
            return false;
        }
        if self.last.take().is_some_and(|last| now - last < GAP + TAP) {
            return true;
        }
        self.last = Some(now);
        false
    }
    /// 按了别的键或鼠标，重新数。
    fn other(&mut self) {
        *self = Self::default();
    }
}

mod mac {
    use std::{ptr::NonNull, time::Instant};

    use block2::RcBlock;
    use objc2::{rc::Retained, runtime::AnyObject};
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags as Flags, NSEventType};
    use serde_json::json;

    use super::{RefCell, Taps};
    use crate::tools::emit;

    /// 放掉就不听了。一个听别的应用里的，一个听 Atlas 自己开着时的。
    struct Ears(Vec<Retained<AnyObject>>);
    impl Drop for Ears {
        fn drop(&mut self) {
            self.0.iter().for_each(|monitor| unsafe { NSEvent::removeMonitor(monitor) });
        }
    }
    thread_local! {
        static EARS: RefCell<Option<Ears>> = const { RefCell::new(None) };
        static TAPS: RefCell<Taps> = RefCell::new(Taps::default());
    }

    fn heard(event: &NSEvent, wanted: Flags) {
        let twice = TAPS.with_borrow_mut(|taps| {
            if event.r#type() != NSEventType::FlagsChanged {
                taps.other();
                return false;
            }
            let held = event.modifierFlags() & (Flags::Command | Flags::Option | Flags::Control | Flags::Shift);
            taps.flags(held == wanted, held.is_empty(), Instant::now())
        });
        if twice {
            emit("", "twice", json!(null));
        }
    }

    pub fn set(key: &str) {
        EARS.with_borrow_mut(|ears| {
            *ears = None;
            let wanted = match key {
                "cmd" => Flags::Command,
                "alt" => Flags::Option,
                "ctrl" => Flags::Control,
                "shift" => Flags::Shift,
                _ => return,
            };
            let mask = NSEventMask::FlagsChanged | NSEventMask::KeyDown | NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown;
            // 系统给的事件，在这次调用里一直有效
            let away = RcBlock::new(move |event: NonNull<NSEvent>| heard(unsafe { event.as_ref() }, wanted));
            let here = RcBlock::new(move |event: NonNull<NSEvent>| {
                heard(unsafe { event.as_ref() }, wanted);
                event.as_ptr()
            });
            let both = [NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &away), unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &here) }];
            *ears = Some(Ears(both.into_iter().flatten().collect()));
        });
    }
}

/// 在主线程上调。
pub use mac::set;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_two_quick_taps_count() {
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let mut taps = Taps::default();
        let tap = |taps: &mut Taps, from: u64, to: u64| {
            taps.flags(true, false, at(from));
            taps.flags(false, true, at(to))
        };
        assert!(!tap(&mut taps, 0, 80));
        assert!(tap(&mut taps, 200, 280));
        assert!(!tap(&mut taps, 400, 480), "第三下重新数");
        assert!(!tap(&mut taps, 2000, 2080), "隔太久");
        assert!(!tap(&mut taps, 2200, 2900), "按着不放");
        assert!(!tap(&mut taps, 3000, 3080));
        taps.other();
        assert!(!tap(&mut taps, 3200, 3280), "中间按了别的");
    }
}
