//! 贴边收起：窗口藏到屏幕边外，只露一条；指针碰到边就滑出，离开又收回。

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    thread::sleep,
    time::Duration,
};

use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSEvent, NSEventMask, NSWorkspace};
use objc2_foundation::MainThreadMarker;
use serde::{Deserialize, Serialize};

use super::{
    ax,
    geometry::{Rect, screen_of},
    snap::pointer,
};

/// 露在外面多宽。
const PEEK: f64 = 6.0;
/// 指针离开窗口多远才收回。
const AWAY: f64 = 24.0;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Hidden {
    /// 收起以前在哪。
    home: Rect,
    left: bool,
    /// 屏幕的那条边。
    edge: f64,
    /// 现在滑出来了。
    out: bool,
}

impl Hidden {
    fn away(&self) -> Rect {
        Rect { x: if self.left { self.edge - self.home.w + PEEK } else { self.edge - PEEK }, ..self.home }
    }
    fn shown(&self) -> Rect {
        Rect { x: if self.left { self.edge } else { self.edge - self.home.w }, ..self.home }
    }
}

#[derive(Default)]
struct State {
    file: PathBuf,
    all: BTreeMap<u32, Hidden>,
    busy: bool,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    f(STATE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_default())
}

thread_local! {
    static MONITOR: std::cell::RefCell<Option<Retained<AnyObject>>> = const { std::cell::RefCell::new(None) };
}

fn save(state: &State) {
    let done = if state.all.is_empty() { fs::remove_file(&state.file) } else { fs::write(&state.file, serde_json::to_vec(&state.all).unwrap_or_default()) };
    if let Err(error) = done
        && error.kind() != std::io::ErrorKind::NotFound
    {
        eprintln!("记不下收起的窗口：{error}");
    }
    let wanted = !state.all.is_empty();
    DispatchQueue::main().exec_async(move || {
        MONITOR.with_borrow_mut(|monitor| {
            if !wanted {
                _ = monitor.take().map(|m| unsafe { NSEvent::removeMonitor(&m) });
            } else if monitor.is_none() {
                let handler = RcBlock::new(|_: std::ptr::NonNull<NSEvent>| moved());
                *monitor = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(NSEventMask::MouseMoved, &handler);
            }
        });
    });
}

/// 上次没来得及放回来的（例如被强制退出），现在放回来。
pub fn recover(folder: &Path) {
    let file = folder.join("stash.json");
    let old: BTreeMap<u32, Hidden> = fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let first = with(|state| {
        let first = state.file != file;
        state.file = file;
        first
    });
    if first {
        for (id, hidden) in old {
            // 编号可能已经给了别的窗口，位置对得上才动
            if ax::listed_one(id).is_some_and(|w| w.bounds.near(&hidden.away(), 3.0) || w.bounds.near(&hidden.shown(), 3.0)) {
                _ = ax::move_window(id, hidden.home);
            }
        }
        with(|state| save(state));
    }
}

/// 收到窗口现在靠近的那一边。
pub fn stash(id: u32, left: Option<bool>) -> Result<(), String> {
    let home = ax::listed_one(id).ok_or("window:gone")?.bounds;
    let screens = ax::screens();
    let screen = screens.get(screen_of(&screens, home)).ok_or("window:gone")?.frame;
    // 旁边还有一块屏幕的话，藏过去的部分会露在那边
    let free = |left: bool| {
        let x = if left { screen.x - 2.0 } else { screen.right() + 2.0 };
        !screens.iter().any(|s| x >= s.frame.x && x < s.frame.right() && s.frame.y < home.bottom() && s.frame.bottom() > home.y)
    };
    let near_left = home.x + home.w / 2.0 < screen.x + screen.w / 2.0;
    let left = left.unwrap_or(if free(near_left) { near_left } else { !near_left });
    if !free(left) {
        return Err("window:neighbour".into());
    }
    let hidden = Hidden { home, left, edge: if left { screen.x } else { screen.right() }, out: false };
    slide(id, home, hidden.away())?;
    with(|state| {
        state.all.insert(id, hidden);
        save(state);
    });
    Ok(())
}

/// 放回原处。`None` 是全部。返回放回了几个。
pub fn restore(id: Option<u32>) -> usize {
    if with(|state| state.all.is_empty()) {
        return 0;
    }
    let back: Vec<(u32, Hidden)> = with(|state| {
        let wanted: Vec<u32> = state.all.keys().copied().filter(|k| id.is_none_or(|id| id == *k)).collect();
        let back = wanted.iter().filter_map(|k| Some((*k, state.all.remove(k)?))).collect();
        save(state);
        back
    });
    for (id, hidden) in &back {
        _ = ax::move_window(*id, hidden.home);
    }
    back.len()
}

pub fn is_stashed(id: u32) -> bool {
    with(|state| state.all.contains_key(&id))
}

fn slide(id: u32, from: Rect, to: Rect) -> Result<(), String> {
    let window = ax::handle(id)?;
    let steps = if NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion() { 1 } else { 8 };
    for step in 1..=steps {
        let t = f64::from(step) / f64::from(steps);
        let eased = 1.0 - (1.0 - t).powi(3);
        window.put(Rect { x: from.x + (to.x - from.x) * eased, ..to }, false);
        if step < steps {
            sleep(Duration::from_millis(12));
        }
    }
    Ok(())
}

/// 指针动了：该滑出来的滑出来，该收回的收回。
fn moved() {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let (_, x, y) = pointer(mtm);
    let next = with(|state| {
        if state.busy {
            return None;
        }
        let found = state.all.iter().find_map(|(id, h)| {
            let row = y >= h.home.y && y < h.home.bottom();
            let touching = row && (x - h.edge).abs() <= PEEK;
            let r = h.shown();
            let near = x >= r.x - AWAY && x < r.right() + AWAY && y >= r.y - AWAY && y < r.bottom() + AWAY;
            (if h.out { !near } else { touching }).then_some((*id, *h))
        });
        state.busy = found.is_some();
        found
    });
    let Some((id, hidden)) = next else { return };
    let pressed = NSEvent::pressedMouseButtons() != 0;
    DispatchQueue::global_queue(dispatch2::GlobalQueueIdentifier::QualityOfService(dispatch2::DispatchQoS::UserInteractive)).exec_async(move || {
        let expected = if hidden.out { hidden.shown() } else { hidden.away() };
        let still = ax::listed_one(id).is_some_and(|w| (w.bounds.x - expected.x).abs() <= 3.0);
        let done = still && !pressed && slide(id, expected, if hidden.out { hidden.away() } else { hidden.shown() }).is_ok();
        if done && !hidden.out {
            _ = ax::handle(id).map(|w| w.raise());
        }
        with(|state| {
            state.busy = false;
            if done {
                _ = state.all.get_mut(&id).map(|h| h.out = !h.out);
            } else if !still {
                // 用户自己拖走了，或者窗口关了
                state.all.remove(&id);
                save(state);
            }
        });
    });
}
