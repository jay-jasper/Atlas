//! Windows 上的部分：窗口、画图、抓屏、认字、剪贴板。没在真机上跑过。
//! 坐标分两种：整个桌面的用像素（几块屏幕缩放不一样，没有统一的点），窗口里面的用点，一点是 `dpi` 个像素。

use std::{ffi::c_void, os::windows::ffi::OsStrExt, path::{Path, PathBuf}};

use tool::Problem;
use windows::{
    Win32::{
        Foundation::*,
        Graphics::{Dwm::*, Gdi::*},
        Storage::FileSystem::*,
        System::{Com::*, SystemInformation::OSVERSIONINFOW, Threading::*},
        UI::{HiDpi::*, Input::KeyboardAndMouse::*, Shell::*, WindowsAndMessaging::*},
    },
    core::{BOOL, GUID, HSTRING, PCWSTR, PWSTR, w},
};

use crate::geo::{Open, Point, Rect, pt, rect};

pub mod audio;
pub mod bin;
pub mod board;
pub mod cards;
pub mod face;
pub mod film;
pub mod grab;
pub mod hint;
mod late;
pub mod paint;
pub mod see;
pub mod ui;

pub type Did<T> = windows::core::Result<T>;
/// 系统报的错，换成给用户看的话。
pub fn wrong(e: windows::core::Error) -> Problem {
    Problem(e.message())
}
pub fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}
pub fn wide_path(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}
/// 程序一开始就叫：坐标都要真的像素，用系统组件前要先说一声。
pub fn start() {
    // SAFETY: 都是只改这个程序自己的设置，失败了不要紧
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let _ = windows::Win32::System::Ole::OleInitialize(None);
    }
    paint::ready();
}
/// 用系统组件前，每条线都要先说一声。界面那条线已经说过了，会失败，不要紧。
pub fn com() {
    // SAFETY: 线结束时系统收走
    unsafe { let _ = CoInitializeEx(None, COINIT_MULTITHREADED); }
}
/// 系统是第几版，例如 19041 是 Win10 2004，22000 起是 Win11。
pub fn build() -> u32 {
    let mut about = OSVERSIONINFOW { dwOSVersionInfoSize: size_of::<OSVERSIONINFOW>() as u32, ..Default::default() };
    // SAFETY: 结构体在，大小写对了。GetVersionEx 会按程序清单说假话，这个不会
    unsafe { let _ = windows::Wdk::System::SystemServices::RtlGetVersion(&mut about); }
    about.dwBuildNumber
}
pub fn known_folder(id: &GUID) -> Option<PathBuf> {
    // SAFETY: 拿到的字用完还给系统
    unsafe {
        let text = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let path = text.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(text.0 as *const c_void));
        path
    }
}

#[derive(Clone, Debug)]
pub struct Monitor {
    pub handle: HMONITOR,
    /// 整块，和让开任务栏的。整个桌面的像素。
    pub all: Rect,
    pub work: Rect,
    pub dpi: f64,
    /// 系统给的名字，例如 `\\.\DISPLAY1`。
    pub name: [u16; 32],
}
pub fn from_rect(r: RECT) -> Rect {
    Rect::edges(r.left.into(), r.top.into(), r.right.into(), r.bottom.into())
}
pub fn monitors() -> Vec<Monitor> {
    extern "system" fn each(handle: HMONITOR, _: HDC, _: *mut RECT, out: LPARAM) -> BOOL {
        // SAFETY: `out` 是下面那个数组，枚举完才放
        unsafe {
            let mut about = MONITORINFOEXW { monitorInfo: MONITORINFO { cbSize: size_of::<MONITORINFOEXW>() as u32, ..Default::default() }, ..Default::default() };
            if GetMonitorInfoW(handle, (&raw mut about).cast()).as_bool() {
                let (mut x, mut y) = (96, 96);
                let _ = GetDpiForMonitor(handle, MDT_EFFECTIVE_DPI, &mut x, &mut y);
                (*(out.0 as *mut Vec<Monitor>)).push(Monitor { handle, all: from_rect(about.monitorInfo.rcMonitor), work: from_rect(about.monitorInfo.rcWork), dpi: f64::from(x) / 96.0, name: about.szDevice });
            }
        }
        true.into()
    }
    let mut all: Vec<Monitor> = vec![];
    // SAFETY: 回调只在这一句里跑
    unsafe { let _ = EnumDisplayMonitors(None, None, Some(each), LPARAM((&raw mut all) as isize)); }
    all
}
pub fn mouse() -> Point {
    let mut p = POINT::default();
    // SAFETY: 只写进 `p`
    unsafe { let _ = GetCursorPos(&mut p); }
    pt(p.x.into(), p.y.into())
}
/// 鼠标在哪块屏幕。
pub fn here() -> Option<Monitor> {
    let (p, all) = (mouse(), monitors());
    all.iter().find(|m| m.all.has(p)).or(all.first()).cloned()
}
/// 占得最多的那块屏幕。
pub fn screen_of(r: Rect) -> Option<Monitor> {
    monitors().into_iter().max_by(|a, b| a.all.cut(r).area().total_cmp(&b.all.cut(r).area()))
}

