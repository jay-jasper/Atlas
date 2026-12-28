//! 图片的大小、格式和缩小，图标和缩略图，都用系统自带的。

use std::{
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use windows::{
    Win32::{
        Foundation::SIZE,
        Graphics::{
            Gdi::{BITMAPV5HEADER, DeleteObject, HBITMAP, HPALETTE},
            Imaging::*,
        },
        System::Com::*,
        UI::{
            ColorSystem::LCS_sRGB,
            Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SHCreateMemStream, SIIGBF},
        },
    },
    core::HSTRING,
};

/// 用系统组件前，每条线都要先说一声。主线程已经说过了，会失败，不要紧。
pub fn com() {
    thread_local!(static READY: () = _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) });
    READY.with(|()| ());
}

fn factory() -> Option<IWICImagingFactory> {
    com();
    unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }.ok()
}

fn decode(data: &[u8]) -> Option<IWICBitmapSource> {
    unsafe {
        let stream = SHCreateMemStream(Some(data))?;
        let decoder = factory()?.CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand).ok()?;
        windows::core::Interface::cast(&decoder.GetFrame(0).ok()?).ok()
    }
}

fn size(image: &IWICBitmapSource) -> Option<(u32, u32)> {
    let (mut w, mut h) = (0, 0);
    unsafe { image.GetSize(&mut w, &mut h) }.ok()?;
    (w > 0 && h > 0).then_some((w, h))
}

/// 图片的宽和高，单位是像素。
pub fn pixels(data: &[u8]) -> Option<(isize, isize)> {
    size(&decode(data)?).map(|(w, h)| (w as isize, h as isize))
}

fn encode(image: &IWICBitmapSource) -> Option<Vec<u8>> {
    unsafe {
        let factory = factory()?;
        let out = SHCreateMemStream(None)?;
        let encoder = factory.CreateEncoder(&GUID_ContainerFormatPng, std::ptr::null()).ok()?;
        encoder.Initialize(&out, WICBitmapEncoderNoCache).ok()?;
        let mut frame = None;
        encoder.CreateNewFrame(&mut frame, std::ptr::null_mut()).ok()?;
        let frame = frame?;
        frame.Initialize(None).ok()?;
        frame.WriteSource(image, std::ptr::null()).ok()?;
        frame.Commit().ok()?;
        encoder.Commit().ok()?;
        let mut about = STATSTG::default();
        out.Stat(&mut about, STATFLAG_NONAME).ok()?;
        out.Seek(0, STREAM_SEEK_SET, None).ok()?;
        let mut png = vec![0; about.cbSize as usize];
        let mut read = 0;
        out.Read(png.as_mut_ptr().cast(), png.len() as u32, Some(&mut read)).ok().ok()?;
        (read as usize == png.len() && !png.is_empty()).then_some(png)
    }
}

/// 原样换成 PNG。
pub fn png(data: &[u8]) -> Option<Vec<u8>> {
    encode(&decode(data)?)
}

/// 缩小到最长边不超过 `side` 的 PNG。
pub fn thumbnail(data: &[u8], side: f64) -> Option<Vec<u8>> {
    let image = decode(data)?;
    let (w, h) = size(&image)?;
    let scale = (side / f64::from(w.max(h))).min(1.0);
    let part = |n: u32| (f64::from(n) * scale).round().max(1.0) as u32;
    let small = unsafe { factory()?.CreateBitmapScaler() }.ok()?;
    unsafe { small.Initialize(&image, part(w), part(h), WICBitmapInterpolationModeFant) }.ok()?;
    encode(&windows::core::Interface::cast(&small).ok()?)
}

/// 剪贴板里的位图没有文件头，补上才能读。
pub fn from_dib(dib: &[u8]) -> Option<Vec<u8>> {
    let mut file = b"BM".to_vec();
    file.extend((14 + dib.len() as u32).to_le_bytes());
    file.extend([0; 4]);
    file.extend((14 + before_pixels(dib)?).to_le_bytes());
    file.extend(dib);
    png(&file)
}

/// 位图里，像素前面有多少字节：头、颜色掩码和调色板。
fn before_pixels(dib: &[u8]) -> Option<u32> {
    let long = |at: usize| Some(u32::from_le_bytes(dib.get(at..at + 4)?.try_into().ok()?));
    let (header, bits, how, used) = (long(0)?, u16::from_le_bytes(dib.get(14..16)?.try_into().ok()?), long(16)?, long(32)?);
    // 四十字节的头里没有颜色掩码，掩码跟在它后面
    let masks = if header == 40 { [0, 0, 0, 12, 0, 0, 16].get(how as usize).copied().unwrap_or(0) } else { 0 };
    let colors = if used > 0 { used } else if bits <= 8 { 1 << bits } else { 0 };
    let before = header.checked_add(masks)?.checked_add(colors.checked_mul(4)?)?;
    (header >= 40 && (before as usize) < dib.len()).then_some(before)
}

