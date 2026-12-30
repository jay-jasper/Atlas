//! 算窗口该放在哪。坐标都是点，主屏左上角为原点，向下为正。

use serde::{Deserialize, Serialize};

/// 左、上、宽、高。
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(from = "[f64; 4]", into = "[f64; 4]")]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl From<[f64; 4]> for Rect {
    fn from([x, y, w, h]: [f64; 4]) -> Self {
        Rect { x, y, w, h }
    }
}

impl From<Rect> for [f64; 4] {
    fn from(r: Rect) -> Self {
        [r.x, r.y, r.w, r.h]
    }
}

impl Rect {
    pub fn right(&self) -> f64 {
        self.x + self.w
    }
    pub fn bottom(&self) -> f64 {
        self.y + self.h
    }
    pub fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }
    /// 重叠的面积。
    fn overlap(&self, other: &Rect) -> f64 {
        let w = self.right().min(other.right()) - self.x.max(other.x);
        let h = self.bottom().min(other.bottom()) - self.y.max(other.y);
        w.max(0.0) * h.max(0.0)
    }
    /// 每条边相差都不超过 `by`。
    pub fn near(&self, other: &Rect, by: f64) -> bool {
        [(self.x, other.x), (self.y, other.y), (self.w, other.w), (self.h, other.h)].iter().all(|(a, b)| (a - b).abs() <= by)
    }
    pub fn is_finite(&self) -> bool {
        <[f64; 4]>::from(*self).iter().all(|n| n.is_finite())
    }
}

/// 一块屏幕：整块，和去掉菜单栏、程序坞以后能放窗口的部分。
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Screen {
    pub frame: Rect,
    pub area: Rect,
}

/// 屏幕的比例换成点。`margin` 是离屏幕边的距离，`gap` 是两个窗口之间的距离。
pub fn place(area: Rect, frame: Rect, gap: f64, margin: f64) -> Rect {
    let margin = margin.clamp(0.0, area.w.min(area.h) / 4.0);
    let inner = Rect { x: area.x + margin, y: area.y + margin, w: area.w - 2.0 * margin, h: area.h - 2.0 * margin };
    // 不靠屏幕边的那一侧，和邻居各让一半
    let half = |at: f64| if at > 0.001 && at < 0.999 { gap.max(0.0) / 2.0 } else { 0.0 };
    let left = (inner.x + frame.x * inner.w + half(frame.x)).round();
    let top = (inner.y + frame.y * inner.h + half(frame.y)).round();
    let right = (inner.x + frame.right() * inner.w - half(frame.right())).round();
    let bottom = (inner.y + frame.bottom() * inner.h - half(frame.bottom())).round();
    Rect { x: left, y: top, w: (right - left).max(1.0), h: (bottom - top).max(1.0) }
}

/// 窗口比目标大，放不进去：原来靠哪边就贴哪边，不超出屏幕。
pub fn settle(area: Rect, target: Rect, actual: Rect) -> Rect {
    let along = |start: f64, size: f64, from: f64, to: f64, real: f64| {
        let far = to - (start + size);
        let near = start - from;
        let at = if near <= far { start } else { start + size - real };
        at.min(to - real).max(from)
    };
    Rect {
        x: if actual.w > target.w + 1.0 { along(target.x, target.w, area.x, area.right(), actual.w) } else { target.x },
        y: if actual.h > target.h + 1.0 { along(target.y, target.h, area.y, area.bottom(), actual.h) } else { target.y },
        ..actual
    }
}

/// 窗口在哪块屏：重叠最多的；一点都不重叠就找最近的。
pub fn screen_of(screens: &[Screen], window: Rect) -> usize {
    let distance = |s: &Screen| {
        let dx = (window.x + window.w / 2.0) - (s.frame.x + s.frame.w / 2.0);
        let dy = (window.y + window.h / 2.0) - (s.frame.y + s.frame.h / 2.0);
        dx.hypot(dy)
    };
    (0..screens.len())
        .max_by(|&a, &b| {
            let (a, b) = (&screens[a], &screens[b]);
            a.frame.overlap(&window).total_cmp(&b.frame.overlap(&window)).then(distance(b).total_cmp(&distance(a)))
        })
        .unwrap_or(0)
}

/// 离屏幕边多近算碰到。
const EDGE: f64 = 5.0;
/// 挨着另一块屏的边，指针会直接滑过去，要宽一些才停得住。
const SEAM: f64 = 24.0;
/// 离角多近算角。
const CORNER: f64 = 80.0;

