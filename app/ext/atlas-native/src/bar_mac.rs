//! 工具的图标在 Mac 的菜单栏里怎么画、怎么收点击、滚轮和拖来的文件。内容见 `bar.rs`。

use std::{cell::{Cell, RefCell}, collections::HashMap, path::Path, ptr::NonNull};

use block2::RcBlock;
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained, runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject}, sel};
use objc2_app_kit::{
    NSAccessibility, NSApplication, NSBezierPath, NSColor, NSCompositingOperation, NSDragOperation, NSDraggingDestination, NSDraggingInfo, NSEvent, NSEventMask, NSEventModifierFlags, NSEventPhase, NSEventType, NSFont, NSFontAttributeName, NSForegroundColorAttributeName, NSImage, NSMenu,
    NSMenuItem, NSScreen, NSStatusBar, NSRectFillUsingOperation, NSStatusItem, NSStringDrawing, NSVariableStatusItemLength, NSWindowDelegate,
};
use objc2_foundation::{NSArray, NSData, NSDate, NSDictionary, NSPoint, NSRect, NSSize, NSString, ns_string};
use serde_json::{Value, json};

use super::{Color, Item, Key, Shown, TURNS, Wanted, What};
use crate::{clipboard::board::{FILE, path_in}, tools::emit};

/// 菜单栏里能画多高，和几样东西之间空多少。
const TALL: f64 = 18.0;
const GAP: f64 = 4.0;
/// 曲线一格多宽，量条多宽，圆环多大、多粗。
const STEP: f64 = 2.0;
const METER: f64 = 6.0;
const RING: f64 = 14.0;
const THICK: f64 = 2.5;
/// 彩色图最宽是高的几倍。
const WIDEST: f64 = 12.0;
/// 手抖多少不算拖。
const SLACK: f64 = 6.0;
/// 触控板滚多远算一格。
const NOTCH: f64 = 12.0;

struct Bar {
    wanted: Wanted,
    item: Retained<NSStatusItem>,
    /// 收点击和拖来的文件。按钮和窗口都不留住它，这里留着。
    press: Retained<Press>,
}

impl Drop for Bar {
    fn drop(&mut self) {
        NSStatusBar::systemStatusBar().removeStatusItem(&self.item);
    }
}

thread_local! {
    static BARS: RefCell<HashMap<Key, Bar>> = RefCell::default();
    /// 听滚轮和中键的，有图标要才听。
    static EARS: RefCell<Option<Retained<AnyObject>>> = RefCell::default();
    /// 触控板攒着的，不够一格。
    static ROLLED: Cell<f64> = const { Cell::new(0.0) };
}

