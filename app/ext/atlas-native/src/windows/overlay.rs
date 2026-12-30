//! 画在所有窗口上面的提示：窗口会落在哪，和选方向的圆环。点不到，也不抢焦点。

use objc2::{MainThreadOnly, rc::Retained};
use objc2_app_kit::{
    NSBackingStoreType, NSBox, NSBoxType, NSColor, NSPanel, NSStatusWindowLevel, NSTitlePosition, NSView, NSWindowCollectionBehavior,
    NSWindowStyleMask,
};
use objc2_foundation::{MainThreadMarker, NSPoint, NSRect, NSSize};

use super::geometry::{DIRECTIONS, Rect};

const NOTHING: NSRect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0));
/// 圆环的直径、圆点离中心多远。
const RING: f64 = 200.0;
const FAR: f64 = 70.0;

fn panel(mtm: MainThreadMarker) -> Retained<NSPanel> {
    let style = NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel;
    let panel = NSPanel::initWithContentRect_styleMask_backing_defer(NSPanel::alloc(mtm), NOTHING, style, NSBackingStoreType::Buffered, false);
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setIgnoresMouseEvents(true);
    panel.setLevel(NSStatusWindowLevel);
    panel.setHidesOnDeactivate(false);
    panel.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary);
    panel
}

fn round(mtm: MainThreadMarker, at: NSRect, corner: f64) -> Retained<NSBox> {
    let shape = NSBox::initWithFrame(NSBox::alloc(mtm), at);
    shape.setBoxType(NSBoxType::Custom);
    shape.setTitlePosition(NSTitlePosition::NoTitle);
    shape.setCornerRadius(corner);
    shape
}

/// 窗口会落在哪的框，很窄的就是一条线。
#[derive(Default)]
pub struct Preview(Option<(Retained<NSPanel>, Retained<NSBox>)>);

impl Preview {
    /// `height` 是主屏的高度，用来换算坐标。`None` 是收起。
    pub fn show(&mut self, mtm: MainThreadMarker, height: f64, at: Option<Rect>) {
        let Some(r) = at else {
            _ = self.0.as_ref().map(|(panel, _)| panel.orderOut(None));
            return;
        };
        let (panel, frame) = self.0.get_or_insert_with(|| {
            let panel = panel(mtm);
            let accent = NSColor::controlAccentColor();
            let frame = round(mtm, NOTHING, 12.0);
            frame.setFillColor(&accent.colorWithAlphaComponent(0.22));
            frame.setBorderColor(&accent.colorWithAlphaComponent(0.8));
            frame.setBorderWidth(2.0);
            panel.setContentView(Some(&frame));
            (panel, frame)
        });
        // 对准正中的线也用它画，只有 2 点宽
        frame.setCornerRadius(12f64.min(r.w / 2.0).min(r.h / 2.0));
        panel.setFrame_display(NSRect::new(NSPoint::new(r.x, height - r.bottom()), NSSize::new(r.w, r.h)), true);
        panel.orderFrontRegardless();
    }
}

/// 八个方向的圆环，选中的那个亮着。
#[derive(Default)]
pub struct Ring(Option<(Retained<NSPanel>, Vec<Retained<NSBox>>)>);

impl Ring {
    pub fn show(&mut self, mtm: MainThreadMarker, height: f64, x: f64, y: f64, chosen: Option<&str>) {
        let (panel, dots) = self.0.get_or_insert_with(|| {
            let panel = panel(mtm);
            let whole = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(RING, RING));
            let content = NSView::initWithFrame(NSView::alloc(mtm), whole);
            let disk = round(mtm, whole, RING / 2.0);
            disk.setFillColor(&NSColor::windowBackgroundColor().colorWithAlphaComponent(0.88));
            disk.setBorderColor(&NSColor::separatorColor());
            disk.setBorderWidth(1.0);
            content.addSubview(&disk);
            let dots = (0..DIRECTIONS.len())
                .map(|i| {
                    let angle = i as f64 * std::f64::consts::FRAC_PI_4;
                    let at = NSPoint::new(RING / 2.0 + angle.cos() * FAR - 11.0, RING / 2.0 + angle.sin() * FAR - 11.0);
                    let dot = round(mtm, NSRect::new(at, NSSize::new(22.0, 22.0)), 11.0);
                    dot.setBorderWidth(0.0);
                    content.addSubview(&dot);
                    dot
                })
                .collect();
            panel.setContentView(Some(&content));
            (panel, dots)
        });
        for (dot, name) in dots.iter().zip(DIRECTIONS) {
            let color = if chosen == Some(name) { NSColor::controlAccentColor() } else { NSColor::tertiaryLabelColor() };
            dot.setFillColor(&color);
        }
        let at = NSPoint::new(x - RING / 2.0, height - y - RING / 2.0);
        panel.setFrame_display(NSRect::new(at, NSSize::new(RING, RING)), true);
        panel.orderFrontRegardless();
    }

    pub fn hide(&self) {
        _ = self.0.as_ref().map(|(panel, _)| panel.orderOut(None));
    }
}
