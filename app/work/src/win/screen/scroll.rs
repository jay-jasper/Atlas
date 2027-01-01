//! 滚动截图：用户框一块再往下滚，连着拍，接成一张长图。怎么接、自动滚怎么拿主意在 `tools/shared/capture_win` 的 `join.rs`。
//! 对应 `app/senses/ScreenScroll.swift`。没在真机上跑过。

use std::{
    cell::Cell,
    sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    thread,
    time::{Duration, Instant},
};

use capture_win::{
    geo::rect,
    join::{Auto, Do, End, Joiner, Match, Why, notches},
    pixels::Pixels,
    win::{Monitor, grab::Again, monitors, put_mouse, wheel},
};
use serde_json::{Value, json};
use windows::Win32::{
    Foundation::HWND,
    UI::{Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, MOD_NOREPEAT, VK_ESCAPE, VK_RETURN}, WindowsAndMessaging::IDC_CROSS},
};

use super::{aim::{Aim, hold, of}, desk::*, frozen::Cover, ink::*};
use crate::{
    Done, Trouble, Work,
    win::{line, screen_rules::{Area, At, area, at, film::shared, shot::written}},
};

// —— 框一块

/// 定住屏幕框一块；点一下是指着的那个窗口。返回整个桌面的像素。
fn pick(data: &Value, work: &Work) -> Result<Option<Area>, Trouble> {
    // 等 Atlas 的面板收干净，不然会盖在上面
    thread::sleep(Duration::from_millis(120));
    let _stage = Stage::open(data);
    let open: Vec<Area> = capture_win::win::windows().into_iter().filter(|one| !one.top).map(|one| of(one.frame)).collect();
    let mut all = Cover::all()?;
    all.iter().for_each(|one| one.pane.window.point(IDC_CROSS));
    let (mut from, mut here, mut dirty): (Option<At>, At, bool) = (None, mouse(), true);
    let mut keys: Option<Keys> = None;
    let under = |p: At| open.iter().copied().find(|one| one.contains(p));
    loop {
        if work.stopped() {
            return Ok(None);
        }
        let now = from.map(|from| Area::between(from, here)).filter(|r| r.w > 8.0 || r.h > 8.0);
        if std::mem::take(&mut dirty) {
            for one in &mut all {
                let (screen, s) = (one.screen.all, one.screen.scale);
                let hole = now.or_else(|| under(here)).and_then(|r| shared(r, screen)).map(|r| area((r.x - screen.x) / s, (r.y - screen.y) / s, r.w / s, r.h / s));
                let p = screen.contains(here).then(|| at((here.x - screen.x) / s, (here.y - screen.y) / s));
                one.draw(|pen, image| pen.picture(image, pen.room, false), |pen, _| {
                    match hole {
                        Some(r) => {
                            pen.shade(pen.room, Hole::Box(r), black(0.35));
                            pen.edge(r.inset(-0.5, -0.5), 0.0, 1.0, white(1.0));
                        }
                        None => pen.fill(pen.room, black(0.35)),
                    }
                    if let Some(p) = p {
                        let size = now.map(|r| written((r.w, r.h)));
                        pen.note(size.as_deref().unwrap_or_else(|| words("拖动以选择要滚动的区域，或点击一个窗口", "Drag over the part that scrolls, or click a window")), p, None);
                    }
                });
            }
            keys = keys.or_else(|| all.iter().find(|one| one.screen.all.contains(here)).or(all.first()).map(|one| Keys::take(one.pane.window.0)));
        }
        for (window, said) in pump(IDLE) {
            let Some(one) = all.iter().find(|one| one.pane.window.0 == window) else { continue };
            let (screen, least) = (one.screen.all, 60.0 * one.screen.scale);
            let whole = |p: At| at(screen.x + p.x, screen.y + p.y);
            dirty = true;
            match said {
                Said::Move(p) => here = whole(p),
                Said::Down { p, right: false, .. } => (from, here) = (Some(whole(p)), whole(p)),
                Said::Up { p, right: false } => {
                    here = whole(p);
                    let drawn = from.take().map(|from| Area::between(from, here)).filter(|r| r.w > 8.0 || r.h > 8.0);
                    // 手抖了一下也算点
                    let chosen = if drawn.is_some() { drawn } else { under(here) }.and_then(|r| shared(r, screen));
                    if chosen.is_some_and(|r| r.w >= least && r.h >= least) {
                        return Ok(chosen);
                    }
                }
                Said::Key { code, .. } if code == VK_ESCAPE.0 => if from.take().is_none() { return Ok(None) },
                Said::Key { code, .. } if code == VK_RETURN.0 => if let Some(r) = under(here).and_then(|r| shared(r, screen)) { return Ok(Some(r)) },
                Said::Close => return Ok(None),
                _ => dirty = false,
            }
        }
    }
}

