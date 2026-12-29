//! 看和移动别的应用的窗口。都在工作线程上做，对方没反应时不会卡住界面。

use std::{ffi::c_void, path::PathBuf, ptr::NonNull, thread::sleep, time::Duration};

use objc2::{rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSApplicationActivationPolicy, NSEvent, NSRunningApplication, NSScreen, NSWorkspace};
use objc2_core_foundation::{CFArray, CFBoolean, CFRange, CFRetained, CFString, CFType, CFURL, CGPoint, CGRect, CGSize};
use objc2_core_graphics::{CGWindowListCopyWindowInfo, CGWindowListOption};
use objc2_foundation::{MainThreadMarker, NSArray, NSDictionary, NSNumber, NSProcessInfo, NSString, NSURL, NSUserDefaults};

use super::geometry::{Rect, Screen, screen_of, settle};

type Element = CFRetained<CFType>;

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXUIElementCreateApplication(pid: i32) -> Option<NonNull<CFType>>;
    fn AXUIElementCopyAttributeValue(element: &CFType, name: &CFString, value: *mut *const CFType) -> i32;
    fn AXUIElementCopyParameterizedAttributeValue(element: &CFType, name: &CFString, with: &CFType, value: *mut *const CFType) -> i32;
    fn AXUIElementSetAttributeValue(element: &CFType, name: &CFString, value: &CFType) -> i32;
    fn AXUIElementPerformAction(element: &CFType, action: &CFString) -> i32;
    fn AXUIElementIsAttributeSettable(element: &CFType, name: &CFString, settable: *mut u8) -> i32;
    fn AXUIElementSetMessagingTimeout(element: &CFType, seconds: f32) -> i32;
    fn AXValueCreate(kind: u32, value: *const c_void) -> Option<NonNull<CFType>>;
    fn AXValueGetValue(value: &CFType, kind: u32, out: *mut c_void) -> bool;
    fn AXIsProcessTrusted() -> bool;
    fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
    /// 窗口元素对应的窗口编号。没有公开的对应函数，窗口管理工具都用它。
    fn _AXUIElementGetWindow(element: &CFType, id: *mut u32) -> i32;
}

const POINT: u32 = 1;
const SIZE: u32 = 2;
const RECT: u32 = 3;
const RANGE: u32 = 4;
/// 系统只允许了部分应用，这个应用不在里面。
const API_DISABLED: i32 = -25211;
/// 对方没反应时最多等多久。
const TIMEOUT: f32 = 1.0;

/// 系统允许 Atlas 控制哪些应用。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Allowed {
    All,
    /// 只有一部分应用。
    Some,
    None,
}

impl Allowed {
    pub fn name(self) -> &'static str {
        match self {
            Allowed::All => "all",
            Allowed::Some => "some",
            Allowed::None => "none",
        }
    }
}

pub fn allowed() -> Allowed {
    // 这两个名字是 macOS 27.3 加的，老系统没有，会当作没写
    let options = NSDictionary::from_slices(
        &[&*NSString::from_str("AXTrustedCheckOptionTargetBundleIdentifier")],
        &[&*NSString::from_str("AXTrustedCheckTargetAllApplications")],
    );
    if unsafe { AXIsProcessTrustedWithOptions(Retained::as_ptr(&options).cast()) } {
        Allowed::All
    } else if unsafe { AXIsProcessTrusted() } {
        Allowed::Some
    } else {
        Allowed::None
    }
}

/// 一个有界面的应用。
#[derive(Debug, Clone, Default)]
pub struct Program {
    pub pid: i32,
    /// 例如 `com.apple.Notes`；没有就是空的。
    pub id: String,
    pub name: String,
    pub path: Option<PathBuf>,
}

fn about(app: &NSRunningApplication) -> Program {
    let text = |s: Option<Retained<NSString>>| s.map(|s| s.to_string()).unwrap_or_default();
    Program {
        pid: app.processIdentifier(), id: text(app.bundleIdentifier()), name: text(app.localizedName()),
        path: app.bundleURL().and_then(|u| u.path()).map(|p| PathBuf::from(p.to_string())),
    }
}

