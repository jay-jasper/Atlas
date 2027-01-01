//! 窗口是哪个应用的、最前面的是谁、是不是正在输密码。应用编号的算法和 `atlas-native` 的 `win/ax.rs` 一样。

use std::{
    collections::HashMap,
    ffi::c_void,
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock, Mutex, Once,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

use windows::{
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, RECT},
        Graphics::{Dwm::*, Gdi::*},
        Storage::{FileSystem::*, Packaging::Appx::GetApplicationUserModelId},
        System::{
            Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoTaskMemFree},
            Diagnostics::ToolHelp::*,
            Threading::*,
        },
        UI::{Accessibility::*, HiDpi::*, Shell::*, WindowsAndMessaging::*},
    },
    core::{BOOL, HSTRING, Interface, PWSTR},
};

use super::{
    line::{self, com},
    switcher_rules::Box as Frame,
};

#[derive(Debug, Default)]
pub struct App {
    pub pid: u32,
    /// 商店应用是系统给的编号，别的是小写的程序文件名，例如 `notepad.exe`。
    pub id: String,
    pub path: PathBuf,
}

fn text(buffer: &[u16]) -> String {
    String::from_utf16_lossy(&buffer[..buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len())])
}
pub fn lock<T>(of: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    of.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn app(pid: u32) -> Option<App> {
    // SAFETY: 句柄用完就关；长度都照实写了
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut buffer, mut length) = (vec![0; 1024], 1024);
        let path = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut length).ok().map(|()| PathBuf::from(text(&buffer[..length as usize])));
        let (mut id, mut length) = (vec![0; 256], 256);
        let store = GetApplicationUserModelId(process, &mut length, Some(PWSTR(id.as_mut_ptr()))).is_ok().then(|| text(&id));
        _ = CloseHandle(process);
        let path = path?;
        Some(App { pid, id: store.unwrap_or(path.file_name()?.to_string_lossy().to_lowercase()), path })
    }
}
/// 应用的名字。要读文件，同一个应用只问一次。
pub fn name(app: &App) -> String {
    static NAMES: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);
    if let Some(known) = lock(&NAMES).get(&app.id) {
        return known.clone();
    }
    let store = app.id.contains('!').then(|| shell_name(&app.id)).flatten();
    let name = store.or_else(|| described(&app.path)).unwrap_or_else(|| app.path.file_stem().unwrap_or_default().to_string_lossy().into_owned());
    lock(&NAMES).insert(app.id.clone(), name.clone());
    name
}
fn shell_name(id: &str) -> Option<String> {
    com();
    // SAFETY: 系统给的字用完就放掉
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(format!("shell:AppsFolder\\{id}")), None).ok()?;
        let name = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
        let found = name.to_string().ok();
        CoTaskMemFree(Some(name.0.cast()));
        found
    }
}
/// 程序文件里写的名字。
fn described(path: &Path) -> Option<String> {
    let path = HSTRING::from(path);
    // SAFETY: `info` 在读完以前一直在，长度是系统给的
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

/// 窗口句柄只有低 32 位有用，按有符号数放大就是原来的。
pub fn window(id: u32) -> HWND {
    HWND(id as i32 as isize as *mut c_void)
}
pub fn id_of(window: HWND) -> u32 {
    window.0 as usize as u32
}
pub fn pid_of(window: HWND) -> u32 {
    let mut pid = 0;
    // SAFETY: 窗口没了就是 0
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    pid
}
pub fn class(window: HWND) -> String {
    let mut name = [0; 256];
    // SAFETY: 长度照实给
    let length = unsafe { GetClassNameW(window, &mut name) };
    String::from_utf16_lossy(&name[..length.max(0) as usize])
}
pub fn title(window: HWND) -> String {
    let mut title = vec![0; 512];
    // SAFETY: 长度照实给。别的程序的窗口从系统的记录里读，它卡着也不会跟着等
    let length = unsafe { GetWindowTextW(window, &mut title) };
    String::from_utf16_lossy(&title[..length.max(0) as usize])
}
/// 商店应用的外框归系统的一个程序，真正的在里面。
fn owner(window: HWND) -> u32 {
    let pid = pid_of(window);
    if class(window) != "ApplicationFrameWindow" {
        return pid;
    }
    unsafe extern "system" fn look(child: HWND, found: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumChildWindows` 期间叫，`found` 一直在
        let found = unsafe { &mut *(found.0 as *mut (u32, u32)) };
        found.1 = pid_of(child);
        (found.1 == found.0).into()
    }
    let mut found = (pid, pid);
    // SAFETY: 同上
    _ = unsafe { EnumChildWindows(Some(window), Some(look), LPARAM(&raw mut found as isize)) };
    found.1
}
/// 这个窗口是哪个应用的。问过的记着：钩子里也要问，要快。
pub fn app_of(window: HWND) -> Arc<App> {
    static KNOWN: LazyLock<Mutex<HashMap<(u32, u32), Arc<App>>>> = LazyLock::new(Mutex::default);
    let key = (id_of(window), pid_of(window));
    if let Some(known) = lock(&KNOWN).get(&key) {
        return known.clone();
    }
    let found = Arc::new(app(owner(window)).unwrap_or_default());
    // 商店应用刚打开时里面还是空的，下次再问
    if !found.id.is_empty() && found.id != "applicationframehost.exe" {
        let mut known = lock(&KNOWN);
        if known.len() > 500 {
            known.clear();
        }
        known.insert(key, found.clone());
    }
    found
}
pub fn front() -> Arc<App> {
    // SAFETY: 没有参数
    app_of(unsafe { GetForegroundWindow() })
}

/// 屏幕上这个点是哪个应用的窗口。
pub fn under(x: i32, y: i32) -> Arc<App> {
    // SAFETY: 没有窗口就是空的
    app_of(unsafe { GetAncestor(WindowFromPoint(windows::Win32::Foundation::POINT { x, y }), GA_ROOT) })
}

/// 把 Atlas 自己（启动我们的那个程序）和我们自己跳过。工具的面板开着时，用户说的“正在用的应用”是它下面那个。
pub fn ours(pid: u32) -> bool {
    static PARENT: LazyLock<u32> = LazyLock::new(|| parent().unwrap_or(0));
    pid == std::process::id() || pid == *PARENT
}
fn parent() -> Option<u32> {
    // SAFETY: 句柄用完就关；大小照实写了
    unsafe {
        let all = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut one = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(all, &mut one).is_ok();
        while more && one.th32ProcessID != std::process::id() {
            more = Process32NextW(all, &mut one).is_ok();
        }
        _ = CloseHandle(all);
        more.then_some(one.th32ParentProcessID)
    }
}

pub fn attribute<T: Default>(window: HWND, what: DWMWINDOWATTRIBUTE) -> Option<T> {
    let mut value = T::default();
    // SAFETY: 大小就是 `T` 的
    unsafe { DwmGetWindowAttribute(window, what, (&raw mut value).cast(), size_of::<T>() as u32) }.ok()?;
    Some(value)
}
pub fn frame(r: RECT) -> Frame {
    Frame::new(r.left as f32, r.top as f32, (r.right - r.left) as f32, (r.bottom - r.top) as f32)
}
/// 看得见的边框。系统说的窗口大小还算上了一圈看不见的边。
pub fn bounds(window: HWND) -> Frame {
    frame(attribute(window, DWMWA_EXTENDED_FRAME_BOUNDS).unwrap_or_else(|| {
        let mut r = RECT::default();
        // SAFETY: `r` 一直在
        _ = unsafe { GetWindowRect(window, &mut r) };
        r
    }))
}

/// 一块屏：整块、去掉任务栏的、每点几个像素。
#[derive(Clone, Copy, Debug)]
pub struct Screen {
    pub whole: Frame,
    pub area: Frame,
    pub scale: f32,
}
fn screen(monitor: HMONITOR) -> Option<Screen> {
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let (mut x, mut y) = (96, 96);
    // SAFETY: 大小照实写了
    unsafe {
        GetMonitorInfoW(monitor, &mut info).as_bool().then_some(())?;
        _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y);
    }
    Some(Screen { whole: frame(info.rcMonitor), area: frame(info.rcWork), scale: x.max(48) as f32 / 96.0 })
}
pub fn screens() -> Vec<Screen> {
    unsafe extern "system" fn add(monitor: HMONITOR, _: HDC, _: *mut RECT, all: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumDisplayMonitors` 期间叫，`all` 一直在
        unsafe { &mut *(all.0 as *mut Vec<Screen>) }.extend(screen(monitor));
        true.into()
    }
    let mut all: Vec<Screen> = vec![];
    // SAFETY: 同上
    _ = unsafe { EnumDisplayMonitors(None, None, Some(add), LPARAM(&raw mut all as isize)) };
    all
}
/// 窗口在的那块屏。
pub fn screen_of(window: HWND) -> Option<Screen> {
    // SAFETY: 总会给一块最近的
    screen(unsafe { MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST) })
}
/// 指针在的那块屏。
pub fn screen_here() -> Option<Screen> {
    let (x, y) = line::pointer();
    // SAFETY: 总会给一块最近的
    screen(unsafe { MonitorFromPoint(windows::Win32::Foundation::POINT { x, y }, MONITOR_DEFAULTTONEAREST) })
}

