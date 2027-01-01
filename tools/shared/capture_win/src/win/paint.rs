//! 画图：Direct2D 画形状，DirectWrite 写字。窗口、离屏的图、录像的每一帧都用同一块 `Canvas`。

use std::cell::OnceCell;

use tool::{Problem, Result, say};
use windows::{
    Win32::{
        Foundation::HWND,
        Graphics::{Direct2D::{Common::*, *}, DirectWrite::*, Dxgi::Common::*, Gdi::{HBITMAP, HPALETTE}, Imaging::*},
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
        UI::Shell::SHCreateMemStream,
    },
    core::{HSTRING, Interface, w},
};
use windows_numerics::{Matrix3x2, Vector2};

use super::{Did, wrong};
use crate::{geo::{Point, Rect, Size, pt, rect, size}, marks::{INKS, Kind, MEASURE, Mark, hidden}, pixels::{Ink, Pixels}};

/// 红绿蓝透明，0 到 1。
pub type Color = [f32; 4];
pub const WHITE: Color = [1.0; 4];
pub const CLEAR: Color = [0.0; 4];
pub fn white(a: f32) -> Color {
    [1.0, 1.0, 1.0, a]
}
pub fn gray(v: f32, a: f32) -> Color {
    [v, v, v, a]
}
pub fn solid([r, g, b]: Ink) -> Color {
    [f32::from(r) / 255.0, f32::from(g) / 255.0, f32::from(b) / 255.0, 1.0]
}
/// 选中、能拉的点用的蓝。
pub const BLUE: Color = [0.0, 0.48, 1.0, 1.0];
pub const ORANGE: Color = [1.0, 0.58, 0.0, 1.0];

struct Tools {
    d2d: ID2D1Factory1,
    write: IDWriteFactory,
    wic: IWICImagingFactory,
    round: ID2D1StrokeStyle,
    dash: ID2D1StrokeStyle,
    /// 图标字体：Win11 有新的，Win10 用旧的，编号一样。
    icons: HSTRING,
}
thread_local!(static TOOLS: OnceCell<Tools> = const { OnceCell::new() });
fn make() -> Did<Tools> {
    super::com();
    // SAFETY: 都是照文档建的，参数活到这一句完
    unsafe {
        let d2d: ID2D1Factory1 = D2D1CreateFactory(D2D1_FACTORY_TYPE_MULTI_THREADED, None)?;
        let write: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let round = D2D1_STROKE_STYLE_PROPERTIES { startCap: D2D1_CAP_STYLE_ROUND, endCap: D2D1_CAP_STYLE_ROUND, dashCap: D2D1_CAP_STYLE_FLAT, lineJoin: D2D1_LINE_JOIN_ROUND, miterLimit: 10.0, dashStyle: D2D1_DASH_STYLE_SOLID, dashOffset: 0.0 };
        let factory: ID2D1Factory = d2d.cast()?;
        let (one, two) = (factory.CreateStrokeStyle(&round, None)?, factory.CreateStrokeStyle(&D2D1_STROKE_STYLE_PROPERTIES { startCap: D2D1_CAP_STYLE_FLAT, endCap: D2D1_CAP_STYLE_FLAT, dashStyle: D2D1_DASH_STYLE_CUSTOM, ..round }, Some(&[3.0, 2.0]))?);
        let mut all = None;
        write.GetSystemFontCollection(&mut all, false)?;
        let (mut at, mut there) = (0, Default::default());
        if let Some(all) = all { all.FindFamilyName(w!("Segoe Fluent Icons"), &mut at, &mut there)? }
        Ok(Tools { d2d, write, wic: CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?, round: one, dash: two, icons: HSTRING::from(if there.as_bool() { "Segoe Fluent Icons" } else { "Segoe MDL2 Assets" }) })
    }
}
fn with<T>(job: impl FnOnce(&Tools) -> Did<T>) -> Did<T> {
    TOOLS.with(|cell| {
        if cell.get().is_none() { let _ = cell.set(make()?); }
        job(cell.get().expect("刚放进去"))
    })
}
pub fn d2d() -> Did<ID2D1Factory1> {
    with(|t| Ok(t.d2d.clone()))
}
/// 量字的那份规则要用真的字体。
pub fn ready() {
    let _ = MEASURE.set(|text, points, bold| layout(text, points, bold, None).map_or(size(0.0, points * 1.33), |l| l.1));
}
/// 排好的字和它有多大。`within` 是最宽多少，超过就换行。
fn layout(text: &str, points: f64, bold: bool, within: Option<f64>) -> Did<(IDWriteTextLayout, Size)> {
    with(|t| styled(t, text, points, bold, within, None))
}
fn styled(t: &Tools, text: &str, points: f64, bold: bool, within: Option<f64>, family: Option<&HSTRING>) -> Did<(IDWriteTextLayout, Size)> {
    // SAFETY: 字活到排好；大小写进自己的结构体
    unsafe {
        let usual = HSTRING::from("Segoe UI");
        let format = t.write.CreateTextFormat(family.unwrap_or(&usual), None, if bold { DWRITE_FONT_WEIGHT_SEMI_BOLD } else { DWRITE_FONT_WEIGHT_NORMAL }, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, points as f32, &HSTRING::from(if tool::say("zh", "en") == "zh" { "zh-cn" } else { "en-us" }))?;
        if within.is_none() { format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)? }
        let units: Vec<u16> = text.encode_utf16().collect();
        let made = t.write.CreateTextLayout(&units, &format, within.unwrap_or(100_000.0) as f32, 100_000.0)?;
        let mut m = DWRITE_TEXT_METRICS::default();
        made.GetMetrics(&mut m)?;
        Ok((made, size(f64::from(m.widthIncludingTrailingWhitespace), f64::from(m.height))))
    }
}
fn r(b: Rect) -> D2D_RECT_F {
    D2D_RECT_F { left: b.x as f32, top: b.y as f32, right: b.right() as f32, bottom: b.bottom() as f32 }
}
fn v(p: Point) -> Vector2 {
    Vector2 { X: p.x as f32, Y: p.y as f32 }
}
fn round_rect(b: Rect, radius: f64) -> D2D1_ROUNDED_RECT {
    D2D1_ROUNDED_RECT { rect: r(b), radiusX: radius as f32, radiusY: radius as f32 }
}
fn oval(b: Rect) -> D2D1_ELLIPSE {
    D2D1_ELLIPSE { point: v(b.mid()), radiusX: (b.w / 2.0) as f32, radiusY: (b.h / 2.0) as f32 }
}
const FORMAT: D2D1_PIXEL_FORMAT = D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED };

