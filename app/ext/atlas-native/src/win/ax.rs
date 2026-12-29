//! 看和移动别的应用的窗口，Windows 上的写法。坐标是像素，主屏左上角为原点。

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{LazyLock, Mutex},
    thread::sleep,
    time::Duration,
};

use windows::{
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT},
        Graphics::{Dwm::*, Gdi::*},
        Storage::{FileSystem::*, Packaging::Appx::GetApplicationUserModelId},
        System::{Com::{CLSCTX_INPROC_SERVER, CoCreateInstance}, Ole::*, Threading::*},
        UI::{
            Accessibility::*,
            HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
            Input::KeyboardAndMouse::*,
            Shell::{IShellItem, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY, ShellExecuteW},
            WindowsAndMessaging::*,
        },
    },
    core::{BOOL, HSTRING, Interface, PWSTR, w},
};

use super::geometry::{Rect, Screen, screen_of, settle};
use crate::images::com;

/// Mac 上才有不让和只让一部分；这里管理员身份的窗口动不了，动的时候才知道。
#[derive(Debug, Clone, Copy, PartialEq)]
#[allow(dead_code)]
pub enum Allowed {
    All,
    None,
}

impl Allowed {
    pub fn name(self) -> &'static str {
        "all"
    }
}

pub fn allowed() -> Allowed {
    Allowed::All
}

/// 一个有界面的应用。
#[derive(Debug, Clone, Default)]
pub struct Program {
    pub pid: i32,
    /// 商店应用是系统给的编号，别的是小写的程序文件名，例如 `notepad.exe`。
    pub id: String,
    pub name: String,
    pub path: Option<PathBuf>,
}

fn text(buffer: &[u16]) -> String {
    String::from_utf16_lossy(&buffer[..buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len())])
}

pub fn program(pid: i32) -> Option<Program> {
    let (path, store) = unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid as u32).ok()?;
        let mut buffer = vec![0; 1024];
        let mut length = buffer.len() as u32;
        let path = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut length).ok().map(|()| text(&buffer[..length as usize]));
        let (mut id, mut length) = (vec![0; 256], 256);
        let store = GetApplicationUserModelId(process, &mut length, Some(PWSTR(id.as_mut_ptr()))).is_ok().then(|| text(&id));
        _ = CloseHandle(process);
        (PathBuf::from(path?), store)
    };
    let file = path.file_name()?.to_string_lossy().to_lowercase();
    let id = store.clone().unwrap_or(file);
    // 问名字要读文件，同一个应用只问一次
    static NAMES: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);
    let known = NAMES.lock().unwrap_or_else(|e| e.into_inner()).get(&id).cloned();
    let name = known.unwrap_or_else(|| {
        let name = store.and_then(|id| shell_name(&id)).or_else(|| described(&path)).unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy().into_owned());
        NAMES.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), name.clone());
        name
    });
    Some(Program { pid, id, name, path: Some(path) })
}

fn shell_name(id: &str) -> Option<String> {
    com();
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(format!("shell:AppsFolder\\{id}")), None).ok()?;
        let name = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
        let found = name.to_string().ok();
        windows::Win32::System::Com::CoTaskMemFree(Some(name.0.cast()));
        found
    }
}

/// 程序文件里写的名字。
fn described(path: &std::path::Path) -> Option<String> {
    let path = HSTRING::from(path);
    unsafe {
        let size = GetFileVersionInfoSizeW(&path, None);
        let mut info = vec![0u8; size as usize];
        GetFileVersionInfoW(&path, None, size, info.as_mut_ptr().cast()).ok()?;
        let read = |what: &str| -> Option<&[u16]> {
            let (mut at, mut length) = (std::ptr::null_mut(), 0);
            let found = VerQueryValueW(info.as_ptr().cast(), &HSTRING::from(what), &mut at, &mut length).as_bool() && length > 0;
            found.then(|| std::slice::from_raw_parts(at.cast::<u16>(), length as usize))
        };
        let language = read("\\VarFileInfo\\Translation")?;
        let name = text(read(&format!("\\StringFileInfo\\{:04x}{:04x}\\FileDescription", language.first()?, language.get(1)?))?);
        Some(name.trim().to_owned()).filter(|n| !n.is_empty())
    }
}

/// 列窗口时已经去掉了没有界面的。
pub fn regular(_: i32) -> bool {
    true
}