pub fn program(pid: i32) -> Option<Program> {
    NSRunningApplication::runningApplicationWithProcessIdentifier(pid).map(|app| about(&app))
}

/// 会出现在程序坞里的应用。
pub fn regular(pid: i32) -> bool {
    NSRunningApplication::runningApplicationWithProcessIdentifier(pid).is_some_and(|app| app.activationPolicy() == NSApplicationActivationPolicy::Regular)
}

/// 用户正在用的应用。面板不会抢走它。
pub fn front() -> Option<Program> {
    NSWorkspace::sharedWorkspace().frontmostApplication().map(|app| about(&app))
}

/// 鼠标指针，从主屏左下角算起，向上为正。
pub fn mouse() -> (f64, f64, i32) {
    let at = NSEvent::mouseLocation();
    (at.x, at.y, -1)
}

/// 换成摆窗口用的坐标。这里本来就一样。
pub fn for_window(r: Rect) -> (Rect, i32) {
    (r, -1)
}

/// 用户在系统设置里打开了"减弱动态效果"。
pub fn still() -> bool {
    NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion()
}

/// 请求一次，这样系统设置的"最近请求"里才有 Atlas。再打开那一页。
pub fn request() {
    let _ = front_window();
    let options = NSDictionary::from_slices(
        &[&*NSString::from_str("AXTrustedCheckOptionPrompt")],
        &[&*NSNumber::new_bool(true)],
    );
    unsafe { AXIsProcessTrustedWithOptions(Retained::as_ptr(&options).cast()) };
    open_settings("x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility");
}

fn open_settings(url: &str) {
    if let Some(url) = NSURL::URLWithString(&NSString::from_str(url)) {
        NSWorkspace::sharedWorkspace().openURL(&url);
    }
}

/// 系统设置最大的那个窗口在哪。
pub fn settings_window() -> Option<Rect> {
    let open = NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str("com.apple.systempreferences"));
    let pids: Vec<i32> = open.iter().map(|app| app.processIdentifier()).collect();
    if pids.is_empty() {
        return None;
    }
    listed().into_iter().filter(|w| pids.contains(&w.pid)).map(|w| w.bounds).max_by(|a, b| (a.w * a.h).total_cmp(&(b.w * b.h)))
}

/// 权限列表收不收拖进去的应用。[实测] 27.3 不收。
pub fn takes_drop() -> bool {
    let now = NSProcessInfo::processInfo().operatingSystemVersion();
    (now.majorVersion, now.minorVersion) < (27, 3)
}

/// 系统设置里管贴靠的那一页。
pub fn open_tiling() {
    open_settings("x-apple.systempreferences:com.apple.Desktop-Settings.extension");
}

fn application(pid: i32) -> Option<Element> {
    let app = unsafe { CFRetained::from_raw(AXUIElementCreateApplication(pid)?) };
    unsafe { AXUIElementSetMessagingTimeout(&app, TIMEOUT) };
    Some(app)
}

fn get(element: &CFType, name: &str) -> Result<Element, i32> {
    let mut value = std::ptr::null();
    let error = unsafe { AXUIElementCopyAttributeValue(element, &CFString::from_str(name), &mut value) };
    match NonNull::new(value.cast_mut()) {
        Some(value) if error == 0 => Ok(unsafe { CFRetained::from_raw(value) }),
        _ => Err(error),
    }
}

fn is_true(element: &CFType, name: &str) -> bool {
    get(element, name).is_ok_and(|v| v.downcast_ref::<CFBoolean>().is_some_and(|b| b.as_bool()))
}

fn set_bool(element: &CFType, name: &str, on: bool) {
    unsafe { AXUIElementSetAttributeValue(element, &CFString::from_str(name), CFBoolean::new(on)) };
}

