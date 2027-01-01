//! 框一块、就地标注、按一个字母决定去向。截图用它，改已有的图片也用它。
//! 这里只有样子和规则：鼠标、键盘进来，状态变了，要外面做的事放进 `acts`。画在 `win/face.rs`，所以这份在 Mac 上也能测。

use std::{collections::HashMap, sync::Arc};

use tool::say;

use crate::{
    bar::{self, Button, More},
    geo::{Point, Rect, Size, bar_places, hold, locked, pt, rect, size},
    marks::{INKS, Kind, Layers, Mark, settled},
    pixels::{Ink, Pixels},
};

/// 按着的修饰键。`ctrl` 是 Mac 上的 ⌘。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Mods {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Key { Esc, Enter, Tab, Back, Delete, Space, Left, Right, Up, Down, PageUp, PageDown, Home, End, Char(char) }

/// 要外面做的。
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    /// 去这里：`compose` 拿成品。
    Finish(char),
    /// 画了东西却没选去处就关掉：存成草稿，不能丢。
    Draft,
    Cancel,
    Color(String),
    Later,
    Record,
    /// 单独拍一个窗口，拍到了叫 `grabbed`。
    Grab(isize),
    /// 这一点上有哪些界面元素，整个桌面的像素；问到了叫 `probed`。
    Probe(Point, isize),
    /// 图里别处还有没有这一块里的字，按图的像素；找到了叫 `echoed`。
    Twins(Rect),
    /// 把鼠标挪到这里，整个桌面的像素。
    Warp(Point),
    /// 键盘给第几块屏幕。
    Focus(usize),
    SavePens,
}

