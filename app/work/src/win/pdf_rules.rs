//! PDF 里不碰系统的：页码怎么写、挑页、合并、转方向、压图片、加密码。变成图片的在 `pdf.rs`。
//! 密码不进报错。

use std::{collections::{BTreeMap, BTreeSet, HashMap}, io::Cursor, sync::Arc};

use image::{DynamicImage, GrayImage, ImageDecoder, RgbImage, imageops::FilterType};
use lopdf::{
    Dictionary, Document, EncryptionState, EncryptionVersion, LoadOptions, Object, ObjectId, Permissions, Stream, dictionary,
    encryption::crypt_filters::{Aes256CryptFilter, CryptFilter},
};

pub type Did<T> = Result<T, String>;

/// `1-3, 5, 8-` 变成一页一页的，从 0 数。
pub fn pages(text: &str, count: usize) -> Did<Vec<usize>> {
    let bad = || format!("failed:pageNumbers {count}");
    let mut all = vec![];
    for part in text.split([',', '，', '、', ' ']).filter(|part| !part.is_empty()) {
        let ends: Vec<&str> = part.split('-').map(str::trim).collect();
        let read = |text: &str, or: usize| if text.is_empty() { Ok(or) } else { text.parse::<usize>().map_err(|_| bad()) };
        let (from, to) = match ends[..] {
            [one] => (read(one, 1)?, read(one, 1)?),
            [from, to] => (read(from, 1)?, read(to, count)?),
            _ => return Err(bad()),
        };
        if from < 1 || to > count || from > to {
            return Err(bad());
        }
        all.extend(from - 1..to);
    }
    if all.is_empty() { Err(bad()) } else { Ok(all) }
}
/// 一张图占多大一页。扫描的照原来的尺寸，别的一个像素一点；都不超过一张 A4，照片不会变成几米宽。
pub fn paper(width: u32, height: u32, dpi: Option<f64>) -> (f64, f64) {
    let real = dpi.filter(|dpi| *dpi >= 150.0).map_or(1.0, |dpi| 72.0 / dpi);
    let (w, h) = (f64::from(width) * real, f64::from(height) * real);
    let fit = (842.0 / w.max(h)).min(595.0 / w.min(h)).min(1.0);
    ((w * fit).round().max(1.0), (h * fit).round().max(1.0))
}

/// 打开了的一份。`locked` 是要密码才能看。
pub struct Paper {
    pub doc: Document,
    pub locked: bool,
}
/// 看有没有密码。密码不对时 `None`，第二个还是告诉你它锁着。
pub fn peek(file: &[u8], password: &str) -> Did<(Option<Document>, bool)> {
    let bad = |_| "failed:notPDF".to_owned();
    // 不给密码也会试一次空的：只限制打印、复制的，谁都能打开
    let doc = Document::load_mem(file).map_err(bad)?;
    if !doc.is_encrypted() {
        return if doc.page_iter().next().is_some() { Ok((Some(doc), false)) } else { Err("failed:notPDF".into()) };
    }
    if password.is_empty() {
        return Ok((None, true));
    }
    Ok((Document::load_mem_with_options(file, LoadOptions::with_password(password)).ok().filter(|doc| !doc.is_encrypted()), true))
}
pub fn open(file: &[u8], password: &str) -> Did<Paper> {
    match peek(file, password)? {
        (Some(doc), locked) => Ok(Paper { doc, locked }),
        _ => Err(if password.is_empty() { "failed:locked" } else { "failed:password" }.into()),
    }
}
/// 去掉以前加密、分段存放留下的，写成一份新的。
pub fn bytes(doc: &mut Document) -> Did<Vec<u8>> {
    let mut out = vec![];
    for key in [b"Prev".as_slice(), b"XRefStm", b"Type", b"W", b"Index", b"Filter", b"DecodeParms", b"Length"] {
        doc.trailer.remove(key);
    }
    doc.save_to(&mut out).map_err(|_| "failed:notWritten")?;
    Ok(out)
}