pub struct Canvas {
    pub rt: ID2D1RenderTarget,
    brush: ID2D1SolidColorBrush,
    /// 外面已经挪过、放大过的，自己再挪要叠在它上面。
    base: Matrix3x2,
}
impl Canvas {
    pub fn on(rt: ID2D1RenderTarget) -> Did<Canvas> {
        // SAFETY: 只建一支笔
        let brush = unsafe { rt.CreateSolidColorBrush(&D2D1_COLOR_F::default(), None)? };
        Ok(Canvas { rt, brush, base: Matrix3x2::identity() })
    }
    fn ink(&self, [r, g, b, a]: Color) -> &ID2D1SolidColorBrush {
        // SAFETY: 只换颜色
        unsafe { self.brush.SetColor(&D2D1_COLOR_F { r, g, b, a }) }
        &self.brush
    }
    pub fn clear(&self, [r, g, b, a]: Color) {
        // SAFETY: 下面这些画的都一样：参数活到这一句完，出错记在画布里，收尾时一起报
        unsafe { self.rt.Clear(Some(&D2D1_COLOR_F { r, g, b, a })) }
    }
    pub fn fill(&self, b: Rect, c: Color) {
        // SAFETY: 同上
        unsafe { self.rt.FillRectangle(&r(b), self.ink(c)) }
    }
    /// 圆角的一块。
    pub fn round(&self, b: Rect, radius: f64, c: Color) {
        // SAFETY: 同上
        unsafe { self.rt.FillRoundedRectangle(&round_rect(b, radius), self.ink(c)) }
    }
    pub fn ring(&self, b: Rect, radius: f64, wide: f64, c: Color) {
        // SAFETY: 同上
        unsafe { self.rt.DrawRoundedRectangle(&round_rect(b, radius), self.ink(c), wide as f32, None) }
    }
    pub fn dashed(&self, b: Rect, wide: f64, c: Color) {
        // SAFETY: 同上
        let _ = with(|t| { unsafe { self.rt.DrawRectangle(&r(b), self.ink(c), wide as f32, &t.dash) }; Ok(()) });
    }
    pub fn disc(&self, b: Rect, c: Color) {
        // SAFETY: 同上
        unsafe { self.rt.FillEllipse(&oval(b), self.ink(c)) }
    }
    pub fn circle(&self, b: Rect, wide: f64, c: Color) {
        // SAFETY: 同上
        unsafe { self.rt.DrawEllipse(&oval(b), self.ink(c), wide as f32, None) }
    }
    pub fn line(&self, a: Point, b: Point, wide: f64, c: Color) {
        // SAFETY: 同上
        let _ = with(|t| { unsafe { self.rt.DrawLine(v(a), v(b), self.ink(c), wide as f32, &t.round) }; Ok(()) });
    }
    /// 几个点连起来：填满，或者画线。`soft` 是用中点连，线才圆滑。
    fn shape(&self, points: &[Point], fill: bool, soft: bool, wide: f64, c: Color) {
        let _ = with(|t| {
            // SAFETY: 路径开了一定关
            unsafe {
                let path = t.d2d.CreatePathGeometry()?;
                let to = path.Open()?;
                to.BeginFigure(v(points[0]), if fill { D2D1_FIGURE_BEGIN_FILLED } else { D2D1_FIGURE_BEGIN_HOLLOW });
                if soft { for two in points[1..].windows(2) { to.AddQuadraticBezier(&D2D1_QUADRATIC_BEZIER_SEGMENT { point1: v(two[0]), point2: v(pt((two[0].x + two[1].x) / 2.0, (two[0].y + two[1].y) / 2.0)) }) } }
                else { for p in &points[1..points.len() - 1] { to.AddLine(v(*p)) } }
                to.AddLine(v(points[points.len() - 1]));
                to.EndFigure(if fill { D2D1_FIGURE_END_CLOSED } else { D2D1_FIGURE_END_OPEN });
                to.Close()?;
                if fill { self.rt.FillGeometry(&path, self.ink(c), None) } else { self.rt.DrawGeometry(&path, self.ink(c), wide as f32, &t.round) }
            }
            Ok(())
        });
    }
    /// 整块压暗，挖掉几个洞；洞叠在一起也不会又变暗。
    pub fn shade(&self, all: Rect, holes: &[(Rect, f64)], c: Color) {
        let _ = with(|t| {
            // SAFETY: 每一步都关好了再用
            unsafe {
                let mut now: ID2D1Geometry = t.d2d.CreateRectangleGeometry(&r(all))?.cast()?;
                for (hole, radius) in holes {
                    let cut = t.d2d.CreateRoundedRectangleGeometry(&round_rect(*hole, *radius))?;
                    let next = t.d2d.CreatePathGeometry()?;
                    let to = next.Open()?;
                    now.CombineWithGeometry(&cut, D2D1_COMBINE_MODE_EXCLUDE, None, 0.25, &to)?;
                    to.Close()?;
                    now = next.cast()?;
                }
                self.rt.FillGeometry(&now, self.ink(c), None);
            }
            Ok(())
        });
    }
    /// 只在这一块里画。
    pub fn within(&mut self, b: Rect, draw: impl FnOnce(&mut Canvas)) {
        // SAFETY: 成对
        unsafe { self.rt.PushAxisAlignedClip(&r(b), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE) }
        draw(self);
        // SAFETY: 成对
        unsafe { self.rt.PopAxisAlignedClip() }
    }
    /// 只在圆角（`radius` 是空的就是椭圆）里画，整层一起淡。
    pub fn masked(&self, b: Rect, radius: Option<f64>, alpha: f64, draw: impl FnOnce()) {
        let done = with(|t| {
            // SAFETY: 层开了一定关；遮罩活到关掉
            unsafe {
                let mask: ID2D1Geometry = match radius { Some(radius) => t.d2d.CreateRoundedRectangleGeometry(&round_rect(b, radius))?.cast()?, None => t.d2d.CreateEllipseGeometry(&oval(b))?.cast()? };
                let how = D2D1_LAYER_PARAMETERS { contentBounds: r(b), geometricMask: std::mem::ManuallyDrop::new(Some(mask)), maskAntialiasMode: D2D1_ANTIALIAS_MODE_PER_PRIMITIVE, maskTransform: Matrix3x2::identity(), opacity: alpha as f32, opacityBrush: std::mem::ManuallyDrop::new(None), layerOptions: D2D1_LAYER_OPTIONS_NONE };
                self.rt.PushLayer(&how, None);
                drop(std::mem::ManuallyDrop::into_inner(how.geometricMask));
            }
            Ok(())
        });
        draw();
        // SAFETY: 成对
        if done.is_ok() { unsafe { self.rt.PopLayer() } }
    }
    /// 和 `masked` 一样，把画布交进去。
    pub fn masked_with(&mut self, b: Rect, radius: f64, draw: impl FnOnce(&mut Canvas)) {
        if radius < 0.5 { return self.within(b, draw) }
        let mask = with(|t| {
            // SAFETY: 层开了一定关；遮罩活到关掉
            unsafe {
                let mask: ID2D1Geometry = t.d2d.CreateRoundedRectangleGeometry(&round_rect(b, radius))?.cast()?;
                let how = D2D1_LAYER_PARAMETERS { contentBounds: r(b), geometricMask: std::mem::ManuallyDrop::new(Some(mask)), maskAntialiasMode: D2D1_ANTIALIAS_MODE_PER_PRIMITIVE, maskTransform: Matrix3x2::identity(), opacity: 1.0, opacityBrush: std::mem::ManuallyDrop::new(None), layerOptions: D2D1_LAYER_OPTIONS_NONE };
                self.rt.PushLayer(&how, None);
                drop(std::mem::ManuallyDrop::into_inner(how.geometricMask));
            }
            Ok(())
        });
        draw(self);
        // SAFETY: 成对
        if mask.is_ok() { unsafe { self.rt.PopLayer() } }
    }
    /// 挪到 `at` 再放大 `by`，在里面画。
    pub fn moved(&mut self, at: Point, by: f64, draw: impl FnOnce(&mut Canvas)) {
        let old = self.base;
        let k = by as f32;
        self.base = Matrix3x2 { M11: k, M12: 0.0, M21: 0.0, M22: k, M31: at.x as f32, M32: at.y as f32 } * old;
        self.apply();
        draw(self);
        self.base = old;
        self.apply();
    }
    /// 换了目标以后，变换从头来。
    pub fn reset(&mut self) {
        self.base = Matrix3x2::identity();
        self.apply();
    }
    /// 挪开、横竖各放大多少，在里面画。
    pub fn placed(&mut self, x: f64, y: f64, across: f64, down: f64, draw: impl FnOnce(&mut Canvas)) {
        let old = self.base;
        self.base = Matrix3x2 { M11: across as f32, M12: 0.0, M21: 0.0, M22: down as f32, M31: x as f32, M32: y as f32 } * old;
        self.apply();
        draw(self);
        self.base = old;
        self.apply();
    }
    /// 图的一块画到这里。
    pub fn part(&self, bitmap: &ID2D1Bitmap1, from: Rect, to: Rect) {
        // SAFETY: 同上
        unsafe { self.rt.DrawBitmap(bitmap, Some(&r(to)), 1.0, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, Some(&r(from))) }
    }
    fn apply(&self) {
        // SAFETY: 只换变换
        unsafe { self.rt.SetTransform(&self.base) }
    }

