//! 图上的标注：方框、箭头、文字、编号、打码。这里只管在哪、碰没碰到、能不能再改；画在 `win/paint.rs`。

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use tool::say;

use crate::{geo::{Point, Rect, Size, pt, rect, size}, pixels::{Ink, Pixels}};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Kind { Box, Oval, Arrow, Line, Pen, Light, Text, Number, Hide, Mosaic, Spot, Loupe }
use Kind::*;
impl Kind {
    pub const ALL: [Kind; 12] = [Box, Oval, Arrow, Line, Pen, Light, Text, Number, Hide, Mosaic, Spot, Loupe];
    /// 设置和记下来的颜色粗细里用的编号，不随位置变。数字只有九个，后面的用字母。
    pub fn key(self) -> &'static str {
        ["1", "2", "3", "4", "5", "6", "7", "8", "9", "m", "f", "z"][self as usize]
    }
    pub fn of(key: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| k.key() == key)
    }
    pub fn name(self) -> String {
        let (zh, en) = [("方框", "Rectangle"), ("圆", "Ellipse"), ("箭头", "Arrow"), ("直线", "Line"), ("画笔", "Pen"), ("荧光笔", "Highlighter"), ("文字", "Text"), ("编号", "Number"), ("遮住", "Cover up"), ("马赛克，只挡一眼", "Mosaic, hides at a glance only"), ("聚光灯", "Spotlight"), ("放大镜", "Magnifier")][self as usize];
        say(zh, en)
    }
    /// 工具条上的先后：直接摆出来的在前，收起来的在后。
    pub fn shown(tools: &str) -> Vec<Kind> {
        let front: Vec<Kind> = tools.chars().filter_map(|c| Kind::of(&c.to_string())).collect();
        let rest = Kind::ALL.into_iter().filter(|k| !front.contains(k)).collect::<Vec<_>>();
        [front, rest].concat()
    }
    /// 按哪个键：数字跟着摆的位置走，从 1 数起；马赛克、聚光灯、放大镜总是字母。
    pub fn typed(self, tools: &str) -> String {
        if "mfz".contains(self.key()) { return self.key().into() }
        (Kind::shown(tools).into_iter().filter(|k| !"mfz".contains(k.key())).position(|k| k == self).unwrap_or(0) + 1).to_string()
    }
}
/// 红、橙、黄、绿、蓝、黑、白，和 Mac 的系统颜色一样。
pub const INKS: [Ink; 7] = [[255, 59, 48], [255, 149, 0], [255, 204, 0], [40, 205, 65], [0, 122, 255], [0, 0, 0], [255, 255, 255]];