fn bounds(window: &CFType) -> Result<Rect, i32> {
    let (mut at, mut size) = (CGPoint::ZERO, CGSize::ZERO);
    let (position, extent) = (get(window, "AXPosition")?, get(window, "AXSize")?);
    unsafe {
        AXValueGetValue(&position, POINT, (&raw mut at).cast());
        AXValueGetValue(&extent, SIZE, (&raw mut size).cast());
    }
    Ok(Rect { x: at.x, y: at.y, w: size.width, h: size.height })
}

fn set(window: &CFType, name: &str, kind: u32, value: *const c_void) -> i32 {
    let Some(value) = (unsafe { AXValueCreate(kind, value) }) else { return -1 };
    let value = unsafe { CFRetained::from_raw(value) };
    unsafe { AXUIElementSetAttributeValue(window, &CFString::from_str(name), &value) }
}

fn set_position(window: &CFType, r: Rect) -> i32 {
    set(window, "AXPosition", POINT, (&raw const *&CGPoint { x: r.x, y: r.y }).cast())
}

fn set_size(window: &CFType, r: Rect) -> i32 {
    set(window, "AXSize", SIZE, (&raw const *&CGSize { width: r.w, height: r.h }).cast())
}

fn id_of(window: &CFType) -> Option<u32> {
    let mut id = 0;
    (unsafe { _AXUIElementGetWindow(window, &mut id) } == 0 && id != 0).then_some(id)
}

/// 系统的错误说成我们的。
fn explain(error: i32) -> String {
    match error {
        API_DISABLED if allowed() == Allowed::None => "system:accessibility",
        API_DISABLED => "system:partial",
        _ => "window:none",
    }
    .into()
}

#[derive(Debug, Clone)]
pub struct Window {
    pub id: u32,
    /// 应用的编号，例如 `com.apple.Notes`。
    pub app: String,
    pub name: String,
    pub bounds: Rect,
}

fn describe(pid: i32, id: u32, bounds: Rect) -> Window {
    let app = program(pid).unwrap_or_default();
    Window { id, bounds, app: app.id, name: app.name }
}

/// 用户正在用的窗口。面板不抢焦点，所以开着面板时也是原来那个。
pub fn front_window() -> Result<Window, String> {
    let app = NSWorkspace::sharedWorkspace().frontmostApplication().ok_or("window:none")?;
    let pid = app.processIdentifier();
    let element = application(pid).ok_or("window:none")?;
    let window = get(&element, "AXFocusedWindow").or_else(|first| get(&element, "AXMainWindow").map_err(|_| first)).map_err(explain)?;
    Ok(describe(pid, id_of(&window).ok_or("window:none")?, bounds(&window).map_err(explain)?))
}

/// 屏幕上的一个窗口，从系统的窗口列表里看，不用授权。
#[derive(Debug, Clone, Copy)]
pub struct Listed {
    pub id: u32,
    pub pid: i32,
    pub layer: i32,
    pub bounds: Rect,
}

/// 普通窗口，从最上面的开始。
pub fn listed() -> Vec<Listed> {
    let options = CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
    parse(CGWindowListCopyWindowInfo(options, 0)).into_iter().filter(|w| w.layer == 0).collect()
}

/// 这个窗口现在在哪；不在了就是 `None`。
pub fn listed_one(id: u32) -> Option<Listed> {
    parse(CGWindowListCopyWindowInfo(CGWindowListOption::OptionIncludingWindow, id)).into_iter().find(|w| w.id == id && w.layer == 0)
}