    /// 写一段字，返回占了多大。
    pub fn text(&self, text: &str, at: Point, points: f64, bold: bool, c: Color) -> Size {
        self.words(text, at, points, bold, None, c)
    }
    pub fn words(&self, text: &str, at: Point, points: f64, bold: bool, within: Option<f64>, c: Color) -> Size {
        let Ok((made, all)) = layout(text, points, bold, within) else { return Size::default() };
        // SAFETY: 同上
        unsafe { self.rt.DrawTextLayout(v(at), &made, self.ink(c), D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT) }
        all
    }
    /// 写在一块的正中间。
    pub fn centered(&self, text: &str, b: Rect, points: f64, bold: bool, c: Color) {
        if let Ok((made, all)) = layout(text, points, bold, None) {
            // SAFETY: 同上
            unsafe { self.rt.DrawTextLayout(v(pt(b.mid().x - all.w / 2.0, b.mid().y - all.h / 2.0)), &made, self.ink(c), D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT) }
        }
    }
    /// 渐变的一块，左上到右下。
    pub fn blend(&self, b: Rect, radius: f64, one: Color, two: Color, down: bool) {
        let stop = |position, [r, g, b, a]: Color| D2D1_GRADIENT_STOP { position, color: D2D1_COLOR_F { r, g, b, a } };
        // SAFETY: 同上
        unsafe {
            let Ok(stops) = self.rt.CreateGradientStopCollection(&[stop(0.0, one), stop(1.0, two)], D2D1_GAMMA_2_2, D2D1_EXTEND_MODE_CLAMP) else { return };
            let to = if down { pt(b.x, b.bottom()) } else { pt(b.right(), b.bottom()) };
            let Ok(brush) = self.rt.CreateLinearGradientBrush(&D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES { startPoint: v(b.at()), endPoint: v(to) }, None, &stops) else { return };
            self.rt.FillRoundedRectangle(&round_rect(b, radius), &brush);
        }
    }
    /// 一圈往外淡的光，点击的波纹用。
    pub fn glow(&self, at: Point, from: f64, to: f64, c: Color) {
        let stop = |position, a| D2D1_GRADIENT_STOP { position, color: D2D1_COLOR_F { r: c[0], g: c[1], b: c[2], a } };
        // SAFETY: 同上
        unsafe {
            let Ok(stops) = self.rt.CreateGradientStopCollection(&[stop(0.0, c[3]), stop((from / to) as f32, c[3]), stop(1.0, 0.0)], D2D1_GAMMA_2_2, D2D1_EXTEND_MODE_CLAMP) else { return };
            let Ok(brush) = self.rt.CreateRadialGradientBrush(&D2D1_RADIAL_GRADIENT_BRUSH_PROPERTIES { center: v(at), radiusX: to as f32, radiusY: to as f32, ..Default::default() }, None, &stops) else { return };
            self.rt.FillEllipse(&oval(rect(at.x - to, at.y - to, to * 2.0, to * 2.0)), &brush);
        }
    }

