//! 替用户按键、看输入法，Mac 上的写法。Windows 的在 `win/typing.rs`。

use std::{ffi::c_void, ptr::NonNull, thread::sleep, time::{Duration, Instant}};

use dispatch2::DispatchQueue;
use objc2::runtime::AnyObject;
use objc2_app_kit::{NSApplication, NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};
use objc2_core_foundation::{CFArray, CFBoolean, CFRetained, CFString, CFType};
use objc2_core_graphics::{CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation, CGSessionCopyCurrentDictionary};
use objc2_foundation::{MainThreadMarker, NSDictionary, NSNumber, NSString};
use unicode_segmentation::UnicodeSegmentation;

/// Atlas 自己发的按键带上它，自己的监听会跳过。
pub const OURS: i64 = 0xA71A5;
/// shortcut: 按键位置，不看键盘布局；Dvorak 这类布局要换成按布局查。
pub const V: u16 = 9;
const C: u16 = 8;
const DELETE: u16 = 51;
const LEFT: u16 = 123;
fn press(code: u16, flags: CGEventFlags) {
    let source = CGEventSource::new(CGEventSourceStateID::Private);
    for down in [true, false] {
        let Some(event) = CGEvent::new_keyboard_event(source.as_deref(), code, down) else { return };
        CGEvent::set_flags(Some(&event), flags);
        CGEvent::set_integer_value_field(Some(&event), CGEventField::EventSourceUserData, OURS);
        CGEvent::post(CGEventTapLocation::HIDEventTap, Some(&event));
    }
}

/// 等 Atlas 自己的窗口都让出键盘。面板收起要一点时间。
/// 从 Atlas 的普通窗口里粘贴时，回到它下面的那个应用。面板不抢焦点，不用管。
pub fn step_back() {
    let ours = std::process::id() as i32;
    let workspace = NSWorkspace::sharedWorkspace();
    if workspace.frontmostApplication().is_none_or(|app| app.processIdentifier() != ours) {
        return;
    }
    let Some(pid) = crate::windows::ax::listed().into_iter().map(|w| w.pid).find(|pid| *pid != ours) else { return };
    let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) else { return };
    app.activateWithOptions(NSApplicationActivationOptions::empty());
    // 等它真的到前面，不然会贴回自己
    let start = Instant::now();
    while !app.isActive() && start.elapsed() < Duration::from_millis(800) {
        sleep(Duration::from_millis(15));
    }
}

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

/// 删掉光标前面几个字。
pub fn delete(count: usize) {
    for _ in 0..count {
        press(DELETE, CGEventFlags::empty());
    }
    sleep(Duration::from_millis(30 + count as u64 * 10));
}

/// 像键盘一样打出来。一次最多 20 个单位，这是系统的限制。
pub fn write(text: &str) {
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

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    fn IsSecureEventInputEnabled() -> u8;
    fn TISCopyCurrentKeyboardInputSource() -> Option<NonNull<CFType>>;
    fn TISCopyCurrentASCIICapableKeyboardLayoutInputSource() -> Option<NonNull<CFType>>;
    fn TISSelectInputSource(source: &CFType) -> i32;
    fn TISCreateInputSourceList(filter: *const c_void, all: u8) -> Option<NonNull<CFArray>>;
    static kTISPropertyInputSourceID: &'static CFString;
    static kTISPropertyLocalizedName: &'static CFString;
    static kTISPropertyInputSourceCategory: &'static CFString;
    static kTISCategoryKeyboardInputSource: &'static CFString;
    static kTISPropertyInputSourceIsSelectCapable: &'static CFString;
    fn TISGetInputSourceProperty(source: &CFType, key: &CFString) -> *const CFType;
    static kTISPropertyBundleID: &'static CFString;
    static kTISPropertyInputSourceType: &'static CFString;
    static kTISTypeKeyboardLayout: &'static CFString;
}

/// 现在按着哪些修饰键；0 是一个都没按。
pub fn modifiers() -> u32 {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags as Flags};
    (NSEvent::modifierFlags_class() & (Flags::Command | Flags::Shift | Flags::Option | Flags::Control)).bits() as u32
}

/// 替用户按一次粘贴。
pub fn press_paste() {
    press(V, CGEventFlags::MaskCommand);
}

/// 光标往回退几个字。
pub fn left(count: usize) {
    for _ in 0..count {
        press(LEFT, CGEventFlags::empty());
    }
}

/// 替用户按一次复制。
pub fn copy() {
    press(C, CGEventFlags::MaskCommand);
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

/// 现在能选的，和它的编号。只能在主线程上叫。
fn sources() -> Vec<(String, String, CFRetained<CFType>)> {
    let Some(list) = (unsafe { TISCreateInputSourceList(std::ptr::null(), 0) }) else { return vec![] };
    let list: CFRetained<CFArray<CFType>> = unsafe { CFRetained::cast_unchecked(CFRetained::from_raw(list)) };
    let text = |source: &CFType, key| unsafe { TISGetInputSourceProperty(source, key).as_ref() }.and_then(|v| v.downcast_ref::<CFString>()).map(ToString::to_string);
    list.iter()
        .filter_map(|source| unsafe {
            let able = TISGetInputSourceProperty(&source, kTISPropertyInputSourceIsSelectCapable).as_ref().and_then(|v| v.downcast_ref::<CFBoolean>()).is_some_and(CFBoolean::as_bool);
            (able && text(&source, kTISPropertyInputSourceCategory)? == kTISCategoryKeyboardInputSource.to_string())
                .then_some((text(&source, kTISPropertyInputSourceID)?, text(&source, kTISPropertyLocalizedName)?, source))
        })
        .collect()
}
pub fn keyboards() -> Vec<Vec<String>> {
    let mut found = vec![];
    DispatchQueue::main().exec_sync(|| found = sources().into_iter().map(|(id, name, _)| vec![id, name]).collect());
    found
}

/// 打开面板时换输入法，`english` 是英文键盘；关上时换回来。只能在主线程上叫，所以排过去做。
pub fn switch(to: Option<String>) {
    thread_local!(static BEFORE: std::cell::RefCell<Option<CFRetained<CFType>>> = const { std::cell::RefCell::new(None) });
    DispatchQueue::main().exec_async(move || {
        let Some(to) = to else {
            if let Some(before) = BEFORE.take() {
                unsafe { TISSelectInputSource(&before) };
            }
            return;
        };
        let (Some(now), Some(english)) = (unsafe { (TISCopyCurrentKeyboardInputSource(), TISCopyCurrentASCIICapableKeyboardLayoutInputSource()) }) else { return };
        let (now, english) = unsafe { (CFRetained::from_raw(now), CFRetained::from_raw(english)) };
        let wanted = if to == "english" { Some(english) } else { sources().into_iter().find(|s| s.0 == to).map(|s| s.2) };
        let Some(wanted) = wanted else { return }; // 选过的输入法后来删了
        BEFORE.with_borrow_mut(|before| _ = before.get_or_insert(now));
        unsafe { TISSelectInputSource(&wanted) };
    });
}
