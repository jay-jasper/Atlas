//! 把文字或任何内容放进用户正在用的应用。

use std::{ptr::NonNull, thread::sleep, time::{Duration, Instant}};

use dispatch2::DispatchQueue;
use objc2::runtime::AnyObject;
use objc2_app_kit::{NSApplication, NSRunningApplication};
use objc2_core_foundation::{CFRetained, CFString, CFType};
use objc2_core_graphics::{CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation, CGSessionCopyCurrentDictionary};
use objc2_foundation::{MainThreadMarker, NSDictionary, NSNumber, NSString};
use unicode_segmentation::UnicodeSegmentation;

use crate::clipboard::board::{self, Snapshot};

/// Atlas 自己发的按键带上它，自己的监听会跳过。
pub const OURS: i64 = 0xA71A5;
/// shortcut: 按键位置，不看键盘布局；Dvorak 这类布局要换成按布局查。
pub const V: u16 = 9;
const DELETE: u16 = 51;
const LEFT: u16 = 123;
/// 多短算短。
const SHORT: usize = 100;
const MOST_STEPS: usize = 5000;
/// [实测] 从按下 `⌘V` 起至少等这么久，慢的应用才取完内容。
const TAKEN: Duration = Duration::from_millis(400);

pub fn press(code: u16, flags: CGEventFlags) {
    let source = CGEventSource::new(CGEventSourceStateID::Private);
    for down in [true, false] {
        let Some(event) = CGEvent::new_keyboard_event(source.as_deref(), code, down) else { return };
        CGEvent::set_flags(Some(&event), flags);
        CGEvent::set_integer_value_field(Some(&event), CGEventField::EventSourceUserData, OURS);
        CGEvent::post(CGEventTapLocation::HIDEventTap, Some(&event));
    }
}

/// 等 Atlas 自己的窗口都让出键盘。面板收起要一点时间。
pub fn wait_until_away() {
    let start = Instant::now();
    loop {
        let mut away = true;
        DispatchQueue::main().exec_sync(|| {
            away = MainThreadMarker::new().is_none_or(|mtm| NSApplication::sharedApplication(mtm).keyWindow().is_none());
        });
        if away || start.elapsed() > Duration::from_millis(800) {
            break;
        }
        sleep(Duration::from_millis(15));
    }
    sleep(Duration::from_millis(40));
}

/// 光标后面有几个字，也就是要往回退几步。`cursor` 是 JavaScript 里的位置。
pub fn after_cursor(text: &str, cursor: Option<usize>) -> usize {
    let Some(cursor) = cursor else { return 0 };
    let units: Vec<u16> = text.encode_utf16().skip(cursor).collect();
    String::from_utf16_lossy(&units).graphemes(true).count()
}

/// 删掉光标前面几个字。
pub fn delete(count: usize) {
    for _ in 0..count {
        press(DELETE, CGEventFlags::empty());
    }
    sleep(Duration::from_millis(30 + count as u64 * 10));
}

/// 像键盘一样打出来。一次最多 20 个单位，这是系统的限制。
fn write(text: &str) {
    let source = CGEventSource::new(CGEventSourceStateID::Private);
    let (mut part, mut parts) = (vec![], vec![]);
    for c in text.graphemes(true) {
        let units: Vec<u16> = c.encode_utf16().collect();
        if part.len() + units.len() > 20 {
            parts.push(std::mem::take(&mut part));
        }
        part.extend(units);
    }
    parts.push(part);
    for part in parts {
        for down in [true, false] {
            let Some(event) = CGEvent::new_keyboard_event(source.as_deref(), 0, down) else { return };
            CGEvent::set_flags(Some(&event), CGEventFlags::empty());
            unsafe { CGEvent::keyboard_set_unicode_string(Some(&event), part.len() as _, part.as_ptr()) };
            CGEvent::set_integer_value_field(Some(&event), CGEventField::EventSourceUserData, OURS);
            CGEvent::post(CGEventTapLocation::HIDEventTap, Some(&event));
        }
        sleep(Duration::from_millis(8));
    }
}

/// 短的一行文字。输入法开着时不能打，它会把字接过去，所以仍然粘贴。
fn short(content: &Snapshot) -> Option<String> {
    let text = content.plain().filter(|_| !content.is_rich() && content.files().is_empty())?;
    (text.encode_utf16().count() <= SHORT && !text.contains(char::is_control) && keyboard().layout).then_some(text)
}

/// 按一次 `⌘V`，等对方取完内容。
pub fn paste() {
    press(V, CGEventFlags::MaskCommand);
    sleep(TAKEN);
}