/// 指针碰到了屏幕的哪里。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Touch {
    /// 第几块屏。
    pub screen: usize,
    pub corner: Option<&'static str>,
    pub side: &'static str,
    /// 从左或从上算，在这条边的几分之几。
    pub along: f64,
    /// 这条边那头是另一块屏，指针可能只是路过。
    pub seam: bool,
}

/// 指针碰到了哪块屏的哪条边、哪个角。
pub fn touch(screens: &[Screen], x: f64, y: f64) -> Option<Touch> {
    let screen = screens.iter().position(|s| s.frame.contains(x, y))?;
    let f = screens[screen].frame;
    let other = |x: f64, y: f64| screens.iter().enumerate().any(|(i, s)| i != screen && s.frame.contains(x, y));
    let sides = [
        ("left", x - f.x, other(f.x - 1.0, y)),
        ("right", f.right() - x, other(f.right() + 1.0, y)),
        ("top", y - f.y, other(x, f.y - 1.0)),
        ("bottom", f.bottom() - y, other(x, f.bottom() + 1.0)),
    ];
    let hit = |&&(_, far, seam): &&(&str, f64, bool)| far <= if seam { SEAM } else { EDGE };
    // 同时碰到两条，先算真的到头的那条
    let &(side, _, seam) = sides.iter().filter(hit).min_by_key(|(.., seam)| *seam)?;
    let [left, right, top, bottom] = sides.map(|(_, far, _)| far <= CORNER);
    let corner = match () {
        _ if left && top => Some("topLeft"),
        _ if right && top => Some("topRight"),
        _ if left && bottom => Some("bottomLeft"),
        _ if right && bottom => Some("bottomRight"),
        _ => None,
    };
    let along = if matches!(side, "left" | "right") { (y - f.y) / f.h } else { (x - f.x) / f.w };
    Some(Touch { screen, corner, side, along, seam })
}

/// 离正中多近就对准。
const NEAR: f64 = 8.0;

/// 窗口的中线靠近屏幕的中线：对准以后在哪，和要画的竖线、横线。占满一个方向的，那个方向不算。
pub fn centered(area: Rect, window: Rect) -> (Rect, [Option<Rect>; 2]) {
    let (x, y) = (area.x + (area.w - window.w) / 2.0, area.y + (area.h - window.h) / 2.0);
    let across = (window.x - x).abs() <= NEAR && window.w < area.w - 1.0;
    let down = (window.y - y).abs() <= NEAR && window.h < area.h - 1.0;
    let to = Rect { x: if across { x.round() } else { window.x }, y: if down { y.round() } else { window.y }, ..window };
    let upright = Rect { x: area.x + area.w / 2.0 - 1.0, w: 2.0, ..area };
    let level = Rect { y: area.y + area.h / 2.0 - 1.0, h: 2.0, ..area };
    (to, [across.then_some(upright), down.then_some(level)])
}

/// 指针底下是第几块；叠着的，选正中离指针最近的。
pub fn under(all: &[Rect], x: f64, y: f64) -> Option<usize> {
    let far = |r: &Rect| (r.x + r.w / 2.0 - x).hypot(r.y + r.h / 2.0 - y);
    (0..all.len()).filter(|&i| all[i].contains(x, y)).min_by(|&a, &b| far(&all[a]).total_cmp(&far(&all[b])))
}

/// 圆环上的八个方向，从右边开始逆时针数。
pub const DIRECTIONS: [&str; 8] = ["right", "topRight", "top", "topLeft", "left", "bottomLeft", "bottom", "bottomRight"];

/// 指针从起点往哪边走了；不够 `reach` 远是 `None`。
pub fn direction(dx: f64, dy: f64, reach: f64) -> Option<&'static str> {
    if dx.hypot(dy) < reach {
        return None;
    }
    // 屏幕上往下是正的，角度往上是正的
    let eighth = ((-dy).atan2(dx) / std::f64::consts::FRAC_PI_4).round() as i32;
    Some(DIRECTIONS[eighth.rem_euclid(8) as usize])
}

