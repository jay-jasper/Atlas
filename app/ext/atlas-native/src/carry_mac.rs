//! 把 Atlas 自己的图标拖出去，放进系统设置的权限列表。NSH 的拖动只在应用里面，拖给别的应用要用系统的。

use std::cell::RefCell;

use objc2::{AnyThread, MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained, runtime::{NSObject, NSObjectProtocol, ProtocolObject}};
use objc2_app_kit::{
    NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource, NSEvent, NSEventModifierFlags, NSEventType, NSWindow, NSWorkspace,
};
use objc2_foundation::{NSArray, NSBundle, NSPoint, NSRect, NSSize};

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
