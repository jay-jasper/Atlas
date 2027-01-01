//! 浮层共用的：有哪几块屏、窗口、消息循环。每件活自己一条线，窗口也归那条线；坐标都是像素，主屏左上角是 0，左边和上边的屏是负的。

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    sync::{Once, atomic::{AtomicU64, Ordering}},
    time::Duration,
};

use serde_json::Value;
use windows::{
    Win32::{
        Foundation::*,
        Globalization::GetUserDefaultUILanguage,
        Graphics::Gdi::*,
        System::{Com::*, LibraryLoader::GetModuleHandleW, Threading::{AttachThreadInput, GetCurrentThreadId}},
        UI::{Controls::WM_MOUSELEAVE, HiDpi::*, Input::{Ime::*, KeyboardAndMouse::*}, WindowsAndMessaging::*},
    },
    core::{BOOL, HSTRING, PCWSTR},
};

use crate::{Trouble, win::screen_rules::{Area, At, area, at, prompt::Spot}};

/// 系统说的错误，写成代号。
pub fn bad(error: windows::core::Error) -> Trouble {
    Trouble(format!("failed:{}", error.message()))
}

/// 这条线能画窗口了：坐标按每块屏自己的像素算，COM 也开好。要第一个建、最后一个放掉。
pub struct Stage {
    before: DPI_AWARENESS_CONTEXT,
    com: bool,
}
impl Stage {
    /// `data` 是这件活的，里面有工具的语言。
    pub fn open(data: &Value) -> Stage {
        CHINESE.set(data["language"].as_str().map(|language| language.starts_with("zh")));
        // SAFETY: 只管当前这条线，放掉时还原
        unsafe { Stage { before: SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2), com: CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok() } }
    }
}
impl Drop for Stage {
    fn drop(&mut self) {
        // SAFETY: 和 `open` 在同一条线上，一次对一次
        unsafe {
            if self.com {
                CoUninitialize();
            }
            SetThreadDpiAwarenessContext(self.before);
        }
    }
}

