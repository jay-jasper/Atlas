//! 定住的一块屏幕，按像素读：量空当、收紧框、写颜色。

use super::{Area, area};

pub struct Shot {
    pub width: usize,
    pub height: usize,
    /// 每个像素是 `0x00RRGGBB`，第一个是左上角。
    pub dots: Vec<u32>,
}
fn alike(a: u32, b: u32, slack: i32) -> bool {
    [16, 8, 0].iter().all(|by| ((a >> by & 0xFF) as i32 - (b >> by & 0xFF) as i32).abs() <= slack)
}
impl Shot {
    /// 出了边就给最近的那个。
    pub fn dot(&self, x: i64, y: i64) -> u32 {
        let clamp = |n: i64, most: usize| n.clamp(0, most as i64 - 1) as usize;
        self.dots[clamp(y, self.height) * self.width + clamp(x, self.width)] & 0xFF_FFFF
    }
    pub fn holds(&self, x: i64, y: i64) -> bool {
        x >= 0 && y >= 0 && x < self.width as i64 && y < self.height as i64
    }
    /// 从这一点往四边走，颜色一变就停。右和下不含。
    pub fn gap(&self, x: i64, y: i64, slack: i32) -> Area {
        let from = self.dot(x, y);
        let same = |x, y| alike(from, self.dot(x, y), slack);
        let (mut left, mut right, mut top, mut bottom) = (x, x + 1, y, y + 1);
        while left > 0 && same(left - 1, y) {
            left -= 1;
        }
        while right < self.width as i64 && same(right, y) {
            right += 1;
        }
        while top > 0 && same(x, top - 1) {
            top -= 1;
        }
        while bottom < self.height as i64 && same(x, bottom) {
            bottom += 1;
        }
        area(left as f64, top as f64, (right - left) as f64, (bottom - top) as f64)
    }
    /// 把框收紧到里面的东西：四边和框角颜色一样的都去掉。
    pub fn shrink(&self, wanted: Area, slack: i32) -> Area {
        let (mut x0, mut y0) = (wanted.x.max(0.0) as i64, wanted.y.max(0.0) as i64);
        let (mut x1, mut y1) = ((wanted.right() as i64).min(self.width as i64), (wanted.bottom() as i64).min(self.height as i64));
        if x1 <= x0 || y1 <= y0 {
            return wanted;
        }
        let back = self.dot(x0, y0);
        let row = |x0, x1, y| (x0..x1).all(|x| alike(back, self.dot(x, y), slack));
        let column = |y0, y1, x| (y0..y1).all(|y| alike(back, self.dot(x, y), slack));
        while y0 < y1 && row(x0, x1, y0) {
            y0 += 1;
        }
        while y1 > y0 && row(x0, x1, y1 - 1) {
            y1 -= 1;
        }
        while x0 < x1 && column(y0, y1, x0) {
            x0 += 1;
        }
        while x1 > x0 && column(y0, y1, x1 - 1) {
            x1 -= 1;
        }
        if x1 > x0 && y1 > y0 { area(x0 as f64, y0 as f64, (x1 - x0) as f64, (y1 - y0) as f64) } else { wanted }
    }
    /// 切一块出来，每个像素三个字节。框要在里面。
    pub fn cut(&self, part: Area) -> (u32, u32, Vec<u8>) {
        let (x, y, w, h) = (part.x as usize, part.y as usize, part.w as usize, part.h as usize);
        let bytes = (y..y + h).flat_map(|row| &self.dots[row * self.width + x..][..w]).flat_map(|dot| [(dot >> 16) as u8, (dot >> 8) as u8, *dot as u8]).collect();
        (w as u32, h as u32, bytes)
    }
}
pub fn hex(dot: u32) -> String {
    format!("#{:06X}", dot & 0xFF_FFFF)
}
/// 写成 Display P3，和 Mac 那边一样。Windows 截到的按 sRGB 算。
pub fn p3(dot: u32) -> String {
    let linear = [16, 8, 0].map(|by| {
        let c = f64::from(dot >> by & 0xFF) / 255.0;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    });
    let part = |row: [f64; 3]| {
        let c: f64 = row.iter().zip(linear).map(|(a, b)| a * b).sum();
        let c = if c <= 0.003_130_8 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
        (c.clamp(0.0, 1.0) * 1e6).round() / 1e6
    };
    // 两种颜色的白点一样，中间只差这一个矩阵
    let [r, g, b] = [[0.822_461_97, 0.177_538_03, 0.0], [0.033_194_2, 0.966_805_8, 0.0], [0.017_082_63, 0.072_397_44, 0.910_519_93]].map(part);
    format!("color(display-p3 {r} {g} {b})")
}