/// 每页自己没写、照上一层来的几样，要跟着页一起抄。
const INHERITED: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];
fn inherited(doc: &Document, page: ObjectId, key: &[u8]) -> Option<Object> {
    let mut at = page;
    // 坏文件里上一层可能绕圈
    for _ in 0..64 {
        let one = doc.get_dictionary(at).ok()?;
        if let Ok(found) = one.get(key) {
            return Some(found.clone());
        }
        at = one.get(b"Parent").ok()?.as_reference().ok()?;
    }
    None
}

/// 正在拼的一份新的。
pub struct Book {
    doc: Document,
    root: ObjectId,
    pages: Vec<Object>,
    fields: Vec<Object>,
    form: Dictionary,
}
/// 抄一份里的东西：旧编号到新编号，抄过的不再抄；没挑上的页不能跟着链接混进来。
struct Copying<'a> {
    from: &'a Document,
    seen: HashMap<ObjectId, ObjectId>,
    outside: BTreeSet<ObjectId>,
}
impl Book {
    pub fn new() -> Self {
        let mut doc = Document::with_version("1.7");
        let root = doc.new_object_id();
        Self { doc, root, pages: vec![], fields: vec![], form: Dictionary::new() }
    }
    pub fn count(&self) -> usize {
        self.pages.len()
    }
    /// 一层层往里抄。东西可能套得很深，所以排着队来，不用自己叫自己。
    fn bring(&mut self, copying: &mut Copying, object: &Object) -> Object {
        let mut waiting = vec![];
        let first = self.renumber(copying, object, &mut waiting);
        while let Some((old, new)) = waiting.pop() {
            let copied = copying.from.get_object(old).cloned().unwrap_or(Object::Null);
            let copied = self.renumber(copying, &copied, &mut waiting);
            self.doc.objects.insert(new, copied);
        }
        first
    }
    fn renumber(&mut self, copying: &mut Copying, object: &Object, waiting: &mut Vec<(ObjectId, ObjectId)>) -> Object {
        match object {
            Object::Reference(old) if copying.outside.contains(old) => Object::Null,
            Object::Reference(old) => Object::Reference(*copying.seen.entry(*old).or_insert_with(|| {
                let new = self.doc.new_object_id();
                waiting.push((*old, new));
                new
            })),
            Object::Array(all) => Object::Array(all.iter().map(|one| self.renumber(copying, one, waiting)).collect()),
            Object::Dictionary(all) => Object::Dictionary(self.each(copying, all, waiting)),
            Object::Stream(stream) => {
                let mut stream = stream.clone();
                stream.dict = self.each(copying, &stream.dict, waiting);
                Object::Stream(stream)
            }
            _ => object.clone(),
        }
    }
    fn each(&mut self, copying: &mut Copying, all: &Dictionary, waiting: &mut Vec<(ObjectId, ObjectId)>) -> Dictionary {
        all.iter().map(|(key, one)| (key.clone(), self.renumber(copying, one, waiting))).collect()
    }
    /// 抄几页进来。`which` 从 0 数；同一页写了两次就抄两份。
    pub fn add(&mut self, from: &Document, which: &[usize]) -> Did<()> {
        let all: Vec<ObjectId> = from.page_iter().collect();
        let mut picked = vec![];
        for n in which {
            picked.push(*all.get(*n).ok_or_else(|| format!("failed:page {}", n + 1))?);
        }
        let outside = all.iter().filter(|id| !picked.contains(id)).copied().collect();
        let mut copying = Copying { from, seen: HashMap::new(), outside };
        // 先给每页留好编号，页里的链接才指得到
        let mut places = vec![];
        for old in &picked {
            let new = self.doc.new_object_id();
            copying.seen.entry(*old).or_insert(new);
            places.push(new);
        }
        for ((old, new), n) in picked.iter().zip(places).zip(which) {
            let mut page = from.get_dictionary(*old).map_err(|_| format!("failed:page {}", n + 1))?.clone();
            for key in INHERITED {
                if let Some(value) = inherited(from, *old, key) {
                    page.set(key, value);
                }
            }
            // 上一层、文章顺序、结构树都是整份的，不跟着走
            for key in [b"Parent".as_slice(), b"B", b"StructParents"] {
                page.remove(key);
            }
            let Object::Dictionary(mut page) = self.bring(&mut copying, &Object::Dictionary(page)) else { continue };
            page.set("Parent", Object::Reference(self.root));
            self.doc.objects.insert(new, Object::Dictionary(page));
            self.pages.push(Object::Reference(new));
        }
        self.keep_form(&mut copying, &picked);
        Ok(())
    }
    /// 表单里的格子还能填：把挑上的页里的格子登记回去。
    fn keep_form(&mut self, copying: &mut Copying, picked: &[ObjectId]) {
        let from = copying.from;
        let Some(form) = from.catalog().ok().and_then(|top| top.get_deref(b"AcroForm", from).ok()).and_then(|form| form.as_dict().ok()) else { return };
        let mut tops = BTreeSet::new();
        for page in picked {
            let notes = from.get_dictionary(*page).ok().and_then(|page| page.get_deref(b"Annots", from).ok()).and_then(|all| all.as_array().ok());
            for note in notes.into_iter().flatten().filter_map(|one| one.as_reference().ok()) {
                let Ok(one) = from.get_dictionary(note) else { continue };
                if one.get(b"Subtype").and_then(Object::as_name).ok() != Some(b"Widget") {
                    continue;
                }
                let mut top = note;
                for _ in 0..64 {
                    match from.get_dictionary(top).and_then(|one| one.get(b"Parent")).and_then(Object::as_reference) {
                        Ok(up) => top = up,
                        Err(_) => break,
                    }
                }
                tops.insert(top);
            }
        }
        for top in tops {
            let field = self.bring(copying, &Object::Reference(top));
            self.fields.push(field);
        }
        for key in [b"DR".as_slice(), b"DA", b"Q", b"NeedAppearances"] {
            if let (Ok(value), false) = (form.get(key), self.form.has(key)) {
                let value = self.bring(copying, &value.clone());
                self.form.set(key, value);
            }
        }
    }
    /// 一张图一页。`jpeg` 原样放进去，一个像素都不少。
    pub fn picture(&mut self, jpeg: Vec<u8>, (width, height): (u32, u32), icc: Option<Vec<u8>>, (w, h): (f64, f64)) {
        let color = match icc {
            Some(icc) => {
                let profile = self.doc.add_object(Stream::new(dictionary! { "N" => 3, "Alternate" => "DeviceRGB" }, icc));
                Object::Array(vec!["ICCBased".into(), profile.into()])
            }
            None => "DeviceRGB".into(),
        };
        let about = dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => i64::from(width), "Height" => i64::from(height), "ColorSpace" => color, "BitsPerComponent" => 8, "Filter" => "DCTDecode" };
        let image = self.doc.add_object(Stream::new(about, jpeg).with_compression(false));
        let drawn = self.doc.add_object(Stream::new(Dictionary::new(), format!("q {w} 0 0 {h} 0 0 cm /Im0 Do Q").into_bytes()));
        let page = dictionary! {
            "Type" => "Page", "Parent" => self.root, "Contents" => drawn,
            "MediaBox" => vec![0.into(), 0.into(), Object::Real(w as f32), Object::Real(h as f32)],
            "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => image } },
        };
        let page = self.doc.add_object(page);
        self.pages.push(page.into());
    }
    pub fn done(mut self) -> Document {
        let count = self.pages.len() as i64;
        self.doc.objects.insert(self.root, dictionary! { "Type" => "Pages", "Kids" => self.pages, "Count" => count }.into());
        let mut top = dictionary! { "Type" => "Catalog", "Pages" => self.root };
        if !self.fields.is_empty() {
            self.form.set("Fields", self.fields);
            top.set("AcroForm", self.form);
        }
        let top = self.doc.add_object(top);
        self.doc.trailer.set("Root", top);
        self.doc
    }
}

