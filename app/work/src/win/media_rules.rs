//! 视频里只算的：压到多大、码率多少、动图取哪几格，和把一帧转正。

use std::io::Write;

use image::{Delay, Frame, Rgba, RgbaImage, codecs::gif::{GifEncoder, Repeat}};
use serde_json::Value;

type Did<T> = Result<T, String>;

/// 一段视频。`width`、`height` 是没转正以前的。
#[derive(Clone, Copy, Debug, Default)]
pub struct Film {
    pub width: u32,
    pub height: u32,
    /// 要顺时针转多少度才是正的。
    pub turn: u32,
    pub fps: f64,
    /// 原来每秒多少位，不知道是 0。
    pub bits: f64,
    pub seconds: f64,
    pub sound: bool,
}
impl Film {
    /// 转正以后多大。
    pub fn upright(&self) -> (u32, u32) {
        if self.turn % 180 == 90 { (self.height, self.width) } else { (self.width, self.height) }
    }
}
#[derive(Clone, Copy, Debug)]
pub struct Shrink {
    pub hevc: bool,
    /// 短边最多多少像素，0 是不缩。
    pub height: f64,
    /// 每像素每帧多少位。
    pub level: f64,
    /// 最多多少字节，0 是不限。
    pub limit: f64,
}
impl Shrink {
    pub fn of(data: &Value) -> Self {
        let read = |name: &str, or: f64| data[name].as_f64().unwrap_or(or);
        Self { hevc: data["hevc"] == true, height: read("height", 0.0), level: read("level", 0.055), limit: read("under", 0.0) }
    }
    /// 画面多宽多高、每秒多少位。
    pub fn plan(&self, film: &Film) -> Did<(u32, u32, u32)> {
        let (w, h) = (f64::from(film.width), f64::from(film.height));
        let mut scale = if self.height > 0.0 { (self.height / w.min(h)).min(1.0) } else { 1.0 };
        // 系统的编码器只收这么大的
        let (long, short) = if self.hevc { (8192.0, 4320.0) } else { (4096.0, 2304.0) };
        scale = scale.min(long / w.max(h)).min(short / w.min(h));
        let codec = if self.hevc { 1.0 } else { 1.6 };
        let dots = |scale: f64| w * scale * h * scale * film.fps;
        let mut bits = dots(scale) * self.level * codec;
        if film.bits > 0.0 {
            bits = bits.min(film.bits * 0.9);
        }
        if self.limit > 0.0 {
            // 留 4% 给封装和码率的起伏
            let most = self.limit * 8.0 * 0.96 / film.seconds - if film.sound { 128_000.0 } else { 0.0 };
            if most <= 60_000.0 {
                return Err(format!("failed:tooLong {}", film.seconds as u64));
            }
            bits = bits.min(most);
            // 每个像素分到的太少就糊，不如缩小
            let need = dots(scale) * 0.03 * codec;
            if need > bits {
                scale *= (bits / need).sqrt().max(0.2);
            }
        }
        let even = |n: f64| ((n * scale / 2.0).round() as u32 * 2).max(2);
        Ok((even(w), even(h), bits as u32))
    }
}

