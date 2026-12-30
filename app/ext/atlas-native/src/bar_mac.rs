//! 每个工具自己的菜单栏图标。放哪些由界面定，画什么由工具给，点了告诉界面。
//! NSH 的 `Tray` 整个程序只有一个，留给 Atlas 自己。

use std::{cell::RefCell, collections::HashMap, path::{Path, PathBuf}};

use block2::RcBlock;
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained, runtime::{AnyObject, Bool, NSObject, NSObjectProtocol}, sel};
use objc2_app_kit::{
    NSAccessibility, NSApplication, NSBezierPath, NSColor, NSCompositingOperation, NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSFont, NSFontAttributeName, NSForegroundColorAttributeName, NSImage, NSMenu,
    NSMenuItem, NSScreen, NSStatusBar, NSRectFillUsingOperation, NSStatusItem, NSStringDrawing, NSVariableStatusItemLength,
};
use objc2_foundation::{NSDate, NSDictionary, NSPoint, NSRect, NSSize, NSString, ns_string};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::tools::emit;

/// 菜单栏里能画多高，和几样东西之间空多少。
const TALL: f64 = 18.0;
const GAP: f64 = 4.0;
/// 曲线一格多宽，最多几格；量条多宽。
const STEP: f64 = 2.0;
const MOST: usize = 24;
const METER: f64 = 6.0;
/// 手抖多少不算拖。
const SLACK: f64 = 6.0;
/// 文字最长几个字，一共最多几样。
const LONG: usize = 24;
const PARTS: usize = 6;

/// 图标里的一样东西，从左到右排。
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Part {
    #[serde(flatten)]
    pub what: What,
    /// 只把这一样画成红的。
    #[serde(default)]
    pub alert: bool,
    /// 文字最宽会是什么，照它留地方，数字变长时左边的图标不动。
    #[serde(default)]
    pub wide: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    /// 系统符号的名字。
    Symbol(String),
    /// 包里的图标，白色线条。
    Icon(String),
    Text(String),
    /// 上下两行小字，例如上传和下载。
    Lines([String; 2]),
    /// 一条曲线，每格 0 到 1，新的在右边；给几格就画几格宽。
    Graph(Vec<f64>),
    /// 一根竖着的量条，0 到 1。
    Meter(f64),
}

/// 工具给的内容。没给就只有图标。
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Shown {
    pub parts: Vec<Part>,
    /// 鼠标停着时、读屏软件念的。
    pub tip: String,
    /// 要用户马上看一眼，整个画成红的。
    pub alert: bool,
    /// 按住往下拖有用，见 `drag`。
    pub drag: bool,
}

/// 右键菜单里的一项，界面已经挑好、截好了。
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Item {
    /// 空的点不了：有 `items` 是子菜单，有字是小标题，什么都没有是分隔线。
    pub id: String,
    pub title: String,
    pub note: Option<String>,
    pub symbol: Option<String>,
    /// 包里的图标，完整的位置。
    pub icon: Option<PathBuf>,
    /// 现在的快捷键，例如 `ctrl+alt+left`。只是写给人看，菜单开着时按才算。
    pub keys: Option<String>,
    pub on: bool,
    pub off: bool,
    pub items: Vec<Item>,
}

/// 界面要放的一个图标。
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Wanted {
    pub tool: String,
    /// 工具没给内容时画的图标，和它的包在哪。
    pub icon: Option<PathBuf>,
    pub folder: PathBuf,
    pub name: String,
    pub items: Vec<Item>,
}

