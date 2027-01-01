//! 往浮层上画：Direct2D 画线和块，DirectWrite 写字。单位是点，由窗口所在那块屏的缩放换成像素。

use std::rc::Rc;

use windows::{
    Win32::{
        Foundation::*,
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
use windows_numerics::{Matrix3x2, Vector2};

use super::desk::{Window, bad, chinese};
use crate::{Trouble, win::screen_rules::{Area, At, area, at}};

pub type Color = D2D1_COLOR_F;
/// `0xRRGGBB` 和不透明度。
pub fn rgb(color: u32, alpha: f64) -> Color {
    let part = |by: u32| (color >> by & 0xFF) as f32 / 255.0;
    Color { r: part(16), g: part(8), b: part(0), a: alpha as f32 }
}
pub fn white(alpha: f64) -> Color {
    rgb(0xFFFFFF, alpha)
}
pub fn black(alpha: f64) -> Color {
    rgb(0, alpha)
}
/// 说明的底。
pub fn plate() -> Color {
    rgb(0x1A1A1C, 0.92)
}
fn rect(r: Area) -> D2D_RECT_F {
    D2D_RECT_F { left: r.x as f32, top: r.y as f32, right: r.right() as f32, bottom: r.bottom() as f32 }
}
fn dot(p: At) -> Vector2 {
    Vector2 { X: p.x as f32, Y: p.y as f32 }
}

/// 画图和写字的工厂，一条线一份。
pub struct Ink {
    d2d: ID2D1Factory,
    words: IDWriteFactory,
    round: ID2D1StrokeStyle,
}
#[derive(Clone, Copy, PartialEq)]
pub enum Side {
    Left,
    Center,
    Right,
}
/// 图标的字体，Windows 10 和 11 都带着。
const ICONS: windows::core::PCWSTR = w!("Segoe MDL2 Assets");
impl Ink {
    pub fn new() -> Result<Rc<Ink>, Trouble> {
        // SAFETY: 只在这条线上用，放掉时自己释放
        unsafe {
            let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None).map_err(bad)?;
            let words = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).map_err(bad)?;
            let round = d2d.CreateStrokeStyle(&D2D1_STROKE_STYLE_PROPERTIES { startCap: D2D1_CAP_STYLE_ROUND, endCap: D2D1_CAP_STYLE_ROUND, dashCap: D2D1_CAP_STYLE_ROUND, lineJoin: D2D1_LINE_JOIN_ROUND, miterLimit: 10.0, ..Default::default() }, None).map_err(bad)?;
            Ok(Rc::new(Ink { d2d, words, round }))
        }
    }
    fn made(&self, font: windows::core::PCWSTR, text: &[u16], size: f64, weight: i32, most: f64) -> Option<IDWriteTextLayout> {
        // SAFETY: 字符串活到调用结束，系统自己抄一份
        unsafe {
            let format = self.words.CreateTextFormat(font, None, DWRITE_FONT_WEIGHT(weight), DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, size as f32, if chinese() { w!("zh-cn") } else { w!("en-us") }).ok()?;
            self.words.CreateTextLayout(text, &format, most.max(1.0) as f32, 100_000.0).ok()
        }
    }
    /// 排好的一段字，最宽 `most`。
    pub fn lay(&self, text: &str, size: f64, weight: i32, most: f64) -> Option<IDWriteTextLayout> {
        self.lay_units(&text.encode_utf16().collect::<Vec<_>>(), size, weight, most)
    }
    pub fn lay_units(&self, text: &[u16], size: f64, weight: i32, most: f64) -> Option<IDWriteTextLayout> {
        self.made(w!("Segoe UI"), text, size, weight, most)
    }
    pub fn icon(&self, code: char, size: f64) -> Option<IDWriteTextLayout> {
        self.made(ICONS, code.encode_utf16(&mut [0; 2]), size, 400, 1000.0)
    }
    /// 一行字多宽、多高。
    pub fn measure(&self, text: &str, size: f64, weight: i32) -> (f64, f64) {
        self.lay(text, size, weight, 100_000.0).map_or((0.0, 0.0), |all| extent(&all))
    }
}
pub fn extent(all: &IDWriteTextLayout) -> (f64, f64) {
    let mut about = DWRITE_TEXT_METRICS::default();
    // SAFETY: 往 `about` 里写
    _ = unsafe { all.GetMetrics(&mut about) };
    (f64::from(about.widthIncludingTrailingWhitespace), f64::from(about.height))
}