define_class!(
    // SAFETY: NSObject 对子类没有要求；没有实现 Drop。
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Key]
    struct Press;

    unsafe impl NSObjectProtocol for Press {}

    impl Press {
        #[unsafe(method(pressed:))]
        fn pressed(&self, _: Option<&AnyObject>) {
            let mtm = self.mtm();
            let event = NSApplication::sharedApplication(mtm).currentEvent();
            let second = event.is_some_and(|e| matches!(e.r#type(), NSEventType::RightMouseUp | NSEventType::RightMouseDown) || e.modifierFlags().contains(NSEventModifierFlags::Control));
            if second {
                self.open_menu(mtm);
            } else if super::shown(self.ivars()).drag && self.drag(mtm) {
                // 拖过了，不算点
            } else if let Some(at) = place(mtm, self.ivars()) {
                self.tell("bar", at);
            }
        }

        #[unsafe(method(picked:))]
        fn picked(&self, item: &NSMenuItem) {
            let id = item.representedObject().and_then(|id| id.downcast::<NSString>().ok());
            if let Some(id) = id {
                self.tell("barItem", json!({ "id": id.to_string() }));
            }
        }
    }

    // 菜单栏图标的窗口是系统给的，收拖来的东西只能靠它的委托
    unsafe impl NSWindowDelegate for Press {}

    unsafe impl NSDraggingDestination for Press {
        #[unsafe(method(draggingEntered:))]
        fn entered(&self, info: &ProtocolObject<dyn NSDraggingInfo>) -> NSDragOperation {
            let fits = !files_of(info).is_empty();
            self.light(fits);
            if fits { NSDragOperation::Copy } else { NSDragOperation::None }
        }

        #[unsafe(method(draggingExited:))]
        fn exited(&self, _: Option<&ProtocolObject<dyn NSDraggingInfo>>) {
            self.light(false);
        }

        #[unsafe(method(performDragOperation:))]
        fn perform(&self, info: &ProtocolObject<dyn NSDraggingInfo>) -> Bool {
            self.light(false);
            let files = files_of(info);
            if files.is_empty() {
                return Bool::NO;
            }
            // 用户亲手拖来的，只把这几个交给它读写
            crate::tools::works::hand(&self.ivars().0, &json!(files));
            self.tell("barDrop", json!({ "files": files, "place": place(self.mtm(), self.ivars()) }));
            Bool::YES
        }
    }
);

fn files_of(info: &ProtocolObject<dyn NSDraggingInfo>) -> Vec<String> {
    let items = info.draggingPasteboard().pasteboardItems();
    items.map(|items| items.iter().filter_map(|item| path_in(&[(FILE.to_owned(), item.dataForType(&NSString::from_str(FILE))?.to_vec())])).collect()).unwrap_or_default()
}

impl Press {
    fn new(mtm: MainThreadMarker, key: &Key) -> Retained<Press> {
        let this = Press::alloc(mtm).set_ivars(key.clone());
        // SAFETY: NSObject 的初始化。
        unsafe { msg_send![super(this), init] }
    }

    fn tell(&self, name: &'static str, what: Value) {
        tell(self.ivars(), name, what);
    }

    /// 拖到上面时亮起来，松手或离开就灭。
    fn light(&self, on: bool) {
        if let Some(button) = BARS.with_borrow(|all| all.get(self.ivars()).map(|bar| bar.item.clone())).and_then(|item| item.button(self.mtm())) {
            button.highlight(on);
        }
    }

    /// 从按下跟到松手。往下拖出一段才算拖，边拖边报拖了多远；没拖是 `false`。
    fn drag(&self, mtm: MainThreadMarker) -> bool {
        let app = NSApplication::sharedApplication(mtm);
        let from = NSEvent::mouseLocation().y;
        let mut dragged = false;
        loop {
            let next = app.nextEventMatchingMask_untilDate_inMode_dequeue(NSEventMask::LeftMouseDragged | NSEventMask::LeftMouseUp, Some(&NSDate::distantFuture()), ns_string!("NSEventTrackingRunLoopMode"), true);
            let down = (from - NSEvent::mouseLocation().y).max(0.0);
            let done = next.is_none_or(|e| e.r#type() == NSEventType::LeftMouseUp);
            dragged |= down > SLACK;
            if dragged {
                self.tell("barDrag", json!({ "down": (down - SLACK).max(0.0), "done": done, "place": done.then(|| place(mtm, self.ivars())).flatten() }));
            }
            if done {
                return dragged;
            }
        }
    }

    fn open_menu(&self, mtm: MainThreadMarker) {
        let Some((status, wanted)) = BARS.with_borrow(|all| all.get(self.ivars()).map(|bar| (bar.item.clone(), bar.wanted.clone()))) else { return };
        let menu = build(mtm, &wanted.items, &wanted.folder, self);
        // 挂上菜单再点一下，位置和高亮都由系统来；用完摘掉，左键才还是开小窗
        status.setMenu(Some(&menu));
        if let Some(button) = status.button(mtm) {
            unsafe { button.performClick(None) };
        }
        status.setMenu(None);
    }
}

/// 是哪个图标的事，跟着一起说。
fn tell(key: &Key, name: &'static str, mut what: Value) {
    what["which"] = json!(key.1);
    emit(&key.0, name, what);
}

/// 滚轮和中键按钮自己不收，在应用里听；只听落在这些图标上的。
fn listen(mtm: MainThreadMarker) {
    let wanted = BARS.with_borrow(|all| all.values().any(|bar| bar.wanted.hears("scroll") || bar.wanted.hears("middle")));
    if wanted == EARS.with_borrow(Option::is_some) {
        return;
    }
    if let Some(ears) = EARS.take() {
        // SAFETY: 是下面那句给的。
        return unsafe { NSEvent::removeMonitor(&ears) };
    }
    let heard = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: 系统给的事件，这期间一直在。
        hear(mtm, unsafe { event.as_ref() });
        event.as_ptr()
    });
    // SAFETY: 原样交回系统给的事件。
    EARS.set(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel | NSEventMask::OtherMouseUp, &heard) });
}
fn hear(mtm: MainThreadMarker, event: &NSEvent) {
    let Some(window) = event.window(mtm) else { return };
    let hit = BARS.with_borrow(|all| all.iter().find(|(_, bar)| bar.item.button(mtm).and_then(|b| b.window()).is_some_and(|w| w == window)).map(|(key, bar)| (key.clone(), bar.wanted.hears("scroll"), bar.wanted.hears("middle"))));
    let Some((key, scroll, middle)) = hit else { return };
    if event.r#type() == NSEventType::OtherMouseUp {
        if middle && event.buttonNumber() == 2 {
            tell(&key, "barMiddle", json!({}));
        }
        return;
    }
    // 松手以后的惯性不算，不然轻轻一拨就滚很远
    if !scroll || !event.momentumPhase().is_empty() {
        return;
    }
    if event.phase().contains(NSEventPhase::Began) {
        ROLLED.set(0.0);
    }
    let up = event.scrollingDeltaY() * if event.isDirectionInvertedFromDevice() { -1.0 } else { 1.0 };
    let (steps, rest) = notches(ROLLED.get(), up, event.hasPreciseScrollingDeltas());
    ROLLED.set(rest);
    if steps != 0 {
        tell(&key, "barScroll", json!({ "steps": steps }));
    }
}
/// 滚了几格，向上为正，和剩下不够一格的。鼠标滚轮动一下至少算一格。
fn notches(kept: f64, up: f64, fine: bool) -> (i64, f64) {
    if !fine {
        return (if up == 0.0 { 0 } else { up.abs().round().clamp(1.0, 5.0).copysign(up) as i64 }, 0.0);
    }
    let all = kept + up;
    let steps = (all / NOTCH).trunc();
    (steps as i64, all - steps * NOTCH)
}