/// 字有多大：内容、字号、粗不粗。Windows 上由 DirectWrite 来量，测试里大概估一下。
pub static MEASURE: OnceLock<fn(&str, f64, bool) -> Size> = OnceLock::new();
pub fn measure(text: &str, points: f64, bold: bool) -> Size {
    if let Some(real) = MEASURE.get() { return real(text, points, bold) }
    let wide = text.split('\n').map(|line| line.chars().map(|c| if c as u32 >= 0x2E80 { 1.0 } else { 0.55 }).sum::<f64>()).fold(0.0, f64::max);
    size(wide * points, text.split('\n').count() as f64 * points * 1.33)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    pub kind: Kind,
    /// 图上的坐标，左上角是 0,0，单位是点。
    pub points: Vec<Point>,
    pub color: Ink,
    pub width: f64,
    pub text: String,
    pub number: usize,
    /// 文字垫一块底色：底是选的颜色，字自己换成看得清的黑或白。
    pub plate: bool,
    /// 放大几倍画。再打开以前标过的图，一点对的像素可能变了，字和线要跟着变才对得上。
    pub zoom: f64,
}
impl Mark {
    pub fn new(kind: Kind, at: Point, color: Ink, width: f64) -> Mark {
        Mark { kind, points: vec![at, at], color, width, text: String::new(), number: 0, plate: false, zoom: 1.0 }
    }
    pub fn rect(&self) -> Rect {
        Rect::of(self.points[0], self.points[1])
    }
    /// 字号，没算 `zoom`。
    pub fn font(&self) -> f64 {
        10.0 + self.width * 3.2
    }
    pub fn thick(&self) -> f64 {
        self.width * self.zoom
    }
    /// 压在 `color` 上看得清的字色。
    pub fn inked(&self) -> Ink {
        if f64::from(self.color[0]) * 0.3 + f64::from(self.color[1]) * 0.6 > 0.65 * 255.0 { [0; 3] } else { [255; 3] }
    }
    pub fn radius(&self) -> f64 {
        (9.0 + self.width * 1.5) * self.zoom
    }
    /// 编号拖出去的箭头指着哪。没拖就没有。
    pub fn tip(&self) -> Option<Point> {
        (self.kind == Number && self.points[0].far(self.points[1]) > self.radius() + 10.0 * self.zoom).then(|| self.points[1])
    }
    /// 放大镜放大几倍，跟着粗细走：细的 1.7，中的 2，粗的 3，最多 5。
    pub fn power(&self) -> f64 {
        (1.0 + self.width / 3.0).min(5.0)
    }
    pub fn disc(&self) -> Rect {
        rect(self.points[0].x, self.points[0].y, 0.0, 0.0).inset(-self.radius(), -self.radius())
    }
    fn span(&self) -> Rect {
        self.points.iter().fold(rect(self.points[0].x, self.points[0].y, 0.0, 0.0), |all, p| all.join(rect(p.x, p.y, 0.0, 0.0)))
    }
    /// 占多大地方，选中时画框用。
    pub fn bounds(&self) -> Rect {
        let t = self.thick();
        match self.kind {
            Text => {
                let s = measure(&self.text, self.font(), true);
                rect(self.points[0].x, self.points[0].y, s.w * self.zoom, s.h * self.zoom).inset(-4.0, -3.0)
            }
            Number => self.tip().map_or(self.disc(), |p| self.disc().join(rect(p.x, p.y, 0.0, 0.0).inset(-4.0 * self.zoom, -4.0 * self.zoom))),
            Pen | Light => self.span().inset(-t, -t),
            _ => self.rect().inset(-t / 2.0 - 2.0, -t / 2.0 - 2.0),
        }
    }
    /// 箭头有多长。它和荧光笔都比 `bounds` 宽，最多宽出这么多。
    pub fn reach(&self) -> f64 {
        (8.0 + self.width * 3.0) * self.zoom
    }
    /// 点和线本身在哪，不算粗细。
    pub fn core(&self) -> Rect {
        match self.kind { Text | Number => self.bounds(), Pen | Light => self.span(), _ => self.rect() }
    }
    /// 要全画出来得留多大。
    pub fn spill(&self) -> Rect {
        let more = if matches!(self.kind, Arrow | Light) || self.tip().is_some() { self.reach() * 0.6 } else { 6.0 * self.zoom };
        self.bounds().inset(-more, -more)
    }
    /// 画出来碰得到的地方，宁可多算。
    fn touch(&self) -> Rect {
        self.bounds().inset(-self.reach(), -self.reach())
    }
    /// 太小的是误点，不留。
    pub fn empty(&self) -> bool {
        match self.kind {
            Text => self.text.trim().is_empty(),
            Number => false,
            Pen | Light => self.points.len() < 3,
            _ => self.rect().w < 3.0 && self.rect().h < 3.0,
        }
    }
    pub fn hit(&self, p: Point) -> bool {
        let slack = self.thick().max(8.0);
        if !self.bounds().inset(-slack, -slack).has(p) { return false }
        let near = |a: Point, b: Point| {
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let t = (((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy).max(0.001)).clamp(0.0, 1.0);
            p.far(pt(a.x + t * dx, a.y + t * dy)) <= slack
        };
        match self.kind {
            Arrow | Line => near(self.points[0], self.points[1]),
            Number => self.disc().inset(-slack, -slack).has(p) || self.tip().is_some_and(|tip| near(self.points[0], tip)),
            Pen | Light => self.points.windows(2).any(|two| near(two[0], two[1])),
            // 空心的只认边，里面还能接着画
            Box | Oval | Spot => !self.rect().inset(slack, slack).has(p) || self.rect().w < slack * 3.0,
            _ => true,
        }
    }
    pub fn shift(&mut self, dx: f64, dy: f64) {
        self.points.iter_mut().for_each(|p| *p = p.shift(dx, dy));
    }
    /// 箭头：杆画到哪，头的四个角。
    pub fn head(&self, a: Point, b: Point) -> (Point, [Point; 4]) {
        let angle = (b.y - a.y).atan2(b.x - a.x);
        let head = (a.far(b) * 0.6).min(self.reach());
        let at = |back: f64, side: f64| pt(b.x - back * angle.cos() - side * angle.sin(), b.y - back * angle.sin() + side * angle.cos());
        (at(head * 0.8, 0.0), [b, at(head, head * 0.55), at(head * 0.75, 0.0), at(head, -head * 0.55)])
    }
    /// 马赛克的一格格颜色，和画在哪。线越粗格子越大。
    pub fn blocks(&self, image: &Pixels, place: Rect) -> Option<(Pixels, Rect)> {
        let scale = image.w as f64 / place.w;
        let part = self.rect().cut(place);
        if part.empty() { return None }
        let block = (6.0 + self.width * 2.0) * self.zoom;
        let count = |v: f64| (v / block).round().max(1.0) as usize;
        Some((image.blocks(part.shift(-place.x, -place.y).times(scale), count(part.w), count(part.h)), part))
    }
}
/// 哪些要画死在底图里，哪些以后还能挪。遮住的和马赛克一定画死；压在它们下面的（例如先写的字又被遮住）也画死，不然能从记录里读出来。
/// 有一截裁在 `crop` 外面的也画死：没进图的那半句字，记录里也不该有。画死的在下、留着的在上，画出来和原来一样。
pub fn settled(marks: &[Mark], crop: Rect) -> (Vec<Mark>, Vec<Mark>) {
    let hides = marks.iter().any(|m| m.kind == Hide);
    let (mut baked, mut loose): (Vec<Mark>, Vec<Mark>) = (vec![], vec![]);
    for mark in marks.iter().rev() {
        let fixed = match mark.kind {
            Hide | Mosaic => true,
            // 聚光灯压在所有遮住的下面，留着就会把它们也压暗
            Spot => hides,
            _ => !crop.holds(mark.bounds()) || baked.iter().any(|b| !matches!(b.kind, Mosaic | Spot) && b.touch().meets(mark.touch())),
        };
        if fixed { baked.insert(0, mark.clone()) } else { loose.insert(0, mark.clone()) }
    }
    (baked, loose)
}
/// 先在像素上把马赛克和遮住的做掉：不靠画图的那层，边上、放大镜里都不会漏出原来的颜色。`place` 是图画在哪，点。
pub fn hidden(image: &Pixels, place: Rect, marks: &[Mark]) -> Pixels {
    let mut out = image.clone();
    let k = image.w as f64 / place.w;
    for (small, part) in marks.iter().filter(|m| m.kind == Mosaic).filter_map(|m| m.blocks(image, place)) {
        let to = part.shift(-place.x, -place.y).times(k).whole().cut(out.all());
        let big = small.resized(to.w as usize, to.h as usize, image::imageops::FilterType::Nearest);
        out.lay(&big, to.x as i64, to.y as i64);
    }
    for m in marks.iter().filter(|m| m.kind == Hide) { out.fill(m.rect().shift(-place.x, -place.y).times(k), m.color) }
    out
}
/// 还能再改的：盖好以后的底图，和上面能挪的标注。`corner` 是底图的左上角在标注坐标里的哪里。
#[derive(Clone)]
pub struct Layers {
    pub base: Pixels,
    pub marks: Vec<Mark>,
    pub scale: f64,
    pub corner: Point,
    /// 垫的背景，再打开时还能换。只有编辑窗口写它。
    pub dress: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    fn mark(kind: Kind, r: Rect) -> Mark {
        let mut m = Mark::new(kind, r.at(), INKS[0], 3.0);
        m.points[1] = pt(r.right(), r.bottom());
        m
    }

