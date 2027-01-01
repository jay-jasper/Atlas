//! 盖在屏幕上的东西：压暗的黑窗口、写着现在多少的提示。都点得穿，不抢焦点，不进任务栏。

use std::collections::HashMap;

use windows::{
    Win32::{
        Foundation::{COLORREF, HANDLE, HWND, POINT, RECT, SIZE},
        Graphics::Gdi::*,
        UI::{
            Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent},
            WindowsAndMessaging::*,
        },
    },
    core::{HSTRING, PCWSTR, Result, w},
};

use super::{Event, screens::Screen, send};
use crate::{rules::alpha, wire::Area};

/// 压暗用的那种窗口，底是黑的。
pub const BLACK: PCWSTR = w!("AtlasDim");

/// 一个窗口，放掉就没了。
struct Cover(HWND);
impl Cover {
    fn new(class: PCWSTR) -> Result<Cover> {
        let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
        // SAFETY: 窗口在主线程上建、主线程上关；那个属性告诉任务栏这不是全屏应用，免得它躲到后面去
        unsafe {
            let window = CreateWindowExW(style, class, w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None)?;
            _ = SetPropW(window, w!("NonRudeHWND"), Some(HANDLE(1 as _)));
            Ok(Cover(window))
        }
    }
    fn top(&self) {
        // SAFETY: 自己的窗口，只改前后
        _ = unsafe { SetWindowPos(self.0, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW) };
    }
    fn hide(&self) {
        // SAFETY: 自己的窗口
        _ = unsafe { ShowWindow(self.0, SW_HIDE) };
    }
}
impl Drop for Cover {
    fn drop(&mut self) {
        // SAFETY: 自己的窗口，只关这一次
        _ = unsafe { DestroyWindow(self.0) };
    }
}

/// 有人换到前面来就说一声，好把黑窗口提回最上面。
struct Front(HWINEVENTHOOK);
impl Front {
    fn new() -> Front {
        unsafe extern "system" fn moved(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
            send(Event::Raise);
        }
        // SAFETY: 在主线程上叫 `moved`，它只发一句话
        Front(unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(moved), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS) })
    }
}
impl Drop for Front {
    fn drop(&mut self) {
        // SAFETY: 自己装的，只拿掉这一次
        _ = unsafe { UnhookWinEvent(self.0) };
    }
}

/// 每块屏一层黑的。
#[derive(Default)]
pub struct Layers {
    all: HashMap<String, Cover>,
    front: Option<Front>,
}
impl Layers {
    pub fn any(&self) -> bool {
        !self.all.is_empty()
    }
    /// 这块屏的画面乘上多少。
    pub fn put(&mut self, key: &str, screens: &[Screen], part: f64) {
        let alpha = alpha(part);
        let area = screens.iter().find(|one| one.key == key).map(|one| one.area);
        let (Some(area), true) = (area, alpha > 0) else {
            self.all.remove(key);
            if self.all.is_empty() {
                self.front = None;
            }
            return;
        };
        if !self.all.contains_key(key) {
            let Ok(cover) = Cover::new(BLACK) else { return };
            // SAFETY: 自己的窗口。截图、录屏里不带这层黑的；Windows 10 2004 以前没有这个，失败了就带着
            _ = unsafe { SetWindowDisplayAffinity(cover.0, WDA_EXCLUDEFROMCAPTURE) };
            self.all.insert(key.into(), cover);
            self.front.get_or_insert_with(Front::new);
        }
        let cover = &self.all[key];
        // SAFETY: 自己的窗口，一直在
        _ = unsafe { SetLayeredWindowAttributes(cover.0, COLORREF(0), alpha, LWA_ALPHA) };
        place(cover, area);
    }
    pub fn clear(&mut self) {
        self.all.clear();
        self.front = None;
    }
    /// 屏的位置、大小变了，跟着变。
    pub fn fit(&mut self, screens: &[Screen]) {
        self.all.retain(|key, cover| screens.iter().find(|one| one.key == *key).map(|one| place(cover, one.area)).is_some());
    }
    /// 后来弹出来的置顶窗口会盖住黑的那层，提回去。
    pub fn raise(&self) {
        self.all.values().for_each(Cover::top);
    }
}
fn place(cover: &Cover, at: Area) {
    // SAFETY: 自己的窗口
    _ = unsafe { SetWindowPos(cover.0, Some(HWND_TOPMOST), at.left, at.top, at.right - at.left, at.bottom - at.top, SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW) };
}

