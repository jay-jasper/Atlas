//! PDF：合并、拆开、挑页、转方向、压小、变成图片、加密码、去密码，和把图片合成一个。
//! 改文件的在 `pdf_rules.rs`，变成图片用系统的 Windows.Data.Pdf。密码不进报错。

use std::{fs, path::PathBuf};

use lopdf::Document;
use serde_json::{Value, json};
use windows::{
    Data::Pdf::{PdfDocument, PdfPageRenderOptions},
    Storage::Streams::{DataWriter, IRandomAccessStream, InMemoryRandomAccessStream},
    UI::Color,
    core::{HRESULT, HSTRING, Interface},
};

use super::{Job, image::{Picture, jpeg}, image_rules, making::*, pdf_rules::{self as rules, Book, Paper}, stays};
use crate::{Done, Trouble, Work};

/// 一份大的几百兆，同时只做两件；`pdf.info` 是等着看的，不排在它们后面。

fn password(data: &Value) -> &str {
    data["password"].as_str().unwrap_or_default()
}
fn open(data: &Value) -> Result<(PathBuf, Paper), Trouble> {
    let path = given(data, "path")?;
    let paper = rules::open(&read(&path)?, password(data)).map_err(Trouble)?;
    Ok((path, paper))
}
fn save(doc: &mut Document, place: &Place, more: Value) -> Done {
    let draft = place.draft("pdf")?;
    fs::write(&draft.file, rules::bytes(doc).map_err(Trouble)?)?;
    Ok(made(&place.keep(&draft, "pdf")?, more))
}
/// 原来有密码的，改完还要有。
fn relock(doc: &mut Document, locked: bool, data: &Value) -> Result<(), Trouble> {
    if locked { rules::lock(doc, password(data)).map_err(Trouble) } else { Ok(()) }
}

fn info(data: &Value, _: &Work) -> Done {
    let (doc, locked) = rules::peek(&read(&given(data, "path")?)?, password(data)).map_err(Trouble)?;
    Ok(json!({ "pages": doc.map(|doc| doc.page_iter().count()), "locked": locked }))
}
fn merge(data: &Value, work: &Work) -> Done {
    let (files, place, mut step) = (givens(data, "paths")?, Place::of(data)?, Steps::new(work));
    let (mut book, mut starts) = (Book::new(), vec![]);
    for (n, file) in files.iter().enumerate() {
        let doc = rules::open(&read(file)?, password(data)).map_err(Trouble)?.doc;
        starts.push(book.count() + 1);
        book.add(&doc, &(0..doc.page_iter().count()).collect::<Vec<_>>()).map_err(Trouble)?;
        step.at((n + 1) as f64 / (files.len() + 1) as f64)?;
    }
    let count = book.count();
    save(&mut book.done(), &place, json!({ "pages": count, "starts": starts }))
}
/// 一页一个文件，放进一个新文件夹。
fn each(data: &Value, work: &Work, count: usize, end: &str, mut one: impl FnMut(usize) -> Result<Vec<u8>, Trouble>) -> Done {
    let (place, mut step) = (Place::of(data)?, Steps::new(work));
    let draft = place.draft("")?;
    fs::create_dir(&draft.file)?;
    let digits = count.to_string().len();
    for n in 0..count {
        step.at(n as f64 / count as f64)?;
        fs::write(draft.file.join(format!("{:0digits$}.{end}", n + 1)), one(n)?)?;
    }
    step.at(1.0)?;
    Ok(json!({ "path": place.keep(&draft, "")?, "pages": count }))
}
fn split(data: &Value, work: &Work) -> Done {
    let doc = open(data)?.1.doc;
    each(data, work, doc.page_iter().count(), "pdf", |n| {
        let mut book = Book::new();
        book.add(&doc, &[n]).and_then(|()| rules::bytes(&mut book.done())).map_err(Trouble)
    })
}
fn pick(data: &Value, _: &Work) -> Done {
    let doc = open(data)?.1.doc;
    let which = rules::pages(data["pages"].as_str().unwrap_or_default(), doc.page_iter().count()).map_err(Trouble)?;
    let mut book = Book::new();
    book.add(&doc, &which).map_err(Trouble)?;
    save(&mut book.done(), &Place::of(data)?, json!({ "pages": which.len() }))
}
fn rotate(data: &Value, _: &Work) -> Done {
    let Paper { mut doc, locked } = open(data)?.1;
    let (text, count) = (data["pages"].as_str().unwrap_or_default(), doc.page_iter().count());
    let which = if text.is_empty() { (0..count).collect() } else { rules::pages(text, count).map_err(Trouble)? };
    rules::rotate(&mut doc, &which, data["turn"].as_i64().unwrap_or(90));
    relock(&mut doc, locked, data)?;
    save(&mut doc, &Place::of(data)?, json!({ "pages": which.len() }))
}
/// 小不了多少就不写。
fn shrink(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let (path, Paper { mut doc, locked }) = open(data)?;
    let (place, mut step, count) = (Place::of(data)?, Steps::new(work), doc.page_iter().count());
    if !rules::shrink(&mut doc, |image| jpeg(image, 0.6, &Default::default()).ok(), |at| step.at(at).is_ok()) {
        return Err(failed("stopped"));
    }
    relock(&mut doc, locked, data)?;
    let (file, old) = (rules::bytes(&mut doc).map_err(Trouble)?, path.metadata()?.len());
    if file.len() as f64 >= old as f64 * 0.97 {
        return Ok(Value::Null);
    }
    let draft = place.draft("pdf")?;
    fs::write(&draft.file, file)?;
    Ok(made(&place.keep(&draft, "pdf")?, json!({ "pages": count, "old": old })))
}
fn lock(data: &Value, _: &Work) -> Done {
    let new = data["new"].as_str().filter(|new| !new.is_empty()).ok_or_else(|| failed("newPassword"))?;
    // 别的字在不同的软件里算出来不一样，会打不开
    if !new.bytes().all(|b| (32..=126).contains(&b)) {
        return Err(failed("plainPassword"));
    }
    let mut doc = open(data)?.1.doc;
    let count = doc.page_iter().count();
    rules::lock(&mut doc, new).map_err(Trouble)?;
    let file = rules::bytes(&mut doc).map_err(Trouble)?;
    // 存之前真的打开一次：不给密码打不开，给了打得开
    if !matches!(rules::peek(&file, ""), Ok((None, true))) || !matches!(rules::peek(&file, new), Ok((Some(_), true))) {
        return Err(failed("notLocked"));
    }
    let place = Place::of(data)?;
    let draft = place.draft("pdf")?;
    fs::write(&draft.file, file)?;
    Ok(made(&place.keep(&draft, "pdf")?, json!({ "pages": count })))
}
fn unlock(data: &Value, _: &Work) -> Done {
    // 打开时已经解开了，照原样写出去就没有密码
    let mut doc = open(data)?.1.doc;
    if doc.is_encrypted() {
        return Err(failed("stillLocked"));
    }
    let count = doc.page_iter().count();
    save(&mut doc, &Place::of(data)?, json!({ "pages": count }))
}

