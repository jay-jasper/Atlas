//! 画在所有窗口上面的提示：窗口会落在哪，和选方向的圆环。点不到，也不抢焦点。

use windows::{
    Win32::{
        Foundation::{COLORREF, HWND, POINT, SIZE},
        Graphics::{Dwm::DwmGetColorizationColor, Gdi::*},
        UI::WindowsAndMessaging::*,
    },
    core::{BOOL, w},
};

use super::{ax, geometry::{DIRECTIONS, Rect}};
use crate::tools::runner::Main;

/// 圆环的直径、圆点离中心多远。
const RING: f64 = 200.0;
const FAR: f64 = 70.0;

/// 一种颜色，不透明度 0 到 1。
type Paint = ([f64; 3], f64);

/// 一层半透明的窗口，放掉就没了。
struct Layer(HWND);

impl Drop for Layer {
    fn drop(&mut self) {
        _ = unsafe { DestroyWindow(self.0) };
    }
}

impl Layer {
    fn new() -> Option<Layer> {
        let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
        unsafe { CreateWindowExW(style, w!("Static"), w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None) }.ok().map(Layer)
    }

    fn hide(&self) {
        _ = unsafe { ShowWindow(self.0, SW_HIDE) };
    }

    /// 一个像素一个像素地画，放到 `at`。
    fn show(&self, at: Rect, color: impl Fn(f64, f64) -> Paint) {
        let (w, h) = (at.w.round().clamp(1.0, 16384.0) as i32, at.h.round().clamp(1.0, 16384.0) as i32);
        let mut about = BITMAPINFO::default();
        // 高度写成负的，第一行就在最上面
        about.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() };
        unsafe {
            let mut bits = std::ptr::null_mut();
            let Ok(bitmap) = CreateDIBSection(None, &about, DIB_RGB_COLORS, &mut bits, None, 0) else { return };
            let pixels = std::slice::from_raw_parts_mut(bits.cast::<u32>(), w as usize * h as usize);
            for (y, row) in pixels.chunks_exact_mut(w as usize).enumerate() {
                for (x, pixel) in row.iter_mut().enumerate() {
                    let ([r, g, b], alpha) = color(x as f64 + 0.5, y as f64 + 0.5);
                    // 系统要的是颜色已经乘过不透明度的
                    let part = |c: f64| (c * alpha).round() as u32;
                    *pixel = part(255.0) << 24 | part(r) << 16 | part(g) << 8 | part(b);
                }
            }
            let screen = CreateCompatibleDC(None);
            let old = SelectObject(screen, bitmap.into());
            let (to, size, from) = (POINT { x: at.x.round() as i32, y: at.y.round() as i32 }, SIZE { cx: w, cy: h }, POINT::default());
            let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
            _ = UpdateLayeredWindow(self.0, None, Some(&to), Some(&size), Some(screen), Some(&from), COLORREF(0), Some(&blend), ULW_ALPHA);
            SelectObject(screen, old);
            _ = DeleteDC(screen);
            _ = DeleteObject(bitmap.into());
            _ = SetWindowPos(self.0, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
    }
}

/// 用户在系统里选的强调色。
fn accent() -> [f64; 3] {
    let (mut color, mut opaque) = (0, BOOL(0));
    match unsafe { DwmGetColorizationColor(&mut color, &mut opaque) } {
        Ok(()) => [16, 8, 0].map(|by| f64::from(color >> by & 0xFF)),
        Err(_) => [0.0, 120.0, 212.0],
    }
}

/// 离圆角方框的边多远，里面是负的。
fn outside(x: f64, y: f64, w: f64, h: f64, corner: f64) -> f64 {
    let (dx, dy) = ((x - w / 2.0).abs() - w / 2.0 + corner, (y - h / 2.0).abs() - h / 2.0 + corner);
    dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - corner
}

/// 窗口会落在哪的框，很窄的就是一条线。
#[derive(Default)]
pub struct Preview(Option<Layer>);

impl Preview {
    /// `None` 是收起。
    pub fn show(&mut self, _: Main, _: f64, at: Option<Rect>) {
        let Some(r) = at else {
            _ = self.0.as_ref().map(Layer::hide);
            return;
        };
        if self.0.is_none() {
            self.0 = Layer::new();
        }
        let (accent, scale) = (accent(), ax::scale_at(r.x + r.w / 2.0, r.y + r.h / 2.0));
        _ = self.0.as_ref().map(|layer| layer.show(r, |x, y| {
            let far = outside(x, y, r.w, r.h, (8.0 * scale).min(r.w / 2.0).min(r.h / 2.0));
            // 边上半个像素慢慢变淡，看着才不毛糙
            let edge = (0.5 - far).clamp(0.0, 1.0);
            let border = (0.5 + far + 2.0 * scale).clamp(0.0, 1.0);
            (accent, edge * (0.22 + 0.58 * border))
        }));
    }
}

/// 八个方向的圆环，选中的那个亮着。
#[derive(Default)]
pub struct Ring(Option<Layer>);

impl Ring {
    pub fn show(&mut self, _: Main, _: f64, x: f64, y: f64, chosen: Option<&str>) {
        if self.0.is_none() {
            self.0 = Layer::new();
        }
        let (accent, scale) = (accent(), ax::scale_at(x, y));
        let dots: Vec<_> = DIRECTIONS
            .iter()
            .enumerate()
            .map(|(i, name)| {
                let angle = i as f64 * std::f64::consts::FRAC_PI_4;
                (RING / 2.0 + angle.cos() * FAR, RING / 2.0 - angle.sin() * FAR, if chosen == Some(*name) { (accent, 1.0) } else { ([255.0; 3], 0.35) })
            })
            .collect();
        let side = RING * scale;
        let at = Rect { x: x - side / 2.0, y: y - side / 2.0, w: side, h: side };
        _ = self.0.as_ref().map(|layer| layer.show(at, |x, y| {
            let (x, y) = (x / scale, y / scale);
            let inside = |cx: f64, cy: f64, r: f64| ((r - (x - cx).hypot(y - cy)) * scale + 0.5).clamp(0.0, 1.0);
            let (mut color, mut alpha) = ([43.0; 3], 0.88 * inside(RING / 2.0, RING / 2.0, RING / 2.0));
            for (cx, cy, (paint, strong)) in &dots {
                let part = strong * inside(*cx, *cy, 11.0);
                if part > 0.0 {
                    let all = part + alpha * (1.0 - part);
                    color = std::array::from_fn(|i| (paint[i] * part + color[i] * alpha * (1.0 - part)) / all);
                    alpha = all;
                }
            }
            (color, alpha)
        }));
    }

    pub fn hide(&self) {
        _ = self.0.as_ref().map(Layer::hide);
    }
}
