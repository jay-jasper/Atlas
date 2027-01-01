//! 深色玻璃的一条，里面横着排按钮：开录前那条，和录着时的控制条。
use std::{cell::RefCell, rc::Rc};

use capture_win::{
    geo::{Point, Rect, pt, rect},
    marks::measure,
    win::{face::glass, paint::{Color, ORANGE, WHITE, sheet, white}, screen_of, ui::{Look, View, Win}},
};

pub const RED: Color = [1.0, 0.27, 0.23, 1.0];
const GREEN: Color = [0.2, 0.8, 0.35, 1.0];
const TALL: f64 = 46.0;

#[derive(Clone, Debug, PartialEq)]
pub enum What {
    /// 图标、字、颜色、是不是选中的那个。
    Button(&'static str, String, Color, bool),
    /// 几根小条跟着声音亮，0 到 1。
    Meter(f64),
    /// 一句话；粗的是时间。
    Words(String, Color, bool),
    Hair,
}
/// 编号、停上去说的名字、什么样。
#[derive(Clone, Debug, PartialEq)]
pub struct Piece(pub &'static str, pub String, pub What);

pub struct Tray {
    pub win: Win,
    pieces: Vec<Piece>,
    /// 正中间在哪，整个桌面的像素；拖过以后跟着走。
    middle: Point,
    hovered: Option<usize>,
    pressing: Option<usize>,
}
impl Tray {
    /// `middle` 是下边的正中间。
    pub fn open<V: View + 'static>(view: Rc<RefCell<V>>, middle: Point) -> Option<Tray> {
        let win = Win::open(view, "Atlas", rect(middle.x, middle.y, 1.0, 1.0), Look { layered: true, top: true, shy: true, hidden: true, ..Look::default() })?;
        Some(Tray { win, pieces: vec![], middle, hovered: None, pressing: None })
    }
    pub fn set(&mut self, pieces: Vec<Piece>) {
        if self.pieces != pieces { self.pieces = pieces; self.draw() }
    }
    fn wide(what: &What) -> f64 {
        match what {
            What::Button(_, text, _, strong) => if text.is_empty() { 32.0 } else { measure(text, 13.0, *strong).w.ceil() + 40.0 },
            What::Meter(_) => 36.0,
            What::Words(text, _, strong) => {
                // 数字宽窄不一，按最宽的留，走秒时不会晃
                let text: String = if *strong { text.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect() } else { text.clone() };
                measure(&text, if *strong { 14.0 } else { 12.0 }, *strong).w.ceil() + 8.0
            }
            What::Hair => 1.0,
        }
    }
    fn frames(&self) -> (Vec<Rect>, f64) {
        let mut x = 12.0;
        let all = self.pieces.iter().map(|p| { let w = Tray::wide(&p.2); let b = rect(x, 7.0, w, 32.0); x += w + 6.0; b }).collect();
        (all, x + 4.0)
    }
    pub fn draw(&self) {
        let (frames, wide) = self.frames();
        let screen = screen_of(rect(self.middle.x, self.middle.y - 4.0, 1.0, 1.0));
        let k = screen.map_or(1.0, |s| s.dpi);
        let tip = self.hovered.and_then(|n| self.pieces.get(n)).filter(|p| !p.1.is_empty() && matches!(p.2, What::Button(..)));
        // 上面留一截写名字，没停着时是透明的
        let above = 32.0;
        let Ok(image) = sheet((wide * k) as usize, ((TALL + above) * k) as usize, k, None, |on| on.moved(pt(0.0, above), 1.0, |on| {
            glass(on, rect(0.0, 0.0, wide, TALL), 14.0);
            for (n, (piece, b)) in self.pieces.iter().zip(&frames).enumerate() {
                match &piece.2 {
                    What::Hair => on.fill(rect(b.x, 13.0, 1.0, 20.0), white(0.18)),
                    What::Words(text, color, strong) => { let points = if *strong { 14.0 } else { 12.0 }; let one = measure(text, points, *strong); on.text(text, pt(b.x + 4.0, b.mid().y - one.h / 2.0), points, *strong, *color); }
                    What::Meter(value) => for n in 0..6 {
                        let on_ = value * 6.0 > f64::from(n) + 0.2;
                        on.round(rect(b.x + f64::from(n) * 6.0, b.mid().y - 7.0, 3.0, 14.0), 1.5, if !on_ { white(0.22) } else if n < 5 { GREEN } else { ORANGE });
                    },
                    What::Button(icon, text, color, strong) => {
                        if *strong && !text.is_empty() { on.round(*b, 8.0, white(0.16)) } else if self.hovered == Some(n) { on.round(*b, 8.0, white(0.12)) }
                        if text.is_empty() { on.icon(icon, b.mid(), 14.0, *color); continue }
                        on.icon(icon, pt(b.x + 16.0, b.mid().y), 14.0, *color);
                        let one = measure(text, 13.0, *strong);
                        on.text(text, pt(b.x + 30.0, b.mid().y - one.h / 2.0), 13.0, *strong, [1.0, 1.0, 1.0, if *strong { 1.0 } else { color[3].max(0.75) }]);
                    }
                }
            }
            if let (Some(piece), Some(b)) = (tip, self.hovered.and_then(|n| frames.get(n))) {
                let one = measure(&piece.1, 12.0, false);
                let w = one.w + 18.0;
                let f = rect((b.mid().x - w / 2.0).min(wide - w).max(0.0), -31.0, w, 26.0);
                on.round(f, 7.0, [0.08, 0.08, 0.08, 0.94]);
                on.text(&piece.1, pt(f.x + 9.0, f.mid().y - one.h / 2.0), 12.0, false, WHITE);
            }
        })) else { return };
        self.win.layer(&image, pt(self.middle.x - wide * k / 2.0, self.middle.y - (TALL + above) * k), 1.0);
    }
    fn hit(&self, p: Point) -> Option<usize> {
        let q = pt(p.x, p.y - 32.0);
        self.frames().0.iter().position(|b| b.has(q)).filter(|n| matches!(self.pieces[*n].2, What::Button(..)))
    }
    pub fn moved(&mut self, p: Option<Point>) {
        let over = p.and_then(|p| self.hit(p));
        if over != self.hovered { self.hovered = over; self.draw() }
    }
    /// 按在按钮上记下来；按在别处就拖着走。
    pub fn down(&mut self, p: Point) {
        self.pressing = self.hit(p);
        if self.pressing.is_some() { return }
        self.win.drag();
        let f = self.win.frame();
        self.middle = pt(f.mid().x, f.bottom());
    }
    pub fn up(&mut self, p: Point) -> Option<&'static str> {
        let n = self.pressing.take()?;
        (self.hit(p) == Some(n)).then(|| self.pieces[n].0)
    }
    /// 按钮在整个桌面的哪里，菜单从它上面弹。
    pub fn above(&self, id: &str) -> Point {
        let (f, k) = (self.win.frame(), self.win.dpi());
        let n = self.pieces.iter().position(|p| p.0 == id).unwrap_or(0);
        pt(f.x + self.frames().0.get(n).map_or(0.0, |b| b.x) * k, f.bottom() - TALL * k)
    }
}
