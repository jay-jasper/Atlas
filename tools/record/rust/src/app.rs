use std::{cell::{Cell, RefCell}, env, fs, path::{Path, PathBuf}, process::exit, rc::Rc, sync::{Arc, Mutex}};

use capture_win::{
    editor::{Key, Mods},
    film::{beside::{partners, rename}, mp4},
    geo::{Grip, Open, Point, Rect, dragged, grip, pt, rect, size, sized},
    marks::measure,
    pixels::Pixels,
    shots::Shelf,
    win::{self, Monitor, audio::{self, Ear, Source, loud, microphones}, cards::{Cards, Shot}, face::glass, film::{Eyes, mend}, grab, monitors, mouse, paint::{ORANGE, WHITE, gray, sheet, white}, screen_of, show_files, thumb, ui::{self, Event, Look, View, Win, after, post}},
};
use serde_json::{Value, json};
use tool::{Problem, Result, base64, give_up, open_file, say, tell};
use windows::{Win32::{Foundation::{HWND, LPARAM, LRESULT, WPARAM}, UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*}}, core::PCWSTR};

use crate::{take::{Kind, Plan, Said, State, Take}, tray::{Piece, RED, Tray, What}};

const SMALLEST: f64 = 60.0;

pub fn main() {
    win::start();
    match env::args().nth(1).as_deref() {
        Some("record") => ui::run(|| {
            let app = Rc::new(RefCell::new(App::default()));
            APP.with_borrow_mut(|a| *a = Some(app));
            // Atlas 退出了也把录像收好
            ui::listen(|m| with(move |app| app.told(&m)), || with(|app| if let Some(take) = &app.take { app.leaving = true; take.stop(true); after(2800, || exit(0)) } else { exit(0) }));
        }),
        _ => tool::once(&[
            ("devices", |_| Ok(json!({ "cameras": [], "mics": microphones().into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect::<Vec<_>>() }))),
            ("list", |_| Ok(json!(Shelf::default().library(&["mp4", "mov", "m4v"])?.iter().map(|f| clip(f)).collect::<Vec<_>>()))),
            ("covers", |args| Ok(json!(args.iter().map(|f| json!({ "path": f, "image": cover(Path::new(f)).and_then(|c| c.shown().ok()).unwrap_or_default() })).collect::<Vec<_>>()))),
            ("play", |args| { let file = first(args)?; whole(file); Ok(json!(open_file(file)?)) }),
            ("rename", |args| Ok(json!(rename(first(args)?, args.get(1).map_or("", String::as_str))?))),
            // 说出放到了哪，撤销时放回来
            ("trash", |args| {
                let file = first(args)?;
                let mut moved = vec![json!([file, win::bin::trash(file)?])];
                // 录像先走；旁边的没走成也要说出录像在哪，不然放不回来
                moved.extend(partners(file).into_iter().filter(|p| p.exists()).filter_map(|p| Some(json!([p, win::bin::trash(&p).ok()?]))));
                Ok(json!(moved))
            }),
            ("back", |args| { for two in args.chunks_exact(2) { win::bin::back(Path::new(&two[1]), Path::new(&two[0]))? } Ok(json!(true)) }),
            ("reveal", |args| { show_files(&args.iter().map(PathBuf::from).collect::<Vec<_>>()); Ok(json!(true)) }),
        ]),
    }
}
fn first(args: &[String]) -> Result<&Path> {
    args.first().map(Path::new).ok_or_else(|| Problem("file".into()))
}
/// 上次录到一半断了的，换成普通的 mp4，别的应用跳着看才顺。做不成也不要紧，照样能放。
fn whole(file: &Path) {
    if mp4::read(file).is_some_and(|m| m.pieces) { let _ = mend(file, &[]); }
}
/// 录像库里的一段。只读文件头，不解开画面。
fn clip(file: &Path) -> Value {
    let (movie, about) = (mp4::read(file).unwrap_or_default(), fs::metadata(file).ok());
    let at = about.as_ref().and_then(|a| a.created().or(a.modified()).ok()?.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |t| t.as_millis() as i64);
    let size: u64 = partners(file).iter().filter_map(|p| Some(fs::metadata(p).ok()?.len())).sum::<u64>() + about.map_or(0, |a| a.len());
    json!({ "path": file, "at": at, "size": size, "bare": false, "seconds": movie.seconds, "width": movie.width, "height": movie.height })
}
/// 开头常常是空桌面，取一秒处的；不到两秒的取中间。解不开的用系统给的小图。
fn cover(file: &Path) -> Option<Pixels> {
    let look = || -> Result<Pixels> { let mut eyes = Eyes::open(file)?; let t = (eyes.seconds / 2.0).min(1.0); Ok(eyes.at(t)?.within(640)) };
    look().ok().or_else(|| thumb(file, 640))
}

