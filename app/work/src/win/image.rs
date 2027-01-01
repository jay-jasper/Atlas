//! 图片：看多大、取颜色、画小图、换格式、改尺寸、压小、加水印、去掉拍摄信息、把图上的字换掉。
//! 用系统的 WIC 读写，HEIC、AVIF、RAW 要装微软商店里的扩展；系统不认的 WebP 这些再用 Rust 的试一次。动图用 Rust 的，系统的不会把每格拼完整。
//! Mac 的在 `senses/Making.swift`、`senses/Seeing.swift`、`senses/Relabel.swift`。

use std::{fs, io::Cursor, path::Path};

use exif::{Field, Tag, Value as Info};
use image::{AnimationDecoder, DynamicImage, Frame, ImageDecoder, RgbaImage, codecs::gif::{GifDecoder, Repeat}, imageops::{self, FilterType}, metadata::{LoopCount, Orientation}};
use serde_json::{Value, json};
use windows::{
    Win32::{
        Graphics::Imaging::*,
        System::{
            Com::{BLOB, CLSCTX_INPROC_SERVER, CoCreateInstance, CoTaskMemAlloc, IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET, StructuredStorage::{InitPropVariantFromInt64Vector, InitPropVariantFromUInt16Vector, InitPropVariantFromUInt32Vector, InitPropVariantFromUInt64Vector, PROPBAG2, PROPVARIANT}},
            Variant::{VARENUM, VARIANT, VT_BLOB, VT_LPSTR},
        },
        UI::Shell::SHCreateMemStream,
    },
    core::{GUID, HSTRING, PSTR, PWSTR},
};

use super::{Job, draw::Pen, image_rules::{self as rules, Along, Area}, making::*, once, stays};
use crate::{Done, Trouble, Work, held};

type Sys<T> = windows::core::Result<T>;

pub fn factory() -> Sys<IWICImagingFactory> {
    // SAFETY: 叫它以前都开了 `Com`
    unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }
}
fn size(source: &IWICBitmapSource) -> Sys<(u32, u32)> {
    let (mut w, mut h) = (0, 0);
    // SAFETY: 写进两个活着的数
    unsafe { source.GetSize(&mut w, &mut h) }?;
    Ok((w, h))
}
fn dots(source: &IWICBitmapSource) -> Sys<RgbaImage> {
    let (w, h) = size(source)?;
    let mut image = RgbaImage::new(w, h);
    // SAFETY: 目标格式每点四个字节，缓冲区正好那么大
    unsafe { WICConvertBitmapSource(&GUID_WICPixelFormat32bppRGBA, source)?.CopyPixels(std::ptr::null(), w * 4, &mut image)? };
    Ok(image)
}
/// 应用图标这类系统给的位图。
pub fn from_bitmap(bitmap: windows::Win32::Graphics::Gdi::HBITMAP) -> Sys<RgbaImage> {
    // SAFETY: 位图由叫的人放掉，这里只读
    dots(&unsafe { factory()?.CreateBitmapFromHBITMAP(bitmap, Default::default(), WICBitmapUsePremultipliedAlpha) }?.into())
}