/// 照着排成系统的菜单。
fn build(mtm: MainThreadMarker, items: &[Item], folder: &Path, press: &Press) -> Retained<NSMenu> {
    let menu = NSMenu::new(mtm);
    menu.setAutoenablesItems(false);
    for item in items {
        if item.id.is_empty() && item.items.is_empty() {
            let row = if item.title.is_empty() { NSMenuItem::separatorItem(mtm) } else { NSMenuItem::sectionHeaderWithTitle(&NSString::from_str(&item.title), mtm) };
            menu.addItem(&row);
            continue;
        }
        let (key, held) = item.keys.as_deref().and_then(keys).unwrap_or((String::new(), NSEventModifierFlags::empty()));
        let below = !item.items.is_empty();
        // SAFETY: `picked:` 就在上面，参数对得上。
        let row = unsafe { NSMenuItem::initWithTitle_action_keyEquivalent(NSMenuItem::alloc(mtm), &NSString::from_str(&item.title), (!below).then_some(sel!(picked:)), &NSString::from_str(&key)) };
        row.setKeyEquivalentModifierMask(held);
        if below {
            row.setSubmenu(Some(&build(mtm, &item.items, folder, press)));
        } else {
            unsafe {
                row.setTarget(Some(press));
                row.setRepresentedObject(Some(&NSString::from_str(&item.id)));
            }
        }
        let own = item.image.as_deref().and_then(|image| NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(&super::bytes(folder, image)?)));
        let image = match (&item.symbol, &item.icon) {
            _ if own.is_some() => own.inspect(|image| {
                let NSSize { width, height } = image.size();
                let scale = 18.0 / width.max(height).max(1.0);
                image.setSize(NSSize::new(width * scale, height * scale));
            }),
            (Some(name), _) if !name.is_empty() => NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str(name), None),
            (_, Some(path)) => NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(&path.to_string_lossy())).inspect(|image| {
                image.setSize(NSSize::new(18.0, 18.0)); // 自带的图标四边留了空，这么大才和系统符号一样
                image.setTemplate(true);
            }),
            _ => None,
        };
        row.setImage(image.as_deref());
        // macOS 27 起系统默认把菜单里的图标藏掉，要一项项说明留着
        if row.respondsToSelector(sel!(setPreferredImageVisibility:)) {
            let () = unsafe { msg_send![&row, setPreferredImageVisibility: 1_isize] };
        }
        if let Some(note) = item.note.as_deref().filter(|note| !note.is_empty()) {
            row.setSubtitle(Some(&NSString::from_str(note)));
        }
        row.setState(isize::from(item.on));
        row.setEnabled(!item.off);
        menu.addItem(&row);
    }
    menu
}