    pub fn bitmap(&self, image: &Pixels, from: usize, to: usize) -> Did<ID2D1Bitmap> {
        let about = D2D1_BITMAP_PROPERTIES { pixelFormat: FORMAT, dpiX: 96.0, dpiY: 96.0 };
        // SAFETY: 这几行都在 `data` 里，建的时候就抄走了
        unsafe { self.rt.CreateBitmap(D2D_SIZE_U { width: image.w as u32, height: (to - from) as u32 }, Some(image.data[from * image.w * 4..].as_ptr().cast()), (image.w * 4) as u32, &about) }
    }
    pub fn put(&self, bitmap: &ID2D1Bitmap, to: Rect, alpha: f64, smooth: bool) {
        // SAFETY: 同上
        unsafe { self.rt.DrawBitmap(bitmap, Some(&r(to)), alpha as f32, if smooth { D2D1_BITMAP_INTERPOLATION_MODE_LINEAR } else { D2D1_BITMAP_INTERPOLATION_MODE_NEAREST_NEIGHBOR }, None) }
    }
    /// 现画一张图，只画一两次的用它；窗口里老在的用 `Sheet`。
    pub fn image(&self, image: &Pixels, to: Rect, smooth: bool) {
        if let Ok(sheet) = Sheet::new(self, image) { sheet.draw(self, to, smooth) }
    }