fn parse(list: Option<CFRetained<CFArray>>) -> Vec<Listed> {
    let Some(list) = list else { return vec![] };
    // CFArray 和 NSArray 是同一种东西
    let list: &NSArray<NSDictionary<NSString, AnyObject>> = unsafe { &*CFRetained::as_ptr(&list).as_ptr().cast() };
    let number = |of: &NSDictionary<NSString, AnyObject>, key: &str| {
        of.objectForKey(&NSString::from_str(key)).and_then(|v| v.downcast::<NSNumber>().ok()).map(|n| n.doubleValue())
    };
    list.iter()
        .filter(|w| number(w, "kCGWindowAlpha").is_none_or(|a| a > 0.0))
        .filter_map(|w| {
            let place = w.objectForKey(&NSString::from_str("kCGWindowBounds"))?.downcast::<NSDictionary>().ok()?;
            let place: Retained<NSDictionary<NSString, AnyObject>> = unsafe { Retained::cast_unchecked(place) };
            let side = |key| number(&place, key);
            Some(Listed {
                id: number(&w, "kCGWindowNumber")? as u32,
                pid: number(&w, "kCGWindowOwnerPID")? as i32,
                layer: number(&w, "kCGWindowLayer")? as i32,
                bounds: Rect { x: side("X")?, y: side("Y")?, w: side("Width")?, h: side("Height")? },
            })
        })
        .collect()
}

/// 光标前面的字。
pub struct Caret {
    pub text: String,
    /// 应用自己说有还没上屏的字。
    pub composing: bool,
}

/// 应用 `pid` 里光标前面最多 `most` 个字。不让读，或者选中了一段，就是 `None`。
pub fn caret(pid: i32, most: usize) -> Option<Caret> {
    let field = get(&*application(pid)?, "AXFocusedUIElement").ok()?;
    let range = |name| -> Option<CFRange> {
        let value = get(&field, name).ok()?;
        let mut range = CFRange { location: 0, length: 0 };
        unsafe { AXValueGetValue(&value, RANGE, (&raw mut range).cast()) }.then_some(range)
    };
    let at = range("AXSelectedTextRange").filter(|r| r.length == 0)?.location;
    let start = (at - most as isize).max(0);
    let wanted = CFRange { location: start, length: at - start };
    let wanted = unsafe { CFRetained::from_raw(AXValueCreate(RANGE, (&raw const wanted).cast())?) };
    let mut text = std::ptr::null();
    let name = CFString::from_static_str("AXStringForRange");
    unsafe { AXUIElementCopyParameterizedAttributeValue(&field, &name, &wanted, &mut text) };
    let text = unsafe { CFRetained::from_raw(NonNull::new(text.cast_mut())?) };
    let text = text.downcast_ref::<CFString>()?.to_string();
    Some(Caret { text, composing: range("AXTextInputMarkedRange").is_some_and(|r| r.length > 0) })
}

/// 用户正在用的应用里选中的文字。问得快，对方 0.2 秒没回答就算没有。
pub fn selected_text() -> Option<String> {
    let app = application(NSWorkspace::sharedWorkspace().frontmostApplication()?.processIdentifier())?;
    let quick = |element: &CFType| unsafe { AXUIElementSetMessagingTimeout(element, 0.2) };
    quick(&app);
    let field = get(&app, "AXFocusedUIElement").ok()?;
    quick(&field);
    // 密码框里的不读
    let secure = get(&field, "AXSubrole").is_ok_and(|v| v.downcast_ref::<CFString>().is_some_and(|s| s.to_string() == "AXSecureTextField"));
    (!secure).then(|| get(&field, "AXSelectedText").ok()?.downcast_ref::<CFString>().map(ToString::to_string)).flatten()
}