type Sys<T> = windows::core::Result<T>;
fn load(file: &[u8], password: &str) -> Sys<PdfDocument> {
    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(file)?;
    writer.StoreAsync()?.join()?;
    writer.DetachStream()?;
    stream.Seek(0)?;
    if password.is_empty() { PdfDocument::LoadFromStreamAsync(&stream)?.join() } else { PdfDocument::LoadFromStreamWithPasswordAsync(&stream, &HSTRING::from(password))?.join() }
}
/// 系统那套不认 AES-256（微软确认过），而我们自己加的正是这种：它打不开、又真有密码的，先在内存里解开再给它。
fn shown(file: &[u8], password: &str) -> Result<PdfDocument, Trouble> {
    const WRONG: HRESULT = HRESULT(0x8007_052B_u32 as i32);
    match load(file, password) {
        Ok(doc) => return Ok(doc),
        Err(error) if error.code() == WRONG => return Err(failed(if password.is_empty() { "locked" } else { "password" })),
        Err(_) => {}
    }
    let Paper { mut doc, locked } = rules::open(file, password).map_err(Trouble)?;
    if !locked {
        return Err(failed("notPDF"));
    }
    load(&rules::bytes(&mut doc).map_err(Trouble)?, "").map_err(|_| failed("notPDF"))
}
/// 200 dpi 的 PNG。
fn drawn(doc: &PdfDocument, n: u32) -> Sys<Vec<u8>> {
    let page = doc.GetPage(n)?;
    let size = page.Size()?;
    // 系统说的大小一英寸是 96
    let want = [size.Width, size.Height].map(|n| (n * 200.0 / 96.0).round().max(1.0));
    let render = |width: f32, height: f32| -> Sys<Vec<u8>> {
        let options = PdfPageRenderOptions::new()?;
        options.SetDestinationWidth(width as u32)?;
        options.SetDestinationHeight(height as u32)?;
        options.SetBackgroundColor(Color { A: 255, R: 255, G: 255, B: 255 })?;
        let stream = InMemoryRandomAccessStream::new()?;
        page.RenderWithOptionsToStreamAsync(&stream, &options)?.join()?;
        all_of(&stream.cast::<IRandomAccessStream>()?)
    };
    let made = render(want[0], want[1])?;
    // 屏幕放大了的电脑，有的系统会照着放大画：看真的多宽，不对就照比例再来一次
    let got = made.get(16..20).map_or(want[0], |n| u32::from_be_bytes([n[0], n[1], n[2], n[3]]) as f32);
    let scale = want[0] / got.max(1.0);
    let made = if (scale - 1.0).abs() > 0.02 { render((want[0] * scale).max(1.0), (want[1] * scale).max(1.0))? } else { made };
    page.Close()?;
    Ok(made)
}
fn to_images(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let doc = shown(&read(&given(data, "path")?)?, password(data))?;
    each(data, work, doc.PageCount().map_err(why)? as usize, "png", |n| drawn(&doc, n as u32).map_err(|_| failed(&format!("page {}", n + 1))))
}
/// 几张图合成一个，一张一页。
fn from_images(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let (files, place, mut step, mut book) = (givens(data, "paths")?, Place::of(data)?, Steps::new(work), Book::new());
    let (quality, steps) = (data["quality"].as_f64().unwrap_or(0.85), data["steps"].as_array().map_or(&[][..], Vec::as_slice));
    for (n, file) in files.iter().enumerate() {
        step.at(n as f64 / files.len() as f64)?;
        let picture = Picture::open(file)?;
        let image = picture.image(image_rules::longest(steps, (picture.width, picture.height)))?;
        let (size, along) = (image.dimensions(), picture.along());
        let made = jpeg(&image.into(), quality, &along)?;
        book.picture(made, size, along.icc, rules::paper(size.0, size.1, Some(picture.dpi)));
    }
    let count = book.count();
    step.at(1.0)?;
    save(&mut book.done(), &place, json!({ "pages": count }))
}

