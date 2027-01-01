//! 屏幕画笔：一笔笔的样子、对齐、放大到哪。坐标是点，左上角是 0。

use super::{Area, At, area, at};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Pen,
    Light,
    Arrow,
    Line,
    Box,
    Oval,
    Text,
    Number,
}
/// 按哪个字母换成哪种，中文和英文叫什么。
pub const KINDS: [(char, Kind, &str, &str); 8] = [
    ('p', Kind::Pen, "画笔", "Pen"), ('h', Kind::Light, "荧光笔", "Highlighter"), ('a', Kind::Arrow, "箭头", "Arrow"), ('l', Kind::Line, "直线", "Line"),
    ('r', Kind::Box, "方框", "Rectangle"), ('o', Kind::Oval, "圆", "Ellipse"), ('t', Kind::Text, "文字", "Text"), ('n', Kind::Number, "编号", "Number"),
];
/// 和 Mac 那边的系统颜色一样。
pub const COLORS: [(char, u32, &str, &str); 6] = [('1', 0xFF3B30, "红", "Red"), ('2', 0xFFCC00, "黄", "Yellow"), ('3', 0x34C759, "绿", "Green"), ('4', 0x007AFF, "蓝", "Blue"), ('5', 0xFFFFFF, "白", "White"), ('6', 0, "黑", "Black")];

#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub kind: Kind,
    pub points: Vec<At>,
    pub color: u32,
    pub width: f64,
    pub text: String,
    pub number: u32,
}
/// 画笔的一段弯：从上一处到 `to`，被 `by` 拉着。
#[derive(Debug, PartialEq)]
pub struct Bend {
    pub by: At,
    pub to: At,
}
impl Mark {
    pub fn new(kind: Kind, p: At, color: u32, width: f64) -> Mark {
        Mark { kind, points: vec![p, p], color, width, text: String::new(), number: 0 }
    }
    pub fn rect(&self) -> Area {
        Area::between(self.points[0], self.points[1])
    }
    pub fn letters(&self) -> f64 {
        10.0 + self.width * 3.2
    }
    pub fn radius(&self) -> f64 {
        9.0 + self.width * 1.5
    }
    /// 荧光笔比画笔粗得多。
    pub fn thick(&self) -> f64 {
        if self.kind == Kind::Light { self.width * 4.0 + 6.0 } else { self.width }
    }
    /// 编号拖出去的箭头指着哪。
    pub fn tip(&self) -> Option<At> {
        (self.kind == Kind::Number && self.points[0].far(self.points[1]) > self.radius() + 10.0).then_some(self.points[1])
    }
    /// 太小的是误点，不留。
    pub fn empty(&self) -> bool {
        match self.kind {
            Kind::Text => self.text.trim().is_empty(),
            Kind::Number => false,
            Kind::Pen | Kind::Light => self.points.len() < 3,
            _ => self.rect().w < 3.0 && self.rect().h < 3.0,
        }
    }
    /// 鼠标拖到了 `p`。`square` 是按着 Shift：线只走 45°，框是正的。
    pub fn drag(&mut self, p: At, square: bool) {
        let from = self.points[0];
        match self.kind {
            Kind::Pen | Kind::Light => self.points.push(p),
            Kind::Number => self.points = vec![p, p],
            Kind::Line | Kind::Arrow if square => {
                let step = std::f64::consts::FRAC_PI_4;
                let (length, angle) = (from.far(p), ((p.y - from.y).atan2(p.x - from.x) / step).round() * step);
                self.points[1] = at(from.x + angle.cos() * length, from.y + angle.sin() * length);
            }
            _ if square => {
                let side = (p.x - from.x).abs().max((p.y - from.y).abs());
                self.points[1] = at(from.x + if p.x < from.x { -side } else { side }, from.y + if p.y < from.y { -side } else { side });
            }
            _ => self.points[1] = p,
        }
    }
    /// 画笔怎么走才圆滑：每两点的中间是一段弯的头尾，点本身拉着它。最后直直地到终点。
    pub fn bends(&self) -> Vec<Bend> {
        self.points[1..].windows(2).map(|two| Bend { by: two[0], to: at((two[0].x + two[1].x) / 2.0, (two[0].y + two[1].y) / 2.0) }).collect()
    }
    /// 画出来碰得到的地方，宁可多算。写的字不知道多宽，由画的那边算。
    pub fn touch(&self) -> Area {
        let all = self.points.iter().fold(area(self.points[0].x, self.points[0].y, 0.0, 0.0), |all, p| all.joined(area(p.x, p.y, 0.0, 0.0)));
        let more = 8.0 + self.width * 3.0 + self.thick() + if self.kind == Kind::Number { self.radius() } else { 0.0 };
        all.inset(-more, -more)
    }
}
/// 箭头：线到哪为止，和尖头的四个角。
pub fn arrow(a: At, b: At, width: f64) -> (At, [At; 4]) {
    let angle = (b.y - a.y).atan2(b.x - a.x);
    let head = (a.far(b) * 0.6).min(8.0 + width * 3.0);
    let spot = |back: f64, side: f64| at(b.x - back * angle.cos() - side * angle.sin(), b.y - back * angle.sin() + side * angle.cos());
    (spot(head * 0.8, 0.0), [b, spot(head, head * 0.55), spot(head * 0.75, 0.0), spot(head, -head * 0.55)])
}
/// 压在这个颜色上看得清的字色。
pub fn inked(color: u32) -> u32 {
    if f64::from(color >> 16 & 0xFF) / 255.0 * 0.3 + f64::from(color >> 8 & 0xFF) / 255.0 * 0.6 > 0.65 { 0 } else { 0xFFFFFF }
}