    /// 图标：标注用的自己画，别的用系统的图标字体。`big` 是多大。
    pub fn icon(&self, name: &str, at: Point, big: f64, c: Color) {
        let s = big / 14.0;
        let b = rect(at.x - 6.0 * s, at.y - 5.0 * s, 12.0 * s, 10.0 * s);
        let w = 1.3 * s;
        let go = |x: f64, y: f64| pt(at.x + x * s, at.y + y * s);
        let glyph = match name {
            "box" => return self.ring(b, 1.5 * s, w, c),
            "oval" => return self.circle(b, w, c),
            "line" => return self.line(go(-5.0, 5.0), go(5.0, -5.0), w, c),
            "arrow" => { self.line(go(-5.0, 5.0), go(5.0, -5.0), w, c); self.line(go(0.0, -5.0), go(5.0, -5.0), w, c); return self.line(go(5.0, -5.0), go(5.0, 0.0), w, c) }
            "number" => { self.circle(rect(at.x - 6.5 * s, at.y - 6.5 * s, 13.0 * s, 13.0 * s), w, c); return self.centered("1", rect(at.x - 7.0 * s, at.y - 7.0 * s, 14.0 * s, 14.0 * s), 9.0 * s, true, c) }
            "cover" => { self.ring(b, 1.5 * s, w, c); return self.fill(rect(at.x - 4.0 * s, at.y - 2.0 * s, 8.0 * s, 4.0 * s), c) }
            "mosaic" => { for n in 0..9 { if n % 2 == 0 { self.fill(rect(at.x - 6.0 * s + f64::from(n % 3) * 4.0 * s, at.y - 6.0 * s + f64::from(n / 3) * 4.0 * s, 4.0 * s, 4.0 * s), c) } } return self.ring(rect(at.x - 6.0 * s, at.y - 6.0 * s, 12.0 * s, 12.0 * s), 0.0, 1.0 * s, c) }
            "spot" => { self.disc(rect(at.x - 3.0 * s, at.y - 3.0 * s, 6.0 * s, 6.0 * s), c); for n in 0..8 { let a = f64::from(n) * std::f64::consts::FRAC_PI_4; self.line(go(a.cos() * 5.0, a.sin() * 5.0), go(a.cos() * 6.8, a.sin() * 6.8), w, c) } return }
            "thin" | "medium" | "thick" => { let half = match name { "thin" => 2.0, "medium" => 3.5, _ => 5.5 } * s; return self.disc(rect(at.x - half, at.y - half, half * 2.0, half * 2.0), c) }
            "plate" => { self.round(b, 2.0 * s, c); return self.centered("A", b, 9.0 * s, true, [0.15, 0.15, 0.15, 1.0]) }
            "text" => { for (x, y) in [(-6.0, -6.0), (6.0, -6.0), (-6.0, 6.0), (6.0, 6.0)] { self.line(go(x, y), go(x - x.signum() * 3.0, y), w, c); self.line(go(x, y), go(x, y - y.signum() * 3.0), w, c) } for y in [-2.0, 0.5, 3.0] { self.line(go(-3.0, y), go(3.0, y), 1.0 * s, c) } return }
            "scroll" => { self.ring(rect(at.x - 5.0 * s, at.y - 6.5 * s, 10.0 * s, 13.0 * s), 1.5 * s, w, c); self.line(go(0.0, -3.5), go(0.0, 3.5), w, c); self.line(go(-2.0, 1.5), go(0.0, 3.5), w, c); return self.line(go(2.0, 1.5), go(0.0, 3.5), w, c) }
            "area" => return self.dashed(b, w, c),
            "record" => { self.circle(rect(at.x - 6.0 * s, at.y - 6.0 * s, 12.0 * s, 12.0 * s), w, c); return self.disc(rect(at.x - 3.5 * s, at.y - 3.5 * s, 7.0 * s, 7.0 * s), c) }
            "pen" => "\u{E70F}", "light" => "\u{E7E6}", "type" => "\u{E8D2}", "loupe" | "find" => "\u{E71E}", "more" => "\u{E712}", "down" => "\u{E70D}", "undo" => "\u{E7A7}", "close" => "\u{E711}", "window" => "\u{E737}", "copy" => "\u{E8C8}", "save" => "\u{E74E}",
            "save-as" => "\u{E792}", "pin" => "\u{E718}", "translate" => "\u{E774}", "hide" => "\u{ED1A}", "upload" => "\u{E898}", "chat" => "\u{E8BD}", "screen" => "\u{E7F4}", "again" => "\u{E72C}", "timer" => "\u{E916}", "folder" => "\u{E8B7}", "trash" => "\u{E74D}",
            "play" => "\u{E768}", "pause" => "\u{E769}", "stop" => "\u{E71A}", "mic" => "\u{E720}", "mic-off" => "\u{EC54}", "sound" => "\u{E767}", "sound-off" => "\u{E74F}", "flag" => "\u{E7C1}", "cut" => "\u{E8C6}", "photo" => "\u{E91B}", "hand" => "\u{E7C9}", "none" => "\u{E733}", "dropper" => "\u{EF3C}", "grid" => "\u{E80A}", "code" => "\u{E943}",
            _ => return,
        };
        let _ = with(|t| {
            let (made, all) = styled(t, glyph, big, false, None, Some(&t.icons))?;
            // SAFETY: 同上
            unsafe { self.rt.DrawTextLayout(v(pt(at.x - all.w / 2.0, at.y - all.h / 2.0)), &made, self.ink(c), D2D1_DRAW_TEXT_OPTIONS_NONE) }
            Ok(())
        });
    }

