use std::{cell::RefCell, env, fs, path::{Path, PathBuf}, process::exit, rc::Rc, time::{SystemTime, UNIX_EPOCH}};

use capture_win::{
    editor::{Key, Mods},
    geo::{Point, Rect, hold, pt, rect},
    notes::{Note, forget, ink_in},
    pixels::{self, Pixels},
    shots::{Shelf, unique},
    win::{self, board, here, monitors, mouse, paint::{WHITE, gray, ink_card, sheet, word_card}, ui::{self, Event, Look, View, Win, after}},
};
use serde_json::{Value, json};
use tool::{Problem, Result, data_folder, give_up, say, tell};
use windows::{Win32::UI::WindowsAndMessaging::{IDC_HAND, IDC_SIZEALL}, core::PCWSTR};

/// 小块多大，点。
const BLOCK: f64 = 60.0;
fn folder() -> PathBuf {
    data_folder().join("pins")
}
fn file(id: &str) -> PathBuf {
    folder().join(format!("{id}.png"))
}
fn load() -> Result<Vec<Note>> {
    match fs::read(folder().join("list.json")) { Ok(d) => Ok(serde_json::from_slice(&d)?), Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]), Err(e) => Err(e.into()) }
}
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as i64)
}
pub fn main() {
    if env::args().nth(1).as_deref() != Some("stay") { tool::once(&[("count", |_| Ok(json!(load()?.iter().filter(|n| n.closed.is_none()).count())))]) }
    win::start();
    ui::run(|| {
        let notes = fs::create_dir_all(folder()).map_err(Problem::from).and_then(|()| load()).unwrap_or_else(|p| give_up(&Problem(format!("{}{}", say("无法读取贴图列表：", "Couldn’t read the list of pins: "), p.0))));
        let all = Rc::new(RefCell::new(Pins { notes, pins: vec![], shelf: Shelf::default(), changed: 0 }));
        PINS.with_borrow_mut(|p| *p = Some(all.clone()));
        for id in all.borrow().notes.iter().filter(|n| n.closed.is_none()).map(|n| n.id.clone()).collect::<Vec<_>>() { all.borrow_mut().show(&id) }
        ui::listen(hear, || { if let Some(all) = PINS.with_borrow(Clone::clone) && let Ok(all) = all.try_borrow() { all.save() } exit(0) });
        leave_soon();
    })
}
thread_local!(static PINS: RefCell<Option<Rc<RefCell<Pins>>>> = const { RefCell::new(None) });
fn with(job: impl FnOnce(&mut Pins) + 'static) {
    let Some(all) = PINS.with_borrow(Clone::clone) else { return };
    if let Ok(mut all) = all.try_borrow_mut() { return job(&mut all) }
    after(50, move || with(job));
}
fn hear(m: Value) {
    with(move |all| {
        if let Err(problem) = all.told(&m) { tell(&json!({ "problem": problem.0 })) }
        if all.pins.is_empty() { leave_soon() }
    });
}
/// 一张都没有了，过几秒退出；这几秒里又贴了就留下。
fn leave_soon() {
    after(5000, || with(|all| if all.pins.is_empty() { exit(0) }));
}