/// 画好的和撤掉的。
#[derive(Default)]
pub struct Marks {
    pub all: Vec<Mark>,
    undone: Vec<Mark>,
}
impl Marks {
    pub fn keep(&mut self, one: Mark) {
        if !one.empty() {
            self.all.push(one);
            self.undone.clear();
        }
    }
    pub fn undo(&mut self) {
        self.undone.extend(self.all.pop());
    }
    pub fn redo(&mut self) {
        self.all.extend(self.undone.pop());
    }
    pub fn clear(&mut self) {
        *self = Marks::default();
    }
    pub fn number(&self) -> u32 {
        self.all.iter().rev().find(|one| one.kind == Kind::Number).map_or(1, |one| one.number + 1)
    }
}

/// 放大了几倍，画面挪到哪。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    pub zoom: f64,
    pub x: f64,
    pub y: f64,
}
impl View {
    pub const PLAIN: View = View { zoom: 1.0, x: 0.0, y: 0.0 };
    pub fn inside(self, p: At) -> At {
        at((p.x - self.x) / self.zoom, (p.y - self.y) / self.zoom)
    }
    pub fn outside(self, one: Area) -> Area {
        area(one.x * self.zoom + self.x, one.y * self.zoom + self.y, one.w * self.zoom, one.h * self.zoom)
    }
    /// 放大时 `p` 下面的那一点不动，也不露出画面外面。
    pub fn scale(self, to: f64, p: At, w: f64, h: f64) -> View {
        let zoom = to.clamp(1.0, 10.0);
        View { zoom, x: p.x - (p.x - self.x) * zoom / self.zoom, y: p.y - (p.y - self.y) * zoom / self.zoom }.held(w, h)
    }
    /// 还没开始画，画面就跟着鼠标走。
    pub fn follow(self, p: At, w: f64, h: f64) -> View {
        View { zoom: self.zoom, x: -p.x * (self.zoom - 1.0), y: -p.y * (self.zoom - 1.0) }.held(w, h)
    }
    fn held(self, w: f64, h: f64) -> View {
        View { zoom: self.zoom, x: self.x.max(w * (1.0 - self.zoom)).min(0.0), y: self.y.max(h * (1.0 - self.zoom)).min(0.0) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mark(kind: Kind, to: At, square: bool) -> Mark {
        let mut one = Mark::new(kind, at(10.0, 10.0), 0xFF0000, 4.0);
        one.drag(to, square);
        one
    }

    #[test]
    fn shift_snaps_lines_to_45_and_boxes_to_squares() {
        let line = mark(Kind::Line, at(110.0, 14.0), true).points[1];
        assert!((line.y - 10.0).abs() < 1e-9 && line.x > 109.0);
        let slanted = mark(Kind::Arrow, at(60.0, 52.0), true).points[1];
        assert!((slanted.x - slanted.y).abs() < 1e-9);
        assert_eq!(mark(Kind::Box, at(0.0, 40.0), true).points[1], at(-20.0, 40.0));
        assert_eq!(mark(Kind::Box, at(0.0, 40.0), false).points[1], at(0.0, 40.0));
    }
    #[test]
    fn a_pen_runs_through_the_middles() {
        let mut pen = Mark::new(Kind::Pen, at(0.0, 0.0), 0, 4.0);
        assert!(pen.bends().is_empty() && pen.empty());
        pen.drag(at(10.0, 0.0), false);
        pen.drag(at(10.0, 10.0), false);
        assert!(!pen.empty());
        assert_eq!(pen.bends(), [Bend { by: at(0.0, 0.0), to: at(5.0, 0.0) }, Bend { by: at(10.0, 0.0), to: at(10.0, 5.0) }]);
    }
    #[test]
    fn slips_are_not_kept() {
        assert!(mark(Kind::Box, at(11.0, 12.0), false).empty() && !mark(Kind::Box, at(11.0, 30.0), false).empty());
        let mut text = Mark::new(Kind::Text, at(0.0, 0.0), 0, 4.0);
        text.text = "  ".into();
        assert!(text.empty());
        assert!(!Mark::new(Kind::Number, at(0.0, 0.0), 0, 4.0).empty());
    }
    #[test]
    fn undo_and_redo_until_something_new_is_drawn() {
        let mut all = Marks::default();
        let one = || mark(Kind::Box, at(50.0, 50.0), false);
        all.keep(one());
        all.keep(one());
        all.undo();
        assert_eq!(all.all.len(), 1);
        all.redo();
        assert_eq!(all.all.len(), 2);
        all.undo();
        all.keep(one());
        all.redo();
        assert_eq!(all.all.len(), 2, "画了新的，撤掉的就没了");
        all.undo();
        all.undo();
        all.undo();
        assert!(all.all.is_empty());
    }
    #[test]
    fn numbers_count_on() {
        let mut all = Marks::default();
        assert_eq!(all.number(), 1);
        let mut one = Mark::new(Kind::Number, at(0.0, 0.0), 0, 4.0);
        one.number = 7;
        all.keep(one);
        all.keep(mark(Kind::Box, at(50.0, 50.0), false));
        assert_eq!(all.number(), 8);
    }
    #[test]
    fn zoom_keeps_the_spot_under_the_pointer_and_never_shows_outside() {
        let view = View::PLAIN.scale(2.0, at(100.0, 50.0), 800.0, 600.0);
        assert_eq!(view.inside(at(100.0, 50.0)), at(100.0, 50.0));
        assert_eq!(view.outside(area(100.0, 50.0, 1.0, 1.0)), area(100.0, 50.0, 2.0, 2.0));
        assert_eq!(view.scale(0.1, at(700.0, 500.0), 800.0, 600.0), View::PLAIN);
        assert_eq!(view.scale(99.0, at(0.0, 0.0), 800.0, 600.0).zoom, 10.0);
        let end = view.follow(at(800.0, 600.0), 800.0, 600.0);
        assert_eq!((end.x, end.y), (-800.0, -600.0));
        assert_eq!(View { zoom: 2.0, x: 50.0, y: -9999.0 }.scale(2.0, at(0.0, 0.0), 800.0, 600.0), View { zoom: 2.0, x: 0.0, y: -600.0 });
    }
    #[test]
    fn an_arrow_ends_at_its_tip() {
        let (end, head) = arrow(at(0.0, 0.0), at(100.0, 0.0), 4.0);
        assert_eq!(head[0], at(100.0, 0.0));
        assert!((end.x - 84.0).abs() < 1e-9 && end.y.abs() < 1e-9 && (head[1].x - 80.0).abs() < 1e-9 && (head[1].y - 11.0).abs() < 1e-9 && (head[3].y + 11.0).abs() < 1e-9);
        assert!((arrow(at(0.0, 0.0), at(10.0, 0.0), 4.0).1[1].x - 4.0).abs() < 1e-9, "短的箭头头也小");
    }
    #[test]
    fn letters_on_a_badge_can_be_read() {
        assert_eq!((inked(0xFFFFFF), inked(0xFFCC00), inked(0xFF3B30), inked(0)), (0, 0, 0xFFFFFF, 0xFFFFFF));
    }
    #[test]
    fn what_is_redrawn_covers_the_whole_stroke() {
        let one = mark(Kind::Arrow, at(100.0, 10.0), false);
        assert!(one.touch().contains(at(80.0, 25.0)) && one.touch().contains(at(8.0, 8.0)));
    }
}
