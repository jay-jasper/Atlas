//! 一张图的像素。蓝绿红透明，颜色已经乘过透明度：抓屏给的、Direct2D 要的都是这种，不用来回换。

use std::{fs, io::Cursor, path::Path};

use image::{DynamicImage, ImageDecoder, ImageReader, RgbaImage, imageops::FilterType};
use tool::{Problem, Result};

use crate::geo::{Rect, rect};

#[derive(Clone, PartialEq)]
pub struct Pixels {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}
/// 不透明的一种颜色，红绿蓝。
pub type Ink = [u8; 3];
pub fn ink(hex: &str) -> Option<Ink> {
    let hex = hex.strip_prefix('#').filter(|h| h.len() == 6 && h.is_ascii())?;
    let n = u32::from_str_radix(hex, 16).ok()?;
    Some([(n >> 16) as u8, (n >> 8) as u8, n as u8])
}
fn broken() -> Problem {
    Problem::new("不是能打开的图片", "Not an image that can be opened")
}

impl Pixels {
    pub fn new(w: usize, h: usize) -> Pixels {
        Pixels { w, h, data: vec![0; w * h * 4] }
    }
    pub fn filled(w: usize, h: usize, [r, g, b]: Ink) -> Pixels {
        Pixels { w, h, data: [b, g, r, 255].repeat(w * h) }
    }
    pub fn all(&self) -> Rect {
        rect(0.0, 0.0, self.w as f64, self.h as f64)
    }
    fn spot(&self, x: usize, y: usize) -> usize {
        (y * self.w + x) * 4
    }
    /// 蓝绿红透明，出了边就取边上的。
    pub fn dot(&self, x: i64, y: i64) -> [u8; 4] {
        let at = self.spot(x.clamp(0, self.w as i64 - 1) as usize, y.clamp(0, self.h as i64 - 1) as usize);
        self.data[at..at + 4].try_into().unwrap()
    }
    pub fn rgb(&self, x: i64, y: i64) -> Ink {
        let [b, g, r, _] = self.dot(x, y);
        [r, g, b]
    }
    pub fn hex(&self, x: i64, y: i64) -> String {
        let [r, g, b] = self.rgb(x, y);
        format!("#{r:02X}{g:02X}{b:02X}")
    }
    /// 真有透明的点。很多图只是写着有。
    pub fn see_through(&self) -> bool {
        self.data.iter().skip(3).step_by(4).any(|a| *a < 250)
    }
    /// 切出一块，只留在图里的；一点都不在就没有。
    pub fn crop(&self, part: Rect) -> Option<Pixels> {
        let part = part.cut(self.all());
        let (x, y, w, h) = (part.x as usize, part.y as usize, part.w as usize, part.h as usize);
        if w == 0 || h == 0 { return None }
        let mut out = Vec::with_capacity(w * h * 4);
        for row in y..y + h { out.extend_from_slice(&self.data[self.spot(x, row)..self.spot(x + w, row)]) }
        Some(Pixels { w, h, data: out })
    }
    /// 盖一块不透明的，往外放到整像素：边上也不留原来的颜色。
    pub fn fill(&mut self, part: Rect, [r, g, b]: Ink) {
        let part = part.whole().cut(self.all());
        if part.empty() { return }
        let row = [b, g, r, 255].repeat(part.w as usize);
        for y in part.y as usize..part.bottom() as usize {
            let at = self.spot(part.x as usize, y);
            self.data[at..at + row.len()].copy_from_slice(&row);
        }
    }
    /// 把另一张叠上来，左上角放在 `x`、`y`。
    pub fn lay(&mut self, top: &Pixels, x: i64, y: i64) {
        for row in 0.max(-y)..(top.h as i64).min(self.h as i64 - y) {
            for column in 0.max(-x)..(top.w as i64).min(self.w as i64 - x) {
                let (from, to) = (top.spot(column as usize, row as usize), self.spot((column + x) as usize, (row + y) as usize));
                let keep = 255 - u32::from(top.data[from + 3]);
                for c in 0..4 { self.data[to + c] = (u32::from(top.data[from + c]) + (u32::from(self.data[to + c]) * keep + 127) / 255).min(255) as u8 }
            }
        }
    }
    /// 垫在一种颜色上，不再有透明。
    pub fn on(&self, back: Ink) -> Pixels {
        let mut out = Pixels::filled(self.w, self.h, back);
        out.lay(self, 0, 0);
        out
    }
    /// 换成 `w` × `h`。
    pub fn resized(&self, w: usize, h: usize, how: FilterType) -> Pixels {
        let (w, h) = (w.max(1), h.max(1));
        if (w, h) == (self.w, self.h) { return self.clone() }
        // 四个通道一样对待，先后不要紧
        let from = RgbaImage::from_raw(self.w as u32, self.h as u32, self.data.clone()).expect("大小对得上");
        Pixels { w, h, data: image::imageops::resize(&from, w as u32, h as u32, how).into_raw() }
    }
    /// 长边最多 `longest`，只缩不放。
    pub fn within(&self, longest: usize) -> Pixels {
        let k = longest as f64 / self.w.max(self.h) as f64;
        if k >= 1.0 { return self.clone() }
        self.resized((self.w as f64 * k).round() as usize, (self.h as f64 * k).round() as usize, FilterType::Triangle)
    }
    /// 转 90 度，`right` 是往右。
    pub fn turned(&self, right: bool) -> Pixels {
        let mut out = Pixels::new(self.h, self.w);
        for y in 0..self.h {
            for x in 0..self.w {
                let (from, to) = (self.spot(x, y), if right { out.spot(self.h - 1 - y, x) } else { out.spot(y, self.w - 1 - x) });
                out.data[to..to + 4].copy_from_slice(&self.data[from..from + 4]);
            }
        }
        out
    }
    /// 把框收紧到里面的东西：四边和框角颜色一样的都去掉。
    pub fn shrink(&self, part: Rect, slack: i32) -> Rect {
        let b = part.cut(self.all());
        let (mut x0, mut y0, mut x1, mut y1) = (b.x as i64, b.y as i64, b.right() as i64, b.bottom() as i64);
        if x1 <= x0 || y1 <= y0 { return part }
        let back = self.rgb(x0, y0);
        let same = |x: i64, y: i64| self.rgb(x, y).iter().zip(back).all(|(a, b)| (i32::from(*a) - i32::from(b)).abs() <= slack);
        let row = |y, x0, x1| (x0..x1).all(|x| same(x, y));
        while y0 < y1 && row(y0, x0, x1) { y0 += 1 }
        while y1 > y0 && row(y1 - 1, x0, x1) { y1 -= 1 }
        let column = |x, y0, y1| (y0..y1).all(|y| same(x, y));
        while x0 < x1 && column(x0, y0, y1) { x0 += 1 }
        while x1 > x0 && column(x1 - 1, y0, y1) { x1 -= 1 }
        if x1 > x0 && y1 > y0 { Rect::edges(x0 as f64, y0 as f64, x1 as f64, y1 as f64) } else { part }
    }
    /// 一块的平均颜色，蓝绿红透明。
    pub fn average(&self, part: Rect) -> [u8; 4] {
        let b = part.whole().cut(self.all());
        let (mut sum, mut count) = ([0u64; 4], 0u64);
        for y in b.y as usize..b.bottom() as usize {
            for dot in self.data[self.spot(b.x as usize, y)..self.spot(b.right() as usize, y)].chunks_exact(4) {
                for c in 0..4 { sum[c] += u64::from(dot[c]) }
                count += 1;
            }
        }
        sum.map(|s| (s / count.max(1)) as u8)
    }
    /// 马赛克：每格缩成一个像素，画的时候再放大。
    pub fn blocks(&self, part: Rect, across: usize, down: usize) -> Pixels {
        let mut out = Pixels::new(across.max(1), down.max(1));
        let (w, h) = (part.w / out.w as f64, part.h / out.h as f64);
        for y in 0..out.h {
            for x in 0..out.w {
                let at = out.spot(x, y);
                out.data[at..at + 4].copy_from_slice(&self.average(rect(part.x + x as f64 * w, part.y + y as f64 * h, w, h)));
            }
        }
        out
    }
    /// 图边的颜色：四个角有两个一样就用它，不然是白的；角上透明的也透明。蓝绿红透明。
    pub fn edge(&self) -> [u8; 4] {
        let (r, b) = (self.w as i64 - 1, self.h as i64 - 1);
        let corners = [self.dot(0, 0), self.dot(r, 0), self.dot(0, b), self.dot(r, b)];
        if corners.iter().any(|c| c[3] < 250) { return [0; 4] }
        let same = |a: &[u8; 4], b: &[u8; 4]| a.iter().zip(b).all(|(a, b)| a.abs_diff(*b) < 4);
        *corners.iter().find(|one| corners.iter().filter(|other| same(one, other)).count() > 1).unwrap_or(&[255; 4])
    }
    /// 四边各加一条，标注画到图外时用。颜色照图的边。
    pub fn widened(&self, left: usize, top: usize, right: usize, bottom: usize) -> Pixels {
        let mut out = Pixels { w: self.w + left + right, h: self.h + top + bottom, data: vec![] };
        out.data = self.edge().repeat(out.w * out.h);
        for y in 0..self.h {
            let (from, to) = (self.spot(0, y), out.spot(left, y + top));
            out.data[to..to + self.w * 4].copy_from_slice(&self.data[from..from + self.w * 4]);
        }
        out
    }