/// `ctrl+alt+left` 换成菜单右边写的键。不认识的就不写。
fn keys(all: &str) -> Option<(String, NSEventModifierFlags)> {
    let mut parts = all.split('+').rev();
    let key = parts.next()?;
    let mut held = NSEventModifierFlags::empty();
    for part in parts {
        held |= match part {
            "mod" | "cmd" => NSEventModifierFlags::Command,
            "ctrl" => NSEventModifierFlags::Control,
            "alt" => NSEventModifierFlags::Option,
            "shift" => NSEventModifierFlags::Shift,
            _ => return None,
        };
    }
    let function = key.strip_prefix('f').and_then(|n| n.parse::<u32>().ok()).filter(|n| (1..=24).contains(n));
    let code = match key {
        "up" => 0xF700,
        "down" => 0xF701,
        "left" => 0xF702,
        "right" => 0xF703,
        "home" => 0xF729,
        "end" => 0xF72B,
        "pageup" => 0xF72C,
        "pagedown" => 0xF72D,
        "enter" => 0x0D,
        "tab" => 0x09,
        "space" => 0x20,
        "escape" => 0x1B,
        "backspace" => 0x08,
        "delete" => 0xF728,
        _ if key.chars().count() == 1 => key.chars().next()? as u32,
        _ => 0xF703 + function?,
    };
    Some((char::from_u32(code)?.to_string(), held))
}

/// 图标在哪，和它在的那块屏能用的地方。从主屏左上角算，向下为正。
fn place(mtm: MainThreadMarker, key: &Key) -> Option<Value> {
    let item = BARS.with_borrow(|all| all.get(key).map(|bar| bar.item.clone()))?;
    let window = item.button(mtm)?.window()?;
    let high = NSScreen::screens(mtm).firstObject()?.frame().size.height;
    let flip = |r: NSRect| json!({ "x": r.origin.x, "y": high - r.origin.y - r.size.height, "width": r.size.width, "height": r.size.height });
    Some(json!({ "icon": flip(window.frame()), "screen": flip(window.screen()?.visibleFrame()) }))
}

/// 现在放着哪些。
pub fn placed(_: MainThreadMarker) -> Vec<Key> {
    BARS.with_borrow(|all| all.keys().cloned().collect())
}

