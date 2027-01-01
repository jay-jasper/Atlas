use std::{cell::RefCell, collections::HashMap, env, fs, path::{Path, PathBuf}, process::exit, rc::Rc, sync::Arc};

use capture_win::{
    bench::{self, Did, Side, brief},
    dress::{Style, dress, floor},
    editor::{Act, Desk, Editor, Key, Mods, Shared},
    geo::{Open, Point, Rect, covered, pt, rect, size},
    marks::{Kind, Layers},
    pixels::{self, Pixels},
    shots::{Shelf, extension, keep_layers, open_layers},
    win::{self, Monitor, aside, board, cards::{Cards, Shot}, face::{self, Art}, grab, hint::Hint, paint::{Surface, gray, render}, see, ui::{self, Event, Look, View, Win, after, post}},
    words::whole,
};
use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, give_up, say, tell};
use windows::{Win32::{Foundation::HWND, UI::WindowsAndMessaging::{IDC_ARROW, IDC_CROSS, IDC_IBEAM}}, core::PCWSTR};

use crate::viewer;

pub fn main() {
    win::start();
    let args: Vec<String> = env::args().skip(1).collect();
    let mode = args.first().cloned().unwrap_or_else(|| "area".into());
    let options: Value = args.get(1).and_then(|t| serde_json::from_str(t).ok()).unwrap_or_else(|| json!({}));
    let mut shelf = Shelf::default();
    shelf.follow(&options);
    match mode.as_str() {
        "folder" => exit(0), // 换了文件夹，记下来给别的工具看就行
        // Windows 不用给录屏和辅助功能权限
        "access" | "ask" | "trusted" | "trust" => { tell(&json!(true)); exit(0) }
        _ => {}
    }
    let before = win::current();
    ui::run(move || {
        let app = App::new(mode, options, shelf, before);
        APP.with_borrow_mut(|a| *a = Some(app.clone()));
        if let Err(problem) = open(&app) { give_up(&problem) }
    })
}
thread_local!(static APP: RefCell<Option<Rc<RefCell<App>>>> = const { RefCell::new(None) });
/// 别的线做完了，回来接着弄。正弹着菜单、选文件就等一会儿。
pub fn with_app(job: impl FnOnce(&mut App) + 'static) {
    let Some(app) = APP.with_borrow(Clone::clone) else { return };
    if let Ok(mut app) = app.try_borrow_mut() { return job(&mut app) }
    after(50, move || with_app(job));
}
fn open(app: &Rc<RefCell<App>>) -> Result<()> {
    let mode = app.borrow().mode.clone();
    match mode.as_str() {
        "stay" => stay(app.borrow().shelf.clone()),
        "area" | "window" => app.borrow_mut().area(app)?,
        "timer" => app.borrow_mut().after_delay(),
        "screen" => {
            let here = win::here().ok_or_else(|| Problem("screen".into()))?;
            app.borrow_mut().direct(here.all)?;
        }
        "again" => {
            let last = app.borrow().desk.s.regions.first().copied().ok_or_else(|| Problem::new("还没有截取过区域", "No area captured yet"))?;
            if !win::monitors().iter().any(|m| m.all.has(last.mid())) { return Err(Problem::new("上次使用的屏幕未连接", "The last display isn’t connected")) }
            app.borrow_mut().direct(last)?;
        }
        "edit" => {
            let file = app.borrow().options["file"].as_str().map(PathBuf::from).ok_or_else(no_file)?;
            app.borrow_mut().edit(app, &file)?;
        }
        "text-file" => {
            let files = app.borrow().files();
            let first = files.first().cloned().ok_or_else(no_file)?;
            if files.len() > 1 {
                let all = files.iter().map(|f| text_on(pixels::open(f)?.0)).collect::<Result<Vec<_>>>()?;
                copied(&all.into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n\n"), false);
            }
            let (image, scale) = pixels::open(&first)?;
            viewer::read(image, scale, None, false)?;
        }
        "redact-file" => {
            let file = app.borrow().files().first().cloned().ok_or_else(no_file)?;
            let (image, scale) = pixels::open(&file)?;
            app.borrow().cover(image, scale, None)?;
        }
        other => return Err(Problem(other.into())),
    }
    Ok(())
}
fn no_file() -> Problem {
    Problem::new("未选择图片", "No image chosen")
}
/// 一直开着，管角上的卡片。工具每行给一条：放一张，或者找回刚才那张。没有卡片了自己退出。
fn stay(shelf: Shelf) {
    thread_local!(static CARDS: RefCell<Option<Rc<RefCell<Cards>>>> = const { RefCell::new(None) });
    let cards = Cards::new(shelf, |key, shot| tell(&json!({ "act": key.to_string(), "file": shot.file, "frame": shot.frame })));
    CARDS.with_borrow_mut(|c| *c = Some(cards));
    fn hear(m: Value) {
        let Some(cards) = CARDS.with_borrow(Clone::clone) else { return };
        // 正弹着菜单，等它收起来
        let Ok(mut cards) = cards.try_borrow_mut() else { return after(100, move || hear(m)) };
        cards.follow(&m);
        let done = match m["add"].as_str() {
            Some(file) => cards.add(Shot { file: file.into(), kept: m["kept"] == true, frame: m["frame"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect(), said: m["said"].as_str().unwrap_or("").into(), film: None, partners: vec![] }),
            None => cards.back(),
        };
        if let Err(problem) = done { tell(&json!({ "problem": problem.0 })); cards.leave_soon() }
    }
    ui::listen(hear, || exit(0));
}

/// 图上的字，二维码里的跟在后面。
pub fn text_on(image: Pixels) -> Result<String> {
    aside(move || see::all(&image).map(|seen| whole(&seen.lines, &seen.codes.into_iter().map(|c| c.0).collect::<Vec<_>>())))?
}
/// 复制，告诉工具有几个字。没有字就不动剪贴板。
pub fn copied(text: &str, astray: bool) -> ! {
    let text = text.trim();
    if !text.is_empty() && let Err(problem) = board::text(text) { give_up(&problem) }
    tell(&json!({ "text": text.chars().count(), "astray": astray }));
    exit(0)
}

pub struct App {
    mode: String,
    pub options: Value,
    pub shelf: Shelf,
    /// 用户刚才在用的窗口，做完还给它。
    before: isize,
    desk: Desk,
    screens: Vec<Monitor>,
    covers: Vec<Win>,
    surfaces: Vec<Surface>,
    arts: Vec<Art>,
    shown: Vec<Open>,
    bench: Option<Bench>,
}
struct Bench {
    side: Side,
    /// 图原来一点几个像素。窗口里放大缩小，存出来的不变。
    real: f64,
    /// 取颜色用的小图，和垫在下面的那块。
    sample: Pixels,
    under: Option<(String, Pixels)>,
}
fn data(name: &str) -> PathBuf {
    data_folder().join(name)
}
fn read(name: &str) -> Option<Value> {
    serde_json::from_slice(&fs::read(data(name)).ok()?).ok()
}
impl App {
    fn new(mode: String, options: Value, shelf: Shelf, before: HWND) -> Rc<RefCell<App>> {
        let text = |key: &str| options[key].as_str().map(str::to_owned);
        let on = |key: &str| options[key] == true;
        let regions = read("regions.json").and_then(|v| serde_json::from_value::<Vec<[f64; 4]>>(v).ok()).unwrap_or_default().into_iter().map(|[x, y, w, h]| rect(x, y, w, h)).collect();
        let pens: HashMap<String, Vec<usize>> = read("pens.json").and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
        let usual = Shared::usual();
        let s = Shared {
            allow: text("goals").unwrap_or(usual.allow), preset: text("goal").and_then(|g| g.chars().next()), quick: on("quick"), single: mode == "window", regions, pens, tools: text("tools").unwrap_or(usual.tools), front: text("front").unwrap_or(usual.front), twins: true, record: on("record"), ..Shared::default()
        };
        Rc::new(RefCell::new(App { mode, options, shelf, before: before.0 as isize, desk: Desk::new(vec![], s), screens: vec![], covers: vec![], surfaces: vec![], arts: vec![], shown: vec![], bench: None }))
    }
    fn files(&self) -> Vec<PathBuf> {
        self.options["files"].as_array().into_iter().flatten().filter_map(Value::as_str).map(PathBuf::from).collect()
    }
    fn on(&self, key: &str, usual: bool) -> bool {
        self.options[key].as_bool().unwrap_or(usual)
    }

    // 框

    fn area(&mut self, me: &Rc<RefCell<App>>) -> Result<()> {
        self.shown = win::windows();
        let s = &mut self.desk.s;
        s.covered = covered(&self.shown);
        let screens = win::monitors();
        s.regions.retain(|r| screens.iter().any(|m| m.all.has(r.mid())));
        s.modes = s.preset.is_none() && self.mode != "window";
        s.strip = self.options["strip"].as_bool().unwrap_or(true);
        // 头几次在放大镜下面说能按什么
        let times: usize = fs::read_to_string(data("hints")).ok().and_then(|t| t.trim().parse().ok()).unwrap_or(0);
        if times < 5 {
            s.hint = if s.quick { say("松开即复制，按住 Alt 松开可标注", "Release to copy. Hold Alt to annotate") } else if s.modes && s.strip { say("拖动选取，或点击窗口   Tab 精细吸附", "Drag or click a window   Tab: finer snapping") } else { say("拖动选取，或点击窗口   Tab 精细吸附   A 全屏   R 上次区域", "Drag or click a window   Tab: finer snapping   A: screen   R: last area") };
            let _ = fs::write(data("hints"), (times + 1).to_string());
        }
        for (screen, shot) in grab::screens(self.on("pointer", false))? {
            let all = rect(0.0, 0.0, screen.all.w / screen.dpi, screen.all.h / screen.dpi);
            let mut e = Editor::new(shot, all, screen.dpi, all.size(), false);
            e.origin = screen.all.at();
            e.snaps = self.shown.iter().map(|w| (e.inner(w.frame), w.id)).filter(|(b, _)| { let seen = b.cut(all); seen.w > 20.0 && seen.h > 20.0 }).collect();
            let Some(cover) = Win::open(me.clone(), "Atlas", screen.all, Look { top: true, ..Look::default() }) else { continue };
            self.desk.all.push(e);
            self.covers.push(cover);
            self.surfaces.push(Surface::default());
            self.arts.push(Art::default());
            self.screens.push(screen);
        }
        if self.covers.is_empty() { return Err(Problem::new("无法打开窗口", "Couldn’t open a window")) }
        let at = win::mouse();
        let here = self.screens.iter().position(|m| m.all.has(at)).unwrap_or(0);
        let screen = &self.screens[here];
        self.desk.all[here].lift = Some((screen.all.bottom() - screen.work.bottom()) / screen.dpi + 28.0);
        self.desk.arrange();
        let p = self.desk.all[here].inner(rect(at.x, at.y, 0.0, 0.0)).at();
        self.desk.moved(here, p);
        for cover in &self.covers { cover.show() }
        self.covers[here].focus();
        self.after_input();
        Ok(())
    }
    /// 数完再截。菜单、悬停的样子要先摆好。
    fn after_delay(&mut self) {
        let wait = self.options["delay"].as_u64().unwrap_or(3).clamp(1, 60) as u32;
        let hint = Rc::new(Hint::new(28.0));
        for n in 0..wait { let hint = hint.clone(); after(n * 1000 + 1, move || hint.show(&(wait - n).to_string(), None)) }
        after(wait * 1000 - 50, move || hint.hide());
        after(wait * 1000 + 100, || {
            let Some(app) = APP.with_borrow(Clone::clone) else { return };
            let done = app.borrow_mut().area(&app);
            if let Err(problem) = done { give_up(&problem) }
        });
    }
    /// 不弹界面，直接拍屏幕上的一块。
    fn direct(&mut self, part: Rect) -> Result<()> {
        self.shown = win::windows();
        let shots = grab::screens(self.on("pointer", false))?;
        let (screen, shot) = shots.into_iter().find(|(m, _)| m.all.has(part.mid())).ok_or_else(|| Problem::new("无法截取屏幕", "Couldn’t capture the screen"))?;
        let part = part.cut(screen.all);
        let image = shot.crop(part.shift(-screen.all.x, -screen.all.y).round()).ok_or_else(|| Problem::new("无法截取屏幕", "Couldn’t capture the screen"))?;
        self.deliver('c', image, screen.dpi, part, None)
    }

    // 编辑窗口

    /// 改一张已有的图片：开一个窗口。自己标过的，箭头和字还能挪，背景还能换。
    fn edit(&mut self, me: &Rc<RefCell<App>>, file: &Path) -> Result<()> {
        let (image, scale) = pixels::open(file)?;
        let old = open_layers(file, scale);
        let style = old.as_ref().and_then(|o| Style::read(o.dress.as_deref()?));
        let (image, marks) = old.map_or((image, vec![]), |o| (o.base, o.marks));
        let last = style.clone().or_else(|| Style::read(&fs::read_to_string(data("style.json")).ok()?)).or_else(|| Style::read("{}")).expect("空的也读得出");
        let side = Side::new(last, style.is_some() || self.on("dress", false));
        let here = win::here().ok_or_else(|| Problem("screen".into()))?;
        let (room, k) = (size(here.work.w / here.dpi, here.work.h / here.dpi), here.dpi);
        let real = size(image.w as f64 / scale, image.h as f64 / scale);
        let all = size((real.w + 140.0 + bench::WIDE).max(900.0).min(room.w * 0.9), (real.h + 160.0).max(580.0).min(room.h * 0.86));
        let at = rect(here.work.mid().x - all.w * k / 2.0, here.work.mid().y - all.h * k / 2.0 + 14.0 * k, all.w * k, all.h * k);
        let s = &mut self.desk.s;
        s.allow.retain(|c| !"wb".contains(c)); // 图片滚不了，也已经在窗口里了
        (s.quick, s.preset) = (false, None);
        let mut e = Editor::new(Arc::new(image), rect(0.0, 0.0, real.w, real.h), scale, size(all.w - bench::WIDE, all.h), true);
        e.marks = marks;
        self.bench = Some(Bench { side, real: scale, sample: e.image.within(80), under: None });
        self.desk.all = vec![e];
        let title = file.file_stem().unwrap_or_default().to_string_lossy().into_owned();
        let win = Win::open(me.clone(), &title, at, Look { framed: true, ..Look::default() }).ok_or_else(|| Problem::new("无法打开窗口", "Couldn’t open a window"))?;
        (self.covers, self.surfaces, self.arts, self.screens) = (vec![win], vec![Surface::default()], vec![Art::default()], vec![here]);
        self.fit();
        win.focus();
        Ok(())
    }
    /// 编辑窗口变了大小，或者背景占的地方变了：图让一让。
    fn fit(&mut self) {
        let (Some(bench), Some(win)) = (&self.bench, self.covers.first()) else { return };
        let ((w, h), k) = (win.inside(), win.dpi());
        let e = &mut self.desk.all[0];
        (e.bounds, e.dpi, e.origin) = (size((f64::from(w) / k - bench::WIDE).max(200.0), f64::from(h) / k), k, win.origin());
        let all = bench.side.framed(rect(0.0, 0.0, e.place.w, e.place.h));
        e.spread = size(all.w / e.place.w, all.h / e.place.h);
        e.refit();
        self.desk.arrange();
        win.redraw();
    }
    /// 右边那栏改了什么。
    fn sided(&mut self, did: Did) {
        match did {
            Did::Nothing => {}
            Did::Changed => {
                if let Some(bench) = &self.bench { let _ = fs::write(data("style.json"), bench.side.last.noted()); }
                self.desk.all[0].altered = true;
                self.fit();
            }
            Did::Give => self.finish('@'),
        }
        self.covers[0].redraw();
    }

    // 做完

    /// 鼠标键盘处理完，把要做的做掉，再重画。
    fn after_input(&mut self) {
        for act in self.desk.acts() {
            match act {
                Act::Finish(to) => self.finish(to),
                Act::Draft => if let Err(problem) = self.draft() { self.say(problem.0) },
                Act::Cancel => { self.leave(); tell(&Value::Null); exit(0) }
                Act::Color(hex) => { self.leave(); let done = board::text(&hex); if let Err(problem) = done { give_up(&problem) } tell(&json!({ "color": hex })); exit(0) }
                // 先把定住的画面放开，让用户去摆，数完再定一次
                Act::Later => {
                    for cover in self.covers.drain(..) { cover.close() }
                    (self.desk.all, self.surfaces, self.arts, self.screens) = (vec![], vec![], vec![], vec![]);
                    win::front(HWND(self.before as *mut _));
                    return self.after_delay();
                }
                Act::Record => { self.leave(); tell(&json!({ "to": "record" })); exit(0) }
                Act::Grab(id) => {
                    let clear = self.on("clear", true);
                    std::thread::spawn(move || {
                        let made = grab::window(id, clear).ok().map(Arc::new);
                        post(move || with_app(move |app| {
                            let Desk { all, s } = &mut app.desk;
                            for e in all { e.grabbed(id, made.clone(), s) }
                            app.desk.arrange();
                            app.after_input();
                        }));
                    });
                }
                Act::Probe(at, id) => {
                    std::thread::spawn(move || {
                        let found = see::parts(id, at);
                        post(move || with_app(move |app| {
                            let Desk { all, s } = &mut app.desk;
                            for e in all { e.probed(&found, s) }
                            app.after_input();
                        }));
                    });
                }
                Act::Twins(within) => {
                    let Some(e) = self.desk.all.iter_mut().find(|e| e.chosen.is_some()) else { continue };
                    let image = e.ground().0;
                    std::thread::spawn(move || {
                        let found = see::lines(&image).map(|lines| capture_win::words::twins(&lines, within));
                        post(move || with_app(move |app| {
                            let Some(e) = app.desk.all.iter_mut().find(|e| e.chosen.is_some()) else { return };
                            match found { Ok(found) => e.echoed(&found), Err(problem) => e.note = Some(problem.0) }
                            app.desk.arrange();
                            app.redraw();
                        }));
                    });
                }
                Act::Warp(p) => win::put_mouse(p),
                Act::Focus(n) => if let Some(cover) = self.covers.get(n).filter(|c| !c.focused()) { cover.focus() },
                Act::SavePens => { let _ = fs::write(data("pens.json"), serde_json::to_vec(&self.desk.s.pens).unwrap_or_default()); }
            }
        }
        self.redraw();
    }
    fn redraw(&self) {
        for (win, e) in self.covers.iter().zip(&self.desk.all) {
            if let Some(p) = face::caret_at(e) { win.caret(pt(p.x * win.dpi(), p.y * win.dpi())) }
            win.redraw();
        }
    }
    /// 工具条里说一句。
    fn say(&mut self, text: String) {
        if let Some(e) = self.desk.all.iter_mut().find(|e| e.chosen.is_some()) { e.note = Some(text) }
        self.desk.arrange();
        self.redraw();
    }
    /// 窗口都收起来，键盘还给用户刚才在用的。
    pub fn leave(&self) {
        for cover in &self.covers { cover.hide() }
        if self.before != 0 { win::front(HWND(self.before as *mut _)) }
    }
    /// 现在的样子：成品、一点几个像素、在屏幕上的位置、还能再改的标注。编辑窗口里垫了背景的，这时才画上去。
    fn compose(&self) -> Result<(Pixels, f64, Rect, Option<Layers>)> {
        let e = self.desk.all.iter().find(|e| e.chosen.is_some()).ok_or_else(|| Problem("area".into()))?;
        let made = e.compose();
        let image = render(&made.image, made.dots, made.crop, &made.marks)?;
        let layers = made.layers(|marks| render(&made.image, made.dots, made.crop, marks))?;
        Ok((image, self.bench.as_ref().map_or(made.scale, |b| b.real), made.frame, layers))
    }
    fn dressed(&self, image: Pixels, frame: Rect, layers: Option<Layers>) -> Result<(Pixels, Rect, Option<Layers>)> {
        let Some((bench, style)) = self.bench.as_ref().and_then(|b| Some((b, b.side.style.as_ref()?))) else { return Ok((image, frame, layers)) };
        let e = &self.desk.all[0];
        let mut layers = layers.unwrap_or_else(|| Layers { base: image.clone(), marks: vec![], scale: 1.0, corner: Point::default(), dress: None });
        layers.dress = Some(style.noted());
        Ok((dress(&image, style)?, e.outer(bench.side.framed(e.inner(frame))), Some(layers)))
    }
    fn finish(&mut self, to: char) {
        let go = |app: &mut App| -> Result<()> {
            let (image, scale, frame, layers) = app.compose()?;
            app.deliver(to, image, scale, frame, layers)
        };
        if let Err(problem) = go(self) { self.leave(); give_up(&problem) }
    }
    /// 收尾：存、复制、认字、打码，或者交给工具转给别人。
    fn deliver(&mut self, to: char, bare: Pixels, scale: f64, seen: Rect, layers: Option<Layers>) -> Result<()> {
        let mut picked = None;
        if to == 'e' {
            // 盖着整块屏幕的先让开，不然选文件的窗口在下面。不存了就回到刚才的样子
            if self.bench.is_none() { self.covers.iter().for_each(|c| c.hide()) }
            picked = win::ask_save(self.bench.as_ref().map(|_| self.covers[0].hwnd()), &self.shelf.suggested());
            if picked.is_none() {
                for cover in &self.covers { cover.show() }
                if let Some(n) = self.desk.all.iter().position(|e| e.chosen.is_some()) { self.covers[n].focus() }
                return Ok(());
            }
        }
        self.leave();
        let dots = self.desk.all.first().map_or(1.0, |e| bare.w as f64 / e.inner(seen).w);
        let (image, frame, layers) = if "xt".contains(to) { (bare, seen, layers) } else { self.dressed(bare, seen, layers)? };
        if ["area", "window", "timer"].contains(&self.mode.as_str()) {
            let all: Vec<[f64; 4]> = [frame].into_iter().chain(self.desk.s.regions.iter().copied().filter(|r| *r != frame)).take(12).map(Rect::list).collect();
            let _ = fs::write(data("regions.json"), json!(all).to_string());
        }
        let app = self.shown.iter().find(|w| !w.top && w.frame.has(frame.mid())).map_or(String::new(), |w| w.app.clone());
        if self.on("app", false) { self.shelf.app = app }
        let made = self.shelf.settle(to, &image, scale, &self.mode, self.on("keep", true), layers.as_ref())?;
        match to {
            'x' => return self.cover(image, scale, Some(frame)),
            'e' => {
                let file = picked.ok_or_else(|| Problem("file".into()))?;
                self.shelf.save(&image, scale, &file)?;
                if extension(&file) == "png" && let Some(layers) = &layers { let _ = keep_layers(layers, &file); }
                self.report("s", Some((file, true)), frame, json!({ "astray": false })) // 挑好的地方不是没存对
            }
            '@' => {
                let made = made.ok_or_else(|| Problem("file".into()))?;
                let e = &self.desk.all[0];
                let all = self.bench.as_ref().map_or(rect(0.0, 0.0, 1.0, 1.0), |b| b.side.framed(e.inner(seen)));
                board::text(&brief(&made.0.to_string_lossy(), &e.marks, all, dots))?;
                self.report("c", Some(made), frame, json!({ "said": say("图片路径和说明已复制", "Copied the image path and notes") }))
            }
            't' => {
                let astray = made.is_some_and(|m| self.shelf.astray(&m.0));
                if self.options["after"] == "show" { return viewer::read(image, scale, Some(frame), astray) }
                copied(&text_on(image)?, astray)
            }
            _ => {
                if to == 'c' { board::image(&image, scale, made.as_ref().map(|m| m.0.as_path()).filter(|_| !self.shelf.plain))? }
                let more = if to == 'w' { json!({ "app": self.shelf.app }) } else { json!({}) };
                self.report(&to.to_string(), made, frame, more)
            }
        }
    }
    /// 画了一半就关掉的：存成临时图，标注也留着，角上的小图点一下接着画。
    fn draft(&mut self) -> Result<()> {
        let (image, scale, frame, layers) = self.compose()?;
        let (image, frame, layers) = self.dressed(image, frame, layers)?;
        let file = self.shelf.pass(&image, scale)?;
        if let Some(layers) = layers { keep_layers(&layers, &file)? }
        self.leave();
        self.report("draft", Some((file, false)), frame, json!({}))
    }
    /// 告诉工具做完了：去向，文件，在屏幕上原来的位置。
    fn report(&self, to: &str, made: Option<(PathBuf, bool)>, frame: Rect, more: Value) -> ! {
        report(&self.shelf, to, made, frame, more)
    }
    /// 打码：图直接拿来用，不写成文件。
    fn cover(&self, image: Pixels, scale: f64, frame: Option<Rect>) -> Result<()> {
        let shelf = self.shelf.clone();
        viewer::redact(image, scale, frame, self.on("faces", true), move |covered, to| {
            // 复制的不进库
            let kept = to == 's';
            let file = if kept { shelf.keep(covered, scale, Some(&say("已打码", "Redacted")))? } else { shelf.pass(covered, scale)? };
            if !kept { board::image(covered, scale, (!shelf.plain).then_some(&file))? }
            report(&shelf, &to.to_string(), Some((file, kept)), frame.unwrap_or_default(), json!({ "said": if kept { say("打码后的图片已保存", "Saved the redacted image") } else { say("打码后的图片已复制", "Copied the redacted image") } }))
        })
    }

    // 画

    fn paint(&mut self, n: usize) {
        let (win, App { desk, surfaces, arts, bench, .. }) = (self.covers[n], self);
        let (e, art) = (&desk.all[n], &mut arts[n]);
        surfaces[n].paint(win.hwnd(), win.inside(), win.dpi(), |on, fresh| {
            let Some(bench) = bench else { return face::editor(on, e, &desk.s, art, fresh, |_| {}, 0.0) };
            let all = rect(0.0, 0.0, e.bounds.w, e.bounds.h);
            on.clear(gray(0.13, 1.0));
            let inner = e.grown(e.chosen.unwrap_or(e.place));
            // 拉边裁的时候整张都要看见
            let style = bench.side.style.clone().filter(|_| !e.cutting());
            let round = style.as_ref().map_or(0.0, |s| s.round(inner));
            let under = &mut bench.under;
            let (sample, whole) = (&bench.sample, bench.side.framed(inner));
            on.within(all, |on| face::editor(on, e, &desk.s, art, fresh, |on| {
                let Some(style) = &style else { return };
                if style.back == "none" { return face::checks(on, whole) }
                // 看的时候画小一点，糊的东西放大也看不出
                let k = (640.0 / whole.w.max(whole.h)).min(1.0);
                let key = format!("{} {:.0} {:.0} {:.0} {:.0}", style.noted(), whole.w, whole.h, inner.w, inner.h);
                if under.as_ref().is_none_or(|u| u.0 != key) { *under = Some((key, floor(size((whole.w * k).ceil(), (whole.h * k).ceil()), inner.shift(-whole.x, -whole.y).times(k), style, sample))) }
                if let Some((_, image)) = under { on.image(image, whole, true) }
            }, round));
            face::side(on, &mut bench.side, &e.marks, rect(e.bounds.w, 0.0, bench::WIDE, e.bounds.h));
        });
    }
    /// 编辑窗口里，这一点在右边那栏的哪里。
    fn in_side(&self, p: Point) -> Option<Point> {
        let e = self.bench.as_ref().and(self.desk.all.first())?;
        (p.x >= e.bounds.w).then(|| pt(p.x - e.bounds.w, p.y))
    }
    /// 右边那栏正在写字时，键盘归它。
    fn side_key(&mut self, key: Key, mods: Mods) -> bool {
        let Some(bench) = &mut self.bench else { return false };
        let (Some(n), e) = (bench.side.field, &mut self.desk.all[0]) else { return false };
        let mut text = e.marks.get(n).map_or(String::new(), |m| m.text.clone());
        match key {
            Key::Esc => bench.side.field = None,
            Key::Enter | Key::Tab => bench.side.next(&e.marks),
            Key::Back => { text.pop(); e.write(n, &text) }
            Key::Char('v') if mods.ctrl => { text += &board::text_now().unwrap_or_default().replace('\n', " "); e.write(n, &text) }
            Key::Char('c') if mods.ctrl => { let _ = board::text(&text); }
            Key::Char('z' | 's') if mods.ctrl => { bench.side.field = None; return false }
            _ => {}
        }
        true
    }
}
/// 告诉工具做完了。选的文件夹写不进去，存到了平常的地方，要说一声。
pub fn report(shelf: &Shelf, to: &str, made: Option<(PathBuf, bool)>, frame: Rect, more: Value) -> ! {
    let astray = made.as_ref().is_some_and(|m| m.1 && shelf.astray(&m.0));
    let mut all = json!({ "to": to, "file": made.as_ref().map_or(PathBuf::new(), |m| m.0.clone()), "kept": made.is_some_and(|m| m.1), "astray": astray, "frame": frame.list() });
    for (key, value) in more.as_object().into_iter().flatten() { all[key] = value.clone() }
    tell(&all);
    exit(0)
}
const ROLL: usize = 1;
impl View for App {
    fn event(&mut self, me: Win, e: Event) {
        let Some(n) = self.covers.iter().position(|c| *c == me) else { return };
        match e {
            Event::Paint => return self.paint(n),
            Event::Size => return self.fit(),
            Event::Move(p, mods) => {
                if let Some(bench) = &mut self.bench { let did = bench.side.dragged(pt(p.x - self.desk.all[0].bounds.w, p.y)); if did == Did::Changed { return self.sided(did) } }
                self.desk.moved(n, p);
                self.desk.dragged(n, p, mods);
                me.timer(ROLL, 16);
            }
            Event::Leave => self.desk.all[n].exited(),
            Event::Down(p, mods, clicks) => {
                if let Some(at) = self.in_side(p) {
                    // 正在图上打的字先收好
                    if self.desk.all[0].typing.is_some() { self.desk.key(0, Key::Esc, Mods::default()) }
                    let Some(bench) = &mut self.bench else { return };
                    let did = bench.side.down(at, &self.desk.all[0].marks);
                    return self.sided(did);
                }
                if let Some(bench) = &mut self.bench { bench.side.field = None }
                self.desk.down(n, p, mods, clicks);
            }
            Event::Up(p, mods) => { if let Some(bench) = &mut self.bench { bench.side.up() } self.desk.up(n, p, mods) }
            Event::Right(_) => self.desk.right(n),
            Event::Wheel(p, across, down, mods) => if self.in_side(p).is_some() { if let Some(bench) = &mut self.bench { bench.side.wheel(down, self.desk.all[0].bounds.h) } } else { self.desk.wheel(n, p, across, down, mods) },
            Event::Key(key, mods) => {
                if self.side_key(key, mods) { return me.redraw() }
                let e = &self.desk.all[n];
                if key == Key::Char('v') && mods.ctrl && (e.typing.is_some() || e.sizes.field.is_some()) { self.desk.text(n, &board::text_now().unwrap_or_default()) }
                else if key == Key::Char('w') && mods.ctrl && self.bench.is_some() { self.desk.press(n, "close") }
                else { self.desk.key(n, key, mods) }
            }
            Event::KeyUp(key) => self.desk.key_up(n, key),
            Event::Text(text) => {
                if let Some((bench, at)) = self.bench.as_ref().and_then(|b| Some((b, b.side.field?))) {
                    _ = bench;
                    let e = &mut self.desk.all[0];
                    let all = e.marks.get(at).map_or(String::new(), |m| m.text.clone()) + &text;
                    e.write(at, &all);
                } else { self.desk.text(n, &text) }
            }
            Event::Timer(ROLL) => { if !self.desk.tick(n) { me.no_timer(ROLL); return } }
            Event::Close => self.desk.press(n, "close"),
            _ => return,
        }
        self.after_input();
    }
    fn cursor(&self, me: Win) -> PCWSTR {
        let Some(e) = self.covers.iter().position(|c| *c == me).and_then(|n| self.desk.all.get(n)) else { return IDC_ARROW };
        let on_bar = e.mouse.is_some_and(|p| [e.bar, e.size_bar, e.strip].iter().flatten().any(|r| r.has(p)) || self.in_side(p).is_some());
        if on_bar { IDC_ARROW } else if e.tool == Some(Kind::Text) { IDC_IBEAM } else { IDC_CROSS }
    }
}
/// 小窗放在哪：原来那块的左上角，出了屏幕就往里挪；没有原来的就放中间。`(w, h)` 是里面多大，像素。
pub fn window_at(from: Option<Rect>, (w, h): (f64, f64)) -> Rect {
    let screen = from.and_then(win::screen_of).or_else(win::here);
    let work = screen.map_or(rect(0.0, 0.0, 1280.0, 720.0), |s| s.work);
    let at = from.map_or(pt(work.mid().x - w / 2.0, work.mid().y - h / 2.0), Rect::at);
    rect(at.x.min(work.right() - w - 16.0).max(work.x + 8.0), at.y.min(work.bottom() - h - 16.0).max(work.y + 40.0), w, h)
}
