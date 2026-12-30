//! 甩窗口：按住 `⌃⌥`，指针朝一个方向移动，松开就放过去。还有标题栏上的两指轻扫。都在主线程上。

use std::{cell::RefCell, collections::BTreeMap, rc::Rc, time::Duration};

use crate::tools::runner::{Main, later, on_main};

use super::{
    ax::{self, Listed},
    geometry::{Rect, direction, place},
    mouse::pointer,
    overlay::{Preview, Ring},
    snap::{Dropped, ignored},
};

#[cfg_attr(windows, path = "../win/ears.rs")]
#[cfg_attr(target_os = "macos", path = "ears_mac.rs")]
mod ears;

/// 停多久出圆环。
const PAUSE: Duration = Duration::from_millis(200);
/// 按住不动多久，算是忘了键。
const HOLD: Duration = Duration::from_millis(800);
/// 离起点多远才算选了方向。
const REACH: f64 = 36.0;
#[cfg(target_os = "macos")]
/// 标题栏大概多高，扫多远才算。
const TITLE_BAR: f64 = 32.0;
#[cfg(target_os = "macos")]
const SWIPE: f64 = 60.0;

#[derive(Default)]
pub struct Rules {
    /// 每个方向放到哪；空的是关掉。
    pub throw: BTreeMap<String, Rect>,
    pub swipe: bool,
    pub gap: f64,
    pub margin: f64,
    pub ignore: Vec<String>,
    /// 按住不动时告诉谁：`true` 是该把键摆出来了，`false` 是松开了。
    pub hold: Option<Rc<dyn Fn(bool)>>,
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
    _ears: ears::Ears,
    throwing: Option<Throwing>,
    /// 按着没松，但这次已经作废。
    void: bool,
    ring_shown: bool,
    /// 指针每动一次加一。
    moves: u64,
    /// 说过该把键摆出来了，还没说松开。
    held: bool,
    preview: Preview,
    ring: Ring,
    #[cfg(target_os = "macos")]
    swiping: Option<(Listed, f64, f64)>,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
}

fn with(f: impl FnOnce(&mut State)) {
    STATE.with_borrow_mut(|state| _ = state.as_mut().map(f));
}

/// 用快捷键移动了窗口，按着的这一下就不再当作甩。
pub fn cancel() {
    on_main(|main| with(|state| state.cancel(main)));
}

pub fn set(rules: Option<(Rules, Dropped)>) {
    STATE.with_borrow_mut(|state| {
        _ = state.as_mut().map(|state| state.tell(false));
        *state = None;
        let Some((rules, dropped)) = rules else { return };
        if rules.throw.is_empty() && !rules.swipe && rules.hold.is_none() {
            return;
        }
        let _ears = ears::listen(!rules.throw.is_empty() || rules.hold.is_some(), rules.swipe);
        *state = Some(State {
            rules, dropped, _ears, throwing: None, void: false, ring_shown: false, moves: 0, held: false, preview: Preview::default(), ring: Ring::default(),
            #[cfg(target_os = "macos")]
            swiping: None,
        });
    });
}

/// 修饰键现在按着哪些。
#[derive(Clone, Copy)]
enum Keys {
    /// 正好是 `⌃⌥`。
    Ours,
    /// `⌃⌥` 之外还按了别的。
    More,
    /// 少了一个，还有按着的。
    Less,
    None,
}

impl State {
    fn keys(&mut self, mtm: Main, held: Keys) {
        match held {
            Keys::Ours if !self.void && self.throwing.is_none() => {
                let (_, x, y) = pointer(mtm);
                let window = ax::listed().into_iter().find(|w| w.bounds.contains(x, y));
                self.throwing = window.map(|window| Throwing { window, x, y, choice: None });
                self.moves += 1;
                if self.rules.hold.is_some() {
                    let moves = self.moves;
                    later(HOLD, move |_| with(|state| if state.moves == moves { state.tell(true) }));
                }
            }
            // 松开了
            Keys::Less | Keys::None => {
                let done = self.throwing.take().filter(|_| !self.void);
                self.void = matches!(held, Keys::Less) && self.void;
                let target = done.as_ref().and_then(|t| self.target(t));
                self.clear(mtm);
                if let (Some(done), Some(target)) = (done, target)
                    && !ignored(&self.rules.ignore, done.window.pid)
                {
                    (self.dropped)(done.window.id, Some(target), "throw");
                }
            }
            _ => self.cancel(mtm),
        }
    }

    fn cancel(&mut self, mtm: Main) {
        if self.throwing.take().is_some() {
            self.void = true;
        }
        self.clear(mtm);
    }

    fn tell(&mut self, held: bool) {
        if std::mem::replace(&mut self.held, held) != held {
            _ = self.rules.hold.as_ref().map(|hold| hold(held));
        }
    }

    fn clear(&mut self, mtm: Main) {
        self.tell(false);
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

    fn moved(&mut self, mtm: Main) {
        // 没打开甩，指针动了也不算
        if self.rules.throw.is_empty() {
            return;
        }
        let Some(t) = &mut self.throwing else { return };
        let (_, x, y) = pointer(mtm);
        let choice = direction(x - t.x, y - t.y, REACH);
        let changed = choice != t.choice;
        t.choice = choice;
        self.moves += 1;
        self.tell(false);
        if self.ring_shown {
            if changed {
                self.draw(mtm);
            }
            return;
        }
        let moves = self.moves;
        later(PAUSE, move |mtm| {
            with(|state| {
                if state.moves == moves && state.throwing.is_some() {
                    state.ring_shown = true;
                    state.draw(mtm);
                }
            });
        });
    }

    fn draw(&mut self, mtm: Main) {
        let (height, ..) = pointer(mtm);
        let Some(t) = &self.throwing else { return };
        let target = self.target(t);
        self.preview.show(mtm, height, target);
        self.ring.show(mtm, height, t.x, t.y, t.choice);
    }

    /// 标题栏上的两指轻扫，按手指移动的方向。`began` 是刚开始，`ended` 是手指离开了。
    #[cfg(target_os = "macos")]
    fn swipe(&mut self, mtm: Main, (mx, my): (f64, f64), began: bool, ended: bool) {
        if began {
            let (_, x, y) = pointer(mtm);
            let window = ax::listed().into_iter().find(|w| w.bounds.contains(x, y));
            self.swiping = window.filter(|w| y - w.bounds.y <= TITLE_BAR && !ignored(&self.rules.ignore, w.pid)).map(|w| (w, 0.0, 0.0));
        }
        let Some((window, dx, dy)) = &mut self.swiping else { return };
        *dx += mx;
        *dy += my;
        if !ended {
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
