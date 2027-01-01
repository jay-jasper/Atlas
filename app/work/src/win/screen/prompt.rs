//! 提词窗：贴在屏幕上边正中，念过的变淡，正在念的那行停在上面三分之一处。截屏录屏里没有它。
//! 跟读要在本机认字，Windows 上还没有，用户打开了就说一声，先匀速走。

use std::{rc::Rc, sync::atomic::AtomicU64, time::{Duration, Instant}};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Graphics::DirectWrite::*,
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::*},
    },
    core::{BOOL, w},
};

use super::{desk::*, ink::*, mic::{Level, Mic}};
use crate::{
    Done, Work,
    win::screen_rules::{Area, At, area, at, prompt::*},
};

const EDGE: f64 = 26.0;
const AMBER: u32 = 0xFFCC59;
const MINT: u32 = 0x6BDBC2;

/// 稿子里的一行（到换行为止）。
struct Para {
    start: usize,
    length: usize,
    y: f64,
    height: f64,
    /// 空行没有。
    words: Option<IDWriteTextLayout>,
    /// 折成几行。
    rows: usize,
}
#[derive(Default)]
struct Page {
    script: Script,
    all: Vec<Para>,
    line: f64,
}
impl Page {
    /// 照现在的宽度排。
    fn lay(&mut self, ink: &Ink, text: &str, o: &Options, width: f64) {
        self.line = o.size * o.gap;
        let units: Vec<u16> = text.encode_utf16().collect();
        let (mut start, mut y) = (0, 0.0);
        self.all.clear();
        for part in units.split(|unit| *unit == u16::from(b'\n')) {
            let empty = String::from_utf16_lossy(part).trim().is_empty();
            let words = if empty { None } else { ink.lay_units(part, o.size, 500, width) };
            let mut rows = 1;
            if let Some(words) = &words {
                let mut metrics = DWRITE_TEXT_METRICS::default();
                // SAFETY: 都是设刚建的这一份；范围照稿子自己的位置算
                unsafe {
                    _ = words.SetLineSpacing(DWRITE_LINE_SPACING_METHOD_UNIFORM, self.line as f32, (self.line / 2.0 + o.size * 0.36) as f32);
                    if o.center {
                        _ = words.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
                    }
                    for range in self.script.marks.iter().filter_map(|mark| ranged(*mark, start, part.len())) {
                        _ = words.SetFontSize((o.size * 0.62) as f32, range);
                    }
                    _ = words.GetMetrics(&mut metrics);
                }
                rows = metrics.lineCount.max(1) as usize;
            }
            // 空行只留一点缝，不然一屏看不到几句
            let height = if empty { self.line * 0.4 } else { rows as f64 * self.line };
            self.all.push(Para { start, length: part.len(), y, height, words, rows });
            (start, y) = (start + part.len() + 1, y + height);
        }
    }
    /// 这个字所在的那行：中间多高，字在行里走了几成。
    fn row(&self, offset: usize) -> (f64, f64) {
        let Some(one) = self.all.iter().rev().find(|one| one.start <= offset) else { return (0.0, 0.0) };
        let Some(words) = &one.words else { return (one.y + one.height / 2.0, 0.0) };
        let (x, top) = spot(words, offset - one.start, false);
        let row = (top / self.line + 0.01).floor().max(0.0);
        // 这一行从哪到哪
        let mut rows = vec![DWRITE_LINE_METRICS::default(); one.rows];
        // SAFETY: 往 `rows` 里写，个数照实给
        _ = unsafe { words.GetLineMetrics(Some(&mut rows), &mut 0) };
        let from: usize = rows.iter().take(row as usize).map(|one| one.length as usize).sum();
        let own = rows.get(row as usize).map_or(0, |one| one.length as usize);
        let (left, right) = (spot(words, from, false).0, spot(words, (from + own).saturating_sub(1), true).0);
        (one.y + (row + 0.5) * self.line, if right > left { ((x - left) / (right - left)).clamp(0.0, 1.0) } else { 0.0 })
    }
    fn end(&self) -> f64 {
        self.all.last().map_or(0.0, |one| one.y + one.height)
    }
    /// 稿子里这一点是哪个字。
    fn offset(&self, p: At) -> Option<usize> {
        if self.all.is_empty() || p.y < -self.line || p.y > self.end() + self.line {
            return None;
        }
        let one = self.all.iter().rev().find(|one| one.y <= p.y).unwrap_or(&self.all[0]);
        let Some(words) = &one.words else { return Some(one.start) };
        let (mut after, mut inside, mut hit) = (BOOL(0), BOOL(0), DWRITE_HIT_TEST_METRICS::default());
        // SAFETY: 往这三个里写
        _ = unsafe { words.HitTestPoint(p.x as f32, (p.y - one.y) as f32, &mut after, &mut inside, &mut hit) };
        Some(one.start + hit.textPosition as usize)
    }
}
fn ranged((from, to): (usize, usize), start: usize, length: usize) -> Option<DWRITE_TEXT_RANGE> {
    let (from, to) = (from.max(start), to.min(start + length));
    (from < to).then(|| DWRITE_TEXT_RANGE { startPosition: (from - start) as u32, length: (to - from) as u32 })
}
/// 第几个字的左边（`after` 是右边）在哪，和那一行的上边。
fn spot(words: &IDWriteTextLayout, n: usize, after: bool) -> (f64, f64) {
    let (mut x, mut y, mut hit) = (0.0, 0.0, DWRITE_HIT_TEST_METRICS::default());
    // SAFETY: 往这三个里写；超出去的位置系统会当成末尾
    _ = unsafe { words.HitTestTextPosition(n as u32, after, &mut x, &mut y, &mut hit) };
    (f64::from(x), f64::from(hit.top))
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Act {
    Back,
    Slower,
    Pause,
    Faster,
    Close,
    Settings,
    Dismiss,
}
/// 一个按钮，窗口不抢焦点，第一下点击就管用。
struct Button {
    act: Act,
    at: Area,
    /// 图标，或者写着字。
    icon: Option<char>,
    title: &'static str,
}

struct Prompt {
    pane: Pane,
    o: Options,
    text: String,
    page: Page,
    /// 念到第几个词，匀速走时有零头。
    at: f64,
    /// 稿子里哪个高度停在正在念的位置上。
    y: f64,
    hold: f64,
    going: bool,
    counting: Option<Instant>,
    /// 贴着屏幕上边。
    docked: bool,
    hovered: bool,
    over: Option<Act>,
    /// 用户的走法现在用不了，先照匀速走。
    fallen: bool,
    notice: Option<(String, bool)>,
    may: bool,
    mic: Option<Mic>,
    voice: Voice,
    level: Option<f64>,
    talking: bool,
    /// 按下的地方、上一次鼠标在哪（屏幕上）、拖开了没有。
    down: Option<(At, At, bool)>,
    dirty: bool,
}
impl Prompt {
    fn room(&self) -> Area {
        self.pane.room()
    }
    fn mode(&self) -> &str {
        if self.fallen { "even" } else { &self.o.mode }
    }
    fn lay(&mut self) {
        let width = (self.room().w - EDGE * 2.0).max(60.0);
        let ink = self.pane.ink.clone();
        self.page.lay(&ink, &self.text, &self.o, width);
        self.settle();
    }
    fn settle(&mut self) {
        (self.y, self.dirty) = (self.goal(), true);
    }
    fn put(&mut self) {
        let all = screens();
        if all.is_empty() {
            return;
        }
        let (to, docked, n) = home(&self.o, &all);
        self.docked = docked;
        self.pane.place(to, all[n].scale);
        self.lay();
    }
    /// 现在该停在哪个高度：跟着字在行里走，一直在动。
    fn goal(&self) -> f64 {
        let (y, part) = self.page.row(self.page.script.offset(self.at as usize));
        // 头一行和最后一行不用让出半行，不然小三角指着空的地方
        let (first, last) = (self.page.row(self.page.script.offset(0)).0, self.page.row(self.page.script.units).0);
        (y + (part - 0.5) * self.page.line).max(first).min(last.max(first))
    }
    /// 窗口里这一点是稿子的哪里。
    fn inside(&self, p: At) -> At {
        let room = self.room();
        at(if self.o.mirror { room.w - p.x } else { p.x } - EDGE, p.y - (room.h / 3.0 - self.y))
    }
    fn jump(&mut self, to: usize) {
        (self.at, self.hold, self.dirty) = (to.min(self.page.script.tokens.len()) as f64, 0.0, true);
    }
    fn run(&mut self, on: bool) {
        (self.counting, self.going, self.dirty) = (None, on, true);
        self.listen(None);
    }
    /// 开关麦克风。`work` 是还没要到时请工具去问。
    fn listen(&mut self, work: Option<&Work>) {
        if self.mode() == "follow" {
            self.fallen = true;
            self.notice = Some((words("Windows 上暂不支持跟读，目前匀速滚动", "Following your voice isn’t available on Windows yet. Scrolling steadily for now").into(), false));
        }
        self.dirty = true;
        if self.mode() == "even" || !self.going && self.counting.is_none() {
            (self.mic, self.level, self.talking) = (None, None, false);
        } else if !self.may {
            work.iter().for_each(|work| work.say(json!({ "ask": true })));
        } else if self.mic.is_none() {
            (self.mic, self.voice) = (Some(Mic::open(&self.o.mic)), Voice::new());
        }
    }
    fn failed(&mut self, code: &str) {
        let denied = code == "denied:microphone";
        let why = if denied { words("没有麦克风权限，将匀速滚动", "No microphone access. Scrolling steadily") } else { words("没有找到麦克风，目前匀速滚动", "No microphone found. Scrolling steadily for now") };
        (self.fallen, self.notice) = (true, Some((why.into(), denied)));
        self.listen(None);
    }
    fn faster(&mut self, by: f64, work: &Work) {
        self.o.pace = ((self.o.pace * by * 100.0).round() / 100.0).clamp(0.4, 2.5);
        work.say(json!({ "pace": self.o.pace }));
        self.dirty = true;
    }
    fn act(&mut self, act: Act, work: &Work) {
        match act {
            Act::Pause if self.counting.is_some() => self.run(true),
            Act::Pause => {
                if !self.going && self.at as usize >= self.page.script.tokens.len() {
                    self.jump(0);
                }
                self.run(!self.going);
                self.listen(Some(work));
            }
            Act::Faster => self.faster(1.1, work),
            Act::Slower => self.faster(1.0 / 1.1, work),
            // 从念的那行往上三行，落在那行的第一个字
            Act::Back => {
                let y = self.page.row(self.page.script.offset(self.at as usize)).0 - self.page.line * 3.0;
                self.jump(self.page.offset(at(0.0, y)).map_or(0, |n| self.page.script.token(n)));
            }
            Act::Dismiss => (self.notice, self.dirty) = (None, true),
            // SAFETY: 都是写死的字
            Act::Settings => _ = unsafe { ShellExecuteW(None, w!("open"), w!("ms-settings:privacy-microphone"), None, None, SW_SHOWNORMAL) },
            Act::Close => {}
        }
    }
    fn take(&mut self, said: &Value, work: &Work) {
        self.may = said["mayListen"].as_bool().unwrap_or(self.may);
        match said["do"].as_str() {
            Some("pause") => return self.act(Act::Pause, work),
            Some("faster") => return self.act(Act::Faster, work),
            Some("slower") => return self.act(Act::Slower, work),
            Some("back") => return self.act(Act::Back, work),
            Some("follow") => {
                self.notice = Some((words("Windows 上暂不支持跟读", "Following your voice isn’t available on Windows yet").into(), false));
                self.dirty = true;
                return;
            }
            // 问过用户了
            Some("listen") => return self.listen(None),
            Some("refused") => return self.failed("denied:microphone"),
            _ => {}
        }
        let old = self.o.clone();
        self.o.take(said);
        if old.mode != self.o.mode || old.mic != self.o.mic {
            (self.fallen, self.notice, self.mic) = (false, None, None);
            self.listen(Some(work));
        }
        if old.docked != self.o.docked || old.place.is_none() && old.size != self.o.size { self.put() } else if (old.size, old.gap, old.center) != (self.o.size, self.o.gap, self.o.center) { self.lay() }
        self.dirty = true;
    }
    fn wheel(&mut self, notches: f64) {
        let (first, last) = (self.page.row(self.page.script.offset(0)).0, self.page.row(self.page.script.units).0);
        self.y = (self.y - notches * self.page.line).max(first).min(last.max(first));
        // 停在小三角指着的那行的第一个字
        if let Some(n) = self.page.offset(at(0.0, self.y)) {
            self.jump(self.page.script.token(n));
        }
        self.dirty = true;
    }

    // MARK: 按钮

    fn buttons(&self) -> Vec<Button> {
        let room = self.room();
        let row = |wanted: &[(Act, Option<char>, &'static str)], high: f64, gap: f64| {
            let mut x = room.w - 12.0;
            wanted.iter().rev().map(|(act, icon, title)| {
                let (w, h) = if icon.is_some() { (30.0, 30.0) } else { (self.pane.ink.measure(title, 12.0, 500).0.ceil() + 24.0, 26.0) };
                x -= w;
                let at = area(x, room.h - high + (high - h) / 2.0, w, h);
                x -= gap;
                Button { act: *act, at, icon: *icon, title }
            }).collect()
        };
        match &self.notice {
            Some((_, settings)) => {
                let all = [(Act::Settings, None, words("打开设置", "Open Settings")), (Act::Dismiss, Some('\u{E711}'), "")];
                row(&all[usize::from(!settings)..], self.high(), 6.0)
            }
            None if self.hovered => {
                let pause = if self.going || self.counting.is_some() { '\u{E769}' } else { '\u{E768}' };
                row(&[(Act::Back, Some('\u{E7A7}'), ""), (Act::Slower, Some('\u{E738}'), ""), (Act::Pause, Some(pause), ""), (Act::Faster, Some('\u{E710}'), ""), (Act::Close, Some('\u{E711}'), "")], 40.0, 2.0)
            }
            None => vec![],
        }
    }
    /// 底边那条有多高。
    fn high(&self) -> f64 {
        if self.notice.is_some() { 46.0 } else { 40.0 }
    }
    fn time(&self) -> String {
        let script = &self.page.script;
        let n = (self.at as usize).min(script.tokens.len());
        if n >= script.tokens.len() {
            return words("已读完", "The end").into();
        }
        let left = (script.left[n] / self.o.pace) as u64;
        let time = format!("{}:{:02}", left / 60, left % 60);
        let time = if chinese() { format!("剩余 {time}") } else { format!("{time} left") };
        if self.mode() == "voice" { format!("{}{time}", words("随声音滚动，", "Moves as you speak, ")) } else { time }
    }

    // MARK: 画

    fn draw(&mut self) {
        let buttons = self.buttons();
        let Prompt { pane, .. } = self;
        let ink = pane.ink.clone();
        // 画的时候窗口单独拿出来，别的只读
        let mut pane = std::mem::replace(pane, Pane::new(Window(Default::default()), &ink, false));
        pane.draw(None, |pen| self.paint(pen, &buttons));
        self.pane = pane;
        self.dirty = false;
    }
    fn paint(&self, pen: &Pen, buttons: &[Button]) {
        let r = pen.room;
        let corner = 18.0f64.min(r.h / 2.0);
        // 贴着上边时上面是直角，和屏幕边连成一块
        let shape = if self.docked { area(0.0, -corner, r.w, r.h + corner) } else { r };
        pen.round(shape, corner, black(self.o.back.max(1.0 / 255.0)));
        let third = r.h / 3.0;
        pen.turned(1.0, if self.o.mirror { r.w } else { 0.0 }, 0.0, self.o.mirror, || {
            self.words(pen, third - self.y);
            // 眼睛该看的那行，左边一个小三角
            // SAFETY: `sink` 正开着，点都是当场给的
            pen.path(at(9.0, third - 5.0), 0.0, true, white(0.45), |sink| unsafe {
                sink.AddLine(windows_numerics::Vector2 { X: 16.0, Y: third as f32 });
                sink.AddLine(windows_numerics::Vector2 { X: 9.0, Y: third as f32 + 5.0 });
            });
        });
        if let Some(until) = self.counting {
            let left = until.saturating_duration_since(Instant::now()).as_secs_f64().ceil().max(1.0);
            pen.center(pen.ink.lay(&format!("{left:.0}"), (r.h * 0.55).min(96.0), 700, 1000.0), r, white(1.0));
        }
        // 听着的时候右下角三根小柱跟着声音动，一眼知道没断
        if let Some(level) = self.level.filter(|_| buttons.is_empty()) {
            for (n, most) in [8.0, 13.0, 6.0].into_iter().enumerate() {
                let high = 3.0 + level * most;
                pen.round(area(r.w - 24.0 + n as f64 * 5.0, r.h - 14.0 - high / 2.0, 3.0, high), 1.5, rgb(MINT, 1.0));
            }
        }
        if !buttons.is_empty() {
            self.foot(pen, buttons, corner);
        }
    }
    fn words(&self, pen: &Pen, top: f64) {
        let (script, room) = (&self.page.script, pen.room);
        let read = script.offset(self.at as usize);
        for one in &self.page.all {
            let y = top + one.y;
            let Some(words) = one.words.as_ref().filter(|_| y < room.h && y + one.height > 0.0) else { continue };
            let paint = |range: Option<DWRITE_TEXT_RANGE>, color: Color| if let (Some(range), Some(brush)) = (range, pen.brush(color)) {
                // SAFETY: 笔刷是给这个目标刚建的，画完这一幅会再换
                _ = unsafe { words.SetDrawingEffect(&brush, range) };
            };
            let split = read.clamp(one.start, one.start + one.length);
            paint(ranged((one.start, split), one.start, one.length), white(0.36));
            paint(ranged((split, one.start + one.length), one.start, one.length), white(1.0));
            for (from, to) in &script.marks {
                paint(ranged((*from, (*to).min(split)), one.start, one.length), rgb(AMBER, 0.4));
                paint(ranged(((*from).max(split), *to), one.start, one.length), rgb(AMBER, 1.0));
            }
            for row in 0..one.rows {
                // 露半行很难看，靠边的行淡进淡出
                let from = y + row as f64 * self.page.line;
                let middle = from + self.page.line / 2.0;
                let alpha = (middle.min(room.h - middle) / (self.page.line * 0.5) - 0.35).clamp(0.0, 1.0) * if self.counting.is_some() { 0.25 } else { 1.0 };
                if alpha > 0.0 {
                    pen.dimmed(area(0.0, from, room.w, self.page.line), alpha, || pen.put(words, at(EDGE, y), white(1.0)));
                }
            }
        }
    }
    /// 底边一条：左边一句话，右边几个按钮。底下垫一层，盖住后面的字。
    fn foot(&self, pen: &Pen, buttons: &[Button], corner: f64) {
        let (r, high) = (pen.room, self.high());
        // 两个下角跟着窗口圆
        pen.clip(area(0.0, r.h - high, r.w, high), || pen.round(area(0.0, r.h - high - corner, r.w, high + corner), corner, black(0.92)));
        let left = buttons.iter().map(|one| one.at.x).fold(r.w, f64::min);
        let room = area(18.0, r.h - high, left - 26.0, high);
        if room.w > 40.0 {
            let (text, alpha) = self.notice.as_ref().map_or_else(|| (self.time(), 0.75), |(text, _)| (text.clone(), 0.95));
            pen.text(&text, 12.0, 500, white(alpha), room, Side::Left);
        }
        for one in buttons {
            let hot = self.over == Some(one.act);
            let strong = one.icon.is_none();
            let back = if strong { white(if hot { 0.85 } else { 1.0 }) } else { white(if hot { 0.22 } else { 0.0 }) };
            pen.round(one.at, one.at.h / 2.0, back);
            let words = one.icon.map_or_else(|| pen.ink.lay(one.title, 12.0, 500, 1000.0), |icon| pen.ink.icon(icon, 13.0));
            pen.center(words, one.at, if strong { black(1.0) } else { white(1.0) });
        }
    }

    // MARK: 鼠标

    fn point(&mut self, p: At) {
        let over = self.buttons().iter().find(|one| one.at.contains(p)).map(|one| one.act);
        self.dirty |= !self.hovered || over != self.over;
        (self.hovered, self.over) = (true, over);
        let held = grip(p, self.room().w, self.room().h);
        self.pane.window.point(match (over, held.x, held.y) {
            (None, 0, 1) => IDC_SIZENS,
            (None, 1, 1) => IDC_SIZENWSE,
            (None, -1, 1) => IDC_SIZENESW,
            (None, 1 | -1, _) => IDC_SIZEWE,
            _ => IDC_ARROW,
        });
    }
    fn drag(&mut self) {
        let Some((from, last, dragging)) = self.down else { return };
        let (now, held) = (mouse(), grip(from, self.room().w, self.room().h));
        if !dragging && now.far(last) < 4.0 * self.pane.scale && held == Grip::default() {
            return;
        }
        // 改大小时按下的点会跟着边走，留着按哪条边
        let from = at(if held.x > 0 { self.room().w - 1.0 } else { from.x }, if held.y > 0 { self.room().h - 1.0 } else { from.y });
        if held == Grip::default() {
            self.docked = false;
        }
        let old = self.pane.at;
        let on = screen_at(now);
        let to = pulled(old, held, at(now.x - last.x, now.y - last.y), self.docked, &on);
        // 拖到缩放不一样的屏上，看起来还是一样大
        let grown = on.scale / self.pane.scale;
        let to = if held == Grip::default() { area(to.x, to.y, (to.w * grown).round(), (to.h * grown).round()) } else { area(to.x.round(), to.y.round(), to.w.round(), to.h.round()) };
        self.pane.place(to, if held == Grip::default() { on.scale } else { self.pane.scale });
        if (to.w, to.h) != (old.w, old.h) {
            self.lay();
        }
        // 贴着时两边一起变，每次拖动后边的位置都变了，按新的窗口重新算按在哪
        let from = at(if held.x > 0 { self.room().w - 1.0 } else { from.x }, if held.y > 0 { self.room().h - 1.0 } else { from.y });
        (self.down, self.dirty) = (Some((from, now, true)), true);
    }
    fn up(&mut self, p: At, work: &Work) {
        let Some((from, _, dragging)) = self.down.take() else { return };
        if !dragging {
            if let Some(n) = self.page.offset(self.inside(p)) {
                self.jump(self.page.script.token(n));
            }
            return;
        }
        if grip(from, self.room().w, self.room().h) == Grip::default() {
            let (to, docked) = settled(self.pane.at, &screens());
            self.docked = docked;
            self.pane.place(to, self.pane.scale);
        }
        let (own, s) = (self.pane.at, self.pane.scale);
        let place = [own.middle().x, own.y, own.w / s, own.h / s];
        (self.o.place, self.o.docked, self.dirty) = (Some(place), self.docked, true);
        work.say(json!({ "place": place, "docked": self.docked }));
    }

    // MARK: 走

    /// 过了 `gone` 秒。返回还在不在动。
    fn step(&mut self, gone: f64) -> bool {
        if self.counting.is_some_and(|at| at <= Instant::now()) {
            self.run(true);
        }
        let mut heard = vec![];
        if let Some(mic) = &self.mic {
            heard.extend(mic.levels.try_iter());
        }
        for one in heard {
            match one {
                Level::Loud(db, seconds) => {
                    self.voice.hear(db, seconds);
                    self.level = Some(((db + 55.0) / 40.0).clamp(0.0, 1.0));
                    (self.talking, self.dirty) = (self.voice.speaking(), true);
                }
                Level::Failed(code) => self.failed(&code),
            }
        }
        let walking = self.going && (self.mode() == "even" || self.mode() == "voice" && self.talking);
        if walking {
            let was = self.at as usize;
            self.at = self.page.script.advance(self.at, gone, self.o.pace, &mut self.hold);
            self.dirty |= self.at as usize != was;
            if self.at as usize >= self.page.script.tokens.len() {
                self.run(false); // 念完停在最后，不自己关
            }
        }
        let to = self.goal();
        if (to - self.y).abs() > 0.05 {
            self.y += (to - self.y) * (1.0 - (-gone * 7.0).exp());
            self.dirty = true;
        }
        self.dirty |= self.counting.is_some();
        walking || (to - self.y).abs() > 0.3
    }
}

pub fn open(data: &Value, work: &Work) -> Done {
    // 一个工具单独一个程序，所以这里只有一份：再开就换稿子，旧的那件算做完
    static ONE: AtomicU64 = AtomicU64::new(0);
    let turn = Turn::take(&ONE);
    let _stage = Stage::open(data);
    let ink: Rc<Ink> = Ink::new()?;
    let pane = Pane::new(Window::open(How { hidden: Hidden::Secret, ..How::default() }, "Atlas Prompter")?, &ink, false);
    let text = data["text"].as_str().unwrap_or_default().replace("\r\n", "\n");
    let mut o = Options::default();
    o.take(&data["now"]);
    let mut me = Prompt {
        pane, o, page: Page { script: Script::new(&text), ..Page::default() }, text, at: 0.0, y: 0.0, hold: 0.0, going: false, counting: None, docked: true, hovered: false, over: None, fallen: false,
        notice: None, may: data["now"]["mayListen"] == true, mic: None, voice: Voice::new(), level: None, talking: false, down: None, dirty: true,
    };
    me.at = me.page.script.token(data["at"].as_u64().unwrap_or(0) as usize) as f64;
    me.put();
    if me.o.count { me.counting = Some(Instant::now() + Duration::from_secs(3)) } else { me.going = true }
    // 麦克风要准备一会儿，倒数的时候就开始
    me.listen(Some(work));
    let (mut before, mut moving) = (Instant::now(), true);
    while !work.stopped() && !turn.lost() {
        for said in work.told() {
            me.take(&said, work);
        }
        for (window, said) in pump(if moving || me.counting.is_some() || me.mic.is_some() { FRAME } else { IDLE }) {
            if window != me.pane.window.0 {
                continue;
            }
            match said {
                Said::Move(p) => {
                    if me.down.is_some() { me.drag() } else { me.point(me.pane.inside(p)) }
                }
                Said::Leave if me.down.is_none() => (me.hovered, me.over, me.dirty) = (false, None, true),
                Said::Down { p, right: false, .. } => {
                    let p = me.pane.inside(p);
                    if !me.buttons().iter().any(|one| one.at.contains(p)) {
                        me.down = Some((p, mouse(), false));
                    }
                }
                Said::Up { p, right: false } => {
                    let p = me.pane.inside(p);
                    let hit = me.buttons().iter().find(|one| one.at.contains(p)).map(|one| one.act).filter(|_| me.down.is_none());
                    match hit {
                        Some(Act::Close) => return Ok(json!(null)),
                        Some(act) => me.act(act, work),
                        None => me.up(p, work),
                    }
                }
                Said::Wheel(by) => me.wheel(by),
                Said::Screens => me.put(),
                Said::Paint => me.dirty = true,
                Said::Close => return Ok(json!(null)),
                _ => {}
            }
        }
        let gone = before.elapsed().as_secs_f64().min(0.1);
        before = Instant::now();
        moving = me.step(gone);
        if me.dirty {
            me.draw();
        }
    }
    Ok(json!(null))
}
