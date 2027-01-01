//! 画提示和面板：文字、圆角、图标，用系统自带的 Direct2D。长度都是点，缩放由画布管。
//! `Sheet` 是一层半透明的小窗，点不到、不抢焦点；放掉就没了。

use std::{cell::RefCell, collections::HashMap};

use windows::{
    Win32::{
        Foundation::{COLORREF, HWND, POINT, RECT, SIZE},
        Graphics::{
            Direct2D::{Common::*, *},
            DirectWrite::*,
            Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM,
            Gdi::*,
        },
        UI::WindowsAndMessaging::*,
    },
    core::{Interface, w},
};
use windows_numerics::Vector2;

use super::switcher_rules::Box as Frame;

pub type Color = [f32; 4];
pub const WHITE: Color = [1.0, 1.0, 1.0, 1.0];
pub const MEDIUM: i32 = 500;
pub const BOLD: i32 = 600;
/// 系统的图标字体，10 和 11 都有。
const SIGNS: windows::core::PCWSTR = w!("Segoe MDL2 Assets");

/// 一张小图，颜色已经乘过不透明度，蓝绿红透明的顺序。
#[derive(Clone)]
pub struct Pixels {
    pub w: u32,
    pub h: u32,
    pub data: Vec<u8>,
}
impl Pixels {
    /// 系统给的图标。
    pub fn of_bitmap(bitmap: HBITMAP) -> Option<Pixels> {
        let mut about = BITMAP::default();
        // SAFETY: 大小照实写了
        if unsafe { GetObjectW(bitmap.into(), size_of::<BITMAP>() as i32, Some((&raw mut about).cast())) } == 0 || !(1..=1024).contains(&about.bmWidth) || !(1..=1024).contains(&about.bmHeight) {
            return None;
        }
        let (w, h) = (about.bmWidth, about.bmHeight);
        let mut data = vec![0u8; (w * h * 4) as usize];
        // SAFETY: `data` 正好放得下 `h` 行，用完就放掉画布
        let rows = unsafe {
            let screen = CreateCompatibleDC(None);
            let rows = GetDIBits(screen, bitmap, 0, h as u32, Some(data.as_mut_ptr().cast()), &mut info(w, h), DIB_RGB_COLORS);
            _ = DeleteDC(screen);
            rows
        };
        if rows != h {
            return None;
        }
        // 没有透明度的老图标，整块都是实的
        if data.chunks_exact(4).all(|p| p[3] == 0) {
            data.chunks_exact_mut(4).for_each(|p| p[3] = 255);
        } else if data.chunks_exact(4).any(|p| p[..3].iter().any(|c| *c > p[3])) {
            // 还没乘过不透明度的
            data.chunks_exact_mut(4).for_each(|p| (0..3).for_each(|i| p[i] = (u16::from(p[i]) * u16::from(p[3]) / 255) as u8));
        }
        Some(Pixels { w: w as u32, h: h as u32, data })
    }
    /// 给界面显示的 PNG。
    pub fn png(&self) -> Option<Vec<u8>> {
        let plain = self.data.chunks_exact(4).flat_map(|p| {
            let part = |c: u8| (u16::from(c) * 255 / u16::from(p[3]).max(1)).min(255) as u8;
            [part(p[2]), part(p[1]), part(p[0]), p[3]]
        });
        let image = image::RgbaImage::from_raw(self.w, self.h, plain.collect())?;
        let mut out = std::io::Cursor::new(vec![]);
        image.write_to(&mut out, image::ImageFormat::Png).ok()?;
        Some(out.into_inner())
    }
}
/// 高度写成负的，第一行就在最上面。
fn info(w: i32, h: i32) -> BITMAPINFO {
    BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() }
}

fn rect(b: Frame) -> D2D_RECT_F {
    D2D_RECT_F { left: b.x, top: b.y, right: b.right(), bottom: b.bottom() }
}
fn color(c: Color) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r: c[0], g: c[1], b: c[2], a: c[3] }
}
struct Tools {
    paint: ID2D1Factory,
    write: IDWriteFactory,
    round: ID2D1StrokeStyle,
}
/// 每条线一份，跟着线一起没。
fn tools<R>(f: impl FnOnce(&Tools) -> Option<R>) -> Option<R> {
    thread_local!(static TOOLS: RefCell<Option<Tools>> = const { RefCell::new(None) });
    TOOLS.with_borrow_mut(|tools| {
        if tools.is_none() {
            // SAFETY: 只在这条线上用
            *tools = unsafe {
                let paint: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None).ok()?;
                let style = D2D1_STROKE_STYLE_PROPERTIES { startCap: D2D1_CAP_STYLE_ROUND, endCap: D2D1_CAP_STYLE_ROUND, dashCap: D2D1_CAP_STYLE_ROUND, lineJoin: D2D1_LINE_JOIN_ROUND, miterLimit: 10.0, ..Default::default() };
                let round = paint.CreateStrokeStyle(&style, None).ok()?;
                Some(Tools { write: DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).ok()?, paint, round })
            };
        }
        f(tools.as_ref()?)
    })
}
fn properties() -> D2D1_RENDER_TARGET_PROPERTIES {
    D2D1_RENDER_TARGET_PROPERTIES { pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED }, ..Default::default() }
}