/// 正在画的这一幅。
pub struct Pen<'a> {
    pub ink: &'a Ink,
    pub to: &'a ID2D1RenderTarget,
    /// 整个窗口多大。
    pub room: Area,
}
// SAFETY（这一段的每个 unsafe）: 画笔、形状都是给这个 `to` 刚建的，只在 BeginDraw 和 EndDraw 之间用；传的引用都活到调用结束
impl Pen<'_> {
    pub fn brush(&self, color: Color) -> Option<ID2D1SolidColorBrush> {
        // SAFETY: 见上
        unsafe { self.to.CreateSolidColorBrush(&color, None) }.ok()
    }
    pub fn fill(&self, r: Area, color: Color) {
        // SAFETY: 见上
        self.brush(color).iter().for_each(|brush| unsafe { self.to.FillRectangle(&rect(r), brush) });
    }
    pub fn round(&self, r: Area, corner: f64, color: Color) {
        let shape = D2D1_ROUNDED_RECT { rect: rect(r), radiusX: corner as f32, radiusY: corner as f32 };
        // SAFETY: 见上
        self.brush(color).iter().for_each(|brush| unsafe { self.to.FillRoundedRectangle(&shape, brush) });
    }
    /// 方框的边，`corner` 是圆角。
    pub fn edge(&self, r: Area, corner: f64, width: f64, color: Color) {
        let shape = D2D1_ROUNDED_RECT { rect: rect(r), radiusX: corner as f32, radiusY: corner as f32 };
        // SAFETY: 见上
        self.brush(color).iter().for_each(|brush| unsafe { self.to.DrawRoundedRectangle(&shape, brush, width as f32, None) });
    }
    /// `width` 是边多粗，0 是实心的。
    pub fn oval(&self, r: Area, width: f64, color: Color) {
        let shape = D2D1_ELLIPSE { point: dot(r.middle()), radiusX: (r.w / 2.0) as f32, radiusY: (r.h / 2.0) as f32 };
        // SAFETY: 见上
        self.brush(color).iter().for_each(|brush| unsafe {
            if width > 0.0 { self.to.DrawEllipse(&shape, brush, width as f32, None) } else { self.to.FillEllipse(&shape, brush) }
        });
    }
    pub fn line(&self, a: At, b: At, width: f64, color: Color) {
        // SAFETY: 见上
        self.brush(color).iter().for_each(|brush| unsafe { self.to.DrawLine(dot(a), dot(b), brush, width as f32, &self.ink.round) });
    }
    /// 自己走的一条线。`fill` 是填满，不然按 `width` 描；`start` 从哪开始。
    pub fn path(&self, start: At, width: f64, fill: bool, color: Color, walk: impl FnOnce(&ID2D1GeometrySink)) {
        // SAFETY: 见上
        let made = || unsafe {
            let shape = self.ink.d2d.CreatePathGeometry()?;
            let sink = shape.Open()?;
            sink.BeginFigure(dot(start), if fill { D2D1_FIGURE_BEGIN_FILLED } else { D2D1_FIGURE_BEGIN_HOLLOW });
            walk(&sink);
            sink.EndFigure(if fill { D2D1_FIGURE_END_CLOSED } else { D2D1_FIGURE_END_OPEN });
            sink.Close()?;
            windows::core::Result::Ok(shape)
        };
        if let (Ok(shape), Some(brush)) = (made(), self.brush(color)) {
            // SAFETY: 见上
            unsafe { if fill { self.to.FillGeometry(&shape, &brush, None) } else { self.to.DrawGeometry(&shape, &brush, width as f32, &self.ink.round) } }
        }
    }
    /// 整块压暗，`hole` 那里空着。
    pub fn shade(&self, r: Area, hole: Hole, color: Color) {
        // SAFETY: 见上
        let made = || unsafe {
            let all: ID2D1Geometry = self.ink.d2d.CreateRectangleGeometry(&rect(r))?.cast()?;
            let hole: ID2D1Geometry = match hole {
                Hole::Oval(p, r) => self.ink.d2d.CreateEllipseGeometry(&D2D1_ELLIPSE { point: dot(p), radiusX: r as f32, radiusY: r as f32 })?.cast()?,
                Hole::Box(r) => self.ink.d2d.CreateRectangleGeometry(&rect(r))?.cast()?,
            };
            self.ink.d2d.CreateGeometryGroup(D2D1_FILL_MODE_ALTERNATE, &[Some(all), Some(hole)])
        };
        if let (Ok(shape), Some(brush)) = (made(), self.brush(color)) {
            // SAFETY: 见上
            unsafe { self.to.FillGeometry(&shape, &brush, None) };
        }
    }
    pub fn put(&self, text: &IDWriteTextLayout, p: At, color: Color) {
        // SAFETY: 见上
        self.brush(color).iter().for_each(|brush| unsafe { self.to.DrawTextLayout(dot(p), text, brush, D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT) });
    }
    /// 一行字，太长就截断加省略号。
    pub fn text(&self, text: &str, size: f64, weight: i32, color: Color, r: Area, side: Side) {
        let Some(all) = self.ink.lay(text, size, weight, r.w) else { return };
        // SAFETY: 见上
        unsafe {
            _ = all.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            _ = all.SetTextAlignment(match side { Side::Left => DWRITE_TEXT_ALIGNMENT_LEADING, Side::Center => DWRITE_TEXT_ALIGNMENT_CENTER, Side::Right => DWRITE_TEXT_ALIGNMENT_TRAILING });
            if let Ok(dots) = self.ink.words.CreateEllipsisTrimmingSign(&all) {
                _ = all.SetTrimming(&DWRITE_TRIMMING { granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER, ..Default::default() }, &dots);
            }
        }
        let (_, h) = extent(&all);
        self.put(&all, at(r.x, r.y + (r.h - h) / 2.0), color);
    }
    /// 图标或字放在正中。
    pub fn center(&self, text: Option<IDWriteTextLayout>, r: Area, color: Color) {
        if let Some(text) = text {
            let (w, h) = extent(&text);
            self.put(&text, at(r.middle().x - w / 2.0, r.middle().y - h / 2.0), color);
        }
    }
    /// 一块说明，放在鼠标旁边。`swatch` 是前面的一小块颜色。
    pub fn note(&self, text: &str, near: At, swatch: Option<u32>) {
        let (w, h) = self.ink.measure(text, 13.0, 500);
        let extra = if swatch.is_some() { 22.0 } else { 0.0 };
        let r = crate::win::screen_rules::beside(near, w + 20.0 + extra, h + 12.0, self.room);
        self.round(r, 8.0, plate());
        if let Some(color) = swatch {
            self.round(area(r.x + 10.0, r.middle().y - 7.0, 14.0, 14.0), 4.0, rgb(color, 1.0));
        }
        self.text(text, 13.0, 500, white(1.0), area(r.x + 10.0 + extra, r.y, w + 2.0, r.h), Side::Left);
    }
    pub fn clip(&self, r: Area, draw: impl FnOnce()) {
        // SAFETY: 见上；推进去的马上弹出来
        unsafe {
            self.to.PushAxisAlignedClip(&rect(r), D2D1_ANTIALIAS_MODE_ALIASED);
            draw();
            self.to.PopAxisAlignedClip();
        }
    }
    /// 里面画的都淡一点。
    pub fn dimmed(&self, r: Area, alpha: f64, draw: impl FnOnce()) {
        if alpha >= 1.0 {
            return self.clip(r, draw);
        }
        // SAFETY: 见上；推进去的马上弹出来
        unsafe {
            let how = D2D1_LAYER_PARAMETERS { contentBounds: rect(r), maskAntialiasMode: D2D1_ANTIALIAS_MODE_ALIASED, maskTransform: Matrix3x2::identity(), opacity: alpha as f32, ..Default::default() };
            self.to.PushLayer(&how, None);
            draw();
            self.to.PopLayer();
        }
    }
    /// 放大 `zoom` 倍再挪开；`flip` 是左右反过来。
    pub fn turned(&self, zoom: f64, x: f64, y: f64, flip: bool, draw: impl FnOnce()) {
        let across = if flip { -zoom } else { zoom };
        let way = Matrix3x2 { M11: across as f32, M12: 0.0, M21: 0.0, M22: zoom as f32, M31: x as f32, M32: y as f32 };
        // SAFETY: 见上；画完换回来
        unsafe {
            self.to.SetTransform(&way);
            draw();
            self.to.SetTransform(&Matrix3x2::identity());
        }
    }
    /// `smooth` 是放大时抹平，不然一格一格看得清。
    pub fn picture(&self, image: &ID2D1Bitmap, r: Area, smooth: bool) {
        let how = if smooth { D2D1_BITMAP_INTERPOLATION_MODE_LINEAR } else { D2D1_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR };
        // SAFETY: 见上；图也是给这个 `to` 建的
        unsafe { self.to.DrawBitmap(image, Some(&rect(r)), 1.0, how, None) };
    }
    /// 一张图，每个像素是 `0x00RRGGBB`，不透明。
    pub fn load(&self, dots: &[u32], w: usize, h: usize) -> Option<ID2D1Bitmap> {
        let about = D2D1_BITMAP_PROPERTIES { pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_IGNORE }, dpiX: 96.0, dpiY: 96.0 };
        if w == 0 || dots.len() != w * h {
            return None;
        }
        // SAFETY: 长度刚核对过，系统抄一份
        unsafe { self.to.CreateBitmap(D2D_SIZE_U { width: w as u32, height: h as u32 }, Some(dots.as_ptr().cast()), w as u32 * 4, &about) }.ok()
    }
}
pub enum Hole {
    Oval(At, f64),
    Box(Area),
}