/// 剪哪一段、做成什么样的动图。
#[derive(Clone, Copy, Debug)]
pub struct Gif {
    pub from: f64,
    pub to: f64,
    pub fps: f64,
    pub speed: f64,
    pub width: u32,
    /// 占画面的比例：左、上、宽、高。
    pub crop: [f64; 4],
    whole: (u32, u32),
}
impl Gif {
    pub fn of(data: &Value, film: &Film) -> Did<Self> {
        let read = |name: &str, or: f64| data[name].as_f64().unwrap_or(or);
        let from = read("from", 0.0).clamp(0.0, film.seconds);
        let to = read("to", film.seconds).max(from + 0.1).min(film.seconds);
        let mut crop = [0.0, 0.0, 1.0, 1.0];
        if data["crop"].is_object() {
            let read = |name: &str, or: f64| data["crop"][name].as_f64().unwrap_or(or);
            let (x, y) = (read("x", 0.0), read("y", 0.0));
            let (right, bottom) = ((x + read("width", 1.0)).min(1.0), (y + read("height", 1.0)).min(1.0));
            let (x, y) = (x.max(0.0), y.max(0.0));
            crop = [x, y, right - x, bottom - y];
        }
        if crop[2] < 0.01 || crop[3] < 0.01 {
            return Err("failed:crop".into());
        }
        let whole = film.upright();
        let width = (read("width", 640.0) as u32).min((f64::from(whole.0) * crop[2]) as u32).max(1);
        Ok(Self { from, to, fps: read("fps", 12.0).clamp(1.0, 50.0), speed: read("speed", 1.0).clamp(0.25, 8.0), width, crop, whole })
    }
    /// GIF 的一格只能是百分之一秒的整数倍。这里是几个百分之一秒。
    pub fn delay(&self) -> u32 {
        ((100.0 / self.fps).round() as u32).max(2)
    }
    pub fn count(&self) -> usize {
        (((self.to - self.from) / self.speed / (f64::from(self.delay()) / 100.0)).round() as usize).max(1)
    }
    /// 第几格是原来的第几秒。
    pub fn time(&self, n: usize) -> f64 {
        self.from + n as f64 * f64::from(self.delay()) / 100.0 * self.speed
    }
    /// 没裁以前整张画面要多大，已经转正。双数的，解码器才肯给。
    pub fn frame(&self) -> (u32, u32) {
        let width = f64::from(self.width) / self.crop[2];
        let even = |n: f64| ((n / 2.0).round() as u32 * 2).max(2);
        (even(width), even(width * f64::from(self.whole.1) / f64::from(self.whole.0)))
    }
    /// 从整张里裁哪一块。
    pub fn cut(&self, image: &RgbaImage) -> RgbaImage {
        let (w, h) = (f64::from(image.width()), f64::from(image.height()));
        let (x, y) = ((self.crop[0] * w).floor() as u32, (self.crop[1] * h).floor() as u32);
        let (right, bottom) = (((self.crop[0] + self.crop[2]) * w - 1e-6).ceil() as u32, ((self.crop[1] + self.crop[3]) * h - 1e-6).ceil() as u32);
        image::imageops::crop_imm(image, x, y, right.min(image.width()) - x, bottom.min(image.height()) - y).to_image()
    }
    /// 估大小时先做哪几格：几小段连着的，动得快的慢的都碰到一点。
    pub fn samples(&self) -> Vec<Vec<usize>> {
        let count = self.count();
        if count <= 12 {
            return vec![(0..count).collect()];
        }
        [0.1, 0.5, 0.85].iter().map(|at| (count as f64 * at) as usize).map(|start| (start..(start + 4).min(count)).collect()).collect()
    }
    /// 现在 `size` 那么大，要到 `most` 以内，宽改成多少。
    pub fn narrower(&mut self, size: usize, most: f64, spare: f64) {
        self.width = ((f64::from(self.width) * (most / size as f64).sqrt() * spare) as u32).max(80);
    }
}
/// 一直循环的动图，一格一格写。
pub fn gif<W: Write>(out: W) -> image::ImageResult<GifEncoder<W>> {
    let mut encoder = GifEncoder::new_with_speed(out, 10);
    encoder.set_repeat(Repeat::Infinite)?;
    Ok(encoder)
}
pub fn page(image: RgbaImage, delay: u32) -> Frame {
    Frame::from_parts(image, 0, 0, Delay::from_numer_denom_ms(delay * 10, 1))
}
/// 系统给的一帧（蓝绿红，每点四个字节）换成图，转正。`stride` 是一行多少字节，负的是从最下面一行开始放的。
pub fn upright(dots: &[u8], (width, height): (u32, u32), stride: i32, turn: u32) -> Option<RgbaImage> {
    let step = stride.unsigned_abs() as usize;
    if step < width as usize * 4 || dots.len() < step * (height as usize - 1) + width as usize * 4 {
        return None;
    }
    let image = RgbaImage::from_fn(width, height, |x, y| {
        let row = if stride < 0 { height - 1 - y } else { y } as usize;
        let at = row * step + x as usize * 4;
        Rgba([dots[at + 2], dots[at + 1], dots[at], 255])
    });
    Some(match turn % 360 {
        90 => image::imageops::rotate90(&image),
        180 => image::imageops::rotate180(&image),
        270 => image::imageops::rotate270(&image),
        _ => image,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const HD: Film = Film { width: 1920, height: 1080, turn: 0, fps: 30.0, bits: 0.0, seconds: 60.0, sound: true };

    #[test]
    fn plans_the_size_and_the_rate() {
        let plan = |data: Value, film: Film| Shrink::of(&data).plan(&film);
        assert_eq!(plan(json!({}), HD).unwrap(), (1920, 1080, (1920.0 * 1080.0 * 30.0 * 0.055 * 1.6) as u32));
        assert_eq!(plan(json!({ "height": 720 }), HD).unwrap().0, 1280);
        assert_eq!(plan(json!({ "height": 2160 }), HD).unwrap().0, 1920, "不放大");
        // 竖着拍的，短边是宽
        let tall = Film { width: 1080, height: 1920, ..HD };
        assert_eq!(plan(json!({ "height": 720 }), tall).unwrap().1, 1280);
        assert_eq!(plan(json!({}), Film { bits: 1e6, ..HD }).unwrap().2, 900_000);
        assert_eq!(plan(json!({}), Film { width: 7680, height: 4320, ..HD }).unwrap().1, 2304);
        // 限了大小：分不到多少就缩小，实在不行就说
        let (w, _, bits) = plan(json!({ "under": 5e6 }), HD).unwrap();
        assert!(w < 1920 && w % 2 == 0 && f64::from(bits) * 60.0 / 8.0 < 5e6);
        assert_eq!(plan(json!({ "under": 1e6 }), HD).unwrap_err(), "failed:tooLong 60");
    }
    #[test]
    fn plans_a_gif() {
        let gif = |data: Value| Gif::of(&data, &HD);
        let plain = gif(json!({ "from": 10, "to": 12 })).unwrap();
        assert_eq!((plain.width, plain.delay(), plain.count(), plain.frame()), (640, 8, 25, (640, 360)));
        assert!((plain.time(24) - 11.92).abs() < 1e-9);
        let fast = gif(json!({ "from": 10, "to": 12, "speed": 2, "fps": 99 })).unwrap();
        assert_eq!((fast.delay(), fast.count()), (2, 50));
        let square = gif(json!({ "width": 540, "crop": { "x": 0.21875, "y": 0, "width": 0.5625, "height": 1 } })).unwrap();
        assert_eq!(square.frame(), (960, 540));
        assert_eq!(square.cut(&RgbaImage::new(960, 540)).dimensions(), (540, 540));
        assert_eq!(gif(json!({ "width": 5000 })).unwrap().width, 1920);
        assert_eq!(gif(json!({ "crop": { "x": 1.5 } })).unwrap_err(), "failed:crop");
        assert_eq!(gif(json!({ "from": 59.99, "to": 3 })).unwrap().count(), 1);
        assert_eq!(gif(json!({})).unwrap().samples(), [[75, 76, 77, 78], [375, 376, 377, 378], [637, 638, 639, 640]]);
        let turned = Gif::of(&json!({}), &Film { turn: 90, ..HD }).unwrap();
        assert_eq!(turned.frame(), (640, 1138));
        let mut small = plain;
        small.narrower(4_000_000, 1e6, 0.97);
        assert_eq!(small.width, 310);
    }
    #[test]
    fn writes_a_gif_that_opens() {
        let mut out = vec![];
        let mut making = gif(&mut out).unwrap();
        for n in 0..3u8 {
            making.encode_frame(page(RgbaImage::from_pixel(20, 10, Rgba([n * 80, 0, 0, 255])), 8)).unwrap();
        }
        drop(making);
        use image::AnimationDecoder;
        let frames = image::codecs::gif::GifDecoder::new(std::io::Cursor::new(&out)).unwrap().into_frames().collect_frames().unwrap();
        assert!(frames.len() == 3 && frames[1].delay().numer_denom_ms() == (80, 1));
        assert!(out.windows(11).any(|part| part == b"NETSCAPE2.0"));
    }
    #[test]
    fn turns_a_frame_upright() {
        // 两列一行：蓝、红；每行后面多垫四个字节
        let dots = [255, 0, 0, 0, 0, 0, 255, 0, 9, 9, 9, 9];
        let flat = upright(&dots, (2, 1), 12, 0).unwrap();
        assert_eq!((flat.get_pixel(0, 0).0, flat.get_pixel(1, 0).0), ([0, 0, 255, 255], [255, 0, 0, 255]));
        let turned = upright(&dots, (2, 1), 12, 90).unwrap();
        assert_eq!((turned.dimensions(), turned.get_pixel(0, 0).0), ((1, 2), [0, 0, 255, 255]));
        let below = upright(&[1, 1, 1, 0, 2, 2, 2, 0], (1, 2), -4, 0).unwrap();
        assert_eq!(below.get_pixel(0, 0).0[0], 2);
        assert!(upright(&dots, (4, 1), 12, 0).is_none());
    }
}
