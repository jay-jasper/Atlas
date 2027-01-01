//! 给截图或录屏垫背景：留白、圆角、阴影、比例。编辑窗口和剪辑台用同一套。

use serde_json::{Value, json};
use tool::{Problem, Result};

use crate::{geo::{Rect, Size, rect, size}, pixels::{Ink, Pixels, ink}};

#[derive(Clone, Debug, PartialEq)]
pub struct Style {
    /// 四周留多少，按短边的比例。
    pub pad: f64,
    pub radius: f64,
    pub shadow: f64,
    /// `auto` 从图里取，`none` 透明，`#…` 单色，`#…,#…` 渐变。
    pub back: String,
    /// 宽除以高，0 是不管。
    pub ratio: f64,
    /// 先去掉图自己多余的空边，内容才居中。
    pub balance: bool,
}
impl Style {
    pub fn of(d: &Value) -> Style {
        let n = |key: &str, usual: f64| d[key].as_f64().unwrap_or(usual);
        Style { pad: n("pad", 0.08), radius: n("radius", 0.015), shadow: n("shadow", 0.5), back: d["back"].as_str().unwrap_or("auto").into(), ratio: n("ratio", 0.0), balance: d["balance"].as_bool().unwrap_or(true) }
    }
    /// 存进记录和文件里的样子。
    pub fn noted(&self) -> String {
        json!({ "pad": self.pad, "radius": self.radius, "shadow": self.shadow, "back": self.back, "ratio": self.ratio }).to_string()
    }
    /// 图四周的空边不去：看到的是多大，做出来就是多大。
    pub fn read(text: &str) -> Option<Style> {
        let all: Value = serde_json::from_str(text).ok().filter(Value::is_object)?;
        Some(Style { balance: false, ..Style::of(&all) })
    }
    /// 圆角有多大。
    pub fn round(&self, b: Rect) -> f64 {
        let short = b.w.min(b.h);
        (short * self.radius).min(short / 2.0)
    }
}
fn hue(h: f64, s: f64, v: f64) -> Ink {
    let one = |n: f64| { let k = (n + h * 6.0).rem_euclid(6.0); ((v - v * s * k.min(4.0 - k).clamp(0.0, 1.0)) * 255.0).round() as u8 };
    [one(5.0), one(3.0), one(1.0)]
}
/// 图里最显眼的颜色：越鲜艳、占得越多越算数。没有颜色的图给一个安静的灰蓝。
pub fn main_colors(image: &Pixels) -> (Ink, Ink) {
    let small = image.resized(40, 40, image::imageops::FilterType::Triangle);
    let mut weights = [0.0; 24];
    for p in small.data.chunks_exact(4) {
        let [b, g, r] = [p[0], p[1], p[2]].map(|v| f64::from(v) / 255.0);
        let (most, least) = (r.max(g).max(b), r.min(g).min(b));
        let far = most - least;
        if far <= 0.0 { continue }
        let h = if most == r { ((g - b) / far).rem_euclid(6.0) } else if most == g { (b - r) / far + 2.0 } else { (r - g) / far + 4.0 } / 6.0;
        weights[((h * 24.0) as usize).min(23)] += (far / most).powi(2) * most;
    }
    let best = (0..24).max_by(|a, b| weights[*a].total_cmp(&weights[*b])).unwrap_or(0);
    if weights[best] <= 6.0 { return ([158, 173, 194], [107, 122, 148]) }
    let h = (best as f64 + 0.5) / 24.0;
    (hue(h, 0.42, 0.95), hue((h + 0.07) % 1.0, 0.62, 0.72))
}
/// 渐变的两头：左上角、右下角。透明的没有。
pub fn colors(style: &Style, sample: &Pixels) -> Option<(Ink, Ink)> {
    if style.back == "none" { return None }
    let named: Vec<Ink> = style.back.split(',').filter_map(ink).collect();
    Some(named.first().map_or_else(|| main_colors(sample), |first| (*first, *named.last().unwrap())))
}
/// 整张画布多大，图放在哪。
pub fn canvas(content: Size, style: &Style) -> (Size, Rect) {
    let pad = content.w.min(content.h) * style.pad;
    let mut all = size(content.w + pad * 2.0, content.h + pad * 2.0);
    if style.ratio > 0.0 { if all.w / all.h < style.ratio { all.w = all.h * style.ratio } else { all.h = all.w / style.ratio } }
    // 视频要双数
    all = size((all.w / 2.0).round() * 2.0, (all.h / 2.0).round() * 2.0);
    (all, rect(((all.w - content.w) / 2.0).round(), ((all.h - content.h) / 2.0).round(), content.w, content.h))
}
/// 圆角的一块，这个点盖住多少，0 到 1。
fn cover(b: Rect, r: f64, x: usize, y: usize) -> f64 {
    let (x, y) = (x as f64 + 0.5, y as f64 + 0.5);
    let m = b.mid();
    let (dx, dy) = ((x - m.x).abs() - (b.w / 2.0 - r), (y - m.y).abs() - (b.h / 2.0 - r));
    let far = dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - r;
    (0.5 - far).clamp(0.0, 1.0)
}
/// 一行一行、一列一列地抹，三遍就很像高斯模糊。
fn blur(alpha: &mut [f32], w: usize, h: usize, sigma: f64) {
    let r = (sigma * 0.94).round() as usize;
    if r == 0 { return }
    let pass = |line: &mut [f32], out: &mut Vec<f32>| {
        out.clear();
        let n = line.len();
        let mut sum: f32 = line[..r.min(n)].iter().sum();
        for at in 0..n {
            if at + r < n { sum += line[at + r] }
            out.push(sum / (2 * r + 1) as f32);
            if at >= r { sum -= line[at - r] }
        }
        line.copy_from_slice(out);
    };
    let mut out = vec![];
    for _ in 0..3 { alpha.chunks_exact_mut(w).for_each(|line| pass(line, &mut out)) }
    let mut column = vec![0.0; h];
    for x in 0..w {
        for y in 0..h { column[y] = alpha[y * w + x] }
        for _ in 0..3 { pass(&mut column, &mut out) }
        for y in 0..h { alpha[y * w + x] = column[y] }
    }
}
/// 垫在下面的那块：背景和阴影，还没放图。`place` 是图在哪。
pub fn floor(all: Size, place: Rect, style: &Style, sample: &Pixels) -> Pixels {
    let (w, h) = (all.w as usize, all.h as usize);
    let mut out = Pixels::new(w, h);
    let Some((a, b)) = colors(style, sample) else { return out };
    // 左上到右下的渐变：离两头的远近
    let long = all.w * all.w + all.h * all.h;
    for (n, dot) in out.data.chunks_exact_mut(4).enumerate() {
        let t = ((n % w) as f64 * all.w + (n / w) as f64 * all.h) / long;
        for c in 0..3 { dot[2 - c] = (f64::from(a[c]) + (f64::from(b[c]) - f64::from(a[c])) * t).round() as u8 }
        dot[3] = 255;
    }
    if style.shadow > 0.0 {
        let short = place.w.min(place.h);
        // 太大的缩小了抹，看不出差别，快很多
        let k = (short / 400.0).ceil().max(1.0);
        let (sw, sh) = ((all.w / k).ceil() as usize, (all.h / k).ceil() as usize);
        let (shape, r) = (place.shift(0.0, short * 0.015).times(1.0 / k), style.round(place) / k);
        let mut alpha: Vec<f32> = (0..sw * sh).map(|n| cover(shape, r, n % sw, n / sw) as f32).collect();
        blur(&mut alpha, sw, sh, short * 0.07 * style.shadow / 2.0 / k);
        let dark = 0.6 * style.shadow + 0.1;
        for (n, dot) in out.data.chunks_exact_mut(4).enumerate() {
            // 按位置在四个点之间取，放大以后不出现格子
            let (x, y) = ((((n % w) as f64 + 0.5) / k - 0.5).max(0.0), (((n / w) as f64 + 0.5) / k - 0.5).max(0.0));
            let (x0, y0) = (x as usize, y as usize);
            let (fx, fy) = (x - x0 as f64, y - y0 as f64);
            let at = |x: usize, y: usize| f64::from(alpha[y.min(sh - 1) * sw + x.min(sw - 1)]);
            let s = (at(x0, y0) * (1.0 - fx) + at(x0 + 1, y0) * fx) * (1.0 - fy) + (at(x0, y0 + 1) * (1.0 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
            for v in &mut dot[..3] { *v = (f64::from(*v) * (1.0 - s * dark)).round() as u8 }
        }
    }
    out
}
/// 切成圆角，边上半透明。
pub fn rounded(image: &Pixels, r: f64) -> Pixels {
    let mut out = image.clone();
    if r < 0.5 { return out }
    let reach = r.ceil() as usize + 1;
    for y in (0..out.h).filter(|y| *y < reach || y + reach >= image.h) {
        for x in (0..out.w).filter(|x| *x < reach || x + reach >= image.w) {
            let part = cover(image.all(), r, x, y);
            let at = (y * out.w + x) * 4;
            for v in &mut out.data[at..at + 4] { *v = (f64::from(*v) * part).round() as u8 }
        }
    }
    out
}
pub fn dress(image: &Pixels, style: &Style) -> Result<Pixels> {
    let mut cut = None;
    if style.balance {
        let b = image.shrink(image.all(), 3);
        // 每边留一样多，不贴着字切
        let even = b.x.min(b.y).min(image.w as f64 - b.right()).min(image.h as f64 - b.bottom());
        if b.w > 20.0 && b.h > 20.0 { cut = image.crop(b.inset(-even, -even)) }
    }
    let image = cut.as_ref().unwrap_or(image);
    let (all, place) = canvas(size(image.w as f64, image.h as f64), style);
    if all.w * all.h > 400e6 { return Err(Problem::new("图片太大", "The image is too large")) }
    let mut out = floor(all, place, style, image);
    out.lay(&rounded(image, style.round(place)), place.x as i64, place.y as i64);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn style(more: Value) -> Style {
        Style { balance: false, ..Style::of(&more) }
    }

    #[test]
    fn makes_room_for_the_ratio() {
        assert_eq!(canvas(size(800.0, 600.0), &style(json!({ "pad": 0.1 }))), (size(920.0, 720.0), rect(60.0, 60.0, 800.0, 600.0)));
        let (all, place) = canvas(size(800.0, 600.0), &style(json!({ "pad": 0.0, "ratio": 1.0 })));
        assert_eq!((all, place), (size(800.0, 800.0), rect(0.0, 100.0, 800.0, 600.0)));
        let (all, _) = canvas(size(333.0, 201.0), &style(json!({})));
        assert!(all.w % 2.0 == 0.0 && all.h % 2.0 == 0.0);
    }
    #[test]
    fn draws_the_backdrop_shadow_and_corners() {
        let image = Pixels::filled(400, 300, [10, 200, 10]);
        let made = dress(&image, &style(json!({ "pad": 0.2, "radius": 0.1, "shadow": 1.0, "back": "#FFFFFF" }))).unwrap();
        assert_eq!((made.w, made.h), (520, 420));
        assert_eq!((made.rgb(260, 210), made.rgb(2, 2)[0] > 240), ([10, 200, 10], true));
        // 角上切圆了，露出阴影；下面的阴影比上面重
        assert!(made.rgb(62, 62)[1] != 200 && made.rgb(260, 366)[0] < made.rgb(260, 54)[0], "{:?} {:?}", made.rgb(260, 366), made.rgb(260, 54));
        let two = dress(&image, &style(json!({ "shadow": 0.0, "back": "#FF0000,#0000FF" }))).unwrap();
        assert_eq!((two.rgb(0, 0), two.rgb(two.w as i64, two.h as i64)[2] > 250), ([255, 0, 0], true));
        let none = dress(&image, &style(json!({ "back": "none" }))).unwrap();
        assert_eq!((none.dot(0, 0)[3], none.dot(200, 150)[3]), (0, 255));
    }
    #[test]
    fn balances_uneven_margins() {
        let mut image = Pixels::filled(300, 200, [255; 3]);
        image.fill(rect(40.0, 20.0, 100.0, 100.0), [200, 0, 0]);
        let made = dress(&image, &Style { balance: true, ..style(json!({ "pad": 0.0, "shadow": 0.0, "radius": 0.0 })) }).unwrap();
        assert_eq!((made.w, made.h, made.rgb(20, 20)), (140, 140, [200, 0, 0]));
    }
    #[test]
    fn picks_a_color_from_the_picture() {
        let (a, _) = main_colors(&Pixels::filled(100, 100, [230, 40, 40]));
        assert!(a[0] > a[1] && a[0] > a[2], "{a:?}");
        assert_eq!(main_colors(&Pixels::filled(100, 100, [90; 3])).0, [158, 173, 194]);
        let one = style(json!({ "back": "#112233", "ratio": 1.5 }));
        assert_eq!(Style::read(&one.noted()), Some(one));
    }
}