/// 转几页。原来就转过的接着转。
pub fn rotate(doc: &mut Document, which: &[usize], turn: i64) {
    let all: Vec<ObjectId> = doc.page_iter().collect();
    for page in which.iter().filter_map(|n| all.get(*n)) {
        let now = inherited(doc, *page, b"Rotate").and_then(|one| one.as_i64().ok()).unwrap_or(0);
        if let Ok(one) = doc.get_dictionary_mut(*page) {
            one.set("Rotate", (now + turn).rem_euclid(360));
        }
    }
}

/// 加密码，AES-256。打开和改都用同一个。
pub fn lock(doc: &mut Document, password: &str) -> Did<()> {
    let bad = "failed:notLocked";
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).map_err(|_| bad)?;
    if doc.trailer.get(b"ID").is_err() {
        let mut id = vec![0u8; 16];
        getrandom::fill(&mut id).map_err(|_| bad)?;
        let id = Object::String(id, lopdf::StringFormat::Hexadecimal);
        doc.trailer.set("ID", vec![id.clone(), id]);
    }
    let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
    let version = EncryptionVersion::V5 {
        encrypt_metadata: true, crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]), file_encryption_key: &key, stream_filter: b"StdCF".to_vec(), string_filter: b"StdCF".to_vec(),
        owner_password: password, user_password: password, permissions: Permissions::all(),
    };
    let state = EncryptionState::try_from(version).map_err(|_| bad)?;
    if doc.version.as_str() < "1.7" {
        doc.version = "1.7".into();
    }
    doc.encrypt(&state).map_err(|_| bad)?;
    // lopdf 不写钥匙有多长，苹果的“预览”就打不开
    let about = doc.trailer.get(b"Encrypt").and_then(Object::as_reference).and_then(|id| doc.get_dictionary_mut(id)).map_err(|_| bad)?;
    about.set("Length", 256);
    about.set("CF", dictionary! { "StdCF" => dictionary! { "Type" => "CryptFilter", "CFM" => "AESV3", "AuthEvent" => "DocOpen", "Length" => 32 } });
    Ok(())
}