    /// 红绿蓝透明，颜色没乘透明度，写文件用。
    pub fn straight(&self) -> Vec<u8> {
        self.data.chunks_exact(4).flat_map(|p| {
            let a = u32::from(p[3]);
            let back = |v: u8| if a == 0 { 0 } else { ((u32::from(v) * 255 + a / 2) / a).min(255) as u8 };
            [back(p[2]), back(p[1]), back(p[0]), p[3]]
        }).collect()
    }
    pub fn from_straight(w: usize, h: usize, rgba: &[u8]) -> Pixels {
        let data = rgba.chunks_exact(4).flat_map(|p| {
            let a = u32::from(p[3]);
            let by = |v: u8| ((u32::from(v) * a + 127) / 255) as u8;
            [by(p[2]), by(p[1]), by(p[0]), p[3]]
        }).collect();
        Pixels { w, h, data }
    }
    /// 图片文件的内容，已经转正。
    pub fn read(data: &[u8]) -> Result<Pixels> {
        let mut from = ImageReader::new(Cursor::new(data)).with_guessed_format()?.into_decoder().map_err(|_| broken())?;
        let turned = from.orientation().ok();
        let mut image = DynamicImage::from_decoder(from).map_err(|_| broken())?;
        if let Some(turned) = turned { image.apply_orientation(turned) }
        let image = image.into_rgba8();
        Ok(Pixels::from_straight(image.width() as usize, image.height() as usize, image.as_raw()))
    }
    /// PNG，记下倍率，别的应用打开时大小才对。
    pub fn png(&self, scale: f64) -> Result<Vec<u8>> {
        let mut out = vec![];
        let wrong = |e: png::EncodingError| Problem(e.to_string());
        let mut to = png::Encoder::new(&mut out, self.w as u32, self.h as u32);
        let dots = (96.0 * scale / 0.0254).round() as u32;
        to.set_pixel_dims(Some(png::PixelDimensions { xppu: dots, yppu: dots, unit: png::Unit::Meter }));
        to.set_depth(png::BitDepth::Eight);
        to.set_compression(png::Compression::Fast);
        let mut rgba = self.straight();
        if !self.see_through() {
            // 没有透明的少写一个通道，小四分之一
            to.set_color(png::ColorType::Rgb);
            rgba = rgba.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect();
        } else { to.set_color(png::ColorType::Rgba) }
        let mut writer = to.write_header().map_err(wrong)?;
        writer.write_image_data(&rgba).map_err(wrong)?;
        writer.finish().map_err(wrong)?;
        Ok(out)
    }
    /// JPEG 没有透明，垫白底，不然变黑。
    pub fn jpeg(&self, scale: f64, quality: u8) -> Result<Vec<u8>> {
        use image::codecs::jpeg::{JpegEncoder, PixelDensity};
        let rgb: Vec<u8> = self.on([255; 3]).data.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect();
        let mut out = vec![];
        let mut to = JpegEncoder::new_with_quality(&mut out, quality);
        to.set_pixel_density(PixelDensity::dpi((96.0 * scale).round() as u16));
        to.encode(&rgb, self.w as u32, self.h as u32, image::ExtendedColorType::Rgb8).map_err(|e| Problem(e.to_string()))?;
        Ok(out)
    }
    /// 直接给界面显示。有透明的才用 PNG，JPEG 小得多。
    pub fn shown(&self) -> Result<String> {
        Ok(if self.see_through() { format!("data:image/png;base64,{}", tool::base64(&self.png(1.0)?)) } else { format!("data:image/jpeg;base64,{}", tool::base64(&self.jpeg(1.0, 80)?)) })
    }
}

