//! 屏幕浮层里只算数的部分：几何、量距离、画笔、提词、快捷键单子。不碰 Windows，Mac 上也能跑测试。
//! 对应 Swift 那边的 `HintRules`、`PromptPlace`、`PromptFollow`、`shared/capture/Marks`、`shared/native/Freeze`。

pub mod draw;
pub mod film;
pub mod keys;
pub mod prompt;
pub mod sheet;
pub mod shot;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct At {
    pub x: f64,
    pub y: f64,
}
pub const fn at(x: f64, y: f64) -> At {
    At { x, y }
}
impl At {
    pub fn far(self, other: At) -> f64 {
        (self.x - other.x).hypot(self.y - other.y)
    }
}

/// 一块地方，左上角起，往下是正的。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
pub const fn area(x: f64, y: f64, w: f64, h: f64) -> Area {
    Area { x, y, w, h }
}
impl Area {
    pub fn right(self) -> f64 {
        self.x + self.w
    }
    pub fn bottom(self) -> f64 {
        self.y + self.h
    }
    pub fn middle(self) -> At {
        at(self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
    pub fn contains(self, p: At) -> bool {
        p.x >= self.x && p.x < self.right() && p.y >= self.y && p.y < self.bottom()
    }
    /// 四边各往里收，负的是往外放。
    pub fn inset(self, x: f64, y: f64) -> Area {
        area(self.x + x, self.y + y, self.w - x * 2.0, self.h - y * 2.0)
    }
    pub fn joined(self, other: Area) -> Area {
        let (x, y) = (self.x.min(other.x), self.y.min(other.y));
        area(x, y, self.right().max(other.right()) - x, self.bottom().max(other.bottom()) - y)
    }
    pub fn touches(self, other: Area) -> bool {
        self.x < other.right() && other.x < self.right() && self.y < other.bottom() && other.y < self.bottom()
    }
    /// 两个角围出来的。
    pub fn between(a: At, b: At) -> Area {
        area(a.x.min(b.x), a.y.min(b.y), (a.x - b.x).abs(), (a.y - b.y).abs())
    }
}

/// 宽高比是 `ratio` 的最大一块，放在正中。
pub fn framed(all: Area, ratio: f64) -> Area {
    let (w, h) = if all.w / ratio > all.h { (all.h * ratio, all.h) } else { (all.w, all.w / ratio) };
    area(all.x + (all.w - w) / 2.0, all.y + (all.h - h) / 2.0, w, h)
}
/// 宽 `w` 高 `h` 的画面铺满 `room`，多出来的裁掉：留下画面的哪一块，按 0 到 1 写。
pub fn filled(w: f64, h: f64, room_w: f64, room_h: f64) -> Area {
    framed(area(0.0, 0.0, 1.0, 1.0), room_w / room_h * h / w)
}
/// 说明放在鼠标旁边，靠边时换到另一侧。
pub fn beside(p: At, w: f64, h: f64, room: Area) -> Area {
    let x = if p.x + 16.0 + w > room.right() - 8.0 { p.x - 16.0 - w } else { p.x + 16.0 };
    let y = if p.y + 16.0 + h > room.bottom() - 8.0 { p.y - 16.0 - h } else { p.y + 16.0 };
    area(x, y, w, h)
}
/// 点一下荡开的那一圈：过了几秒时多大、多明显。`still` 是用户关了动画，只淡出不放大。
pub fn ripple(gone: f64, still: bool) -> Option<(f64, f64)> {
    let part = gone / 0.45;
    if !(0.0..1.0).contains(&part) {
        return None;
    }
    let eased = 1.0 - (1.0 - part).powi(2);
    Some((if still { 1.0 } else { 0.4 + 1.3 * eased }, 1.0 - eased))
}
/// 往目标走一步，正好 `length` 秒走完全程。
pub fn faded(now: f64, to: f64, full: f64, gone: f64, length: f64) -> f64 {
    let step = if length <= 0.0 { full } else { full * gone / length };
    if (to - now).abs() <= step { to } else { now + step * (to - now).signum() }
}

/// SDK 说的屏幕位置是点，还是几块屏接起来算的；系统给的是像素。照界面框架的办法换过去：主屏在 0,0，别的贴着挨着的那块。
/// `all` 第一块是主屏。
pub fn in_points(all: &[(Area, f64)]) -> Vec<At> {
    let first = all.first().map_or(1.0, |(_, scale)| *scale);
    let mut found: Vec<At> = all.iter().map(|(one, _)| at(one.x / first, one.y / first)).collect();
    let mut placed: Vec<bool> = (0..all.len()).map(|n| n == 0).collect();
    while let Some((child, spot)) = (0..all.len()).filter(|n| !placed[*n]).find_map(|n| (0..all.len()).filter(|m| placed[*m]).find_map(|m| next_to(all[m], found[m], all[n])).map(|spot| (n, spot))) {
        (found[child], placed[child]) = (spot, true);
    }
    found
}
fn next_to((mum, big): (Area, f64), own: At, (one, small): (Area, f64)) -> Option<At> {
    let beside = one.y < mum.bottom() && mum.y < one.bottom();
    let above = one.x < mum.right() && mum.x < one.right();
    let (x, y) = (own.x + (one.x - mum.x) / big, own.y + (one.y - mum.y) / big);
    if beside && one.x == mum.right() {
        Some(at(own.x + mum.w / big, y))
    } else if beside && one.right() == mum.x {
        Some(at(own.x - one.w / small, y))
    } else if above && one.y == mum.bottom() {
        Some(at(x, own.y + mum.h / big))
    } else if above && one.bottom() == mum.y {
        Some(at(x, own.y - one.h / small))
    } else {
        None
    }
}
/// 离 `p` 最近的是第几个。
pub fn nearest(all: &[At], p: At) -> Option<usize> {
    (0..all.len()).min_by(|a, b| all[*a].far(p).total_cmp(&all[*b].far(p)))
}

/// 一个窗口是不是把整块屏挡住了。边上差几个像素也算；任务栏那一条不算。
pub fn covers(window: Area, screen: Area, work: Area) -> bool {
    let holds = |inner: Area| window.x <= inner.x + 4.0 && window.y <= inner.y + 4.0 && window.right() >= inner.right() - 4.0 && window.bottom() >= inner.bottom() - 4.0;
    holds(screen) || holds(work)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_frame_fits_inside_and_stays_centered() {
        assert_eq!(framed(area(0.0, 0.0, 1920.0, 1080.0), 16.0 / 9.0), area(0.0, 0.0, 1920.0, 1080.0));
        assert_eq!(framed(area(0.0, 0.0, 1920.0, 1080.0), 1.0), area(420.0, 0.0, 1080.0, 1080.0));
        assert_eq!(framed(area(-100.0, 50.0, 100.0, 100.0), 2.0), area(-100.0, 75.0, 100.0, 50.0));
    }
    #[test]
    fn a_picture_fills_the_screen_and_loses_only_its_edges() {
        assert_eq!(filled(1920.0, 1080.0, 3840.0, 2160.0), area(0.0, 0.0, 1.0, 1.0));
        assert_eq!(filled(1000.0, 1000.0, 2000.0, 1000.0), area(0.0, 0.25, 1.0, 0.5));
        assert_eq!(filled(2000.0, 1000.0, 1000.0, 1000.0), area(0.25, 0.0, 0.5, 1.0));
    }
    #[test]
    fn notes_turn_around_at_the_edge() {
        let room = area(0.0, 0.0, 400.0, 300.0);
        assert_eq!(beside(at(10.0, 10.0), 100.0, 30.0, room), area(26.0, 26.0, 100.0, 30.0));
        assert_eq!(beside(at(380.0, 290.0), 100.0, 30.0, room), area(264.0, 244.0, 100.0, 30.0));
    }
    #[test]
    fn a_ripple_grows_fades_and_ends() {
        assert_eq!(ripple(0.0, false), Some((0.4, 1.0)));
        assert!(ripple(0.2, false).unwrap().0 > ripple(0.1, false).unwrap().0 && ripple(0.2, false).unwrap().1 < ripple(0.1, false).unwrap().1);
        assert_eq!(ripple(0.2, true).unwrap().0, 1.0);
        assert_eq!((ripple(0.45, false), ripple(-0.1, false)), (None, None));
    }
    #[test]
    fn fading_stops_exactly_at_the_target() {
        assert_eq!(faded(0.0, 0.5, 0.5, 0.1, 0.2), 0.25);
        assert_eq!(faded(0.45, 0.5, 0.5, 0.1, 0.2), 0.5);
        assert_eq!(faded(0.5, 0.0, 0.5, 0.01, 0.0), 0.0, "关了动画一下到位");
    }
    #[test]
    fn screens_of_different_density_are_laid_side_by_side() {
        let main = (area(0.0, 0.0, 3840.0, 2160.0), 2.0);
        let right = (area(3840.0, 0.0, 1920.0, 1080.0), 1.0);
        let left = (area(-2880.0, 300.0, 2880.0, 1800.0), 1.5);
        let up = (area(0.0, -1080.0, 1920.0, 1080.0), 1.0);
        assert_eq!(in_points(&[main, left, up, right]), [at(0.0, 0.0), at(-1920.0, 150.0), at(0.0, -1080.0), at(1920.0, 0.0)]);
        // 挨着的那块后来才摆好，也找得到
        let far = (area(5760.0, 0.0, 1920.0, 1080.0), 1.0);
        assert_eq!(in_points(&[main, far, right])[1], at(3840.0, 0.0));
        assert!(in_points(&[]).is_empty());
    }
    #[test]
    fn the_nearest_screen_is_chosen() {
        let all = [at(0.0, 0.0), at(1920.0, 0.0)];
        assert_eq!((nearest(&all, at(1919.0, 3.0)), nearest(&all, at(0.0, 0.0)), nearest(&[], at(0.0, 0.0))), (Some(1), Some(0), None));
    }
    #[test]
    fn a_maximized_window_covers_even_with_the_taskbar_showing() {
        let (screen, work) = (area(0.0, 0.0, 1920.0, 1080.0), area(0.0, 0.0, 1920.0, 1032.0));
        assert!(covers(area(-8.0, -8.0, 1936.0, 1048.0), screen, work));
        assert!(covers(screen, screen, work));
        assert!(!covers(area(0.0, 0.0, 960.0, 1080.0), screen, work));
    }
    #[test]
    fn areas_join_and_touch() {
        assert_eq!(area(0.0, 0.0, 10.0, 10.0).joined(area(-5.0, 5.0, 5.0, 20.0)), area(-5.0, 0.0, 15.0, 25.0));
        assert!(area(0.0, 0.0, 10.0, 10.0).touches(area(9.0, 9.0, 5.0, 5.0)) && !area(0.0, 0.0, 10.0, 10.0).touches(area(10.0, 0.0, 5.0, 5.0)));
        assert_eq!(Area::between(at(5.0, 1.0), at(1.0, 4.0)), area(1.0, 1.0, 4.0, 3.0));
        assert!(area(-10.0, -10.0, 5.0, 5.0).contains(at(-6.0, -6.0)) && !area(-10.0, -10.0, 5.0, 5.0).contains(at(-5.0, -6.0)));
    }
}
