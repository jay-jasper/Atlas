//! 认图上的字，用系统自带的 Windows.Media.Ocr，不联网。认哪种语言要看系统装了哪几种语言的“光学字符识别”。

use serde_json::{Value, json};
use windows::{Globalization::Language, Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap}, Media::Ocr::OcrEngine, Storage::Streams::DataWriter, System::UserProfile::GlobalizationPreferences, core::HSTRING};

use super::{Job, image::Picture, making::*, once, vision_rules::{self as rules, Word}};
use crate::{Done, Work};

type Sys<T> = windows::core::Result<T>;

fn installed() -> Sys<Vec<String>> {
    OcrEngine::AvailableRecognizerLanguages()?.into_iter().map(|one| Ok(one.LanguageTag()?.to_string())).collect()
}
/// 系统要的位图。
fn bitmap(image: image::RgbaImage) -> Sys<SoftwareBitmap> {
    let (width, height) = (image.width() as i32, image.height() as i32);
    let mut dots = image.into_raw();
    dots.chunks_exact_mut(4).for_each(|p| p.swap(0, 2));
    let writer = DataWriter::new()?;
    writer.WriteBytes(&dots)?;
    SoftwareBitmap::CreateCopyFromBuffer(&writer.DetachBuffer()?, BitmapPixelFormat::Bgra8, width, height)
}
/// 一行行的字，和每行的框。
fn lines(tag: &str, bitmap: &SoftwareBitmap, size: (f64, f64)) -> Sys<Vec<(String, [f64; 4])>> {
    let engine = OcrEngine::TryCreateFromLanguage(&Language::CreateLanguage(&HSTRING::from(tag))?)?;
    let found = engine.RecognizeAsync(bitmap)?.join()?;
    // 没歪的时候是空的，读不出来就当没歪
    let angle = found.TextAngle().and_then(|angle| angle.Value()).unwrap_or(0.0);
    found.Lines()?.into_iter().map(|line| {
        let words = line.Words()?.into_iter().map(|word| {
            let b = word.BoundingRect()?;
            Ok(Word { text: word.Text()?.to_string(), x: b.X.into(), y: b.Y.into(), width: b.Width.into(), height: b.Height.into() })
        }).collect::<Sys<Vec<_>>>()?;
        Ok((rules::joined(&words), rules::boxed(&words, size, angle)))
    }).filter(|line: &Sys<(String, _)>| line.as_ref().map_or(true, |one| !one.0.trim().is_empty())).collect()
}
/// `box` 用占图片的比例写，原点在左上角。
fn text(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let picture = Picture::open(&given(data, "path")?)?;
    let own = GlobalizationPreferences::Languages().map(|all| all.into_iter().map(|one| one.to_string()).collect::<Vec<_>>()).unwrap_or_default();
    let tags = rules::order(&own, &installed().map_err(why)?);
    if tags.is_empty() {
        return Err(failed("ocr.none"));
    }
    let scale = rules::scale((picture.width, picture.height), OcrEngine::MaxImageDimension().unwrap_or(2600));
    let mut image = picture.image(Some((f64::from(picture.width.max(picture.height)) * scale.min(1.0)) as u32))?;
    if scale > 1.0 {
        let to = |n: u32| (f64::from(n) * scale) as u32;
        image = image::imageops::resize(&image, to(image.width()), to(image.height()), image::imageops::FilterType::CatmullRom);
    }
    let size = (f64::from(image.width()), f64::from(image.height()));
    let bitmap = bitmap(image).map_err(why)?;
    // 系统一次只认一种语言，也不说有多大把握：装了的都试一遍，挑最像样的
    let mut best = (f64::MIN, vec![]);
    let mut wrong = None;
    for tag in tags {
        if work.stopped() {
            return Err(failed("stopped"));
        }
        match lines(&tag, &bitmap, size) {
            Ok(found) => {
                let score = rules::score(&found.iter().map(|one| one.0.clone()).collect::<Vec<_>>());
                if score > best.0 {
                    best = (score, found);
                }
            }
            Err(error) => wrong = Some(error),
        }
    }
    if let (f64::MIN, Some(error)) = (best.0, wrong) {
        return Err(why(error));
    }
    Ok(best.1.into_iter().map(|(text, [x, y, width, height])| json!({ "text": text, "box": { "x": x, "y": y, "width": width, "height": height } })).collect())
}

pub const JOBS: &[Job] = &[once("vision.text", text)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{tests::{idle, scratch}, win::draw::Pen};

    #[test]
    fn reads_what_was_drawn() {
        let _com = Com::open();
        let (_kept, base) = scratch("win-vision");
        let mut page = image::RgbaImage::from_pixel(600, 200, image::Rgba([255; 4]));
        let words = Pen::new().unwrap().fitted("Hello Atlas", (500, 100), 48.0, [0; 3]).unwrap();
        image::imageops::overlay(&mut page, &words, 50, 60);
        let path = base.join("a.png");
        page.save(&path).unwrap();
        match text(&json!({ "path": path, "roots": [base] }), &idle()) {
            Ok(found) => {
                assert!(found[0]["text"].as_str().unwrap().contains("Atlas"), "{found}");
                assert!(found[0]["box"]["x"].as_f64().unwrap() < 0.2 && found[0]["box"]["y"].as_f64().unwrap() > 0.2);
            }
            // 有的机器一种都没装
            Err(error) => assert_eq!(error, failed("ocr.none")),
        }
    }
}
