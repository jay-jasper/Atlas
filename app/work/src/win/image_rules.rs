//! 图片里只算不碰系统的：是哪种格式、写 PNG、减颜色、主要的颜色、水印放哪、留下哪些拍摄信息、压到多大。

use std::{borrow::Cow, collections::{HashMap, HashSet}, io::Cursor};

use exif::{Field, In, Tag, Value as Info};
use image::{Rgba, RgbaImage};
use serde_json::{Value, json};

/// 看开头几个字节认是哪种，不看扩展名。
pub fn kind(head: &[u8]) -> &'static str {
    let brand = |names: &[&[u8]]| head.get(4..8) == Some(b"ftyp") && head[8..].chunks(4).take(12).enumerate().any(|(n, one)| n != 1 && names.contains(&one));
    match head {
        [0xFF, 0xD8, 0xFF, ..] => "jpg",
        [0x89, b'P', b'N', b'G', ..] => "png",
        [b'G', b'I', b'F', b'8', ..] => "gif",
        [b'B', b'M', ..] => "bmp",
        [b'I', b'I', 42, 0, ..] | [b'M', b'M', 0, 42, ..] => "tiff",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
        _ if brand(&[b"avif", b"avis"]) => "avif",
        _ if brand(&[b"heic", b"heix", b"hevc", b"heim", b"heis", b"mif1", b"msf1"]) => "heic",
        _ => "",
    }
}

/// HEIC、AVIF 里写着要怎么转。系统的解码器说是转好了才给，靠尺寸核对一下：没转的就自己转。
/// 返回的写法和照片的方向一样：1 是不用转，6、8 是转四分之一圈。
pub fn heif_turn(file: &[u8], (width, height): (u32, u32)) -> u8 {
    let head = &file[..file.len().min(1 << 20)];
    let find = |name: &[u8]| head.windows(4).enumerate().filter(|(_, part)| *part == name).map(|(at, _)| at + 4).collect::<Vec<_>>();
    let four = |at: usize| head.get(at..at + 4).map_or(0, |n| u32::from_be_bytes([n[0], n[1], n[2], n[3]]));
    // 大图是一格格拼的，最大的那个是整张
    let Some(whole) = find(b"ispe").into_iter().map(|at| (four(at + 4), four(at + 8))).max_by_key(|(w, h)| u64::from(*w) * u64::from(*h)) else { return 1 };
    let turn = find(b"irot").first().and_then(|at| head.get(*at)).map_or(0, |n| n & 3);
    match turn {
        // 写的是逆时针转几个四分之一圈
        1 if whole == (width, height) && width != height => 8,
        3 if whole == (width, height) && width != height => 6,
        _ => 1,
    }
}

/// `resize` 这一步要的长边，没有就是不改。
pub fn longest(steps: &[Value], (width, height): (u32, u32)) -> Option<u32> {
    let step = steps.iter().find(|step| step["do"] == "resize")?;
    if let Some(most) = step["longest"].as_f64() {
        return Some((most as u32).max(1));
    }
    step["percent"].as_f64().map(|part| ((f64::from(width.max(height)) * part / 100.0) as u32).max(1))
}
/// 长边缩到 `longest`，只缩不放。
pub fn fit((width, height): (u32, u32), longest: u32) -> (u32, u32) {
    let full = width.max(height);
    if longest >= full {
        return (width, height);
    }
    let scale = |n: u32| ((f64::from(n) * f64::from(longest) / f64::from(full)).round() as u32).max(1);
    (scale(width), scale(height))
}
/// 存成哪种。没说就和原来的一样；写不了的，压小时算做不了，别的存成 PNG。
pub fn end<'a>(wanted: Option<&'a str>, kind: &'a str, ext: &str, smaller: bool) -> Option<&'a str> {
    if let Some(wanted) = wanted {
        return ["jpg", "png", "heic", "avif", "gif", "tiff"].contains(&wanted).then_some(wanted);
    }
    if smaller {
        return ["jpg", "png", "heic", "avif", "gif"].contains(&kind).then_some(kind);
    }
    Some(match ext.to_lowercase().as_str() {
        "jpg" | "jpeg" => "jpg",
        "heic" => "heic",
        "avif" => "avif",
        "tif" | "tiff" => "tiff",
        _ => "png",
    })
}

