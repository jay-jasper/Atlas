//! 点和框。左上角起，单位由用的地方定。

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}
pub const fn pt(x: f64, y: f64) -> Point {
    Point { x, y }
}
impl Point {
    pub fn far(self, to: Point) -> f64 {
        (self.x - to.x).hypot(self.y - to.y)
    }
    pub fn shift(self, dx: f64, dy: f64) -> Point {
        pt(self.x + dx, self.y + dy)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Size {
    pub w: f64,
    pub h: f64,
}
pub const fn size(w: f64, h: f64) -> Size {
    Size { w, h }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
pub const fn rect(x: f64, y: f64, w: f64, h: f64) -> Rect {
    Rect { x, y, w, h }
}
impl Rect {
    /// 两个角之间。
    pub fn of(a: Point, b: Point) -> Rect {
        rect(a.x.min(b.x), a.y.min(b.y), (a.x - b.x).abs(), (a.y - b.y).abs())
    }
    pub fn edges(x0: f64, y0: f64, x1: f64, y1: f64) -> Rect {
        rect(x0, y0, x1 - x0, y1 - y0)
    }
    pub fn right(self) -> f64 {
        self.x + self.w
    }
    pub fn bottom(self) -> f64 {
        self.y + self.h
    }
    pub fn mid(self) -> Point {
        pt(self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
    pub fn at(self) -> Point {
        pt(self.x, self.y)
    }
    pub fn size(self) -> Size {
        size(self.w, self.h)
    }
    pub fn area(self) -> f64 {
        self.w.max(0.0) * self.h.max(0.0)
    }
    pub fn empty(self) -> bool {
        self.w <= 0.0 || self.h <= 0.0
    }
    pub fn has(self, p: Point) -> bool {
        p.x >= self.x && p.x < self.right() && p.y >= self.y && p.y < self.bottom()
    }
    pub fn holds(self, r: Rect) -> bool {
        r.x >= self.x && r.y >= self.y && r.right() <= self.right() && r.bottom() <= self.bottom()
    }
    pub fn meets(self, r: Rect) -> bool {
        self.x < r.right() && r.x < self.right() && self.y < r.bottom() && r.y < self.bottom()
    }
    /// 重叠的部分，没有就是空的。
    pub fn cut(self, r: Rect) -> Rect {
        if !self.meets(r) { return Rect::default() }
        Rect::edges(self.x.max(r.x), self.y.max(r.y), self.right().min(r.right()), self.bottom().min(r.bottom()))
    }
    pub fn join(self, r: Rect) -> Rect {
        Rect::edges(self.x.min(r.x), self.y.min(r.y), self.right().max(r.right()), self.bottom().max(r.bottom()))
    }
    /// 四边往里收，负的是往外放。
    pub fn inset(self, dx: f64, dy: f64) -> Rect {
        rect(self.x + dx, self.y + dy, self.w - dx * 2.0, self.h - dy * 2.0)
    }
    pub fn shift(self, dx: f64, dy: f64) -> Rect {
        rect(self.x + dx, self.y + dy, self.w, self.h)
    }
    pub fn times(self, k: f64) -> Rect {
        rect(self.x * k, self.y * k, self.w * k, self.h * k)
    }
    /// 往外放到整数。
    pub fn whole(self) -> Rect {
        Rect::edges(self.x.floor(), self.y.floor(), self.right().ceil(), self.bottom().ceil())
    }
    pub fn round(self) -> Rect {
        rect(self.x.round(), self.y.round(), self.w.round(), self.h.round())
    }
    pub fn list(self) -> [f64; 4] {
        [self.x, self.y, self.w, self.h]
    }
}
/// 夹在中间；上下界反了听下界的，不会崩。
pub fn hold(v: f64, low: f64, high: f64) -> f64 {
    v.min(high).max(low)
}

/// 从不动的一点拉到 `to`，按比例，不出 `place`。`wide` 是只看宽或只看高，`way` 是往哪边长，不写就看拉到了哪边。
pub fn locked(still: Point, to: Point, ratio: f64, place: Rect, wide: Option<bool>, way: Option<Point>) -> Rect {
    let (dx, dy) = ((to.x - still.x).abs(), (to.y - still.y).abs());
    let way = way.unwrap_or(pt(if to.x < still.x { -1.0 } else { 1.0 }, if to.y < still.y { -1.0 } else { 1.0 }));
    let room = size(if way.x < 0.0 { still.x - place.x } else { place.right() - still.x }, if way.y < 0.0 { still.y - place.y } else { place.bottom() - still.y });
    let want = match wide { None => dx.max(dy * ratio), Some(true) => dx, Some(false) => dy * ratio };
    let w = want.max(4.0).min(room.w).min(room.h * ratio);
    rect(if way.x < 0.0 { still.x - w } else { still.x }, if way.y < 0.0 { still.y - w / ratio } else { still.y }, w, w / ratio)
}
/// 工具条放框下面，放不下就放上面，再放不下就放里面；尺寸条放框上面，碰到就让开。
pub fn bar_places(chosen: Rect, all: Rect, bar: Size, sizes: Option<Size>) -> (Rect, Rect) {
    let across = |x: f64, w: f64| x.min(all.right() - w - 8.0).max(8.0);
    let mut y = chosen.bottom() + 10.0;
    if y + bar.h > all.bottom() - 6.0 { y = chosen.y - bar.h - 10.0 }
    if y < 6.0 { y = chosen.bottom().min(all.bottom()) - bar.h - 12.0 }
    let first = rect(across(chosen.right() - bar.w, bar.w), y, bar.w, bar.h);
    let Some(sizes) = sizes else { return (first, Rect::default()) };
    let tries = [chosen.y - sizes.h - 8.0, first.y - sizes.h - 6.0, chosen.y + 8.0, first.bottom() + 6.0].map(|y| rect(across(chosen.x, sizes.w), y, sizes.w, sizes.h));
    (first, *tries.iter().find(|r| r.y >= 6.0 && r.bottom() <= all.bottom() - 6.0 && !r.meets(first)).unwrap_or(&tries[2]))
}
/// 角上的小图放哪，新的最靠角，旧的往里推；放不下的不给位置。`by` 是这块屏幕一点几个像素。
pub fn card_places(sizes: &[Size], corner: &str, area: Rect, by: f64) -> Vec<Rect> {
    let (edge, gap) = (16.0 * by, 10.0 * by);
    let mut used = edge;
    let mut places = vec![];
    for one in sizes {
        if !places.is_empty() && used + one.h > area.h - edge { break }
        places.push(rect(if corner.ends_with('l') { area.x + edge } else { area.right() - edge - one.w }, if corner.starts_with('t') { area.y + used } else { area.bottom() - used - one.h }, one.w, one.h));
        used += one.h + gap;
    }
    places
}
/// 拖住录像框的哪里。`x`、`y` 是 -1、0、1，都是 0 就是整个挪。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grip {
    pub x: i32,
    pub y: i32,
}
pub fn grip(p: Point, chosen: Rect, reach: f64) -> Option<Grip> {
    let near = |v: f64, low: f64, high: f64| if (v - low).abs() <= reach { -1 } else { i32::from((v - high).abs() <= reach) };
    chosen.inset(-reach, -reach).has(p).then(|| Grip { x: near(p.x, chosen.x, chosen.right()), y: near(p.y, chosen.y, chosen.bottom()) })
}
/// 拖了 `by` 以后的框：不出屏幕，不小于 `least`。
pub fn dragged(b: Rect, grip: Grip, by: Point, room: Rect, least: f64) -> Rect {
    if grip == (Grip { x: 0, y: 0 }) {
        return rect(hold(b.x + by.x, room.x, room.right() - b.w), hold(b.y + by.y, room.y, room.bottom() - b.h), b.w, b.h);
    }
    let (mut l, mut r, mut t, mut d) = (b.x, b.right(), b.y, b.bottom());
    if grip.x < 0 { l = (l + by.x).max(room.x).min(r - least) } else if grip.x > 0 { r = (r + by.x).min(room.right()).max(l + least) }
    if grip.y < 0 { t = (t + by.y).max(room.y).min(d - least) } else if grip.y > 0 { d = (d + by.y).min(room.bottom()).max(t + least) }
    Rect::edges(l, t, r, d)
}
/// 换成想要的大小，中心不动，放不下就往里挪。
pub fn sized(b: Rect, to: Size, room: Rect) -> Rect {
    let (w, h) = (to.w.min(room.w), to.h.min(room.h));
    rect(hold(b.mid().x - w / 2.0, room.x, room.right() - w), hold(b.mid().y - h / 2.0, room.y, room.bottom() - h), w, h).round()
}

/// 屏幕上的一个窗口。`top` 是菜单、弹出来的这些，平常的窗口不是。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Open {
    pub frame: Rect,
    pub id: isize,
    pub top: bool,
    pub app: String,
}
/// 被别的窗口压着的。上面是它自己弹出来的菜单时不算：单独拍就没有菜单了。
pub fn covered(open: &[Open]) -> Vec<isize> {
    open.iter().enumerate().filter(|(n, one)| {
        let above: Vec<_> = open[..*n].iter().filter(|a| { let both = a.frame.cut(one.frame); both.w > 8.0 && both.h > 8.0 }).collect();
        !one.top && !above.is_empty() && above.iter().all(|a| !a.top)
    }).map(|(_, one)| one.id).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    const ALL: Rect = rect(0.0, 0.0, 1000.0, 600.0);

    #[test]
    fn locks_the_ratio_inside_the_screen() {
        assert_eq!(locked(pt(900.0, 100.0), pt(990.0, 500.0), 16.0 / 9.0, ALL, None, None), rect(900.0, 100.0, 100.0, 56.25));
        assert_eq!(locked(pt(500.0, 300.0), pt(400.0, 250.0), 1.0, ALL, None, None), rect(400.0, 200.0, 100.0, 100.0));
        // 屏幕在主屏左边，坐标是负的
        let left = rect(-1920.0, -200.0, 1920.0, 1080.0);
        assert_eq!(locked(pt(-100.0, 0.0), pt(50.0, 90.0), 1.0, left, None, None), rect(-100.0, 0.0, 100.0, 100.0));
    }
    #[test]
    fn keeps_the_bars_apart_and_on_screen() {
        for one in [ALL, rect(0.0, 0.0, 40.0, 30.0), rect(900.0, 540.0, 90.0, 50.0), rect(100.0, 60.0, 300.0, 500.0), rect(300.0, 200.0, 200.0, 100.0)] {
            let (bar, sizes) = bar_places(one, ALL, size(480.0, 90.0), Some(size(330.0, 30.0)));
            assert!(!bar.meets(sizes) && ALL.holds(bar) && ALL.holds(sizes), "{one:?} {bar:?} {sizes:?}");
        }
    }
    #[test]
    fn stacks_cards_from_the_corner() {
        let cards = [size(224.0, 140.0), size(224.0, 120.0), size(224.0, 168.0), size(224.0, 168.0)];
        assert_eq!(card_places(&cards, "tr", ALL, 1.0), [rect(760.0, 16.0, 224.0, 140.0), rect(760.0, 166.0, 224.0, 120.0), rect(760.0, 296.0, 224.0, 168.0)]);
        assert_eq!(card_places(&cards[..1], "bl", ALL, 1.0), [rect(16.0, 444.0, 224.0, 140.0)]);
        assert_eq!(card_places(&[size(448.0, 280.0)], "br", rect(-1920.0, 0.0, 1920.0, 1080.0), 2.0), [rect(-480.0, 768.0, 448.0, 280.0)]);
    }
    #[test]
    fn moves_and_resizes_the_recording_frame() {
        let (room, b) = (rect(0.0, 0.0, 1000.0, 700.0), rect(100.0, 300.0, 400.0, 300.0));
        assert_eq!(grip(pt(101.0, 301.0), b, 9.0), Some(Grip { x: -1, y: -1 }));
        assert_eq!((grip(pt(300.0, 450.0), b, 9.0), grip(pt(700.0, 450.0), b, 9.0)), (Some(Grip { x: 0, y: 0 }), None));
        let go = |x, y, dx, dy| dragged(b, Grip { x, y }, pt(dx, dy), room, 60.0);
        assert_eq!(go(0, 0, 9999.0, 9999.0), rect(600.0, 400.0, 400.0, 300.0));
        assert_eq!(go(1, 0, -9999.0, 50.0), rect(100.0, 300.0, 60.0, 300.0));
        assert_eq!(go(-1, -1, -50.0, -50.0), rect(50.0, 250.0, 450.0, 350.0));
        assert_eq!(sized(b, size(960.0, 540.0), room), rect(0.0, 160.0, 960.0, 540.0));
    }
    #[test]
    fn knows_which_windows_are_covered() {
        let one = |x: f64, id, top| Open { frame: rect(x, 0.0, 100.0, 100.0), id, top, app: String::new() };
        assert_eq!(covered(&[one(0.0, 1, false), one(50.0, 2, false), one(300.0, 3, true), one(320.0, 4, false), one(600.0, 5, false)]), [2]);
    }
}