/// 透明窗口背后的那张纸：一直留着，只改动过的那一块再交给系统。
struct Sheet {
    dc: HDC,
    bitmap: HBITMAP,
    old: HGDIOBJ,
    to: ID2D1DCRenderTarget,
}
impl Drop for Sheet {
    fn drop(&mut self) {
        // SAFETY: 都是自己建的，按相反的顺序放
        unsafe {
            SelectObject(self.dc, self.old);
            _ = DeleteObject(self.bitmap.into());
            _ = DeleteDC(self.dc);
        }
    }
}
enum Paper {
    None,
    Clear(Sheet),
    Solid(ID2D1HwndRenderTarget),
}

/// 一个能画的窗口。
pub struct Pane {
    pub window: Window,
    pub ink: Rc<Ink>,
    pub at: Area,
    pub scale: f64,
    solid: bool,
    paper: Paper,
    /// 显卡重来过一次，以前载进去的图都不能用了。每重来一次加一。
    pub round: u32,
}
impl Pane {
    pub fn new(window: Window, ink: &Rc<Ink>, solid: bool) -> Pane {
        Pane { window, ink: ink.clone(), at: Area::default(), scale: 1.0, solid, paper: Paper::None, round: 0 }
    }
    /// 放到哪，像素；`scale` 是一点几个像素。大小变了要重新画。
    pub fn place(&mut self, to: Area, scale: f64) {
        self.fit(to, scale);
        self.window.put(to);
    }
    /// 只记下多大，窗口自己不动：有标题栏的、放在别的窗口里的用。
    pub fn fit(&mut self, to: Area, scale: f64) {
        if (to.w, to.h, scale) != (self.at.w, self.at.h, self.scale) {
            self.paper = Paper::None;
        }
        (self.at, self.scale) = (to, scale);
    }
    /// 下一幅要从头建。
    pub fn stale(&self) -> bool {
        matches!(self.paper, Paper::None)
    }
    /// 按点算有多大。
    pub fn room(&self) -> Area {
        area(0.0, 0.0, self.at.w / self.scale, self.at.h / self.scale)
    }
    /// 窗口里的像素换成点。
    pub fn inside(&self, p: At) -> At {
        at(p.x / self.scale, p.y / self.scale)
    }
    fn paper(&mut self) -> windows::core::Result<ID2D1RenderTarget> {
        let dpi = (self.scale * 96.0) as f32;
        let (w, h) = (self.at.w.max(1.0) as i32, self.at.h.max(1.0) as i32);
        if self.stale() {
            self.round += 1;
            let format = |alpha| D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: alpha };
            let about = |alpha| D2D1_RENDER_TARGET_PROPERTIES { pixelFormat: format(alpha), dpiX: dpi, dpiY: dpi, ..Default::default() };
            // SAFETY: 建好的都归 `Sheet` 管；中途失败的句柄当场放掉
            self.paper = unsafe {
                if self.solid {
                    let own = D2D1_HWND_RENDER_TARGET_PROPERTIES { hwnd: self.window.0, pixelSize: D2D_SIZE_U { width: w as u32, height: h as u32 }, presentOptions: D2D1_PRESENT_OPTIONS_IMMEDIATELY };
                    Paper::Solid(self.ink.d2d.CreateHwndRenderTarget(&about(D2D1_ALPHA_MODE_IGNORE), &own)?)
                } else {
                    let to = self.ink.d2d.CreateDCRenderTarget(&about(D2D1_ALPHA_MODE_PREMULTIPLIED))?;
                    // 高度写成负的，第一行就在最上面
                    let head = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
                    let mut bits = std::ptr::null_mut();
                    let bitmap = CreateDIBSection(None, &head, DIB_RGB_COLORS, &mut bits, None, 0)?;
                    let dc = CreateCompatibleDC(None);
                    let sheet = Sheet { dc, bitmap, old: SelectObject(dc, bitmap.into()), to };
                    sheet.to.BindDC(dc, &RECT { left: 0, top: 0, right: w, bottom: h })?;
                    Paper::Clear(sheet)
                }
            };
        }
        match &self.paper {
            Paper::Clear(sheet) => sheet.to.cast(),
            Paper::Solid(to) => to.cast(),
            Paper::None => Err(E_FAIL.into()),
        }
    }
    /// 画一幅并露出来。`dirty` 是只有这一块变了，点；`draw` 里照样全画，外面的会被挡掉。
    pub fn draw(&mut self, dirty: Option<Area>, draw: impl FnOnce(&Pen)) {
        let fresh = self.stale();
        let Ok(to) = self.paper() else { return };
        let room = self.room();
        // 外扩到整个像素，边上才不留痕
        let s = self.scale;
        let part = dirty.filter(|_| !fresh).map_or(area(0.0, 0.0, self.at.w, self.at.h), |r| {
            let (x, y) = ((r.x * s).floor().max(0.0), (r.y * s).floor().max(0.0));
            area(x, y, ((r.right() * s).ceil().min(self.at.w) - x).max(0.0), ((r.bottom() * s).ceil().min(self.at.h) - y).max(0.0))
        });
        if part.w <= 0.0 || part.h <= 0.0 {
            return;
        }
        let ink = self.ink.clone();
        // SAFETY: BeginDraw 和 EndDraw 一对；交给系统的几个结构活到调用结束
        unsafe {
            to.BeginDraw();
            to.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            let pen = Pen { ink: &ink, to: &to, room };
            pen.clip(area(part.x / s, part.y / s, part.w / s, part.h / s), || {
                to.Clear(None);
                draw(&pen);
            });
            if to.EndDraw(None, None).is_err() {
                // 显卡重来了，下一幅全部重建
                self.paper = Paper::None;
                _ = InvalidateRect(Some(self.window.0), None, false);
                return;
            }
            if let Paper::Clear(sheet) = &self.paper {
                let (place, size, from) = (POINT { x: self.at.x as i32, y: self.at.y as i32 }, SIZE { cx: self.at.w as i32, cy: self.at.h as i32 }, POINT::default());
                let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
                let changed = RECT { left: part.x as i32, top: part.y as i32, right: part.right() as i32, bottom: part.bottom() as i32 };
                let how = UPDATELAYEREDWINDOWINFO { cbSize: size_of::<UPDATELAYEREDWINDOWINFO>() as u32, pptDst: &place, psize: &size, hdcSrc: sheet.dc, pptSrc: &from, pblend: &blend, dwFlags: ULW_ALPHA, prcDirty: &changed, ..Default::default() };
                _ = UpdateLayeredWindowIndirect(self.window.0, &how);
            }
        }
        if fresh {
            self.window.show();
        }
    }
}