/// 压到 `under` 以内：先降画质，降到底还不行再缩小。`write` 写一次，返回多大。
/// 返回最后多大，还是太大就是空的。
pub fn squeeze<E>(under: f64, level: f64, full: u32, lossy: bool, mut write: impl FnMut(f64, u32) -> Result<usize, E>) -> Result<Option<usize>, E> {
    let mut now = write(level, full)?;
    if under <= 0.0 || now as f64 <= under {
        return Ok(Some(now));
    }
    let (mut low, mut high, mut quality) = (0.3, level, 0.3);
    if lossy {
        for _ in 0..5 {
            let middle = (low + high) / 2.0;
            if write(middle, full)? as f64 <= under {
                (low, quality) = (middle, middle);
            } else {
                high = middle;
            }
        }
        now = write(quality, full)?;
    }
    let mut longest = full;
    while now as f64 > under && longest > 64 {
        longest = (f64::from(longest) * (under / now as f64).sqrt().clamp(0.4, 0.9)) as u32;
        now = write(quality, longest)?;
    }
    Ok((now as f64 <= under).then_some(now))
}

/// 跟着图片走的：分辨率、颜色配置、拍摄信息。
#[derive(Clone, Default)]
pub struct Along {
    pub dpi: Option<f64>,
    pub icc: Option<Vec<u8>>,
    pub exif: Option<Vec<u8>>,
}
/// 颜色配置是不是给 RGB 用的。印刷的 CMYK、灰度的配不上 RGB 的像素。
pub fn is_rgb(icc: &[u8]) -> bool {
    icc.get(16..20) == Some(b"RGB ")
}
pub fn clear(image: &RgbaImage) -> bool {
    image.pixels().any(|p| p.0[3] < 255)
}
fn deflate(info: png::Info, rows: &[u8]) -> Option<Vec<u8>> {
    let mut out = vec![];
    let indexed = info.color_type == png::ColorType::Indexed;
    let mut encoder = png::Encoder::with_info(&mut out, info).ok()?;
    encoder.set_compression(if indexed { png::Compression::High } else { png::Compression::Balanced });
    if indexed {
        // 编号之间没有大小关系，预测只会帮倒忙
        encoder.set_filter(png::Filter::NoFilter);
    }
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(rows).ok()?;
    writer.finish().ok()?;
    Some(out)
}
/// 写成 PNG。没有透明的只存三个通道。
pub fn png(image: &RgbaImage, along: &Along) -> Option<Vec<u8>> {
    let mut info = png::Info::with_size(image.width(), image.height());
    info.bit_depth = png::BitDepth::Eight;
    let clear = clear(image);
    info.color_type = if clear { png::ColorType::Rgba } else { png::ColorType::Rgb };
    info.pixel_dims = along.dpi.map(|dpi| (dpi / 0.0254).round() as u32).map(|each| png::PixelDimensions { xppu: each, yppu: each, unit: png::Unit::Meter });
    info.icc_profile = along.icc.as_deref().map(Cow::Borrowed);
    info.exif_metadata = along.exif.as_deref().map(Cow::Borrowed);
    if clear {
        return deflate(info, image.as_raw());
    }
    deflate(info, &image.pixels().flat_map(|p| [p.0[0], p.0[1], p.0[2]]).collect::<Vec<_>>())
}