enum Source {
    Wic(IWICBitmapFrameDecode),
    Gif,
    /// 系统不认，用 Rust 的读出来的，已经转正。
    Ready(RgbaImage),
}
/// 打开了的一张图。整个读进来，不占着用户的文件。
pub struct Picture {
    file: Vec<u8>,
    source: Source,
    pub kind: &'static str,
    /// 已经算上转正。
    pub width: u32,
    pub height: u32,
    pub count: u32,
    pub dpi: f64,
    icc: Option<Vec<u8>>,
    turn: Orientation,
}
impl Picture {
    pub fn open(path: &Path) -> Result<Self, Trouble> {
        Self::of(read(path)?, &path.extension().unwrap_or_default().to_string_lossy().to_lowercase())
    }
    pub fn of(file: Vec<u8>, ext: &str) -> Result<Self, Trouble> {
        let kind = rules::kind(&file);
        // 相机的原片没装扩展时，系统会当成 TIFF，只给里面那张很小的预览
        let raw = ["dng", "cr2", "cr3", "nef", "arw", "raf", "orf", "rw2"].contains(&ext);
        if kind == "gif" {
            let from = GifDecoder::new(Cursor::new(&file)).map_err(|_| failed("notImage"))?;
            let (width, height) = from.dimensions();
            let count = frames(&file, |_| Ok(())).unwrap_or(1).max(1);
            return Ok(Self { source: Source::Gif, kind, width, height, count, dpi: 72.0, icc: None, turn: Orientation::NoTransforms, file });
        }
        let missing = || match (kind, raw) {
            (_, true) => failed("needsCodec RAW"),
            ("heic", _) => failed("needsCodec HEIC"),
            ("avif", _) => failed("needsCodec AVIF"),
            _ => failed("notImage"),
        };
        match Self::wic(&file, kind, raw) {
            Ok(Some((source, (w, h), count, dpi, icc, turn))) => {
                let (width, height) = if turn.to_exif() > 4 { (h, w) } else { (w, h) };
                Ok(Self { source: Source::Wic(source), kind, width, height, count, dpi, icc, turn, file })
            }
            Ok(None) => Err(missing()),
            Err(_) => {
                let mut from = image::ImageReader::new(Cursor::new(&file)).with_guessed_format()?.into_decoder().map_err(|_| missing())?;
                let (icc, turn) = (from.icc_profile().ok().flatten(), from.orientation().unwrap_or(Orientation::NoTransforms));
                let mut image = DynamicImage::from_decoder(from).map_err(|_| missing())?;
                image.apply_orientation(turn);
                let image = image.to_rgba8();
                Ok(Self { width: image.width(), height: image.height(), source: Source::Ready(image), kind, count: 1, dpi: 72.0, icc, turn: Orientation::NoTransforms, file })
            }
        }
    }
    #[allow(clippy::type_complexity)]
    fn wic(file: &[u8], kind: &str, raw: bool) -> Sys<Option<(IWICBitmapFrameDecode, (u32, u32), u32, f64, Option<Vec<u8>>, Orientation)>> {
        let factory = factory()?;
        // SAFETY: 内容抄进了系统的一段内存；写进去的都是活着的变量
        unsafe {
            let stream = SHCreateMemStream(Some(file)).ok_or_else(windows::core::Error::empty)?;
            let decoder = factory.CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)?;
            if raw && decoder.GetContainerFormat()? == GUID_ContainerFormatTiff {
                return Ok(None);
            }
            let frame = decoder.GetFrame(0)?;
            let whole = size(&frame.clone().into())?;
            let (mut x, mut y) = (0.0, 0.0);
            _ = frame.GetResolution(&mut x, &mut y);
            let turn = match kind {
                "heic" | "avif" => rules::heif_turn(file, whole),
                _ => exif::Reader::new().read_from_container(&mut Cursor::new(file)).ok().and_then(|all| all.get_field(Tag::Orientation, exif::In::PRIMARY)?.value.get_uint(0)).map_or(1, |n| n as u8),
            };
            // 原片的扩展会自己转正：手机和相机的感光片都是横的，已经竖着了就是转过了
            let turn = if raw && turn > 4 && whole.0 < whole.1 { 1 } else { turn };
            let icc = profile(&factory, &frame);
            Ok(Some((frame, whole, decoder.GetFrameCount()?.max(1), if x > 0.0 { x } else { 72.0 }, icc, Orientation::from_exif(turn).unwrap_or(Orientation::NoTransforms))))
        }
    }
    /// 转正的图，长边最多 `longest`，只缩不放。
    pub fn image(&self, longest: Option<u32>) -> Result<RgbaImage, Trouble> {
        let bad = |_| failed("notImage");
        let most = longest.unwrap_or(u32::MAX);
        if u64::from(self.width) * u64::from(self.height) > 1 << 29 {
            return Err(Trouble("limit:image".into()));
        }
        match &self.source {
            Source::Ready(image) => Ok(smaller(image.clone(), most)),
            Source::Gif => {
                let first = GifDecoder::new(Cursor::new(&self.file)).ok().and_then(|from| from.into_frames().next()?.ok()).ok_or_else(|| failed("notImage"))?;
                Ok(smaller(first.into_buffer(), most))
            }
            Source::Wic(frame) => {
                let mut image = DynamicImage::from(self.drawn(frame, most).map_err(bad)?);
                image.apply_orientation(self.turn);
                Ok(image.into_rgba8())
            }
        }
    }
    fn drawn(&self, frame: &IWICBitmapFrameDecode, longest: u32) -> Sys<RgbaImage> {
        let factory = factory()?;
        let mut source: IWICBitmapSource = frame.clone().into();
        // 印刷的 CMYK 直接换会偏色，照它自己的颜色配置换成屏幕的
        if let Some(icc) = self.icc.as_deref().filter(|icc| !rules::is_rgb(icc)) {
            source = to_srgb(&factory, &source, icc).unwrap_or(source);
        }
        let whole = size(&source)?;
        let (w, h) = rules::fit(whole, longest);
        if (w, h) == whole {
            return dots(&source);
        }
        // SAFETY: 都是刚拿到的零件。先乘上透明度再缩，透明处的颜色才不会渗出来
        unsafe {
            let source = WICConvertBitmapSource(&GUID_WICPixelFormat32bppPRGBA, &source)?;
            let scaler = factory.CreateBitmapScaler()?;
            scaler.Initialize(&source, w, h, WICBitmapInterpolationModeHighQualityCubic)?;
            dots(&scaler.into())
        }
    }
    /// 颜色换成 sRGB 的。`image` 是上面画出来的那张。
    pub fn plain_colors(&self, image: RgbaImage) -> RgbaImage {
        let Some(icc) = self.icc.as_deref().filter(|icc| rules::is_rgb(icc)) else { return image };
        let changed = factory().and_then(|factory| dots(&to_srgb(&factory, &bitmap(&factory, &image)?.into(), icc)?));
        changed.unwrap_or(image)
    }
    /// 写新的一张时跟着走的。印刷的颜色配置已经换掉了，不带。
    pub fn along(&self) -> Along {
        Along { dpi: Some(self.dpi), icc: self.icc.clone().filter(|icc| rules::is_rgb(icc)), exif: None }
    }
}
fn smaller(image: RgbaImage, longest: u32) -> RgbaImage {
    let (w, h) = rules::fit(image.dimensions(), longest);
    if (w, h) == image.dimensions() { image } else { imageops::resize(&image, w, h, FilterType::CatmullRom) }
}
fn bitmap(factory: &IWICImagingFactory, image: &RgbaImage) -> Sys<IWICBitmap> {
    // SAFETY: 每行宽乘四个字节，整段都抄走
    unsafe { factory.CreateBitmapFromMemory(image.width(), image.height(), &GUID_WICPixelFormat32bppRGBA, image.width() * 4, image) }
}
fn profile(factory: &IWICImagingFactory, frame: &IWICBitmapFrameDecode) -> Option<Vec<u8>> {
    // SAFETY: 先问有几份、多大，再给够地方
    unsafe {
        let mut count = 0;
        frame.GetColorContexts(&mut [], &mut count).ok()?;
        let mut all: Vec<_> = (0..count.min(8)).map(|_| factory.CreateColorContext().ok()).collect();
        frame.GetColorContexts(&mut all, &mut count).ok()?;
        all.into_iter().flatten().find(|one| one.GetType().is_ok_and(|kind| kind == WICColorContextProfile)).and_then(|one| {
            let mut size = 0;
            _ = one.GetProfileBytes(&mut [], &mut size);
            let mut bytes = vec![0; size as usize];
            one.GetProfileBytes(&mut bytes, &mut size).ok()?;
            Some(bytes).filter(|bytes| bytes.len() > 128)
        })
    }
}
fn to_srgb(factory: &IWICImagingFactory, source: &IWICBitmapSource, icc: &[u8]) -> Sys<IWICBitmapSource> {
    // SAFETY: 都是刚拿到的零件；1 是 sRGB
    unsafe {
        let (from, to) = (factory.CreateColorContext()?, factory.CreateColorContext()?);
        from.InitializeFromMemory(icc)?;
        to.InitializeFromExifColorSpace(1)?;
        let change = factory.CreateColorTransformer()?;
        change.Initialize(source, &from, &to, &GUID_WICPixelFormat32bppBGRA)?;
        Ok(change.into())
    }
}
/// 动图一格一格地看，返回有几格。
fn frames(file: &[u8], mut each: impl FnMut(Frame) -> Result<(), Trouble>) -> Result<u32, Trouble> {
    let mut count = 0;
    for frame in GifDecoder::new(Cursor::new(file)).map_err(|_| failed("notImage"))?.into_frames() {
        // 后面坏了的，前面的照样有
        let Ok(frame) = frame else { break };
        each(frame)?;
        count += 1;
    }
    Ok(count)
}