/// 反过来，图片换成剪贴板里的位图，带透明。
pub fn to_dib(data: &[u8]) -> Option<Vec<u8>> {
    let image = decode(data)?;
    let (w, h) = size(&image)?;
    let bytes = w.checked_mul(h)?.checked_mul(4)?;
    let mut pixels = vec![0; bytes as usize];
    unsafe {
        let plain = WICConvertBitmapSource(&GUID_WICPixelFormat32bppBGRA, &image).ok()?;
        plain.CopyPixels(std::ptr::null(), w * 4, &mut pixels).ok()?;
    }
    let header = BITMAPV5HEADER {
        bV5Size: size_of::<BITMAPV5HEADER>() as u32, bV5Width: w as i32, bV5Height: h as i32, bV5Planes: 1, bV5BitCount: 32,
        bV5Compression: windows::Win32::Graphics::Gdi::BI_BITFIELDS, bV5SizeImage: bytes, bV5RedMask: 0xFF_0000, bV5GreenMask: 0xFF00, bV5BlueMask: 0xFF,
        bV5AlphaMask: 0xFF00_0000, bV5CSType: LCS_sRGB.0 as u32, bV5Intent: 4, ..Default::default()
    };
    let mut out = unsafe { std::slice::from_raw_parts((&raw const header).cast::<u8>(), size_of::<BITMAPV5HEADER>()) }.to_vec();
    // 位图是从最下面一行开始放的
    pixels.chunks_exact(w as usize * 4).rev().for_each(|row| out.extend(row));
    Some(out)
}

fn from_bitmap(bitmap: HBITMAP) -> Option<Vec<u8>> {
    let image = factory().and_then(|f| unsafe { f.CreateBitmapFromHBITMAP(bitmap, HPALETTE::default(), WICBitmapUsePremultipliedAlpha) }.ok());
    let png = image.and_then(|image| encode(&windows::core::Interface::cast(&image).ok()?));
    _ = unsafe { DeleteObject(bitmap.into()) };
    png
}

/// 系统给文件或应用画的图，存成 PNG，返回位置。文件改过以后会重新取。
pub fn picture(path: &Path, cache: &Path, side: i32, how: SIIGBF) -> Option<PathBuf> {
    // 应用列表里的东西不是文件，没有修改时间
    let modified = fs::metadata(path).ok().and_then(|m| m.modified().ok()?.duration_since(UNIX_EPOCH).ok());
    let mut hash = DefaultHasher::new();
    (path, modified, side).hash(&mut hash);
    let file = cache.join(format!("{:016x}.png", hash.finish()));
    if !file.is_file() {
        com();
        let item: IShellItemImageFactory = unsafe { SHCreateItemFromParsingName(&HSTRING::from(path), None) }.ok()?;
        let png = from_bitmap(unsafe { item.GetImage(SIZE { cx: side, cy: side }, how) }.ok()?)?;
        fs::create_dir_all(cache).ok()?;
        // 先写到别处再改名，免得界面读到写了一半的图
        let part = file.with_extension(format!("{:?}.part", std::thread::current().id()));
        fs::write(&part, png).ok()?;
        fs::rename(part, &file).ok()?;
    }
    Some(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_where_the_pixels_start() {
        let dib = |header: u32, bits: u16, how: u32, used: u32| {
            let mut dib = vec![0; 2000];
            dib[0..4].copy_from_slice(&header.to_le_bytes());
            dib[14..16].copy_from_slice(&bits.to_le_bytes());
            dib[16..20].copy_from_slice(&how.to_le_bytes());
            dib[32..36].copy_from_slice(&used.to_le_bytes());
            before_pixels(&dib)
        };
        assert_eq!((dib(40, 24, 0, 0), dib(40, 32, 3, 0), dib(40, 8, 0, 0), dib(40, 8, 0, 16), dib(124, 32, 3, 0)), (Some(40), Some(52), Some(1064), Some(104), Some(124)));
        assert_eq!((dib(40, 8, 0, u32::MAX), before_pixels(b"short")), (None, None));
    }
}
