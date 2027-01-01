//! 遮住的地方在哪、什么时候有，每路声音多大。时间都是录像里的第几秒，剪中间、变速都不用管。

use std::collections::HashMap;

use serde_json::Value;

use crate::{geo::{Rect, Size, rect, size}, pixels::{Pixels, ink}};

/// 遮住的一块。跟着录像走，放大时一起放大。
#[derive(Clone, Debug, PartialEq)]
pub struct Mask {
    from: f64,
    to: f64,
    part: Rect,
    /// `blur` 或者 `#…`。
    pub fill: String,
}
/// 前后各多遮一帧，时间差一点点时宁可多遮。
const SLACK: f64 = 1.0 / 30.0;
impl Mask {
    pub fn of(d: &Value) -> Option<Mask> {
        let n = |key: &str| d[key].as_f64();
        let one = Mask { from: n("from")?, to: n("to")?, part: rect(n("x")?, n("y")?, n("w")?, n("h")?), fill: d["fill"].as_str().unwrap_or("blur").into() };
        (one.to > one.from && !one.part.empty()).then_some(one)
    }
    pub fn covers(&self, t: f64) -> bool {
        self.from - SLACK <= t && t < self.to + SLACK
    }
    /// 录像里的哪些像素。往外多算两个，边上的颜色也不漏。
    pub fn dots(&self, all: Size) -> Rect {
        rect(self.part.x * all.w, self.part.y * all.h, self.part.w * all.w, self.part.h * all.h).inset(-2.0, -2.0).whole().cut(rect(0.0, 0.0, all.w, all.h))
    }
}
/// 里面的画面不留下来：实色是一块颜色，模糊只剩几个平均色再糊开。
pub fn cover(image: &mut Pixels, mask: &Mask) {
    let b = mask.dots(size(image.w as f64, image.h as f64));
    if b.empty() { return }
    if let Some(color) = ink(&mask.fill) { return image.fill(b, color) }
    let (across, down) = blots(b);
    let mut small = image.blocks(b, across, down);
    // 只留 32 级，再少一点能还原的
    small.data.iter_mut().for_each(|v| *v = if *v == 255 { 255 } else { *v / 8 * 8 });
    small.data.iter_mut().skip(3).step_by(4).for_each(|a| *a = 255);
    let soft = small.resized(b.w as usize, b.h as usize, image::imageops::FilterType::Triangle);
    image.lay(&soft, b.x as i64, b.y as i64);
}
/// 模糊用几个色块，最多 4×4。真的把里面的内容扔掉：小小的几个平均色算不回原来的字。
pub fn blots(b: Rect) -> (usize, usize) {
    let most = b.w.max(b.h).max(1.0);
    let n = |v: f64| (4.0 * v / most).round().max(1.0) as usize;
    (n(b.w), n(b.h))
}
/// 每路多大声，1 是原来的，最大 2。
#[derive(Clone, Debug, Default)]
pub struct Loud(HashMap<String, f32>);
impl Loud {
    pub fn of(d: &Value) -> Loud {
        Loud(d.as_object().into_iter().flatten().map(|(kind, one)| (kind.clone(), if one["off"] == true { 0.0 } else { one["loud"].as_f64().unwrap_or(1.0).clamp(0.0, 2.0) as f32 })).collect())
    }
    pub fn level(&self, kind: &str) -> f32 {
        self.0.get(kind).copied().unwrap_or(1.0)
    }
}
/// 照写文件时的码率估，还能录几分钟。
pub fn minutes_left(bytes: u64, pixels: f64, fps: u32) -> u64 {
    (bytes as f64 / (f64::from(bits(pixels, fps)) / 8.0) / 60.0) as u64
}
/// 清楚又不太大：每个像素每秒约 0.09 位，文字边缘不糊。
pub fn bits(pixels: f64, fps: u32) -> u32 {
    (pixels * f64::from(fps) * 0.09).clamp(3e6, 60e6) as u32
}
/// 成片的码率。
pub fn film_bits(pixels: f64, fps: f64) -> u32 {
    (pixels * fps * 0.07).clamp(3e6, 50e6) as u32
}
/// 录出来多大：编码器要双数，长边最多 4K。`least` 是编码器最小能收多大。
pub fn film_size(area: Size) -> (u32, u32) {
    let shrink = (3840.0 / area.w).min(3840.0 / area.h).min(1.0);
    let even = |v: f64| (((v * shrink) / 2.0).floor() * 2.0).max(64.0) as u32;
    (even(area.w), even(area.h))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn what_is_covered_cannot_be_seen() {
        // 一道白和蓝的分界，遮了以后一格一格都是慢慢变的
        let mut image = Pixels::filled(400, 200, [255; 3]);
        image.fill(rect(210.0, 0.0, 190.0, 200.0), [0, 0, 128]);
        let one = |fill: &str| { let mut out = image.clone(); cover(&mut out, &Mask::of(&json!({ "from": 0.0, "to": 1.0, "x": 0.25, "y": 0.25, "w": 0.5, "h": 0.5, "fill": fill })).unwrap()); out };
        let blur = one("blur");
        let jump = (100..299).map(|x| blur.rgb(x, 100)[0].abs_diff(blur.rgb(x + 1, 100)[0])).max().unwrap();
        assert!(jump < 12, "{jump}");
        assert_eq!((blur.rgb(50, 100), blur.rgb(210, 10)), ([255; 3], [0, 0, 128]));
        let solid = one("#FF00FF");
        assert!((98..302).all(|x| solid.rgb(x, 100) == [255, 0, 255]));
    }

    #[test]
    fn masks_cover_a_little_more() {
        let mask = Mask::of(&json!({ "from": 1.0, "to": 2.0, "x": 0.25, "y": 0.25, "w": 0.5, "h": 0.25 })).unwrap();
        assert_eq!(mask.dots(size(1000.0, 800.0)), rect(248.0, 198.0, 504.0, 204.0));
        assert_eq!([0.98, 0.95, 2.02, 2.04].map(|t| mask.covers(t)), [true, false, true, false]);
        assert_eq!((blots(rect(0.0, 0.0, 600.0, 40.0)), blots(rect(0.0, 0.0, 300.0, 300.0))), ((4, 1), (4, 4)));
        assert!(Mask::of(&json!({ "from": 2.0, "to": 1.0, "x": 0, "y": 0, "w": 1, "h": 1 })).is_none());
    }
    #[test]
    fn loudness_and_room() {
        let loud = Loud::of(&json!({ "system": { "off": true, "loud": 2.0 }, "mic": { "loud": 9.0 } }));
        assert_eq!((loud.level("system"), loud.level("mic"), loud.level("both")), (0.0, 2.0, 1.0));
        assert_eq!(minutes_left(60_000_000_000, 2880.0 * 1800.0, 60), 285);
        assert_eq!((film_size(size(7680.0, 4320.0)), film_size(size(1081.0, 721.0))), ((3840, 2160), (1080, 720)));
    }
}
