//! 拼图：几张排成一排或一列，一样高或一样宽，中间留一点空。

use std::path::PathBuf;

use image::imageops::FilterType;
use serde_json::{Value, json};
use tool::{Problem, Result, name_of};

use crate::{dress::{Style, floor}, geo::{Rect, Size, rect, size}, pixels::{self, Pixels}};

pub struct Collage {
    pub files: Vec<PathBuf>,
    /// 横着排，不然竖着排。
    pub across: bool,
    /// 图和图之间，点。
    pub gap: f64,
    /// 四周也留这么多。
    pub around: bool,
    /// 和美化的背景一样写。
    pub back: String,
}
impl Collage {
    pub fn of(d: &Value) -> Collage {
        Collage {
            files: d["files"].as_array().into_iter().flatten().filter_map(Value::as_str).map(PathBuf::from).collect(),
            across: d["across"].as_bool().unwrap_or(true), gap: d["gap"].as_f64().unwrap_or(12.0).clamp(0.0, 200.0), around: d["around"].as_bool().unwrap_or(false), back: d["back"].as_str().unwrap_or("#FFFFFF").into(),
        }
    }
}
/// 每张多大、放在哪，像素。照最小的那张对齐，只缩不放，不会糊。
pub fn places(sizes: &[Size], across: bool, gap: f64, around: bool) -> (Size, Vec<Rect>) {
    let side = sizes.iter().map(|s| if across { s.h } else { s.w }).fold(f64::INFINITY, f64::min);
    let edge = if around { gap } else { 0.0 };
    let mut at = edge;
    let places = sizes.iter().map(|s| {
        let long = if across { s.w * side / s.h } else { s.h * side / s.w }.round();
        let place = if across { rect(at, edge, long, side) } else { rect(edge, at, side, long) };
        at += long + gap;
        place
    }).collect();
    let long = at - gap + edge;
    (if across { size(long, side + edge * 2.0) } else { size(side + edge * 2.0, long) }, places)
}
/// `longest` 是长边最多多少，预览用小的。再长很多应用打不开，存的也不超过三万。
pub fn collage(want: &Collage, longest: f64) -> Result<(Pixels, f64)> {
    if want.files.len() < 2 { return Err(Problem::new("请至少选择两张图片", "Choose at least two images")) }
    let mut scale = 1.0f64;
    let mut sizes = vec![];
    for file in &want.files {
        let bad = || Problem::new(format!("无法读取“{}”", name_of(file)), format!("Couldn’t read “{}”", name_of(file)));
        let (w, h) = match pixels::shape(file) { Some(s) => s, None => { let (image, _) = pixels::open(file).map_err(|_| bad())?; (image.w as u32, image.h as u32) } };
        if w == 0 || h == 0 { return Err(bad()) }
        scale = scale.max(pixels::scale_of(&std::fs::read(file)?));
        sizes.push(size(f64::from(w), f64::from(h)));
    }
    let (all, places) = places(&sizes, want.across, (want.gap * scale).round(), want.around);
    let by = (longest / all.w.max(all.h)).min(1.0);
    let all = size((all.w * by).round().max(1.0), (all.h * by).round().max(1.0));
    if all.w * all.h > 400e6 { return Err(Problem::new("拼合后的图片过大，请减少图片数量", "The result is too large. Choose fewer images")) }
    let mut out = None;
    for (file, place) in want.files.iter().zip(places) {
        let image = pixels::open(file)?.0;
        let out = out.get_or_insert_with(|| floor(all, Rect::default(), &Style { shadow: 0.0, ..Style::of(&json!({ "back": want.back })) }, &image));
        // 两头各自取整，缩小以后也不留缝
        let to = Rect::edges((place.x * by).round(), (place.y * by).round(), (place.right() * by).round(), (place.bottom() * by).round());
        out.lay(&image.resized(to.w as usize, to.h as usize, FilterType::CatmullRom), to.x as i64, to.y as i64);
    }
    Ok((out.expect("至少两张"), scale))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_pictures_up() {
        let room = tool::Scratch::new("collage");
        let files: Vec<PathBuf> = [(400, 200, [255, 0, 0]), (300, 400, [0, 255, 0]), (200, 200, [0; 3])].into_iter().enumerate().map(|(n, (w, h, color))| {
            let file = room.0.join(format!("{n}.png"));
            std::fs::write(&file, Pixels::filled(w, h, color).png(2.0).unwrap()).unwrap();
            file
        }).collect();
        for (across, around, want) in [(true, false, (798, 200)), (true, true, (846, 248)), (false, false, (200, 615)), (false, true, (248, 663))] {
            let (made, scale) = collage(&Collage { across, around, ..Collage::of(&json!({ "files": files })) }, 30000.0).unwrap();
            assert_eq!(((made.w, made.h), scale), (want, 2.0));
            let edge = if around { 24 } else { 0 };
            let read = if across { [(edge + 5, edge + 5), (edge + 412, edge + 5), (edge + 430, edge + 100)] } else { [(edge + 5, edge + 5), (edge + 5, edge + 112), (edge + 5, edge + 130)] };
            assert_eq!(read.map(|(x, y)| made.rgb(x, y)), [[255, 0, 0], [255; 3], [0, 255, 0]]);
        }
        let small = collage(&Collage::of(&json!({ "files": files, "gap": 0.0 })), 100.0).unwrap().0;
        assert_eq!(small.w, 100);
        assert!(small.data.chunks_exact(4).all(|p| p[3] == 255) && collage(&Collage::of(&json!({ "files": [files[0]] })), 100.0).is_err());
    }
}