/// 写的时候告诉系统的：名字和值。
type Options<'a> = &'a [(&'a str, VARIANT)];
fn encode(source: &IWICBitmapSource, container: &GUID, format: GUID, options: Options, along: &Along, notes: &[Field]) -> Sys<Vec<u8>> {
    let factory = factory()?;
    // SAFETY: 传进去的名字、值、缓冲区都活到这一段结束
    unsafe {
        let stream = SHCreateMemStream(None).ok_or_else(windows::core::Error::empty)?;
        let encoder = factory.CreateEncoder(container, std::ptr::null())?;
        encoder.Initialize(&stream, WICBitmapEncoderNoCache)?;
        let (mut frame, mut bag) = (None, None);
        encoder.CreateNewFrame(&mut frame, &mut bag)?;
        let (Some(frame), Some(bag)) = (frame, bag) else { return Err(windows::core::Error::empty()) };
        for (name, value) in options {
            let name = HSTRING::from(*name);
            let about = PROPBAG2 { pstrName: PWSTR(name.as_ptr().cast_mut()), ..Default::default() };
            bag.Write(1, &about, value)?;
        }
        frame.Initialize(&bag)?;
        let (w, h) = size(source)?;
        frame.SetSize(w, h)?;
        if let Some(dpi) = along.dpi {
            frame.SetResolution(dpi, dpi)?;
        }
        let mut wanted = format;
        frame.SetPixelFormat(&mut wanted)?;
        if let Some(icc) = &along.icc {
            let one = factory.CreateColorContext()?;
            one.InitializeFromMemory(icc)?;
            // 有的格式不收，照样写
            _ = frame.SetColorContexts(&[Some(one)]);
        }
        if let (false, Ok(writer)) = (notes.is_empty(), frame.GetMetadataQueryWriter()) {
            for one in notes {
                note(&writer, one);
            }
        }
        frame.WriteSource(&WICConvertBitmapSource(&wanted, source)?, std::ptr::null())?;
        frame.Commit()?;
        encoder.Commit()?;
        drained(&stream)
    }
}
/// SAFETY: `stream` 是能从头读的。
unsafe fn drained(stream: &IStream) -> Sys<Vec<u8>> {
    let mut about = STATSTG::default();
    // SAFETY: 缓冲区和说的一样大
    unsafe {
        stream.Stat(&mut about, STATFLAG_NONAME)?;
        stream.Seek(0, STREAM_SEEK_SET, None)?;
        let mut bytes = vec![0; about.cbSize as usize];
        let mut got = 0;
        stream.Read(bytes.as_mut_ptr().cast(), bytes.len() as u32, Some(&mut got)).ok()?;
        bytes.truncate(got as usize);
        Ok(bytes)
    }
}
/// 记一条拍摄信息，给 TIFF 和 HEIC 用。写不进去的就算了，图还是好的。
fn note(writer: &IWICMetadataQueryWriter, one: &Field) {
    let place = match one.tag.context() {
        exif::Context::Tiff => "/ifd",
        exif::Context::Exif => "/ifd/exif",
        exif::Context::Gps => "/ifd/gps",
        _ => return,
    };
    let two = |a: u32, b: u32| u64::from(a) | u64::from(b) << 32;
    // SAFETY: 抄进系统的内存，值放掉时由 PROPVARIANT 自己还回去
    let owned = |kind: VARENUM, bytes: &[u8]| unsafe {
        let copy = CoTaskMemAlloc(bytes.len() + 1).cast::<u8>();
        if copy.is_null() {
            return None;
        }
        copy.copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
        *copy.add(bytes.len()) = 0;
        let mut value = PROPVARIANT::default();
        let inside = &mut *value.Anonymous.Anonymous;
        inside.vt = kind;
        if kind == VT_LPSTR { inside.Anonymous.pszVal = PSTR(copy) } else { inside.Anonymous.blob = BLOB { cbSize: bytes.len() as u32, pBlobData: copy } }
        Some(value)
    };
    // SAFETY: 只读传进去的几段
    let value = unsafe {
        match &one.value {
            Info::Ascii(lines) => owned(VT_LPSTR, &lines.join(&0)),
            Info::Undefined(bytes, _) => owned(VT_BLOB, bytes),
            Info::Byte(bytes) if bytes.len() == 1 => Some(bytes[0].into()),
            Info::Byte(bytes) => owned(VT_BLOB, bytes),
            Info::Short(all) if all.len() == 1 => Some(all[0].into()),
            Info::Short(all) => InitPropVariantFromUInt16Vector(Some(all)).ok(),
            Info::Long(all) if all.len() == 1 => Some(all[0].into()),
            Info::Long(all) => InitPropVariantFromUInt32Vector(Some(all)).ok(),
            Info::Rational(all) if all.len() == 1 => Some(two(all[0].num, all[0].denom).into()),
            Info::Rational(all) => InitPropVariantFromUInt64Vector(Some(&all.iter().map(|one| two(one.num, one.denom)).collect::<Vec<_>>())).ok(),
            Info::SRational(all) if all.len() == 1 => Some((two(all[0].num as u32, all[0].denom as u32) as i64).into()),
            Info::SRational(all) => InitPropVariantFromInt64Vector(Some(&all.iter().map(|one| two(one.num as u32, one.denom as u32) as i64).collect::<Vec<_>>())).ok(),
            _ => None,
        }
    };
    if let Some(value) = value {
        // SAFETY: 名字和值都活着
        _ = unsafe { writer.SetMetadataByName(&HSTRING::from(format!("{place}/{{ushort={}}}", one.tag.number())), &value) };
    }
}
/// JPG。没有透明，垫白底，不然变黑；灰的还是灰的，PDF 里要对得上。
pub fn jpeg(image: &DynamicImage, quality: f64, along: &Along) -> Result<Vec<u8>, Trouble> {
    let done = || -> Sys<Vec<u8>> {
        let factory = factory()?;
        // SAFETY: 每行多少字节照实写
        let (source, format): (IWICBitmapSource, GUID) = unsafe {
            if let DynamicImage::ImageLuma8(gray) = image {
                (factory.CreateBitmapFromMemory(gray.width(), gray.height(), &GUID_WICPixelFormat8bppGray, gray.width(), gray)?.into(), GUID_WICPixelFormat8bppGray)
            } else {
                let mut flat = image.to_rgba8();
                for p in flat.pixels_mut().filter(|p| p.0[3] < 255) {
                    let a = u32::from(p.0[3]);
                    p.0 = [0, 1, 2, 3].map(|c| if c == 3 { 255 } else { ((u32::from(p.0[c]) * a + 255 * (255 - a)) / 255) as u8 });
                }
                (bitmap(&factory, &flat)?.into(), GUID_WICPixelFormat24bppBGR)
            }
        };
        // 要很清楚的不减颜色的细节
        let colors = if quality >= 0.92 { WICJpegYCrCbSubsampling444 } else { WICJpegYCrCbSubsampling420 };
        let options = [("ImageQuality", VARIANT::from(quality.clamp(0.0, 1.0) as f32)), ("JpegYCrCbSubsampling", VARIANT::from(colors.0 as u8))];
        encode(&source, &GUID_ContainerFormatJpeg, format, &options, along, &[])
    };
    done().map(|made| rules::with_exif(made, along.exif.as_deref())).map_err(|_| failed("notWritten"))
}
/// 写成 `end` 那种。系统写不了的说 `failed:imageKind`。
fn written(image: &RgbaImage, end: &str, quality: f64, along: &Along, notes: &[Field]) -> Result<Vec<u8>, Trouble> {
    let source = || factory().and_then(|factory| Ok(IWICBitmapSource::from(bitmap(&factory, image)?)));
    let clear = rules::clear(image);
    match end {
        "png" => rules::png(image, &Along { exif: rules::packed(notes), ..along.clone() }).ok_or_else(|| failed("notWritten")),
        "jpg" => jpeg(&DynamicImage::from(image.clone()), quality, &Along { exif: rules::packed(notes), ..along.clone() }),
        "tiff" => {
            let options = [("TiffCompressionMethod", VARIANT::from(WICTiffCompressionLZWHDifferencing.0 as u8))];
            source().and_then(|source| encode(&source, &GUID_ContainerFormatTiff, if clear { GUID_WICPixelFormat32bppBGRA } else { GUID_WICPixelFormat24bppBGR }, &options, along, notes)).map_err(|_| failed("notWritten"))
        }
        "heic" | "avif" => {
            // wincodec.h 里的 WICHeifCompressionOption，windows 这个包还没有：2 是 HEVC，3 是 AV1
            let options = [("ImageQuality", VARIANT::from(quality.clamp(0.0, 1.0) as f32)), ("HeifCompressionMethod", VARIANT::from(if end == "avif" { 3u8 } else { 2 }))];
            let made = source().and_then(|source| encode(&source, &GUID_ContainerFormatHeif, GUID_WICPixelFormat32bppBGRA, &options, along, notes)).map_err(|_| failed("imageKind"))?;
            // 没装那种编码时可能换成别的写了，不能拿来冒充
            let coded = |name: &[u8]| made[..made.len().min(1 << 16)].windows(4).any(|part| part == name);
            if rules::kind(&made) == end && coded(if end == "avif" { b"av01" } else { b"hvc1" }) { Ok(made) } else { Err(failed("imageKind")) }
        }
        _ => Err(failed("imageKind")),
    }
}

/// 画好的图交给 Atlas 拿着。
fn hold(image: &RgbaImage, data: &Value, along: &Along) -> Done {
    keep(rules::png(image, along).ok_or_else(|| failed("notWritten"))?, "png", image, data)
}
fn keep(file: Vec<u8>, end: &str, image: &RgbaImage, data: &Value) -> Done {
    let path = held::fresh(data, end)?;
    if let Err(error) = fs::write(&path, &file) {
        _ = fs::remove_file(&path);
        return Err(error.into());
    }
    Ok(json!({ "path": path, "kind": "image", "size": file.len(), "width": image.width(), "height": image.height() }))
}
pub fn data_url(image: &RgbaImage, along: &Along) -> Option<String> {
    rules::png(image, along).map(|png| format!("data:image/png;base64,{}", tool::base64(&png)))
}

fn info(data: &Value, _: &Work) -> Done {
    let _com = Com::open();
    let picture = Picture::open(&given(data, "path")?)?;
    Ok(json!({ "width": picture.width, "height": picture.height, "count": picture.count }))
}
fn thumb(data: &Value, _: &Work) -> Done {
    let _com = Com::open();
    let picture = Picture::open(&given(data, "path")?)?;
    let image = picture.image(Some(data["size"].as_f64().unwrap_or(480.0).clamp(16.0, 2048.0) as u32))?;
    Ok(json!(data_url(&image, &Along { dpi: None, ..picture.along() })))
}
fn colors(data: &Value, _: &Work) -> Done {
    let _com = Com::open();
    let picture = Picture::open(&given(data, "path")?)?;
    Ok(rules::palette(&picture.plain_colors(picture.image(Some(120))?), data["count"].as_f64().unwrap_or(8.0).clamp(1.0, 16.0) as usize))
}
/// 给界面看的：整张缩小，或者按原来的像素切一块。有透明的是 PNG，没有的是 JPG。
fn view(data: &Value, _: &Work) -> Done {
    let _com = Com::open();
    let picture = Picture::open(&given(data, "path")?)?;
    let mut image = picture.image(data["longest"].as_f64().map(|n| n.max(1.0) as u32))?;
    if data["part"].is_object() {
        let (x, y, w, h) = rules::piece(&data["part"], image.dimensions()).ok_or_else(|| failed("notImage"))?;
        image = imageops::crop_imm(&image, x, y, w, h).to_image();
    }
    let along = picture.along();
    if rules::clear(&image) {
        return hold(&image, data, &along);
    }
    let file = jpeg(&DynamicImage::from(image.clone()), 0.95, &along)?;
    keep(file, "jpg", &image, data)
}

/// 水印画好了是一张透明的图，宽按图的比例。
fn mark(step: &Value, data: &Value, width: u32) -> Result<RgbaImage, Trouble> {
    let wide = (f64::from(width) * step["size"].as_f64().unwrap_or(0.2)).max(8.0);
    if wide > 20_000.0 {
        return Err(Trouble("limit:mark".into()));
    }
    let Some(text) = step["text"].as_str() else {
        // 图在哪只听 Atlas 看过的那一栏，步骤里写的路径不算
        let logo = Picture::open(&given(data, "logo")?)?;
        let (w, h) = (wide as u32, (wide * f64::from(logo.height) / f64::from(logo.width)).max(1.0) as u32);
        return if h > 20_000 { Err(Trouble("limit:mark".into())) } else { Ok(imageops::resize(&logo.image(Some(w.max(h)))?, w, h, FilterType::CatmullRom)) };
    };
    if text.trim().is_empty() {
        return Err(failed("markText"));
    }
    Pen::new().and_then(|pen| pen.mark(text, wide as f32, rules::ink(step["color"].as_str().unwrap_or("#FFFFFF")))).map_err(why)
}
fn stamped(mut image: RgbaImage, marks: &[&Value], data: &Value) -> Result<RgbaImage, Trouble> {
    for step in marks {
        let logo = mark(step, data, image.width())?;
        rules::stamp(&mut image, &logo, step["place"].as_str().unwrap_or("bottom-right"), step["alpha"].as_f64().unwrap_or(0.6) as f32);
    }
    Ok(image)
}
fn make(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let (path, place, mut step) = (given(data, "path")?, Place::of(data)?, Steps::new(work));
    let picture = Picture::open(&path)?;
    let steps = data["steps"].as_array().map_or(&[][..], Vec::as_slice);
    let most = picture.width.max(picture.height);
    let (old, full) = (path.metadata()?.len(), rules::longest(steps, (picture.width, picture.height)).unwrap_or(most).min(most));
    let (smaller, under) = (data["smaller"] == true, data["under"].as_f64().unwrap_or(0.0));
    let marks: Vec<&Value> = steps.iter().filter(|step| step["do"] == "mark").collect();
    let strip = steps.iter().any(|step| step["do"] == "strip");
    let (wanted, ext) = (data["as"].as_str(), path.extension().unwrap_or_default().to_string_lossy().into_owned());
    let mut end = rules::end(wanted, picture.kind, &ext, smaller).ok_or_else(|| failed("imageKind"))?;
    // 没说存成哪种，这台又写不了 HEIC：存成 PNG
    if wanted.is_none() && !smaller && ["heic", "avif"].contains(&end) && written(&RgbaImage::new(64, 64), end, 0.5, &Along::default(), &[]).is_err() {
        end = "png";
    }
    let along = picture.along();
    let mut drawn: Option<(u32, RgbaImage)> = None;
    let (mut out, mut size) = (vec![], (0, 0));
    let now = rules::squeeze(under, data["quality"].as_f64().unwrap_or(0.85), full, end != "gif", |quality, longest| {
        step.at(0.0)?;
        if end == "gif" {
            (out, size) = moving(&picture, longest, &marks, data, &mut step)?;
            return Ok(out.len());
        }
        if drawn.as_ref().is_none_or(|one| one.0 != longest) {
            drawn = Some((longest, stamped(picture.image(Some(longest))?, &marks, data)?));
        }
        let Some((_, image)) = &drawn else { return Err(failed("notImage")) };
        size = image.dimensions();
        out = if smaller && end == "png" {
            let colors = if quality > 0.8 { 256 } else if quality > 0.6 { 200 } else if quality > 0.4 { 128 } else { 64 };
            rules::small_png(&picture.plain_colors(image.clone()), colors).ok_or_else(|| failed("notWritten"))?
        } else {
            let notes = if strip { vec![] } else { rules::taken(&picture.file, size) };
            written(image, end, quality, &along, &notes)?
        };
        Ok(out.len())
    })?.ok_or_else(|| failed("notSmallEnough"))?;
    // 不到 3% 的不值得换
    if smaller && now as f64 >= old as f64 * 0.97 {
        return Ok(Value::Null);
    }
    let draft = place.draft(end)?;
    fs::write(&draft.file, &out)?;
    step.at(1.0)?;
    // 压小的格式没变，扩展名也照旧，例如 `.JPEG`
    let kept = place.keep(&draft, if smaller && wanted.is_none() { &ext } else { end })?;
    Ok(made(&kept, json!({ "width": size.0, "height": size.1, "old": old })))
}
/// 动图：每帧都留着，重新写一遍。
fn moving(picture: &Picture, longest: u32, marks: &[&Value], data: &Value, step: &mut Steps) -> Result<(Vec<u8>, (u32, u32)), Trouble> {
    let bad = |_| failed("notWritten");
    let (mut out, mut size, mut n) = (vec![], (0, 0), 0);
    let mut making = image::codecs::gif::GifEncoder::new_with_speed(&mut out, 10);
    let times = GifDecoder::new(Cursor::new(&picture.file)).map_or(LoopCount::Infinite, |from| from.loop_count());
    making.set_repeat(match times { LoopCount::Finite(n) => Repeat::Finite(n.get().min(65_535) as u16), LoopCount::Infinite => Repeat::Infinite }).map_err(bad)?;
    frames(&picture.file, |frame| {
        step.at(f64::from(n) / f64::from(picture.count))?;
        let delay = frame.delay();
        let image = stamped(smaller(frame.into_buffer(), longest), marks, data)?;
        (size, n) = (image.dimensions(), n + 1);
        making.encode_frame(Frame::from_parts(image, 0, 0, delay)).map_err(bad)
    })?;
    drop(making);
    Ok((out, size))
}

/// 在原来的位置写上新的字。底色取周围的，字色取底色的反面。
fn write(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    let picture = Picture::open(&given(data, "path")?)?;
    let mut image = picture.image(None)?;
    let (width, height) = (f64::from(image.width()), f64::from(image.height()));
    let pen = Pen::new().map_err(why)?;
    for one in data["blocks"].as_array().into_iter().flatten().take(500) {
        if work.stopped() {
            return Err(failed("stopped"));
        }
        let read = |name: &str| one[name].as_f64();
        let (Some(x), Some(y), Some(w), Some(h), Some(line), Some(text)) = (read("x"), read("y"), read("width"), read("height"), read("line"), one["text"].as_str()) else { continue };
        if w <= 0.0 || h <= 0.0 || line <= 0.0 {
            continue;
        }
        let line = line * height;
        let area = Area { x: x * width - line * 0.12, y: y * height - line * 0.08, width: w * width + line * 0.24, height: h * height + line * 0.16 };
        let (back, dark) = rules::ground(&image, area);
        let clip = |at: f64, most: f64| at.round().clamp(0.0, most) as u32;
        let (left, top, right, bottom) = (clip(area.x, width), clip(area.y, height), clip(area.x + area.width, width), clip(area.y + area.height, height));
        if right <= left || bottom <= top {
            continue;
        }
        for (x, y) in (top..bottom).flat_map(|y| (left..right).map(move |x| (x, y))) {
            image.put_pixel(x, y, image::Rgba([back[0], back[1], back[2], 255]));
        }
        let words = pen.fitted(text, (right - left, bottom - top), line as f32 * 0.82, if dark { [255; 3] } else { [0; 3] }).map_err(why)?;
        for (x, y, p) in words.enumerate_pixels() {
            rules::over(image.get_pixel_mut(left + x, top + y), p.0.map(f32::from), 1.0);
        }
    }
    hold(&image, data, &picture.along())
}

pub const JOBS: &[Job] = &[once("image.info", info), once("image.thumb", thumb), once("image.colors", colors), once("image.write", write), stays("image.view", view), stays("image.make", make)];

#[cfg(test)]
mod tests {
    use image::Rgba;

    use super::*;
    use crate::tests::{idle, scratch};

    fn photo(width: u32, height: u32) -> RgbaImage {
        RgbaImage::from_fn(width, height, |x, y| Rgba([(x % 256) as u8, (y % 256) as u8, ((x * 7 + y * 13) % 97) as u8, 255]))
    }
    #[test]
    fn converts_resizes_and_shrinks() {
        let (_kept, base) = scratch("win-image");
        let png = base.join("图.png");
        photo(400, 300).save(&png).unwrap();
        let ask = |more: Value| {
            let mut data = json!({ "path": png, "beside": png, "roots": [base], "held": base.join("held") });
            more.as_object().unwrap().iter().for_each(|(key, value)| data[key] = value.clone());
            make(&data, &idle())
        };
        let jpg = ask(json!({ "as": "jpg", "steps": [{ "do": "resize", "longest": 200 }, { "do": "mark", "text": "水印 mark" }, { "do": "strip" }] })).unwrap();
        assert_eq!((jpg["width"].as_u64(), jpg["height"].as_u64(), jpg["path"].as_str()), (Some(200), Some(150), base.join("图.jpg").to_str()));
        assert_eq!(rules::kind(&fs::read(base.join("图.jpg")).unwrap()), "jpg");
        let tiff = ask(json!({ "as": "tiff" })).unwrap();
        assert_eq!(info(&json!({ "path": tiff["path"], "roots": [base] }), &idle()).unwrap(), json!({ "width": 400, "height": 300, "count": 1 }));
        let small = ask(json!({ "smaller": true, "add": " 小", "under": 30_000 })).unwrap();
        assert!(small["size"].as_u64().unwrap() <= 30_000 && small["path"].as_str().unwrap().ends_with("图 小.png"));
        assert_eq!(ask(json!({ "smaller": true, "under": 10 })), Err(failed("notSmallEnough")));
        assert_eq!(ask(json!({ "as": "exe" })), Err(failed("imageKind")));
        // 写不了 HEIC 的电脑要说清楚
        assert!(ask(json!({ "as": "heic" })).is_ok_and(|made| made["path"].as_str().unwrap().ends_with(".heic")) || ask(json!({ "as": "heic" })) == Err(failed("imageKind")));
        // 什么半成品都没留下
        assert!(fs::read_dir(&base).unwrap().flatten().all(|one| !one.file_name().to_string_lossy().starts_with(".atlas")));
    }
    #[test]
    fn looks_and_writes_on_it() {
        let (_kept, base) = scratch("win-image-look");
        let png = base.join("a.png");
        RgbaImage::from_pixel(300, 100, Rgba([255, 0, 0, 255])).save(&png).unwrap();
        let mut data = json!({ "path": png, "roots": [base], "held": base.join("held"), "size": 50, "longest": 60 });
        assert!(thumb(&data, &idle()).unwrap().as_str().unwrap().starts_with("data:image/png;base64,"));
        assert_eq!(colors(&data, &idle()).unwrap()[0]["part"], 1.0);
        let seen = view(&data, &idle()).unwrap();
        assert_eq!((seen["width"].as_u64(), seen["height"].as_u64(), seen["kind"].as_str()), (Some(60), Some(20), Some("image")));
        data["blocks"] = json!([{ "x": 0.1, "y": 0.2, "width": 0.6, "height": 0.4, "line": 0.4, "text": "Hello 你好" }]);
        let wrote = write(&data, &idle()).unwrap();
        let now = image::open(wrote["path"].as_str().unwrap()).unwrap().to_rgba8();
        assert_eq!(now.dimensions(), (300, 100));
        assert!(now.pixels().any(|p| p.0[1] > 200), "字是白的");
        fs::write(&png, "不是图片").unwrap();
        assert_eq!(info(&data, &idle()), Err(failed("notImage")));
    }
}
