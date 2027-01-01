use std::{cell::{Cell, RefCell}, env, process::exit, rc::Rc, sync::mpsc::{Receiver, Sender, channel}, thread, time::{Duration, Instant}};

use capture_win::{
    editor::Key,
    geo::{Point, Rect, pt, rect},
    join::{Auto, Do, End, Joiner, Match, Why, notches},
    marks::measure,
    pixels::Pixels,
    shots::Shelf,
    win::{self, Monitor, OURS, board, grab::Again, hint::quiet, mouse, paint::{ORANGE, WHITE, gray, sheet, white}, screen_of, ui::{self, Event, Look, View, Win, after, post}},
};
use serde_json::{Value, json};
use tool::{Problem, Result, give_up, say, tell};
use windows::Win32::{Foundation::{LPARAM, LRESULT, WPARAM}, UI::WindowsAndMessaging::*};

/// 接不上时说为什么，和怎么办。
fn explain(why: Why) -> String {
    match why {
        Why::Fast => say("滚动幅度过大，请往回滚动一点", "Scrolled too far. Scroll back a little"),
        Why::Blank => say("空白区域无法拼接。请往回滚动一点，再慢慢滚动。", "There was nothing to match on that blank part. Scroll back a little, then go slowly."),
        Why::Restless => say("画面一直在变化，无法拼接。请等画面静止，或往回滚动一点。", "The page keeps changing. Wait for it to settle, or scroll back a little."),
    }
}
fn ended(end: End) -> String {
    match end {
        End::Bottom => say("已到底部。请检查预览，再按“完成”。", "Reached the end. Check the preview, then press Done."),
        End::Stuck => say("此处无法自动滚动，请手动滚动，仍可拼接", "Couldn’t scroll this automatically. Scroll it yourself and it still works"),
        End::Lost(why) => explain(why),
    }
}
/// 拍和接都在后面那条线上，这是它每看一眼说的。
struct Glance {
    seen: Match,
    height: usize,
    grown: bool,
    /// 长图变长了，新的小图。
    small: Option<Pixels>,
}
const WIDE: f64 = 240.0;