/// 访达里选中的文件。只问访达，别的应用里的“选中”说不清是什么。
pub fn selected_files() -> Vec<PathBuf> {
    let Some(finder) = front().filter(|app| app.id == "com.apple.finder") else { return vec![] };
    files_in(finder.pid)
}
fn files_in(pid: i32) -> Vec<PathBuf> {
    const MOST: usize = 200;
    let quick = |element: &CFType| unsafe { AXUIElementSetMessagingTimeout(element, 0.2) };
    let list = |of: &CFType, name: &str| -> Vec<Element> {
        let Ok(value) = get(of, name) else { return vec![] };
        let Some(all) = value.downcast_ref::<CFArray>() else { return vec![] };
        // SAFETY: 这几项里装的都是界面元素
        unsafe { &*std::ptr::from_ref(all).cast::<CFArray<CFType>>() }.iter().take(MOST).collect()
    };
    /// 地址写在图标或名字上，列表里要往下找两层。
    fn address(of: &CFType, deep: usize, list: &dyn Fn(&CFType, &str) -> Vec<Element>) -> Option<PathBuf> {
        let own = get(of, "AXURL").ok().and_then(|url| url.downcast_ref::<CFURL>().and_then(|url| url.to_file_path()));
        own.or_else(|| (deep > 0).then(|| list(of, "AXChildren").iter().find_map(|child| address(child, deep - 1, list))).flatten())
    }
    let Some(app) = application(pid) else { return vec![] };
    quick(&app);
    let Ok(view) = get(&app, "AXFocusedUIElement") else { return vec![] };
    quick(&view);
    let chosen = ["AXSelectedRows", "AXSelectedChildren"].into_iter().map(|name| list(&view, name)).find(|all| !all.is_empty()).unwrap_or_default();
    chosen.iter().filter_map(|one| address(one, 2, &list)).collect()
}

/// 用户正在打字的地方。
#[derive(Debug, Clone, Copy)]
pub enum Typing {
    /// 光标，或者装着它的单行输入框。
    Caret(Rect),
    /// 应用不说光标在哪，只知道是哪个窗口。
    Window(Rect),
}

/// 小窗要放在它旁边，所以问得快：对方 0.2 秒没回答就算不知道。
pub fn typing_at() -> Option<Typing> {
    let pid = NSWorkspace::sharedWorkspace().frontmostApplication()?.processIdentifier();
    caret_place(pid).map(Typing::Caret).or_else(|| listed().iter().find(|w| w.pid == pid).map(|w| Typing::Window(w.bounds)))
}

fn caret_place(pid: i32) -> Option<Rect> {
    let quick = |element: &CFType| unsafe { AXUIElementSetMessagingTimeout(element, 0.2) };
    let app = application(pid)?;
    quick(&app);
    let field = get(&app, "AXFocusedUIElement").ok()?;
    quick(&field);
    let ask = |name: &str, with: &CFType| -> Option<Rect> {
        let mut value = std::ptr::null();
        unsafe { AXUIElementCopyParameterizedAttributeValue(&field, &CFString::from_str(name), with, &mut value) };
        let value = unsafe { CFRetained::from_raw(NonNull::new(value.cast_mut())?) };
        let mut r = CGRect::ZERO;
        let known = unsafe { AXValueGetValue(&value, RECT, (&raw mut r).cast()) };
        let r = Rect { x: r.origin.x, y: r.origin.y, w: r.size.width, h: r.size.height };
        (known && is_caret(r)).then_some(r)
    };
    let of_text = || {
        let value = get(&field, "AXSelectedTextRange").ok()?;
        let mut range = CFRange { location: 0, length: 0 };
        unsafe { AXValueGetValue(&value, RANGE, (&raw mut range).cast()) }.then_some(())?;
        let place = |location, length| {
            let range = CFRange { location, length };
            let range = unsafe { CFRetained::from_raw(AXValueCreate(RANGE, (&raw const range).cast())?) };
            ask("AXBoundsForRange", &range)
        };
        if range.length > 0 {
            return place(range.location, range.length);
        }
        let before = (range.location > 0).then(|| place(range.location - 1, 1)).flatten();
        beside(place(range.location, 1), before, place(range.location, 0), bounds(&field).ok())
    };
    // 网页里的光标要这样问
    let of_page = || ask("AXBoundsForTextMarkerRange", &*get(&field, "AXSelectedTextMarkerRange").ok()?);
    of_text().or_else(of_page).or_else(|| bounds(&field).ok().filter(|r| is_caret(*r)))
}