/// 屏幕上看够用的清楚：一页的长边 150 dpi。
const SHARP: f64 = 150.0 / 72.0;
/// 能重新压的图：普通的 RGB 或灰度，每个颜色 8 位。印刷的、遮罩、别的压法都不碰。
fn plain(doc: &Document, stream: &Stream) -> Option<DynamicImage> {
    let get = |key: &[u8]| stream.dict.get_deref(key, doc).ok();
    let whole = |key: &[u8]| get(key).and_then(|one| one.as_i64().ok()).and_then(|n| u32::try_from(n).ok());
    if get(b"ImageMask").and_then(|one| one.as_bool().ok()) == Some(true) || get(b"Decode").is_some() || get(b"Mask").is_some_and(|one| one.as_array().is_ok()) {
        return None;
    }
    let space = get(b"ColorSpace")?;
    let named = |name: &[u8]| match name { b"DeviceRGB" | b"CalRGB" => Some(3), b"DeviceGray" | b"CalGray" => Some(1), _ => None };
    let channels = match space {
        Object::Name(name) => named(name),
        Object::Array(all) => match all.first()?.as_name().ok()? {
            b"ICCBased" => doc.dereference(all.get(1)?).ok()?.1.as_stream().ok()?.dict.get(b"N").and_then(Object::as_i64).ok(),
            name => named(name),
        },
        _ => None,
    }?;
    let (width, height) = (whole(b"Width")?, whole(b"Height")?);
    // 小图标不值得，压成 JPG 反而糊
    if width * height < 4096 || !matches!(channels, 1 | 3) || u64::from(width) * u64::from(height) > 1 << 28 {
        return None;
    }
    if stream.filters().ok().as_deref() == Some(&[b"DCTDecode".as_slice()]) {
        let from = image::codecs::jpeg::JpegDecoder::new(Cursor::new(&stream.content)).ok()?;
        if i64::from(from.color_type().channel_count()) != channels || matches!(from.original_color_type(), image::ExtendedColorType::Cmyk8) {
            return None;
        }
        return DynamicImage::from_decoder(from).ok();
    }
    if whole(b"BitsPerComponent") != Some(8) {
        return None;
    }
    let mut dots = stream.get_plain_content().ok()?;
    let size = width as usize * height as usize * channels as usize;
    if dots.len() < size {
        return None;
    }
    dots.truncate(size);
    if channels == 3 { RgbImage::from_raw(width, height, dots).map(Into::into) } else { GrayImage::from_raw(width, height, dots).map(Into::into) }
}
/// 每页用到的图，和那一页最长多少点。用在几页上的照最大的那页。
fn pictures(doc: &Document) -> BTreeMap<ObjectId, f64> {
    let mut found: BTreeMap<ObjectId, f64> = BTreeMap::new();
    for page in doc.page_iter() {
        let side = inherited(doc, page, b"CropBox").or_else(|| inherited(doc, page, b"MediaBox")).and_then(|one| doc.dereference(&one).ok().and_then(|one| one.1.as_array().ok().cloned()))
            .map(|all| all.iter().map(|n| f64::from(doc.dereference(n).ok().and_then(|one| one.1.as_float().ok()).unwrap_or(0.0))).collect::<Vec<_>>())
            .filter(|all| all.len() == 4).map_or(842.0, |b| (b[2] - b[0]).abs().max((b[3] - b[1]).abs()).max(72.0));
        // 图可能套在一块块小的里面
        let (mut waiting, mut seen) = (inherited(doc, page, b"Resources").into_iter().collect::<Vec<_>>(), BTreeSet::new());
        while let Some(one) = waiting.pop() {
            let Some(inside) = doc.dereference(&one).ok().and_then(|one| one.1.as_dict().ok()).and_then(|one| one.get_deref(b"XObject", doc).ok()).and_then(|one| one.as_dict().ok()) else { continue };
            for id in inside.iter().filter_map(|(_, one)| one.as_reference().ok()) {
                let Some(stream) = doc.get_object(id).ok().and_then(|one| one.as_stream().ok()).filter(|_| seen.insert(id)) else { continue };
                match stream.dict.get(b"Subtype").and_then(Object::as_name) {
                    Ok(b"Image") => {
                        let most = found.entry(id).or_insert(0.0);
                        *most = most.max(side);
                    }
                    Ok(b"Form") => waiting.extend(stream.dict.get(b"Resources").ok().cloned()),
                    _ => {}
                }
            }
        }
    }
    found
}
/// 只重新压里面的图片，文字还是文字。`jpeg` 是怎么写 JPG；返回 `false` 是不要了。
pub fn shrink(doc: &mut Document, jpeg: impl Fn(&DynamicImage) -> Option<Vec<u8>>, mut step: impl FnMut(f64) -> bool) -> bool {
    let all = pictures(doc);
    let count = all.len().max(1) as f64;
    for (n, (id, side)) in all.into_iter().enumerate() {
        if !step(n as f64 / count) {
            return false;
        }
        let Some((image, before)) = doc.get_object(id).ok().and_then(|one| one.as_stream().ok()).and_then(|stream| Some((plain(doc, stream)?, stream.content.len()))) else { continue };
        let most = (side * SHARP).ceil() as u32;
        let image = if image.width().max(image.height()) > most { image.resize(most, most, FilterType::Triangle) } else { image };
        let Some(made) = jpeg(&image).filter(|made| made.len() < before * 9 / 10) else { continue };
        if let Ok(stream) = doc.get_object_mut(id).and_then(Object::as_stream_mut) {
            stream.dict.remove(b"DecodeParms");
            for (key, value) in [("Filter", Object::from("DCTDecode")), ("Width", i64::from(image.width()).into()), ("Height", i64::from(image.height()).into()), ("BitsPerComponent", 8.into())] {
                stream.dict.set(key, value);
            }
            stream.set_content(made);
            stream.allows_compression = false;
        }
    }
    doc.prune_objects();
    doc.compress();
    step(1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每页写着自己是第几页，大小也不一样。`Resources` 和方向写在上一层。
    fn sample(count: usize) -> Document {
        let mut doc = Document::with_version("1.4");
        let root = doc.new_object_id();
        let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let pages: Vec<ObjectId> = (0..count).map(|n| {
            let text = doc.add_object(Stream::new(Dictionary::new(), format!("BT /F1 24 Tf 20 20 Td (page {}) Tj ET", n + 1).into_bytes()));
            doc.add_object(dictionary! { "Type" => "Page", "Parent" => root, "Contents" => text, "MediaBox" => vec![0.into(), 0.into(), (100 + n as i64).into(), 200.into()] })
        }).collect();
        // 第一页有个链接指着最后一页
        let link = doc.add_object(dictionary! { "Type" => "Annot", "Subtype" => "Link", "Dest" => vec![Object::from(pages[count - 1]), "Fit".into()] });
        doc.get_dictionary_mut(pages[0]).unwrap().set("Annots", vec![Object::from(link)]);
        let kids: Vec<Object> = pages.iter().map(|id| Object::from(*id)).collect();
        doc.objects.insert(root, dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count as i64, "Rotate" => 90, "Resources" => dictionary! { "Font" => dictionary! { "F1" => font } } }.into());
        let top = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => root });
        doc.trailer.set("Root", top);
        doc
    }
    fn again(doc: &mut Document) -> Document {
        open(&bytes(doc).unwrap(), "").unwrap().doc
    }
    fn texts(doc: &Document) -> Vec<String> {
        doc.page_iter().map(|page| String::from_utf8(doc.get_page_content(page).unwrap()).unwrap().split(['(', ')']).nth(1).unwrap().to_owned()).collect()
    }
    fn turns(doc: &Document) -> Vec<i64> {
        doc.page_iter().map(|page| inherited(doc, page, b"Rotate").map_or(0, |one| one.as_i64().unwrap())).collect()
    }
    fn jpeg(image: &DynamicImage) -> Option<Vec<u8>> {
        let mut out = vec![];
        image.write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 60)).ok()?;
        Some(out)
    }

    #[test]
    fn page_numbers() {
        assert_eq!(pages("1-3, 5，8-", 9).unwrap(), [0, 1, 2, 4, 7, 8]);
        assert_eq!(pages("-2、4", 9).unwrap(), [0, 1, 3]);
        for bad in ["", " , ", "0", "10", "3-1", "1-2-3", "a", "5-10"] {
            assert_eq!(pages(bad, 9), Err("failed:pageNumbers 9".into()), "{bad}");
        }
    }
    #[test]
    fn paper_sizes() {
        assert_eq!(paper(4032, 3024, Some(72.0)), (793.0, 595.0));
        assert_eq!(paper(2480, 3508, Some(300.0)), (595.0, 842.0));
        assert_eq!(paper(1050, 600, Some(300.0)), (252.0, 144.0));
        assert_eq!(paper(300, 200, None), (300.0, 200.0));
        assert_eq!(paper(1000, 9000, None), (94.0, 842.0));
    }
    #[test]
    fn picks_and_merges() {
        let (one, two) = (sample(5), sample(2));
        let mut book = Book::new();
        book.add(&one, &[0, 2]).unwrap();
        book.add(&two, &[0, 1]).unwrap();
        assert_eq!(book.count(), 4);
        assert_eq!(book.add(&two, &[7]), Err("failed:page 8".into()));
        let made = again(&mut book.done());
        assert_eq!(texts(&made), ["page 1", "page 3", "page 1", "page 2"]);
        assert_eq!(turns(&made), [90; 4]);
        // 没挑上的页没有跟着链接混进来，挑上的链接还指得到
        assert_eq!(made.objects.values().filter(|one| one.type_name().is_ok_and(|name| name == b"Page")).count(), 4);
        let all: Vec<ObjectId> = made.page_iter().collect();
        let to = |page: ObjectId| made.get_page_annotations(page).unwrap()[0].get(b"Dest").unwrap().as_array().unwrap()[0].clone();
        assert_eq!((to(all[0]), to(all[2])), (Object::Null, Object::Reference(all[3])));
    }
    #[test]
    fn a_form_can_still_be_filled() {
        let mut doc = sample(2);
        let pages: Vec<ObjectId> = doc.page_iter().collect();
        let fields: Vec<Object> = pages.iter().enumerate().map(|(n, page)| {
            let field = doc.add_object(dictionary! { "Type" => "Annot", "Subtype" => "Widget", "FT" => "Tx", "T" => Object::string_literal(format!("name{n}")), "P" => *page });
            doc.get_dictionary_mut(*page).unwrap().set("Annots", vec![Object::from(field)]);
            field.into()
        }).collect();
        doc.catalog_mut().unwrap().set("AcroForm", dictionary! { "Fields" => fields, "DA" => Object::string_literal("/F1 0 Tf") });
        let mut book = Book::new();
        book.add(&doc, &[1]).unwrap();
        let made = again(&mut book.done());
        let form = made.catalog().unwrap().get(b"AcroForm").unwrap().as_dict().unwrap();
        let fields = form.get(b"Fields").unwrap().as_array().unwrap();
        assert!(fields.len() == 1 && form.has(b"DA"));
        assert_eq!(made.get_dictionary(fields[0].as_reference().unwrap()).unwrap().get(b"T").unwrap().as_str().unwrap(), b"name1");
    }
    #[test]
    fn turns_pages() {
        let mut doc = sample(3);
        rotate(&mut doc, &[0, 2], 270);
        assert_eq!(turns(&again(&mut doc)), [0, 90, 0]);
        assert_eq!(texts(&again(&mut doc)), ["page 1", "page 2", "page 3"]);
    }
    #[test]
    fn locks_and_unlocks() {
        let mut doc = sample(2);
        lock(&mut doc, "secret 1!").unwrap();
        let file = bytes(&mut doc).unwrap();
        assert!(!file.windows(6).any(|part| part == b"page 1") && !file.windows(8).any(|part| part == b"secret 1"));
        assert!(file.windows(10).any(|part| part == b"/Length 32"), "不写有多长，苹果的打不开");
        assert!(matches!(peek(&file, ""), Ok((None, true))) && matches!(peek(&file, "x"), Ok((None, true))));
        assert_eq!((open(&file, "").err().unwrap(), open(&file, "x").err().unwrap()), ("failed:locked".into(), "failed:password".into()));
        let mut paper = open(&file, "secret 1!").unwrap();
        assert!(paper.locked);
        assert_eq!(texts(&paper.doc), ["page 1", "page 2"]);
        let plain = open(&bytes(&mut paper.doc).unwrap(), "").unwrap();
        assert!(!plain.locked && texts(&plain.doc) == ["page 1", "page 2"]);
        // 解开的再加一次
        lock(&mut paper.doc, "new").unwrap();
        assert!(open(&bytes(&mut paper.doc).unwrap(), "new").unwrap().locked);
        assert_eq!(open(b"not a pdf", "").err().unwrap(), "failed:notPDF");
    }
    #[test]
    fn only_pictures_get_smaller() {
        let photo = DynamicImage::from(RgbImage::from_fn(2400, 1800, |x, y| image::Rgb([(x / 10) as u8, (y / 8) as u8, ((x * 7 + y * 3) % 40) as u8])));
        let mut book = Book::new();
        let mut big = vec![];
        photo.write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut big, 98)).unwrap();
        book.picture(big, (2400, 1800), None, paper(2400, 1800, None));
        book.add(&sample(1), &[0]).unwrap();
        let mut doc = book.done();
        // 没压过的一张，挂在第二页上；和一张不能碰的遮罩
        let second = doc.page_iter().nth(1).unwrap();
        let raw = dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => 100, "Height" => 100, "ColorSpace" => "DeviceGray", "BitsPerComponent" => 8 };
        let mask = dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => 100, "Height" => 100, "ImageMask" => true, "BitsPerComponent" => 1 };
        let (raw, mask) = (doc.add_object(Stream::new(raw, (0..10_000).map(|n| (n % 251) as u8).collect())), doc.add_object(Stream::new(mask, vec![0xAA; 1300])));
        doc.get_dictionary_mut(second).unwrap().set("Resources", dictionary! { "XObject" => dictionary! { "A" => raw, "B" => mask } });
        let old = bytes(&mut doc).unwrap().len();
        let mut asked = 0;
        assert!(shrink(&mut doc, jpeg, |_| { asked += 1; true }));
        let file = bytes(&mut doc).unwrap();
        assert!(asked >= 3 && file.len() < old / 2, "{} {old}", file.len());
        let made = open(&file, "").unwrap().doc;
        let images: Vec<_> = made.objects.values().filter_map(|one| one.as_stream().ok()).filter(|one| one.dict.get(b"Subtype").is_ok_and(|name| name.as_name().ok() == Some(b"Image"))).collect();
        let first = images.iter().find(|one| one.dict.get(b"Width").unwrap().as_i64().unwrap() > 1000).unwrap();
        assert_eq!(image::load_from_memory(&first.content).unwrap().width() as i64, first.dict.get(b"Width").unwrap().as_i64().unwrap());
        assert!(images.iter().any(|one| one.dict.has(b"ImageMask")));
        assert!(!shrink(&mut doc, jpeg, |_| false));
    }
}