pub fn set_all(mtm: MainThreadMarker, wanted: Vec<Wanted>) {
    BARS.with_borrow_mut(|all| all.retain(|key, _| wanted.iter().any(|w| w.key() == *key)));
    for one in wanted {
        let key = one.key();
        if BARS.with_borrow(|all| all.get(&key).is_some_and(|bar| bar.wanted == one)) {
            continue;
        }
        let made = BARS.with_borrow_mut(|all| match all.get_mut(&key) {
            Some(bar) => {
                bar.wanted = one;
                true
            }
            None => make(mtm, one).map(|bar| all.insert(key.clone(), bar)).is_some(),
        });
        if made {
            draw(mtm, &key);
        }
    }
    listen(mtm);
}

fn make(mtm: MainThreadMarker, wanted: Wanted) -> Option<Bar> {
    let item = NSStatusBar::systemStatusBar().statusItemWithLength(NSVariableStatusItemLength);
    let key = wanted.key();
    // 用户拖过的位置，下次还在
    let name = if key.1.is_empty() { format!("atlas-{}", key.0) } else { format!("atlas-{}-{}", key.0, key.1) };
    item.setAutosaveName(Some(&NSString::from_str(&name)));
    let press = Press::new(mtm, &key);
    let button = item.button(mtm)?;
    // SAFETY: `pressed:` 就在上面；目标由 `Bar` 留着。
    unsafe {
        button.setTarget(Some(&press));
        button.setAction(Some(sel!(pressed:)));
    }
    Some(Bar { wanted, item, press: press })
}

pub fn draw(mtm: MainThreadMarker, key: &Key) {
    let Some((item, wanted, press)) = BARS.with_borrow(|all| all.get(key).map(|bar| (bar.item.clone(), bar.wanted.clone(), bar.press.clone()))) else { return };
    let Some(button) = item.button(mtm) else { return };
    let shown = super::shown(key);
    if let Some(window) = button.window() {
        if wanted.hears("drop") {
            window.setDelegate(Some(ProtocolObject::from_ref(&*press)));
            window.registerForDraggedTypes(&NSArray::from_retained_slice(&[NSString::from_str(FILE)]));
        } else {
            window.unregisterDraggedTypes();
        }
    }
    // 能拖的从按下就要跟
    button.sendActionOn(if shown.drag { NSEventMask::LeftMouseDown } else { NSEventMask::LeftMouseUp } | NSEventMask::RightMouseUp);
    button.setImage(Some(&picture(&shown, wanted.icon.as_deref(), &wanted.folder, super::turn())));
    let tip = NSString::from_str(if shown.tip.is_empty() { &wanted.name } else { &shown.tip });
    button.setToolTip(Some(&tip));
    button.setAccessibilityLabel(Some(&tip));
}

/// 量好位置的一样东西。
enum Piece {
    /// 后面的是彩色的，不上色。
    Image(Retained<NSImage>, bool),
    Text(Vec<Retained<NSString>>, f64),
    Graph(Vec<f64>),
    Meter(f64),
    Ring(f64),
    /// 转到第几步。
    Busy(u32),
}

fn shade(color: Color) -> Retained<NSColor> {
    match color {
        Color::Exact([r, g, b]) => NSColor::colorWithSRGBRed_green_blue_alpha(f64::from(r) / 255.0, f64::from(g) / 255.0, f64::from(b) / 255.0, 1.0),
        Color::Red => NSColor::systemRedColor(),
        Color::Orange => NSColor::systemOrangeColor(),
        Color::Yellow => NSColor::systemYellowColor(),
        Color::Green => NSColor::systemGreenColor(),
        Color::Blue => NSColor::systemBlueColor(),
        Color::Purple => NSColor::systemPurpleColor(),
        Color::Gray => NSColor::systemGrayColor(),
    }
}