struct Pin {
    id: String,
    win: Win,
    image: Pixels,
    /// 图原来在屏幕上多大，像素。
    full: (f64, f64),
    /// 鼠标穿过时，角上留一个能点的小点，点了就恢复。
    dot: Option<Win>,
    /// 鼠标停在上面，角上才有叉。
    aimed: bool,
    from: Option<Point>,
    hidden: bool,
}
struct Pins {
    notes: Vec<Note>,
    pins: Vec<Pin>,
    shelf: Shelf,
    changed: usize,
}
impl Pins {
    fn save(&self) {
        let place = folder().join("list.json");
        let part = place.with_extension("part");
        let done = serde_json::to_vec(&self.notes).map_err(Problem::from).and_then(|d| Ok(fs::write(&part, d).and_then(|()| fs::rename(&part, &place))?));
        if let Err(problem) = done { tell(&json!({ "problem": problem.0 })) }
    }
    /// 拖着、滚着的时候不每一下都写。
    fn later(&mut self) {
        self.changed += 1;
        let mine = self.changed;
        after(500, move || with(move |all| if all.changed == mine { all.save() }));
    }
    fn told(&mut self, m: &Value) -> Result<()> {
        match m["do"].as_str().unwrap_or("") {
            "file" => {
                let Some(path) = m["file"].as_str().map(Path::new) else { return Ok(()) };
                let (image, scale) = pixels::open(path)?;
                let at: Vec<f64> = m["at"].as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
                self.add(image, scale, (at.len() == 4).then(|| pt(at[0], at[1])), m["instead"].as_str())?;
                // 只为交过来写的临时图，自己存好一份就不要了
                if m["temporary"] == true { self.shelf.drop_pass(path) }
            }
            "clipboard" => {
                let nothing = || Problem::new("剪贴板中没有图片或文字", "There’s no image or text on the clipboard");
                let (image, scale) = match board::held() {
                    board::Held::File(path) => pixels::open(&path).map_err(|_| nothing())?,
                    board::Held::Image(image) => (image, here().map_or(1.0, |s| s.dpi)),
                    board::Held::Text(text) => (ink_in(&text).map_or_else(|| word_card(&text), ink_card)?, 2.0),
                    board::Held::Nothing => return Err(nothing()),
                };
                self.add(image, scale, None, None)?;
            }
            "back" => {
                let last = self.notes.iter_mut().filter(|n| n.closed.is_some()).max_by_key(|n| n.closed).ok_or_else(|| Problem::new("没有已关闭的贴图", "No closed pins"))?;
                last.closed = None;
                if last.full.is_some() { last.fold(pt(0.0, 0.0), 0.0) } // 找回来的不要是小块
                let id = last.id.clone();
                self.save();
                self.show(&id);
            }
            "click" => for n in 0..self.pins.len() { self.pass(n, false) },
            "hide" => {
                let any = self.pins.iter().any(|p| !p.hidden);
                for pin in &mut self.pins {
                    pin.hidden = any;
                    for win in [Some(pin.win), pin.dot].into_iter().flatten() { if any { win.hide() } else { win.show() } }
                }
            }
            _ => {}
        }
        Ok(())
    }
    /// `at` 是截下来时在屏幕上的位置；没有就放在鼠标旁边。`instead` 是标注完要换掉的那张，放在它现在的地方。
    fn add(&mut self, image: Pixels, scale: f64, at: Option<Point>, instead: Option<&str>) -> Result<()> {
        let id = unique();
        fs::write(file(&id), image.png(scale)?)?;
        let screen = at.and_then(|p| monitors().into_iter().find(|m| m.all.has(p))).or_else(here).ok_or_else(|| Problem("screen".into()))?;
        let (w, h) = (image.w as f64 / scale * screen.dpi, image.h as f64 / scale * screen.dpi);
        let mut place = at.map_or_else(|| {
            let (room, p) = (screen.work, mouse());
            let fit = (room.w * 0.6 / w).min(room.h * 0.6 / h).min(1.0);
            rect(hold(p.x - w * fit / 2.0, room.x, room.right() - w * fit), hold(p.y - h * fit / 2.0, room.y, room.bottom() - h * fit), w * fit, h * fit)
        }, |p| rect(p.x, p.y, w, h));
        if let Some(old) = instead.and_then(|i| self.notes.iter().find(|n| n.id == i && n.closed.is_none())) {
            place = old.full.map_or(old.frame(), |[x, y, w, h]| rect(x, y, w, h));
            if let Some(n) = self.pins.iter().position(|p| Some(p.id.as_str()) == instead) { self.dismiss(n) }
        }
        self.notes.push(Note::new(id.clone(), place));
        self.save();
        self.show(&id);
        Ok(())
    }
    fn show(&mut self, id: &str) {
        let (Some(n), Ok((image, scale))) = (self.notes.iter().position(|n| n.id == id), pixels::open(&file(id))) else { return };
        let screens = monitors();
        // 那块屏幕拔掉了，就放回看得见的地方
        if !screens.iter().any(|m| m.all.inset(20.0, 20.0).meets(self.notes[n].frame())) && let Some(screen) = here() {
            let f = self.notes[n].frame();
            self.notes[n].set(rect(screen.work.mid().x - f.w / 2.0, screen.work.mid().y - f.h / 2.0, f.w, f.h));
        }
        let Some(all) = PINS.with_borrow(Clone::clone) else { return };
        let Some(win) = Win::open(all, &say("贴图", "Pinned image"), rect(0.0, 0.0, 1.0, 1.0), Look { layered: true, top: true, ..Look::default() }) else { return };
        let k = win::screen_of(self.notes[n].frame()).map_or(1.0, |s| s.dpi);
        let full = (image.w as f64 / scale * k, image.h as f64 / scale * k);
        self.pins.push(Pin { id: id.into(), win, image, full, dot: None, aimed: false, from: None, hidden: false });
        self.draw(self.pins.len() - 1);
        win.show();
    }
    fn note(&self, n: usize) -> Option<usize> {
        self.notes.iter().position(|one| one.id == self.pins[n].id)
    }
    /// 叉在哪，像素，从这张图的左上角起。
    fn cross(f: Rect, k: f64) -> Rect {
        rect(f.w - 24.0 * k, 6.0 * k, 18.0 * k, 18.0 * k)
    }
    fn draw(&self, n: usize) {
        let (Some(note), pin) = (self.note(n).map(|n| &self.notes[n]), &self.pins[n]) else { return };
        let (f, small) = (note.frame(), note.full.is_some());
        let k = win::screen_of(f).map_or(1.0, |s| s.dpi);
        let all = rect(0.0, 0.0, f.w.round().max(1.0), f.h.round().max(1.0));
        let round = if small { 12.0 } else { 4.0 } * k;
        let image = sheet(all.w as usize, all.h as usize, 1.0, None, |on| {
            on.masked(all, Some(round), 1.0, || {
                // 小块里放满中间那部分
                let by = if small { (all.w / pin.full.0).max(all.h / pin.full.1) } else { 1.0 };
                let to = if small { rect(all.mid().x - pin.full.0 * by / 2.0, all.mid().y - pin.full.1 * by / 2.0, pin.full.0 * by, pin.full.1 * by) } else { all };
                on.image(&pin.image.resized((to.w as usize).min(pin.image.w), (to.h as usize).min(pin.image.h), image::imageops::FilterType::Triangle), to, true);
            });
            on.ring(all.inset(0.5, 0.5), round, 1.0, gray(0.0, 0.2));
            if !pin.aimed { return }
            let c = Pins::cross(f, k);
            on.disc(c, gray(0.1, 0.8));
            let arm = c.inset(5.5 * k, 5.5 * k);
            on.line(arm.at(), pt(arm.right(), arm.bottom()), 1.5 * k, WHITE);
            on.line(pt(arm.x, arm.bottom()), pt(arm.right(), arm.y), 1.5 * k, WHITE);
        });
        if let Ok(image) = image { pin.win.layer(&image, f.at(), note.alpha) }
        if let Some(dot) = pin.dot { Pins::draw_dot(dot, f, k) }
    }
    fn draw_dot(dot: Win, f: Rect, k: f64) {
        let side = 22.0;
        if let Ok(image) = sheet((side * k) as usize, (side * k) as usize, k, None, |on| {
            on.disc(rect(1.0, 1.0, side - 2.0, side - 2.0), gray(0.1, 0.8));
            on.icon("hand", pt(side / 2.0, side / 2.0), 11.0, WHITE);
        }) { dot.layer(&image, pt(f.right() - 26.0 * k, f.y + 4.0 * k), 1.0) }
    }
    fn change(&mut self, n: usize, job: impl FnOnce(&mut Note, (f64, f64))) {
        let (Some(at), full) = (self.note(n), self.pins[n].full) else { return };
        job(&mut self.notes[at], full);
        self.draw(n);
        self.later();
    }
    fn dismiss(&mut self, n: usize) {
        let pin = self.pins.remove(n);
        for win in [Some(pin.win), pin.dot].into_iter().flatten() { win.close() }
        if let Some(note) = self.notes.iter_mut().find(|one| one.id == pin.id) { note.closed = Some(now()) }
        for id in forget(&mut self.notes) { let _ = fs::remove_file(file(&id)); }
        self.save();
        leave_soon();
    }
    fn pass(&mut self, n: usize, on: bool) {
        let pin = &mut self.pins[n];
        pin.win.through(on);
        if let Some(dot) = pin.dot.take() { dot.close() }
        if on && let Some(all) = PINS.with_borrow(Clone::clone) {
            pin.aimed = false;
            pin.dot = Win::open(all, &say("恢复这张贴图的点击", "Make this pin clickable"), rect(0.0, 0.0, 1.0, 1.0), Look { layered: true, top: true, shy: true, ..Look::default() });
            self.draw(n);
            if let Some(dot) = self.pins[n].dot { dot.show() }
        }
    }
    fn turn(&mut self, n: usize, right: bool) -> Result<()> {
        let Some(at) = self.note(n).filter(|at| self.notes[*at].full.is_none()) else { return Ok(()) };
        let place = file(&self.pins[n].id);
        let scale = pixels::scale_of(&fs::read(&place)?);
        let turned = self.pins[n].image.turned(right);
        fs::write(&place, turned.png(scale)?)?;
        let pin = &mut self.pins[n];
        (pin.image, pin.full) = (turned, (pin.full.1, pin.full.0));
        // 绕着中心转
        let (m, f) = (self.notes[at].frame().mid(), self.notes[at].frame());
        self.notes[at].set(rect(m.x - f.h / 2.0, m.y - f.w / 2.0, f.h, f.w));
        self.draw(n);
        self.save();
        Ok(())
    }
    fn act(&mut self, n: usize, what: &str) -> Result<()> {
        let (id, place) = (self.pins[n].id.clone(), file(&self.pins[n].id));
        let block = BLOCK * self.pins[n].win.dpi();
        let middle = self.note(n).map_or(Point::default(), |at| self.notes[at].frame().mid());
        match what {
            "annotate" => tell(&json!({ "act": "a", "id": id, "file": place })),
            "read" => tell(&json!({ "act": "t", "id": id, "file": place })),
            "copy" => { board::image(&self.pins[n].image, pixels::scale_of(&fs::read(&place)?), None)?; tell(&json!({ "said": say("已复制", "Copied") })) }
            "store" => { self.shelf = Shelf::default(); self.shelf.keep(&self.pins[n].image, pixels::scale_of(&fs::read(&place)?), None)?; tell(&json!({ "said": say("已保存", "Saved") })) }
            "fold" => self.change(n, |note, _| note.fold(middle, block)),
            "actual" => self.change(n, |note, full| note.zoom(full.0 / note.frame().w, middle, full)),
            "left" => self.turn(n, false)?,
            "right" => self.turn(n, true)?,
            "half" => self.change(n, |note, _| note.alpha = if note.alpha < 0.9 { 1.0 } else { 0.5 }),
            "through" => { self.pass(n, true); tell(&json!({ "said": say("点击将穿过贴图。点击角上的圆点可恢复。", "Clicks now pass through. Click the dot in the corner to undo.") })) }
            "close" => self.dismiss(n),
            "all" => while !self.pins.is_empty() { self.dismiss(0) },
            _ => {}
        }
        Ok(())
    }
    fn menu(&mut self, n: usize) -> Option<&'static str> {
        let small = self.note(n).is_some_and(|at| self.notes[at].full.is_some());
        let all: Vec<(&'static str, String)> = [
            ("annotate", say("标注", "Annotate")), ("read", say("识别文字", "Read text")), ("copy", say("复制", "Copy")), ("store", say("保存", "Save")), ("fold", if small { say("还原", "Restore") } else { say("缩小为小块", "Shrink to a small tile") }), ("actual", say("实际大小", "Actual size")),
            ("left", say("向左旋转", "Rotate left")), ("right", say("向右旋转", "Rotate right")), ("half", say("半透明", "Half transparent")), ("through", say("允许点击穿过", "Let clicks pass through")), ("close", say("关闭", "Close")), ("all", say("全部关闭", "Close all")),
        ].into_iter().filter(|(what, _)| !small || !["actual", "left", "right"].contains(what)).collect();
        let picked = self.pins[n].win.menu(&all.iter().map(|(_, name)| (name.clone(), false, true)).collect::<Vec<_>>(), mouse())?;
        Some(all[picked].0)
    }
    fn key(&mut self, n: usize, key: Key, mods: Mods) -> Option<&'static str> {
        let step = if mods.shift { 10.0 } else { 1.0 };
        let middle = self.note(n).map_or(Point::default(), |at| self.notes[at].frame().mid());
        let mut nudge = |x: f64, y: f64| { self.change(n, |note, _| note.set(note.frame().shift(x * step, y * step))); None };
        if mods.ctrl { return match key { Key::Char('c') => Some("copy"), Key::Char('w') => Some("close"), Key::Char('s') => Some("store"), _ => None } }
        match key {
            Key::Esc | Key::Back | Key::Char('x') => Some("close"),
            Key::Space => Some("annotate"),
            Key::Char('1') => Some("left"),
            Key::Char('2') => Some("right"),
            Key::Char('0') => Some("actual"),
            Key::Char('c') => Some("copy"),
            Key::Left => nudge(-1.0, 0.0),
            Key::Right => nudge(1.0, 0.0),
            Key::Up => nudge(0.0, -1.0),
            Key::Down => nudge(0.0, 1.0),
            Key::Char('=') => { self.change(n, |note, full| note.zoom(1.1, middle, full)); None }
            Key::Char('-') => { self.change(n, |note, full| note.zoom(1.0 / 1.1, middle, full)); None }
            _ => None,
        }
    }
}
impl View for Pins {
    fn event(&mut self, me: Win, e: Event) {
        if let Some(n) = self.pins.iter().position(|p| p.dot == Some(me)) { if let Event::Up(..) = e { self.pass(n, false) } return }
        let Some(n) = self.pins.iter().position(|p| p.win == me) else { return };
        let what = match e {
            Event::Move(..) => {
                if let (Some(from), Some(at)) = (self.pins[n].from, self.note(n)) {
                    let (p, f) = (mouse(), self.notes[at].frame());
                    self.notes[at].set(rect(p.x - from.x, p.y - from.y, f.w, f.h));
                    me.place(self.notes[at].frame().round());
                } else if !self.pins[n].aimed { self.pins[n].aimed = true; self.draw(n) }
                None
            }
            Event::Leave => { self.pins[n].aimed = false; self.draw(n); None }
            Event::Down(p, _, clicks) => {
                let Some(f) = self.note(n).map(|at| self.notes[at].frame()) else { return };
                let k = win::screen_of(f).map_or(1.0, |s| s.dpi);
                let q = pt(p.x * me.dpi(), p.y * me.dpi());
                if Pins::cross(f, k).has(q) { Some("close") }
                else if clicks == 2 { self.pins[n].from = None; let at = mouse(); self.change(n, |note, _| note.fold(at, BLOCK * k)); None }
                else { let m = mouse(); self.pins[n].from = Some(pt(m.x - f.x, m.y - f.y)); me.focus(); None }
            }
            Event::Up(..) => { if self.pins[n].from.take().is_some() { self.draw(n); self.later() } None }
            Event::Wheel(_, _, down, mods) => {
                let at = mouse();
                if mods.alt { self.change(n, |note, _| note.alpha = hold(note.alpha + down / 12.0, 0.15, 1.0)) } else { self.change(n, |note, full| note.zoom((down / 12.0).exp(), at, full)) }
                None
            }
            Event::Right(_) => self.menu(n),
            Event::Key(key, mods) => self.key(n, key, mods),
            _ => None,
        };
        if let Some(what) = what && let Err(problem) = self.act(n, what) { tell(&json!({ "problem": problem.0 })) }
    }
    fn cursor(&self, me: Win) -> PCWSTR {
        if self.pins.iter().any(|p| p.dot == Some(me)) { IDC_HAND } else { IDC_SIZEALL }
    }
}