/// 从后一个字、前一个字、空的一段和输入框的位置，算出光标在哪。
/// [实测] 系统自带的文本框说"空的一段"时，会高一行，所以先看旁边的字。
fn beside(after: Option<Rect>, before: Option<Rect>, empty: Option<Rect>, field: Option<Rect>) -> Option<Rect> {
    let letter = |r: &Rect| r.w > 0.0;
    if let Some(r) = after.filter(letter) {
        return Some(Rect { w: 0.0, ..r });
    }
    if let Some(r) = before.filter(letter) {
        // 前面是换行时，它一直占到行尾，光标在下一行
        return if r.w > r.h * 3.0 { empty.map(|e| Rect { y: r.y + r.h, ..e }) } else { Some(Rect { x: r.x + r.w, w: 0.0, ..r }) };
    }
    let e = empty?;
    let above = field.is_some_and(|f| e.y + e.h <= f.y + 1.0);
    Some(if above { Rect { y: e.y + e.h, ..e } } else { e })
}

/// 不知道的时候，有的应用会答一个空的、或者整页那么大的框。
fn is_caret(r: Rect) -> bool {
    (4.0..=80.0).contains(&r.h) && screens().iter().any(|s| {
        let a = s.area;
        (a.x - 1.0..=a.x + a.w).contains(&r.x) && (a.y - 40.0..=a.y + a.h).contains(&r.y)
    })
}

/// 输入法的候选框正开着。有的应用不说自己在拼写，只能这样看。
pub fn choosing(front: i32, input_method: &str) -> bool {
    parse(CGWindowListCopyWindowInfo(CGWindowListOption::OptionOnScreenOnly, 0)).iter().any(|w| {
        let owner = || NSRunningApplication::runningApplicationWithProcessIdentifier(w.pid).and_then(|a| a.bundleIdentifier());
        // [实测] 20 是应用自己画的候选框，100 以上是输入法画的
        w.bounds.w >= 40.0
            && w.bounds.h >= 20.0
            && (w.layer == 20 && w.pid == front || (101..1000).contains(&w.layer) && owner().is_some_and(|id| id.to_string() == input_method))
    })
}

fn element_of(id: u32) -> Result<(Element, Element, i32), String> {
    let pid = listed_one(id).ok_or("window:gone")?.pid;
    let app = application(pid).ok_or("window:gone")?;
    let windows = get(&app, "AXWindows").map_err(explain)?;
    let windows: CFRetained<CFArray> = windows.downcast().map_err(|_| "window:gone")?;
    // 数组里都是窗口元素
    let windows: &CFArray<CFType> = unsafe { windows.cast_unchecked() };
    let window = windows.iter().find(|w| id_of(w) == Some(id)).ok_or("window:gone")?;
    Ok((app, window, pid))
}

/// 一个窗口，拖动时一直拿着它，不用每次重找。
#[derive(Clone)]
pub struct Handle {
    app: Element,
    element: Element,
}

// SAFETY: 这两个只是发消息用的句柄，系统允许在别的线程上用。
unsafe impl Send for Handle {}

pub fn handle(id: u32) -> Result<Handle, String> {
    let (app, element, _) = element_of(id)?;
    Ok(Handle { app, element })
}

impl Handle {
    /// 放过去，不检查放得准不准。
    pub fn put(&self, to: Rect, resize: bool) {
        set_position(&self.element, to);
        if resize {
            set_size(&self.element, to);
        }
    }
    /// 放到最前面。
    pub fn raise(&self) {
        set_bool(&self.app, "AXFrontmost", true);
        let action = CFString::from_static_str("AXRaise");
        unsafe { AXUIElementPerformAction(&self.element, &action) };
    }
    pub fn title(&self) -> String {
        get(&self.element, "AXTitle").ok().and_then(|t| t.downcast_ref::<CFString>().map(ToString::to_string)).unwrap_or_default()
    }
    pub fn minimize(&self) {
        set_bool(&self.element, "AXMinimized", true);
    }
    pub fn toggle_full_screen(&self) {
        set_bool(&self.element, "AXFullScreen", !is_true(&self.element, "AXFullScreen"));
    }
}