thread_local! {
    static APP: RefCell<Option<Rc<RefCell<App>>>> = const { RefCell::new(None) };
    /// 听鼠标键盘的钩子，和它们往哪记。
    static HOOKS: RefCell<Vec<isize>> = const { RefCell::new(vec![]) };
    static NOTES: RefCell<Option<Arc<Mutex<State>>>> = const { RefCell::new(None) };
    static SHAPE: Cell<isize> = const { Cell::new(0) };
}
fn with(job: impl FnOnce(&mut App) + 'static) {
    let Some(app) = APP.with_borrow(Clone::clone) else { return };
    if let Ok(mut app) = app.try_borrow_mut() { return job(&mut app) }
    after(30, move || with(job));
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Scope { #[default] Area, Window, Screen }
const SCOPES: [Scope; 3] = [Scope::Area, Scope::Window, Scope::Screen];
impl Scope {
    fn id(self) -> &'static str {
        ["area", "window", "screen"][self as usize]
    }
    fn name(self) -> String {
        [say("区域", "Area"), say("窗口", "Window"), say("屏幕", "Screen")][self as usize].clone()
    }
}
#[derive(Default)]
struct App {
    options: Value,
    kind: Scope,
    /// 要录的一块。记着上次的，下次原样摆出来。整个桌面的像素。
    area: Option<Rect>,
    windows: Vec<Open>,
    /// 点过的窗口，和鼠标正指着的。
    picked: Option<Open>,
    pointed: Option<Open>,
    chosen: usize,
    home: usize,
    screens: Vec<Monitor>,
    covers: Vec<Win>,
    drag: Option<(Option<Grip>, Point, Option<Rect>, bool)>,
    tray: Option<Tray>,
    ear: Option<Ear>,
    /// 接着的麦克风。开着那条时要一直重画，不能每次都去问。
    mics: Vec<(String, String)>,
    began: bool,
    /// 倒计时的窗口，还剩几秒。
    count: Option<(Win, u32, Plan2)>,
    take: Option<Take>,
    plan: Option<Plan2>,
    ending: bool,
    leaving: bool,
    /// 收好以后要做的：重来，或者不要了。
    after: Option<After>,
    parts: Vec<PathBuf>,
    warned: Option<(String, std::time::Instant)>,
    cards: Option<Rc<RefCell<Cards>>>,
}
#[derive(Clone, Copy, PartialEq)]
enum After { Again, Discard }
/// 重来时照样用的。
#[derive(Clone)]
struct Plan2 {
    what: Kind,
    area: Rect,
}
const TICK: usize = 1;
const COUNT: usize = 2;
const TRACE: usize = 3;

impl App {
    fn told(&mut self, m: &Value) {
        match m["do"].as_str().unwrap_or("") {
            "start" => {
                if let Err(problem) = grab::can_record() { give_up(&problem) }
                self.options = m.clone();
                self.kind = SCOPES.into_iter().find(|s| m["what"] == s.id()).unwrap_or_default();
                if let Err(problem) = self.open() { give_up(&problem) }
            }
            "stop" => if self.count.is_some() { self.cancel() } else if self.take.is_some() { self.stop() } else { self.cancel() },
            "again" => self.shelve(After::Again),
            "discard" => self.shelve(After::Discard),
            "pause" => self.pause(),
            "mark" => self.mark(),
            _ => {}
        }
    }
    fn me() -> Rc<RefCell<App>> {
        APP.with_borrow(Clone::clone).expect("一开始就放好了")
    }

    // 开录前

    fn open(&mut self) -> Result<()> {
        self.screens = monitors();
        self.home = self.screens.iter().position(|m| m.all.has(mouse())).unwrap_or(0);
        self.chosen = self.home;
        self.windows = win::windows().into_iter().filter(|w| !w.top && w.frame.w > 60.0 && w.frame.h > 60.0).collect();
        let last: Vec<f64> = self.options["area"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
        // 那块屏幕拔掉了，或者变小了，就不用旧的
        self.area = (last.len() == 4).then(|| rect(last[0], last[1], last[2], last[3])).filter(|a| a.w >= SMALLEST && a.h >= SMALLEST && self.screens.iter().any(|m| m.all.inset(-1.0, -1.0).holds(*a)));
        // 再录上次的，不用再问
        if self.options["quick"] == true && self.kind != Scope::Window && self.shown().is_some() { return self.go() }
        for screen in &self.screens {
            let cover = Win::open(App::me(), "Atlas", screen.all, Look { layered: true, top: true, hidden: true, ..Look::default() }).ok_or_else(|| Problem::new("无法打开窗口", "Couldn’t open a window"))?;
            self.covers.push(cover);
        }
        for n in 0..self.covers.len() { self.draw(n); self.covers[n].show() }
        let home = &self.screens[self.home];
        self.tray = Tray::open(App::me(), pt(home.work.mid().x, home.work.bottom() - 28.0 * home.dpi));
        self.mics = microphones();
        self.listen_in();
        self.bar();
        if let Some(tray) = &self.tray { tray.win.show() }
        self.covers[self.home].focus();
        self.covers[self.home].timer(TICK, 80);
        Ok(())
    }
    /// 现在亮着哪。
    fn shown(&self) -> Option<Rect> {
        match self.kind { Scope::Area => self.area, Scope::Window => self.picked.as_ref().or(self.pointed.as_ref()).map(|w| w.frame), Scope::Screen => self.screens.get(self.chosen).map(|s| s.all) }
    }
    fn refresh(&mut self) {
        for n in 0..self.covers.len() { self.draw(n) }
        self.bar();
    }
    /// 大小写在框的左上角外面，点它能换。这块屏幕里的点。
    fn tag(&self, n: usize) -> Option<(Rect, String)> {
        let (area, screen) = (self.area.filter(|_| self.kind == Scope::Area)?, &self.screens[n]);
        let light = area.cut(screen.all);
        if light.empty() { return None }
        let light = light.shift(-screen.all.x, -screen.all.y).times(1.0 / screen.dpi);
        let text = format!("{} × {}", area.w.round(), area.h.round());
        let wide = measure(&text, 13.0, false).w + 38.0;
        let y = if light.y > 40.0 { light.y - 38.0 } else { light.y + 6.0 };
        Some((rect(light.x.min(screen.all.w / screen.dpi - wide - 6.0).max(6.0), y, wide, 32.0), text))
    }
    /// 盖在一块屏幕上：要录的亮着，别的暗下去。
    fn draw(&self, n: usize) {
        let (screen, kind) = (&self.screens[n], self.kind);
        let k = screen.dpi;
        let all = rect(0.0, 0.0, screen.all.w / k, screen.all.h / k);
        let light = self.shown().map(|s| s.cut(screen.all)).filter(|s| !s.empty()).map(|s| s.shift(-screen.all.x, -screen.all.y).times(1.0 / k));
        let round = if kind == Scope::Window { 8.0 } else { 0.0 };
        let Ok(image) = sheet(screen.all.w as usize, screen.all.h as usize, k, None, |on| {
            on.shade(all, &light.map(|l| (l, round)).into_iter().collect::<Vec<_>>(), gray(0.0, 0.42));
            let Some(light) = light else {
                // 还没挑好时写一句该怎么做
                if self.shown().is_none() && n == self.home { on.centered(&if kind == Scope::Window { say("点击要录制的窗口", "Click the window to record") } else { say("拖动以选择录制区域", "Drag to select the area to record") }, all, 22.0, true, WHITE) }
                return;
            };
            // 亮着的地方也要接得到鼠标：全透明的会漏过去
            on.fill(light, gray(0.0, 0.01));
            on.ring(if kind == Scope::Screen { light.inset(1.5, 1.5) } else { light.inset(-0.75, -0.75) }, round, if kind == Scope::Screen { 3.0 } else { 1.5 }, WHITE);
            if kind != Scope::Area { return }
            for x in [light.x, light.mid().x, light.right()] { for y in [light.y, light.mid().y, light.bottom()] {
                if (x, y) == (light.mid().x, light.mid().y) { continue }
                on.disc(rect(x - 5.0, y - 5.0, 10.0, 10.0), WHITE);
                on.circle(rect(x - 5.0, y - 5.0, 10.0, 10.0), 0.5, gray(0.0, 0.35));
            } }
            if let Some((b, text)) = self.tag(n) {
                on.round(b, 8.0, gray(0.1, 0.85));
                let one = measure(&text, 13.0, false);
                on.text(&text, pt(b.x + 10.0, b.mid().y - one.h / 2.0), 13.0, false, WHITE);
                on.icon("down", pt(b.right() - 14.0, b.mid().y), 10.0, WHITE);
            }
        }) else { return };
        self.covers[n].layer(&image, screen.all.at(), 1.0);
    }
    fn mic(&self) -> String {
        self.options["mic"].as_str().unwrap_or("").into()
    }
    /// 下面那条。
    fn bar(&mut self) {
        let button = |id, name: String, icon, text: String, color, strong| Piece(id, name, What::Button(icon, text, color, strong));
        let mut all: Vec<Piece> = SCOPES.into_iter().enumerate().map(|(n, s)| button(s.id(), format!("{}  {}", s.name(), n + 1), [ "area", "window", "screen"][n], s.name(), white(if s == self.kind { 1.0 } else { 0.7 }), s == self.kind)).collect();
        let (mic, sound) = (self.mic(), self.options["sound"].as_bool().unwrap_or(true));
        let name = if mic.is_empty() { say("不录麦克风", "No microphone") } else { self.mics.iter().find(|m| m.0 == mic).map_or_else(|| say("所选设备未连接", "Not connected"), |m| m.1.clone()) };
        let short: String = if name.chars().count() > 14 { name.chars().take(13).chain(['…']).collect() } else { name };
        all.push(Piece("", String::new(), What::Hair));
        all.push(button("mic", say("麦克风", "Microphone"), if mic.is_empty() { "mic-off" } else { "mic" }, short, white(if mic.is_empty() { 0.6 } else { 1.0 }), false));
        if self.ear.is_some() { all.push(Piece("", String::new(), What::Meter((loud(self.ear.as_ref().map_or(0.0, Ear::level)) * 6.0).round() / 6.0))) }
        all.push(button("sound", if sound { say("正在录制电脑的声音，点击以关闭", "Recording computer audio. Click to turn off.") } else { say("未录制电脑的声音，点击以打开", "Computer audio is off. Click to turn on.") }, if sound { "sound" } else { "sound-off" }, String::new(), white(if sound { 1.0 } else { 0.6 }), false));
        all.push(Piece("", String::new(), What::Hair));
        let ready = self.shown().is_some() && (self.kind != Scope::Window || self.picked.is_some());
        all.push(button("go", say("开始录制  Enter", "Record  Enter"), "record", say("开始", "Record"), if ready { RED } else { white(0.5) }, true));
        all.push(button("leave", say("取消  Esc", "Cancel  Esc"), "close", String::new(), WHITE, false));
        if let Some(tray) = &mut self.tray { tray.set(all) }
    }
    /// 选了麦克风就开着听，看得到有没有声音。打不开就说一声，换回不录。
    fn listen_in(&mut self) {
        self.ear = None;
        let mic = self.mic();
        if mic.is_empty() { return }
        match Ear::open(Source::Microphone(mic), |_, _| {}) {
            Ok(ear) => self.ear = Some(ear),
            Err(problem) => { self.options["mic"] = json!(""); tell(&json!({ "problem": format!("{}{}", say("无法打开麦克风。请在“设置 › 隐私和安全性 › 麦克风”里确认已允许桌面应用使用：", "Couldn’t open the microphone. Check that desktop apps are allowed in Settings › Privacy & security › Microphone: "), problem.0) })) }
        }
    }
    fn set_kind(&mut self, kind: Scope) {
        self.kind = kind;
        self.refresh();
    }
    fn pressed(&mut self, id: &str) {
        match id {
            "area" => self.set_kind(Scope::Area),
            "window" => self.set_kind(Scope::Window),
            "screen" => self.set_kind(Scope::Screen),
            "sound" => { self.options["sound"] = json!(!self.options["sound"].as_bool().unwrap_or(true)); self.bar() }
            "mic" => {
                self.mics = microphones();
                let (Some(tray), all, now) = (&self.tray, self.mics.clone(), self.mic()) else { return };
                let mut rows = vec![(say("不录麦克风", "No microphone"), now.is_empty(), true), (String::new(), false, true)];
                rows.extend(all.iter().map(|m| (m.1.clone(), m.0 == now, true)));
                if let Some(n) = tray.win.menu(&rows, tray.above("mic")) {
                    self.options["mic"] = json!(if n < 2 { "" } else { all[n - 2].0.as_str() });
                    self.listen_in();
                    self.bar();
                }
            }
            "go" => { if let Err(problem) = self.go() { give_up(&problem) } }
            "leave" => self.cancel(),
            "pause" => self.pause(),
            "mark" => self.mark(),
            "stop" => self.stop(),
            "more" => {
                let Some(tray) = &self.tray else { return };
                let rows = [(say("重新录制（这一段移到回收站）", "Start over (moves this one to the Recycle Bin)"), false, true), (say("放弃这一段（移到回收站）", "Discard (moves it to the Recycle Bin)"), false, true)];
                match tray.win.menu(&rows, tray.above("more")) { Some(0) => self.shelve(After::Again), Some(_) => self.shelve(After::Discard), None => {} }
            }
            _ => {}
        }
    }
    /// 常用的大小，按录出来的像素写。
    fn sizes(&mut self, n: usize, at: Rect) {
        let Some(area) = self.area else { return };
        let room = screen_of(area).map_or(self.screens[n].all, |s| s.all);
        let all = [("16:9", 1920.0, 1080.0), ("16:9", 1280.0, 720.0), ("4:3", 1440.0, 1080.0), ("1:1", 1080.0, 1080.0), ("9:16", 1080.0, 1920.0)];
        let rows: Vec<_> = all.iter().map(|(ratio, w, h)| (format!("{w} × {h}   {ratio}"), (area.w, area.h) == (*w, *h), *w <= room.w && *h <= room.h)).collect();
        let k = self.screens[n].dpi;
        if let Some(n) = self.covers[n].menu(&rows, self.screens[n].all.at().shift(at.x * k, (at.bottom() + 4.0) * k)) { self.area = Some(sized(area, size(all[n].1, all[n].2), room)) }
        self.refresh();
    }
    fn close(&mut self) {
        self.ear = None;
        if let Some(cover) = self.covers.get(self.home) { cover.no_timer(TICK) }
        for cover in self.covers.drain(..) { cover.close() }
        if let Some(tray) = self.tray.take() { tray.win.close() }
    }
    fn cancel(&mut self) {
        self.close();
        tell(&Value::Null);
        exit(0)
    }
    fn go(&mut self) -> Result<()> {
        let what = match (self.kind, &self.picked) { (Scope::Window, Some(w)) => Kind::Window(w.id), (Scope::Window, None) => return Ok(()), _ => Kind::Screen };
        let Some(area) = self.shown() else { return Ok(()) };
        self.close();
        // 下次照这次的摆
        let mut chosen = json!({ "what": self.kind.id(), "mic": self.mic(), "camera": self.options["camera"].as_str().unwrap_or(""), "sound": self.options["sound"].as_bool().unwrap_or(true) });
        if let Some(area) = self.area { chosen["area"] = json!(area.list()) }
        tell(&json!({ "chose": chosen }));
        self.begin(Plan2 { what, area });
        Ok(())
    }

    // 倒计时。这几秒按 Esc、点数字、再按一次录屏的键，都能不录

    fn begin(&mut self, plan: Plan2) {
        let wait = self.options["wait"].as_u64().unwrap_or(3) as u32;
        if wait == 0 { return self.record(plan) }
        let Some(win) = Win::open(App::me(), "Atlas", rect(0.0, 0.0, 1.0, 1.0), Look { layered: true, top: true, shy: true, hidden: true, ..Look::default() }) else { return self.record(plan) };
        win.hold(&[VK_ESCAPE]);
        self.count = Some((win, wait, plan));
        self.number();
        win.show();
        win.timer(COUNT, 1000);
    }
    fn number(&self) {
        let Some((win, left, plan)) = &self.count else { return };
        let k = screen_of(plan.area).map_or(1.0, |s| s.dpi);
        if let Ok(image) = sheet((180.0 * k) as usize, (142.0 * k) as usize, k, None, |on| {
            glass(on, rect(0.0, 0.0, 180.0, 142.0), 14.0);
            on.centered(&left.to_string(), rect(0.0, 6.0, 180.0, 96.0), 72.0, true, WHITE);
            on.centered(&say("按 Esc 取消", "Press Esc to cancel"), rect(0.0, 102.0, 180.0, 24.0), 13.0, false, white(0.8));
        }) { win.layer(&image, plan.area.mid().shift(-90.0 * k, -71.0 * k), 1.0) }
    }
    fn counted(&mut self) {
        let Some((win, left, plan)) = self.count.take() else { return };
        if left > 1 { self.count = Some((win, left - 1, plan)); return self.number() }
        win.release(1);
        win.close();
        // 等数字真的从屏幕上走了再开始
        after(100, move || with(move |app| app.record(plan)));
    }

    // 录

    fn record(&mut self, plan: Plan2) {
        let Some(screen) = screen_of(plan.area) else { give_up(&Problem::new("无法录制这个屏幕", "This display can’t be recorded")) };
        let o = &self.options;
        let made = Plan { what: plan.what, area: if plan.what == Kind::Screen { plan.area.cut(screen.all) } else { plan.area }, screen: screen.clone(), fps: o["fps"].as_u64().unwrap_or(60).clamp(10, 60) as u32, drawn: o["drawn"].as_bool().unwrap_or(true), sound: o["sound"].as_bool().unwrap_or(true), mic: self.mic() };
        (self.ending, self.after, self.began) = (false, None, false);
        self.parts.clear();
        self.plan = Some(plan);
        let take = Take::start(made, |said| post(move || with(move |app| app.said(said))));
        NOTES.with_borrow_mut(|n| *n = Some(take.state.clone()));
        SHAPE.set(0);
        self.take = Some(take);
        if self.tray.is_none() {
            self.tray = Tray::open(App::me(), pt(screen.work.mid().x, screen.work.bottom() - 28.0 * screen.dpi));
        }
    }
    fn said(&mut self, said: Said) {
        match said {
            Said::Note(text) => tell(&json!({ "problem": text })),
            Said::Began(file) => {
                self.began = true;
                tell(&json!({ "began": true, "path": file }));
                hook();
                self.controls();
                if let Some(tray) = &self.tray { tray.win.show(); tray.win.timer(TICK, 100); tray.win.timer(TRACE, 16) }
            }
            Said::Part(old, new) => {
                self.warned = Some((say("之前的内容已保存，正在录入新文件", "Earlier video is saved. Now recording to a new file."), std::time::Instant::now()));
                self.parts.push(old.clone());
                tell(&json!({ "part": old, "path": new, "paused": self.take.as_ref().is_some_and(Take::paused), "at": 0 }));
            }
            Said::Done(done, why) => self.done(done, &why),
        }
    }
    fn done(&mut self, done: std::result::Result<PathBuf, Problem>, why: &str) {
        unhook();
        self.take = None;
        if self.leaving { exit(0) }
        // 还没开始就不行的，直接说为什么
        if let (Err(problem), false) = (&done, self.began) { give_up(problem) }
        if let Some(after) = self.after.take() {
            for file in self.parts.drain(..).chain(done.ok()) { for one in [file.clone()].into_iter().chain(partners(&file)).filter(|p| p.exists()) { let _ = tool::files::trash(&one); } }
            tell(&json!({ "over": true, "said": if after == After::Again { say("刚才的录像已移到回收站", "The last take was moved to the Recycle Bin") } else { say("录像已移到回收站", "The recording was moved to the Recycle Bin") } }));
            let Some(mut plan) = self.plan.take().filter(|_| after == After::Again) else { exit(0) };
            // 窗口挪过了，从现在的地方录
            if let Kind::Window(id) = plan.what { plan.area = win::frame_of(HWND(id as *mut _)) }
            if let Some(tray) = self.tray.take() { tray.win.close() }
            return self.begin(plan);
        }
        if let Some(tray) = self.tray.take() { tray.win.close() }
        let file = match done { Ok(file) => file, Err(problem) => give_up(&Problem(format!("{}{}", say("未能完成录像：", "Couldn’t finish the recording: "), problem.0))) };
        tell(&json!({ "file": file, "because": why }));
        if self.options["after"] == "edit" { exit(0) }
        // 录完了：要留小图的留一张在角上，别的就走
        let Some(film) = cover(&file) else { tell(&json!({ "said": say("已保存", "Saved") })); exit(0) };
        let seconds = mp4::read(&file).map_or(0.0, |m| m.seconds) as u64;
        let long = format!("{}:{:02}", seconds / 60, seconds % 60);
        let cards = Cards::new(Shelf::default(), |_, shot| tell(&json!({ "edit": shot.file })));
        {
            let mut all = cards.borrow_mut();
            (all.buttons, all.seconds) = ("csad".into(), 8.0);
            let said = if why.is_empty() { long } else { format!("{}{long}", say("已停止于 ", "Stopped at ")) };
            if all.add(Shot { partners: partners(&file), file, kept: true, frame: vec![], said, film: Some(film) }).is_err() { exit(0) }
        }
        self.cards = Some(cards);
    }
    /// 控制条：录了多久、麦克风有没有声音、暂停、记章节、停。
    fn controls(&mut self) {
        let Some(take) = &self.take else { return };
        let (s, paused) = (take.now() as u64, take.paused());
        let mut all = vec![Piece("", String::new(), What::Words(format!("{}:{:02}", s / 60, s % 60), if paused { white(0.6) } else { WHITE }, true))];
        if let Some(mic) = &take.mic { all.push(Piece("", String::new(), What::Meter((loud(mic.level()) * 6.0).round() / 6.0))) }
        // 录了五秒，麦克风一点声音都没有过
        let silent = s >= 5 && take.mic.as_ref().is_some_and(|m| m.most() < 0.001);
        let warned = self.warned.as_ref().filter(|w| w.1.elapsed().as_secs() < 12).map(|w| w.0.clone());
        if let Some(text) = if self.ending { Some(say("正在完成…", "Finishing…")) } else { warned.or_else(|| silent.then(|| say("麦克风没有声音", "The microphone is silent"))) } { all.push(Piece("", String::new(), What::Words(text, if self.ending { WHITE } else { ORANGE }, false))) }
        if !self.ending {
            all.push(Piece("pause", if paused { say("继续", "Resume") } else { say("暂停", "Pause") }, What::Button(if paused { "play" } else { "pause" }, String::new(), WHITE, false)));
            all.push(Piece("mark", say("添加章节", "Add chapter"), What::Button("flag", String::new(), WHITE, false)));
            all.push(Piece("more", say("更多", "More"), What::Button("more", String::new(), WHITE, false)));
            all.push(Piece("stop", say("停止", "Stop"), What::Button("stop", say("停止", "Stop"), RED, false)));
        }
        if let Some(tray) = &mut self.tray { tray.set(all) }
    }
    fn stop(&mut self) {
        if let Some(take) = self.take.as_ref().filter(|_| !self.ending) { take.stop(false); self.ending = true; self.controls() }
    }
    /// 不要这一段：收好再放进回收站，点错了还找得回来。
    fn shelve(&mut self, after: After) {
        if self.take.is_none() || self.ending { return }
        self.after = Some(after);
        self.stop();
    }
    fn pause(&mut self) {
        let Some(take) = self.take.as_ref().filter(|_| !self.ending) else { return };
        take.pause(!take.paused());
        tell(&json!({ "paused": take.paused(), "at": take.now() }));
        self.controls();
    }
    fn mark(&mut self) {
        let Some(take) = self.take.as_ref().filter(|_| !self.ending) else { return };
        let at = take.now();
        let mut state = take.state.lock().unwrap();
        let n = state.chapters.len() + 1;
        state.chapters.push((at, say(format!("第 {n} 段"), format!("Chapter {n}"))));
        drop(state);
        tell(&json!({ "said": say("已添加章节", "Chapter added") }));
    }
    /// 每秒 60 次记鼠标在哪；换了样子就把图也记下。
    fn trace(&self) {
        let (Some(take), Some(plan)) = (&self.take, &self.plan) else { return };
        let mut state = take.state.lock().unwrap();
        if let Kind::Window(id) = plan.what { state.area = win::frame_of(HWND(id as *mut _)) }
        let Some(t) = state.clock.at(audio::now()) else { return };
        let p = place(&state, mouse());
        state.trace.moves.push([(t * 1000.0).round() / 1000.0, p.x, p.y]);
        if !state.trace.moves.len().is_multiple_of(6) && !state.trace.shapes.is_empty() { return }
        let mut old = SHAPE.get();
        let Some((image, x, y)) = grab::pointer(&mut old) else { return };
        SHAPE.set(old);
        let Ok(png) = image.png(1.0).map(|d| base64(&d)) else { return };
        let n = state.trace.images.iter().position(|i| *i == png).unwrap_or_else(|| { state.trace.images.push(png); state.trace.images.len() - 1 });
        let k = screen_of(state.area).map_or(1.0, |s| s.dpi);
        let (w, h) = (image.w as f64, image.h as f64);
        state.trace.shapes.push([t, n as f64, f64::from(x) / w, f64::from(y) / h, w / k, h / k]);
    }
}
/// 屏幕上的一点，在画面里占的比例。
fn place(state: &State, p: Point) -> Point {
    let (a, i) = (state.area, state.inside);
    pt(i.x + (p.x - a.x) / a.w.max(1.0) * i.w, i.y + (p.y - a.y) / a.h.max(1.0) * i.h)
}
fn hook() {
    // SAFETY: 回调只在这条线上跑，录完就拆
    let all = unsafe { [SetWindowsHookExW(WH_MOUSE_LL, Some(clicked), None, 0), SetWindowsHookExW(WH_KEYBOARD_LL, Some(typed), None, 0)] };
    HOOKS.with_borrow_mut(|h| h.extend(all.into_iter().flatten().map(|h| h.0 as isize)));
}
fn unhook() {
    // SAFETY: 都是自己装的
    HOOKS.with_borrow_mut(|h| for one in h.drain(..) { unsafe { let _ = UnhookWindowsHookEx(HHOOK(one as *mut _)); } });
    NOTES.with_borrow_mut(|n| *n = None);
}
/// 记一笔。正停着、还没开始的不记。
fn noted(job: impl FnOnce(&mut State, f64)) {
    NOTES.with_borrow(|n| if let Some(state) = n && let Ok(mut state) = state.try_lock() && let Some(t) = state.clock.at(audio::now()) { job(&mut state, t) });
}
extern "system" fn clicked(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    let what = w.0 as u32;
    if code >= 0 && (what == WM_LBUTTONDOWN || what == WM_RBUTTONDOWN) { noted(|state, t| { let p = place(state, mouse()); state.trace.clicks.push([t, p.x, p.y, if what == WM_LBUTTONDOWN { 0.0 } else { 1.0 }]) }) }
    // SAFETY: 照样往下传
    unsafe { CallNextHookEx(None, code, w, l) }
}
extern "system" fn typed(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code >= 0 && (w.0 as u32 == WM_KEYDOWN || w.0 as u32 == WM_SYSKEYDOWN) {
        // SAFETY: 系统给的指针在这次回调里有效
        let key = unsafe { *(l.0 as *const KBDLLHOOKSTRUCT) };
        if let Some(text) = combo(&key) { noted(|state, t| state.trace.keys.push((t, text))) }
    }
    // SAFETY: 照样往下传
    unsafe { CallNextHookEx(None, code, w, l) }
}
/// 按下的键写成 `Ctrl+Shift+K`。只认带 Ctrl、Alt、Win 的组合，打的字不算、也不记。
fn combo(key: &KBDLLHOOKSTRUCT) -> Option<String> {
    // SAFETY: 只问键现在按着没有
    let on = |k: VIRTUAL_KEY| unsafe { GetAsyncKeyState(k.0.into()) } < 0;
    let own = VIRTUAL_KEY(key.vkCode as u16);
    if [VK_LCONTROL, VK_RCONTROL, VK_LMENU, VK_RMENU, VK_LSHIFT, VK_RSHIFT, VK_LWIN, VK_RWIN].contains(&own) { return None }
    let (ctrl, alt, win) = (on(VK_CONTROL), on(VK_MENU), on(VK_LWIN) || on(VK_RWIN));
    // 右 Alt 打特殊字母时系统会当成 Ctrl+Alt
    if !(ctrl || alt || win) || on(VK_RMENU) { return None }
    let mut name = [0u16; 64];
    // SAFETY: 长度是缓冲区的；扩展键的那一位也要给
    let long = unsafe { GetKeyNameTextW(((key.scanCode | (key.flags.0 & 1) << 8) << 16) as i32, &mut name) };
    let name = String::from_utf16_lossy(&name[..long.max(0) as usize]);
    if name.is_empty() { return None }
    Some([(ctrl, "Ctrl"), (alt, "Alt"), (on(VK_SHIFT), "Shift"), (win, "Win")].iter().filter(|m| m.0).map(|m| m.1).chain([name.as_str()]).collect::<Vec<_>>().join("+"))
}
impl View for App {
    fn event(&mut self, me: Win, e: Event) {
        if self.count.as_ref().is_some_and(|c| c.0 == me) {
            match e { Event::Timer(COUNT) => self.counted(), Event::Hotkey(_) | Event::Up(..) => self.cancel(), _ => {} }
            return;
        }
        if self.tray.as_ref().is_some_and(|t| t.win == me) {
            let Some(tray) = &mut self.tray else { return };
            match e {
                Event::Move(p, _) => tray.moved(Some(p)),
                Event::Leave => tray.moved(None),
                Event::Down(p, ..) => tray.down(p),
                Event::Up(p, _) => if let Some(id) = tray.up(p) { self.pressed(id) },
                Event::Timer(TICK) => self.controls(),
                Event::Timer(TRACE) => self.trace(),
                _ => {}
            }
            return;
        }
        let Some(n) = self.covers.iter().position(|c| *c == me) else { return };
        let screen = self.screens[n].clone();
        let outer = |p: Point| screen.all.at().shift(p.x * screen.dpi, p.y * screen.dpi);
        match e {
            Event::Timer(TICK) => self.bar(),
            Event::Move(p, _) => {
                let q = outer(p);
                if let Some((hold, from, old, moved)) = self.drag {
                    let moved = moved || q.far(from) > 4.0 * screen.dpi;
                    self.drag = Some((hold, from, old, moved));
                    if !moved { return }
                    self.area = Some(match (hold, old) { (Some(hold), Some(old)) => dragged(old, hold, pt(q.x - from.x, q.y - from.y), screen.all, SMALLEST).round(), _ => Rect::of(from, q).cut(screen.all).round() });
                    self.refresh();
                } else if self.kind == Scope::Window && self.picked.is_none() {
                    let next = self.windows.iter().find(|w| w.frame.has(q)).cloned();
                    if next.as_ref().map(|w| w.id) != self.pointed.as_ref().map(|w| w.id) { self.pointed = next; self.refresh() }
                }
            }
            Event::Down(p, _, clicks) => {
                let q = outer(p);
                if let Some((tag, _)) = self.tag(n).filter(|t| t.0.has(p)) { return self.sizes(n, tag) }
                if self.kind != Scope::Area { return }
                let hold = self.area.and_then(|a| grip(q, a, 9.0 * screen.dpi));
                if clicks == 2 && hold == Some(Grip { x: 0, y: 0 }) { return self.pressed("go") }
                self.drag = Some((hold, q, self.area, false));
            }
            Event::Up(p, _) => {
                let q = outer(p);
                match self.kind {
                    Scope::Area => if let Some((_, _, old, true)) = self.drag.take() {
                        // 太小的是手抖，原来的框还在
                        if self.area.is_some_and(|a| a.w < SMALLEST || a.h < SMALLEST) { self.area = old }
                    },
                    Scope::Window => self.picked = self.windows.iter().find(|w| w.frame.has(q)).cloned().or(self.picked.take()),
                    Scope::Screen => self.chosen = n,
                }
                self.refresh();
            }
            Event::Key(key, mods) => self.key(key, mods),
            Event::Close => self.cancel(),
            _ => {}
        }
    }
    fn cursor(&self, me: Win) -> PCWSTR {
        let Some(n) = self.covers.iter().position(|c| *c == me) else { return IDC_ARROW };
        if self.kind != Scope::Area { return IDC_HAND }
        let (p, screen) = (mouse(), &self.screens[n]);
        let q = pt((p.x - screen.all.x) / screen.dpi, (p.y - screen.all.y) / screen.dpi);
        if self.tag(n).is_some_and(|t| t.0.has(q)) { return IDC_ARROW }
        match self.area.and_then(|a| grip(p, a, 9.0 * screen.dpi)) {
            None => IDC_CROSS,
            Some(Grip { x: 0, y: 0 }) => IDC_SIZEALL,
            Some(Grip { y: 0, .. }) => IDC_SIZEWE,
            Some(Grip { x: 0, .. }) => IDC_SIZENS,
            Some(g) => if g.x == g.y { IDC_SIZENWSE } else { IDC_SIZENESW },
        }
    }
}
impl App {
    fn key(&mut self, key: Key, mods: Mods) {
        let far = if mods.shift { 10.0 } else { 1.0 };
        let by = match key { Key::Left => pt(-far, 0.0), Key::Right => pt(far, 0.0), Key::Up => pt(0.0, -far), Key::Down => pt(0.0, far), _ => pt(0.0, 0.0) };
        match key {
            Key::Esc => self.cancel(),
            Key::Enter => self.pressed("go"),
            Key::Tab => self.set_kind(SCOPES[(self.kind as usize + if mods.shift { 2 } else { 1 }) % 3]),
            Key::Char(c @ '1'..='3') => self.set_kind(SCOPES[c as usize - '1' as usize]),
            Key::Left | Key::Right | Key::Up | Key::Down => {
                let Some(area) = self.area.filter(|_| self.kind == Scope::Area) else { return };
                let room = screen_of(area).map_or(area, |s| s.all);
                // Ctrl 是改大小：右边和下边动
                let hold = if mods.ctrl { Grip { x: i32::from(by.x != 0.0), y: i32::from(by.y != 0.0) } } else { Grip { x: 0, y: 0 } };
                self.area = Some(dragged(area, hold, by, room, SMALLEST));
                self.refresh();
            }
            _ => {}
        }
    }
}
