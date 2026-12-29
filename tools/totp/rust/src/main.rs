//! 验证码的二维码，Windows 用。Mac 上用 `native/`：那边能框一块屏幕，认字也是系统自带的。
use std::io::Cursor;

use image::{GrayImage, ImageFormat, ImageReader, Luma};
use qrcode::{EcLevel, QrCode, types::Color};
use serde_json::{Value, json};
use tool::{Problem, Result, base64, given, once};

fn main() {
    once(&[
        ("scan", |_| Ok(json!(codes(screen()?)))),
        ("file", |paths| {
            let mut all = vec![];
            for path in paths {
                let picture = ImageReader::open(path)?.with_guessed_format()?.decode().map_err(|_| Problem::new("打不开这张图片", "Couldn’t open this image"))?;
                all.extend(codes(picture.to_luma8()));
            }
            Ok(json!(all))
        }),
        // 内容从标准输入来，不会出现在进程列表里
        ("show", |_| Ok(Value::String(format!("data:image/png;base64,{}", base64(&draw(&given()?)?))))),
    ])
}

fn codes(picture: GrayImage) -> Vec<String> {
    let (width, height) = picture.dimensions();
    let mut ready = rqrr::PreparedImage::prepare_from_greyscale(width as usize, height as usize, |x, y| picture.get_pixel(x as u32, y as u32).0[0]);
    ready.detect_grids().iter().filter_map(|grid| grid.decode().ok()).map(|(_, text)| text).collect()
}

/// 一格画成整数个像素，边上留四格空白，扫得最稳。
fn draw(text: &str) -> Result<Vec<u8>> {
    let code = QrCode::with_error_correction_level(text, EcLevel::M).map_err(|_| Problem::new("内容太长，二维码放不下", "Too long for a QR code"))?;
    let cells = code.width() as u32 + 8;
    let scale = (480 / cells).max(1);
    let picture = GrayImage::from_fn(cells * scale, cells * scale, |x, y| {
        let (x, y) = ((x / scale).wrapping_sub(4) as usize, (y / scale).wrapping_sub(4) as usize);
        Luma([if x < code.width() && y < code.width() && code[(x, y)] == Color::Dark { 0 } else { 255 }])
    });
    let mut png = Cursor::new(vec![]);
    picture.write_to(&mut png, ImageFormat::Png).map_err(|error| Problem(error.to_string()))?;
    Ok(png.into_inner())
}

/// 所有屏幕拼成的一整张。不用框，露在屏幕上的二维码都能认出来。
#[cfg(windows)]
fn screen() -> Result<GrayImage> {
    use std::{mem::zeroed, ptr::null_mut};
    use windows_sys::Win32::{Graphics::Gdi::*, UI::{HiDpi::*, WindowsAndMessaging::*}};
    // SAFETY: 只传本函数里活着的缓冲区，大小和 BITMAPINFO 写的一致；拿到的句柄都在返回前放掉。
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let (left, top, width, height) = (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN), GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN));
        let mut dots = vec![0u8; width.max(0) as usize * height.max(0) as usize * 4];
        let from = GetDC(null_mut());
        let to = CreateCompatibleDC(from);
        let sheet = CreateCompatibleBitmap(from, width, height);
        let before = SelectObject(to, sheet);
        let copied = BitBlt(to, 0, 0, width, height, from, left, top, SRCCOPY) != 0;
        SelectObject(to, before);
        let mut about: BITMAPINFO = zeroed();
        // 高写成负数，第一行就是最上面那行
        about.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB, ..zeroed() };
        let read = copied && GetDIBits(to, sheet, 0, height as u32, dots.as_mut_ptr().cast(), &mut about, DIB_RGB_COLORS) != 0;
        DeleteObject(sheet);
        DeleteDC(to);
        ReleaseDC(null_mut(), from);
        if !read {
            return Err(Problem::new("截不到屏幕", "Couldn’t capture the screen"));
        }
        Ok(GrayImage::from_fn(width as u32, height as u32, |x, y| {
            let at = (y as usize * width as usize + x as usize) * 4;
            Luma([((u32::from(dots[at]) * 29 + u32::from(dots[at + 1]) * 150 + u32::from(dots[at + 2]) * 77) >> 8) as u8])
        }))
    }
}
#[cfg(not(windows))]
fn screen() -> Result<GrayImage> {
    Err(Problem::new("Mac 上用另一个程序", "The Mac uses a different program"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_it_draws_it_can_read() {
        for text in ["otpauth://totp/a:b?secret=JBSWY3DPEHPK3PXP&issuer=a", "otpauth://totp/中文?secret=GEZDGNBV", &"x".repeat(1500)] {
            let picture = image::load_from_memory(&draw(text).unwrap()).unwrap().to_luma8();
            assert_eq!(codes(picture), [text]);
        }
        assert!(draw(&"x".repeat(5000)).is_err());
        assert!(codes(GrayImage::new(40, 40)).is_empty());
    }
}