pub const JOBS: &[Job] = &[
    stays("pdf.info", info), stays("pdf.merge", merge), stays("pdf.split", split), stays("pdf.pick", pick), stays("pdf.rotate", rotate), stays("pdf.shrink", shrink),
    stays("pdf.toImages", to_images), stays("pdf.fromImages", from_images), stays("pdf.lock", lock), stays("pdf.unlock", unlock),
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn goes_all_the_way_round() {
        let (_kept, base) = scratch("win-pdf");
        let images: Vec<PathBuf> = (1..=3u8).map(|n| {
            let path = base.join(format!("{n}.png"));
            image::RgbaImage::from_pixel(300, 200, image::Rgba([n * 60, 0, 0, 255])).save(&path).unwrap();
            path
        }).collect();
        let ask = |job: fn(&Value, &Work) -> Done, path: &Value, more: Value| {
            let mut data = json!({ "path": path, "beside": path, "roots": [base] });
            more.as_object().unwrap().iter().for_each(|(key, value)| data[key] = value.clone());
            job(&data, &idle())
        };
        let first = json!(images[0]);
        let book = ask(from_images, &first, json!({ "paths": images })).unwrap();
        assert_eq!((book["pages"].as_u64(), book["path"].as_str()), (Some(3), base.join("1.pdf").to_str()));
        let path = &book["path"];
        assert_eq!(ask(info, path, json!({})).unwrap(), json!({ "pages": 3, "locked": false }));
        assert_eq!(ask(pick, path, json!({ "pages": "9" })), Err(failed("pageNumbers 3")));
        assert_eq!(ask(merge, path, json!({ "paths": [path, path] })).unwrap()["starts"], json!([1, 4]));
        assert_eq!(ask(rotate, path, json!({ "turn": 90, "pages": "2-", "add": " 转" })).unwrap()["pages"], 2);
        let folder = ask(split, path, json!({ "add": " 拆开" })).unwrap();
        assert_eq!(fs::read_dir(folder["path"].as_str().unwrap()).unwrap().count(), 3);
        let locked = ask(lock, path, json!({ "new": "abc 123", "add": " 锁" })).unwrap();
        assert_eq!(ask(lock, path, json!({ "new": "密码" })), Err(failed("plainPassword")));
        assert_eq!(ask(info, &locked["path"], json!({})).unwrap(), json!({ "pages": null, "locked": true }));
        assert_eq!(ask(unlock, &locked["path"], json!({ "password": "x" })), Err(failed("password")));
        assert!(ask(unlock, &locked["path"], json!({ "password": "abc 123", "add": " 开" })).is_ok());
        // 都变得成图片，加了密的也是
        for (path, password) in [(path, ""), (&locked["path"], "abc 123")] {
            let shown = ask(to_images, path, json!({ "password": password, "add": " 图" })).unwrap();
            let page = image::open(PathBuf::from(shown["path"].as_str().unwrap()).join("1.png")).unwrap();
            assert!(page.width().abs_diff(833) < 3 && page.height().abs_diff(556) < 3, "{} {}", page.width(), page.height());
        }
        assert_eq!(ask(to_images, &locked["path"], json!({})), Err(failed("locked")));
        assert!(fs::read_dir(&base).unwrap().flatten().all(|one| !one.file_name().to_string_lossy().starts_with(".atlas")));
    }
}