    // 标注

    fn arrow(&self, mark: &Mark, a: Point, b: Point) {
        let (neck, head) = mark.head(a, b);
        self.line(a, neck, mark.thick(), solid(mark.color));
        self.shape(&head, true, false, 0.0, solid(mark.color));
    }
    /// 聚光灯、放大镜要看着别的标注画，见 `marks`。马赛克已经在底图里了。
    fn mark(&mut self, m: &Mark) {
        let (c, b, w) = (solid(m.color), m.rect(), m.thick());
        match m.kind {
            Kind::Box => self.ring(b, 3.0, w, c),
            Kind::Oval => self.circle(b, w, c),
            Kind::Line => self.line(m.points[0], m.points[1], w, c),
            Kind::Arrow => self.arrow(m, m.points[0], m.points[1]),
            Kind::Pen => self.shape(&m.points, false, true, w, c),
            Kind::Light => self.shape(&m.points, false, true, (m.width * 4.0 + 6.0) * m.zoom, [c[0], c[1], c[2], 0.38]),
            Kind::Text => {
                if m.plate { self.round(m.bounds(), 5.0 * m.zoom, c) }
                let (font, plate, ink) = (m.font(), m.plate, solid(m.inked()));
                // 同一个字号整个放大：换成别的字号，字距会跟着变，再打开时就和原来差一点
                self.moved(m.points[0], m.zoom, |on| {
                    if plate { on.text(&m.text, pt(0.0, 0.0), font, true, ink); return }
                    for (x, y) in [(-1.0, 0.0), (1.0, 0.0), (0.0, -1.0), (0.0, 1.0)] { on.text(&m.text, pt(x, y), font, true, gray(0.0, 0.14)); }
                    on.text(&m.text, pt(0.0, 0.0), font, true, c);
                });
            }
            Kind::Number => {
                if let Some(tip) = m.tip() { self.arrow(m, m.points[0], tip) }
                self.disc(m.disc(), c);
                self.centered(&m.number.to_string(), m.disc(), m.radius() * 1.15, true, solid(m.inked()));
            }
            // 实心的，下面的像素不会留在图片里：边落在整像素上，不留半透明的一圈
            Kind::Hide => {
                // SAFETY: 改完马上改回去
                unsafe { self.rt.SetAntialiasMode(D2D1_ANTIALIAS_MODE_ALIASED) }
                self.fill(b, c);
                // SAFETY: 同上
                unsafe { self.rt.SetAntialiasMode(D2D1_ANTIALIAS_MODE_PER_PRIMITIVE) }
            }
            Kind::Mosaic | Kind::Spot | Kind::Loupe => {}
        }
    }
    /// 放大镜：框里中间那块放大了画。`image` 已经打过码，不会从镜子里露出来。
    fn loupe(&self, m: &Mark, image: &Pixels, place: Rect) {
        let b = m.rect();
        if b.empty() { return }
        for n in 0..4 { let far = f64::from(4 - n) * 1.6 * m.zoom; self.disc(b.inset(-far, -far), gray(0.0, 0.07)) }
        self.disc(b, WHITE);
        let k = image.w as f64 / place.w;
        let part = 1.0 - 1.0 / m.power();
        let seen = b.inset(b.w * part / 2.0, b.h * part / 2.0);
        // 落在整像素上再切，放大以后才不会歪半格
        let cut = seen.shift(-place.x, -place.y).times(k).whole().inset(-1.0, -1.0).cut(image.all());
        if let Some(small) = image.crop(cut) {
            let from = cut.times(1.0 / k).shift(place.x, place.y);
            let to = rect(b.mid().x + (from.x - b.mid().x) * m.power(), b.mid().y + (from.y - b.mid().y) * m.power(), from.w * m.power(), from.h * m.power());
            self.masked(b, None, 1.0, || self.image(&small, to, true));
        }
        for (c, wide) in [(WHITE, 5.0), (solid(m.color), 2.5)] { self.circle(b, wide * m.zoom, c) }
    }
    /// 从下往上：马赛克是图的一部分（由外面先画），聚光灯压暗四周，别的画在最上面。
    /// `image` 是打过码的底图，画在 `place`。
    pub fn marks(&mut self, marks: &[Mark], image: &Pixels, place: Rect) {
        let spots: Vec<(Rect, f64)> = marks.iter().filter(|m| m.kind == Kind::Spot).map(|m| { let b = m.rect(); (b, 8f64.min(b.w / 2.0).min(b.h / 2.0)) }).collect();
        if !spots.is_empty() { self.shade(place, &spots, gray(0.0, 0.55)) }
        for m in marks { if m.kind == Kind::Loupe { self.loupe(m, image, place) } else { self.mark(m) } }
    }
}

