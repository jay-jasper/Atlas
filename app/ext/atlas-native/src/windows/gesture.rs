//! 甩窗口：按住 `⌃⌥`，指针朝一个方向移动，松开就放过去。还有标题栏上的两指轻扫。都在主线程上。

use std::{cell::RefCell, collections::BTreeMap, time::Duration};

use block2::RcBlock;
use dispatch2::{DispatchQueue, DispatchTime};
use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventPhase, NSEventType};
use objc2_foundation::MainThreadMarker;

use super::{
    ax::{self, Listed},
    geometry::{Rect, direction, place},
    overlay::{Preview, Ring},
    snap::{Dropped, ignored, pointer},
};

/// 停多久出圆环。
const PAUSE: Duration = Duration::from_millis(200);
/// 离起点多远才算选了方向。
const REACH: f64 = 36.0;
/// 标题栏大概多高，扫多远才算。
const TITLE_BAR: f64 = 32.0;
const SWIPE: f64 = 60.0;

#[derive(Default)]
pub struct Rules {
    /// 每个方向放到哪；空的是关掉。
    pub throw: BTreeMap<String, Rect>,
    pub swipe: bool,
    pub gap: f64,
    pub margin: f64,
    pub ignore: Vec<String>,
}

struct Throwing {
    window: Listed,
    x: f64,
    y: f64,
    choice: Option<&'static str>,
}

struct State {
    rules: Rules,
    dropped: Dropped,
    monitors: Vec<Retained<AnyObject>>,
    throwing: Option<Throwing>,
    /// 按着没松，但这次已经作废。
    void: bool,
    ring_shown: bool,
    /// 指针每动一次加一。
    moves: u64,
    preview: Preview,
    ring: Ring,
    swiping: Option<(Listed, f64, f64)>,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

fn with(f: impl FnOnce(&mut State, MainThreadMarker)) {
    STATE.with_borrow_mut(|state| {
        if let (Some(state), Some(mtm)) = (state, MainThreadMarker::new()) {
            f(state, mtm);
        }
    });
}

/// 用快捷键移动了窗口，按着的这一下就不再当作甩。
pub fn cancel() {
    crate::tools::runner::on_main(|_| with(|state, mtm| state.cancel(mtm)));
}

pub fn set(rules: Option<(Rules, Dropped)>) {
    STATE.with_borrow_mut(|state| {
        if let Some(old) = state.take() {
            for monitor in old.monitors {
                unsafe { NSEvent::removeMonitor(&monitor) };
            }
        }
        let Some((rules, dropped)) = rules else { return };
        let mut mask = NSEventMask::empty();
        if !rules.throw.is_empty() {
            mask |= NSEventMask::FlagsChanged | NSEventMask::MouseMoved | NSEventMask::KeyDown | NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown;
        }
        if rules.swipe {
            mask |= NSEventMask::ScrollWheel;
        }
        if mask.is_empty() {
            return;
        }
        let handler = RcBlock::new(|event: std::ptr::NonNull<NSEvent>| {
            // 系统给的事件，在这次调用里一直有效
            let event = unsafe { event.as_ref() };
            with(|state, mtm| state.event(mtm, event));
        });
        let monitors = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &handler).into_iter().collect();
        *state = Some(State {
            rules, dropped, monitors, throwing: None, void: false, ring_shown: false, moves: 0, preview: Preview::default(), ring: Ring::default(),
            swiping: None,
        });
    });
}