/// 一起调大小：窗口从 `old` 变成 `new`，挨着它的 `others` 该变成什么样。`gap` 是两个窗口之间的距离。
pub fn followers(old: Rect, new: Rect, others: &[(u32, Rect)], gap: f64) -> Vec<(u32, Rect)> {
    const LEAST: f64 = 120.0;
    let meets = |a: f64, b: f64| (b - a - gap).abs() <= 4.0;
    // 至少有一半挨着才算并排
    let beside = |a0: f64, a1: f64, b0: f64, b1: f64| a1.min(b1) - a0.max(b0) > (a1 - a0).min(b1 - b0) / 2.0;
    others
        .iter()
        .filter_map(|&(id, o)| {
            let (rows, columns) = (beside(old.y, old.bottom(), o.y, o.bottom()), beside(old.x, old.right(), o.x, o.right()));
            let r = if rows && meets(old.right(), o.x) {
                let x = (new.right() + gap).min(o.right() - LEAST);
                Rect { x, w: o.right() - x, ..o }
            } else if rows && meets(o.right(), old.x) {
                Rect { w: (new.x - gap - o.x).max(LEAST), ..o }
            } else if columns && meets(old.bottom(), o.y) {
                let y = (new.bottom() + gap).min(o.bottom() - LEAST);
                Rect { y, h: o.bottom() - y, ..o }
            } else if columns && meets(o.bottom(), old.y) {
                Rect { h: (new.y - gap - o.y).max(LEAST), ..o }
            } else {
                return None;
            };
            (!r.near(&o, 0.5)).then_some((id, r))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: Rect = Rect { x: 0.0, y: 34.0, w: 2056.0, h: 1218.0 };
    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn neighbours_meet_without_overlap() {
        let left = place(AREA, r(0.0, 0.0, 0.5, 1.0), 0.0, 0.0);
        let right = place(AREA, r(0.5, 0.0, 0.5, 1.0), 0.0, 0.0);
        assert_eq!((left, right.x, right.right()), (r(0.0, 34.0, 1028.0, 1218.0), 1028.0, 2056.0));
        // 宽度除不尽时也不留缝
        let area = r(-1920.0, 0.0, 1919.0, 1055.0);
        let thirds: Vec<Rect> = [0.0, 1.0, 2.0].map(|i| place(area, r(i / 3.0, 0.0, 1.0 / 3.0, 1.0), 0.0, 0.0)).into();
        assert_eq!((thirds[0].right(), thirds[1].right(), thirds[2].right()), (thirds[1].x, thirds[2].x, -1.0));
    }

    #[test]
    fn gap_only_between_windows_and_margin_only_at_the_edge() {
        let left = place(AREA, r(0.0, 0.0, 0.5, 1.0), 10.0, 20.0);
        let right = place(AREA, r(0.5, 0.0, 0.5, 1.0), 10.0, 20.0);
        assert_eq!((left.x, left.y, right.right(), left.bottom()), (20.0, 54.0, 2036.0, 1232.0));
        assert_eq!(right.x - left.right(), 10.0);
    }

    #[test]
    fn eight_directions() {
        let at = |dx, dy| direction(dx, dy, 30.0);
        assert_eq!([at(50.0, 5.0), at(40.0, -40.0), at(0.0, -50.0), at(-50.0, 1.0), at(-50.0, -1.0), at(0.0, 50.0), at(40.0, 40.0)].map(Option::unwrap), [
            "right", "topRight", "top", "left", "left", "bottom", "bottomRight",
        ]);
        assert_eq!(at(10.0, 10.0), None);
    }

    #[test]
    fn windows_side_by_side_resize_together() {
        let (left, right) = (r(0.0, 0.0, 500.0, 800.0), r(510.0, 0.0, 490.0, 800.0));
        let wider = r(0.0, 0.0, 600.0, 800.0);
        assert_eq!(followers(left, wider, &[(7, right)], 10.0), [(7, r(610.0, 0.0, 390.0, 800.0))]);
        assert_eq!(followers(right, r(400.0, 0.0, 600.0, 800.0), &[(1, left)], 10.0), [(1, r(0.0, 0.0, 390.0, 800.0))]);
        // 拖的是另一条边，或者不挨着
        assert_eq!(followers(left, r(50.0, 0.0, 450.0, 800.0), &[(7, right)], 10.0), []);
        assert_eq!(followers(left, wider, &[(7, r(700.0, 0.0, 100.0, 800.0))], 10.0), []);
        assert_eq!(followers(left, wider, &[(7, r(510.0, 780.0, 490.0, 800.0))], 10.0), []);
        // 不会挤没
        assert_eq!(followers(left, r(0.0, 0.0, 990.0, 800.0), &[(7, right)], 10.0), [(7, r(880.0, 0.0, 120.0, 800.0))]);
    }

    #[test]
    fn too_big_windows_stay_on_their_side() {
        let target = place(AREA, r(2.0 / 3.0, 0.0, 1.0 / 3.0, 1.0), 0.0, 0.0);
        let settled = settle(AREA, target, r(target.x, target.y, 800.0, target.h));
        assert_eq!((settled.right(), settled.w), (2056.0, 800.0));
        let target = place(AREA, r(0.0, 0.0, 1.0 / 3.0, 1.0), 0.0, 0.0);
        assert_eq!(settle(AREA, target, r(0.0, 34.0, 800.0, 1218.0)).x, 0.0);
        // 比整块屏还宽，至少标题栏左边看得见
        assert_eq!(settle(AREA, target, r(0.0, 34.0, 3000.0, 1218.0)).x, 0.0);
    }

    #[test]
    fn finds_the_screen_with_most_of_the_window() {
        let main = Screen { frame: r(0.0, 0.0, 2056.0, 1329.0), area: AREA };
        let above = Screen { frame: r(68.0, -1080.0, 1920.0, 1080.0), area: r(68.0, -1055.0, 1920.0, 1055.0) };
        let screens = [main, above];
        assert_eq!(screen_of(&screens, r(100.0, -300.0, 800.0, 400.0)), 1);
        assert_eq!(screen_of(&screens, r(100.0, -100.0, 800.0, 400.0)), 0);
        assert_eq!(screen_of(&screens, r(100.0, -5000.0, 10.0, 10.0)), 1);
        assert_eq!(screen_of(&[], r(0.0, 0.0, 1.0, 1.0)), 0);
    }

    #[test]
    fn edges_and_corners() {
        let screens = [Screen { frame: r(68.0, -1080.0, 1920.0, 1080.0), area: AREA }];
        let at = |x: f64, y: f64| touch(&screens, x, y).map(|t| t.corner.unwrap_or(t.side));
        assert_eq!(at(1000.0, -500.0), None);
        assert_eq!((at(68.0, -500.0), at(1987.0, -500.0), at(1000.0, -1080.0)), (Some("left"), Some("right"), Some("top")));
        assert_eq!((at(68.0, -1079.0), at(1987.0, -20.0)), (Some("topLeft"), Some("bottomRight")));
        // 角落附近但没碰到边，不算
        assert_eq!(at(100.0, -1050.0), None);
        // 在这条边的哪一截；角上也说得出是哪条边
        let along = |x: f64, y: f64| touch(&screens, x, y).map(|t| (t.side, t.along));
        assert_eq!((along(68.0 + 480.0, -1.0), along(68.0, -540.0)), (Some(("bottom", 0.25)), Some(("left", 0.5))));
        assert_eq!(along(68.0, -1053.0), Some(("left", 0.025)));
    }

    #[test]
    fn the_edge_between_two_screens() {
        // 右边那块矮一些，低 200 点
        let screens = [r(0.0, 0.0, 1000.0, 1000.0), r(1000.0, 200.0, 800.0, 600.0)].map(|frame| Screen { frame, area: frame });
        let at = |x: f64, y: f64| touch(&screens, x, y).map(|t| (t.screen, t.corner.unwrap_or(t.side), t.seam));
        // 两边各自能贴，而且比到头的边宽
        assert_eq!((at(980.0, 500.0), at(1020.0, 500.0)), (Some((0, "right", true)), Some((1, "left", true))));
        assert_eq!((at(970.0, 500.0), at(1030.0, 500.0)), (None, None));
        // 同一条边上没挨着的那截，还是到头的边
        assert_eq!((at(980.0, 100.0), at(998.0, 100.0)), (None, Some((0, "right", false))));
        // 角上：上边到头了就不用等
        assert_eq!((at(1010.0, 201.0), at(1010.0, 240.0)), (Some((1, "topLeft", false)), Some((1, "topLeft", true))));
    }

    #[test]
    fn lines_up_with_the_middle() {
        let area = r(0.0, 40.0, 1000.0, 800.0);
        let (to, [upright, level]) = centered(area, r(305.0, 100.0, 400.0, 300.0));
        assert_eq!((to, upright, level), (r(300.0, 100.0, 400.0, 300.0), Some(r(499.0, 40.0, 2.0, 800.0)), None));
        let (to, [upright, level]) = centered(area, r(100.0, 284.0, 400.0, 300.0));
        assert_eq!((to, upright, level), (r(100.0, 290.0, 400.0, 300.0), None, Some(r(0.0, 439.0, 1000.0, 2.0))));
        assert_eq!(centered(area, r(309.0, 100.0, 400.0, 300.0)).1, [None, None]);
        // 和屏幕一样高的，左右拖时不一直亮着横线
        assert_eq!(centered(area, r(100.0, 40.0, 400.0, 800.0)).1, [None, None]);
    }

    #[test]
    fn overlapping_areas_pick_the_nearest_middle() {
        let all = [r(0.0, 0.0, 600.0, 800.0), r(400.0, 0.0, 600.0, 800.0)];
        assert_eq!([(100.0, 10.0), (450.0, 10.0), (550.0, 10.0), (1200.0, 10.0)].map(|(x, y)| under(&all, x, y)), [Some(0), Some(0), Some(1), None]);
    }
}