type Dot = [i32; 4];
struct Bin {
    all: Vec<(i64, Dot)>,
    weight: i64,
    axis: usize,
    spread: i32,
}
impl Bin {
    fn new(all: Vec<(i64, Dot)>) -> Self {
        let size = |a: usize| all.iter().map(|one| one.1[a]).max().unwrap_or(0) - all.iter().map(|one| one.1[a]).min().unwrap_or(0);
        let (axis, spread) = (0..4).map(|a| (a, size(a))).max_by_key(|one| one.1).unwrap_or((0, 0));
        Self { weight: all.iter().map(|one| one.0).sum(), all, axis, spread }
    }
    fn worth(&self) -> f64 {
        f64::from(self.spread) * (self.weight as f64).sqrt()
    }
    fn mean(&self) -> Dot {
        std::array::from_fn(|a| (self.all.iter().map(|(n, dot)| n * i64::from(dot[a])).sum::<i64>() / self.weight.max(1)) as i32)
    }
}
/// 颜色减到最多 `most` 种的 PNG。先按中位数切成格子，再把误差摊给旁边的点。写法和 Mac 的 `smallPNG` 一样。
pub fn small_png(image: &RgbaImage, most: usize) -> Option<Vec<u8>> {
    let key = |p: &Dot| ((p[0] >> 3) << 15 | (p[1] >> 3) << 10 | (p[2] >> 3) << 5 | p[3] >> 3) as usize;
    let dot = |p: &Rgba<u8>| if p.0[3] == 0 { [0; 4] } else { p.0.map(i32::from) };
    // 每个颜色出现几次。先合到每通道 5 位数，几百万种也不慢
    let mut counts: HashMap<usize, (i64, [i64; 4])> = HashMap::new();
    let mut exact = HashSet::new();
    for p in image.pixels().map(dot) {
        if exact.len() <= most {
            exact.insert(p);
        }
        let one = counts.entry(key(&p)).or_default();
        one.0 += 1;
        (0..4).for_each(|a| one.1[a] += i64::from(p[a]));
    }
    let dither = exact.len() > most;
    let mut palette: Vec<Dot> = if dither {
        let mut all: Vec<_> = counts.into_iter().collect();
        all.sort_unstable_by_key(|one| one.0);
        let mut bins = vec![Bin::new(all.into_iter().map(|(_, (n, sum))| (n, sum.map(|s| (s / n) as i32))).collect())];
        while bins.len() < most {
            let Some(n) = (0..bins.len()).filter(|n| bins[*n].all.len() > 1 && bins[*n].spread > 0).max_by(|a, b| bins[*a].worth().total_cmp(&bins[*b].worth())) else { break };
            let mut bin = bins.swap_remove(n);
            bin.all.sort_by_key(|one| one.1[bin.axis]);
            let (mut half, mut cut) = (0, 0);
            while cut < bin.all.len() - 1 && half < bin.weight / 2 {
                half += bin.all[cut].0;
                cut += 1;
            }
            let rest = bin.all.split_off(cut.clamp(1, bin.all.len() - 1));
            bins.extend([Bin::new(bin.all), Bin::new(rest)]);
        }
        bins.iter().map(Bin::mean).collect()
    } else {
        exact.into_iter().collect()
    };
    // 透明的放前面，tRNS 可以短一些
    palette.sort_unstable_by_key(|p| (p[3], p[0], p[1], p[2]));
    // 每个点找最近的颜色；同一个小格子只找一次
    let mut near = vec![-1i16; 1 << 20];
    let mut nearest = |p: Dot| {
        if near[key(&p)] >= 0 && dither {
            return near[key(&p)] as usize;
        }
        let far = |c: &Dot| (0..4).map(|a| (p[a] - c[a]).pow(2) * [2, 4, 1, 3][a]).sum::<i32>();
        let best = (0..palette.len()).min_by_key(|n| far(&palette[*n])).unwrap_or(0);
        near[key(&p)] = best as i16;
        best
    };
    let width = image.width() as usize;
    let mut rows = Vec::with_capacity(width * image.height() as usize);
    let (mut carry, mut next) = (vec![[0i32; 4]; width + 2], vec![[0i32; 4]; width + 2]);
    for row in image.rows() {
        for (x, p) in row.map(dot).enumerate() {
            let spill = dither && p[3] > 0;
            // 误差只传一多半，平的地方不起沙子
            let want: Dot = if spill { std::array::from_fn(|a| (p[a] + carry[x + 1][a] / 20).clamp(0, 255)) } else { p };
            let n = nearest(want);
            rows.push(n as u8);
            if spill {
                for a in 0..4 {
                    let miss = want[a] - palette[n][a];
                    carry[x + 2][a] += miss * 7;
                    next[x][a] += miss * 3;
                    next[x + 1][a] += miss * 5;
                    next[x + 2][a] += miss;
                }
            }
        }
        std::mem::swap(&mut carry, &mut next);
        next.fill([0; 4]);
    }
    let mut info = png::Info::with_size(image.width(), image.height());
    (info.bit_depth, info.color_type, info.srgb) = (png::BitDepth::Eight, png::ColorType::Indexed, Some(png::SrgbRenderingIntent::Perceptual));
    info.palette = Some(palette.iter().flat_map(|p| [p[0] as u8, p[1] as u8, p[2] as u8]).collect());
    let clear: Vec<u8> = palette.iter().map(|p| p[3] as u8).take_while(|a| *a < 255).collect();
    info.trns = (!clear.is_empty()).then(|| clear.into());
    deflate(info, &rows)
}

