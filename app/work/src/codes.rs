//! 画二维码，认二维码。Mac 上认码用系统的（`senses/Seeing.swift`），这里的给 Windows。

use image::{GrayImage, Luma};
use qrcode::{EcLevel, QrCode, types::Color};
use serde_json::{Value, json};

use crate::{Done, Trouble, held, place::Roots};

/// 一格画成整数个像素，边上留四格空白，扫得最稳。
fn picture(text: &str, side: u32) -> Result<GrayImage, Trouble> {
    let code = QrCode::with_error_correction_level(text, EcLevel::M).map_err(|_| Trouble("limit:code".into()))?;
    let cells = code.width() as u32 + 8;
    let scale = (side / cells).max(1);
    Ok(GrayImage::from_fn(cells * scale, cells * scale, |x, y| {
        let (x, y) = ((x / scale).wrapping_sub(4) as usize, (y / scale).wrapping_sub(4) as usize);
        Luma([if x < code.width() && y < code.width() && code[(x, y)] == Color::Dark { 0 } else { 255 }])
    }))
}

pub fn draw(data: &Value) -> Done {
    let made = picture(data["text"].as_str().unwrap_or_default(), data["size"].as_u64().unwrap_or(480).clamp(64, 4096) as u32)?;
    // 验证码的密钥这类，不写进硬盘
    if data["inline"] == true {
        let mut png = std::io::Cursor::new(vec![]);
        made.write_to(&mut png, image::ImageFormat::Png).map_err(|error| Trouble(format!("failed:{error}")))?;
        return Ok(json!(format!("data:image/png;base64,{}", tool::base64(png.get_ref()))));
    }
    let path = held::fresh(data, "png")?;
    made.save(&path).map_err(|error| Trouble(format!("failed:{error}")))?;
    Ok(json!({ "path": path, "kind": "image", "size": path.metadata()?.len(), "width": made.width(), "height": made.height() }))
}

fn codes(picture: &GrayImage) -> Vec<String> {
    let (width, height) = picture.dimensions();
    let mut ready = rqrr::PreparedImage::prepare_from_greyscale(width as usize, height as usize, |x, y| picture.get_pixel(x as u32, y as u32).0[0]);
    ready.detect_grids().iter().filter_map(|grid| grid.decode().ok()).map(|(_, text)| text).collect()
}
pub fn read(data: &Value) -> Done {
    let path = Roots::of(data).whole(data["path"].as_str().unwrap_or_default())?;
    let picture = image::ImageReader::open(path)?.with_guessed_format()?.decode().map_err(|_| Trouble("failed:notImage".into()))?;
    Ok(json!(codes(&picture.to_luma8())))
}

/// Windows 上还不能框，先给所有屏幕拼成的一整张。
#[cfg(windows)]
pub fn screen(data: &Value) -> Done {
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
            return Err(Trouble("failed:screen".into()));
        }
        let picture = image::RgbImage::from_fn(width as u32, height as u32, |x, y| {
            let at = (y as usize * width as usize + x as usize) * 4;
            image::Rgb([dots[at + 2], dots[at + 1], dots[at]])
        });
        let path = held::fresh(data, "png")?;
        picture.save(&path).map_err(|error| Trouble(format!("failed:{error}")))?;
        Ok(json!({ "path": path, "kind": "image", "size": path.metadata()?.len(), "width": width, "height": height }))
    }
}
#[cfg(not(windows))]
pub fn screen(_: &Value) -> Done {
    Err(Trouble("unsupported:".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_it_draws_can_be_read() {
        for text in ["https://example.com", "otpauth://totp/中文?secret=GEZDGNBV", &"x".repeat(1500)] {
            let made = picture(text, 480).unwrap();
            assert_eq!(codes(&made), [text]);
        }
        assert!(codes(&GrayImage::new(40, 40)).is_empty());
        assert!(picture(&"x".repeat(5000), 480).is_err());
    }
}
