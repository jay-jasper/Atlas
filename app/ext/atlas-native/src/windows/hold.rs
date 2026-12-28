//! 按住修饰键，在窗口任意处拖动来移动，右键拖动来改大小。只有按着修饰键时才拦下鼠标。

use std::sync::{
    Mutex,
    atomic::{AtomicBool, Ordering},
};

use crate::tools::runner::aside;

use super::{
    ax::{self, Handle},
    geometry::Rect,
    snap::ignored,
};

#[cfg_attr(windows, path = "../win/grab.rs")]
#[cfg_attr(target_os = "macos", path = "grab_mac.rs")]
mod grab;

/// 按着的修饰键，几个加在一起。
type Keys = u8;
const COMMAND: Keys = 1;
const CONTROL: Keys = 2;
const OPTION: Keys = 4;
const SHIFT: Keys = 8;

struct Wanted {
    keys: Keys,
    ignore: Vec<String>,
}

/// 鼠标做了什么。
enum Mouse {
    /// 按下；`true` 是右键。
    Down(bool),
    Drag,
    Up,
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
static MOVING: AtomicBool = AtomicBool::new(false);

fn lock<T>(of: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    of.lock().unwrap_or_else(|e| e.into_inner())
}

/// `keys` 例如 `ctrl+alt`；空的是关掉。
pub fn set(keys: &str, ignore: Vec<String>) {
    let one = |key: &str| match key {
        "cmd" => COMMAND,
        "ctrl" => CONTROL,
        "alt" => OPTION,
        "shift" => SHIFT,
        _ => 0,
    };
    let keys = keys.split('+').map(one).fold(0, |all, key| all | key);
    *lock(&WANTED) = (keys != 0).then_some(Wanted { keys, ignore });
    grab::listen(keys != 0);
}

/// 还要不要拦。
#[cfg(target_os = "macos")]
fn wanted() -> bool {
    lock(&WANTED).is_some()
}

/// 用不着了，或者系统把监听停过一次。
#[cfg(target_os = "macos")]
fn let_go() {
    *lock(&HELD) = None;
}

/// 鼠标动了；返回 `true` 就不交给别的应用。
fn heard(mouse: Mouse, held: Keys, x: f64, y: f64) -> bool {
    match mouse {
        Mouse::Down(right) => take(held, x, y, right),
        Mouse::Drag => drag(x, y),
        Mouse::Up => lock(&HELD).take().is_some(),
    }
}

fn take(held: Keys, x: f64, y: f64, resize: bool) -> bool {
    let wanted = lock(&WANTED);
    let Some(wanted) = wanted.as_ref().filter(|w| held == w.keys) else { return false };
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
        aside(follow);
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
