//! 认字用系统的，认哪些语言看用户装了哪些；二维码用 rqrr；人脸用系统的。都在本机做。

use rqrr::PreparedImage;
use tool::{Problem, Result};
use windows::{
    Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap},
    Media::{FaceAnalysis::FaceDetector, Ocr::OcrEngine},
    Storage::Streams::DataWriter,
    Win32::{Foundation::POINT, System::Com::*, UI::{Accessibility::*, WindowsAndMessaging::*}},
};

use super::{Did, from_rect, wrong};
use crate::{geo::{Point, Rect, rect}, pixels::Pixels, words::Line};

#[derive(Default)]
pub struct Seen {
    pub lines: Vec<Line>,
    /// 二维码的内容和位置。
    pub codes: Vec<(String, Rect)>,
}
fn soft(image: &Pixels) -> Did<SoftwareBitmap> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(&image.data)?;
    SoftwareBitmap::CreateCopyWithAlphaFromBuffer(&writer.DetachBuffer()?, BitmapPixelFormat::Bgra8, image.w as i32, image.h as i32, BitmapAlphaMode::Premultiplied)
}
fn read(image: &Pixels, k: f64, top: f64) -> Did<Vec<Line>> {
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let found = engine.RecognizeAsync(&soft(image)?)?.join()?;
    found.Lines()?.into_iter().map(|line| {
        let parts = line.Words()?.into_iter().map(|word| {
            let b = word.BoundingRect()?;
            Ok((word.Text()?.to_string(), rect(f64::from(b.X) / k, f64::from(b.Y) / k + top, f64::from(b.Width) / k, f64::from(b.Height) / k)))
        }).collect::<Did<Vec<_>>>()?;
        Ok(Line::of(&parts))
    }).collect()
}
/// 图上的字。`box` 是图的像素。太小的先放大：系统认不清小字；太长的一段段认，两段叠一点，切在中间的字不会丢。
pub fn lines(image: &Pixels) -> Result<Vec<Line>> {
    let most = OcrEngine::MaxImageDimension().map_err(wrong)? as f64;
    if OcrEngine::TryCreateFromUserProfileLanguages().is_err() { return Err(Problem::new("系统中没有支持文字识别的语言。请在“设置 › 时间和语言 › 语言和区域”中为一种语言添加“光学字符识别”", "Windows has no language for reading text. Add Optical Character Recognition to a language in Settings › Time & language › Language & region")) }
    let flat = if image.see_through() { &image.on([255; 3]) } else { image };
    let k = if image.w.max(image.h) as f64 * 2.0 <= most.min(3000.0) { 2.0 } else { (most / image.w as f64).min(1.0) };
    let (step, over) = ((most / k).min(2400.0), 120.0);
    let mut out: Vec<Line> = vec![];
    let mut top = 0.0;
    loop {
        let Some(part) = flat.crop(rect(0.0, top, image.w as f64, step.floor())) else { break };
        let big = if k == 1.0 { part } else { part.resized((part.w as f64 * k) as usize, (part.h as f64 * k) as usize, image::imageops::FilterType::Triangle) };
        for line in read(&big, k, top).map_err(wrong)? {
            // 叠着的那截认了两遍，留先认到的
            if !out.iter().any(|old| old.frame.cut(line.frame).area() > line.frame.area() * 0.5) { out.push(line) }
        }
        if top + step >= image.h as f64 { break }
        top += (step - over).floor();
    }
    Ok(out)
}
pub fn codes(image: &Pixels) -> Vec<(String, Rect)> {
    let gray = |x: usize, y: usize| { let p = &image.data[(y * image.w + x) * 4..]; ((u32::from(p[0]) * 29 + u32::from(p[1]) * 150 + u32::from(p[2]) * 77) / 256) as u8 };
    let mut out: Vec<(String, Rect)> = vec![];
    for grid in PreparedImage::prepare_from_greyscale(image.w, image.h, gray).detect_grids() {
        let Ok((_, text)) = grid.decode() else { continue };
        let b = grid.bounds.iter().map(|p| rect(f64::from(p.x), f64::from(p.y), 0.0, 0.0)).reduce(Rect::join).unwrap_or_default();
        if !out.iter().any(|o| o.0 == text) { out.push((text, b)) }
    }
    out
}
pub fn all(image: &Pixels) -> Result<Seen> {
    Ok(Seen { lines: lines(image)?, codes: codes(image) })
}
/// 人脸在哪。系统没有这一项（服务器版）就抛错，不当成没有脸。
pub fn faces(image: &Pixels) -> Result<Vec<Rect>> {
    let look = || -> Did<Vec<Rect>> {
        let small = image.within(1600);
        let k = image.w as f64 / small.w as f64;
        let gray = SoftwareBitmap::ConvertWithAlpha(&soft(&small)?, BitmapPixelFormat::Gray8, BitmapAlphaMode::Ignore)?;
        let found = FaceDetector::CreateAsync()?.join()?.DetectFacesAsync(&gray)?.join()?;
        found.into_iter().map(|face| { let b = face.FaceBox()?; Ok(rect(f64::from(b.X), f64::from(b.Y), f64::from(b.Width), f64::from(b.Height)).times(k)) }).collect()
    };
    look().map_err(wrong)
}
/// 一个窗口里，这一点上有哪些界面元素，里面的在前。我们盖着整块屏幕，问系统只会问到自己，所以从那个窗口往下找。
/// 对方可能正卡着，放在别的线上叫；最多找三百毫秒。
pub fn parts(window: isize, p: Point) -> Vec<Rect> {
    let from = std::time::Instant::now();
    let at = POINT { x: p.x as i32, y: p.y as i32 };
    // SAFETY: 这条线自己开关 COM；元素都在里面放掉
    unsafe {
        let opened = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let look = || -> Did<Vec<Rect>> {
            let ask: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let walk = ask.ControlViewWalker()?;
            let mut out = vec![];
            let mut now = ask.ElementFromHandle(windows::Win32::Foundation::HWND(window as *mut _))?;
            'down: while out.len() < 24 {
                let mut kid = walk.GetFirstChildElement(&now).ok();
                while let Some(one) = kid {
                    if from.elapsed().as_millis() > 300 { break 'down }
                    let b = one.CurrentBoundingRectangle()?;
                    if at.x >= b.left && at.x < b.right && at.y >= b.top && at.y < b.bottom && !one.CurrentIsOffscreen()?.as_bool() {
                        out.push(from_rect(b));
                        now = one;
                        continue 'down;
                    }
                    kid = walk.GetNextSiblingElement(&one).ok();
                }
                break;
            }
            out.reverse();
            Ok(out)
        };
        let found = if IsHungAppWindow(windows::Win32::Foundation::HWND(window as *mut _)).as_bool() { vec![] } else { look().unwrap_or_default() };
        if opened { CoUninitialize() }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 画一个二维码的力气太大，只看没有码的图不会认出码、不会崩。
    #[test]
    fn a_blank_picture_has_nothing() {
        let image = Pixels::filled(200, 200, [255; 3]);
        assert!(codes(&image).is_empty());
        // 没装认字语言的机器上会说清楚，不是空的
        if let Ok(lines) = lines(&image) { assert!(lines.is_empty()) }
    }
}