/// 屏幕只有一个的那些：后来的一开，先来的就知道自己该收了。
pub struct Turn(&'static AtomicU64, u64);
impl Turn {
    pub fn take(all: &'static AtomicU64) -> Turn {
        Turn(all, all.fetch_add(1, Ordering::SeqCst) + 1)
    }
    pub fn lost(&self) -> bool {
        self.0.load(Ordering::SeqCst) != self.1
    }
}

/// 屏幕上的话用中文还是英文：照工具的语言，`Stage::open` 时记下；没说的照系统的。
pub fn chinese() -> bool {
    // SAFETY: 没有参数，只读
    CHINESE.get().unwrap_or_else(|| unsafe { GetUserDefaultUILanguage() & 0x3FF == 0x04 })
}
pub fn words<'a>(zh: &'a str, en: &'a str) -> &'a str {
    if chinese() { zh } else { en }
}
/// 用户在系统设置里关掉了动画效果。
pub fn still() -> bool {
    let mut on = BOOL(1);
    // SAFETY: 系统往 `on` 里写一个 BOOL
    _ = unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some((&raw mut on).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    !on.as_bool()
}

// MARK: 屏幕

pub fn of(r: RECT) -> Area {
    area(r.left.into(), r.top.into(), (r.right - r.left).into(), (r.bottom - r.top).into())
}
fn about(monitor: HMONITOR) -> Option<(bool, Spot)> {
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let (mut dpi, mut same) = (96, 96);
    // SAFETY: 大小照实写了，都是往本函数的变量里写
    unsafe {
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return None;
        }
        _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut same);
    }
    Some((info.dwFlags & MONITORINFOF_PRIMARY != 0, Spot { all: of(info.rcMonitor), work: of(info.rcWork), scale: f64::from(dpi) / 96.0 }))
}
/// 所有屏幕，主屏第一个，别的从左到右，和界面框架排得一样。
pub fn screens() -> Vec<Spot> {
    unsafe extern "system" fn add(monitor: HMONITOR, _: HDC, _: *mut RECT, all: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumDisplayMonitors` 期间叫，`all` 一直在
        unsafe { &mut *(all.0 as *mut Vec<(bool, Spot)>) }.extend(about(monitor));
        true.into()
    }
    let mut all: Vec<(bool, Spot)> = vec![];
    // SAFETY: 回调只在这次调用里用 `all`
    _ = unsafe { EnumDisplayMonitors(None, None, Some(add), LPARAM(&raw mut all as isize)) };
    all.sort_by_key(|(first, one)| (!first, one.all.x as i64, one.all.y as i64));
    all.into_iter().map(|(_, one)| one).collect()
}
pub fn screen_at(p: At) -> Spot {
    // SAFETY: 总会给最近的一块
    let monitor = unsafe { MonitorFromPoint(POINT { x: p.x as i32, y: p.y as i32 }, MONITOR_DEFAULTTONEAREST) };
    about(monitor).map_or(Spot { all: area(0.0, 0.0, 1280.0, 720.0), work: area(0.0, 0.0, 1280.0, 720.0), scale: 1.0 }, |(_, one)| one)
}
pub fn mouse() -> At {
    let mut p = POINT::default();
    // SAFETY: 往 `p` 里写
    _ = unsafe { GetCursorPos(&mut p) };
    at(p.x.into(), p.y.into())
}
pub fn frame_of(window: HWND) -> Area {
    let mut r = RECT::default();
    // SAFETY: 往 `r` 里写；窗口不在了就还是空的
    _ = unsafe { GetWindowRect(window, &mut r) };
    of(r)
}
pub fn class_of(window: HWND) -> String {
    let mut name = [0; 64];
    // SAFETY: 长度就是缓冲区的
    let length = unsafe { GetClassNameW(window, &mut name) };
    String::from_utf16_lossy(&name[..length.max(0) as usize])
}

// MARK: 窗口

/// 窗口上发生了什么。位置是从窗口左上角算的像素。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Said {
    Move(At),
    Leave,
    Down { p: At, right: bool, double: bool },
    Up { p: At, right: bool },
    /// 往上滚是正的，一格是 1。
    Wheel(f64),
    /// 键码，按着哪些修饰键。
    Key { code: u16, held: u8 },
    Char(char),
    Paint,
    Close,
    /// 屏幕插拔、改分辨率、改缩放、任务栏挪了。
    Screens,
    /// 用户改了窗口大小。
    Size,
}
/// 窗口过程要知道的几样。
#[derive(Clone, Copy)]
struct Face {
    cursor: HCURSOR,
    /// 点它也不抢走正在用的应用。
    quiet: bool,
}
thread_local! {
    static CHINESE: Cell<Option<bool>> = const { Cell::new(None) };
    static HEARD: RefCell<Vec<(HWND, Said)>> = const { RefCell::new(vec![]) };
    static FACES: RefCell<HashMap<isize, Face>> = RefCell::default();
}
pub fn held() -> u8 {
    use crate::win::screen_rules::keys::*;
    // SAFETY: 只问键现在按着没有
    let down = |key: VIRTUAL_KEY| unsafe { GetAsyncKeyState(key.0.into()) } < 0;
    [(VK_CONTROL, CTRL), (VK_SHIFT, SHIFT), (VK_MENU, ALT), (VK_LWIN, WIN), (VK_RWIN, WIN)].iter().filter(|(key, _)| down(*key)).fold(0, |all, (_, bit)| all | bit)
}
unsafe extern "system" fn proc(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    let hear = |said| HEARD.with_borrow_mut(|all| all.push((window, said)));
    let face = FACES.with_borrow(|all| all.get(&(window.0 as isize)).copied());
    let p = at(f64::from(l.0 as i16), f64::from((l.0 >> 16) as i16));
    // SAFETY: 都是系统正在给这个窗口的消息，句柄有效；没处理的交回系统
    unsafe {
        match message {
            WM_MOUSEMOVE => {
                let mut leave = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: window, dwHoverTime: 0 };
                _ = TrackMouseEvent(&mut leave);
                hear(Said::Move(p));
            }
            WM_MOUSELEAVE => hear(Said::Leave),
            WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_LBUTTONDBLCLK | WM_RBUTTONDBLCLK => {
                SetCapture(window);
                hear(Said::Down { p, right: matches!(message, WM_RBUTTONDOWN | WM_RBUTTONDBLCLK), double: matches!(message, WM_LBUTTONDBLCLK | WM_RBUTTONDBLCLK) });
            }
            WM_LBUTTONUP | WM_RBUTTONUP => {
                _ = ReleaseCapture();
                hear(Said::Up { p, right: message == WM_RBUTTONUP });
            }
            WM_MOUSEWHEEL => hear(Said::Wheel(f64::from((w.0 >> 16) as i16) / f64::from(WHEEL_DELTA))),
            WM_KEYDOWN => hear(Said::Key { code: w.0 as u16, held: held() }),
            WM_HOTKEY => hear(Said::Key { code: VK_ESCAPE.0, held: 0 }),
            WM_CHAR => char::decode_utf16([w.0 as u16]).flatten().for_each(|c| hear(Said::Char(c))),
            WM_PAINT => {
                _ = ValidateRect(Some(window), None);
                hear(Said::Paint);
            }
            WM_DISPLAYCHANGE | WM_DPICHANGED => hear(Said::Screens),
            WM_SETTINGCHANGE if w.0 as u32 == SPI_SETWORKAREA.0 => hear(Said::Screens),
            WM_SIZE => hear(Said::Size),
            WM_CLOSE => hear(Said::Close),
            WM_ERASEBKGND if class_of(window) != DARK => return LRESULT(1),
            WM_MOUSEACTIVATE if face.is_some_and(|face| face.quiet) => return LRESULT(MA_NOACTIVATE as isize),
            WM_SETCURSOR if l.0 as u16 as u32 == HTCLIENT => {
                SetCursor(face.map(|face| face.cursor));
                return LRESULT(1);
            }
            _ => return DefWindowProcW(window, message, w, l),
        }
    }
    LRESULT(0)
}
const PLAIN: &str = "AtlasOverlay";
/// 整块都是黑的，不用自己画。
const DARK: &str = "AtlasDark";
pub fn cursor(which: PCWSTR) -> HCURSOR {
    // SAFETY: 系统自带的指针，不用放
    unsafe { LoadCursorW(None, which) }.unwrap_or_default()
}

/// 截屏、录屏里要不要有它。
#[derive(Clone, Copy, Default, PartialEq)]
pub enum Hidden {
    #[default]
    No,
    /// 完全没有。Windows 10 2004 以前做不到，就照样录得到。
    Gone,
    /// 完全没有；以前的系统上录出来是一块黑的，字看不见。
    Secret,
}
/// 开一个什么样的窗口。
#[derive(Clone, Copy, Default)]
pub struct How {
    /// 鼠标全部穿过去。
    pub through: bool,
    /// 要用键盘，点它会拿走焦点。
    pub keys: bool,
    /// 不透明的，画得快。
    pub solid: bool,
    /// 整块黑，用 `fade` 定多暗。
    pub dark: bool,
    /// 不浮在最上面。
    pub low: bool,
    /// 有标题栏、能改大小。
    pub framed: bool,
    pub hidden: Hidden,
}
/// 一个窗口，放掉就没了。只在开它的那条线上用。
pub struct Window(pub HWND);
impl Window {
    pub fn open(how: How, title: &str) -> Result<Window, Trouble> {
        static ONCE: Once = Once::new();
        // SAFETY: 窗口类一直留着，`proc` 是静态的；参数都活到调用结束
        unsafe {
            let own = GetModuleHandleW(None).map_err(bad)?;
            ONCE.call_once(|| {
                for (name, back) in [(PLAIN, HBRUSH::default()), (DARK, HBRUSH(GetStockObject(BLACK_BRUSH).0))] {
                    let name = HSTRING::from(name);
                    RegisterClassExW(&WNDCLASSEXW { cbSize: size_of::<WNDCLASSEXW>() as u32, style: CS_DBLCLKS, lpfnWndProc: Some(proc), hInstance: own.into(), hbrBackground: back, lpszClassName: PCWSTR(name.as_ptr()), ..Default::default() });
                }
            });
            let mut extra = WS_EX_TOOLWINDOW;
            for (yes, one) in [(!how.solid, WS_EX_LAYERED), (how.through, WS_EX_TRANSPARENT), (!how.low, WS_EX_TOPMOST), (!how.keys, WS_EX_NOACTIVATE)] {
                if yes {
                    extra |= one;
                }
            }
            let style = if how.framed { WS_CAPTION | WS_SYSMENU | WS_THICKFRAME } else { WS_POPUP };
            let window = CreateWindowExW(extra, &HSTRING::from(if how.dark { DARK } else { PLAIN }), &HSTRING::from(title), style, 0, 0, 1, 1, None, None, Some(own.into()), None).map_err(bad)?;
            FACES.with_borrow_mut(|all| all.insert(window.0 as isize, Face { cursor: cursor(IDC_ARROW), quiet: !how.keys }));
            // 字母键是画笔的命令，中文输入法不能先收走；要打字时再打开
            if how.keys {
                ImmAssociateContext(window, HIMC::default());
            }
            if how.hidden != Hidden::No && SetWindowDisplayAffinity(window, WDA_EXCLUDEFROMCAPTURE).is_err() && how.hidden == Hidden::Secret {
                _ = SetWindowDisplayAffinity(window, WDA_MONITOR);
            }
            Ok(Window(window))
        }
    }
    pub fn point(&self, which: PCWSTR) {
        FACES.with_borrow_mut(|all| all.get_mut(&(self.0.0 as isize)).map(|face| face.cursor = cursor(which)));
    }
    /// 挪过去并露出来，不抢焦点。
    pub fn put(&self, to: Area) {
        // SAFETY: 窗口是自己的
        _ = unsafe { SetWindowPos(self.0, None, to.x as i32, to.y as i32, to.w as i32, to.h as i32, SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER) };
    }
    pub fn show(&self) {
        // SAFETY: 同上
        _ = unsafe { ShowWindow(self.0, SW_SHOWNOACTIVATE) };
    }
    pub fn hide(&self) {
        // SAFETY: 同上
        _ = unsafe { ShowWindow(self.0, SW_HIDE) };
    }
    /// 整块一样淡，只给 `dark` 用。
    pub fn fade(&self, alpha: f64) {
        // SAFETY: 同上
        _ = unsafe { SetLayeredWindowAttributes(self.0, COLORREF(0), (alpha * 255.0).round() as u8, LWA_ALPHA) };
    }
    /// 能不能用输入法。`at` 是正在写的字在哪，候选框跟着它。
    pub fn typing(&self, spot: Option<At>) {
        // SAFETY: 输入法的句柄用完就还
        unsafe {
            let Some(p) = spot else {
                ImmAssociateContext(self.0, HIMC::default());
                return;
            };
            _ = ImmAssociateContextEx(self.0, HIMC::default(), IACE_DEFAULT);
            let input = ImmGetContext(self.0);
            let place = COMPOSITIONFORM { dwStyle: CFS_POINT, ptCurrentPos: POINT { x: p.x as i32, y: p.y as i32 }, ..Default::default() };
            _ = ImmSetCompositionWindow(input, &place);
            _ = ImmReleaseContext(self.0, input);
        }
    }
}
impl Drop for Window {
    fn drop(&mut self) {
        FACES.with_borrow_mut(|all| all.remove(&(self.0.0 as isize)));
        // SAFETY: 窗口是这条线开的
        _ = unsafe { DestroyWindow(self.0) };
    }
}

/// 拿着键盘的这段时间。放掉时还给原来的应用。
pub struct Keys {
    window: HWND,
    before: HWND,
    escape: bool,
}
impl Keys {
    pub fn take(window: HWND) -> Keys {
        // SAFETY: 只动焦点；接上别人的输入以后马上断开
        unsafe {
            let before = GetForegroundWindow();
            if !SetForegroundWindow(window).as_bool() {
                let (own, other) = (GetCurrentThreadId(), GetWindowThreadProcessId(before, None));
                if other != 0 && other != own && AttachThreadInput(own, other, true).as_bool() {
                    _ = SetForegroundWindow(window);
                    _ = AttachThreadInput(own, other, false);
                }
            }
            _ = SetFocus(Some(window));
            // 系统不肯给键盘时，至少 Esc 要收得掉
            let escape = GetForegroundWindow() != window && RegisterHotKey(Some(window), 1, MOD_NOREPEAT, VK_ESCAPE.0.into()).is_ok();
            Keys { window, before, escape }
        }
    }
}
impl Drop for Keys {
    fn drop(&mut self) {
        // SAFETY: 窗口可能已经不在了，那样系统只是不理
        unsafe {
            if self.escape {
                _ = UnregisterHotKey(Some(self.window), 1);
            }
            // 用户自己切走了就不抢回来
            let mut pid = 0;
            GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
            if pid == std::process::id() {
                _ = SetForegroundWindow(self.before);
            }
        }
    }
}

/// 收这条线上的消息，最多等 `wait`；来了就马上返回。
pub fn pump(wait: Duration) -> Vec<(HWND, Said)> {
    // SAFETY: 只收自己这条线上的
    unsafe {
        if HEARD.with_borrow(Vec::is_empty) {
            MsgWaitForMultipleObjectsEx(None, wait.as_millis() as u32, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        }
        let mut message = MSG::default();
        while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
            _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
    HEARD.with_borrow_mut(std::mem::take)
}
/// 没事时多久看一眼工具说了什么、要不要停。
pub const IDLE: Duration = Duration::from_millis(60);
/// 在动的时候一幅多久。
pub const FRAME: Duration = Duration::from_millis(15);