fn lab(rgb: [u8; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(|c| f64::from(c) / 255.0).map(|c| if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) });
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s]
}
fn far(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    (0..3).map(|n| (a[n] - b[n]).powi(2)).sum()
}
/// 图片里主要的几种颜色和各占多少。颜色相近的合成一种，按人眼的差别分（OKLab），重复收拢几遍。
/// `image` 先缩到长边 120，颜色先换成 sRGB。
pub fn palette(image: &RgbaImage, count: usize) -> Value {
    // 透明的不算
    let dots: Vec<_> = image.pixels().filter(|p| p.0[3] > 200).map(|p| lab([p.0[0], p.0[1], p.0[2]])).collect();
    if dots.is_empty() {
        return json!([]);
    }
    let mean = |all: &mut dyn Iterator<Item = &[f64; 3]>| {
        let (n, sum) = all.fold((0.0, [0.0; 3]), |(n, sum), dot| (n + 1.0, std::array::from_fn(|a| sum[a] + dot[a])));
        (n > 0.0).then(|| sum.map(|s: f64| s / n))
    };
    let mut centers = vec![mean(&mut dots.iter()).unwrap_or_default()];
    // 开头几个点：每次挑离已有的最远的
    while centers.len() < count {
        let gap = |dot: &[f64; 3]| centers.iter().map(|c| far(dot, c)).fold(f64::MAX, f64::min);
        let Some((most, next)) = dots.iter().map(|dot| (gap(dot), dot)).max_by(|a, b| a.0.total_cmp(&b.0)) else { break };
        if most < 0.0009 {
            break;
        }
        centers.push(*next);
    }
    let mut sizes = vec![0usize; centers.len()];
    for _ in 0..12 {
        let homes: Vec<usize> = dots.iter().map(|dot| (0..centers.len()).min_by(|a, b| far(dot, &centers[*a]).total_cmp(&far(dot, &centers[*b]))).unwrap_or(0)).collect();
        for (n, center) in centers.iter_mut().enumerate() {
            sizes[n] = homes.iter().filter(|home| **home == n).count();
            if let Some(now) = mean(&mut dots.iter().zip(&homes).filter(|(_, home)| **home == n).map(|(dot, _)| dot)) {
                *center = now;
            }
        }
    }
    let mut order: Vec<usize> = (0..centers.len()).filter(|n| sizes[*n] > 0).collect();
    order.sort_by_key(|n| std::cmp::Reverse(sizes[*n]));
    order.iter().map(|n| json!({ "color": format!("oklab({} {} {})", centers[*n][0], centers[*n][1], centers[*n][2]), "part": sizes[*n] as f64 / dots.len() as f64 })).collect()
}