/// 窗口里老在的一张图。长图切成几段交给显卡：整张太高，显卡收不下。
pub struct Sheet {
    all: Vec<(ID2D1Bitmap, f64, f64)>,
}
impl Sheet {
    pub fn new(on: &Canvas, image: &Pixels) -> Did<Sheet> {
        let tall = image.h as f64;
        let all = (0..image.h).step_by(2048).map(|y| { let to = (y + 2048).min(image.h); Ok((on.bitmap(image, y, to)?, y as f64 / tall, to as f64 / tall)) }).collect::<Did<_>>()?;
        Ok(Sheet { all })
    }
    pub fn draw(&self, on: &Canvas, to: Rect, smooth: bool) {
        for (one, a, b) in &self.all { on.put(one, Rect::edges(to.x, to.y + to.h * a, to.right(), to.y + to.h * b), 1.0, smooth) }
    }
}

/// 一个窗口的画布。显卡重来过（换驱动、睡醒）就重新建，`fresh` 说明存着的图也要重来。
#[derive(Default)]
pub struct Surface {
    now: Option<(ID2D1HwndRenderTarget, Canvas)>,
}
impl Surface {
    pub fn paint(&mut self, window: HWND, (w, h): (u32, u32), dpi: f64, draw: impl FnOnce(&mut Canvas, bool)) {
        if w == 0 || h == 0 { return }
        let all = D2D_SIZE_U { width: w, height: h };
        let fresh = self.now.is_none();
        if fresh {
            let made = with(|t| {
                let about = D2D1_RENDER_TARGET_PROPERTIES { pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_IGNORE }, ..Default::default() };
                // SAFETY: 窗口是自己的，画布比它先放掉
                unsafe {
                    let rt = t.d2d.CreateHwndRenderTarget(&about, &D2D1_HWND_RENDER_TARGET_PROPERTIES { hwnd: window, pixelSize: all, presentOptions: D2D1_PRESENT_OPTIONS_NONE })?;
                    let on = Canvas::on(rt.cast()?)?;
                    Ok((rt, on))
                }
            });
            let Ok(made) = made else { return };
            self.now = Some(made);
        }
        let Some((rt, on)) = &mut self.now else { return };
        // SAFETY: 开始和收尾成对
        let done = unsafe {
            let _ = rt.Resize(&all);
            rt.SetDpi((96.0 * dpi) as f32, (96.0 * dpi) as f32);
            rt.BeginDraw();
            on.base = Matrix3x2::identity();
            on.apply();
            draw(on, fresh);
            rt.EndDraw(None, None)
        };
        if done.is_err() { self.now = None }
    }
}