/// 能画东西的一块地方。画不成的就跳过，不出错：少一个图标不能让面板出不来。
pub struct Paper {
    to: ID2D1RenderTarget,
    /// 图标传到显卡上的样子，同一个只传一次。
    kept: RefCell<HashMap<String, ID2D1Bitmap>>,
}
impl Paper {
    fn new(to: ID2D1RenderTarget) -> Paper {
        // SAFETY: 透明的底上只能用灰的边，彩色的会发花
        unsafe { to.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE) };
        Paper { to, kept: RefCell::default() }
    }
    fn brush(&self, c: Color) -> Option<ID2D1SolidColorBrush> {
        // SAFETY: 颜色读完就不用了
        unsafe { self.to.CreateSolidColorBrush(&color(c), None) }.ok()
    }
    /// 圆角的一块。`line` 是只画边，写多粗。
    pub fn block(&self, at: Frame, radius: f32, c: Color, line: Option<f32>) {
        let shape = D2D1_ROUNDED_RECT { rect: rect(at), radiusX: radius, radiusY: radius };
        let Some(brush) = self.brush(c) else { return };
        // SAFETY: 在 `draw` 里叫
        unsafe {
            match line {
                Some(wide) => self.to.DrawRoundedRectangle(&shape, &brush, wide, None),
                None => self.to.FillRoundedRectangle(&shape, &brush),
            }
        }
    }
    /// 圆，或者从正上方顺时针走了 `share` 的一段圆弧。
    pub fn dot(&self, x: f32, y: f32, r: f32, c: Color) {
        if let Some(brush) = self.brush(c) {
            // SAFETY: 在 `draw` 里叫
            unsafe { self.to.FillEllipse(&D2D1_ELLIPSE { point: Vector2 { X: x, Y: y }, radiusX: r, radiusY: r }, &brush) };
        }
    }
    pub fn arc(&self, x: f32, y: f32, r: f32, share: f32, wide: f32, c: Color) {
        let Some(brush) = self.brush(c).filter(|_| share > 0.0) else { return };
        let turn = std::f32::consts::TAU * share.min(1.0);
        _ = tools(|tools| {
            // SAFETY: 在 `draw` 里叫；路径写完才拿去画
            unsafe {
                if share >= 1.0 {
                    self.to.DrawEllipse(&D2D1_ELLIPSE { point: Vector2 { X: x, Y: y }, radiusX: r, radiusY: r }, &brush, wide, None);
                    return Some(());
                }
                let path = tools.paint.CreatePathGeometry().ok()?;
                let pen = path.Open().ok()?;
                pen.BeginFigure(Vector2 { X: x, Y: y - r }, D2D1_FIGURE_BEGIN_HOLLOW);
                let size = if share > 0.5 { D2D1_ARC_SIZE_LARGE } else { D2D1_ARC_SIZE_SMALL };
                pen.AddArc(&D2D1_ARC_SEGMENT { point: Vector2 { X: x + r * turn.sin(), Y: y - r * turn.cos() }, size: D2D_SIZE_F { width: r, height: r }, rotationAngle: 0.0, sweepDirection: D2D1_SWEEP_DIRECTION_CLOCKWISE, arcSize: size });
                pen.EndFigure(D2D1_FIGURE_END_OPEN);
                pen.Close().ok()?;
                self.to.DrawGeometry(&path, &brush, wide, &tools.round);
            }
            Some(())
        });
    }
    /// 几条连着的线围成的一块，涂满。
    pub fn shape(&self, points: &[(f32, f32)], c: Color) {
        let (Some(brush), Some(first)) = (self.brush(c), points.first()) else { return };
        _ = tools(|tools| {
            // SAFETY: 在 `draw` 里叫；路径写完才拿去画
            unsafe {
                let path = tools.paint.CreatePathGeometry().ok()?;
                let pen = path.Open().ok()?;
                pen.BeginFigure(Vector2 { X: first.0, Y: first.1 }, D2D1_FIGURE_BEGIN_FILLED);
                points[1..].iter().for_each(|p| pen.AddLine(Vector2 { X: p.0, Y: p.1 }));
                pen.EndFigure(D2D1_FIGURE_END_CLOSED);
                pen.Close().ok()?;
                self.to.FillGeometry(&path, &brush, None);
            }
            Some(())
        });
    }
    fn write(&self, font: windows::core::PCWSTR, text: &str, at: Frame, size: f32, weight: i32, c: Color, center: bool) {
        let (Some(format), Some(brush)) = (format(font, size, weight, center), self.brush(c)) else { return };
        let text: Vec<u16> = text.encode_utf16().collect();
        // SAFETY: 在 `draw` 里叫
        unsafe { self.to.DrawText(&text, &format, &rect(at), &brush, D2D1_DRAW_TEXT_OPTIONS_CLIP | D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT, DWRITE_MEASURING_MODE_NATURAL) };
    }
    /// 一行字，放不下的末尾是省略号。
    pub fn text(&self, text: &str, at: Frame, size: f32, weight: i32, c: Color, center: bool) {
        self.write(FONT, text, at, size, weight, c, center);
    }
    /// 图标字体里的一个，中心在 `x`、`y`。
    pub fn sign(&self, sign: char, x: f32, y: f32, size: f32, c: Color) {
        self.write(SIGNS, sign.encode_utf8(&mut [0; 4]), Frame::new(x - size, y - size / 2.0, size * 2.0, size * 1.2), size, 400, c, true);
    }
    /// `name` 一样的当同一张图。
    pub fn picture(&self, name: &str, image: &Pixels, at: Frame, faint: f32) {
        let mut kept = self.kept.borrow_mut();
        if !kept.contains_key(name) {
            let about = D2D1_BITMAP_PROPERTIES { pixelFormat: properties().pixelFormat, dpiX: 96.0, dpiY: 96.0 };
            // SAFETY: `data` 正好是 `h` 行、每行 `w * 4`
            let Ok(made) = (unsafe { self.to.CreateBitmap(D2D_SIZE_U { width: image.w, height: image.h }, Some(image.data.as_ptr().cast()), image.w * 4, &about) }) else { return };
            kept.insert(name.into(), made);
        }
        // SAFETY: 在 `draw` 里叫
        unsafe { self.to.DrawBitmap(&kept[name], Some(&rect(at)), faint, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, None) };
    }
    /// 里面画的不出这一块。
    pub fn within(&self, at: Frame, f: impl FnOnce()) {
        // SAFETY: 一进一出成对
        unsafe {
            self.to.PushAxisAlignedClip(&rect(at), D2D1_ANTIALIAS_MODE_ALIASED);
            f();
            self.to.PopAxisAlignedClip();
        }
    }
    /// 画一遍。返回 `false` 是显卡那边重来了，这张画布不能再用。
    fn draw(&self, scale: f32, back: Color, f: impl FnOnce(&Paper)) -> bool {
        // SAFETY: 开始和结束成对
        unsafe {
            self.to.BeginDraw();
            self.to.SetDpi(96.0 * scale, 96.0 * scale);
            self.to.Clear(Some(&color(back)));
            f(self);
            self.to.EndDraw(None, None).is_ok()
        }
    }
}
const FONT: windows::core::PCWSTR = w!("Segoe UI");
fn format(font: windows::core::PCWSTR, size: f32, weight: i32, center: bool) -> Option<IDWriteTextFormat> {
    tools(|tools| {
        // SAFETY: 都是静态的字；中文由系统换成合适的字体
        unsafe {
            let format = tools.write.CreateTextFormat(font, None, DWRITE_FONT_WEIGHT(weight), DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, size, w!("")).ok()?;
            format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP).ok()?;
            if center {
                format.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER).ok()?;
            }
            let more = tools.write.CreateEllipsisTrimmingSign(&format).ok()?;
            format.SetTrimming(&DWRITE_TRIMMING { granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER, ..Default::default() }, &more).ok()?;
            Some(format)
        }
    })
}
/// 一行字多宽。
pub fn wide(text: &str, size: f32, weight: i32) -> f32 {
    let Some(format) = format(FONT, size, weight, false) else { return 0.0 };
    let text: Vec<u16> = text.encode_utf16().collect();
    tools(|tools| {
        let mut about = DWRITE_TEXT_METRICS::default();
        // SAFETY: `about` 一直在
        unsafe { tools.write.CreateTextLayout(&text, &format, 10_000.0, 100.0).ok()?.GetMetrics(&mut about).ok()? };
        Some(about.width)
    })
    .unwrap_or(0.0)
}