/// 屏幕下方的一句话。
#[derive(Default)]
pub struct Hint(Option<Cover>);
impl Hint {
    pub fn hide(&self) {
        _ = self.0.as_ref().map(Cover::hide);
    }
    /// 压暗的那层提上来以后，提示还要在它上面。
    pub fn raise(&self) {
        // SAFETY: 自己的窗口，只看它露着没有
        _ = self.0.as_ref().filter(|cover| unsafe { IsWindowVisible(cover.0) }.as_bool()).map(Cover::top);
    }
    pub fn show(&mut self, words: &str, screen: &Screen) {
        if self.0.is_none() {
            self.0 = Cover::new(w!("Static")).ok();
        }
        let Some(cover) = &self.0 else { return };
        if draw(cover.0, words, screen).is_ok() {
            cover.top();
        }
    }
}
/// 圆角深色底、白字。先用系统画字，再一个点一个点配上底，边才不毛糙。
fn draw(window: HWND, words: &str, screen: &Screen) -> Result<()> {
    let size = 15.0 * screen.scale();
    let mut letters: Vec<u16> = words.encode_utf16().collect();
    let font = HSTRING::from(if words.is_ascii() { "Segoe UI" } else { "Microsoft YaHei UI" });
    // SAFETY: 画布、字体、位图都是自己建的，用完按顺序放掉；`dots` 正好是位图那么大，放掉以前用完
    unsafe {
        let paper = CreateCompatibleDC(None);
        let font = CreateFontW(-size.round() as i32, 0, 0, 0, FW_MEDIUM.0 as i32, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, 0, &font);
        let first = SelectObject(paper, font.into());
        let mut room = RECT::default();
        DrawTextW(paper, &mut letters, &mut room, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
        let (wide, high) = (room.right + (size * 1.5).round() as i32, room.bottom + (size * 0.9).round() as i32);
        let mut about = BITMAPINFO::default();
        // 高度写成负的，第一行就在最上面
        about.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: wide, biHeight: -high, biPlanes: 1, biBitCount: 32, ..Default::default() };
        let mut bits = std::ptr::null_mut();
        let made = CreateDIBSection(None, &about, DIB_RGB_COLORS, &mut bits, None, 0);
        let done = made.and_then(|picture| {
            let old = SelectObject(paper, picture.into());
            SetTextColor(paper, COLORREF(0xFF_FFFF));
            SetBkMode(paper, TRANSPARENT);
            let mut all = RECT { left: 0, top: 0, right: wide, bottom: high };
            DrawTextW(paper, &mut letters, &mut all, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            _ = GdiFlush();
            let dots = std::slice::from_raw_parts_mut(bits.cast::<u32>(), (wide * high) as usize);
            for (n, dot) in dots.iter_mut().enumerate() {
                let (x, y) = ((n as i32 % wide) as f64 + 0.5, (n as i32 / wide) as f64 + 0.5);
                *dot = crate::wire::dot(*dot & 0xFF, crate::wire::corner(x, y, wide.into(), high.into(), size * 0.6));
            }
            let (x, y) = screen.area.hint(wide, high);
            let (at, big, from) = (POINT { x, y }, SIZE { cx: wide, cy: high }, POINT::default());
            let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
            let done = UpdateLayeredWindow(window, None, Some(&at), Some(&big), Some(paper), Some(&from), COLORREF(0), Some(&blend), ULW_ALPHA);
            SelectObject(paper, old);
            _ = DeleteObject(picture.into());
            done
        });
        SelectObject(paper, first);
        _ = DeleteObject(font.into());
        _ = DeleteDC(paper);
        done
    }
}