/// 盖上去，`alpha` 是整体多明显。颜色都没有预先乘过透明度。
pub fn over(under: &mut Rgba<u8>, top: [f32; 4], alpha: f32) {
    let a = top[3] / 255.0 * alpha;
    if a <= 0.0 {
        return;
    }
    let b = f32::from(under.0[3]) / 255.0 * (1.0 - a);
    for c in 0..3 {
        under.0[c] = ((top[c] * a + f32::from(under.0[c]) * b) / (a + b)).round() as u8;
    }
    under.0[3] = ((a + b) * 255.0).round() as u8;
}
/// 水印盖到图上。`tile` 是斜着铺满。
pub fn stamp(image: &mut RgbaImage, logo: &RgbaImage, place: &str, alpha: f32) {
    let (w, h, lw, lh) = (image.width() as f32, image.height() as f32, logo.width() as f32, logo.height() as f32);
    if place != "tile" {
        let margin = w.min(h) * 0.03;
        let along = |near: bool, end: bool, size: f32, own: f32| if near { margin } else if end { size - own - margin } else { (size - own) / 2.0 }.round() as i64;
        let (left, top) = (along(place.ends_with("left"), place.ends_with("right"), w, lw), along(place.starts_with("top"), place.starts_with("bottom"), h, lh));
        for (x, y, p) in logo.enumerate_pixels() {
            let (x, y) = (i64::from(x) + left, i64::from(y) + top);
            if (0..w as i64).contains(&x) && (0..h as i64).contains(&y) {
                over(image.get_pixel_mut(x as u32, y as u32), p.0.map(f32::from), alpha);
            }
        }
        return;
    }
    let (sin, cos) = (-std::f32::consts::PI / 7.0).sin_cos();
    let (reach, step_x, step_y) = (w.hypot(h) / 2.0, lw + w * 0.08, lh + w * 0.14);
    let at = |x: i64, y: i64| if x < 0 || y < 0 || x >= i64::from(logo.width()) || y >= i64::from(logo.height()) { [0.0; 4] } else { logo.get_pixel(x as u32, y as u32).0.map(f32::from) };
    for (x, y, p) in image.enumerate_pixels_mut() {
        // 把这个点转回没斜的样子，看落在哪一格的哪里
        let (dx, dy) = (x as f32 + 0.5 - w / 2.0, y as f32 + 0.5 - h / 2.0);
        let (u, v) = ((dx * cos + dy * sin + reach).rem_euclid(step_x) - 0.5, (dy * cos - dx * sin + reach).rem_euclid(step_y) - 0.5);
        if u >= lw || v >= lh {
            continue;
        }
        let (fx, fy) = (u - u.floor(), v - v.floor());
        let four = [(0, 0, (1.0 - fx) * (1.0 - fy)), (1, 0, fx * (1.0 - fy)), (0, 1, (1.0 - fx) * fy), (1, 1, fx * fy)];
        let mut mixed = [0.0f32; 4];
        for (ox, oy, part) in four {
            let one = at(u.floor() as i64 + ox, v.floor() as i64 + oy);
            // 透明处的颜色不能混进来
            (0..3).for_each(|c| mixed[c] += one[c] * one[3] * part);
            mixed[3] += one[3] * part;
        }
        if mixed[3] > 0.0 {
            (0..3).for_each(|c| mixed[c] /= mixed[3]);
            over(p, mixed, alpha);
        }
    }
}
/// `#RRGGBB`，写得不对就是白的。
pub fn ink(hex: &str) -> [u8; 3] {
    u32::from_str_radix(hex.trim_start_matches('#'), 16).map_or([255; 3], |n| [(n >> 16) as u8, (n >> 8) as u8, n as u8])
}

/// 图上的一块，单位是像素。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
/// 占图片的比例换成像素，往外取整，不出图片。空的就没有。
pub fn piece(part: &Value, (width, height): (u32, u32)) -> Option<(u32, u32, u32, u32)> {
    let read = |name: &str, or: f64, size: u32| part[name].as_f64().unwrap_or(or) * f64::from(size);
    let (x, y) = (read("x", 0.0, width), read("y", 0.0, height));
    let (right, bottom) = ((x + read("width", 1.0, width)).ceil().min(f64::from(width)), (y + read("height", 1.0, height)).ceil().min(f64::from(height)));
    let (x, y) = (x.floor().max(0.0), y.floor().max(0.0));
    (right > x && bottom > y).then(|| (x as u32, y as u32, (right - x) as u32, (bottom - y) as u32))
}
/// 上下两边各取一排点，出现最多的就是底色。返回底色，和字该是白的还是黑的。
pub fn ground(image: &RgbaImage, area: Area) -> ([u8; 3], bool) {
    let mut seen: Vec<([u8; 3], usize, [u8; 3])> = vec![];
    for n in 0..24 {
        let (x, y) = (area.x + area.width * f64::from(n % 12) / 12.0, if n < 12 { area.y - 1.0 } else { area.y + area.height + 1.0 });
        let p = image.get_pixel((x.max(0.0) as u32).min(image.width() - 1), (y.max(0.0) as u32).min(image.height() - 1)).0;
        let color = [p[0], p[1], p[2]];
        let key = color.map(|c| c / 12);
        match seen.iter_mut().find(|one| one.0 == key) {
            Some(one) => (one.1, one.2) = (one.1 + 1, color),
            None => seen.push((key, 1, color)),
        }
    }
    let back = seen.iter().max_by_key(|one| one.1).map_or([255; 3], |one| one.2);
    let light = f64::from(back[0]) * 0.3 + f64::from(back[1]) * 0.59 + f64::from(back[2]) * 0.11;
    (back, light / 255.0 < 0.55)
}