/// 图片一点几个像素，从文件里记的 DPI 读。Windows 上 96 是一倍，缩放有 1.25、1.5 这些。
pub fn scale_of(data: &[u8]) -> f64 {
    let dpi = if data.starts_with(b"\x89PNG") {
        png::Decoder::new(Cursor::new(data)).read_info().ok().and_then(|r| r.info().pixel_dims).filter(|d| matches!(d.unit, png::Unit::Meter)).map(|d| f64::from(d.xppu) * 0.0254)
    } else if data.starts_with(&[0xFF, 0xD8, 0xFF, 0xE0]) && data.get(6..11) == Some(b"JFIF\0") && data.get(13) == Some(&1) {
        data.get(14..16).map(|d| f64::from(u16::from_be_bytes([d[0], d[1]])))
    } else { None };
    let scale = (dpi.unwrap_or(96.0) / 96.0 * 4.0).round() / 4.0;
    if (1.0..=5.0).contains(&scale) { scale } else { 1.0 }
}
/// 只读文件头：转正以后的宽和高。
pub fn shape(path: &Path) -> Option<(u32, u32)> {
    let mut from = ImageReader::open(path).ok()?.with_guessed_format().ok()?.into_decoder().ok()?;
    let (w, h) = from.dimensions();
    use image::metadata::Orientation::*;
    Some(if matches!(from.orientation().ok()?, Rotate90 | Rotate270 | Rotate90FlipH | Rotate270FlipH) { (h, w) } else { (w, h) })
}
/// 打开一张图，和它的倍率。
pub fn open(path: &Path) -> Result<(Pixels, f64)> {
    let data = fs::read(path)?;
    let scale = scale_of(&data);
    match Pixels::read(&data) {
        Ok(image) => Ok((image, scale)),
        // HEIC 这些，问系统装没装解码
        #[cfg(windows)]
        Err(problem) => crate::win::paint::decode(&data).map(|image| (image, scale)).map_err(|_| problem),
        #[cfg(not(windows))]
        Err(problem) => Err(problem),
    }
}