/// 只留放得下的。
pub fn tidy(mut shown: Shown) -> Shown {
    shown.parts.truncate(PARTS);
    let short = |text: &str| text.chars().take(LONG).collect::<String>();
    let part = |v: f64| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
    for one in &mut shown.parts {
        one.wide = short(&one.wide);
        match &mut one.what {
            What::Text(text) => *text = short(text),
            What::Lines(lines) => lines.iter_mut().for_each(|line| *line = short(line)),
            What::Graph(all) => *all = all[all.len().saturating_sub(MOST)..].iter().map(|v| part(*v)).collect(),
            What::Meter(v) => *v = part(*v),
            What::Symbol(_) | What::Icon(_) => {}
        }
    }
    // 不能指到包外面去
    shown.parts.retain(|one| !matches!(&one.what, What::Icon(path) if !crate::tools::manifest::is_inside(path)));
    shown.tip = shown.tip.chars().take(200).collect();
    shown
}

struct Bar {
    wanted: Wanted,
    item: Retained<NSStatusItem>,
    /// 按钮不留住它，这里留着。
    _press: Retained<Press>,
}

impl Drop for Bar {
    fn drop(&mut self) {
        NSStatusBar::systemStatusBar().removeStatusItem(&self.item);
    }
}

thread_local! {
    static BARS: RefCell<HashMap<String, Bar>> = RefCell::default();
    static SHOWN: RefCell<HashMap<String, Shown>> = RefCell::default();
}

define_class!(
    // SAFETY: NSObject 对子类没有要求；没有实现 Drop。
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = String]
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
            } else if SHOWN.with_borrow(|all| all.get(self.ivars()).is_some_and(|shown| shown.drag)) && self.drag(mtm) {
                // 拖过了，不算点
            } else if let Some(at) = place(mtm, self.ivars()) {
                emit(self.ivars(), "bar", at);
            }
        }

        #[unsafe(method(picked:))]
        fn picked(&self, item: &NSMenuItem) {
            let id = item.representedObject().and_then(|id| id.downcast::<NSString>().ok());
            if let Some(id) = id {
                emit(self.ivars(), "barItem", json!({ "id": id.to_string() }));
            }
        }
    }
);

impl Press {
    fn new(mtm: MainThreadMarker, tool: &str) -> Retained<Press> {
        let this = Press::alloc(mtm).set_ivars(tool.to_owned());
        // SAFETY: NSObject 的初始化。
        unsafe { msg_send![super(this), init] }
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
                emit(self.ivars(), "barDrag", json!({ "down": (down - SLACK).max(0.0), "done": done, "place": done.then(|| place(mtm, self.ivars())).flatten() }));
            }
            if done {
                return dragged;
            }
        }
    }

    fn open_menu(&self, mtm: MainThreadMarker) {
        let tool = self.ivars();
        let Some((status, items)) = BARS.with_borrow(|all| all.get(tool).map(|bar| (bar.item.clone(), bar.wanted.items.clone()))) else { return };
        let menu = build(mtm, &items, self);
        // 挂上菜单再点一下，位置和高亮都由系统来；用完摘掉，左键才还是开小窗
        status.setMenu(Some(&menu));
        if let Some(button) = status.button(mtm) {
            unsafe { button.performClick(None) };
        }
        status.setMenu(None);
    }
}