// —— 连着拍

/// 后面那条线每看一眼说的。
struct Glance {
    seen: Match,
    height: usize,
    grown: bool,
    /// 长图变长了，新的小图。
    small: Option<Pixels>,
}
enum Word {
    Look(Glance),
    Made(Option<Pixels>),
}
/// 每 0.12 秒拍一次、接上去；说一声就把接好的交出来。
fn watch(place: Area, screen: isize, tell: &Sender<Word>, asked: &Receiver<()>) {
    line::aware();
    line::com();
    let Some(screen) = monitors().into_iter().find(|one| one.handle.0 as isize == screen) else { return };
    let (mut eye, mut joiner) = (Again::new(rect(place.x, place.y, place.w, place.h), screen), Joiner::default());
    loop {
        let from = Instant::now();
        if let Some(image) = eye.take() {
            let grew = joiner.add(image);
            // 小图只要最近那截
            let tail = |all: Pixels| {
                let (w, h) = (all.w as f64, all.h as f64);
                all.crop(rect(0.0, (h - w * 2.0).max(0.0), w, w * 2.0)).unwrap_or(all).within(600)
            };
            let small = grew.then(|| joiner.image()).flatten().map(tail);
            if tell.send(Word::Look(Glance { seen: joiner.seen.unwrap_or(Match::Same), height: joiner.height(), grown: joiner.grown(), small })).is_err() {
                return;
            }
        }
        let wait = Duration::from_millis(120).saturating_sub(from.elapsed()).max(Duration::from_millis(10));
        match asked.recv_timeout(wait) {
            Ok(()) => {
                _ = tell.send(Word::Made(joiner.image()));
                return;
            }
            Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}
fn explain(why: Why) -> &'static str {
    match why {
        Why::Fast => words("滚动幅度过大，请往回滚动一点", "Scrolled too far. Scroll back a little"),
        Why::Blank => words("空白区域无法拼接。请往回滚动一点，再慢慢滚动。", "There was nothing to match on that blank part. Scroll back a little, then go slowly."),
        Why::Restless => words("画面一直在变化，无法拼接。请等画面静止，或往回滚动一点。", "The page keeps changing. Wait for it to settle, or scroll back a little."),
    }
}

const WIDE: f64 = 240.0;
struct Panel {
    pane: Pane,
    outline: Pane,
    hole: Area,
    tall: f64,
    middle: At,
    lost: bool,
    small: Option<Pixels>,
    said: String,
    hot: Option<usize>,
    auto: Option<Auto>,
    /// 自动停下时说的话，自己接着滚就换掉。
    ended: Option<&'static str>,
    moved: Option<Instant>,
    /// 滚轮一格滚多少像素：先猜，看它真的走了多少再改。
    notch: i64,
    rest: Cell<i64>,
    sent: i64,
    went: i64,
}
impl Panel {
    fn open(place: Area, screen: &Monitor) -> Result<Panel, Trouble> {
        let ink = Ink::new()?;
        let (all, room, s) = (of(screen.all), of(screen.work), screen.dpi);
        // 两个都不拍进去，不然会接进长图里
        let mut outline = Pane::new(Window::open(How { through: true, hidden: Hidden::Gone, ..How::default() }, "")?, &ink, false);
        outline.place(all, s);
        let mut pane = Pane::new(Window::open(How { hidden: Hidden::Gone, ..How::default() }, "")?, &ink, false);
        let tall = (room.h / s - 40.0).min(440.0);
        let (w, h) = ((WIDE * s).round(), (tall * s).round());
        // 放在框旁边，左右都放不下才压在框里
        let (right, left) = (place.right() + 14.0 * s, place.x - 14.0 * s - w);
        let x = if right + w < all.right() { right } else if left > all.x { left } else { place.right() - w - 10.0 * s };
        pane.place(area(x.round(), place.y.min(room.bottom() - h - 10.0 * s).max(room.y).round(), w, h), s);
        let said = words("慢慢向下滚动，画面会自动拼接", "Scroll down slowly and the image is joined as you go").to_owned();
        let hole = area((place.x - all.x) / s, (place.y - all.y) / s, place.w / s, place.h / s);
        let mut made = Panel { pane, outline, hole, tall, middle: place.middle(), lost: false, small: None, said, hot: None, auto: None, ended: None, moved: None, notch: (120.0 * s) as i64, rest: Cell::new(0), sent: 0, went: 0 };
        made.frame();
        made.draw();
        Ok(made)
    }
    /// 框外面压暗一点，框里面照常能滚。
    fn frame(&mut self) {
        let (hole, color) = (self.hole, if self.lost { rgb(0xFF9F0A, 1.0) } else { white(1.0) });
        self.outline.draw(None, |pen| {
            pen.shade(pen.room, Hole::Box(hole), black(0.3));
            pen.edge(hole.inset(-1.5, -1.5), 0.0, 2.0, color);
        });
    }
    /// 自动滚、取消、完成。
    fn keys(&self) -> [Area; 3] {
        let half = (WIDE - 24.0 - 6.0) / 2.0;
        [area(12.0, self.tall - 80.0, WIDE - 24.0, 30.0), area(12.0, self.tall - 42.0, half, 30.0), area(18.0 + half, self.tall - 42.0, half, 30.0)]
    }
    fn draw(&mut self) {
        let (keys, hot, tall, said) = (self.keys(), self.hot, self.tall, self.said.clone());
        let names = [if self.auto.is_some() { words("停止", "Stop") } else { words("自动滚动", "Scroll automatically") }, words("取消", "Cancel"), words("完成", "Done")];
        let small = self.small.as_ref().map(|one| (one.w, one.h, one.data.chunks_exact(4).map(|dot| u32::from_le_bytes([dot[0], dot[1], dot[2], 255])).collect::<Vec<u32>>()));
        self.pane.draw(None, |pen| {
            pen.round(pen.room, 12.0, plate());
            let text = pen.ink.lay(&said, 12.0, 400, WIDE - 24.0);
            let high = text.as_ref().map_or(16.0, |text| extent(text).1);
            let room = area(12.0, 12.0, WIDE - 24.0, tall - 80.0 - high - 28.0);
            if let Some((w, h, image)) = small.as_ref().and_then(|(w, h, dots)| Some((*w as f64, *h as f64, pen.load(dots, *w, *h)?))) {
                // 长图往下长，看最下面那截
                let by = (room.w / w).min(1.0);
                pen.clip(room, || pen.picture(&image, area(room.middle().x - w * by / 2.0, room.bottom() - h * by, w * by, h * by), true));
            }
            if let Some(text) = text {
                pen.put(&text, at(12.0, tall - 88.0 - high), white(1.0));
            }
            for (n, (r, name)) in keys.iter().zip(names).enumerate() {
                let over = hot == Some(n);
                let main = n == 2;
                pen.round(*r, 7.0, if main { white(if over { 0.88 } else { 1.0 }) } else { white(if over { 0.26 } else { 0.15 }) });
                pen.text(name, 13.0, if main { 600 } else { 400 }, if main { black(1.0) } else { white(1.0) }, *r, Side::Center);
            }
        });
    }
    fn looked(&mut self, one: Glance) {
        if let Match::Moved(by) = one.seen {
            self.went += by;
        }
        if one.small.is_some() {
            (self.small, self.ended) = (one.small, None);
        }
        self.drive(one.seen);
        let why = if let Match::Lost(why) = one.seen { Some(why) } else { None };
        if std::mem::replace(&mut self.lost, why.is_some()) != why.is_some() {
            self.frame();
        }
        let far = || if chinese() { format!("当前高度 {} 像素。滚动完成后按“完成”。", one.height) } else { format!("{} px tall so far. Press Done when finished.", one.height) };
        if let Some(said) = why.map(explain).or(self.ended) { self.said = said.into() } else if one.grown { self.said = far() }
        self.draw();
    }

    // —— 自动滚

    fn toggle(&mut self) {
        if self.auto.is_some() {
            return self.quiet(None);
        }
        // 鼠标一动就停了，等挪到“停止”上再点，不能又开起来
        if self.moved.is_some_and(|at| at.elapsed() < Duration::from_secs(2)) {
            return;
        }
        // 滚轮发给鼠标下面的窗口，所以先把鼠标放进框里
        put_mouse(capture_win::geo::pt(self.middle.x, self.middle.y));
        (self.auto, self.ended, self.sent, self.went) = (Some(Auto::new((self.hole.h * self.pane.scale) as i64)), None, 0, 0);
        self.rest.set(0);
        self.draw();
    }
    fn quiet(&mut self, said: Option<&'static str>) {
        if self.auto.take().is_some() {
            self.ended = said;
            self.draw();
        }
    }
    fn drive(&mut self, seen: Match) {
        let Some(auto) = &mut self.auto else { return };
        if mouse().far(self.middle) > 6.0 {
            self.moved = Some(Instant::now());
            return self.quiet(Some(words("已停止。可继续手动滚动，或再按一次“自动滚动”。", "Stopped. Keep scrolling yourself, or press Scroll automatically again.")));
        }
        match auto.next(seen) {
            Do::Wait => {}
            Do::Stop(End::Bottom) => self.quiet(Some(words("已到底部。请检查预览，再按“完成”。", "Reached the end. Check the preview, then press Done."))),
            Do::Stop(End::Stuck) => self.quiet(Some(words("此处无法自动滚动，请手动滚动，仍可拼接", "Couldn’t scroll this automatically. Scroll it yourself and it still works"))),
            Do::Stop(End::Lost(why)) => self.quiet(Some(explain(why))),
            Do::Scroll(by) => {
                // 上次发了几格、画面走了多少，就知道一格是多少
                if self.sent != 0 && self.went != 0 && (self.went > 0) == (self.sent > 0) {
                    self.notch = (self.went / self.sent).clamp(10, 2000);
                }
                // 一格就比一步还多的，也只能滚一格
                let n = match notches(by, &self.rest, self.notch) { 0 => by.signum(), n => n };
                (self.sent, self.went) = (n, 0);
                // 分几下发，像手滚的，页面跟得上
                for _ in 0..n.unsigned_abs() {
                    wheel(-n.signum());
                    thread::sleep(Duration::from_millis(12));
                }
            }
        }
    }
}
/// 键盘还是给下面的窗口，只临时登记 Esc。
struct Escape(HWND);
impl Escape {
    fn hold(window: HWND) -> Escape {
        // SAFETY: 窗口是自己的；登记不上就用按钮
        _ = unsafe { RegisterHotKey(Some(window), 1, MOD_NOREPEAT, VK_ESCAPE.0.into()) };
        Escape(window)
    }
}
impl Drop for Escape {
    fn drop(&mut self) {
        // SAFETY: 没登记上的，还也不要紧
        _ = unsafe { UnregisterHotKey(Some(self.0), 1) };
    }
}

/// 框一块，滚着接成一张。写了 `area` 就不用再框。不要了是空的。
pub fn scroll(data: &Value, work: &Work) -> Done {
    let place = if data["area"].is_object() { data["area"].clone() } else {
        let Some(r) = pick(data, work)? else { return Ok(json!(null)) };
        json!({ "x": r.x, "y": r.y, "width": r.w, "height": r.h })
    };
    let aim = Aim::find(&json!({ "what": { "area": place } }))?;
    let place = of(aim.area);
    if place.w < 60.0 || place.h < 60.0 {
        return Err(Trouble("failed:area".into()));
    }
    let _stage = Stage::open(data);
    let mut panel = Panel::open(place, &aim.screen)?;
    let _escape = Escape::hold(panel.pane.window.0);
    let ((tell, heard), (ask, asked)) = (channel(), channel());
    let handle = aim.screen.handle.0 as isize;
    thread::spawn(move || watch(place, handle, &tell, &asked));
    let mut finishing = false;
    let mut press = None;
    loop {
        if work.stopped() {
            return Ok(json!(null));
        }
        let mut done = false;
        for (window, said) in pump(Duration::from_millis(20)) {
            if window != panel.pane.window.0 || finishing {
                continue;
            }
            let on = |p: At| panel.keys().iter().position(|key| key.contains(panel.pane.inside(p)));
            match said {
                Said::Move(p) => {
                    let hot = on(p);
                    if std::mem::replace(&mut panel.hot, hot) != hot {
                        panel.draw();
                    }
                }
                Said::Leave => if panel.hot.take().is_some() { panel.draw() },
                Said::Down { p, right: false, .. } => press = on(p),
                Said::Up { p, right: false } => match press.take().filter(|n| on(p) == Some(*n)) {
                    Some(0) => panel.toggle(),
                    Some(1) => return Ok(json!(null)),
                    Some(_) => done = true,
                    None => {}
                },
                Said::Key { code, .. } if code == VK_ESCAPE.0 => if panel.auto.is_some() { panel.quiet(None) } else { return Ok(json!(null)) },
                Said::Close => return Ok(json!(null)),
                _ => {}
            }
        }
        loop {
            match heard.try_recv() {
                Ok(Word::Look(_)) if finishing => {}
                Ok(Word::Look(one)) => {
                    // 再长很多应用都打不开了
                    done |= one.height > 30_000;
                    panel.looked(one);
                }
                Ok(Word::Made(Some(image))) => {
                    drop(panel);
                    return hold(&image, aim.screen.dpi, data);
                }
                Ok(Word::Made(None)) => return Ok(json!(null)),
                Err(std::sync::mpsc::TryRecvError::Disconnected) => return Err(Trouble("failed:capture".into())),
                Err(std::sync::mpsc::TryRecvError::Empty) => break,
            }
        }
        if done && !std::mem::replace(&mut finishing, true) {
            panel.auto = None;
            _ = ask.send(());
        }
    }
}