/// HDR 屏抓下来的一行：每个数是半精度，线性光，1 是 80 尼特。`white` 是用户定的 SDR 白有多少尼特。
/// 不比白亮的照原样，更亮的在最上面一小截里压下去，高光还有层次。
pub fn sdr(half: &[u16], white: f64) -> Vec<u8> {
    let k = 80.0 / white.max(80.0) as f32;
    let one = |h: u16| {
        let v = (from_half(h) * k).max(0.0);
        let v = if v <= 0.9 { v } else { 0.9 + 0.1 * (1.0 - (-(v - 0.9) / 0.1).exp()) };
        let s = if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
        (s * 255.0 + 0.5) as u8
    };
    // 一共就六万多种，先算好
    let table: Vec<u8> = (0..=u16::MAX).map(one).collect();
    half.chunks_exact(4).flat_map(|p| [table[p[2] as usize], table[p[1] as usize], table[p[0] as usize], 255]).collect()
}
fn from_half(h: u16) -> f32 {
    let (sign, exp, rest) = (if h >> 15 == 1 { -1.0 } else { 1.0 }, i32::from(h >> 10 & 31), f32::from(h & 1023));
    sign * match exp {
        0 => rest * 2f32.powi(-24),
        31 => if rest == 0.0 { f32::INFINITY } else { 0.0 },
        _ => (1.0 + rest / 1024.0) * 2f32.powi(exp - 15),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 白底，左上角起 (40,20) 有 20×20 的红。
    pub fn red() -> Pixels {
        let mut image = Pixels::filled(200, 120, [255; 3]);
        image.fill(rect(40.0, 20.0, 20.0, 20.0), [255, 0, 0]);
        image
    }

    #[test]
    fn crops_fills_and_tightens() {
        let mut image = red();
        assert_eq!(image.shrink(rect(10.0, 10.0, 120.0, 80.0), 6), rect(40.0, 20.0, 20.0, 20.0));
        image.fill(rect(20.4, 10.4, 9.2, 19.2), [0; 3]);
        let cut = image.crop(rect(20.0, 10.0, 120.0, 80.0)).unwrap();
        assert_eq!((cut.w, cut.h), (120, 80));
        assert_eq!([cut.rgb(0, 0), cut.rgb(9, 19), cut.rgb(25, 15), cut.rgb(45, 15)], [[0; 3], [0; 3], [255, 0, 0], [255; 3]]);
        assert!(image.crop(rect(500.0, 0.0, 10.0, 10.0)).is_none());
    }
    #[test]
    fn turns_both_ways() {
        let mut image = Pixels::filled(30, 20, [0; 3]);
        image.fill(rect(0.0, 0.0, 10.0, 10.0), [255, 0, 0]);
        let (right, left) = (image.turned(true), image.turned(false));
        assert_eq!((right.w, right.h, right.rgb(15, 5)[0], right.rgb(5, 5)[0], left.rgb(5, 25)[0]), (20, 30, 255, 0, 255));
    }
    #[test]
    fn widens_with_the_edge_color() {
        let wide = red().widened(5, 6, 7, 8);
        assert_eq!((wide.w, wide.h, wide.rgb(0, 0), wide.rgb(45, 26)), (212, 134, [255; 3], [255, 0, 0]));
        let mut clear = red();
        clear.data[3] = 0;
        assert_eq!(clear.edge(), [0; 4]);
    }
    #[test]
    fn files_keep_the_picture_and_the_scale() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let (png, jpeg) = (red().png(scale).unwrap(), red().jpeg(scale, 92).unwrap());
            assert_eq!((scale_of(&png), scale_of(&jpeg)), (scale, scale));
            assert!(Pixels::read(&png).unwrap() == red());
            assert!(Pixels::read(&jpeg).unwrap().rgb(50, 30)[0] > 240);
        }
        let mut clear = red();
        clear.data[..4].copy_from_slice(&[0, 0, 128, 128]);
        assert!(clear.see_through());
        assert_eq!(Pixels::read(&clear.png(1.0).unwrap()).unwrap().dot(0, 0), [0, 0, 128, 128]);
        assert_eq!(clear.on([255; 3]).rgb(0, 0), [255, 127, 127]);
    }
    #[test]
    fn mosaic_mixes_colors() {
        let small = red().blocks(rect(30.0, 10.0, 50.0, 50.0), 2, 2);
        let [_, g, r, _] = small.dot(0, 0);
        assert!(r > 250 && (20..235).contains(&g), "{r} {g}");
    }
    #[test]
    fn hdr_white_is_white() {
        // 1.0 是 80 尼特；SDR 白是 240 尼特时，3.0 才是白
        let row = |v: u16| sdr(&[v, v, v, 0x3C00], 240.0)[0];
        assert_eq!((row(0), from_half(0x4200)), (0, 3.0));
        assert!(row(0x4200) >= 248 && row(0x5000) == 255, "{}", row(0x4200));
        // 正好一半亮（线性 0.5 倍白）是 188
        assert_eq!(row(0x3E00), 188);
    }
}