/// 照着排成系统的菜单。
fn build(mtm: MainThreadMarker, items: &[Item], press: &Press) -> Retained<NSMenu> {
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
            row.setSubmenu(Some(&build(mtm, &item.items, press)));
        } else {
            unsafe {
                row.setTarget(Some(press));
                row.setRepresentedObject(Some(&NSString::from_str(&item.id)));
            }
        }
        let image = match (&item.symbol, &item.icon) {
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
fn place(mtm: MainThreadMarker, tool: &str) -> Option<Value> {
    let item = BARS.with_borrow(|all| all.get(tool).map(|bar| bar.item.clone()))?;
    let window = item.button(mtm)?.window()?;
    let high = NSScreen::screens(mtm).firstObject()?.frame().size.height;
    let flip = |r: NSRect| json!({ "x": r.origin.x, "y": high - r.origin.y - r.size.height, "width": r.size.width, "height": r.size.height });
    Some(json!({ "icon": flip(window.frame()), "screen": flip(window.screen()?.visibleFrame()) }))
}

/// 要放的就是这些，多的拿掉。
pub fn set_all(mtm: MainThreadMarker, wanted: Vec<Wanted>) {
    BARS.with_borrow_mut(|all| all.retain(|tool, _| wanted.iter().any(|w| w.tool == *tool)));
    for one in wanted {
        let same = BARS.with_borrow(|all| all.get(&one.tool).is_some_and(|bar| bar.wanted == one));
        if same {
            continue;
        }
        let tool = one.tool.clone();
        let made = BARS.with_borrow_mut(|all| match all.get_mut(&tool) {
            Some(bar) => {
                bar.wanted = one;
                true
            }
            None => make(mtm, one).map(|bar| all.insert(tool.clone(), bar)).is_some(),
        });
        if made {
            draw(mtm, &tool);
        }
    }
}

fn make(mtm: MainThreadMarker, wanted: Wanted) -> Option<Bar> {
    let item = NSStatusBar::systemStatusBar().statusItemWithLength(NSVariableStatusItemLength);
    // 用户拖过的位置，下次还在
    item.setAutosaveName(Some(&NSString::from_str(&format!("atlas-{}", wanted.tool))));
    let press = Press::new(mtm, &wanted.tool);
    let button = item.button(mtm)?;
    // SAFETY: `pressed:` 就在上面；目标由 `Bar` 留着。
    unsafe {
        button.setTarget(Some(&press));
        button.setAction(Some(sel!(pressed:)));
    }
    Some(Bar { wanted, item, _press: press })
}

/// 工具给了新内容；空的是工具停了，回到只有图标。
pub fn set(mtm: MainThreadMarker, tool: &str, shown: Option<Shown>) {
    let same = SHOWN.with_borrow_mut(|all| match shown {
        Some(shown) => all.insert(tool.to_owned(), shown.clone()).is_some_and(|old| old == shown),
        None => all.remove(tool).is_none(),
    });
    if !same {
        draw(mtm, tool);
    }
}

fn draw(mtm: MainThreadMarker, tool: &str) {
    let Some((item, wanted)) = BARS.with_borrow(|all| all.get(tool).map(|bar| (bar.item.clone(), bar.wanted.clone()))) else { return };
    let Some(button) = item.button(mtm) else { return };
    let shown = SHOWN.with_borrow(|all| all.get(tool).cloned()).unwrap_or_default();
    // 能拖的从按下就要跟
    button.sendActionOn(if shown.drag { NSEventMask::LeftMouseDown } else { NSEventMask::LeftMouseUp } | NSEventMask::RightMouseUp);
    button.setImage(Some(&picture(&shown, wanted.icon.as_deref(), &wanted.folder)));
    let tip = NSString::from_str(if shown.tip.is_empty() { &wanted.name } else { &shown.tip });
    button.setToolTip(Some(&tip));
    button.setAccessibilityLabel(Some(&tip));
}

/// 量好位置的一样东西。
enum Piece {
    Image(Retained<NSImage>),
    Text(Vec<Retained<NSString>>, f64),
    Graph(Vec<f64>),
    Meter(f64),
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

/// 全部拼成一张图。系统照菜单栏的深浅上色；`alert` 的自己上红色。
pub fn picture(shown: &Shown, icon: Option<&Path>, folder: &Path) -> Retained<NSImage> {
    let file = |path: &Path| NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(&path.to_string_lossy()));
    let mut pieces: Vec<(Piece, f64, bool)> = shown.parts.iter().filter_map(|part| Some(match &part.what {
        What::Symbol(name) => sized(NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str(name), None)?, 15.0),
        What::Icon(path) => sized(file(&folder.join(path))?, TALL),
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
    }).map(|(piece, wide)| {
        let least = match &piece {
            Piece::Text(_, size) if !part.wide.is_empty() => width(&NSString::from_str(&part.wide), *size),
            _ => 0.0,
        };
        (piece, wide.max(least), part.alert)
    })).collect();
    if pieces.is_empty() {
        let own = icon.and_then(file).or_else(|| NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str("app"), None));
        pieces.extend(own.map(|image| sized(image, TALL)).map(|(piece, wide)| (piece, wide, false)));
    }
    let wide = pieces.iter().map(|(_, wide, _)| wide).sum::<f64>() + GAP * pieces.len().saturating_sub(1) as f64;
    let all = shown.alert;
    let alert = all || pieces.iter().any(|(.., alert)| *alert);
    // 有红的就不是系统上色的图了，别的要自己跟着菜单栏的深浅
    let plain = if alert { NSColor::labelColor() } else { NSColor::blackColor() };
    let paint = RcBlock::new(move |_: NSRect| -> Bool {
        let mut x = 0.0;
        for (piece, wide, red) in &pieces {
            let red = all || *red;
            let ink = if red { NSColor::systemRedColor() } else { plain.clone() };
            ink.set();
            put(piece, x, *wide, &ink);
            if let (true, Piece::Image(_)) = (alert, piece) {
                NSRectFillUsingOperation(NSRect::new(NSPoint::new(x, 0.0), NSSize::new(*wide, TALL)), NSCompositingOperation::SourceAtop);
            }
            x += wide + GAP;
        }
        Bool::YES
    });
    let image = NSImage::imageWithSize_flipped_drawingHandler(NSSize::new(wide.max(1.0), TALL), false, &paint);
    image.setTemplate(!alert);
    image
}

