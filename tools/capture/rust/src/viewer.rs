//! 做完一张图以后给用户看的小窗：打码前看一遍要遮哪里，或者自己选图上的字。上面是图，下面几个按钮。

use std::{cell::RefCell, ops::Range, process::exit, rc::Rc};

use capture_win::{
    editor::Key,
    geo::{Point, Rect, pt, rect},
    marks::measure,
    pixels::Pixels,
    win::{aside, here, paint::{Canvas, ORANGE, Sheet, Surface, WHITE, gray, white}, see, screen_of, ui::{Event, Look, View, Win}},
    words::{Found, Line, found, joined, picked, said, whole},
};
use serde_json::Value;
use tool::{Problem, Result, give_up, say, tell};
use windows::{Win32::UI::WindowsAndMessaging::{IDC_ARROW, IDC_CROSS, IDC_IBEAM}, core::PCWSTR};

use crate::app::{copied, window_at};

const BAR: f64 = 48.0;
type Done = Box<dyn Fn(&Pixels, char) -> Result<()>>;
enum Job {
    /// 找到要遮的，正拖着的新一块，盖好以后存还是复制。
    Cover { found: Vec<Found>, new: Option<Rect>, done: Done },
    /// 认出来的字，和二维码里的；选中了哪些。
    Read { lines: Vec<Line>, codes: Vec<String>, some: Vec<(usize, Range<usize>)>, astray: bool },
}
struct Viewer {
    image: Pixels,
    job: Job,
    surface: Surface,
    sheet: Option<Sheet>,
    from: Option<Point>,
    pressing: Option<char>,
    mouse: Option<Point>,
}
fn show(image: Pixels, scale: f64, at: Option<Rect>, job: Job) -> Result<()> {
    let screen = at.and_then(screen_of).or_else(here).ok_or_else(|| Problem("screen".into()))?;
    let (k, room) = (screen.dpi, screen.work);
    let (w, h) = (image.w as f64 / scale * k, image.h as f64 / scale * k);
    let fit = (room.w * 0.85 / w).min((room.h * 0.8 - BAR * k) / h).min(1.0);
    let place = window_at(at, ((w * fit).max(400.0 * k), (h * fit).max(120.0 * k) + BAR * k));
    let title = title(&job);
    let me = Rc::new(RefCell::new(Viewer { image, job, surface: Surface::default(), sheet: None, from: None, pressing: None, mouse: None }));
    let win = Win::open(me, &title, place, Look { framed: true, top: true, ..Look::default() }).ok_or_else(|| Problem::new("无法打开窗口", "Couldn’t open a window"))?;
    win.focus();
    Ok(())
}
/// 找出邮箱、电话、卡号、密钥、二维码和脸，用户看过再盖。原图一直只在内存里，盖好的才写出去。
pub fn redact(image: Pixels, scale: f64, at: Option<Rect>, faces: bool, done: impl Fn(&Pixels, char) -> Result<()> + 'static) -> Result<()> {
    // 出错就说，不当成“没有发现”
    let (image, all) = aside(move || { let all = see::all(&image).and_then(|seen| Ok((seen, if faces { see::faces(&image)? } else { vec![] }))); (image, all) })?;
    let (seen, faces) = all.map_err(|p| Problem(format!("{}{}", say("无法检查这张图片：", "Couldn’t check this image: "), p.0)))?;
    let found = found(&seen.lines, &seen.codes.iter().map(|c| c.1).collect::<Vec<_>>(), &faces);
    show(image, scale, at, Job::Cover { found, new: None, done: Box::new(done) })
}
/// 图放在屏幕上，用户自己选字。
pub fn read(image: Pixels, scale: f64, at: Option<Rect>, astray: bool) -> Result<()> {
    let (image, seen) = aside(move || { let seen = see::all(&image); (image, seen) })?;
    let seen = seen?;
    let codes: Vec<String> = seen.codes.into_iter().map(|c| c.0).collect();
    if whole(&seen.lines, &codes).trim().is_empty() { copied("", astray) }
    show(image, scale, at, Job::Read { lines: seen.lines, codes, some: vec![], astray })
}
fn title(job: &Job) -> String {
    match job {
        Job::Read { .. } => say("拖动选择文字，按 Ctrl+C 复制", "Drag to select text, then press Ctrl+C"),
        Job::Cover { found, .. } => match found.iter().filter(|f| f.on).count() {
            0 => say("未找到敏感内容。拖动可手动遮盖", "Nothing sensitive found. Drag to cover something yourself"),
            n => say(format!("已遮盖 {n} 处，分享前请检查。点击可取消，拖动可添加"), format!("{n} covered. Check before you share. Click to uncover, drag to add")),
        },
    }
}
impl Viewer {
    /// 图放大了几倍，左上角在哪，点。
    fn fit(&self, win: Win) -> (f64, Point) {
        let ((w, h), k) = (win.inside(), win.dpi());
        let (w, h) = (f64::from(w) / k, (f64::from(h) / k - BAR).max(1.0));
        let s = (w / self.image.w as f64).min(h / self.image.h as f64);
        (s, pt((w - self.image.w as f64 * s) / 2.0, (h - self.image.h as f64 * s) / 2.0))
    }
    /// 窗口里的一点，在图上是第几个像素。
    fn dot(&self, win: Win, p: Point) -> Point {
        let (s, at) = self.fit(win);
        pt((p.x - at.x) / s, (p.y - at.y) / s)
    }
    /// 下面的按钮：什么键、写什么、在哪。最后一个最亮。
    fn buttons(&self, win: Win) -> Vec<(char, String, Rect)> {
        let ((w, h), k) = (win.inside(), win.dpi());
        let names = match &self.job {
            Job::Cover { .. } => vec![('s', say("保存", "Save")), ('c', say("复制", "Copy"))],
            Job::Read { some, .. } => vec![('j', say("合并为段落并复制", "Copy as paragraphs")), ('a', if some.is_empty() { say("复制全部", "Copy all") } else { say("复制所选内容", "Copy selection") })],
        };
        let mut x = f64::from(w) / k - 12.0;
        let mut out: Vec<_> = names.into_iter().rev().map(|(key, name)| {
            let wide = measure(&name, 13.0, true).w + 28.0;
            x -= wide + 8.0;
            (key, name, rect(x + 8.0, f64::from(h) / k - BAR + 9.0, wide, 30.0))
        }).collect();
        out.reverse();
        out
    }
    fn press(&mut self, key: char) -> Result<()> {
        match &self.job {
            Job::Cover { found, done, .. } => {
                // 实心盖住，原来的像素不在新图里了
                let mut out = self.image.clone();
                for one in found.iter().filter(|f| f.on) { out.fill(one.frame, [0; 3]) }
                done(&out, key)
            }
            Job::Read { lines, codes, some, astray } => {
                let text = if some.is_empty() || key == 'j' { whole(lines, codes) } else { said(lines, some) };
                copied(&if key == 'j' { joined(&text) } else { text }, *astray)
            }
        }
    }
    fn paint(&mut self, win: Win) {
        let ((s, at), buttons, ((w, h), k)) = (self.fit(win), self.buttons(win), (win.inside(), win.dpi()));
        let Viewer { image, job, surface, sheet, mouse, .. } = self;
        let place = rect(at.x, at.y, image.w as f64 * s, image.h as f64 * s);
        let shown = |b: Rect| b.times(s).shift(at.x, at.y);
        surface.paint(win.hwnd(), (w, h), k, |on: &mut Canvas, fresh| {
            on.clear(gray(0.13, 1.0));
            if fresh || sheet.is_none() { *sheet = Sheet::new(on, image).ok() }
            if let Some(sheet) = sheet { sheet.draw(on, place, true) }
            match job {
                Job::Cover { found, new, .. } => {
                    for one in found.iter() { if one.on { on.fill(shown(one.frame), gray(0.0, 1.0)) } else { on.dashed(shown(one.frame), 2.0, ORANGE) } }
                    if let Some(new) = new { on.fill(shown(*new), gray(0.0, 0.6)) }
                }
                Job::Read { lines, some, .. } => {
                    for (n, part) in some.iter() { on.fill(shown(lines[*n].place(part.clone())), [0.0, 0.48, 1.0, 0.35]) }
                }
            }
            let last = buttons.len() - 1;
            for (n, (_, name, b)) in buttons.iter().enumerate() {
                let over = mouse.is_some_and(|p| b.has(p));
                on.round(*b, 7.0, if n == last { gray(if over { 0.88 } else { 1.0 }, 1.0) } else { white(if over { 0.24 } else { 0.14 }) });
                on.centered(name, *b, 13.0, true, if n == last { gray(0.0, 1.0) } else { WHITE });
            }
        });
    }
}
impl View for Viewer {
    fn event(&mut self, me: Win, e: Event) {
        let all = self.image.all();
        match e {
            Event::Paint => return self.paint(me),
            Event::Size => {}
            Event::Move(p, _) => {
                self.mouse = Some(p);
                if let Some(from) = self.from {
                    let to = self.dot(me, p);
                    match &mut self.job {
                        Job::Cover { new, .. } => *new = Some(Rect::of(from, to).cut(all)),
                        Job::Read { lines, some, .. } => *some = picked(lines, from, to),
                    }
                }
            }
            Event::Leave => self.mouse = None,
            Event::Down(p, ..) => {
                self.pressing = self.buttons(me).into_iter().find(|b| b.2.has(p)).map(|b| b.0);
                if self.pressing.is_none() { self.from = Some(self.dot(me, p)) }
            }
            Event::Up(p, _) => {
                if let Some(key) = self.pressing.take() {
                    if self.buttons(me).iter().any(|b| b.0 == key && b.2.has(p)) { if let Err(problem) = self.press(key) { give_up(&problem) } }
                    return;
                }
                let (Some(from), to) = (self.from.take(), self.dot(me, p)) else { return };
                let still = from.far(to) * self.fit(me).0 < 4.0;
                match &mut self.job {
                    Job::Cover { found, new, .. } => {
                        *new = None;
                        if !still { found.push(Found { frame: Rect::of(from, to).cut(all), kind: "mine", on: true }) }
                        else if let Some(n) = found.iter().rposition(|f| f.frame.has(to)) { if found[n].kind == "mine" { found.remove(n); } else { found[n].on = !found[n].on } }
                        me.title(&title(&self.job));
                    }
                    Job::Read { some, .. } => if still { some.clear() },
                }
            }
            Event::Key(Key::Esc, _) | Event::Close => { tell(&Value::Null); exit(0) }
            Event::Key(Key::Char('c'), mods) if mods.ctrl => { let key = if matches!(self.job, Job::Cover { .. }) { 'c' } else { 'a' }; if let Err(problem) = self.press(key) { give_up(&problem) } }
            Event::Key(Key::Char('s'), mods) if mods.ctrl && matches!(self.job, Job::Cover { .. }) => if let Err(problem) = self.press('s') { give_up(&problem) },
            Event::Key(Key::Char('a'), mods) if mods.ctrl => if let Job::Read { lines, some, .. } = &mut self.job { *some = lines.iter().enumerate().map(|(n, l)| (n, 0..l.chars.len())).collect() },
            _ => return,
        }
        me.redraw();
    }
    fn cursor(&self, me: Win) -> PCWSTR {
        if self.mouse.is_some_and(|p| self.buttons(me).iter().any(|b| b.2.has(p))) { IDC_ARROW } else if matches!(self.job, Job::Cover { .. }) { IDC_CROSS } else { IDC_IBEAM }
    }
}