/// 画在内存里。`onto` 是先垫着的图（没有就是透明的），`k` 是一点几个像素。太高的一段段画。
pub fn sheet(w: usize, h: usize, k: f64, onto: Option<Pixels>, mut draw: impl FnMut(&mut Canvas)) -> Result<Pixels> {
    let mut out = onto.unwrap_or_else(|| Pixels::new(w, h));
    let step = 4096;
    for top in (0..out.h).step_by(step) {
        let to = (top + step).min(out.h);
        let part = &mut out.data[top * w * 4..to * w * 4];
        with(|t| {
            // SAFETY: 画布的内存由系统管，画完抄出来；开始和收尾成对
            unsafe {
                let bitmap = t.wic.CreateBitmapFromMemory(w as u32, (to - top) as u32, &GUID_WICPixelFormat32bppPBGRA, (w * 4) as u32, part)?;
                let rt = t.d2d.CreateWicBitmapRenderTarget(&bitmap, &D2D1_RENDER_TARGET_PROPERTIES { pixelFormat: FORMAT, dpiX: 96.0, dpiY: 96.0, ..Default::default() })?;
                // 半透明的底上用灰度的字，彩边会难看
                rt.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
                let mut on = Canvas::on(rt.clone())?;
                rt.BeginDraw();
                on.moved(pt(0.0, -(top as f64)), k, |on| draw(on));
                rt.EndDraw(None, None)?;
                bitmap.CopyPixels(std::ptr::null(), (w * 4) as u32, part)
            }
        }).map_err(|e| Problem(format!("{}{}", say("无法生成图片：", "Couldn’t create the image: "), e.message())))?;
    }
    Ok(out)
}
/// 把图裁到 `crop`（点），叠上标注，按原来的像素写出来。没画过东西的地方一个像素都不变。
pub fn render(image: &Pixels, k: f64, crop: Rect, marks: &[Mark]) -> Result<Pixels> {
    let place = rect(0.0, 0.0, image.w as f64 / k, image.h as f64 / k);
    let ground = hidden(image, place, marks);
    let part = crop.times(k).round();
    let base = ground.crop(part).ok_or_else(|| Problem::new("选区不在图片范围内", "The selection is outside the image"))?;
    if marks.iter().all(|m| m.kind == Kind::Mosaic) { return Ok(base) }
    let at = part.cut(image.all());
    sheet(base.w, base.h, k, Some(base), |on| on.moved(pt(-at.x / k, -at.y / k), 1.0, |on| on.marks(marks, &ground, place)))
}
/// 系统能解码的都能开，HEIC 要用户装过解码。
pub fn decode(data: &[u8]) -> Result<Pixels> {
    with(|t| {
        // SAFETY: 数据抄进流里；像素的大小先问过
        unsafe {
            let stream = SHCreateMemStream(Some(data)).ok_or_else(windows::core::Error::empty)?;
            let from = t.wic.CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)?.GetFrame(0)?;
            let plain = WICConvertBitmapSource(&GUID_WICPixelFormat32bppPBGRA, &from)?;
            let (mut w, mut h) = (0, 0);
            plain.GetSize(&mut w, &mut h)?;
            let mut out = Pixels::new(w as usize, h as usize);
            plain.CopyPixels(std::ptr::null(), w * 4, &mut out.data)?;
            Ok(out)
        }
    }).map_err(wrong)
}
/// 系统给的位图。
pub fn from_bitmap(bitmap: HBITMAP) -> Did<Pixels> {
    with(|t| {
        // SAFETY: 位图由叫的人放；大小先问过
        unsafe {
            let from = t.wic.CreateBitmapFromHBITMAP(bitmap, HPALETTE::default(), WICBitmapIgnoreAlpha)?;
            let plain = WICConvertBitmapSource(&GUID_WICPixelFormat32bppPBGRA, &from)?;
            let (mut w, mut h) = (0, 0);
            plain.GetSize(&mut w, &mut h)?;
            let mut out = Pixels::new(w as usize, h as usize);
            plain.CopyPixels(std::ptr::null(), w * 4, &mut out.data)?;
            Ok(out)
        }
    })
}
/// 色号贴成一张色卡：一大块颜色，下面两种写法。两倍大。
pub fn ink_card([r, g, b]: Ink) -> Result<Pixels> {
    sheet(360, 320, 2.0, None, |on| {
        on.clear(WHITE);
        on.fill(rect(0.0, 0.0, 180.0, 110.0), solid([r, g, b]));
        on.text(&format!("#{r:02X}{g:02X}{b:02X}"), pt(12.0, 115.0), 15.0, true, gray(0.0, 1.0));
        on.text(&format!("rgb({r}, {g}, {b})"), pt(12.0, 137.0), 11.0, false, gray(0.4, 1.0));
    })
}
/// 文字排成一张卡片。两倍大。
pub fn word_card(text: &str) -> Result<Pixels> {
    let text: String = text.chars().take(4000).collect();
    let all = layout(&text, 14.0, false, Some(420.0)).map_err(wrong)?.1;
    let (w, h) = (all.w.ceil() + 28.0, all.h.min(2000.0).ceil() + 24.0);
    sheet((w * 2.0) as usize, (h * 2.0) as usize, 2.0, None, |on| {
        on.clear([1.0, 0.97, 0.82, 1.0]);
        on.words(&text, pt(14.0, 12.0), 14.0, false, Some(420.0), gray(0.0, 1.0));
    })
}
/// 第几种颜色，画点用。
pub fn dot(n: usize) -> Color {
    solid(INKS[n])
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 不开窗口，只在内存里画：没有桌面的机器上也能跑。
    #[test]
    fn draws_marks_into_the_picture() {
        super::super::start();
        let image = Pixels::filled(400, 300, [255; 3]);
        let mut hide = Mark::new(Kind::Hide, pt(10.0, 10.0), [0; 3], 3.0);
        hide.points[1] = pt(50.0, 40.0);
        let mut line = Mark::new(Kind::Line, pt(100.0, 100.0), INKS[0], 6.0);
        line.points[1] = pt(180.0, 100.0);
        let out = render(&image, 2.0, rect(0.0, 0.0, 200.0, 150.0), &[hide, line]).unwrap();
        assert_eq!((out.w, out.h, out.rgb(40, 40), out.rgb(280, 200), out.rgb(390, 290)), (400, 300, [0; 3], INKS[0], [255; 3]));
    }
    #[test]
    fn long_pictures_are_drawn_in_pieces() {
        super::super::start();
        let mut mark = Mark::new(Kind::Hide, pt(0.0, 4000.0), INKS[4], 3.0);
        mark.points[1] = pt(10.0, 4200.0);
        let mut ring = Mark::new(Kind::Box, pt(20.0, 4050.0), INKS[0], 6.0);
        ring.points[1] = pt(60.0, 4150.0);
        let out = render(&Pixels::filled(100, 9000, [255; 3]), 1.0, rect(0.0, 0.0, 100.0, 9000.0), &[mark, ring]).unwrap();
        assert_eq!((out.rgb(5, 4090), out.rgb(5, 4100), out.rgb(20, 4096)), (INKS[4], INKS[4], INKS[0]));
    }
    #[test]
    fn words_take_room() {
        super::super::start();
        let one = crate::marks::measure("Hello", 14.0, false);
        assert!(one.w > 10.0 && one.h > 10.0 && word_card("你好\nHello").is_ok());
    }
}
