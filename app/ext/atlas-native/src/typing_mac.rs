//! 替用户按键、看输入法，Mac 上的写法。Windows 的在 `win/typing.rs`。

use std::{ffi::c_void, ptr::{NonNull, null}, sync::{Once, atomic::{AtomicU16, Ordering}}, thread::sleep, time::{Duration, Instant}};

use dispatch2::DispatchQueue;
use objc2::runtime::AnyObject;
use objc2_app_kit::{NSApplication, NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};
use objc2_core_foundation::{CFArray, CFBoolean, CFData, CFDictionary, CFNotificationCenter, CFNotificationName, CFNotificationSuspensionBehavior, CFRetained, CFString, CFType};
use objc2_core_graphics::{CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation, CGSessionCopyCurrentDictionary};
use objc2_foundation::{MainThreadMarker, NSDictionary, NSNumber, NSString};
use unicode_segmentation::UnicodeSegmentation;

use crate::guard::guard;

/// Atlas 自己发的按键带上它，自己的监听会跳过。
pub const OURS: i64 = 0xA71A5;
/// `V`、`C` 在美式键盘上的位置，查不到布局时用。别的布局不一定在这，见 `key_now`。
const US_V: u16 = 9;
const US_C: u16 = 8;
const DELETE: u16 = 51;
const LEFT: u16 = 123;

/// 现在的布局上按哪个键是 `⌘V`。
static V: AtomicU16 = AtomicU16::new(US_V);
/// 记着的，收按键的那条线不能等主线程。叫过一次 `keyboard()` 以后跟着布局变。
pub fn v() -> u16 {
    V.load(Ordering::Relaxed)
}

fn press(code: u16, flags: CGEventFlags) {
    let source = CGEventSource::new(CGEventSourceStateID::Private);
    for down in [true, false] {
        let Some(event) = CGEvent::new_keyboard_event(source.as_deref(), code, down) else { return };
        CGEvent::set_flags(Some(&event), flags);
        CGEvent::set_integer_value_field(Some(&event), CGEventField::EventSourceUserData, OURS);
        CGEvent::post(CGEventTapLocation::HIDEventTap, Some(&event));
    }
}

/// 最前面的是哪个应用，Atlas 自己也算。
pub fn front() -> Option<i32> {
    NSWorkspace::sharedWorkspace().frontmostApplication().map(|app| app.processIdentifier())
}

/// 从 Atlas 的普通窗口里粘贴时，回到它下面的那个应用。面板不抢焦点，不用管。返回要放进哪个应用。
pub fn step_back() -> Option<i32> {
    let ours = std::process::id() as i32;
    let now = front();
    if now != Some(ours) {
        return now;
    }
    let pid = crate::windows::ax::listed().into_iter().map(|w| w.pid).find(|pid| *pid != ours)?;
    let app = NSRunningApplication::runningApplicationWithProcessIdentifier(pid)?;
    app.activateWithOptions(NSApplicationActivationOptions::empty());
    // 等它真的到前面，不然会贴回自己
    let start = Instant::now();
    while !app.isActive() && start.elapsed() < Duration::from_millis(800) {
        sleep(Duration::from_millis(15));
    }
    Some(pid)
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
    fn TISCopyCurrentKeyboardLayoutInputSource() -> Option<NonNull<CFType>>;
    fn LMGetKbdType() -> u8;
    fn UCKeyTranslate(layout: *const c_void, code: u16, action: u16, modifiers: u32, kind: u32, options: u32, dead: *mut u32, most: usize, count: *mut usize, out: *mut u16) -> i32;
    static kTISPropertyUnicodeKeyLayoutData: &'static CFString;
    static kTISNotifySelectedKeyboardInputSourceChanged: &'static CFString;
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

/// 在一种布局上，按着 `⌘` 时哪个键打出 `letter`。有的布局按着 `⌘` 会换成英文字母，所以要连它一起查。
fn key_of(layout: &CFType, letter: char) -> Option<u16> {
    /// `UCKeyTranslate` 里 `⌘` 的写法。
    const COMMAND: u32 = 1;
    let data = unsafe { TISGetInputSourceProperty(layout, kTISPropertyUnicodeKeyLayoutData).as_ref() }?.downcast_ref::<CFData>()?;
    (0..128).find(|code| {
        let (mut dead, mut count, mut out) = (0, 0, [0u16; 4]);
        let failed = unsafe { UCKeyTranslate(data.byte_ptr().cast(), *code, 0, COMMAND, LMGetKbdType().into(), 1, &mut dead, out.len(), &mut count, out.as_mut_ptr()) };
        failed == 0 && char::decode_utf16(out[..count].iter().copied()).eq([Ok(letter)])
    })
}

/// 现在按 `⌘` 加这个字母要按哪个键。开着输入法时看它底下的布局，查不到再看英文的。只能在主线程上叫。
fn key_now(letter: char) -> Option<u16> {
    let layouts = unsafe { [TISCopyCurrentKeyboardLayoutInputSource(), TISCopyCurrentASCIICapableKeyboardLayoutInputSource()] };
    let layouts = layouts.map(|one| one.map(|one| unsafe { CFRetained::from_raw(one) }));
    layouts.iter().flatten().find_map(|layout| key_of(layout, letter))
}

fn learn() {
    V.store(key_now('v').unwrap_or(US_V), Ordering::Relaxed);
}

/// 布局变了就重新记 `V` 在哪。只能在主线程上叫。
fn follow_layout() {
    unsafe extern "C-unwind" fn changed(_: *mut CFNotificationCenter, _: *mut c_void, _: *const CFNotificationName, _: *const c_void, _: *const CFDictionary) {
        learn();
    }
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        learn();
        // Atlas 平时不在最前面，不写马上给的话，系统会攒到它到前面才说
        let now = CFNotificationSuspensionBehavior::DeliverImmediately;
        _ = CFNotificationCenter::distributed_center().map(|center| unsafe { center.add_observer(null(), Some(changed), Some(kTISNotifySelectedKeyboardInputSourceChanged), null(), now) });
    });
}