fn program(pid: u32) -> Option<PathBuf> {
    // SAFETY: 句柄用完就关，长度是缓冲区的
    unsafe {
        let one = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut path, mut long) = (vec![0u16; 1024], 1024);
        let done = QueryFullProcessImageNameW(one, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut long);
        let _ = CloseHandle(one);
        done.ok()?;
        Some(PathBuf::from(String::from_utf16_lossy(&path[..long as usize])))
    }
}
/// 应用叫什么：文件里写的说明，没有就用文件名。
fn app_name(path: &Path) -> String {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    // SAFETY: 读出来的两段都在 `data` 里，用完才放
    let found = unsafe {
        let file = HSTRING::from(path);
        let long = GetFileVersionInfoSizeW(&file, None);
        let mut data = vec![0u8; long as usize];
        let read = |data: &[u8], name: &str| {
            let (mut at, mut size) = (std::ptr::null_mut(), 0);
            VerQueryValueW(data.as_ptr().cast(), &HSTRING::from(name), &mut at, &mut size).as_bool().then_some((at, size as usize)).filter(|f| f.1 > 0)
        };
        (long > 0 && GetFileVersionInfoW(&file, None, long, data.as_mut_ptr().cast()).is_ok()).then(|| {
            let (at, _) = read(&data, "\\VarFileInfo\\Translation")?;
            let code = std::slice::from_raw_parts(at.cast::<u16>(), 2);
            let (at, size) = read(&data, &format!("\\StringFileInfo\\{:04x}{:04x}\\FileDescription", code[0], code[1]))?;
            Some(String::from_utf16_lossy(std::slice::from_raw_parts(at.cast::<u16>(), size)).trim_end_matches('\0').trim().to_owned())
        }).flatten()
    };
    found.filter(|name| !name.is_empty()).unwrap_or(stem)
}
/// 窗口看得见的那块，不算外面透明的边。
pub fn frame_of(window: HWND) -> Rect {
    let mut r = RECT::default();
    // SAFETY: 大小写对了；失败就用普通的
    unsafe { if DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, (&raw mut r).cast(), size_of::<RECT>() as u32).is_err() { let _ = GetWindowRect(window, &mut r); } }
    from_rect(r)
}
/// 屏幕上的窗口，前面的在前。同一个程序文件开的（例如角上的卡片）不算。
pub fn windows() -> Vec<Open> {
    extern "system" fn each(window: HWND, out: LPARAM) -> BOOL {
        // SAFETY: `out` 是下面那个数组
        unsafe { (*(out.0 as *mut Vec<HWND>)).push(window) }
        true.into()
    }
    let mut all: Vec<HWND> = vec![];
    // SAFETY: 回调只在这一句里跑
    unsafe { let _ = EnumWindows(Some(each), LPARAM((&raw mut all) as isize)); }
    let me = std::env::current_exe().ok();
    let mut known: std::collections::HashMap<u32, (bool, String)> = Default::default();
    all.into_iter().filter_map(|window| {
        // SAFETY: 都只是问窗口现在怎样，窗口没了就问不到
        let (shown, class, pid) = unsafe {
            let (mut cloaked, mut class, mut pid) = (0u32, [0u16; 64], 0);
            let _ = DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&raw mut cloaked).cast(), 4);
            let long = GetClassNameW(window, &mut class);
            GetWindowThreadProcessId(window, Some(&mut pid));
            let through = GetWindowLongPtrW(window, GWL_EXSTYLE) as u32 & (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0) == WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0;
            (IsWindowVisible(window).as_bool() && !IsIconic(window).as_bool() && cloaked == 0 && !through, String::from_utf16_lossy(&class[..long.max(0) as usize]), pid)
        };
        if !shown || ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"].contains(&class.as_str()) { return None }
        let frame = frame_of(window);
        if frame.w <= 40.0 || frame.h <= 24.0 { return None }
        let (ours, app) = known.entry(pid).or_insert_with(|| { let path = program(pid); (path.is_some() && path == me, path.map(|p| app_name(&p)).unwrap_or_default()) }).clone();
        // `#32768` 是系统的菜单；提示和下拉的也是临时冒出来的
        let top = class == "#32768" || class.starts_with("tooltips_class") || class == "ComboLBox" || class.starts_with("Xaml_WindowedPopup");
        (!ours).then_some(Open { frame, id: window.0 as isize, top, app })
    }).collect()
}