    #[test]
    fn number_keys_follow_the_toolbar() {
        assert_eq!("31789".chars().map(|c| Kind::of(&c.to_string()).unwrap().typed("31789")).collect::<String>(), "12345");
        for tools in ["31789", "", "m31", "987654321mfz"] {
            let mut keys: Vec<_> = Kind::ALL.iter().map(|k| k.typed(tools)).collect();
            keys.sort();
            assert_eq!(keys.concat(), "123456789fmz", "{tools}");
        }
    }
    #[test]
    fn hollow_shapes_only_answer_at_the_edge() {
        let one = mark(Box, rect(100.0, 100.0, 200.0, 100.0));
        assert!(one.hit(pt(102.0, 150.0)) && !one.hit(pt(200.0, 150.0)) && !one.hit(pt(400.0, 150.0)));
        assert!(mark(Hide, rect(100.0, 100.0, 200.0, 100.0)).hit(pt(200.0, 150.0)));
        let line = mark(Line, rect(0.0, 0.0, 100.0, 100.0));
        assert!(line.hit(pt(50.0, 52.0)) && !line.hit(pt(80.0, 20.0)));
    }
    #[test]
    fn what_was_covered_is_baked_in() {
        let crop = rect(0.0, 0.0, 400.0, 300.0);
        let mut words = mark(Text, rect(50.0, 50.0, 0.0, 0.0));
        words.text = "secret".into();
        let (far, hide) = (mark(Box, rect(300.0, 200.0, 40.0, 40.0)), mark(Hide, rect(40.0, 40.0, 100.0, 40.0)));
        let (baked, loose) = settled(&[words.clone(), far.clone(), hide.clone()], crop);
        assert_eq!((baked, loose), (vec![words.clone(), hide], vec![far]));
        // 一半在外面的字也画死；没有遮的都能再挪
        words.points = vec![pt(390.0, 50.0); 2];
        assert_eq!(settled(&[words], crop).0.len(), 1);
        assert_eq!(settled(&[mark(Spot, rect(10.0, 10.0, 50.0, 50.0))], crop).1.len(), 1);
    }
    #[test]
    fn covered_pixels_are_really_gone() {
        let mut image = Pixels::filled(200, 120, [255; 3]);
        image.fill(rect(40.0, 20.0, 20.0, 20.0), [255, 0, 0]);
        let place = rect(10.0, 10.0, 100.0, 60.0);
        let (mut hide, blur) = (mark(Hide, rect(29.7, 19.7, 10.4, 10.4)), Mark { width: 10.0, ..mark(Mosaic, rect(25.0, 15.0, 25.0, 25.0)) });
        hide.color = [0; 3];
        let out = hidden(&image, place, &[hide]);
        assert!(out.data.chunks_exact(4).all(|p| p[2] == p[1]), "一点红都不剩");
        let out = hidden(&image, place, &[blur]);
        assert!(!out.data.chunks_exact(4).any(|p| p[1] == 0) && out.rgb(150, 100) == [255; 3], "混了色，外面不动");
    }
    #[test]
    fn a_number_grows_an_arrow_when_pulled() {
        let mut one = mark(Number, rect(100.0, 100.0, 5.0, 5.0));
        assert_eq!(one.tip(), None);
        one.points[1] = pt(200.0, 100.0);
        assert_eq!(one.tip(), Some(pt(200.0, 100.0)));
        assert!(one.bounds().has(pt(200.0, 100.0)) && one.hit(pt(150.0, 102.0)));
    }
}
