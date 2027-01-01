//! 抠出主体：BiRefNet_lite（MIT）。图缩到 512×512 认出哪里是主体，再照原图把边描细。

use std::{path::Path, time::Duration};

use image::{GrayImage, Luma, RgbaImage, imageops::{self, FilterType}};
use ort::{session::Session, value::Tensor};

use super::{Shelf, broken, fetch, open, packs};
use crate::Trouble;

/// 连着抠几张不用重开；它最占内存，所以放得快。
static READY: Shelf<Session> = Shelf::new(Duration::from_secs(15));
const SIDE: u32 = 512;

pub fn ready(home: &Path) -> bool {
    fetch::left(home, &[&packs::RUNTIME, &packs::CUTOUT]) == 0
}
/// 主体留下，背景透明，裁到刚好。没有主体抛 `failed:noSubject`，和 Mac 一样。
pub fn cutout(home: &Path, image: RgbaImage) -> Result<RgbaImage, Trouble> {
    let given = prepared(&image);
    let scores = READY.with("cutout", || {
        let folder = fetch::place(home, &packs::CUTOUT).ok_or_else(|| Trouble("gone:model".into()))?;
        open(home, &folder.join("model_fp16.onnx"), 8)
    }, |model| run(model, given).map_err(broken))?;
    finished(image, &scores).ok_or_else(|| Trouble("failed:noSubject".into()))
}
fn run(model: &mut Session, given: Vec<f32>) -> ort::Result<Vec<f32>> {
    let side = SIDE as usize;
    let made = model.run(ort::inputs!["input_image" => Tensor::from_array(([1, 3, side, side], given))?])?;
    Ok(made["output_image"].try_extract_tensor::<f32>()?.1.iter().map(|x| 1.0 / (1.0 + (-x).exp())).collect())
}

/// 压成正方形，红绿蓝分开放，减去训练时的平均。透明的地方垫白。
fn prepared(image: &RgbaImage) -> Vec<f32> {
    const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
    const WIDE: [f32; 3] = [0.229, 0.224, 0.225];
    let small = imageops::resize(image, SIDE, SIDE, FilterType::Triangle);
    (0..3).flat_map(|c| small.pixels().map(move |p| {
        let alpha = f32::from(p.0[3]) / 255.0;
        ((f32::from(p.0[c]) / 255.0 * alpha + 1.0 - alpha) - MEAN[c]) / WIDE[c]
    }).collect::<Vec<_>>()).collect()
}
/// 认出来的放大到原图那么大，描好边，乘到透明度上，裁掉空的。
fn finished(mut image: RgbaImage, scores: &[f32]) -> Option<RgbaImage> {
    let (width, height) = image.dimensions();
    // 一点点的多半是认错了
    if scores.iter().filter(|x| **x > 0.5).count() < scores.len() / 1000 {
        return None;
    }
    let mask = refined(&image, scores);
    let (mut left, mut top, mut right, mut bottom) = (width, height, 0, 0);
    for (x, y, p) in image.enumerate_pixels_mut() {
        let alpha = u32::from(p.0[3]) * u32::from(mask.get_pixel(x, y).0[0]) / 255;
        p.0[3] = alpha as u8;
        if alpha > 12 {
            (left, top, right, bottom) = (left.min(x), top.min(y), right.max(x + 1), bottom.max(y + 1));
        }
    }
    (right > left && bottom > top).then(|| imageops::crop_imm(&image, left, top, right - left, bottom - top).to_image())
}