fn pid_of(window: HWND) -> i32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    pid as i32
}

fn class(window: HWND) -> String {
    let mut name = [0; 256];
    let length = unsafe { GetClassNameW(window, &mut name) };
    String::from_utf16_lossy(&name[..length.max(0) as usize])
}

/// 窗口是哪个应用的。商店应用的外框归系统的一个程序，真正的在里面。
fn owner(window: HWND) -> i32 {
    let pid = pid_of(window);
    if class(window) != "ApplicationFrameWindow" {
        return pid;
    }
    struct Look(i32, i32);
    unsafe extern "system" fn look(child: HWND, look: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumChildWindows` 期间叫，`look` 一直在
        let look = unsafe { &mut *(look.0 as *mut Look) };
        look.1 = pid_of(child);
        (look.1 == look.0).into()
    }
    let mut found = Look(pid, pid);
    unsafe { _ = EnumChildWindows(Some(window), Some(look), LPARAM(&raw mut found as isize)) };
    found.1
}

/// Atlas 自己的窗口在最前面。
pub fn ours_in_front() -> bool {
    pid_of(unsafe { GetForegroundWindow() }) == std::process::id() as i32
}

/// 用户正在用的窗口。Atlas 自己在最前面时，是它下面那个。
fn front_one() -> Option<Listed> {
    let front = unsafe { GetForegroundWindow() };
    if !front.is_invalid() && !ours_in_front() {
        return look(front);
    }
    listed().into_iter().next()
}

pub fn front() -> Option<Program> {
    program(front_one()?.pid)
}

/// 所有屏幕、每点几个像素、叫什么。主屏第一个，别的从左到右、从上到下，和界面框架排得一样。
fn named() -> Vec<(Screen, f64, String)> {
    unsafe extern "system" fn add(monitor: HMONITOR, _: HDC, _: *mut RECT, all: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumDisplayMonitors` 期间叫，`all` 一直在
        let all = unsafe { &mut *(all.0 as *mut Vec<(bool, (Screen, f64, String))>) };
        let mut whole = MONITORINFOEXW::default();
        whole.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if unsafe { GetMonitorInfoW(monitor, (&raw mut whole).cast()) }.as_bool() {
            let info = whole.monitorInfo;
            let name = String::from_utf16_lossy(&whole.szDevice).trim_end_matches('\0').to_owned();
            let screen = Screen { frame: rect(info.rcMonitor), area: rect(info.rcWork) };
            all.push((info.dwFlags & MONITORINFOF_PRIMARY != 0, (screen, scale(monitor), name)));
        }
        true.into()
    }
    let mut all: Vec<(bool, (Screen, f64, String))> = vec![];
    _ = unsafe { EnumDisplayMonitors(None, None, Some(add), LPARAM(&raw mut all as isize)) };
    all.sort_by_key(|(primary, (s, ..))| (!primary, s.frame.x as i64, s.frame.y as i64));
    all.into_iter().map(|(_, one)| one).collect()
}

fn monitors() -> Vec<(Screen, f64)> {
    named().into_iter().map(|(screen, scale, _)| (screen, scale)).collect()
}

/// 每块屏叫什么，顺序和 `screens` 一样。
pub fn screen_ids() -> Vec<String> {
    named().into_iter().map(|(.., name)| name).collect()
}

fn scale(monitor: HMONITOR) -> f64 {
    let (mut x, mut y) = (96, 96);
    _ = unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y) };
    f64::from(x.max(1)) / 96.0
}

/// 这个点所在的屏幕，每点几个像素。
pub fn scale_at(x: f64, y: f64) -> f64 {
    scale(unsafe { MonitorFromPoint(POINT { x: x as i32, y: y as i32 }, MONITOR_DEFAULTTONEAREST) })
}

pub fn screens() -> Vec<Screen> {
    monitors().into_iter().map(|(screen, _)| screen).collect()
}

/// 资源管理器里选中的文件。
pub fn selected_files() -> Vec<PathBuf> {
    vec![] // shortcut: Windows 上还问不到，要时用 `IShellWindows`
}

/// 用户正在用的窗口在第几块屏。
pub fn typing_screen() -> i32 {
    front_window().map_or(-1, |window| for_window(window.bounds).1)
}