/// 画在普通窗口里，换窗口的面板用：活的小图只能放在这种窗口上。
pub struct Canvas {
    to: ID2D1HwndRenderTarget,
    paper: Paper,
}
impl Canvas {
    pub fn new(window: HWND, w: u32, h: u32) -> Option<Canvas> {
        let about = D2D1_HWND_RENDER_TARGET_PROPERTIES { hwnd: window, pixelSize: D2D_SIZE_U { width: w, height: h }, presentOptions: D2D1_PRESENT_OPTIONS_IMMEDIATELY };
        // SAFETY: 窗口比它活得久，见 `switcher.rs` 的 `Panel`
        let to = tools(|tools| unsafe { tools.paint.CreateHwndRenderTarget(&D2D1_RENDER_TARGET_PROPERTIES::default(), &about) }.ok())?;
        let paper = Paper::new(to.cast().ok()?);
        Some(Canvas { to, paper })
    }
    pub fn draw(&self, w: u32, h: u32, scale: f32, back: Color, f: impl FnOnce(&Paper)) -> bool {
        // SAFETY: 大小读完就不用了
        unsafe { self.to.Resize(&D2D_SIZE_U { width: w, height: h }) }.is_ok() && self.paper.draw(scale, back, f)
    }
}

/// 一层半透明的小窗，一个像素一个像素地给系统。
pub struct Sheet(HWND);
impl Drop for Sheet {
    fn drop(&mut self) {
        // SAFETY: 自己建的，只删一次
        _ = unsafe { DestroyWindow(self.0) };
    }
}
impl Sheet {
    pub fn new() -> Option<Sheet> {
        let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
        // SAFETY: 用系统自带的窗口种类，没有自己的回调
        unsafe { CreateWindowExW(style, w!("Static"), w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None) }.ok().map(Sheet)
    }
    pub fn hide(&self) {
        // SAFETY: 窗口还在
        _ = unsafe { ShowWindow(self.0, SW_HIDE) };
    }
    /// `x`、`y` 是屏幕上的像素，`w`、`h` 是点。
    pub fn show(&self, x: f32, y: f32, w: f32, h: f32, scale: f32, f: impl FnOnce(&Paper)) -> Option<()> {
        let (wide, high) = ((w * scale).round().clamp(1.0, 4096.0) as i32, (h * scale).round().clamp(1.0, 4096.0) as i32);
        // SAFETY: 位图、画布都在这里建、在这里删；窗口还在
        unsafe {
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(None, &info(wide, high), DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
            let screen = CreateCompatibleDC(None);
            let old = SelectObject(screen, bitmap.into());
            let done = tools(|tools| {
                let to = tools.paint.CreateDCRenderTarget(&properties()).ok()?;
                to.BindDC(screen, &RECT { left: 0, top: 0, right: wide, bottom: high }).ok()?;
                to.cast::<ID2D1RenderTarget>().ok()
            })
            .is_some_and(|to| Paper::new(to).draw(scale, [0.0; 4], f));
            if done {
                let (to, size, from) = (POINT { x: x.round() as i32, y: y.round() as i32 }, SIZE { cx: wide, cy: high }, POINT::default());
                let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
                _ = UpdateLayeredWindow(self.0, None, Some(&to), Some(&size), Some(screen), Some(&from), COLORREF(0), Some(&blend), ULW_ALPHA);
                _ = SetWindowPos(self.0, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
            }
            SelectObject(screen, old);
            _ = DeleteDC(screen);
            _ = DeleteObject(bitmap.into());
            done.then_some(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icons_become_pictures() {
        let one = Pixels { w: 2, h: 1, data: vec![0, 0, 255, 255, 0, 64, 0, 128] };
        let png = image::load_from_memory(&one.png().unwrap()).unwrap().to_rgba8();
        assert_eq!((png.get_pixel(0, 0).0, png.get_pixel(1, 0).0), ([255, 0, 0, 255], [0, 127, 0, 128]));
        assert!(Pixels { w: 9, h: 9, data: vec![] }.png().is_none());
    }
    #[test]
    fn longer_words_are_wider() {
        let (short, long) = (wide("Ctrl", 15.0, MEDIUM), wide("Ctrl+Shift+K", 15.0, MEDIUM));
        assert!(short == 0.0 || long > short, "没有字体的机器上是 0");
    }
}