/// 移动后读回真实位置，不对就再试一次。返回原来的和现在的位置。
pub fn move_window(id: u32, target: Rect) -> Result<(Rect, Rect), String> {
    let (app, window, _) = element_of(id)?;
    let before = bounds(&window).map_err(explain)?;
    if is_true(&window, "AXFullScreen") {
        return Err("window:fullscreen".into());
    }
    let mut settable = 0;
    unsafe { AXUIElementIsAttributeSettable(&window, &CFString::from_str("AXPosition"), &mut settable) };
    if settable == 0 {
        return Err("window:fixed".into());
    }
    if is_true(&window, "AXMinimized") {
        set_bool(&window, "AXMinimized", false);
    }
    // 有的应用开着这一项时会用动画慢慢移，读回来的位置就不对
    let enhanced = is_true(&app, "AXEnhancedUserInterface");
    if enhanced {
        set_bool(&app, "AXEnhancedUserInterface", false);
    }
    let area = screens().get(screen_of(&screens(), target)).map_or(target, |s| s.area);
    let mut now = before;
    for attempt in 0..3 {
        if attempt > 0 {
            sleep(Duration::from_millis(40));
        }
        // 先改大小再移，换到小屏时才不会被挤；移完再改一次，因为旧屏幕可能限制了大小
        set_size(&window, target);
        set_position(&window, target);
        set_size(&window, target);
        now = bounds(&window).map_err(explain)?;
        let wanted = settle(area, target, now);
        if (wanted.x - now.x).abs() > 1.0 || (wanted.y - now.y).abs() > 1.0 {
            set_position(&window, wanted);
            now = bounds(&window).map_err(explain)?;
        }
        if now.near(&target, 1.0) {
            break;
        }
    }
    if enhanced {
        set_bool(&app, "AXEnhancedUserInterface", true);
    }
    Ok((before, now))
}

/// 所有屏幕，主屏第一个。只能在主线程上读，别的线程会等主线程。
pub fn screens() -> Vec<Screen> {
    let mut found = vec![];
    if let Some(mtm) = MainThreadMarker::new() {
        found = read_screens(mtm);
    } else {
        dispatch2::DispatchQueue::main().exec_sync(|| found = read_screens(MainThreadMarker::new().expect("主线程")));
    }
    found
}

#[link(name = "ColorSync", kind = "framework")]
unsafe extern "C" {
    fn CGDisplayCreateUUIDFromDisplayID(display: u32) -> Option<std::ptr::NonNull<objc2_core_foundation::CFUUID>>;
}

/// 每块屏一个拔了再插也不变的编号，顺序和 `screens` 一样。
pub fn screen_ids() -> Vec<String> {
    let Some(mtm) = MainThreadMarker::new() else {
        let mut found = vec![];
        dispatch2::DispatchQueue::main().exec_sync(|| found = screen_ids());
        return found;
    };
    let number = |s: &NSScreen| s.deviceDescription().objectForKey(&NSString::from_str("NSScreenNumber")).and_then(|n| n.downcast::<objc2_foundation::NSNumber>().ok()).map_or(0, |n| n.as_u32());
    let name = |display: u32| {
        // SAFETY: 名字里有 Create，拿到的归我们放
        let uuid = unsafe { CFRetained::from_raw(CGDisplayCreateUUIDFromDisplayID(display)?) };
        objc2_core_foundation::CFUUID::new_string(None, Some(&uuid)).map(|s| s.to_string())
    };
    NSScreen::screens(mtm).iter().map(|s| { let n = number(&s); name(n).unwrap_or_else(|| n.to_string()) }).collect()
}

/// 用户正在打字的那块屏是第几块。
pub fn typing_screen() -> i32 {
    let Some(mtm) = MainThreadMarker::new() else {
        let mut found = -1;
        dispatch2::DispatchQueue::main().exec_sync(|| found = typing_screen());
        return found;
    };
    let main = NSScreen::mainScreen(mtm).map(|s| s.frame().origin);
    NSScreen::screens(mtm).iter().position(|s| Some(s.frame().origin) == main).map_or(-1, |i| i as i32)
}