/// 替用户按 `⌘` 加一个字母。
fn command(letter: char, usual: u16) {
    let mut code = None;
    DispatchQueue::main().exec_sync(|| code = key_now(letter));
    press(code.unwrap_or(usual), CGEventFlags::MaskCommand);
}

/// 替用户按一次粘贴。
pub fn press_paste() {
    command('v', US_V);
}

/// 光标往回退几个字。
pub fn left(count: usize) {
    for _ in 0..count {
        press(LEFT, CGEventFlags::empty());
    }
}

/// 替用户按一次复制。
pub fn copy() {
    command('c', US_C);
}

/// 有应用打开了安全输入，谁都收不到按键。
pub fn secure() -> bool {
    unsafe { IsSecureEventInputEnabled() != 0 }
}

/// 安全输入打开时在用的是哪个应用；没打开就是 `None`。系统只记了这个，不一定是它打开的。
pub fn secure_holder() -> Option<String> {
    if !secure() {
        return None;
    }
    // 听按键的那条线一直开着，要自己放掉系统给的临时对象
    objc2::rc::autoreleasepool(|_| {
        let session = CGSessionCopyCurrentDictionary();
        let pid = session.as_ref().and_then(|s| {
            let s: &NSDictionary<NSString, AnyObject> = unsafe { &*CFRetained::as_ptr(s).as_ptr().cast() };
            s.objectForKey(&NSString::from_str("kCGSSessionSecureInputPID"))?.downcast::<NSNumber>().ok()
        });
        let app = pid.and_then(|pid| NSRunningApplication::runningApplicationWithProcessIdentifier(pid.intValue()));
        Some(app.and_then(|a| a.localizedName()).map(|n| n.to_string()).unwrap_or_default())
    })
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
        follow_layout();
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
    DispatchQueue::main().exec_async(|| _ = guard("放开键盘", || {
        let window = MainThreadMarker::new().and_then(|mtm| NSApplication::sharedApplication(mtm).keyWindow());
        if let Some(window) = window {
            window.orderOut(None);
            window.orderFrontRegardless();
        }
    }));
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
    DispatchQueue::main().exec_async(move || _ = guard("换输入法", || {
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
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 系统自带的一种布局，不用装上也能查。
    fn layout(id: &str) -> CFRetained<CFType> {
        let list = unsafe { CFRetained::from_raw(TISCreateInputSourceList(null(), 1).unwrap()) };
        let list: CFRetained<CFArray<CFType>> = unsafe { CFRetained::cast_unchecked(list) };
        let named = |one: &CFType| unsafe { TISGetInputSourceProperty(one, kTISPropertyInputSourceID).as_ref() }.and_then(|v| v.downcast_ref::<CFString>()).map(ToString::to_string);
        list.iter().find(|one| named(one).is_some_and(|name| name == format!("com.apple.{id}"))).unwrap()
    }

    #[test]
    fn finds_paste_on_other_layouts() {
        let keys = |id| (key_of(&layout(id), 'v'), key_of(&layout(id), 'c'));
        assert_eq!(keys("keylayout.US"), (Some(9), Some(8)));
        assert_eq!(keys("keylayout.Dvorak"), (Some(47), Some(34)));
        // 只在按着 ⌘ 时换回美式位置
        assert_eq!(keys("keylayout.DVORAK-QWERTYCMD"), (Some(9), Some(8)));
        // 俄文键盘上没有 v，按着 ⌘ 才有
        assert_eq!(keys("keylayout.Russian"), (Some(9), Some(8)));
        // 拼音自己没有布局，要看它底下的
        assert_eq!(keys("inputmethod.SCIM.ITABC"), (None, None));
    }
}