fn text_style(size: f64, color: &NSColor) -> Retained<NSDictionary<NSString, AnyObject>> {
    let font = NSFont::monospacedDigitSystemFontOfSize_weight(size, if size < 10.0 { 0.23 } else { 0.0 });
    // SAFETY: 两个名字是系统给的常量。
    let keys = unsafe { [NSFontAttributeName, NSForegroundColorAttributeName] };
    NSDictionary::from_slices::<NSString>(&keys, &[font.as_ref(), color.as_ref()])
}

fn width(text: &NSString, size: f64) -> f64 {
    unsafe { text.sizeWithAttributes(Some(&text_style(size, &NSColor::blackColor()))) }.width.ceil()
}

/// 全部拼成一张图。系统照菜单栏的深浅上色；有别的颜色的自己上。
pub fn picture(shown: &Shown, icon: Option<&Path>, folder: &Path, turn: u32) -> Retained<NSImage> {
    let file = |path: &Path| NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(&path.to_string_lossy()));
    let load = |image: &str| NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(&super::bytes(folder, image)?));
    let mut pieces: Vec<(Piece, f64, Option<Color>)> = shown.parts.iter().filter_map(|part| Some(match &part.what {
        What::Symbol(name) => sized(NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str(name), None)?, 15.0, false),
        What::Icon(image) => sized(load(image)?, TALL, false),
        What::Image(image) => sized(load(image)?, TALL, true),
        What::Text(text) => {
            let text = NSString::from_str(text);
            let wide = width(&text, 13.0);
            (Piece::Text(vec![text], 13.0), wide)
        }
        What::Lines(lines) => {
            let lines: Vec<_> = lines.iter().map(|line| NSString::from_str(line)).collect();
            let wide = lines.iter().map(|line| width(line, 9.0)).fold(0.0, f64::max);
            (Piece::Text(lines, 9.0), wide)
        }
        What::Graph(all) => (Piece::Graph(all.clone()), all.len() as f64 * STEP),
        What::Meter(v) => (Piece::Meter(*v), METER),
        What::Ring(v) => (Piece::Ring(*v), RING),
    }).map(|(piece, wide)| {
        let least = match &piece {
            Piece::Text(_, size) if !part.wide.is_empty() => width(&NSString::from_str(&part.wide), *size),
            _ => 0.0,
        };
        (piece, wide.max(least), if part.alert || shown.alert { Some(Color::Red) } else { part.color })
    })).collect();
    if pieces.is_empty() {
        let own = icon.and_then(file).or_else(|| NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str("app"), None));
        pieces.extend(own.map(|image| sized(image, TALL, false)).map(|(piece, wide)| (piece, wide, shown.alert.then_some(Color::Red))));
    }
    if shown.busy {
        // 占图标的地方，宽度不变，旁边的不跟着挪
        let red = shown.alert.then_some(Color::Red);
        match pieces.first_mut() {
            Some(first) if matches!(first.0, Piece::Image(..)) => *first = (Piece::Busy(turn), first.1.max(RING), red),
            _ => pieces.insert(0, (Piece::Busy(turn), RING, red)),
        }
    }
    let wide = pieces.iter().map(|(_, wide, _)| wide).sum::<f64>() + GAP * pieces.len().saturating_sub(1) as f64;
    let painted = pieces.iter().any(|(piece, _, color)| color.is_some() || matches!(piece, Piece::Image(_, true)));
    // 有颜色的就不是系统上色的图了，别的要自己跟着菜单栏的深浅
    let plain = if painted { NSColor::labelColor() } else { NSColor::blackColor() };
    let paint = RcBlock::new(move |_: NSRect| -> Bool {
        let mut x = 0.0;
        for (piece, wide, color) in &pieces {
            let ink = color.map_or_else(|| plain.clone(), shade);
            ink.set();
            put(piece, x, *wide, &ink);
            if let (true, Piece::Image(_, false)) = (painted, piece) {
                NSRectFillUsingOperation(NSRect::new(NSPoint::new(x, 0.0), NSSize::new(*wide, TALL)), NSCompositingOperation::SourceAtop);
            }
            x += wide + GAP;
        }
        Bool::YES
    });
    let image = NSImage::imageWithSize_flipped_drawingHandler(NSSize::new(wide.max(1.0), TALL), false, &paint);
    image.setTemplate(!painted);
    image
}