/// 描边在这么大的图上做，再大只是慢。
const FINE: u32 = 1600;
/// 认出来的只有 512 宽，直接放大边是糊的。照原图的明暗把边收回到真的边上（引导滤波，何恺明 2010），别的地方不动。
fn refined(image: &RgbaImage, scores: &[f32]) -> GrayImage {
    let (width, height) = image.dimensions();
    let scale = (f64::from(FINE) / f64::from(width.max(height))).min(1.0);
    let size = |n: u32| ((f64::from(n) * scale).round() as u32).max(1);
    let (w, h) = (size(width), size(height));
    let rough = image::ImageBuffer::<Luma<f32>, _>::from_raw(SIDE, SIDE, scores.to_vec()).map(|all| imageops::resize(&all, w, h, FilterType::CatmullRom)).unwrap_or_default();
    let small = if scale < 1.0 { imageops::resize(image, w, h, FilterType::Triangle) } else { image.clone() };
    let gray: Vec<f32> = small.pixels().map(|p| (0.299 * f32::from(p.0[0]) + 0.587 * f32::from(p.0[1]) + 0.114 * f32::from(p.0[2])) / 255.0).collect();
    let rough: Vec<f32> = rough.into_raw();
    let (w, h) = (w as usize, h as usize);
    // 糊了多宽就看多宽
    let near = (w.max(h) as f32 / SIDE as f32 * 2.0).ceil().max(2.0) as usize;
    let mean = |all: &[f32]| smooth(all, w, h, near);
    let times = |a: &[f32], b: &[f32]| a.iter().zip(b).map(|(a, b)| a * b).collect::<Vec<_>>();
    let (light, mask) = (mean(&gray), mean(&rough));
    let (both, square) = (mean(&times(&gray, &rough)), mean(&times(&gray, &gray)));
    let slope: Vec<f32> = (0..w * h).map(|n| (both[n] - light[n] * mask[n]) / (square[n] - light[n] * light[n] + 1e-4)).collect();
    let base: Vec<f32> = (0..w * h).map(|n| mask[n] - slope[n] * light[n]).collect();
    let (slope, base) = (mean(&slope), mean(&base));
    let made: Vec<f32> = (0..w * h).map(|n| {
        // 里面和外面已经很确定的不动，免得主体里出现洞
        let fine = (slope[n] * gray[n] + base[n]).clamp(0.0, 1.0);
        let sure = ((mask[n] - 0.5).abs() * 2.0).powi(8);
        rough[n].clamp(0.0, 1.0) * sure + fine * (1.0 - sure)
    }).collect();
    let made = image::ImageBuffer::<Luma<f32>, _>::from_raw(w as u32, h as u32, made).unwrap_or_default();
    let made = if scale < 1.0 { imageops::resize(&made, width, height, FilterType::CatmullRom) } else { made };
    // 很淡的一层是没认准，去掉
    GrayImage::from_fn(width, height, |x, y| Luma([(((made.get_pixel(x, y).0[0] - 0.04) / 0.92).clamp(0.0, 1.0) * 255.0).round() as u8]))
}
/// 每个点换成周围一块的平均，不管多宽都一样快。
fn smooth(all: &[f32], w: usize, h: usize, near: usize) -> Vec<f32> {
    let line = |get: &dyn Fn(usize) -> f32, count: usize, put: &mut dyn FnMut(usize, f32)| {
        let mut sum: f64 = (0..near.min(count)).map(|n| f64::from(get(n))).sum();
        for n in 0..count {
            if n + near < count {
                sum += f64::from(get(n + near));
            }
            if n > near {
                sum -= f64::from(get(n - near - 1));
            }
            put(n, (sum / (count.min(n + near + 1) - n.saturating_sub(near)) as f64) as f32);
        }
    };
    let (mut across, mut out) = (vec![0.0; w * h], vec![0.0; w * h]);
    for y in 0..h {
        line(&|x| all[y * w + x], w, &mut |x, value| across[y * w + x] = value);
    }
    for x in 0..w {
        line(&|y| across[y * w + x], h, &mut |y, value| out[y * w + x] = value);
    }
    out
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use image::Rgba;

    use super::*;
    use crate::models::tests::{memory, real};

    #[test]
    fn averages_what_is_around() {
        let all: Vec<f32> = (0..20).map(|n| n as f32).collect();
        let slow = |x: usize, y: usize| {
            let near: Vec<f32> = (y.saturating_sub(1)..=(y + 1).min(3)).flat_map(|y| (x.saturating_sub(1)..=(x + 1).min(4)).map(move |x| (y * 5 + x) as f32)).collect();
            near.iter().sum::<f32>() / near.len() as f32
        };
        let made = smooth(&all, 5, 4, 1);
        assert!((0..20).all(|n| (made[n] - slow(n % 5, n / 5)).abs() < 1e-4), "{made:?}");
        assert!(smooth(&all, 5, 4, 50).iter().all(|x| (x - 9.5).abs() < 1e-4), "比图还宽也行");
    }

    #[test]
    fn keeps_the_subject_and_crops() {
        // 左边一块红的是主体，右边白的不是；认出来的边差了几个点
        let image = RgbaImage::from_fn(1024, 512, |x, y| if (200..500).contains(&x) && (100..400).contains(&y) { Rgba([200, 20, 20, 255]) } else { Rgba([255; 4]) });
        let scores: Vec<f32> = (0..SIDE * SIDE).map(|n| if (101..249).contains(&(n % SIDE)) && (101..399).contains(&(n / SIDE)) { 0.99 } else { 0.005 }).collect();
        let made = finished(image.clone(), &scores).unwrap();
        assert!((i64::from(made.width()) - 300).abs() < 8 && (i64::from(made.height()) - 300).abs() < 8, "{:?}", made.dimensions());
        assert_eq!(made.get_pixel(150, 150).0, [200, 20, 20, 255]);
        assert_eq!(finished(image.clone(), &vec![0.01; (SIDE * SIDE) as usize]), None);
        // 原来就透明的还是透明
        let clear = RgbaImage::from_fn(1024, 512, |x, y| Rgba([200, 20, 20, if x < 300 { 0 } else { image.get_pixel(x, y).0[3] }]));
        assert!(finished(clear, &scores).unwrap().width() < 230);
    }

    #[test]
    fn puts_it_the_way_the_model_wants() {
        let given = prepared(&RgbaImage::from_fn(40, 20, |_, _| Rgba([255, 0, 0, 255])));
        let one = (SIDE * SIDE) as usize;
        assert_eq!(given.len(), one * 3);
        assert!((given[0] - (1.0 - 0.485) / 0.229).abs() < 1e-4 && (given[one] + 0.456 / 0.224).abs() < 1e-4);
        assert!((prepared(&RgbaImage::new(4, 4))[one] - (1.0 - 0.456) / 0.224).abs() < 1e-4, "透明的当白的");
    }

    /// 在 Mac 上用真模型抠 `ATLAS_MODELS/../pictures` 里的图，结果放在 `../cut`，底下垫格子给人看。
    #[test]
    #[ignore = "要先下载模型"]
    fn cuts_real_pictures() {
        let home = real();
        let (from, to) = (home.with_file_name("pictures"), home.with_file_name("cut"));
        std::fs::create_dir_all(&to).unwrap();
        let mut all: Vec<_> = std::fs::read_dir(from).unwrap().flatten().map(|one| one.path()).collect();
        all.sort();
        for path in all {
            let Ok(image) = image::open(&path) else { continue };
            let (image, began) = (image.to_rgba8(), Instant::now());
            let size = image.dimensions();
            let made = cutout(&home, image);
            let name = path.file_stem().unwrap().to_string_lossy().into_owned();
            println!("{name} {size:?} → {:?}，{:.2?}，内存 {:?} MB", made.as_ref().map(RgbaImage::dimensions), began.elapsed(), memory());
            let Ok(made) = made else { continue };
            let mut shown = RgbaImage::from_fn(made.width(), made.height(), |x, y| if (x / 16 + y / 16) % 2 == 0 { Rgba([90, 200, 120, 255]) } else { Rgba([70, 170, 100, 255]) });
            imageops::overlay(&mut shown, &made, 0, 0);
            made.save(to.join(format!("{name}.png"))).unwrap();
            shown.save(to.join(format!("{name} 垫底.png"))).unwrap();
        }
        std::thread::sleep(Duration::from_secs(16));
        println!("放掉以后 {:?} MB", memory());
    }
}