/// 放进用户正在用的应用，再把光标往回退 `back` 个字。`restore` 是借用剪贴板，用完放回原来的内容。
pub fn insert(content: &Snapshot, restore: bool, back: usize) {
    wait_until_away();
    if let Some(text) = restore.then(|| short(content)).flatten() {
        write(&text);
    } else {
        let before = restore.then(board::read);
        let written = board::write(content, restore);
        press(V, CGEventFlags::MaskCommand);
        if restore || back > 0 {
            sleep(TAKEN);
        }
        // 这会儿用户又复制了别的，就不能盖掉。原来的内容太大读不出来，或者系统不让读，也只能不还原
        if let (Some(Ok(before)), true) = (before.filter(|b| b.as_ref().is_ok_and(|b| !b.0.is_empty())), board::count() == written) {
            board::write(&before, false);
        }
    }
    for _ in 0..back.min(MOST_STEPS) {
        press(LEFT, CGEventFlags::empty());
    }
}

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    fn IsSecureEventInputEnabled() -> u8;
    fn TISCopyCurrentKeyboardInputSource() -> Option<NonNull<CFType>>;
    fn TISCopyCurrentASCIICapableKeyboardLayoutInputSource() -> Option<NonNull<CFType>>;
    fn TISSelectInputSource(source: &CFType) -> i32;
    fn TISGetInputSourceProperty(source: &CFType, key: &CFString) -> *const CFType;
    static kTISPropertyBundleID: &'static CFString;
    static kTISPropertyInputSourceType: &'static CFString;
    static kTISTypeKeyboardLayout: &'static CFString;
}

/// 有应用打开了安全输入，谁都收不到按键。
pub fn secure() -> bool {
    unsafe { IsSecureEventInputEnabled() != 0 }
}

/// 打开安全输入的应用叫什么；没打开就是 `None`。
pub fn secure_holder() -> Option<String> {
    if !secure() {
        return None;
    }
    let session = CGSessionCopyCurrentDictionary();
    let pid = session.as_ref().and_then(|s| {
        let s: &NSDictionary<NSString, AnyObject> = unsafe { &*CFRetained::as_ptr(s).as_ptr().cast() };
        s.objectForKey(&NSString::from_str("kCGSSessionSecureInputPID"))?.downcast::<NSNumber>().ok()
    });
    let app = pid.and_then(|pid| NSRunningApplication::runningApplicationWithProcessIdentifier(pid.intValue()));
    Some(app.and_then(|a| a.localizedName()).map(|n| n.to_string()).unwrap_or_default())
}

#[derive(Default)]
pub struct Keyboard {
    /// 按键会进 Atlas 自己的窗口。
    pub ours: bool,
    /// 是键盘布局，不是输入法。
    pub layout: bool,
    /// 输入法是哪个应用。
    pub input_method: String,
}

/// 现在的键盘。这几个系统函数只能在主线程上叫。
pub fn keyboard() -> Keyboard {
    let mut found = Keyboard::default();
    DispatchQueue::main().exec_sync(|| {
        found.ours = MainThreadMarker::new().is_some_and(|mtm| NSApplication::sharedApplication(mtm).keyWindow().is_some());
        let Some(source) = (unsafe { TISCopyCurrentKeyboardInputSource() }) else { return };
        let source = unsafe { CFRetained::from_raw(source) };
        let read = |key: &CFString| unsafe {
            TISGetInputSourceProperty(&source, key).as_ref().and_then(|v| v.downcast_ref::<CFString>()).map(ToString::to_string)
        };
        unsafe {
            found.layout = read(kTISPropertyInputSourceType) == Some(kTISTypeKeyboardLayout.to_string());
            found.input_method = read(kTISPropertyBundleID).unwrap_or_default();
        }
    });
    found
}

/// 收着键盘的窗口先收起再放回来，就不再收了。
pub fn release_keyboard() {
    DispatchQueue::main().exec_async(|| {
        let window = MainThreadMarker::new().and_then(|mtm| NSApplication::sharedApplication(mtm).keyWindow());
        if let Some(window) = window {
            window.orderOut(None);
            window.orderFrontRegardless();
        }
    });
}

/// 打开面板时换成英文键盘，关上时换回来。只能在主线程上叫，所以排过去做。
pub fn english(on: bool) {
    thread_local!(static BEFORE: std::cell::RefCell<Option<CFRetained<CFType>>> = const { std::cell::RefCell::new(None) });
    DispatchQueue::main().exec_async(move || {
        if !on {
            if let Some(before) = BEFORE.take() {
                unsafe { TISSelectInputSource(&before) };
            }
            return;
        }
        let (Some(now), Some(english)) = (unsafe { (TISCopyCurrentKeyboardInputSource(), TISCopyCurrentASCIICapableKeyboardLayoutInputSource()) }) else { return };
        let (now, english) = unsafe { (CFRetained::from_raw(now), CFRetained::from_raw(english)) };
        BEFORE.with_borrow_mut(|before| _ = before.get_or_insert(now));
        unsafe { TISSelectInputSource(&english) };
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn counts_what_is_after_the_cursor() {
        assert_eq!(super::after_cursor("你好👨‍👩‍👧ab", Some(2)), 3);
        assert_eq!(super::after_cursor("你好", Some(9)), 0);
        assert_eq!(super::after_cursor("你好", None), 0);
    }
}
