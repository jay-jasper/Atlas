//! 把字画成一张透明的图：水印，和换掉图上的字。用系统的 Direct2D 和 DirectWrite，中文、表情会自己换到有那个字的字体。

use image::{Rgba, RgbaImage, imageops};
use windows::{
    Win32::Graphics::{
        Direct2D::{Common::{D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT}, D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT, D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_RENDER_TARGET_PROPERTIES, D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE, D2D1CreateFactory, ID2D1Factory},
        DirectWrite::*,
        Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM,
        Imaging::{GUID_WICPixelFormat32bppPBGRA, GUID_WICPixelFormat32bppRGBA, WICBitmapCacheOnLoad, WICConvertBitmapSource},
    },
    core::{Result, w},
};
use windows::Win32::Graphics::Imaging::IWICImagingFactory;

use super::{image::factory, image_rules::over};

pub struct Pen {
    canvas: ID2D1Factory,
    words: IDWriteFactory,
    wic: IWICImagingFactory,
}
impl Pen {
    pub fn new() -> Result<Self> {
        // SAFETY: 叫它以前都开了 `Com`；只在这一条线程上用
        unsafe { Ok(Self { canvas: D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?, words: DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?, wic: factory()? }) }
    }
    /// 排好的字，和占多宽多高。
    fn set(&self, text: &str, size: f32, weight: DWRITE_FONT_WEIGHT, width: f32) -> Result<(IDWriteTextLayout, f32, f32)> {
        let text: Vec<u16> = text.encode_utf16().collect();
        // SAFETY: 字和格式都活到排完
        unsafe {
            let format = self.words.CreateTextFormat(w!("Segoe UI"), None, weight, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, size, w!("zh-cn"))?;
            let layout = self.words.CreateTextLayout(&text, &format, width, 100_000.0)?;
            let mut about = DWRITE_TEXT_METRICS::default();
            layout.GetMetrics(&mut about)?;
            Ok((layout, about.widthIncludingTrailingWhitespace, about.height))
        }
    }
    fn paint(&self, layout: &IDWriteTextLayout, [r, g, b]: [u8; 3], (width, height): (u32, u32), at: f32) -> Result<RgbaImage> {
        let about = D2D1_RENDER_TARGET_PROPERTIES { pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED }, dpiX: 96.0, dpiY: 96.0, ..Default::default() };
        let mut image = RgbaImage::new(width, height);
        // SAFETY: 画完、关掉以后才读；缓冲区每点四个字节
        unsafe {
            let bitmap = self.wic.CreateBitmap(width, height, &GUID_WICPixelFormat32bppPBGRA, WICBitmapCacheOnLoad)?;
            let target = self.canvas.CreateWicBitmapRenderTarget(&bitmap, &about)?;
            let ink = target.CreateSolidColorBrush(&D2D1_COLOR_F { r: f32::from(r) / 255.0, g: f32::from(g) / 255.0, b: f32::from(b) / 255.0, a: 1.0 }, None)?;
            target.BeginDraw();
            target.Clear(None);
            target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            target.DrawTextLayout(windows_numerics::Vector2 { X: at, Y: at }, layout, &ink, D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT);
            target.EndDraw(None, None)?;
            WICConvertBitmapSource(&GUID_WICPixelFormat32bppRGBA, &bitmap)?.CopyPixels(std::ptr::null(), width * 4, &mut image)?;
        }
        Ok(image)
    }
    /// 一行水印，正好 `wide` 那么宽，后面有一圈淡淡的影子，浅色的图上也看得见。
    pub fn mark(&self, text: &str, wide: f32, color: [u8; 3]) -> Result<RgbaImage> {
        const ENDLESS: f32 = 1_000_000.0;
        let one = self.set(text, 100.0, DWRITE_FONT_WEIGHT_SEMI_BOLD, ENDLESS)?.1.max(1.0);
        let (layout, width, height) = self.set(text, 100.0 * wide / one, DWRITE_FONT_WEIGHT_SEMI_BOLD, ENDLESS)?;
        let soft = (wide * 0.005).max(1.0);
        let edge = (soft * 3.0).ceil();
        let words = self.paint(&layout, color, ((width + edge * 2.0).ceil() as u32, (height + edge * 2.0).ceil() as u32), edge)?;
        let shade = RgbaImage::from_fn(words.width(), words.height(), |x, y| Rgba([0, 0, 0, words.get_pixel(x, y).0[3]]));
        let mut whole = imageops::fast_blur(&shade, soft);
        for (under, top) in whole.pixels_mut().zip(words.pixels()) {
            under.0 = [0, 0, 0, (f32::from(under.0[3]) * 0.6) as u8];
            over(under, top.0.map(f32::from), 1.0);
        }
        Ok(whole)
    }
    /// 写在这么大的框里。字号从 `size` 开始往小试，直到放得下。
    pub fn fitted(&self, text: &str, (width, height): (u32, u32), mut size: f32, color: [u8; 3]) -> Result<RgbaImage> {
        loop {
            let (layout, _, tall) = self.set(text, size.max(1.0), DWRITE_FONT_WEIGHT_NORMAL, width as f32)?;
            if tall <= height as f32 + 1.0 || size <= 6.0 {
                return self.paint(&layout, color, (width, height), 0.0);
            }
            size *= 0.93;
        }
    }
}
