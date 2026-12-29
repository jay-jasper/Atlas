//! 图标和图片。Mac 上用系统的画图，格式、颜色、方向都和别的应用里看到的一样。

use objc2::{AnyThread, rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSDeviceRGBColorSpace, NSGraphicsContext, NSImage, NSWorkspace};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{NSDictionary, NSString};

fn png(bitmap: &NSBitmapImageRep) -> Option<Vec<u8>> {
    // SAFETY: 没有传选项，不会类型不对
    unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::<NSString, AnyObject>::new()) }.map(|data| data.to_vec())
}
/// 应用或文件在访达里的图标，直接给界面显示。
pub fn icons(paths: &[&std::path::Path], side: u32) -> Vec<Option<String>> {
    paths.iter().map(|path| icon(path, side)).collect()
}
fn icon(path: &std::path::Path, side: u32) -> Option<String> {
    objc2::rc::autoreleasepool(|_| {
        let image = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path.to_str()?));
        let pixels = isize::try_from(side).ok()?;
        // SAFETY: 没给内存，让它自己开
        let bitmap = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(), std::ptr::null_mut(), pixels, pixels, 8, 4, true, false, NSDeviceRGBColorSpace, 0, 0,
            )
        }?;
        NSGraphicsContext::saveGraphicsState_class();
        NSGraphicsContext::setCurrentContext(NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap).as_deref());
        let (side, whole) = (f64::from(side), image.size());
        let scale = (side / whole.width.max(1.0)).min(side / whole.height.max(1.0));
        let size = CGSize::new(whole.width * scale, whole.height * scale);
        image.drawInRect(CGRect::new(CGPoint::new((side - size.width) / 2.0, (side - size.height) / 2.0), size));
        NSGraphicsContext::restoreGraphicsState_class();
        Some(format!("data:image/png;base64,{}", crate::base64(&png(&bitmap)?)))
    })
}
/// 用编号找应用装在哪。
pub fn app(id: &str) -> Option<std::path::PathBuf> {
    NSWorkspace::sharedWorkspace().URLForApplicationWithBundleIdentifier(&NSString::from_str(id))?.path().map(|path| path.to_string().into())
}
/// 图片重画成 PNG，长边最多 `longest`，只缩不放。原来的拍摄地点这些都不带。打不开就是 `None`。
pub fn redraw(path: &str, longest: u32) -> Option<Vec<u8>> {
    use objc2_core_graphics::{CGBitmapContextCreate, CGBitmapContextCreateImage, CGColorSpace, CGContext, CGImage, CGImageAlphaInfo, CGInterpolationQuality, kCGColorSpaceSRGB};
    objc2::rc::autoreleasepool(|_| {
        let image: Retained<NSImage> = NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(path))?;
        // SAFETY: 三样都没给
        let whole = unsafe { image.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None) }?;
        let (width, height) = (CGImage::width(Some(&whole)) as f64, CGImage::height(Some(&whole)) as f64);
        let scale = (f64::from(longest) / width.max(height)).min(1.0);
        let size = CGSize::new((width * scale).round(), (height * scale).round());
        // SAFETY: `kCGColorSpaceSRGB` 是系统里的常量
        let space = CGColorSpace::with_name(Some(unsafe { kCGColorSpaceSRGB }))?;
        // SAFETY: 没给内存，让它自己开
        let canvas = unsafe { CGBitmapContextCreate(std::ptr::null_mut(), size.width as usize, size.height as usize, 8, 0, Some(&space), CGImageAlphaInfo::PremultipliedLast.0) }?;
        CGContext::set_interpolation_quality(Some(&canvas), CGInterpolationQuality::High);
        CGContext::draw_image(Some(&canvas), CGRect::new(CGPoint::ZERO, size), Some(&whole));
        png(&NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &*CGBitmapContextCreateImage(Some(&canvas))?))
    })
}