// 正在输密码

static SECRET: AtomicBool = AtomicBool::new(false);
static CHANGED: AtomicBool = AtomicBool::new(true);
/// 光标在密码框里。Windows 没有“谁都收不到按键”的状态，只能看光标在哪；换了框以后隔一小会儿才知道，应用不说的认不出来。
pub fn secret() -> bool {
    SECRET.load(Ordering::Relaxed)
}
/// 开始看光标在哪个框。用着规则的才开，开了就一直看到程序退出。
pub fn watch_secret() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| _ = thread::Builder::new().name("secret".into()).spawn(secrets));
}
fn secrets() {
    unsafe extern "system" fn changed(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
        CHANGED.store(true, Ordering::Relaxed);
    }
    com();
    let watch = |event| {
        // SAFETY: 回调是静态的函数，在这条线上叫；跟着程序一起没
        unsafe { SetWinEventHook(event, event, None, Some(changed), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS) };
    };
    watch(EVENT_OBJECT_FOCUS);
    watch(EVENT_SYSTEM_FOREGROUND);
    let ask = automation();
    line::pump(|| {
        if CHANGED.swap(false, Ordering::Relaxed) {
            SECRET.store(in_secret(ask.as_ref()), Ordering::Relaxed);
        }
        Some(2000)
    });
}
fn in_secret(ask: Option<&IUIAutomation>) -> bool {
    let mut info = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
    // SAFETY: 大小照实写了
    unsafe {
        // 老式的输入框，系统自己就知道
        if GetGUIThreadInfo(GetWindowThreadProcessId(GetForegroundWindow(), None), &mut info).is_ok() && class(info.hwndFocus).to_lowercase().contains("edit") {
            return GetWindowLongPtrW(info.hwndFocus, GWL_STYLE) & 0x20 != 0; // ES_PASSWORD
        }
        ask.and_then(|ask| ask.GetFocusedElement().ok()?.CurrentIsPassword().ok()).is_some_and(BOOL::as_bool)
    }
}
/// 读别的应用的界面用的。对方 0.3 秒不回答就不等了。
pub fn automation() -> Option<IUIAutomation> {
    com();
    // SAFETY: 这条线已经说过要用系统组件
    unsafe {
        let ask: IUIAutomation = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).ok()?;
        if let Ok(quick) = ask.cast::<IUIAutomation2>() {
            _ = quick.SetConnectionTimeout(300);
            _ = quick.SetTransactionTimeout(300);
        }
        Some(ask)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_what_program_it_is() {
        let me = app(std::process::id()).unwrap();
        assert!(me.id.starts_with("atlas_work") && me.id.ends_with(".exe") && me.path.exists());
        assert!(!name(&me).is_empty());
        assert!(app(0).is_none());
        assert!(ours(std::process::id()) && parent().is_some());
    }
    #[test]
    fn handles_survive_the_trip() {
        for id in [0u32, 0x1234, 0xFFFF_FFFE] {
            assert_eq!(id_of(window(id)), id);
        }
        // 没有这个窗口也不会出错
        assert_eq!((pid_of(window(0)), title(window(0)), class(window(0))), (0, String::new(), String::new()));
    }
}
