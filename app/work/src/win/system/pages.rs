//! Windows 设置有哪些页，和打开其中一页。清单在 `system_pages_rules.rs`。

use std::{collections::HashMap, sync::OnceLock};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{COLORREF, RECT},
        Graphics::Gdi::*,
        System::SystemInformation::OSVERSIONINFOW,
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    },
    core::{HSTRING, w},
};

use super::{super::system_pages_rules as rules, chinese, volumes::png, window::Com};
use crate::{Done, Trouble, Work};

/// 是不是 Windows 11。
pub fn eleven() -> bool {
    let mut about = OSVERSIONINFOW { dwOSVersionInfoSize: size_of::<OSVERSIONINFOW>() as u32, ..Default::default() };
    // SAFETY: 大小照实写了
    _ = unsafe { windows::Wdk::System::SystemServices::RtlGetVersion(&mut about) };
    about.dwBuildNumber >= 22000
}

const SIDE: i32 = 48;
/// 系统图标字体里的一个字，画成白的，放在蓝色圆角方块上。没画成是空的。
fn icon(glyph: u16) -> Option<String> {
    let about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: SIDE, biHeight: -SIDE, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
    let mut bits = std::ptr::null_mut();
    // SAFETY: 画布、图、字体用完都放掉；像素在放掉以前抄出来，正好 48×48、每点四字节
    let mut pixels = unsafe {
        let canvas = CreateCompatibleDC(None);
        let picture = CreateDIBSection(Some(canvas), &about, DIB_RGB_COLORS, &mut bits, None, 0);
        let pixels = picture.ok().map(|picture| {
            let font = CreateFontW(-26, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, 0, w!("Segoe MDL2 Assets"));
            let old = (SelectObject(canvas, picture.into()), SelectObject(canvas, font.into()));
            SetTextColor(canvas, COLORREF(0x00ff_ffff));
            SetBkMode(canvas, TRANSPARENT);
            DrawTextW(canvas, &mut [glyph], &mut RECT { left: 0, top: 0, right: SIDE, bottom: SIDE }, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            _ = GdiFlush();
            let pixels = std::slice::from_raw_parts(bits.cast::<u8>(), (SIDE * SIDE * 4) as usize).to_vec();
            SelectObject(canvas, old.0);
            SelectObject(canvas, old.1);
            _ = DeleteObject(font.into());
            _ = DeleteObject(picture.into());
            pixels
        });
        _ = DeleteDC(canvas);
        pixels?
    };
    paint(&mut pixels);
    png(pixels, SIDE as u32)
}
/// 黑底白字换成蓝底白字，四个角抹圆。
fn paint(pixels: &mut [u8]) {
    const BLUE: [f32; 3] = [192.0, 103.0, 0.0];
    const ROUND: f32 = 11.0;
    let half = SIDE as f32 / 2.0;
    for (n, dot) in pixels.chunks_exact_mut(4).enumerate() {
        let far = |at: usize| ((at as f32 + 0.5 - half).abs() - (half - ROUND)).max(0.0);
        let inside = (ROUND + 0.5 - far(n % SIDE as usize).hypot(far(n / SIDE as usize))).clamp(0.0, 1.0);
        let ink = f32::from(dot[1]) / 255.0;
        for (c, blue) in BLUE.iter().enumerate() {
            dot[c] = ((blue + (255.0 - blue) * ink) * inside) as u8;
        }
        dot[3] = (255.0 * inside) as u8;
    }
}

pub fn list(data: &Value, _: &Work) -> Done {
    // 图标不会变，只画一次
    static ICONS: OnceLock<HashMap<u16, String>> = OnceLock::new();
    let icons = ICONS.get_or_init(|| rules::glyphs().map(|glyph| (glyph, icon(glyph).unwrap_or_default())).collect());
    Ok(json!(rules::pages(chinese(data), eleven(), |glyph| icons.get(&glyph).cloned().unwrap_or_default())))
}
pub fn open(data: &Value, _: &Work) -> Done {
    let id = data["id"].as_str().filter(|id| !id.is_empty()).ok_or(Trouble("failed:id".into()))?;
    let link = rules::link(id, data["anchor"].as_str().unwrap_or_default()).ok_or(Trouble("failed:page".into()))?;
    let _com = Com::new();
    // SAFETY: 网址是清单里写死的，用完才放
    let opened = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(link), None, None, SW_SHOWNORMAL) }.0 as usize > 32;
    if opened { Ok(json!(true)) } else { Err(Trouble("failed:page".into())) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn every_page_has_a_picture() {
        let all = list(&json!({ "language": "en" }), &idle()).unwrap();
        assert!(all.as_array().unwrap().iter().all(|one| one["icon"].as_str().unwrap().starts_with("data:image/png;base64,")));
    }

    #[test]
    fn opens_nothing_off_the_list() {
        for data in [json!({}), json!({ "id": "calc" }), json!({ "id": "display", "anchor": "nope" })] {
            assert!(open(&data, &idle()).is_err());
        }
    }

    #[test]
    fn rounds_the_corners() {
        let mut pixels = vec![0; (SIDE * SIDE * 4) as usize];
        paint(&mut pixels);
        let middle = ((SIDE * SIDE / 2 + SIDE / 2) * 4) as usize;
        assert_eq!((pixels[3], &pixels[middle..middle + 4]), (0, &[192, 103, 0, 255][..]));
    }
}