pub fn send(keys: &[INPUT]) {
    // SAFETY: 数组在，大小对
    unsafe { SendInput(keys, size_of::<INPUT>() as i32); }
}
/// 叫到最前面，键盘给它。
pub fn front(window: HWND) {
    // SAFETY: 窗口没了就只是失败
    unsafe {
        if SetForegroundWindow(window).as_bool() { return }
        // 系统只让刚收到按键的程序换最前面的窗口，所以先给自己按一个没用的键
        let ki = KEYBDINPUT { wVk: VIRTUAL_KEY(0xE8), ..Default::default() };
        let one = |ki| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki } };
        send(&[one(ki), one(KEYBDINPUT { dwFlags: KEYEVENTF_KEYUP, ..ki })]);
        let _ = SetForegroundWindow(window);
    }
}
/// 用户刚才在用的窗口。做完还给它。
pub fn current() -> HWND {
    // SAFETY: 没有参数
    unsafe { GetForegroundWindow() }
}
/// 在文件资源管理器里指给用户看，几个文件一起选中。
pub fn show_files(files: &[PathBuf]) {
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    let mut folders: Vec<(&Path, Vec<&PathBuf>)> = vec![];
    for file in files {
        let folder = file.parent().unwrap_or(file);
        match folders.iter_mut().find(|f| f.0 == folder) { Some(old) => old.1.push(file), None => folders.push((folder, vec![file])) }
    }
    // SAFETY: 编号列表都由系统给，用完还回去
    unsafe {
        let id = |path: &Path| { let mut id: *mut ITEMIDLIST = std::ptr::null_mut(); SHParseDisplayName(&HSTRING::from(path), None, &mut id, 0, None).ok().map(|()| id) };
        for (folder, files) in folders {
            let Some(place) = id(folder) else { continue };
            let some: Vec<*mut ITEMIDLIST> = files.iter().filter_map(|f| id(f)).collect();
            let list: Vec<*const ITEMIDLIST> = some.iter().map(|i| i.cast_const()).collect();
            let _ = SHOpenFolderAndSelectItems(place, Some(&list), 0);
            for one in some.into_iter().chain([place]) { CoTaskMemFree(Some(one.cast())) }
        }
    }
}
/// 问存到哪。不存了是空的。
pub fn ask_save(owner: Option<HWND>, name: &str) -> Option<PathBuf> {
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    // SAFETY: 名字和格式的字都活到窗口关掉
    unsafe {
        let ask: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        let kinds = [COMDLG_FILTERSPEC { pszName: w!("PNG"), pszSpec: w!("*.png") }, COMDLG_FILTERSPEC { pszName: w!("JPEG"), pszSpec: w!("*.jpg") }];
        ask.SetFileTypes(&kinds).ok()?;
        ask.SetFileTypeIndex(if name.ends_with(".jpg") { 2 } else { 1 }).ok()?;
        ask.SetDefaultExtension(w!("png")).ok()?;
        ask.SetFileName(&HSTRING::from(name)).ok()?;
        ask.Show(owner).ok()?;
        let path = ask.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let found = path.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(path.0 as *const c_void));
        found
    }
}
/// 滚轮，一格是 120。发给鼠标下面的窗口。
pub fn wheel(by: i64) {
    let mi = MOUSEINPUT { mouseData: (by * 120) as i32 as u32, dwFlags: MOUSEEVENTF_WHEEL, dwExtraInfo: OURS, ..Default::default() };
    send(&[INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi } }]);
}
/// 我们自己发的都带这个记号，听的时候认得出来。
pub const OURS: usize = 0x4174_6C61;
pub fn put_mouse(p: Point) {
    // SAFETY: 只挪鼠标
    unsafe { let _ = SetCursorPos(p.x.round() as i32, p.y.round() as i32); }
}
pub fn class(name: &str) -> HSTRING {
    HSTRING::from(name)
}
pub fn pcw(text: &[u16]) -> PCWSTR {
    PCWSTR(text.as_ptr())
}
pub fn none() -> Rect {
    rect(0.0, 0.0, 0.0, 0.0)
}
/// 等系统的异步活要在别的线上：界面这条线一等，系统就没法把结果交回来。
pub fn aside<T: Send + 'static>(job: impl FnOnce() -> T + Send + 'static) -> Result<T, Problem> {
    std::thread::spawn(job).join().map_err(|_| Problem::new("处理过程中出错", "Something went wrong"))
}
/// 系统给文件画的小图，录像的封面用。最长 `longest`。
pub fn thumb(file: &Path, longest: i32) -> Option<crate::pixels::Pixels> {
    com();
    // SAFETY: 位图用完就删
    unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(file), None).ok()?;
        let bitmap = item.GetImage(SIZE { cx: longest, cy: longest }, SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK).ok()?;
        let made = paint::from_bitmap(bitmap).ok();
        let _ = DeleteObject(bitmap.into());
        Some(made?.on([0; 3]).within(longest as usize))
    }
}
/// 旁边那几份设成隐藏，用户在文件夹里看不到。
pub fn hide(file: &Path) {
    // SAFETY: 路径活到这一句完
    unsafe { let _ = SetFileAttributesW(&HSTRING::from(file), FILE_ATTRIBUTE_HIDDEN); }
}