pub fn main() {
    win::start();
    let options: Value = env::args().nth(1).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}));
    let f: Vec<f64> = options["frame"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
    if f.len() != 4 { give_up(&Problem("frame".into())) }
    ui::run(move || {
        let made = Session::open(rect(f[0], f[1], f[2], f[3]).round(), options);
        match made { Ok(session) => SESSION.with_borrow_mut(|s| *s = Some(session)), Err(problem) => give_up(&problem) }
    })
}
thread_local! {
    static SESSION: RefCell<Option<Rc<RefCell<Session>>>> = const { RefCell::new(None) };
    static HOOK: Cell<isize> = const { Cell::new(0) };
}
fn with(job: impl FnOnce(&mut Session) + 'static) {
    let Some(one) = SESSION.with_borrow(Clone::clone) else { return };
    if let Ok(mut one) = one.try_borrow_mut() { return job(&mut one) }
    after(20, move || with(job));
}
struct Session {
    area: Rect,
    screen: Monitor,
    options: Value,
    outline: Option<Win>,
    panel: Win,
    looks: Option<Glance>,
    small: Option<Pixels>,
    words: String,
    auto: Option<Auto>,
    /// 自动停下时说的话，自己接着滚就换掉。
    ended: Option<String>,
    /// 自动滚时鼠标该在哪，被挪开了就是用户要接手。
    parked: Point,
    moved: Option<Instant>,
    /// 滚轮一格滚多少像素：先猜，看它真的走了多少再改。
    notch: i64,
    rest: Cell<i64>,
    sent: i64,
    went: i64,
    hovered: Option<usize>,
    pressing: Option<usize>,
    /// 说一声就把接好的长图交回来。
    ask: Sender<()>,
    finishing: bool,
}
impl Session {
    fn open(area: Rect, options: Value) -> Result<Rc<RefCell<Session>>> {
        let screen = screen_of(area).ok_or_else(|| Problem::new("上次使用的屏幕未连接", "The last display isn’t connected"))?;
        let area = area.cut(screen.all);
        let (ask, asked) = channel();
        let k = screen.dpi;
        let tall = (screen.work.h / k - 40.0).min(440.0);
        let (w, h) = (WIDE * k, tall * k);
        // 放在框旁边，左右都放不下才压在框里
        let x = if area.right() + 14.0 * k + w < screen.all.right() { area.right() + 14.0 * k } else if area.x - 14.0 * k - w > screen.all.x { area.x - 14.0 * k - w } else { area.right() - w - 10.0 * k };
        let place = rect(x, area.y.min(screen.work.bottom() - h - 10.0 * k).max(screen.work.y), w, h);
        // 窗口要拿着这份状态，先占个位置再填
        let session = Rc::new(RefCell::new(Session {
            area, screen: screen.clone(), options, outline: quiet(), panel: Win(0), looks: None, small: None, words: say("慢慢向下滚动，画面会自动拼接", "Scroll down slowly and the image is joined as you go"), auto: None, ended: None, parked: Point::default(), moved: None,
            notch: (120.0 * k) as i64, rest: Cell::new(0), sent: 0, went: 0, hovered: None, pressing: None, ask, finishing: false,
        }));
        // 不抢键盘：滚轮和按键还是给下面的窗口；Esc、空格、回车临时登记
        let panel = Win::open(session.clone(), &say("滚动截图", "Scrolling capture"), place, Look { layered: true, top: true, shy: true, hidden: true, ..Look::default() }).ok_or_else(|| Problem::new("无法打开窗口", "Couldn’t open a window"))?;
        {
            let mut s = session.borrow_mut();
            s.panel = panel;
            s.outlined();
            s.draw_at(place.at());
            if let Some(outline) = s.outline { outline.show() }
        }
        panel.show();
        use windows::Win32::UI::Input::KeyboardAndMouse::{VK_ESCAPE, VK_RETURN, VK_SPACE};
        panel.hold(&[VK_ESCAPE, VK_SPACE, VK_RETURN]);
        // 自己动手滚了、点了，就不再替他滚
        // SAFETY: 钩子在这条线上跑，退出时系统会拆掉
        if let Ok(hook) = unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(touched), None, 0) } { HOOK.set(hook.0 as isize) }
        let handle = screen.handle.0 as isize;
        thread::spawn(move || watch(area, handle, asked));
        Ok(session)
    }
    /// 框外面压暗一点，框里面照常能滚。
    fn outlined(&self) {
        let Some(win) = self.outline else { return };
        let (all, k) = (self.screen.all, self.screen.dpi);
        let hole = self.area.shift(-all.x, -all.y).times(1.0 / k);
        let lost = matches!(self.looks.as_ref().map(|l| l.seen), Some(Match::Lost(_)));
        if let Ok(image) = sheet(all.w as usize, all.h as usize, k, None, |on| {
            on.shade(rect(0.0, 0.0, all.w / k, all.h / k), &[(hole, 0.0)], gray(0.0, 0.3));
            on.ring(hole.inset(-1.5, -1.5), 0.0, 2.0, if lost { ORANGE } else { WHITE });
        }) { win.layer(&image, all.at(), 1.0) }
    }
    /// 小窗多高，点。
    fn tall(&self) -> f64 {
        (self.screen.work.h / self.screen.dpi - 40.0).min(440.0)
    }
    /// 四个按钮：自动滚、取消、标注、完成。点。
    fn buttons(&self) -> [(String, Rect); 4] {
        let (h, wide) = (self.tall(), (WIDE - 24.0 - 12.0) / 3.0);
        let three = |n: f64| rect(12.0 + n * (wide + 6.0), h - 42.0, wide, 30.0);
        [(if self.auto.is_some() { say("停止", "Stop") } else { say("自动滚动", "Scroll automatically") }, rect(12.0, h - 80.0, WIDE - 24.0, 30.0)), (say("取消", "Cancel"), three(0.0)), (say("标注", "Annotate"), three(1.0)), (say("完成", "Done"), three(2.0))]
    }
    fn draw(&self) {
        self.draw_at(self.panel.frame().at());
    }
    fn draw_at(&self, at: Point) {
        let k = self.screen.dpi;
        let (h, buttons) = (self.tall(), self.buttons());
        let Ok(image) = sheet((WIDE * k) as usize, (h * k) as usize, k, None, |on| {
            win::face::glass(on, rect(0.0, 0.0, WIDE, h), 12.0);
            let lines = (measure(&self.words, 12.0, false).w * 1.1 / (WIDE - 24.0)).ceil().clamp(1.0, 4.0);
            let words = lines * 16.0;
            let room = rect(12.0, 12.0, WIDE - 24.0, h - 80.0 - words - 28.0);
            if let Some(small) = &self.small {
                // 长图往下长，看最下面那截
                let by = (room.w / small.w as f64).min(1.0);
                let tall = small.h as f64 * by;
                let to = rect(room.mid().x - small.w as f64 * by / 2.0, room.bottom() - tall, small.w as f64 * by, tall);
                on.within(room, |on| on.image(small, to, true));
            }
            on.words(&self.words, pt(12.0, h - 80.0 - words - 8.0), 12.0, false, Some(WIDE - 24.0), WHITE);
            for (n, (name, b)) in buttons.iter().enumerate() {
                let over = self.hovered == Some(n);
                let main = n == 3;
                on.round(*b, 7.0, if main { gray(if over { 0.88 } else { 1.0 }, 1.0) } else { white(if over { 0.26 } else { 0.15 }) });
                on.centered(name, *b, 13.0, main, if main { gray(0.0, 1.0) } else { WHITE });
            }
        }) else { return };
        self.panel.layer(&image, at, 1.0);
    }
    fn looked(&mut self, one: Glance) {
        let was = self.looks.as_ref().map(|l| matches!(l.seen, Match::Lost(_)));
        if let Match::Moved(by) = one.seen { self.went += by }
        if one.small.is_some() { self.small = one.small.clone(); self.ended = None }
        let (seen, height, grown) = (one.seen, one.height, one.grown);
        self.looks = Some(one);
        self.drive(seen);
        let lost = matches!(seen, Match::Lost(_));
        if was != Some(lost) { self.outlined() }
        self.words = if let Match::Lost(why) = seen { explain(why) } else if let Some(ended) = &self.ended { ended.clone() } else if grown { say(format!("当前高度 {height} 像素。滚动完成后按“完成”。"), format!("{height} px tall so far. Press Done when finished.")) } else { self.words.clone() };
        self.draw();
        // 再长很多应用都打不开了
        if height > 30000 { self.finish("c", Some(say(format!("已达到长度上限，已复制高 {height} 像素的长图"), format!("Reached the maximum length. Copied {height} px")))) }
    }

    // 自动滚

    fn toggle(&mut self) {
        if self.auto.is_some() { return self.rest(None) }
        // 滚轮发给鼠标下面的窗口，所以先把鼠标放进框里
        self.parked = self.area.mid();
        win::put_mouse(self.parked);
        (self.auto, self.ended, self.sent, self.went) = (Some(Auto::new(self.area.h as i64)), None, 0, 0);
        self.rest.set(0);
        self.draw();
    }
    fn rest(&mut self, said: Option<String>) {
        if self.auto.take().is_none() { return }
        self.ended = said;
        self.draw();
    }
    fn drive(&mut self, seen: Match) {
        let Some(auto) = &mut self.auto else { return };
        if mouse().far(self.parked) > 6.0 {
            self.moved = Some(Instant::now());
            return self.rest(Some(say("已停止。可继续手动滚动，或再按一次空格键。", "Stopped. Keep scrolling yourself, or press Space again.")));
        }
        match auto.next(seen) {
            Do::Wait => {}
            Do::Stop(end) => self.rest(Some(ended(end))),
            Do::Scroll(by) => {
                // 上次发了几格、画面走了多少，就知道一格是多少
                if self.sent != 0 && self.went != 0 && (self.went > 0) == (self.sent > 0) { self.notch = (self.went / self.sent).clamp(10, 2000) }
                // 一格就比一步还多的，也只能滚一格
                let n = match notches(by, &self.rest, self.notch) { 0 => by.signum(), n => n };
                (self.sent, self.went) = (n, 0);
                // 分几下发，像手滚的，页面跟得上
                for step in 0..n.unsigned_abs() as u32 { after(step * 12 + 1, move || with(move |s| if s.auto.is_some() { win::wheel(-n.signum()) })) }
            }
        }
    }

    // 做完

    fn cancel(&self) -> ! {
        tell(&Value::Null);
        exit(0)
    }
    /// `c` 复制，`a` 去标注，`draft` 只留小图。接在后面那条线上做完再回来。
    fn finish(&mut self, to: &'static str, said: Option<String>) {
        if std::mem::replace(&mut self.finishing, true) { return }
        self.auto = None;
        END.with_borrow_mut(|e| *e = Some((to, said)));
        if self.ask.send(()).is_err() { self.cancel() }
    }
    fn deliver(&self, image: Pixels, to: &str, said: Option<String>) -> Result<()> {
        let mut shelf = Shelf::default();
        shelf.follow(&self.options);
        shelf.app = self.options["app"].as_str().unwrap_or("").into();
        let (scale, tall) = (self.screen.dpi, image.h);
        let kept = to != "draft" && self.options["keep"].as_bool().unwrap_or(true);
        let file = if kept { shelf.keep(&image, scale, Some(&say("长截图", "Scrolling capture")))? } else { shelf.pass(&image, scale)? };
        if to == "c" { board::image(&image, scale, (!shelf.plain).then_some(&file))? }
        let said = if to == "draft" { say("长图已暂存在这里", "Your long capture is kept here") } else { said.unwrap_or_else(|| say(format!("长图已复制，高 {tall} 像素"), format!("Copied an image {tall} px tall"))) };
        tell(&json!({ "to": to, "file": file, "kept": kept, "astray": kept && shelf.astray(&file), "frame": self.area.list(), "said": said }));
        exit(0)
    }
    fn press(&mut self, n: usize) {
        match n {
            // 鼠标一动就停了，等挪到“停下”上再点，不能又开起来
            0 => if self.auto.is_some() || self.moved.is_none_or(|m| m.elapsed() > Duration::from_secs(2)) { self.toggle() },
            1 => self.cancel(),
            2 => self.finish("a", None),
            _ => self.finish("c", None),
        }
    }
}
thread_local!(static END: RefCell<Option<(&'static str, Option<String>)>> = const { RefCell::new(None) });
/// 后面那条线：每 0.12 秒拍一次、接上去；要成品时接好交出去。
fn watch(area: Rect, screen: isize, asked: Receiver<()>) {
    let Some(screen) = win::monitors().into_iter().find(|m| m.handle.0 as isize == screen) else { return post(|| give_up(&Problem::new("无法截取屏幕", "Couldn’t capture the screen"))) };
    let (mut eye, mut joiner) = (Again::new(area, screen), Joiner::default());
    loop {
        let from = Instant::now();
        if let Some(image) = eye.take() {
            let grew = joiner.add(image);
            // 小图只要最近那截，不用每次都接整张
            let small = grew.then(|| joiner.image()).flatten().map(|all| { let tail = all.crop(rect(0.0, (all.h as f64 - all.w as f64 * 2.0).max(0.0), all.w as f64, all.w as f64 * 2.0)).unwrap_or(all); tail.within(600) });
            let look = Glance { seen: joiner.seen.unwrap_or(Match::Same), height: joiner.height(), grown: joiner.grown(), small };
            post(move || with(move |s| if !s.finishing { s.looked(look) }));
        }
        let wait = Duration::from_millis(120).saturating_sub(from.elapsed()).max(Duration::from_millis(10));
        if asked.recv_timeout(wait).is_ok() {
            let made = joiner.image();
            return post(move || with(move |s| {
                let Some(image) = made else { s.cancel() };
                let (to, said) = END.with_borrow_mut(Option::take).unwrap_or(("c", None));
                if let Err(problem) = s.deliver(image, to, said) { give_up(&problem) }
            }));
        }
    }
}
extern "system" fn touched(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: 系统给的指针在这次回调里有效
    unsafe {
        let what = w.0 as u32;
        if code >= 0 && (what == WM_MOUSEWHEEL || what == WM_LBUTTONDOWN) && (*(l.0 as *const MSLLHOOKSTRUCT)).dwExtraInfo != OURS { after(1, || with(|s| if s.auto.is_some() && !s.panel.frame().has(mouse()) { s.rest(None) })) }
        CallNextHookEx(Some(HHOOK(HOOK.get() as *mut _)), code, w, l)
    }
}
impl View for Session {
    fn event(&mut self, me: Win, e: Event) {
        if me != self.panel { return }
        let on = |s: &Session, p: Point| s.buttons().iter().position(|b| b.1.has(p));
        match e {
            Event::Move(p, _) => { let over = on(self, p); if over != self.hovered { self.hovered = over; self.draw() } }
            Event::Leave => { self.hovered = None; self.draw() }
            Event::Down(p, ..) => self.pressing = on(self, p),
            Event::Up(p, _) => if let Some(n) = self.pressing.take().filter(|n| on(self, p) == Some(*n)) { self.press(n) },
            Event::Hotkey(0) | Event::Key(Key::Esc, _) => {
                // 接了几段再按 Esc 多半是手快，留一张小图，不白滚
                if self.auto.is_some() { self.rest(None) } else if self.looks.as_ref().is_some_and(|l| l.grown) { self.finish("draft", None) } else { self.cancel() }
            }
            Event::Hotkey(1) => self.toggle(),
            Event::Hotkey(2) => self.finish("c", None),
            _ => {}
        }
    }
}