/// 换成摆窗口用的坐标：第几块屏，从它左上角算的点数。
pub fn for_window(r: Rect) -> (Rect, i32) {
    let all = monitors();
    let screens: Vec<_> = all.iter().map(|(screen, _)| *screen).collect();
    let i = screens.iter().position(|s| s.frame.contains(r.x, r.y)).unwrap_or_else(|| screen_of(&screens, r));
    let Some((Screen { frame, .. }, scale)) = all.get(i) else { return (r, 0) };
    (Rect { x: (r.x - frame.x) / scale, y: (r.y - frame.y) / scale, w: r.w / scale, h: r.h / scale }, i as i32)
}

pub fn mouse() -> (f64, f64, i32) {
    let (_, x, y) = super::mouse::pointer(());
    let (r, screen) = for_window(Rect { x, y, w: 0.0, h: 0.0 });
    (r.x, r.y, screen)
}

fn setting(what: SYSTEM_PARAMETERS_INFO_ACTION) -> bool {
    let mut on = BOOL(0);
    _ = unsafe { SystemParametersInfoW(what, 0, Some((&raw mut on).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    on.as_bool()
}

/// 用户在系统设置里关掉了动画效果。
pub fn still() -> bool {
    !setting(SPI_GETCLIENTAREAANIMATION)
}

/// Windows 不用授权。
pub fn request() {}
pub fn settings_window() -> Option<Rect> {
    None
}
pub fn takes_drop() -> bool {
    false
}

/// 系统设置里管贴靠的那一页。
pub fn open_tiling() {
    unsafe { ShellExecuteW(None, w!("open"), w!("ms-settings:multitasking"), None, None, SW_SHOWNORMAL) };
}

/// 系统自己的"拖到边缘贴靠"开着没有。
pub fn system_snap() -> bool {
    setting(SPI_GETWINARRANGING)
}

/// 读屏软件开着没有。
pub fn screen_reader() -> bool {
    setting(SPI_GETSCREENREADER)
}

#[derive(Debug, Clone)]
pub struct Window {
    pub id: u32,
    /// 应用的编号，见 `Program::id`。
    pub app: String,
    pub name: String,
    pub bounds: Rect,
}

pub fn front_window() -> Result<Window, String> {
    let Listed { id, pid, bounds, .. } = front_one().ok_or("window:none")?;
    let app = program(pid).unwrap_or_default();
    Ok(Window { id, bounds, app: app.id, name: app.name })
}

/// 屏幕上的一个窗口。
#[derive(Debug, Clone, Copy)]
pub struct Listed {
    pub id: u32,
    pub pid: i32,
    pub bounds: Rect,
}

/// 窗口句柄只有低 32 位有用，按有符号数放大就是原来的。
fn window(id: u32) -> HWND {
    HWND(id as i32 as isize as *mut _)
}

fn rect(r: RECT) -> Rect {
    Rect { x: r.left.into(), y: r.top.into(), w: (r.right - r.left).into(), h: (r.bottom - r.top).into() }
}

fn attribute<T: Default>(window: HWND, what: DWMWINDOWATTRIBUTE) -> Option<T> {
    let mut value = T::default();
    unsafe { DwmGetWindowAttribute(window, what, (&raw mut value).cast(), size_of::<T>() as u32) }.ok()?;
    Some(value)
}

/// 看得见的边框。系统说的窗口大小还算上了一圈看不见的边。
fn bounds(window: HWND) -> Rect {
    attribute(window, DWMWA_EXTENDED_FRAME_BOUNDS).map_or_else(|| outer(window), rect)
}

fn outer(window: HWND) -> Rect {
    let mut r = RECT::default();
    _ = unsafe { GetWindowRect(window, &mut r) };
    rect(r)
}

/// 用户看得到、能摆的窗口。
fn look(window: HWND) -> Option<Listed> {
    unsafe {
        if !IsWindowVisible(window).as_bool() || IsIconic(window).as_bool() || attribute::<u32>(window, DWMWA_CLOAKED).unwrap_or(0) != 0 {
            return None;
        }
        let style = WINDOW_EX_STYLE(GetWindowLongPtrW(window, GWL_EXSTYLE) as u32);
        let hidden = style.contains(WS_EX_TOOLWINDOW) || style.contains(WS_EX_NOACTIVATE);
        if hidden && !style.contains(WS_EX_APPWINDOW) || ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"].contains(&&*class(window)) {
            return None;
        }
    }
    let (pid, bounds) = (owner(window), bounds(window));
    (pid != std::process::id() as i32 && bounds.w > 1.0 && bounds.h > 1.0).then_some(Listed { id: window.0 as usize as u32, pid, bounds })
}

fn all() -> Vec<HWND> {
    unsafe extern "system" fn add(window: HWND, all: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumWindows` 期间叫，`all` 一直在
        unsafe { &mut *(all.0 as *mut Vec<HWND>) }.push(window);
        true.into()
    }
    let mut all: Vec<HWND> = vec![];
    _ = unsafe { EnumWindows(Some(add), LPARAM(&raw mut all as isize)) };
    all
}

/// 普通窗口，从最上面的开始。
pub fn listed() -> Vec<Listed> {
    all().into_iter().filter_map(look).collect()
}

/// 某个应用的所有窗口，最小化的也算。
pub fn of_program(id: &str) -> Vec<(HWND, i32)> {
    let shown = |w: &HWND| unsafe { IsWindowVisible(*w).as_bool() && GetWindow(*w, GW_OWNER).is_err() };
    all().into_iter().filter(shown).map(|w| (w, owner(w))).filter(|(_, pid)| program(*pid).is_some_and(|p| p.id == id)).collect()
}

/// 这个窗口现在在哪；不在了就是 `None`。
pub fn listed_one(id: u32) -> Option<Listed> {
    look(window(id))
}

/// 光标前面的字。
pub struct Caret {
    pub text: String,
    /// 应用自己说有还没上屏的字。
    pub composing: bool,
}

/// 用户正在打字的输入框。对方 0.2 秒没回答就算没有。
fn field(pid: i32) -> Option<IUIAutomationElement> {
    com();
    unsafe {
        let automation: IUIAutomation = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).ok()?;
        if let Ok(quick) = automation.cast::<IUIAutomation2>() {
            _ = quick.SetConnectionTimeout(200);
            _ = quick.SetTransactionTimeout(200);
        }
        let field = automation.GetFocusedElement().ok()?;
        // 密码框里的不读
        let theirs = field.CurrentProcessId().ok()? == pid;
        (theirs && !field.CurrentIsPassword().ok()?.as_bool()).then_some(field)
    }
}

fn selection(field: &IUIAutomationElement) -> Option<IUIAutomationTextRange> {
    unsafe {
        let pattern: IUIAutomationTextPattern = field.GetCurrentPatternAs(UIA_TextPatternId).ok()?;
        pattern.GetSelection().ok()?.GetElement(0).ok()
    }
}

/// 应用 `pid` 里光标前面最多 `most` 个字。不让读，或者选中了一段，就是 `None`。
pub fn caret(pid: i32, most: usize) -> Option<Caret> {
    let field = field(pid)?;
    let range = selection(&field)?;
    unsafe {
        if range.CompareEndpoints(TextPatternRangeEndpoint_Start, &range, TextPatternRangeEndpoint_End).ok()? != 0 {
            return None;
        }
        range.MoveEndpointByUnit(TextPatternRangeEndpoint_Start, TextUnit_Character, -(most as i32)).ok()?;
        let text = range.GetText(-1).ok()?.to_string();
        let composition = field.GetCurrentPatternAs::<IUIAutomationTextEditPattern>(UIA_TextEditPatternId).and_then(|edit| edit.GetActiveComposition());
        let composing = composition.and_then(|range| range.GetText(1)).is_ok_and(|text| !text.is_empty());
        Some(Caret { text, composing })
    }
}

/// 用户正在用的应用里选中的文字。
pub fn selected_text() -> Option<String> {
    let range = selection(&field(front_one()?.pid)?)?;
    unsafe { range.GetText(-1) }.ok().map(|text| text.to_string())
}

/// 用户正在打字的地方。
#[derive(Debug, Clone, Copy)]
pub enum Typing {
    /// 光标，或者装着它的单行输入框。
    Caret(Rect),
    /// 应用不说光标在哪，只知道是哪个窗口。
    Window(Rect),
}

pub fn typing_at() -> Option<Typing> {
    let front = front_one()?;
    old_caret(front).or_else(|| new_caret(front.pid)).filter(is_caret).map(Typing::Caret).or(Some(Typing::Window(front.bounds)))
}

/// 老式的光标，系统知道在哪。
fn old_caret(front: Listed) -> Option<Rect> {
    let mut info = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
    unsafe {
        GetGUIThreadInfo(GetWindowThreadProcessId(window(front.id), None), &mut info).ok()?;
        if info.hwndCaret.is_invalid() || info.rcCaret.bottom <= info.rcCaret.top {
            return None;
        }
        let mut at = POINT { x: info.rcCaret.left, y: info.rcCaret.top };
        ClientToScreen(info.hwndCaret, &mut at).as_bool().then(|| Rect { x: at.x.into(), y: at.y.into(), w: 0.0, h: (info.rcCaret.bottom - info.rcCaret.top).into() })
    }
}

fn new_caret(pid: i32) -> Option<Rect> {
    let field = field(pid)?;
    let first = |range: &IUIAutomationTextRange| unsafe {
        let list = range.GetBoundingRectangles().ok()?;
        let mut data = std::ptr::null_mut();
        let count = SafeArrayGetUBound(list, 1).ok()? + 1;
        SafeArrayAccessData(list, &mut data).ok()?;
        let numbers = std::slice::from_raw_parts(data.cast::<f64>(), count.max(0) as usize);
        let found = numbers.first_chunk::<4>().map(|r| Rect::from(*r));
        _ = SafeArrayUnaccessData(list);
        _ = SafeArrayDestroy(list);
        found
    };
    let of_text = || {
        let range = selection(&field)?;
        if let Some(r) = first(&range).filter(|r| r.h > 0.0) {
            return Some(r);
        }
        // 光标没有大小，要看它后面那个字；后面没有字，就看前面那个
        unsafe {
            let next = range.Clone().ok()?;
            next.MoveEndpointByUnit(TextPatternRangeEndpoint_End, TextUnit_Character, 1).ok()?;
            if let Some(r) = first(&next).filter(|r| r.w > 0.0) {
                return Some(Rect { w: 0.0, ..r });
            }
            range.MoveEndpointByUnit(TextPatternRangeEndpoint_Start, TextUnit_Character, -1).ok()?;
        }
        first(&range).filter(|r| r.w > 0.0).map(|r| Rect { x: r.right(), w: 0.0, ..r })
    };
    // 单行的输入框，知道框在哪也行
    of_text().or_else(|| unsafe { field.CurrentBoundingRectangle() }.ok().map(rect))
}

/// 不知道的时候，有的应用会答一个空的、或者整页那么大的框。
fn is_caret(r: &Rect) -> bool {
    monitors().iter().any(|(s, scale)| s.frame.contains(r.x, r.y) && (4.0..=80.0).contains(&(r.h / scale)))
}

/// 输入法的候选框正开着。系统没有公开的问法，按窗口种类的名字认。
/// shortcut: 名字没在真机上核对过；认不出的输入法，会在拼写时就展开片段，遇到了把它的名字加进来。
pub fn choosing(_: i32, _: &str) -> bool {
    all().into_iter().any(|w| {
        let shown = unsafe { IsWindowVisible(w) }.as_bool() && attribute::<u32>(w, DWMWA_CLOAKED).unwrap_or(0) == 0;
        shown && {
            let (class, r) = (class(w).to_lowercase(), outer(w));
            r.w >= 40.0 && r.h >= 20.0 && ["candidate", "sopy_comp", "sogou", "qqpinyin", "baidupinyin"].iter().any(|name| class.contains(name))
        }
    })
}

/// 一个窗口，拖动时一直拿着它，不用每次重找。
#[derive(Clone)]
pub struct Handle(u32);

pub fn handle(id: u32) -> Result<Handle, String> {
    unsafe { IsWindow(Some(window(id))) }.as_bool().then_some(Handle(id)).ok_or_else(|| "window:gone".into())
}

/// 要摆的位置，换成系统要的：加上那圈看不见的边。
fn place(window: HWND, to: Rect, resize: bool, wait: bool) -> Result<(), String> {
    let (seen, real) = (bounds(window), outer(window));
    let (left, top) = (seen.x - real.x, seen.y - real.y);
    let (w, h) = (to.w + real.w - seen.w, to.h + real.h - seen.h);
    let mut how = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    if !resize {
        how |= SWP_NOSIZE;
    }
    if !wait {
        how |= SWP_ASYNCWINDOWPOS;
    }
    let done = unsafe { SetWindowPos(window, None, (to.x - left).round() as i32, (to.y - top).round() as i32, w.round() as i32, h.round() as i32, how) };
    // 管理员身份的窗口，普通身份的 Atlas 动不了
    done.map_err(|_| "system:partial".into())
}

impl Handle {
    /// 放过去，不检查放得准不准。
    pub fn put(&self, to: Rect, resize: bool) {
        let window = window(self.0);
        if unsafe { IsZoomed(window) }.as_bool() {
            _ = unsafe { ShowWindowAsync(window, SW_RESTORE) };
        }
        _ = place(window, to, resize, false);
    }
    /// 放到最前面。
    pub fn raise(&self) {
        let window = window(self.0);
        unsafe {
            if IsIconic(window).as_bool() {
                _ = ShowWindowAsync(window, SW_RESTORE);
            }
            if !SetForegroundWindow(window).as_bool() {
                // 系统只让刚收到按键的程序换最前面的窗口，所以先给自己按一个没用的键
                let ki = KEYBDINPUT { wVk: VIRTUAL_KEY(0xE8), dwExtraInfo: crate::typing::OURS, ..Default::default() };
                let up = KEYBDINPUT { dwFlags: KEYEVENTF_KEYUP, ..ki };
                let press = |ki| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki } };
                SendInput(&[press(ki), press(up)], size_of::<INPUT>() as i32);
                _ = SetForegroundWindow(window);
            }
        }
    }
    pub fn title(&self) -> String {
        let mut title = vec![0; 512];
        let length = unsafe { GetWindowTextW(window(self.0), &mut title) };
        String::from_utf16_lossy(&title[..length.max(0) as usize])
    }
    pub fn minimize(&self) {
        _ = unsafe { ShowWindowAsync(window(self.0), SW_MINIMIZE) };
    }
    /// 别的应用没有统一的全屏，用最大化代替。
    pub fn toggle_full_screen(&self) {
        let window = window(self.0);
        _ = unsafe { ShowWindowAsync(window, if IsZoomed(window).as_bool() { SW_RESTORE } else { SW_MAXIMIZE }) };
    }
}

/// 移动后读回真实位置，不对就再试一次。返回原来的和现在的位置。
pub fn move_window(id: u32, target: Rect) -> Result<(Rect, Rect), String> {
    handle(id)?;
    let window = window(id);
    if unsafe { IsHungAppWindow(window) }.as_bool() {
        return Err("window:none".into());
    }
    let before = bounds(window);
    if unsafe { IsZoomed(window).as_bool() || IsIconic(window).as_bool() } {
        _ = unsafe { ShowWindow(window, SW_RESTORE) };
    }
    let screens = screens();
    let area = screens.get(screen_of(&screens, target)).map_or(target, |s| s.area);
    // 大小固定的窗口只移不改
    let resize = unsafe { GetWindowLongPtrW(window, GWL_STYLE) } as u32 & WS_THICKFRAME.0 != 0;
    let mut now = before;
    for attempt in 0..3 {
        if attempt > 0 {
            sleep(Duration::from_millis(40));
        }
        // 换到缩放不一样的屏幕时，对方会自己改一次大小，所以摆两遍
        place(window, target, resize, true)?;
        place(window, target, resize, true)?;
        now = bounds(window);
        let wanted = settle(area, target, now);
        if (wanted.x - now.x).abs() > 1.0 || (wanted.y - now.y).abs() > 1.0 {
            place(window, wanted, false, true)?;
            now = bounds(window);
        }
        if now.near(&target, 1.0) || !resize {
            break;
        }
    }
    Ok((before, now))
}

/// 浮在别的窗口上面；`None` 是换成相反的。返回现在是不是。
pub fn on_top(id: u32, want: Option<bool>) -> Result<bool, String> {
    handle(id)?;
    let window = window(id);
    let is = || WINDOW_EX_STYLE(unsafe { GetWindowLongPtrW(window, GWL_EXSTYLE) } as u32).contains(WS_EX_TOPMOST);
    let want = want.unwrap_or(!is());
    let place = if want { HWND_TOPMOST } else { HWND_NOTOPMOST };
    _ = unsafe { SetWindowPos(window, Some(place), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
    if is() == want { Ok(want) } else { Err("system:partial".into()) }
}
