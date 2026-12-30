//! 往别的应用里拖：Atlas 自己的图标（放进系统设置的权限列表），和剪贴板里的一条。NSH 的拖动只在应用里面，拖给别的应用要用系统的。

use std::{cell::{Cell, RefCell}, ptr::NonNull};

use block2::RcBlock;
use objc2::{AnyThread, MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained, runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject}};
use objc2_app_kit::{
    NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource, NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSImage, NSPasteboardItem, NSWindow, NSWorkspace,
};
use objc2_foundation::{NSArray, NSBundle, NSData, NSPoint, NSRect, NSSize, NSString};

use crate::clipboard::board::{Snapshot, path_in};

/// 跟着指针走的图标多大。
const SIZE: f64 = 72.0;

define_class!(
    // SAFETY: NSObject 对子类没有要求；没有实现 Drop。
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    struct Source;

    unsafe impl NSObjectProtocol for Source {}

    unsafe impl NSDraggingSource for Source {
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn allowed(&self, _: &NSDraggingSession, _: NSDraggingContext) -> NSDragOperation {
            // 只给看，不让对方移走应用
            NSDragOperation::Copy | NSDragOperation::Link | NSDragOperation::Generic
        }
    }
);

thread_local! {
    /// 拖的时候要一直在。
    static SOURCE: RefCell<Option<Retained<Source>>> = const { RefCell::new(None) };
    /// 正等着指针出窗口。
    static WAITING: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
}

/// 用户正按着图标时调用。已经松手了就什么都不做。
pub fn app(mtm: MainThreadMarker) -> Option<()> {
    if NSEvent::pressedMouseButtons() & 1 == 0 {
        return None;
    }
    let at = NSEvent::mouseLocation();
    let inside = |r: NSRect| at.x >= r.origin.x && at.x < r.origin.x + r.size.width && at.y >= r.origin.y && at.y < r.origin.y + r.size.height;
    let windows: Retained<NSArray<NSWindow>> = unsafe { msg_send![&*NSApplication::sharedApplication(mtm), orderedWindows] };
    let window = windows.iter().find(|w| w.isVisible() && inside(w.frame()))?;
    let view = window.contentView()?;
    let point = window.convertPointFromScreen(at);
    let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
        NSEventType::LeftMouseDragged, point, NSEventModifierFlags::empty(), 0.0, window.windowNumber(), None, 0, 1, 1.0,
    )?;
    let bundle = NSBundle::mainBundle();
    let icon = NSWorkspace::sharedWorkspace().iconForFile(&bundle.bundlePath());
    icon.setSize(NSSize::new(SIZE, SIZE));
    let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), ProtocolObject::from_ref(&*bundle.bundleURL()));
    let point = view.convertPoint_fromView(point, None);
    let frame = NSRect::new(NSPoint::new(point.x - SIZE / 2.0, point.y - SIZE / 2.0), NSSize::new(SIZE, SIZE));
    // SAFETY: 内容是 NSImage，系统认得。
    unsafe { item.setDraggingFrame_contents(frame, Some(&icon)) };
    let source: Retained<Source> = unsafe { msg_send![Source::alloc(mtm), init] };
    view.beginDraggingSessionWithItems_event_source(&NSArray::from_retained_slice(&[item]), &event, ProtocolObject::from_ref(&*source));
    SOURCE.set(Some(source));
    Some(())
}

fn inside(at: NSPoint, r: NSRect) -> bool {
    at.x >= r.origin.x && at.x < r.origin.x + r.size.width && at.y >= r.origin.y && at.y < r.origin.y + r.size.height
}

fn stop_waiting() {
    if let Some(old) = WAITING.take() {
        // SAFETY: 是下面加监听时系统给的那一个。
        unsafe { NSEvent::removeMonitor(&old) };
    }
}

/// 在监听自己里面用：等这一次说完再去掉，不然正在跑的这段先没了。
fn done_waiting() {
    crate::tools::runner::on_main(|_| stop_waiting());
}

/// 用户按着一条记录时调用。指针还在窗口里，归界面自己拖（放进分组、排顺序）；一出窗口就换成系统的拖动。松手了就算了。
/// `read` 到真要拖出去时才读内容，平常点一下不用读。
pub fn out(mtm: MainThreadMarker, read: impl FnOnce() -> Option<Snapshot> + 'static) {
    stop_waiting();
    if NSEvent::pressedMouseButtons() & 1 == 0 {
        return;
    }
    let read = Cell::new(Some(read));
    let watch = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: 系统给的事件，这一次调用里一直在。
        let now = unsafe { event.as_ref() };
        let Some(window) = now.window(mtm).filter(|_| now.r#type() == NSEventType::LeftMouseDragged) else {
            done_waiting();
            return event.as_ptr();
        };
        if inside(NSEvent::mouseLocation(), window.frame()) {
            return event.as_ptr();
        }
        let content = read.take().and_then(|read| read());
        done_waiting();
        let end = content.and_then(|content| {
            begin(mtm, &window, now, &content)?;
            // 界面自己的那次拖动到此为止：告诉它在窗口外面松了手，放不到任何东西上
            NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                NSEventType::LeftMouseUp, now.locationInWindow(), NSEventModifierFlags::empty(), now.timestamp(), window.windowNumber(), None, 0, 1, 0.0,
            )
        });
        end.map_or(event.as_ptr(), Retained::autorelease_return)
    });
    // SAFETY: 返回的是系统给的事件，或者刚做好的一个。
    WAITING.set(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::LeftMouseDragged | NSEventMask::LeftMouseUp, &watch) });
}

fn begin(mtm: MainThreadMarker, window: &NSWindow, event: &NSEvent, content: &Snapshot) -> Option<()> {
    let view = window.contentView()?;
    let at = view.convertPoint_fromView(event.locationInWindow(), None);
    let things: Vec<_> = content.0.iter().enumerate().map(|(n, formats)| {
        let item = NSPasteboardItem::new();
        for (kind, data) in formats {
            item.setData_forType(&NSData::with_bytes(data), &NSString::from_str(kind));
        }
        let icon = path_in(formats).map_or_else(
            #[allow(deprecated)]
            || NSWorkspace::sharedWorkspace().iconForFileType(&NSString::from_str("txt")),
            |path| -> Retained<NSImage> { NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(&path)) },
        );
        icon.setSize(NSSize::new(SIZE, SIZE));
        let thing = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), ProtocolObject::from_ref(&*item));
        let shift = n.min(4) as f64 * 6.0;
        let frame = NSRect::new(NSPoint::new(at.x - SIZE / 2.0 + shift, at.y - SIZE / 2.0 - shift), NSSize::new(SIZE, SIZE));
        // SAFETY: 内容是 NSImage，系统认得。
        unsafe { thing.setDraggingFrame_contents(frame, Some(&icon)) };
        thing
    }).collect();
    if things.is_empty() {
        return None;
    }
    let source: Retained<Source> = unsafe { msg_send![Source::alloc(mtm), init] };
    view.beginDraggingSessionWithItems_event_source(&NSArray::from_retained_slice(&things), event, ProtocolObject::from_ref(&*source));
    SOURCE.set(Some(source));
    Some(())
}