fn read_screens(mtm: MainThreadMarker) -> Vec<Screen> {
    let all = NSScreen::screens(mtm);
    let Some(main) = all.firstObject() else { return vec![] };
    let height = main.frame().size.height;
    // 系统的坐标从主屏左下角往上数，统一用主屏的高度换算
    let flip = |r: CGRect| Rect { x: r.origin.x, y: height - r.origin.y - r.size.height, w: r.size.width, h: r.size.height };
    let stage = stage_manager();
    all.iter()
        .map(|s| {
            let (frame, mut area) = (flip(s.frame()), flip(s.visibleFrame()));
            if stage {
                // 程序坞在左边时，台前调度的缩略图在右边
                let dock_left = area.x > frame.x + 1.0;
                area.w -= STAGE;
                if !dock_left {
                    area.x += STAGE;
                }
            }
            Screen { frame, area }
        })
        .collect()
}

/// 台前调度那一列缩略图占的宽度。
const STAGE: f64 = 190.0;

fn window_manager(key: &str) -> Option<bool> {
    let defaults = NSUserDefaults::initWithSuiteName(<NSUserDefaults as objc2::AllocAnyThread>::alloc(), Some(&NSString::from_str("com.apple.WindowManager")))?;
    let key = NSString::from_str(key);
    defaults.objectForKey(&key).map(|_| defaults.boolForKey(&key))
}

fn stage_manager() -> bool {
    window_manager("GloballyEnabled") == Some(true) && window_manager("AutoHide") != Some(true)
}

/// macOS 自己的"拖到边缘贴靠"开着没有。没改过就是开着。
pub fn system_snap() -> bool {
    window_manager("EnableTilingByEdgeDrag") != Some(false) || window_manager("EnableTopTilingByEdgeDrag") != Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 数字是从系统自带的文本框里量来的，真的第一行在 689，一行高 18。
    #[test]
    fn the_caret_is_read_from_the_letters_beside_it() {
        let r = |x: f64, y: f64, w: f64| Some(Rect { x, y, w, h: 18.0 });
        let field = Some(Rect { x: 300.0, y: 689.0, w: 420.0, h: 220.0 });
        let at = |after, before, empty| beside(after, before, empty, field).map(|r| (r.x, r.y, r.w));
        assert_eq!(at(None, r(322.0, 689.0, 8.0), r(330.0, 671.0, 0.0)), Some((330.0, 689.0, 0.0)));
        assert_eq!(at(r(322.0, 689.0, 8.0), r(314.0, 689.0, 8.0), r(322.0, 671.0, 0.0)), Some((322.0, 689.0, 0.0)));
        // 刚换了行
        assert_eq!(at(None, r(330.0, 689.0, 385.0), r(305.0, 689.0, 0.0)), Some((305.0, 707.0, 0.0)));
        // 还没写字：高出了输入框，就往下挪一行；没高出的照用
        assert_eq!(at(None, None, r(305.0, 671.0, 0.0)), Some((305.0, 689.0, 0.0)));
        assert_eq!(at(None, None, r(305.0, 695.0, 0.0)), Some((305.0, 695.0, 0.0)));
        // 问过了末尾，有的应用答的也是空的一段
        assert_eq!(at(r(330.0, 671.0, 0.0), r(322.0, 689.0, 8.0), None), Some((330.0, 689.0, 0.0)));
        assert_eq!(at(None, None, None), None);
    }

    /// 要辅助功能权限，也要开着访达的窗口，所以平时不跑。只打印数量。
    #[test]
    #[ignore = "看真的访达"]
    fn finder() {
        let pid = NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str("com.apple.finder")).firstObject().expect("访达").processIdentifier();
        println!("允许 {:?}，选中 {} 个", allowed(), files_in(pid).len());
    }
}