/// 量好的一段，按像素记。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Measured {
    pub area: Area,
    /// 点的是哪个像素；框没有。
    pub point: Option<(i64, i64)>,
}
/// 按点算的，或者按像素算的大小。高分屏上按点量会有零头。
pub fn sized(one: Area, scale: f64, points: bool) -> (f64, f64) {
    if points { (one.w / scale, one.h / scale) } else { (one.w, one.h) }
}
pub fn written((w, h): (f64, f64)) -> String {
    let one = |n: f64| if n == n.round() { format!("{n:.0}") } else { format!("{n:.1}") };
    format!("{} × {}", one(w), one(h))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 白底上一块 4×2 的黑，左上角在 3,2。
    fn shot() -> Shot {
        let dots = (0..80).map(|n| if (3..7).contains(&(n % 10)) && (2..4).contains(&(n / 10)) { 0 } else { 0xFF_FFFF }).collect();
        Shot { width: 10, height: 8, dots }
    }

    #[test]
    fn a_gap_runs_until_the_color_changes() {
        assert_eq!(shot().gap(1, 2, 6), area(0.0, 0.0, 3.0, 8.0));
        assert_eq!(shot().gap(4, 6, 6), area(0.0, 4.0, 10.0, 4.0));
        assert_eq!(shot().gap(4, 3, 6), area(3.0, 2.0, 4.0, 2.0));
        assert_eq!(shot().gap(0, 0, 255), area(0.0, 0.0, 10.0, 8.0));
    }
    #[test]
    fn faint_lines_need_more_sensitivity() {
        let faint = Shot { width: 3, height: 1, dots: vec![0xFFFFFF, 0xFAFAFA, 0xFFFFFF] };
        assert_eq!((faint.gap(0, 0, 6).w, faint.gap(0, 0, 4).w), (3.0, 1.0));
    }
    #[test]
    fn a_loose_box_tightens_around_its_content() {
        assert_eq!(shot().shrink(area(1.0, 0.0, 8.0, 7.0), 6), area(3.0, 2.0, 4.0, 2.0));
        let empty = area(0.0, 5.0, 4.0, 2.0);
        assert_eq!(shot().shrink(empty, 6), empty, "里面什么都没有就照用户框的");
        assert_eq!(shot().shrink(area(-5.0, -5.0, 100.0, 100.0), 6), area(3.0, 2.0, 4.0, 2.0));
    }
    #[test]
    fn dots_outside_are_the_nearest_ones() {
        assert_eq!((shot().dot(-5, 2), shot().dot(4, 2), shot().dot(99, 99)), (0xFFFFFF, 0, 0xFFFFFF));
        assert!(shot().holds(9, 7) && !shot().holds(10, 7) && !shot().holds(0, -1));
    }
    #[test]
    fn a_cut_keeps_rows_and_channels_in_order() {
        let shot = Shot { width: 2, height: 2, dots: vec![0x010203, 0x040506, 0x070809, 0x0A0B0C] };
        assert_eq!(shot.cut(area(1.0, 0.0, 1.0, 2.0)), (1, 2, vec![4, 5, 6, 10, 11, 12]));
    }
    #[test]
    fn colors_are_written_in_p3() {
        assert_eq!((hex(0x0A80FF), p3(0xFFFFFF), p3(0)), ("#0A80FF".into(), "color(display-p3 1 1 1)".into(), "color(display-p3 0 0 0)".into()));
        let red: Vec<f64> = p3(0xFF0000)[17..].trim_end_matches(')').split(' ').map(|n| n.parse().unwrap()).collect();
        assert!((red[0] - 0.9175).abs() < 0.001 && (red[1] - 0.2003).abs() < 0.001 && (red[2] - 0.1386).abs() < 0.001, "{red:?}");
    }
    #[test]
    fn sizes_follow_the_unit() {
        let one = area(0.0, 0.0, 25.0, 40.0);
        assert_eq!((written(sized(one, 2.0, true)), written(sized(one, 2.0, false))), ("12.5 × 20".into(), "25 × 40".into()));
    }
}