/// 几块屏幕共用的：能去哪、先定好的去处、记着的颜色粗细。
#[derive(Default)]
pub struct Shared {
    pub allow: String,
    /// 单独的命令先定好的去向：框完直接去，不出工具条。
    pub preset: Option<char>,
    /// 框完松手就复制；松手时按着 Alt 才停下来标注。
    pub quick: bool,
    /// 放大镜下面说一句能按什么，见过几次就不再给。
    pub hint: String,
    /// 被别的窗口压着的，点它时自动单独拍。
    pub covered: Vec<isize>,
    /// 点窗口就单独拍那个窗口。
    pub single: bool,
    /// 以前框过的地方，新的在前，整个桌面的像素。
    pub regions: Vec<Rect>,
    /// 换到第几块了。
    pub turn: Option<usize>,
    /// 还没框的时候能先挑别的做法。
    pub modes: bool,
    /// 下面那条放不放；能不能录屏；能不能找同样的字。
    pub strip: bool,
    pub record: bool,
    pub twins: bool,
    /// 工具条上直接摆出来的标注和去处。
    pub tools: String,
    pub front: String,
    /// 每样工具上次的颜色、粗细、垫不垫底。
    pub pens: HashMap<String, Vec<usize>>,
    pub acts: Vec<Act>,
}
impl Shared {
    pub fn usual() -> Shared {
        Shared { allow: "cs".into(), tools: "31789".into(), front: "ps".into(), ..Shared::default() }
    }
    fn pen(&self, kind: Option<Kind>) -> (Ink, f64) {
        let first = match kind { Some(Kind::Light) => (2, 6), Some(Kind::Hide) => (5, 3), _ => (0, 3) };
        let last = kind.and_then(|k| self.pens.get(k.key())).filter(|p| p.len() >= 2 && p[0] < INKS.len() && (1..=20).contains(&p[1])).map_or(first, |p| (p[0], p[1]));
        (INKS[last.0], last.1 as f64)
    }
    fn plate(&self) -> bool {
        self.pens.get(Kind::Text.key()).is_some_and(|p| p.len() > 2)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Drag { New(Point), Move(Point), Edge(usize), Draw, Mark(Point, bool), End(usize) }

/// 正在打的字。`caret` 是光标前面有几个字。
#[derive(Clone, Debug)]
pub struct Typing {
    pub mark: Mark,
    pub caret: usize,
}
/// 尺寸条：正在填第几个、填了什么；比例摊开没有。
#[derive(Clone, Debug, Default)]
pub struct Sizes {
    pub field: Option<usize>,
    pub text: [String; 2],
    /// 刚点进去，再打就整个换掉。
    pub fresh: bool,
    pub wide: bool,
}
/// 交出去的：底图、一点几个像素、裁哪块、画什么。
pub struct Made {
    pub image: Arc<Pixels>,
    pub dots: f64,
    pub crop: Rect,
    pub marks: Vec<Mark>,
    pub baked: Vec<Mark>,
    pub loose: Vec<Mark>,
    /// 成品一点几个像素。
    pub scale: f64,
    /// 在整个桌面的哪里，像素。
    pub frame: Rect,
}
impl Made {
    /// `render` 是照一组标注画出成品。
    pub fn layers(&self, render: impl Fn(&[Mark]) -> tool::Result<Pixels>) -> tool::Result<Option<Layers>> {
        if self.loose.is_empty() { return Ok(None) }
        Ok(Some(Layers { base: render(&self.baked)?, marks: self.loose.clone(), scale: self.dots, corner: self.crop.at(), dress: None }))
    }
}

pub struct Editor {
    pub image: Arc<Pixels>,
    /// 图画在哪，一点几个像素。截屏时就是整块屏幕；改已有的图时能滚、能放大。
    pub place: Rect,
    pub scale: f64,
    first: f64,
    /// 界面有多大，点。
    pub bounds: Size,
    /// 这块屏幕的左上角在整个桌面的哪里，像素；和界面上一点是屏幕上几个像素。
    pub origin: Point,
    pub dpi: f64,
    /// 改已有的图。
    pub whole: bool,
    /// 垫上背景以后是图的几倍大，留出地方；垫着的时候不压暗裁掉的。
    pub spread: Size,
    pub dressed: bool,
    zoomed: bool,
    top: Option<f64>,
    /// 能吸附的窗口，前面的在前。
    pub snaps: Vec<(Rect, isize)>,
    under: Option<(Rect, isize)>,
    pub alone: Option<Arc<Pixels>>,
    waiting: bool,
    after: Option<char>,
    ratio: Option<f64>,
    pub sizes: Sizes,
    pub chosen: Option<Rect>,
    pub marks: Vec<Mark>,
    past: Vec<Vec<Mark>>,
    undone: Vec<Vec<Mark>>,
    pub tool: Option<Kind>,
    pub color: Ink,
    pub width: f64,
    pub plate: bool,
    /// 正在画的，还没松手。
    pub active: Option<Mark>,
    pub picked: Option<usize>,
    /// 编辑窗口里换过背景。
    pub altered: bool,
    drag: Option<Drag>,
    pub mouse: Option<Point>,
    /// 放大镜看哪里：找位置和拖边的时候才有。
    pub looking: Option<Point>,
    fine: bool,
    chain: Vec<Rect>,
    level: usize,
    asking: Option<Point>,
    rolled: f64,
    rolling: Option<(Point, Mods, f64)>,
    /// 拖着框时按住空格，整块挪。
    holding: bool,
    pub typing: Option<Typing>,
    pub twins: Vec<Rect>,
    behind: Option<usize>,
    noting: Option<usize>,
    pub note: Option<String>,
    pub told: Option<String>,
    more: Option<More>,
    /// 工具条、尺寸条、下面那条，按钮都在 `buttons` 里。没有就是没显示。
    pub bar: Option<Rect>,
    pub size_bar: Option<Rect>,
    pub strip: Option<Rect>,
    pub buttons: Vec<Button>,
    pub hovered: Option<usize>,
    pressing: Option<String>,
    /// 下面那条离屏幕底多高，让开任务栏。只有鼠标所在的屏幕有。
    pub lift: Option<f64>,
}

impl Editor {
    pub fn new(image: Arc<Pixels>, place: Rect, scale: f64, bounds: Size, whole: bool) -> Editor {
        Editor {
            image, place, scale, first: scale, bounds, origin: Point::default(), dpi: scale, whole, spread: size(1.0, 1.0), dressed: false, zoomed: false, top: None, snaps: vec![], under: None, alone: None, waiting: false, after: None,
            ratio: None, sizes: Sizes::default(), chosen: whole.then_some(place), marks: vec![], past: vec![], undone: vec![], tool: None, color: INKS[0], width: 3.0, plate: false, active: None, picked: None, altered: false, drag: None,
            mouse: None, looking: None, fine: false, chain: vec![], level: 0, asking: None, rolled: 0.0, rolling: None, holding: false, typing: None, twins: vec![], behind: None, noting: None, note: None, told: None, more: None,
            bar: None, size_bar: None, strip: None, buttons: vec![], hovered: None, pressing: None, lift: None,
        }
    }
    fn all(&self) -> Rect {
        rect(0.0, 0.0, self.bounds.w, self.bounds.h)
    }
    /// 界面上的一块，在整个桌面的哪里。
    pub fn outer(&self, r: Rect) -> Rect {
        r.times(self.dpi).shift(self.origin.x, self.origin.y)
    }
    pub fn inner(&self, r: Rect) -> Rect {
        r.shift(-self.origin.x, -self.origin.y).times(1.0 / self.dpi)
    }
    /// 画过、改过，关掉会丢。
    pub fn dirty(&self) -> bool {
        self.altered || !self.past.is_empty() && (!self.marks.is_empty() || self.typing.as_ref().is_some_and(|t| !t.mark.empty()))
    }
    pub fn cutting(&self) -> bool {
        matches!(self.drag, Some(Drag::New(_) | Drag::Move(_) | Drag::Edge(_)))
    }
    fn part(&self) -> Option<Rect> {
        let mouse = self.mouse.filter(|_| self.fine)?;
        self.chain.get(self.level).copied().filter(|r| r.has(mouse))
    }
    fn hover(&self) -> Option<(Rect, isize)> {
        let p = self.mouse?;
        self.snaps.iter().copied().find(|s| s.0.has(p))
    }
    /// 标注下面的图，和它画在哪。
    pub fn ground(&self) -> (Arc<Pixels>, Rect) {
        match (&self.alone, self.under) { (Some(image), Some(under)) => (image.clone(), under.0), _ => (self.image.clone(), self.place) }
    }
    /// 现在亮着的地方：框好的，或者鼠标指着的。
    pub fn light(&self) -> Option<Rect> {
        self.chosen.map(|c| self.grown(c)).or_else(|| self.part().or(self.hover().map(|h| h.0)).map(|r| r.cut(self.place)))
    }
    /// 贴着边。框会落到整像素上，和图边差不到一点。
    fn flush(a: f64, b: f64) -> bool {
        (a - b).abs() < 1.0
    }
    /// 改已有的图，裁掉了一些。
    pub fn cropped(&self) -> bool {
        let p = self.place;
        self.whole && self.chosen.is_some_and(|c| !(Self::flush(c.x, p.x) && Self::flush(c.y, p.y) && Self::flush(c.right(), p.right()) && Self::flush(c.bottom(), p.bottom())))
    }
    /// 标注画到了图外面，那几边要加多少。裁过的边不加，超出去的就是不要的。
    pub fn grown(&self, b: Rect) -> Rect {
        if !self.whole { return b }
        let p = self.place;
        let (mut x0, mut y0, mut x1, mut y1) = (b.x, b.y, b.right(), b.bottom());
        for mark in self.marks.iter().chain(&self.active).filter(|m| !matches!(m.kind, Kind::Hide | Kind::Mosaic | Kind::Spot)) {
            let (core, all) = (mark.core(), mark.spill());
            if Self::flush(b.x, p.x) && core.x < p.x - 6.0 { x0 = x0.min(all.x) }
            if Self::flush(b.y, p.y) && core.y < p.y - 6.0 { y0 = y0.min(all.y) }
            if Self::flush(b.right(), p.right()) && core.right() > p.right() + 6.0 { x1 = x1.max(all.right()) }
            if Self::flush(b.bottom(), p.bottom()) && core.bottom() > p.bottom() + 6.0 { y1 = y1.max(all.bottom()) }
        }
        let up = |v: f64| (v * self.scale - 1e-6).ceil().max(0.0) / self.scale;
        Rect::edges(b.x - up(b.x - x0), b.y - up(b.y - y0), b.right() + up(x1 - b.right()), b.bottom() + up(y1 - b.bottom()))
    }
    /// 八个能拉的点，从左上角顺时针。
    pub fn handles(&self) -> Vec<Rect> {
        let Some(c) = self.chosen.map(|c| self.grown(c)) else { return vec![] };
        // 比屏幕还长的，边上中间那个点放在看得见的地方
        let seen = c.cut(self.all());
        let m = if seen.empty() { c.mid() } else { seen.mid() };
        [pt(c.x, c.y), pt(m.x, c.y), pt(c.right(), c.y), pt(c.right(), m.y), pt(c.right(), c.bottom()), pt(m.x, c.bottom()), pt(c.x, c.bottom()), pt(c.x, m.y)].map(|p| rect(p.x - 4.0, p.y - 4.0, 8.0, 8.0)).into()
    }
    /// 这一点是图上第几个像素。
    pub fn pixel(&self, p: Point) -> (i64, i64) {
        (((p.x - self.place.x) * self.scale) as i64, ((p.y - self.place.y) * self.scale) as i64)
    }
    /// 框有多大，按图的像素。
    pub fn dots(&self, r: Rect) -> (i64, i64) {
        ((r.w * self.scale).round() as i64, (r.h * self.scale).round() as i64)
    }
    fn inside(&self, p: Point) -> Point {
        pt(hold(p.x, self.place.x, self.place.right()), hold(p.y, self.place.y, self.place.bottom()))
    }
    /// 改已有的图时能画到图外面。刚出去一点的多半是想贴着边，拉回来；要遮的东西都在图里，不出去。
    fn free(&self, p: Point, kind: Option<Kind>) -> Point {
        let near = self.inside(p);
        if !self.whole || matches!(kind, None | Some(Kind::Hide | Kind::Mosaic | Kind::Spot)) { return near }
        pt(if (p.x - near.x).abs() < 10.0 { near.x } else { p.x }, if (p.y - near.y).abs() < 10.0 { near.y } else { p.y })
    }
    /// 落在整像素上，边才不糊。
    fn snap(&self, r: Rect) -> Rect {
        let f = |v: f64| (v * self.scale).round() / self.scale;
        Rect::edges(f(r.x), f(r.y), f(r.right()), f(r.bottom()))
    }

    // 界面

    /// 工具条、尺寸条、下面那条都重新排一遍。状态一变就叫。
    pub fn arrange(&mut self, s: &Shared, idle: bool) {
        self.buttons.clear();
        (self.bar, self.size_bar, self.strip) = (None, None, None);
        if let (Some(lift), true) = (self.lift, idle) {
            let (made, buttons) = bar::ways(s);
            let at = pt(((self.bounds.w - made.w) / 2.0).round(), self.bounds.h - lift - made.h);
            self.strip = Some(rect(at.x, at.y, made.w, made.h));
            self.buttons.extend(buttons.into_iter().map(|b| b.shift(at)));
        }
        let Some(chosen) = self.chosen.filter(|_| !self.cutting() && s.preset.is_none()) else { return self.point() };
        let picked = self.picked.and_then(|n| self.marks.get(n)).or(self.typing.as_ref().map(|t| &t.mark));
        let look = bar::Look { kind: self.tool.or(picked.map(|m| m.kind)), ink: self.color, width: self.width, using: self.tool.is_some(), plate: self.plate, only: self.under.map(|_| self.alone.is_some()), more: self.more, whole: self.whole, note: self.note.as_deref() };
        let (tall, buttons) = bar::tools(s, &look);
        let sizes = (!self.whole || self.cropped()).then_some(()).filter(|()| self.alone.is_none()).map(|()| bar::sizes(&self.sizes, self.dots(chosen), self.ratio));
        let (mut bar, sized) = bar_places(self.grown(chosen), self.all(), tall, sizes.as_ref().map(|s| s.0));
        if self.whole { (bar.x, bar.y) = (((self.bounds.w - bar.w) / 2.0).round(), 10.0) }
        self.bar = Some(bar);
        self.buttons.extend(buttons.into_iter().map(|b| b.shift(bar.at())));
        if let Some((_, buttons)) = sizes {
            self.size_bar = Some(sized);
            self.buttons.extend(buttons.into_iter().map(|b| b.shift(sized.at())));
        }
        self.point();
    }
    fn point(&mut self) {
        self.hovered = self.mouse.and_then(|p| self.buttons.iter().position(|b| b.frame.has(p)));
    }
    /// 点在哪条上了。
    fn on_bar(&self, p: Point) -> bool {
        [self.bar, self.size_bar, self.strip].iter().flatten().any(|r| r.has(p))
    }
    fn set_tool(&mut self, tool: Option<Kind>, s: &Shared) {
        self.tool = tool;
        if let Some(kind) = tool { ((self.color, self.width), self.plate) = (s.pen(Some(kind)), s.plate()) }
        let hide = Kind::Hide.typed(&s.tools);
        self.note = match tool {
            Some(Kind::Mosaic) => Some(say(format!("马赛克可能被还原。文字和号码请用实心的“遮盖”，按 {hide}"), format!("A mosaic can be undone. For text and numbers, press {hide} to use Cover up"))),
            Some(Kind::Hide) => Some(say("保存后无法还原，被遮盖的标注也无法再移动", "Permanent once saved, along with any marks underneath")),
            _ => None,
        };
    }
    fn set_picked(&mut self, picked: Option<usize>) {
        self.picked = picked.filter(|n| *n < self.marks.len());
        if let Some(mark) = self.picked.map(|n| &self.marks[n]) {
            (self.color, self.width) = (mark.color, mark.width);
            if mark.kind == Kind::Text { self.plate = mark.plate }
        }
    }
    pub fn pick(&mut self, n: usize) {
        self.tool = None;
        self.set_picked(Some(n));
    }
    fn keep_pen(&self, s: &mut Shared) {
        let kind = self.tool.or(self.picked.map(|n| self.marks[n].kind));
        let (Some(kind), Some(at)) = (kind, INKS.iter().position(|i| *i == self.color)) else { return };
        let mut pen = vec![at, self.width as usize];
        if kind == Kind::Text && self.plate { pen.push(1) }
        s.pens.insert(kind.key().into(), pen);
        s.acts.push(Act::SavePens);
    }

    // 撤销

    fn remember(&mut self) {
        self.past.push(self.marks.clone());
        self.noting = None;
        self.undone.clear();
    }
    fn undo(&mut self, back: bool) {
        let from = if back { &mut self.past } else { &mut self.undone };
        let Some(next) = from.pop() else { return };
        let now = std::mem::replace(&mut self.marks, next);
        if back { self.undone.push(now) } else { self.past.push(now) }
        self.picked = None;
    }
    /// 编号旁边写的话。撤销时一起回去，连着打的算一步。
    pub fn write(&mut self, n: usize, text: &str) {
        if self.noting != Some(n) { self.remember(); self.noting = Some(n) }
        if let Some(mark) = self.marks.get_mut(n) { mark.text = text.into() }
    }
    pub fn reset(&mut self) {
        self.finish_typing();
        self.leave();
        (self.fine, self.level, self.told) = (false, 0, None);
        self.chain.clear();
        if !self.whole { self.chosen = None }
        (self.marks, self.past, self.undone) = (vec![], vec![], vec![]);
        (self.tool, self.picked, self.mouse, self.looking, self.note, self.more) = (None, None, None, None, None, None);
    }

    // 选区

    /// 框一动，就不再是那一个窗口了。
    fn leave(&mut self) {
        if self.alone.is_some() { self.chosen = self.chosen.map(|c| c.cut(self.place)) }
        (self.under, self.alone, self.waiting, self.after) = (None, None, false, None);
    }
    /// 选中一个窗口；没有就是整块屏幕。
    fn take(&mut self, window: Option<(Rect, isize)>, s: &mut Shared) {
        self.leave();
        self.under = window;
        self.chosen = Some(window.map_or(self.place, |w| w.0.cut(self.place)));
        if window.is_some_and(|w| s.single || s.covered.contains(&w.1) && s.preset != Some('w')) { self.single(s) }
    }
    /// 没有拖，就是要鼠标下面那一块。
    fn aim(&mut self, s: &mut Shared) {
        let Some(part) = self.part() else { return self.take(self.hover(), s) };
        self.leave();
        self.chosen = Some(self.snap(part.cut(self.place)));
    }
    /// 在“照屏幕上的样子”和“只有这个窗口”之间换。
    fn single(&mut self, s: &mut Shared) {
        let Some((place, id)) = self.under else { return };
        if self.alone.take().is_some() { self.chosen = Some(place.cut(self.place)); return }
        self.waiting = true;
        s.acts.push(Act::Grab(id));
    }
    /// 单独拍到了；拿不到是空的。
    pub fn grabbed(&mut self, id: isize, image: Option<Arc<Pixels>>, s: &mut Shared) {
        let Some((place, _)) = self.under.filter(|u| self.waiting && u.1 == id) else { return };
        let next = self.after.take();
        self.waiting = false;
        let Some(image) = image else {
            self.note = Some(say("无法单独截取这个窗口，将按屏幕显示的内容截取", "Couldn’t capture this window by itself, so it’s captured as shown on screen"));
            return;
        };
        self.alone = Some(image);
        self.chosen = Some(place);
        if let Some(key) = next { self.finish(key, s) }
    }
    /// 去向早就定好的，框完就走。太小的是手滑，接着框。
    fn go(&mut self, stay: bool, s: &mut Shared) {
        let key = s.preset.or((s.quick && !stay && self.marks.is_empty()).then_some('c'));
        let (Some(key), Some(c)) = (key, self.chosen) else { return };
        if c.w.min(c.h) < if key == 'w' { 60.0 } else { 8.0 } { self.reset() } else { self.finish(key, s) }
    }
    /// 输入的宽高，像素。放不下就往回挪，再放不下就缩。
    fn resize(&mut self, w: f64, h: f64) {
        self.leave();
        let Some(c) = self.chosen else { return };
        let (mut to, p) = (size(hold(w / self.scale, 4.0, self.place.w), hold(h / self.scale, 4.0, self.place.h)), self.place);
        if let Some(ratio) = self.ratio {
            if w.round() != (c.w * self.scale).round() { to.h = to.w / ratio } else { to.w = to.h * ratio }
            let fit = (p.w / to.w).min(p.h / to.h).min(1.0);
            to = size(to.w * fit, to.h * fit);
        }
        self.chosen = Some(self.snap(rect(c.x.min(p.right() - to.w), c.y.min(p.bottom() - to.h), to.w, to.h)));
    }
    /// Ctrl 加方向键：右边和下边动，一次一个像素。
    fn stretch(&mut self, x: f64, y: f64) {
        let Some(c) = self.chosen else { return };
        self.leave();
        self.chosen = Some(self.snap(rect(c.x, c.y, hold(c.w + x / self.scale, 4.0, self.place.right() - c.x), hold(c.h + y / self.scale, 4.0, self.place.bottom() - c.y))));
    }
    /// 收紧到里面的东西，四边的空白去掉。
    fn tighten(&mut self) {
        let Some(c) = self.chosen.filter(|_| !self.whole && self.alone.is_none()) else { return };
        self.leave();
        let part = self.image.shrink(c.shift(-self.place.x, -self.place.y).times(self.scale).round(), 6);
        self.chosen = Some(part.times(1.0 / self.scale).shift(self.place.x, self.place.y));
    }
    /// 还没框的时候用方向键挪光标，一次一个像素。
    fn crawl(&mut self, x: f64, y: f64, s: &mut Shared) {
        let Some(p) = self.looking.or(self.mouse) else { return };
        let next = self.inside(pt(p.x + x / self.scale, p.y + y / self.scale));
        (self.mouse, self.looking) = (Some(next), Some(next));
        s.acts.push(Act::Warp(self.outer(rect(next.x, next.y, 0.0, 0.0)).at()));
    }
    fn lock(&mut self, to: Option<f64>) {
        self.ratio = to;
        self.leave();
        if let (Some(ratio), Some(c)) = (to, self.chosen) { self.chosen = Some(self.snap(locked(c.at(), pt(c.right(), c.bottom()), ratio, self.place, Some(true), None))) }
    }

    // 界面元素

    fn probe(&mut self, s: &mut Shared) {
        let (Some(p), Some((_, id))) = (self.mouse.filter(|_| self.fine && self.chosen.is_none() && self.asking.is_none()), self.hover()) else { return };
        self.asking = Some(p);
        s.acts.push(Act::Probe(self.outer(rect(p.x, p.y, 0.0, 0.0)).at(), id));
    }
    /// 问到了：一层层往外的位置，里面的在前，整个桌面的像素。
    pub fn probed(&mut self, found: &[Rect], s: &mut Shared) {
        let Some(asked) = self.asking.take() else { return };
        let kept = self.part();
        let within = self.snaps.iter().find(|w| w.0.has(asked)).map_or(self.place, |w| w.0);
        self.chain = found.iter().map(|r| self.inner(*r).cut(within)).filter(|r| r.w.min(r.h) >= 8.0).collect();
        self.chain.dedup();
        // 滚轮换到的那一层还在就不变
        self.level = if self.level > 0 { kept.and_then(|k| self.chain.iter().position(|r| *r == k)).unwrap_or(0) } else { 0 };
        if self.mouse.is_some_and(|now| now.far(asked) > 1.0) { self.probe(s) }
    }

    // 同样的字

    /// 选中的，或者刚画的那块遮挡。
    fn covering(&self) -> Option<&Mark> {
        let one = self.picked.and_then(|n| self.marks.get(n)).or_else(|| self.tool.and_then(|t| self.marks.iter().rev().find(|m| m.kind == t)));
        one.filter(|m| matches!(m.kind, Kind::Hide | Kind::Mosaic))
    }
    /// 第一下是找，第二下才遮。
    fn echo(&mut self, s: &mut Shared) {
        let Some(one) = self.covering().filter(|_| s.twins).cloned() else { return };
        if self.twins.is_empty() {
            let (image, place) = self.ground();
            return s.acts.push(Act::Twins(one.rect().shift(-place.x, -place.y).times(image.w as f64 / place.w)));
        }
        self.remember();
        for r in std::mem::take(&mut self.twins) { self.marks.push(Mark { points: vec![r.at(), pt(r.right(), r.bottom())], ..one.clone() }) }
        (self.tool, self.picked, self.note) = (None, None, None);
    }
    /// 找到的几处，按图的像素。
    pub fn echoed(&mut self, found: &[Rect]) {
        let Some(one) = self.covering().cloned() else { return };
        let (image, place) = self.ground();
        let dots = image.w as f64 / place.w;
        self.twins = found.iter().map(|r| r.times(1.0 / dots).shift(place.x, place.y)).filter(|r| self.chosen.is_some_and(|c| c.meets(*r)) && !self.marks.iter().any(|m| m.kind == one.kind && m.rect().inset(-2.0, -2.0).holds(*r))).collect();
        let n = self.twins.len();
        self.note = Some(if n == 0 { say("未识别到其他相同的文字，分享前请自行检查", "No other matching text found. Check it yourself before you share") } else { say(format!("还有 {n} 处，可能有遗漏，请检查。回车遮盖，点击可排除一处，Esc 取消"), format!("{n} more. Some may be missed, so check. Return covers them, click one to skip it, Esc to cancel")) });
    }

    // 鼠标

    fn moved(&mut self, p: Point, s: &mut Shared) {
        self.mouse = Some(p);
        self.point();
        if self.chosen.is_some() { return }
        if self.on_bar(p) { self.looking = None; return }
        self.looking = Some(self.inside(p));
        self.probe(s);
    }
    pub fn exited(&mut self) {
        if self.drag.is_none() { (self.mouse, self.looking, self.hovered) = (None, None, None) }
    }
    fn down(&mut self, raw: Point, mods: Mods, clicks: u32, s: &mut Shared) {
        let p = match self.tool { None if self.whole => raw, None => self.inside(raw), tool => self.free(raw, tool) };
        self.finish_typing();
        self.sizes.field = None;
        if !self.twins.is_empty() {
            match self.twins.iter().rposition(|r| r.has(raw)) { Some(n) => { self.twins.remove(n); } None => self.twins.clear() }
            let n = self.twins.len();
            self.note = (n > 0).then(|| say(format!("还有 {n} 处。回车遮盖，Esc 取消"), format!("{n} more. Return covers them, Esc to cancel")));
            return;
        }
        let Some(chosen) = self.chosen else { self.drag = Some(Drag::New(p)); return };
        if let Some(tool) = self.tool.filter(|_| self.whole && !self.cropped() || chosen.has(p)) {
            self.remember();
            if tool == Kind::Text {
                let old = self.marks.iter().rposition(|m| m.kind == Kind::Text && m.hit(p));
                let mark = old.map_or_else(|| Mark { plate: self.plate, ..Mark::new(Kind::Text, pt(p.x, p.y - (10.0 + self.width * 3.2) * 0.6), self.color, self.width) }, |n| self.marks.remove(n));
                return self.start_typing(mark);
            }
            let mut mark = Mark::new(tool, p, self.color, self.width);
            if tool == Kind::Number { mark.number = self.numbered() }
            (self.active, self.drag) = (Some(mark), Some(Drag::Draw));
            return;
        }
        // 编号的头是整个挪，只有箭头那一端能单独拉
        if let Some(mark) = self.picked.and_then(|n| self.marks.get(n)).filter(|m| !matches!(m.kind, Kind::Pen | Kind::Light | Kind::Text | Kind::Number) || m.tip().is_some())
            && let Some(n) = mark.points.iter().rposition(|q| q.far(p) < 9.0).filter(|n| mark.kind != Kind::Number || *n == 1) {
            self.remember();
            self.drag = Some(Drag::End(n));
            return;
        }
        if let Some(n) = self.marks.iter().rposition(|m| m.hit(p)) {
            if clicks == 2 && self.marks[n].kind == Kind::Text {
                self.remember();
                let mark = self.marks.remove(n);
                return self.start_typing(mark);
            }
            self.set_picked(Some(n));
            self.drag = Some(Drag::Mark(p, false));
            return;
        }
        self.picked = None;
        let edge = self.handles().iter().position(|r| r.inset(-6.0, -6.0).has(p));
        // 已有的图只能拉边来裁，裁过的能整块挪；点别处不会把裁好的弄没
        if self.whole && edge.is_none() && !(self.cropped() && chosen.has(p)) { return }
        if !self.whole && clicks == 2 && chosen.has(p) { return self.finish('c', s) }
        self.drag = Some(match edge { Some(n) => Drag::Edge(n), None if chosen.has(p) => Drag::Move(p), None => Drag::New(p) });
        _ = mods;
    }
    fn dragged(&mut self, raw: Point, mods: Mods) {
        let kind = match self.drag { Some(Drag::Draw) => self.active.as_ref().map(|m| m.kind), Some(Drag::Mark(..) | Drag::End(_)) => self.picked.map(|n| self.marks[n].kind), _ => None };
        let p = self.free(raw, kind);
        let was = self.looking.unwrap_or(p);
        self.looking = matches!(self.drag, Some(Drag::New(_) | Drag::Edge(_))).then_some(p);
        self.mouse = Some(raw);
        let ratio = if mods.shift { Some(1.0) } else { self.ratio };
        match self.drag {
            Some(Drag::New(mut from)) => {
                if self.holding {
                    from = self.inside(from.shift(p.x - was.x, p.y - was.y));
                    self.drag = Some(Drag::New(from));
                }
                if self.chosen.is_none() && p.far(from) < 4.0 { return }
                self.leave();
                self.chosen = Some(self.snap(ratio.map_or(Rect::of(from, p), |r| locked(from, p, r, self.place, None, None))));
            }
            Some(Drag::Move(from)) => {
                self.leave();
                let Some(c) = self.chosen else { return };
                self.drag = Some(Drag::Move(p));
                self.chosen = Some(self.snap(rect(hold(c.x + p.x - from.x, self.place.x, self.place.right() - c.w), hold(c.y + p.y - from.y, self.place.y, self.place.bottom() - c.h), c.w, c.h)));
            }
            Some(Drag::Edge(n)) => {
                self.leave();
                let Some(c) = self.chosen else { return };
                let (left, up) = ([0, 6, 7].contains(&n), [0, 1, 2].contains(&n));
                if let Some(ratio) = ratio {
                    // 不动的那个角，和往哪边长
                    let still = pt(if left { c.right() } else { c.x }, if up { c.bottom() } else { c.y });
                    let to = pt(if left { p.x.min(still.x) } else { p.x.max(still.x) }, if up { p.y.min(still.y) } else { p.y.max(still.y) });
                    let wide = match n { 3 | 7 => Some(true), 1 | 5 => Some(false), _ => None };
                    self.chosen = Some(self.snap(locked(still, to, ratio, self.place, wide, Some(pt(if left { -1.0 } else { 1.0 }, if up { -1.0 } else { 1.0 })))));
                    return;
                }
                let (mut x0, mut y0, mut x1, mut y1) = (c.x, c.y, c.right(), c.bottom());
                if left { x0 = p.x.min(x1 - 4.0) }
                if [2, 3, 4].contains(&n) { x1 = p.x.max(x0 + 4.0) }
                if up { y0 = p.y.min(y1 - 4.0) }
                if [4, 5, 6].contains(&n) { y1 = p.y.max(y0 + 4.0) }
                self.chosen = Some(self.snap(Rect::edges(x0, y0, x1, y1)));
            }
            Some(Drag::Draw) => {
                let Some(mark) = &mut self.active else { return };
                match mark.kind {
                    // 按着 Shift 是直线
                    Kind::Pen | Kind::Light if mods.shift => mark.points = vec![mark.points[0], mark.points[0], p],
                    Kind::Pen | Kind::Light => mark.points.push(p),
                    _ => mark.points[1] = straight(mark, p, mods.shift),
                }
            }
            Some(Drag::Mark(from, moved)) => {
                if !moved {
                    self.remember();
                    // 按着 Alt 是复制一个，原来的留在那里
                    if mods.alt && let Some(mut one) = self.picked.map(|n| self.marks[n].clone()) {
                        if one.kind == Kind::Number { one.number = self.numbered() }
                        self.marks.push(one);
                        self.picked = Some(self.marks.len() - 1);
                    }
                }
                if let Some(n) = self.picked { self.marks[n].shift(p.x - from.x, p.y - from.y) }
                self.drag = Some(Drag::Mark(p, true));
            }
            Some(Drag::End(n)) => if let Some(m) = self.picked { self.marks[m].points[n] = p },
            None => {}
        }
    }
    fn up(&mut self, mods: Mods, s: &mut Shared) {
        let was = self.drag.take();
        (self.rolling, self.looking, self.holding) = (None, None, false);
        match was {
            Some(Drag::New(_)) => {
                // 没有拖，就是要鼠标下面那个窗口；没有窗口就是整块屏幕
                if self.chosen.is_none() { self.aim(s) }
                self.go(mods.alt, s);
            }
            Some(Drag::Draw) => {
                let Some(mut mark) = self.active.take() else { return };
                // 没拖出多远的编号就是单独一个编号
                if mark.kind == Kind::Number && mark.tip().is_none() { mark.points[1] = mark.points[0] }
                if mark.empty() { self.past.pop(); } else { self.marks.push(mark) }
            }
            _ => {}
        }
    }
    /// 下一个编号。插在中间的，后面的都往后让一个。
    fn numbered(&mut self) -> usize {
        let last = self.marks.iter().filter(|m| m.kind == Kind::Number).map(|m| m.number).max().unwrap_or(0);
        let Some(at) = self.behind.filter(|at| *at < last) else { self.behind = None; return last + 1 };
        self.marks.iter_mut().filter(|m| m.kind == Kind::Number && m.number > at).for_each(|m| m.number += 1);
        self.behind = Some(at + 1);
        at + 1
    }

    // 滚和放大，只有改已有的图时

    fn tall(&self) -> bool {
        self.place.h > self.bounds.h - 60.0 || self.place.w > self.bounds.w - 60.0
    }
    fn held(&self, b: Rect) -> Rect {
        let fit = |at: f64, long: f64, room: f64, low: f64, high: f64| if long <= room - low - high { low + (room - low - high - long) / 2.0 } else { hold(at, room - high - long, low) };
        // 垫的背景也要看得见
        let (dx, dy) = (b.w * (self.spread.w - 1.0) / 2.0, b.h * (self.spread.h - 1.0) / 2.0);
        rect(fit(b.x, b.w, self.bounds.w, 40.0 + dx, 40.0 + dx), fit(b.y, b.h, self.bounds.h, 68.0 + dy, 36.0 + dy), b.w, b.h)
    }
    /// 整张图连同标注挪一下。上下各留一点空，工具条不会一直压着最后几行。
    fn pan(&mut self, dx: f64, dy: f64) {
        let to = self.held(self.place.shift(dx, dy));
        let (dx, dy) = (to.x - self.place.x, to.y - self.place.y);
        self.every(|m| m.shift(dx, dy));
        self.twins.iter_mut().for_each(|r| *r = r.shift(dx, dy));
        // 手里拖着的那一点还在鼠标下面
        if let Some(Drag::New(p) | Drag::Move(p) | Drag::Mark(p, _)) = &mut self.drag { *p = p.shift(dx, dy) }
        self.place = to;
        self.chosen = self.chosen.map(|c| c.shift(dx, dy));
    }
    /// 图上的、撤销里存着的、正画着的，每个都动。
    fn every(&mut self, change: impl Fn(&mut Mark)) {
        let kept = self.past.iter_mut().chain(&mut self.undone).flatten();
        self.marks.iter_mut().chain(kept).chain(&mut self.active).chain(self.typing.as_mut().map(|t| &mut t.mark)).for_each(change);
    }
    /// 放大缩小，`p` 下面那一点不动。最小是整张都看得见，最大是一个像素三个点。
    pub fn magnify(&mut self, by: f64, p: Point) {
        if self.drag.is_some() { return }
        self.finish_typing();
        let all = (self.image.w as f64 * self.spread.w / (self.bounds.w - 80.0)).max(self.image.h as f64 * self.spread.h / (self.bounds.h - 104.0));
        self.zoomed = true;
        self.zoom((self.scale / by).max(1.0 / 3.0).min(all.max(self.first)), p);
    }
    fn zoom(&mut self, next: f64, p: Point) {
        let ratio = self.scale / next;
        if (ratio - 1.0).abs() <= 0.0001 { return self.pan(0.0, 0.0) }
        let (was, uncut) = (self.place, !self.cropped());
        let to = self.held(rect(p.x - (p.x - was.x) * ratio, p.y - (p.y - was.y) * ratio, self.image.w as f64 / next, self.image.h as f64 / next));
        let part = self.chosen.map(|c| c.shift(-was.x, -was.y).times(ratio).shift(to.x, to.y));
        self.every(|m| {
            m.points.iter_mut().for_each(|q| *q = pt(to.x + (q.x - was.x) * ratio, to.y + (q.y - was.y) * ratio));
            m.zoom *= ratio;
        });
        (self.place, self.scale) = (to, next);
        self.chosen = if uncut { Some(to) } else { part };
    }
    /// 窗口变了大小，或者背景变了：图重新摆。用户自己放大过，就不替他改大小。
    pub fn refit(&mut self) {
        if !self.whole || self.bounds.w <= 100.0 || self.bounds.h <= 160.0 || self.drag.is_some() { return }
        // 原来就在最上面的，留着看最上面
        let first = self.top.is_none_or(|top| Editor::flush(self.place.y, top));
        if self.zoomed { self.pan(0.0, 0.0) } else {
            let (w, h) = (self.image.w as f64 * self.spread.w, self.image.h as f64 * self.spread.h);
            let across = self.first.max(w / (self.bounds.w - 80.0));
            let all = across.max(h / (self.bounds.h - 104.0));
            self.zoom(if all > across * 1.6 { across } else { all }, pt(self.bounds.w / 2.0, 0.0));
        }
        if first { self.pan(0.0, self.place.h); self.top = Some(self.place.y) }
    }

    // 打字

    fn start_typing(&mut self, mark: Mark) {
        self.picked = None;
        self.typing = Some(Typing { caret: mark.text.chars().count(), mark });
    }
    fn finish_typing(&mut self) {
        let Some(Typing { mark, .. }) = self.typing.take() else { return };
        if !mark.empty() { self.marks.push(mark) } else if self.past.last().is_some_and(|last| last.len() == self.marks.len()) { self.past.pop(); }
    }
    /// 打进来的字，粘贴的也走这里。
    pub fn text(&mut self, text: &str) {
        let text: String = text.replace("\r\n", "\n").chars().filter(|c| *c == '\n' || !c.is_control()).collect();
        if let Some(n) = self.sizes.field {
            if self.sizes.fresh { self.sizes.text[n].clear(); self.sizes.fresh = false }
            self.sizes.text[n].extend(text.chars().filter(char::is_ascii_digit).take(6));
            self.sizes.text[n].truncate(6);
        } else if let Some(t) = &mut self.typing {
            let at = t.mark.text.char_indices().nth(t.caret).map_or(t.mark.text.len(), |(at, _)| at);
            t.mark.text.insert_str(at, &text);
            t.caret += text.chars().count();
        }
    }
    fn type_key(&mut self, key: Key, mods: Mods) {
        let Some(t) = &mut self.typing else { return };
        let all = t.mark.text.chars().count();
        let mut cut = |n: usize| { if let Some((at, _)) = t.mark.text.char_indices().nth(n) { t.mark.text.remove(at); } };
        match key {
            Key::Enter if mods.shift => self.text("\n"),
            Key::Esc | Key::Enter => self.finish_typing(),
            Key::Back => if t.caret > 0 { t.caret -= 1; cut(t.caret) },
            Key::Delete => cut(t.caret),
            Key::Left => t.caret = t.caret.saturating_sub(1),
            Key::Right => t.caret = (t.caret + 1).min(all),
            Key::Home | Key::Up => t.caret = 0,
            Key::End | Key::Down => t.caret = all,
            _ => {}
        }
    }
    fn field_key(&mut self, n: usize, key: Key) {
        match key {
            Key::Tab => self.begin_field(1 - n),
            Key::Back => { if self.sizes.fresh { self.sizes.text[n].clear() } else { self.sizes.text[n].pop(); } self.sizes.fresh = false; }
            Key::Esc => self.sizes.field = None,
            Key::Enter => {
                self.sizes.field = None;
                if let [Ok(w), Ok(h)] = self.sizes.text.each_ref().map(|t| t.parse::<f64>()) && w > 0.0 && h > 0.0 { self.resize(w, h) }
            }
            _ => {}
        }
    }
    fn begin_field(&mut self, n: usize) {
        let Some(c) = self.chosen else { return };
        if self.sizes.field.is_none() { let (w, h) = self.dots(c); self.sizes.text = [w.to_string(), h.to_string()] }
        (self.sizes.field, self.sizes.fresh) = (Some(n), true);
    }

    // 键盘

    /// 一层层退：先放下工具，再取消选中，最后才关。右键容易手滑，画了东西就不关。
    fn escape(&mut self, by_mouse: bool, s: &mut Shared) {
        if !self.twins.is_empty() { self.twins.clear(); self.note = None; return }
        if self.tool.is_some() { return self.set_tool(None, s) }
        if self.picked.take().is_some() { return }
        if s.modes && self.chosen.is_none() && s.preset.take().is_some() { return }
        if !(by_mouse && self.dirty()) { self.quit(s) }
    }
    pub fn quit(&mut self, s: &mut Shared) {
        self.finish_typing();
        s.acts.push(if self.dirty() { Act::Draft } else { Act::Cancel });
    }
    fn nudge(&mut self, x: f64, y: f64, s: &mut Shared) {
        if self.chosen.is_none() { return self.crawl(x, y, s) }
        // 刚画完的，不用先选中就能挪
        if self.picked.is_none() && self.tool.is_some() && !self.marks.is_empty() { self.pick(self.marks.len() - 1) }
        if let Some(n) = self.picked {
            self.remember();
            self.marks[n].shift(x, y);
        } else if self.whole && !self.cropped() { self.pan(-x * 40.0, -y * 40.0) } else if let Some(c) = self.chosen {
            let moved = c.shift(x / self.scale, y / self.scale);
            if self.place.inset(-1e-6, -1e-6).holds(moved) { self.leave(); self.chosen = Some(moved) }
        }
    }
    /// 按了 Ctrl 的。
    fn command(&mut self, key: Key, mods: Mods, s: &mut Shared) {
        let step = if mods.shift { 10.0 } else { 1.0 };
        let middle = pt(self.bounds.w / 2.0, self.bounds.h / 2.0);
        match key {
            Key::Left => self.stretch(-step, 0.0),
            Key::Right => self.stretch(step, 0.0),
            Key::Down => self.stretch(0.0, step),
            Key::Up => self.stretch(0.0, -step),
            Key::Char('z') => self.undo(!mods.shift),
            Key::Char('y') => self.undo(false),
            Key::Char('c') => match self.looking.filter(|_| self.chosen.is_none() && !self.whole) {
                Some(p) => { let (x, y) = self.pixel(p); s.acts.push(Act::Color(self.image.hex(x, y))) }
                None => self.finish('c', s),
            },
            Key::Char('s') => self.finish('s', s),
            Key::Char('=') if self.whole => self.magnify(1.25, middle),
            Key::Char('-') if self.whole => self.magnify(0.8, middle),
            Key::Char('0') if self.whole => self.magnify(if self.scale == self.first { 0.0001 } else { self.scale / self.first }, pt(middle.x, 0.0)),
            Key::Char('a') if self.chosen.is_none() => self.chosen = Some(self.place),
            _ => {}
        }
    }
    fn key(&mut self, key: Key, mods: Mods, s: &mut Shared) {
        let step = if mods.shift { 10.0 } else { 1.0 };
        match key {
            Key::Space => if matches!(self.drag, Some(Drag::New(_))) { self.holding = true },
            Key::Esc => self.escape(false, s),
            Key::Enter => {
                if !self.twins.is_empty() { return self.echo(s) }
                if self.chosen.is_none() { self.aim(s) } else if s.preset.is_none() { return self.finish('c', s) }
                self.go(false, s);
            }
            // 有标注时挑下一个，没有才去填宽高
            Key::Tab if self.marks.is_empty() => if self.size_bar.is_some() { self.begin_field(0) },
            Key::Tab => { let next = self.picked.map_or(0, |n| (n + 1) % self.marks.len()); self.pick(next) }
            Key::Back | Key::Delete => {
                let Some(n) = self.picked.take() else { return };
                self.remember();
                let gone = self.marks.remove(n);
                // 后面的编号补上来
                if gone.kind == Kind::Number && !self.marks.iter().any(|m| m.kind == Kind::Number && m.number == gone.number) {
                    self.marks.iter_mut().filter(|m| m.kind == Kind::Number && m.number > gone.number).for_each(|m| m.number -= 1);
                }
            }
            Key::PageUp if self.whole => self.pan(0.0, self.bounds.h * 0.8),
            Key::PageDown if self.whole => self.pan(0.0, -self.bounds.h * 0.8),
            Key::Home if self.whole => self.pan(0.0, self.place.h),
            Key::End if self.whole => self.pan(0.0, -self.place.h),
            Key::Left => self.nudge(-step, 0.0, s),
            Key::Right => self.nudge(step, 0.0, s),
            Key::Down => self.nudge(0.0, step, s),
            Key::Up => self.nudge(0.0, -step, s),
            Key::Char(c @ '1'..='7') if mods.shift => self.pressed(&format!("ink{}", c as usize - '1' as usize), s),
            Key::Char(c @ '1'..='9') => { let kind = Kind::ALL.into_iter().find(|k| k.typed(&s.tools) == c.to_string()); if let Some(kind) = kind { self.pressed(kind.key(), s) } }
            Key::Char(c) => self.pressed(&c.to_string(), s),
            _ => {}
        }
    }
    /// 工具条和键盘说的是同一种话：标注自己的编号，别的字母是去向，`ink3`、`width5` 是颜色粗细。
    pub fn pressed(&mut self, key: &str, s: &mut Shared) {
        if self.chosen.is_none() { return }
        if key != "v" && !self.twins.is_empty() { self.twins.clear(); self.note = None }
        let typed = self.typing.is_some();
        self.finish_typing();
        self.sizes.field = None;
        let picked_kind = self.picked.map(|n| self.marks[n].kind);
        let number = |text: &str| text.parse::<usize>().ok();
        if key == "0" || Kind::of(key).is_some() {
            let next = Kind::of(key);
            self.behind = self.picked.map(|n| &self.marks[n]).filter(|m| next == Some(Kind::Number) && m.kind == Kind::Number).map(|m| m.number);
            self.picked = None;
            self.more = None;
            self.set_tool(if self.tool == next { None } else { next }, s);
        } else if let Some(color) = key.strip_prefix("ink").and_then(number).and_then(|n| INKS.get(n)) {
            self.color = *color;
            if let Some(n) = self.picked { self.remember(); self.marks[n].color = *color }
            self.keep_pen(s);
        } else if key == "d" {
            // 文字垫不垫底色。刚打的字、选中的字马上换
            if self.tool != Some(Kind::Text) && picked_kind != Some(Kind::Text) { return }
            self.plate = !self.plate;
            let one = self.picked.or((typed && !self.marks.is_empty()).then(|| self.marks.len() - 1)).filter(|n| self.marks[*n].kind == Kind::Text);
            if let Some(n) = one { self.remember(); self.marks[n].plate = self.plate }
            self.keep_pen(s);
        } else if let Some(width) = match key { "[" => Some(self.width as usize - 1), "]" => Some(self.width as usize + 1), key => key.strip_prefix("width").and_then(number) } {
            self.width = width.clamp(1, 20) as f64;
            if let Some(n) = self.picked { self.remember(); self.marks[n].width = self.width }
            self.keep_pen(s);
        } else {
            match key {
                "v" => self.echo(s),
                "o" => self.single(s),
                "g" => self.tighten(),
                "undo" => self.undo(true),
                "close" => self.quit(s),
                "tools" => self.more = (self.more != Some(More::Tools)).then_some(More::Tools),
                "goals" => self.more = (self.more != Some(More::Goals)).then_some(More::Goals),
                "wide" => self.sizes.wide = !self.sizes.wide,
                "field0" => self.begin_field(0),
                "field1" => self.begin_field(1),
                key => {
                    if let Some(n) = key.strip_prefix("ratio").and_then(number) { self.sizes.wide = false; self.lock(bar::RATIOS[n].0) }
                    else if let Some(goal) = key.chars().next().filter(|c| key.len() == 1 && s.allow.contains(*c) && !(self.whole && *c == 'w')) { self.finish(goal, s) }
                }
            }
        }
    }
    fn finish(&mut self, key: char, s: &mut Shared) {
        self.finish_typing();
        let Some(c) = self.chosen else { return };
        if key == 'w' && c.w.min(c.h) < 60.0 { self.note = Some(say("滚动截图需要选取更大的区域", "Select a larger area for a scrolling capture")); return }
        // 还在单独拍，等拍到再走，免得把挡在上面的东西发出去
        if self.waiting { self.after = Some(key); return }
        s.acts.push(Act::Finish(key));
    }
    /// 现在的样子，交给外面画。
    pub fn compose(&self) -> Made {
        let chosen = self.grown(self.chosen.unwrap_or(self.place));
        let (mut image, mut place) = self.ground();
        let mut marks = self.marks.clone();
        if self.whole && !self.place.inset(-1e-6, -1e-6).holds(chosen) {
            let more = |v: f64| (v * self.scale).round().max(0.0);
            let (l, t, r, b) = (more(place.x - chosen.x), more(place.y - chosen.y), more(chosen.right() - place.right()), more(chosen.bottom() - place.bottom()));
            image = Arc::new(image.widened(l as usize, t as usize, r as usize, b as usize));
            place = rect(place.x - l / self.scale, place.y - t / self.scale, place.w + (l + r) / self.scale, place.h + (t + b) / self.scale);
        }
        marks.iter_mut().for_each(|m| m.shift(-place.x, -place.y));
        let dots = image.w as f64 / place.w;
        let crop = if self.alone.is_some() { rect(0.0, 0.0, place.w, place.h) } else { chosen.shift(-place.x, -place.y) };
        let (baked, loose) = settled(&marks, crop);
        Made { image, dots, crop, marks, baked, loose, scale: if self.alone.is_some() { dots } else { self.scale }, frame: self.outer(chosen) }
    }
}
fn straight(mark: &Mark, p: Point, shift: bool) -> Point {
    if !shift { return p }
    let a = mark.points[0];
    let (dx, dy) = (p.x - a.x, p.y - a.y);
    if matches!(mark.kind, Kind::Arrow | Kind::Line | Kind::Number) {
        let step = std::f64::consts::FRAC_PI_4;
        let (angle, long) = ((dy.atan2(dx) / step).round() * step, dx.hypot(dy));
        return pt(a.x + angle.cos() * long, a.y + angle.sin() * long);
    }
    let side = dx.abs().max(dy.abs());
    pt(a.x + if dx < 0.0 { -side } else { side }, a.y + if dy < 0.0 { -side } else { side })
}

/// 全部屏幕的编辑器。鼠标键盘都从这里进：点一块时别的要放下，正画着的不能被点没。
pub struct Desk {
    pub all: Vec<Editor>,
    pub s: Shared,
}
impl Desk {
    pub fn new(all: Vec<Editor>, s: Shared) -> Desk {
        let mut desk = Desk { all, s };
        desk.arrange();
        desk
    }
    fn on(&mut self, n: usize, job: impl FnOnce(&mut Editor, &mut Shared)) {
        job(&mut self.all[n], &mut self.s);
        self.arrange();
    }
    pub fn arrange(&mut self) {
        let idle = self.s.modes && self.s.strip && self.all.iter().all(|e| e.chosen.is_none() && e.drag.is_none());
        for one in &mut self.all { one.arrange(&self.s, idle) }
    }
    pub fn acts(&mut self) -> Vec<Act> {
        std::mem::take(&mut self.s.acts)
    }
    pub fn moved(&mut self, n: usize, p: Point) {
        let e = &mut self.all[n];
        if e.drag.is_some() { return }
        let first = e.mouse.is_none();
        e.moved(p, &mut self.s);
        if first && self.all.iter().all(|e| e.chosen.is_none()) { self.s.acts.push(Act::Focus(n)) }
    }
    pub fn down(&mut self, n: usize, p: Point, mods: Mods, clicks: u32) {
        self.all[n].mouse = Some(p);
        self.all[n].point();
        let e = &mut self.all[n];
        if let Some(b) = e.hovered { e.pressing = Some(e.buttons[b].id.clone()); return }
        if e.on_bar(p) { return }
        // 别的屏幕上正画着，点错地方不能把它清掉
        if let Some(other) = (0..self.all.len()).find(|o| *o != n && self.all[*o].dirty()) { return self.s.acts.push(Act::Focus(other)) }
        self.s.acts.push(Act::Focus(n));
        for other in (0..self.all.len()).filter(|o| *o != n) { self.all[other].reset() }
        self.on(n, |e, s| e.down(p, mods, clicks, s));
    }
    pub fn dragged(&mut self, n: usize, p: Point, mods: Mods) {
        let e = &mut self.all[n];
        if e.drag.is_none() { return }
        e.dragged(p, mods);
        // 拖到上下边上：长图接着滚，手不动也一直滚
        let edge = 36.0;
        let by = if p.y < edge { edge - p.y } else if p.y > e.bounds.h - edge { e.bounds.h - edge - p.y } else { 0.0 };
        e.rolling = (e.whole && by != 0.0 && e.tall()).then_some((p, mods, by));
        self.arrange();
    }
    /// 每秒 60 次，返回还要不要接着叫。
    pub fn tick(&mut self, n: usize) -> bool {
        let e = &mut self.all[n];
        let Some((p, mods, by)) = e.rolling.filter(|_| e.drag.is_some()) else { return false };
        e.pan(0.0, by * 0.5);
        e.dragged(p, mods);
        true
    }
    pub fn up(&mut self, n: usize, p: Point, mods: Mods) {
        if let Some(id) = self.all[n].pressing.take() {
            let still = self.all[n].buttons.iter().any(|b| b.id == id && b.frame.has(p));
            if still { self.press(n, &id) }
            return;
        }
        self.on(n, |e, s| e.up(mods, s));
    }
    pub fn press(&mut self, n: usize, id: &str) {
        if self.all[n].chosen.is_none() { self.begin(n, id); return }
        self.on(n, |e, s| e.pressed(id, s));
    }
    pub fn right(&mut self, n: usize) {
        self.on(n, |e, s| e.escape(true, s));
    }
    /// 滚轮，一格是 1，往上滚是正的。
    pub fn wheel(&mut self, n: usize, p: Point, across: f64, down: f64, mods: Mods) {
        self.on(n, |e, _| {
            if e.whole { return if mods.ctrl { e.magnify((down * 0.24).exp(), p) } else if mods.shift { e.pan(down * 48.0, 0.0) } else { e.pan(-across * 48.0, down * 48.0) } }
            // 往上滚换外面一层，往下滚换里面一层
            if e.chosen.is_some() || !e.fine || e.chain.is_empty() { return }
            e.rolled += down;
            if e.rolled.abs() < 1.0 { return }
            e.level = if e.rolled > 0.0 { (e.level + 1).min(e.chain.len() - 1) } else { e.level.saturating_sub(1) };
            e.rolled = 0.0;
        });
    }
    /// 还没框就按了键，或者点了下面那条。
    fn begin(&mut self, n: usize, key: &str) -> bool {
        if self.all[n].chosen.is_some() { return false }
        let modes = self.s.modes;
        match key {
            "a" => self.on(n, |e, s| { e.chosen = Some(e.place); e.go(false, s) }),
            "r" => self.recall(n, 1),
            "d" if modes => self.s.acts.push(Act::Later),
            "v" if modes && self.s.record => self.s.acts.push(Act::Record),
            "t" | "w" | "x" if modes && self.s.allow.contains(key) => {
                let key = key.chars().next();
                self.s.preset = if self.s.preset == key { None } else { key };
                self.arrange();
            }
            _ => return false,
        }
        true
    }
    pub fn key(&mut self, n: usize, key: Key, mods: Mods) {
        let e = &self.all[n];
        if e.typing.is_some() && !(mods.ctrl && matches!(key, Key::Char('s'))) { return self.on(n, |e, _| e.type_key(key, mods)) }
        if let Some(field) = e.sizes.field { return self.on(n, |e, _| e.field_key(field, key)) }
        if mods.ctrl { return self.on(n, |e, s| e.command(key, mods, s)) }
        match key {
            Key::Tab if e.chosen.is_none() => self.refine(n),
            Key::Char('r') => self.recall(n, if mods.shift { -1 } else { 1 }),
            Key::Char(c) if self.begin(n, &c.to_string()) => {}
            _ => self.on(n, |e, s| e.key(key, mods, s)),
        }
    }
    pub fn key_up(&mut self, n: usize, key: Key) {
        if key == Key::Space { self.all[n].holding = false }
    }
    pub fn text(&mut self, n: usize, text: &str) {
        self.on(n, |e, _| e.text(text));
    }
    /// 在“整个窗口”和“窗口里的一块”之间换。
    fn refine(&mut self, n: usize) {
        for e in &mut self.all {
            (e.fine, e.level, e.asking) = (!e.fine, 0, None);
            e.chain.clear();
            e.told = e.fine.then(|| say("吸附窗口内的区域   滚动调整范围   Tab 切换回窗口", "Snapping inside windows   Scroll for size   Tab for windows"));
        }
        self.on(n, |e, s| e.probe(s));
    }
    /// 换到以前框过的地方，`by` 是往前还是往回。
    pub fn recall(&mut self, n: usize, by: isize) {
        self.all[n].finish_typing();
        let count = self.s.regions.len() as isize;
        if self.all[n].whole || self.all[n].dirty() || count == 0 { return }
        let turn = self.s.turn.map_or(if by > 0 { 0 } else { count - 1 }, |t| (t as isize + by).rem_euclid(count));
        self.s.turn = Some(turn as usize);
        let next = self.s.regions[turn as usize];
        let Some(one) = self.all.iter().position(|e| e.outer(e.all()).has(next.mid())) else { return };
        for other in (0..self.all.len()).filter(|o| *o != one) { self.all[other].reset() }
        self.s.acts.push(Act::Focus(one));
        self.on(one, |e, s| {
            e.leave();
            e.looking = None;
            e.chosen = Some(e.snap(e.inner(next).cut(e.place)));
            e.go(true, s);
        });
    }
}

#[cfg(test)]
#[path = "editor_tests.rs"]
mod tests;