/// 要留下的拍摄信息。图已经转正、可能缩小了，方向和尺寸也跟着改。缩略图、和怎么存有关的那些不带。
pub fn taken(file: &[u8], (width, height): (u32, u32)) -> Vec<Field> {
    let Ok(all) = exif::Reader::new().read_from_container(&mut Cursor::new(file)) else { return vec![] };
    const KEEP: [Tag; 8] = [Tag::ImageDescription, Tag::Make, Tag::Model, Tag::Software, Tag::DateTime, Tag::Artist, Tag::Copyright, Tag(exif::Context::Tiff, 316)];
    let mut fields: Vec<Field> = vec![];
    for one in all.fields().filter(|one| one.ifd_num == In::PRIMARY && !matches!(one.value, Info::Unknown(..))) {
        if (one.tag.context() == exif::Context::Tiff && !KEEP.contains(&one.tag)) || fields.iter().any(|had| had.tag == one.tag) {
            continue;
        }
        let value = match one.tag {
            Tag::PixelXDimension => Info::Long(vec![width]),
            Tag::PixelYDimension => Info::Long(vec![height]),
            _ => one.value.clone(),
        };
        fields.push(Field { tag: one.tag, ifd_num: In::PRIMARY, value });
    }
    if !fields.is_empty() {
        fields.push(Field { tag: Tag::Orientation, ifd_num: In::PRIMARY, value: Info::Short(vec![1]) });
    }
    fields
}
/// 写成一段，能放进 JPG 和 PNG。太长放不下时先丢相机厂家自己的那份。
pub fn packed(fields: &[Field]) -> Option<Vec<u8>> {
    let pack = |maker: bool| {
        let mut writer = exif::experimental::Writer::new();
        fields.iter().filter(|one| maker || one.tag != Tag::MakerNote).for_each(|one| writer.push_field(one));
        let mut out = Cursor::new(vec![]);
        writer.write(&mut out, false).ok()?;
        Some(out.into_inner()).filter(|out| out.len() < 65_000)
    };
    if fields.is_empty() { None } else { pack(true).or_else(|| pack(false)) }
}
/// 拍摄信息放进写好的 JPG：紧跟在开头，已有的那段 JFIF 后面。
pub fn with_exif(jpeg: Vec<u8>, exif: Option<&[u8]>) -> Vec<u8> {
    let Some(exif) = exif.filter(|_| jpeg.starts_with(&[0xFF, 0xD8])) else { return jpeg };
    let at = if jpeg.get(2..4) == Some(&[0xFF, 0xE0]) { 4 + usize::from(u16::from_be_bytes([jpeg[4], jpeg[5]])) } else { 2 };
    let size = (exif.len() + 8) as u16;
    [&jpeg[..at], &[0xFF, 0xE1], &size.to_be_bytes(), b"Exif\0\0", exif, &jpeg[at..]].concat()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn photo(width: u32, height: u32) -> RgbaImage {
        RgbaImage::from_fn(width, height, |x, y| Rgba([(x * 255 / width) as u8, (y * 255 / height) as u8, ((x * 7 + y * 13) % 256) as u8, 255]))
    }
    fn read(png: &[u8]) -> RgbaImage {
        image::load_from_memory(png).unwrap().to_rgba8()
    }
    fn jpeg(image: &RgbaImage) -> Vec<u8> {
        let mut out = Cursor::new(vec![]);
        image::DynamicImage::from(image.clone()).to_rgb8().write_to(&mut out, image::ImageFormat::Jpeg).unwrap();
        out.into_inner()
    }

    #[test]
    fn knows_the_kind_by_its_head() {
        assert_eq!(kind(&jpeg(&photo(4, 4))), "jpg");
        assert_eq!(kind(b"\0\0\0\x1cftypheic\0\0\0\0mif1heic"), "heic");
        assert_eq!(kind(b"\0\0\0\x1cftypavif\0\0\0\0avifmif1"), "avif");
        assert_eq!(kind(b"\0\0\0\x1cftypmif1\0\0\0\0mif1avif"), "avif");
        assert_eq!(kind(b"\0\0\0\x1cftypisom\0\0\0\0isom"), "");
        assert_eq!(kind(b""), "");
        assert!(is_rgb(b"\0\0\0\0\0\0\0\0\0\0\0\0mntrRGB XYZ ") && !is_rgb(b"\0\0\0\0\0\0\0\0\0\0\0\0prtrCMYKLab ") && !is_rgb(b""));
    }
    #[test]
    fn turns_only_what_was_not_turned() {
        let file = |turn: u8| [&b"....ispe\0\0\0\0"[..], &512u32.to_be_bytes(), &512u32.to_be_bytes(), b"....ispe\0\0\0\0", &4032u32.to_be_bytes(), &3024u32.to_be_bytes(), b"....irot", &[turn]].concat();
        assert_eq!((heif_turn(&file(3), (4032, 3024)), heif_turn(&file(3), (3024, 4032)), heif_turn(&file(1), (4032, 3024)), heif_turn(&file(0), (4032, 3024))), (6, 1, 8, 1));
        assert_eq!(heif_turn(b"ispe", (1, 2)), 1);
    }
    #[test]
    fn picks_a_size_and_a_format() {
        let steps = |step: Value| vec![json!({ "do": "strip" }), step];
        assert_eq!(longest(&steps(json!({ "do": "resize", "longest": 800 })), (4000, 3000)), Some(800));
        assert_eq!(longest(&steps(json!({ "do": "resize", "percent": 50 })), (300, 4001)), Some(2000));
        assert_eq!(longest(&steps(json!({ "do": "mark" })), (10, 10)), None);
        assert_eq!((fit((4000, 3000), 800), fit((100, 50), 800), fit((4000, 1), 100)), ((800, 600), (100, 50), (100, 1)));
        assert_eq!(end(None, "webp", "webp", false), Some("png"));
        assert_eq!(end(None, "webp", "webp", true), None);
        assert_eq!(end(None, "png", "JPEG", false), Some("jpg"));
        assert_eq!(end(None, "png", "JPEG", true), Some("png"));
        assert_eq!(end(Some("exe"), "png", "png", false), None);
    }
    #[test]
    fn squeezes_quality_first_then_size() {
        let size = |quality: f64, longest: u32| Ok::<_, ()>((f64::from(longest).powi(2) * quality) as usize);
        let mut asked = vec![];
        let got = squeeze(600_000.0, 0.85, 1000, true, |q, l| { asked.push((q, l)); size(q, l) }).unwrap().unwrap();
        assert!(got <= 600_000 && got > 550_000 && asked.iter().all(|one| one.1 == 1000));
        let mut last = 0;
        assert!(squeeze(50_000.0, 0.85, 1000, true, |q, l| { last = l; size(q, l) }).unwrap().unwrap() <= 50_000);
        assert!(last < 1000);
        assert_eq!(squeeze(1.0, 0.85, 1000, true, size), Ok(None));
        assert_eq!(squeeze(0.0, 0.5, 10, true, size), Ok(Some(50)));
    }
    #[test]
    fn png_comes_back_the_same() {
        let mut image = photo(40, 30);
        let along = Along { dpi: Some(144.0), ..Along::default() };
        let made = png(&image, &along).unwrap();
        assert_eq!(read(&made), image);
        assert!(made.windows(4).any(|w| w == b"pHYs"));
        image.put_pixel(3, 3, Rgba([1, 2, 3, 40]));
        assert_eq!(read(&png(&image, &Along::default()).unwrap()), image);
    }
    #[test]
    fn small_png_keeps_the_look() {
        // 颜色少的一点不变，透明的也在
        let mut flat = RgbaImage::from_pixel(50, 50, Rgba([200, 30, 30, 255]));
        flat.put_pixel(9, 9, Rgba([0, 0, 0, 0]));
        flat.put_pixel(10, 9, Rgba([10, 200, 30, 128]));
        assert_eq!(read(&small_png(&flat, 256).unwrap()), flat);
        // 像照片那样有噪点的
        let image = RgbaImage::from_fn(200, 150, |x, y| Rgba([(x + x * y % 9) as u8, (y + x * x * y % 11) as u8, (90 + (x * 31 + y * y * 17) % 13) as u8, 255]));
        let (small, full) = (small_png(&image, 256).unwrap(), png(&image, &Along::default()).unwrap());
        assert!(small.len() < full.len());
        let now = read(&small);
        let miss: i64 = image.pixels().zip(now.pixels()).map(|(a, b)| (0..3).map(|c| i64::from(a.0[c].abs_diff(b.0[c]))).sum::<i64>()).sum();
        assert!(miss / (200 * 150 * 3) < 14, "{}", miss / (200 * 150 * 3));
        assert!(now.pixels().collect::<HashSet<_>>().len() <= 256);
    }
    #[test]
    fn main_colors_by_share() {
        let image = RgbaImage::from_fn(100, 100, |x, _| if x < 70 { Rgba([255, 0, 0, 255]) } else if x < 95 { Rgba([0, 0, 255, 255]) } else { Rgba([0, 255, 0, 0]) });
        let found = palette(&image, 8);
        let all = found.as_array().unwrap();
        assert_eq!(all.len(), 2);
        assert!((all[0]["part"].as_f64().unwrap() - 70.0 / 95.0).abs() < 1e-9);
        assert!(all[0]["color"].as_str().unwrap().starts_with("oklab(0.62"));
        assert_eq!(palette(&RgbaImage::new(3, 3), 8), json!([]));
    }
    #[test]
    fn marks_go_where_they_should() {
        let logo = RgbaImage::from_pixel(10, 4, Rgba([0, 0, 0, 255]));
        let marked = |place: &str| {
            let mut image = RgbaImage::from_pixel(100, 100, Rgba([255; 4]));
            stamp(&mut image, &logo, place, 0.5);
            image
        };
        let gray = |image: &RgbaImage| image.enumerate_pixels().filter(|(.., p)| p.0[0] < 200).map(|(x, y, _)| (x, y)).collect::<Vec<_>>();
        assert_eq!(gray(&marked("bottom-right")).first(), Some(&(87, 93)));
        assert_eq!(gray(&marked("top-left")).first(), Some(&(3, 3)));
        assert_eq!(gray(&marked("center")).first(), Some(&(45, 48)));
        assert_eq!(gray(&marked("top")).len(), 40);
        assert_eq!(marked("left").get_pixel(5, 49).0, [128, 128, 128, 255]);
        let tiled = gray(&marked("tile"));
        assert!(tiled.len() > 400 && tiled.iter().any(|p| p.0 < 30 && p.1 < 30) && tiled.iter().any(|p| p.0 > 70 && p.1 > 70));
        // 比图还大的水印不会出错
        stamp(&mut RgbaImage::new(5, 5), &logo, "center", 1.0);
        assert_eq!((ink("#0A64D0"), ink("x")), ([10, 100, 208], [255; 3]));
    }
    #[test]
    fn finds_the_ground_and_the_piece() {
        let image = RgbaImage::from_fn(100, 60, |_, y| if (20..40).contains(&y) { Rgba([250, 250, 250, 255]) } else { Rgba([20, 30, 40, 255]) });
        assert_eq!(ground(&image, Area { x: 10.0, y: 19.0, width: 50.0, height: 22.0 }), ([20, 30, 40], true));
        assert_eq!(ground(&image, Area { x: -5.0, y: 25.0, width: 200.0, height: 8.0 }), ([250; 3], false));
        assert_eq!(piece(&json!({ "x": 0.105, "y": 0.5, "width": 0.2, "height": 0.9 }), (100, 60)), Some((10, 30, 21, 30)));
        assert_eq!(piece(&json!({ "x": 2.0 }), (100, 60)), None);
    }
    #[test]
    fn keeps_what_the_camera_wrote() {
        let field = |tag, value| Field { tag, ifd_num: In::PRIMARY, value };
        let wrote = [
            field(Tag::Make, Info::Ascii(vec![b"Atlas".to_vec()])), field(Tag::Orientation, Info::Short(vec![6])), field(Tag::PixelXDimension, Info::Long(vec![4000])),
            field(Tag::DateTimeOriginal, Info::Ascii(vec![b"2026:12:31 10:00:00".to_vec()])), field(Tag::GPSLatitude, Info::Rational(vec![(31, 1).into(), (14, 1).into(), (0, 1).into()])),
        ];
        let first = with_exif(jpeg(&photo(8, 8)), packed(&wrote).as_deref());
        let kept = taken(&first, (80, 60));
        let made = with_exif(jpeg(&photo(80, 60)), packed(&kept).as_deref());
        assert_eq!(image::load_from_memory(&made).unwrap().width(), 80);
        let again = exif::Reader::new().read_from_container(&mut Cursor::new(&made)).unwrap();
        let get = |tag| again.get_field(tag, In::PRIMARY).map(|one| one.display_value().to_string());
        assert_eq!(get(Tag::Orientation).as_deref(), Some("row 0 at top and column 0 at left"));
        assert_eq!((get(Tag::PixelXDimension).as_deref(), get(Tag::Make).as_deref()), (Some("80"), Some("\"Atlas\"")));
        assert!(get(Tag::GPSLatitude).is_some() && get(Tag::DateTimeOriginal).is_some());
        // PNG 里也读得回来
        let along = Along { exif: packed(&kept), ..Along::default() };
        assert!(!taken(&png(&photo(9, 9), &along).unwrap(), (9, 9)).is_empty());
        assert!(taken(&jpeg(&photo(8, 8)), (8, 8)).is_empty() && packed(&[]).is_none());
    }
}