/// 等比放进 `most` 高的格子。
fn sized(image: Retained<NSImage>, most: f64) -> (Piece, f64) {
    let NSSize { width, height } = image.size();
    let scale = if height > 0.0 { most.min(TALL) / height.max(width * 0.8) } else { 1.0 };
    let size = NSSize::new((width * scale).round().max(1.0), (height * scale).round().max(1.0));
    image.setSize(size);
    (Piece::Image(image), size.width)
}

fn fill(x: f64, y: f64, wide: f64, tall: f64) {
    let round = (wide.min(tall) / 2.0).min(1.5);
    NSBezierPath::bezierPathWithRoundedRect_xRadius_yRadius(NSRect::new(NSPoint::new(x, y), NSSize::new(wide, tall)), round, round).fill();
}

fn put(piece: &Piece, x: f64, wide: f64, ink: &NSColor) {
    match piece {
        Piece::Image(image) => {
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
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_what_fits() {
        let given: Shown = serde_json::from_value(json!({
            "parts": [{ "graph": (0..40).map(|i| i as f64).collect::<Vec<_>>() }, { "icon": "../secret.svg" }, { "text": "很".repeat(60) }, { "meter": -3 }, { "lines": ["1K", "2K"] }],
        })).unwrap();
        let shown = tidy(given);
        assert_eq!(shown.parts.len(), 4); // 包外面的图标不要
        assert!(matches!(&shown.parts[0].what, What::Graph(all) if all.len() == MOST && all.iter().all(|v| *v == 1.0)));
        assert!(matches!(&shown.parts[1].what, What::Text(text) if text.chars().count() == LONG));
        assert_eq!(shown.parts[2].what, What::Meter(0.0));
    }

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
        let of = |parts: Value| picture(&serde_json::from_value(json!({ "parts": parts })).unwrap(), None, Path::new("/"));
        let one = of(json!([{ "text": "12%" }]));
        let two = of(json!([{ "text": "12%" }, { "graph": [0.1, 0.9] }]));
        assert_eq!(two.size().width, one.size().width + GAP + 2.0 * STEP);
        assert_eq!(two.size().height, TALL);
        assert!(two.isTemplate());
        // 留好了地方，数字长了宽度不变
        assert_eq!(of(json!([{ "text": "9%", "wide": "100%" }])).size(), of(json!([{ "text": "100%", "wide": "100%" }])).size());
        assert!(!of(json!([{ "text": "9%" }, { "meter": 1, "alert": true }])).isTemplate());
    }
}