impl State {
    fn event(&mut self, mtm: MainThreadMarker, event: &NSEvent) {
        match event.r#type() {
            NSEventType::ScrollWheel => self.scroll(mtm, event),
            NSEventType::FlagsChanged => {
                let held = event.modifierFlags() & (NSEventModifierFlags::DeviceIndependentFlagsMask - NSEventModifierFlags::CapsLock);
                let ours = NSEventModifierFlags::Control | NSEventModifierFlags::Option;
                if held == ours && !self.void && self.throwing.is_none() {
                    let (_, x, y) = pointer(mtm);
                    let window = ax::listed().into_iter().find(|w| w.bounds.contains(x, y));
                    self.throwing = window.map(|window| Throwing { window, x, y, choice: None });
                } else if held.is_empty() || !held.contains(ours) {
                    // 松开了
                    let done = self.throwing.take().filter(|_| !self.void);
                    self.void = !held.is_empty() && self.void;
                    let target = done.as_ref().and_then(|t| self.target(t));
                    self.clear(mtm);
                    if let (Some(done), Some(target)) = (done, target)
                        && !ignored(&self.rules.ignore, done.window.pid)
                    {
                        (self.dropped)(done.window.id, Some(target), "throw");
                    }
                } else {
                    self.cancel(mtm);
                }
            }
            NSEventType::MouseMoved => self.moved(mtm),
            // 按了别的键或点了鼠标，这次就不是甩窗口
            _ => self.cancel(mtm),
        }
    }

    fn cancel(&mut self, mtm: MainThreadMarker) {
        if self.throwing.take().is_some() {
            self.void = true;
        }
        self.clear(mtm);
    }

    fn clear(&mut self, mtm: MainThreadMarker) {
        self.moves += 1;
        self.ring_shown = false;
        self.ring.hide();
        self.preview.show(mtm, 0.0, None);
    }

    fn target(&self, t: &Throwing) -> Option<Rect> {
        let frame = self.rules.throw.get(t.choice?)?;
        let screens = ax::screens();
        let area = screens.iter().find(|s| s.frame.contains(t.x, t.y))?.area;
        Some(place(area, *frame, self.rules.gap, self.rules.margin))
    }

    fn moved(&mut self, mtm: MainThreadMarker) {
        let Some(t) = &mut self.throwing else { return };
        let (_, x, y) = pointer(mtm);
        let choice = direction(x - t.x, y - t.y, REACH);
        let changed = choice != t.choice;
        t.choice = choice;
        self.moves += 1;
        if self.ring_shown {
            if changed {
                self.draw(mtm);
            }
            return;
        }
        let moves = self.moves;
        _ = DispatchQueue::main().after(DispatchTime::NOW.time(PAUSE.as_nanos() as i64), move || {
            with(|state, mtm| {
                if state.moves == moves && state.throwing.is_some() {
                    state.ring_shown = true;
                    state.draw(mtm);
                }
            });
        });
    }

    fn draw(&mut self, mtm: MainThreadMarker) {
        let (height, ..) = pointer(mtm);
        let Some(t) = &self.throwing else { return };
        let target = self.target(t);
        self.preview.show(mtm, height, target);
        self.ring.show(mtm, height, t.x, t.y, t.choice);
    }

    fn scroll(&mut self, mtm: MainThreadMarker, event: &NSEvent) {
        let phase = event.phase();
        if phase.contains(NSEventPhase::Began) {
            let (_, x, y) = pointer(mtm);
            let window = ax::listed().into_iter().find(|w| w.bounds.contains(x, y));
            self.swiping = window.filter(|w| y - w.bounds.y <= TITLE_BAR && !ignored(&self.rules.ignore, w.pid)).map(|w| (w, 0.0, 0.0));
        }
        let Some((window, dx, dy)) = &mut self.swiping else { return };
        // 统一成手指移动的方向，不管有没有开"自然滚动"
        let sign = if event.isDirectionInvertedFromDevice() { 1.0 } else { -1.0 };
        *dx += event.scrollingDeltaX() * sign;
        *dy += event.scrollingDeltaY() * sign;
        if !phase.contains(NSEventPhase::Ended) {
            return;
        }
        let (window, dx, dy) = (*window, *dx, *dy);
        self.swiping = None;
        if dx.abs().max(dy.abs()) < SWIPE {
            return;
        }
        let frame = match (dx.abs() > dy.abs(), dx > 0.0, dy > 0.0) {
            (true, true, _) => Rect { x: 0.5, y: 0.0, w: 0.5, h: 1.0 },
            (true, false, _) => Rect { x: 0.0, y: 0.0, w: 0.5, h: 1.0 },
            (false, _, false) => Rect { x: 0.0, y: 0.0, w: 1.0, h: 1.0 },
            _ => return (self.dropped)(window.id, None, "swipe"),
        };
        let screens = ax::screens();
        let area = screens[super::geometry::screen_of(&screens, window.bounds)].area;
        (self.dropped)(window.id, Some(place(area, frame, self.rules.gap, self.rules.margin)), "swipe");
    }
}