/// 等比放进 `most` 高的格子。
fn sized(image: Retained<NSImage>, most: f64, colored: bool) -> (Piece, f64) {
    let NSSize { width, height } = image.size();
    // 线条图标大小要差不多，宽的压一压；彩色图可以是横条，只按高算
    let side = if colored { height.max(width / WIDEST) } else { height.max(width * 0.8) };
    let scale = if height > 0.0 { most.min(TALL) / side } else { 1.0 };
    let size = NSSize::new((width * scale).round().max(1.0), (height * scale).round().max(1.0));
    image.setSize(size);
    (Piece::Image(image, colored), size.width)
}

fn fill(x: f64, y: f64, wide: f64, tall: f64) {
    let round = (wide.min(tall) / 2.0).min(1.5);
    NSBezierPath::bezierPathWithRoundedRect_xRadius_yRadius(NSRect::new(NSPoint::new(x, y), NSSize::new(wide, tall)), round, round).fill();
}

/// 圆环的一段，从 `from` 顺时针走 `part` 圈，正上方是 0。
fn arc(x: f64, wide: f64, from: f64, part: f64) {
    let line = NSBezierPath::bezierPath();
    let start = 90.0 - from * 360.0;
    line.appendBezierPathWithArcWithCenter_radius_startAngle_endAngle_clockwise(NSPoint::new(x + wide / 2.0, TALL / 2.0), (RING - THICK) / 2.0, start, start - part * 360.0, true);
    line.setLineWidth(THICK);
    line.stroke();
}

