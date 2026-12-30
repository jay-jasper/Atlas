//! Mac 的系统剪贴板，和图片的大小、格式。Windows 的在 `win/board.rs`。

use objc2::{AnyThread, msg_send, rc::{Retained, autoreleasepool}, runtime::{NSObjectProtocol, ProtocolObject}, sel};
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSDeviceRGBColorSpace, NSGraphicsContext, NSImage, NSPasteboard, NSPasteboardItem,
};
use objc2_foundation::{NSArray, NSData, NSDictionary, NSPoint, NSRect, NSSize, NSString, NSURL};

use super::{LIMIT, Marks, OURS, PRIVATE, REMOTE, Snapshot, TRANSIENT};

fn board() -> Retained<NSPasteboard> {
    NSPasteboard::generalPasteboard()
}

pub fn path_of(url: &str) -> Option<String> {
    NSURL::URLWithString(&NSString::from_str(url))?.path().map(|p| p.to_string())
}

/// 做完就放掉系统给的临时对象。一直开着的线程没有这一层，复制过的图会全留在内存里。
pub fn pooled<T>(f: impl FnOnce() -> T) -> T {
    autoreleasepool(|_| f())
}

pub fn url_of(path: &std::path::Path) -> String {
    NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy())).absoluteString().map(|url| url.to_string()).unwrap_or_default()
}

/// 每变一次加一。
pub fn count() -> isize {
    board().changeCount()
}

pub fn marks() -> Marks {
    let types: Vec<String> = board().types().map(|all| all.iter().map(|t| t.to_string()).collect()).unwrap_or_default();
    let has = |name: &str| types.iter().any(|t| t == name);
    Marks { private: PRIVATE.iter().any(|t| has(t)), ours: has(OURS), remote: has(REMOTE) }
}

/// 读出全部格式。太大就返回大小。
pub fn read() -> Result<Snapshot, usize> {
    autoreleasepool(|_| {
        let mut size = 0;
        let mut items = vec![];
        for item in board().pasteboardItems().into_iter().flatten() {
            let mut formats = vec![];
            for kind in item.types() {
                let Some(data) = item.dataForType(&kind) else { continue };
                size += data.len();
                if size > LIMIT {
                    return Err(size);
                }
                formats.push((kind.to_string(), data.to_vec()));
            }
            if !formats.is_empty() {
                items.push(formats);
            }
        }
        Ok(Snapshot(items))
    })
}

/// 换掉剪贴板的内容，返回写完以后的计数。`transient` 是临时借用，别的剪贴板软件也不会记。
pub fn write(snapshot: &Snapshot, transient: bool) -> isize {
    autoreleasepool(|_| {
        let items: Vec<_> = snapshot
            .0
            .iter()
            .enumerate()
            .map(|(i, formats)| {
                let item = NSPasteboardItem::new();
                for (kind, data) in formats {
                    item.setData_forType(&NSData::with_bytes(data), &NSString::from_str(kind));
                }
                if i == 0 {
                    item.setData_forType(&NSData::new(), &NSString::from_str(OURS));
                    if transient {
                        item.setData_forType(&NSData::new(), &NSString::from_str(TRANSIENT));
                    }
                }
                ProtocolObject::from_retained(item)
            })
            .collect();
        let board = board();
        board.clearContents();
        if !items.is_empty() {
            board.writeObjects(&NSArray::from_retained_slice(&items));
        }
        board.changeCount()
    })
}

/// 系统让不让读：`ok`、`ask` 每次都问、`blocked` 不让。
pub fn access() -> &'static str {
    let board = NSPasteboard::generalPasteboard();
    // macOS 15.4 才有
    if !board.respondsToSelector(sel!(accessBehavior)) {
        return "ok";
    }
    let behavior: isize = unsafe { msg_send![&board, accessBehavior] };
    match behavior {
        1 => "ask",
        3 => "blocked",
        _ => "ok",
    }
}

/// 图片的宽和高，单位是像素。
pub fn pixels(data: &[u8]) -> Option<(isize, isize)> {
    let image = NSBitmapImageRep::imageRepWithData(&NSData::with_bytes(data))?;
    Some((image.pixelsWide(), image.pixelsHigh()))
}

/// 原样换成 PNG。
pub fn png(data: &[u8]) -> Option<Vec<u8>> {
    let image = NSBitmapImageRep::imageRepWithData(&NSData::with_bytes(data))?;
    let png = unsafe { image.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(png.to_vec())
}

/// 缩小到最长边不超过 `side` 的 PNG。
pub fn thumbnail(data: &[u8], side: f64) -> Option<Vec<u8>> {
    autoreleasepool(|_| {
        let (w, h) = pixels(data)?;
        let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(data))?;
        let scale = (side / w.max(h) as f64).min(1.0);
        draw(&image, (w as f64 * scale).round().max(1.0), (h as f64 * scale).round().max(1.0))
    })
}

/// 按像素大小画成 PNG。
pub fn draw(image: &NSImage, w: f64, h: f64) -> Option<Vec<u8>> {
    // SAFETY: 不传像素缓冲区，由系统分配。
    let bitmap = unsafe {
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(), std::ptr::null_mut(), w as isize, h as isize, 8, 4, true, false, NSDeviceRGBColorSpace, 0, 0,
        )
    }?;
    let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)?;
    NSGraphicsContext::saveGraphicsState_class();
    NSGraphicsContext::setCurrentContext(Some(&context));
    image.drawInRect(NSRect::new(NSPoint::ZERO, NSSize::new(w, h)));
    context.flushGraphics();
    NSGraphicsContext::restoreGraphicsState_class();
    let png = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(png.to_vec())
}
