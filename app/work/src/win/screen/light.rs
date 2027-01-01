//! 不收点击的三样：只让最前面的窗口亮着、跟着指针的光圈和聚光灯、比例参考框。

use std::{rc::Rc, sync::atomic::AtomicU64, time::{Duration, Instant}};

use serde_json::{Value, json};
use windows::Win32::{
    Foundation::HWND,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

use super::{desk::*, ink::*};
use crate::{Done, Trouble, Work, win::screen_rules::{Area, At, area, at, faded, framed, prompt::Spot, ripple}};

// MARK: 专注压暗

/// 每块屏幕铺一层暗色，紧贴在最前面那个窗口的后面。同时只有一份，后来的换掉先来的。
pub fn dim(data: &Value, work: &Work) -> Done {
    static ONE: AtomicU64 = AtomicU64::new(0);
    let turn = Turn::take(&ONE);
    let _stage = Stage::open(data);
    let dark = data["dark"].as_f64().unwrap_or(0.45).clamp(0.05, 0.9);
    let build = || screens().iter().map(|one| {
        let layer = Window::open(How { through: true, dark: true, low: true, ..How::default() }, "")?;
        layer.fade(0.0);
        layer.put(one.all);
        Ok(layer)
    }).collect::<Result<Vec<_>, Trouble>>();
    let mut layers = build()?;
    work.say(json!(true));
    let (mut last, mut alpha, mut to, mut before) = (HWND::default(), 0.0, 0.0, Instant::now());
    let mut replaced = false;
    loop {
        replaced |= turn.lost();
        let over = work.stopped() || replaced;
        if pump(if alpha == to { IDLE } else { FRAME }).iter().any(|(_, said)| *said == Said::Screens) {
            (layers, last, alpha) = (build()?, HWND::default(), 0.0);
        }
        match front() {
            _ if over => to = 0.0,
            // 桌面在前面时不用压暗
            Front::Desktop => (last, to) = (HWND::default(), 0.0),
            Front::Window(window) if window != last => {
                (last, to) = (window, dark);
                layers.iter().for_each(|layer| below(layer, window));
            }
            _ => {}
        }
        let gone = before.elapsed().as_secs_f64();
        before = Instant::now();
        if alpha != to {
            // 收起要在 200 毫秒里做完，比出来快一点
            alpha = faded(alpha, to, dark, gone.min(0.05), if still() { 0.0 } else if over { 0.1 } else { 0.2 });
            layers.iter().for_each(|layer| layer.fade(alpha));
        } else if over {
            return if replaced { Err(Trouble("failed:replaced".into())) } else { Ok(json!(null)) };
        }
    }
}
enum Front {
    Desktop,
    Window(HWND),
    /// 任务栏、很小的窗口、我们自己的浮层：不算换了。
    Same,
}
fn front() -> Front {
    // SAFETY: 没有参数
    let window = unsafe { GetForegroundWindow() };
    if window.is_invalid() {
        return Front::Same;
    }
    let size = frame_of(window);
    match class_of(window).as_str() {
        "Progman" | "WorkerW" => Front::Desktop,
        "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "AtlasOverlay" | "AtlasDark" => Front::Same,
        _ if size.w <= 80.0 || size.h <= 60.0 => Front::Same,
        _ => Front::Window(window),
    }
}
/// 垫到 `window` 后面。它本来就浮在最上面的，垫在所有普通窗口上面，自己不跟着浮起来。
fn below(layer: &Window, window: HWND) {
    // SAFETY: 只动自己的窗口；`window` 不在了只是不成
    unsafe {
        let floats = GetWindowLongPtrW(window, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 != 0;
        _ = SetWindowPos(layer.0, Some(if floats { HWND_NOTOPMOST } else { window }), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW);
    }
}

// MARK: 光圈和聚光灯

#[derive(Clone, Copy, PartialEq)]
struct Glowing {
    halo: bool,
    spot: bool,
    ripple: bool,
    size: f64,
    color: u32,
}
impl Glowing {
    /// 没写的不变。
    fn set(&mut self, data: &Value) {
        let flag = |key: &str, now: bool| data[key].as_bool().unwrap_or(now);
        (self.halo, self.spot, self.ripple) = (flag("halo", self.halo), flag("spot", self.spot), flag("ripple", self.ripple));
        self.size = data["size"].as_f64().unwrap_or(self.size).clamp(8.0, 200.0);
        self.color = match data["color"].as_str() { Some("yellow") => 0xFFCC00, Some("red") => 0xFF3B30, Some("blue") => 0x007AFF, Some("white") => 0xFFFFFF, _ => self.color };
    }
}
/// 点了一下荡开的一圈，位置是像素。
struct Ring {
    p: At,
    right: bool,
    since: Instant,
}
/// 一块屏幕上的一层。
struct Glow {
    pane: Pane,
    /// 上一幅画在哪，点。
    last: Option<Area>,
}
impl Glow {
    fn draw(&mut self, mouse: At, o: &Glowing, rings: &[Ring], whole: bool) {
        let own = |p: At| self.pane.inside(at(p.x - self.pane.at.x, p.y - self.pane.at.y));
        let here = self.pane.at.contains(mouse).then(|| own(mouse));
        let round = |p: At, r: f64| area(p.x - r, p.y - r, r * 2.0, r * 2.0);
        let reach = if o.spot { o.size * 4.0 } else { o.size } + 4.0;
        let calm = still();
        let rings: Vec<_> = rings.iter().filter(|one| self.pane.at.contains(one.p)).filter_map(|one| Some((own(one.p), one.right, ripple(one.since.elapsed().as_secs_f64(), calm)?))).collect();
        let spots = here.filter(|_| o.halo || o.spot).map(|p| round(p, reach)).into_iter().chain(rings.iter().map(|(p, ..)| round(*p, o.size * 1.7 + 4.0)));
        let now = spots.reduce(Area::joined);
        let dirty = match (self.last, now) { (Some(a), Some(b)) => Some(a.joined(b)), (a, b) => a.or(b) };
        self.last = now;
        if dirty.is_none() && !whole {
            return;
        }
        self.pane.draw(dirty.filter(|_| !whole), |pen| {
            match here {
                Some(p) if o.spot => pen.shade(pen.room, Hole::Oval(p, o.size * 4.0), black(0.55)),
                _ if o.spot => pen.fill(pen.room, black(0.55)),
                _ => {}
            }
            if let Some(p) = here.filter(|_| o.halo) {
                pen.oval(round(p, o.size), 0.0, rgb(o.color, 0.35));
            }
            for (p, right, (grown, alpha)) in &rings {
                pen.oval(round(*p, o.size * grown), 3.0, rgb(if *right { 0x007AFF } else { o.color }, *alpha));
            }
        });
    }
}
/// 每一幅看一眼指针在哪、按了没有。不装钩子：画得慢的时候，整台电脑的鼠标不能跟着慢。
pub fn pointer(data: &Value, work: &Work) -> Done {
    let _stage = Stage::open(data);
    let ink = Ink::new()?;
    let mut o = Glowing { halo: true, spot: false, ripple: true, size: 24.0, color: 0xFFCC00 };
    o.set(data);
    o.set(&data["now"]);
    let build = |ink: &Rc<Ink>| screens().iter().map(|one: &Spot| {
        let mut pane = Pane::new(Window::open(How { through: true, ..How::default() }, "")?, ink, false);
        pane.place(one.all, one.scale);
        Ok(Glow { pane, last: None })
    }).collect::<Result<Vec<_>, Trouble>>();
    let mut all = build(&ink)?;
    let (mut rings, mut before, mut whole): (Vec<Ring>, _, _) = (vec![], None, true);
    let mut buttons = [false; 2];
    while !work.stopped() {
        for said in work.told() {
            o.set(&said);
            whole = true;
        }
        if pump(FRAME).iter().any(|(_, said)| *said == Said::Screens) {
            (all, whole) = (build(&ink)?, true);
        }
        let now = mouse();
        for (n, right) in [(0, false), (1, true)] {
            let down = pressed(right);
            if down && !buttons[n] && o.ripple {
                rings.push(Ring { p: now, right, since: Instant::now() });
            }
            buttons[n] = down;
        }
        if whole || before != Some(now) || !rings.is_empty() {
            all.iter_mut().for_each(|one| one.draw(now, &o, &rings, whole));
            // 这一幅还有圈的，下一幅再画一次，最后一圈的印子才擦得掉
            before = rings.is_empty().then_some(now);
            rings.retain(|one| one.since.elapsed() < Duration::from_millis(450));
            whole = false;
        }
    }
    Ok(json!(null))
}
/// 按着没有，或者刚刚很快地点了一下。左右手换过键的，照用户的来。
fn pressed(right: bool) -> bool {
    // SAFETY: 只问状态
    let state = unsafe { GetAsyncKeyState((if (GetSystemMetrics(SM_SWAPBUTTON) != 0) == right { VK_LBUTTON } else { VK_RBUTTON }).0.into()) };
    state < 0 || state & 1 != 0
}

// MARK: 比例参考框

/// 鼠标穿过去，录屏和截图里没有它。
pub fn guides(data: &Value, work: &Work) -> Done {
    let good = |data: &Value| data["ratio"].as_f64().filter(|ratio| ratio.is_finite() && *ratio > 0.0);
    let mut ratio = good(data).ok_or_else(|| Trouble("failed:ratio".into()))?;
    let mut lines = data["lines"].as_str().unwrap_or("none").to_owned();
    let _stage = Stage::open(data);
    let mut pane = Pane::new(Window::open(How { through: true, hidden: Hidden::Gone, ..How::default() }, "Atlas Guide")?, &Ink::new()?, false);
    let mut said = vec![data["now"].clone()];
    loop {
        for one in &said {
            ratio = good(one).unwrap_or(ratio);
            lines = one["lines"].as_str().unwrap_or(&lines).to_owned();
        }
        if !said.is_empty() {
            let screen = screen_at(mouse());
            pane.place(screen.all, screen.scale);
            pane.draw(None, |pen| guide(pen, ratio, &lines));
        }
        if work.stopped() {
            return Ok(json!(null));
        }
        let moved = pump(IDLE).iter().any(|(_, said)| *said == Said::Screens);
        said = work.told();
        if moved {
            said.push(json!(null));
        }
    }
}
fn guide(pen: &Pen, ratio: f64, lines: &str) {
    let r = framed(pen.room, ratio);
    pen.shade(pen.room, Hole::Box(r), black(0.45));
    // 白线底下垫黑边，浅色深色画面上都看得见
    let both = |draw: &dyn Fn(f64, Color)| [(3.0, black(0.4)), (1.0, white(1.0))].into_iter().for_each(|(width, color)| draw(width, color));
    both(&|width, color| pen.edge(r.inset(1.0, 1.0), 0.0, width, color));
    let cut = |part: f64| both(&|width, color| {
        let (x, y) = (r.x + r.w * part, r.y + r.h * part);
        pen.line(at(x, r.y), at(x, r.bottom()), width, color);
        pen.line(at(r.x, y), at(r.right(), y), width, color);
    });
    match lines {
        "thirds" => [1.0 / 3.0, 2.0 / 3.0].into_iter().for_each(cut),
        "center" => cut(0.5),
        "safe" => both(&|width, color| pen.edge(r.inset(r.w * 0.05, r.h * 0.05), 0.0, width, color)),
        _ => {}
    }
}