fn put(piece: &Piece, x: f64, wide: f64, ink: &NSColor) {
    match piece {
        Piece::Image(image, _) => {
            let NSSize { width, height } = image.size();
            image.drawInRect(NSRect::new(NSPoint::new(x, ((TALL - height) / 2.0).round()), NSSize::new(width, height)));
        }
        Piece::Text(lines, size) => {
            let style = text_style(*size, ink);
            for (i, line) in lines.iter().enumerate() {
                let NSSize { width, height } = unsafe { line.sizeWithAttributes(Some(&style)) };
                // 靠右对齐，数字变长变短不跳；两行时上下各一半
                let y = if lines.len() == 1 { (TALL - height) / 2.0 } else { TALL / 2.0 * (1 - i) as f64 + (TALL / 2.0 - height) / 2.0 };
                let x = x + (wide - width).max(0.0);
                unsafe { line.drawAtPoint_withAttributes(NSPoint::new(x, y), Some(&style)) };
            }
        }
        Piece::Graph(all) => {
            for (i, v) in all.iter().enumerate() {
                fill(x + i as f64 * STEP, 2.0, STEP - 0.5, (v * (TALL - 4.0)).max(1.0));
            }
        }
        Piece::Meter(v) => {
            ink.colorWithAlphaComponent(0.3).set();
            fill(x, 2.0, wide, TALL - 4.0);
            ink.set();
            fill(x, 2.0, wide, (v * (TALL - 4.0)).max(1.0));
        }
        Piece::Ring(_) | Piece::Busy(_) => {
            ink.colorWithAlphaComponent(0.3).set();
            arc(x, wide, 0.0, 0.9999); // 整整一圈系统会当成什么都没有
            ink.set();
            match piece {
                Piece::Ring(v) if *v > 0.0 => arc(x, wide, 0.0, v.min(0.9999)),
                Piece::Busy(at) => arc(x, wide, f64::from(*at) / f64::from(TURNS), 0.28),
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 官方工具菜单里的每一项都有图标，名字也没写错。没写的用命令自己的，见 `bar.ts`。
    #[test]
    fn every_official_menu_item_has_an_icon() {
        use crate::tools::manifest::{Entry, Manifest, MenuItem};
        fn walk(tool: &str, all: &[Entry]) {
            for one in all {
                let Entry::Item(item) = one else { continue };
                let MenuItem { symbol, icon, items, command, id, .. } = &**item;
                if !symbol.is_empty() {
                    assert!(NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str(symbol), None).is_some(), "{tool}: 没有 {symbol}");
                }
                assert!(!symbol.is_empty() || !icon.is_empty() || !command.is_empty() || (id.is_empty() && items.is_empty()), "{tool}: {item:?}");
                walk(tool, items);
            }
        }
        let tools = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools");
        let mut seen = 0;
        for folder in std::fs::read_dir(tools).unwrap().flatten().map(|one| one.path()) {
            let Ok(text) = std::fs::read_to_string(folder.join("atlas.json")) else { continue };
            let manifest: Manifest = serde_json::from_str(&text).unwrap();
            let Some(bar) = manifest.menu_bar else { continue };
            assert!(bar.icon.is_some_and(|icon| folder.join(icon).is_file()), "{} 要有自己的菜单栏图标", manifest.id);
            walk(&manifest.id, &bar.menu);
            seen += 1;
        }
        assert!(seen > 6);
    }

    #[test]
    fn writes_the_keys_like_a_menu() {
        assert_eq!(keys("ctrl+alt+left"), Some(("\u{F702}".into(), NSEventModifierFlags::Control | NSEventModifierFlags::Option)));
        assert_eq!(keys("mod+shift+2"), Some(("2".into(), NSEventModifierFlags::Command | NSEventModifierFlags::Shift)));
        assert_eq!(keys("f5").unwrap().0, "\u{F708}");
        assert_eq!(keys("hyper+x"), None);
    }

    #[test]
    fn draws_wider_for_more() {
        let of = |parts: Value| picture(&serde_json::from_value(json!({ "parts": parts })).unwrap(), None, Path::new("/"), 0);
        let one = of(json!([{ "text": "12%" }]));
        let two = of(json!([{ "text": "12%" }, { "graph": [0.1, 0.9] }]));
        assert_eq!(two.size().width, one.size().width + GAP + 2.0 * STEP);
        assert_eq!(two.size().height, TALL);
        assert!(two.isTemplate());
        // 留好了地方，数字长了宽度不变
        assert_eq!(of(json!([{ "text": "9%", "wide": "100%" }])).size(), of(json!([{ "text": "100%", "wide": "100%" }])).size());
        assert!(!of(json!([{ "text": "9%" }, { "meter": 1, "alert": true }])).isTemplate());
        assert!(!of(json!([{ "text": "9%", "color": "green" }])).isTemplate());
        assert_eq!(of(json!([{ "ring": 0.5 }])).size().width, RING);
    }

    #[test]
    fn busy_takes_the_place_of_the_icon() {
        let of = |busy: bool, parts: Value| picture(&serde_json::from_value(json!({ "parts": parts, "busy": busy })).unwrap(), None, Path::new("/"), 3).size().width;
        assert_eq!(of(true, json!([{ "symbol": "timer" }, { "text": "3" }])), of(false, json!([{ "symbol": "timer" }, { "text": "3" }])));
        assert_eq!(of(true, json!([{ "text": "3" }])), of(false, json!([{ "text": "3" }])) + RING + GAP);
    }

    #[test]
    fn counts_the_notches() {
        assert_eq!(notches(0.0, 0.1, false), (1, 0.0));
        assert_eq!(notches(0.0, -3.0, false), (-3, 0.0));
        assert_eq!(notches(0.0, 7.0, true), (0, 7.0));
        assert_eq!(notches(7.0, 7.0, true), (1, 2.0));
        assert_eq!(notches(0.0, -25.0, true), (-2, -1.0));
    }
}
