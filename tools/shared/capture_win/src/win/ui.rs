//! 窗口和消息：几个窗口共用一份状态，消息换成点和键再交给它。
//! 改窗口时系统会当场再发消息进来，状态正用着就先排队，用完了补上，不会重入。

use std::{cell::{Cell, RefCell}, collections::{HashMap, VecDeque}, rc::Rc, sync::Mutex};

use serde_json::Value;
use windows::{
    Win32::{
        Foundation::*,
        Graphics::Gdi::*,
        System::LibraryLoader::GetModuleHandleW,
        UI::{Controls::WM_MOUSELEAVE, HiDpi::GetDpiForWindow, Input::{Ime::*, KeyboardAndMouse::*}, WindowsAndMessaging::*},
    },
    core::{HSTRING, PCWSTR, w},
};

use crate::{editor::{Key, Mods}, geo::{Point, Rect, pt}, pixels::Pixels};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Win(pub isize);
#[derive(Clone, Debug)]
pub enum Event {
    Paint,
    Size,
    Move(Point, Mods),
    Leave,
    Down(Point, Mods, u32),
    Up(Point, Mods),
    /// 右键松开。
    Right(Point),
    /// 滚轮：往右、往上各几格。
    Wheel(Point, f64, f64, Mods),
    Key(Key, Mods),
    KeyUp(Key),
    Text(String),
    Timer(usize),
    Hotkey(usize),
    /// 键盘给了别的窗口。
    Blur,
    Close,
    /// 屏幕插拔、换了大小。
    Screens,
}
pub trait View {
    fn event(&mut self, me: Win, e: Event);
    /// 鼠标现在该是什么样。
    fn cursor(&self, _me: Win) -> PCWSTR {
        IDC_ARROW
    }
}
type Shared = Rc<RefCell<dyn View>>;
type Task = Box<dyn FnOnce()>;
thread_local! {
    static VIEWS: RefCell<HashMap<Win, Shared>> = RefCell::default();
    static WAITING: RefCell<VecDeque<(Win, Event)>> = RefCell::default();
    static LATER: RefCell<HashMap<usize, Task>> = RefCell::default();
    static HUB: Cell<isize> = const { Cell::new(0) };
    static HIGH: Cell<u16> = const { Cell::new(0) };
}
static POSTED: Mutex<Vec<Box<dyn FnOnce() + Send>>> = Mutex::new(vec![]);
static HUB_AT: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);
const RUN: u32 = WM_APP + 1;

/// 窗口什么样。
#[derive(Clone, Copy, Default)]
pub struct Look {
    /// 有标题栏、能拉大小的普通窗口。
    pub framed: bool,
    /// 一个像素一个像素给的，能透明；用 `layer` 画。
    pub layered: bool,
    pub top: bool,
    /// 点了也不抢键盘。
    pub shy: bool,
    /// 鼠标穿过去。
    pub through: bool,
    /// 不拍进截图和录像里。
    pub hidden: bool,
}
fn hwnd(at: Win) -> HWND {
    HWND(at.0 as *mut _)
}
impl Win {
    pub fn hwnd(self) -> HWND {
        hwnd(self)
    }
    /// 开一个窗口，先不露面。`at` 是整个桌面的像素，有标题栏的不算标题栏。
    pub fn open(view: Shared, title: &str, at: Rect, look: Look) -> Option<Win> {
        // SAFETY: 类登记过，标题活到建好；失败就没有
        unsafe {
            let mut ex = WINDOW_EX_STYLE(0);
            if look.layered { ex |= WS_EX_LAYERED }
            if look.top { ex |= WS_EX_TOPMOST }
            if look.shy { ex |= WS_EX_NOACTIVATE }
            if look.through { ex |= WS_EX_TRANSPARENT }
            if !look.framed { ex |= WS_EX_TOOLWINDOW }
            let style = if look.framed { WS_OVERLAPPEDWINDOW } else { WS_POPUP };
            let made = CreateWindowExW(ex, w!("AtlasCapture"), &HSTRING::from(title), style, at.x as i32, at.y as i32, at.w as i32, at.h as i32, None, None, Some(GetModuleHandleW(None).ok()?.into()), None).ok()?;
            let me = Win(made.0 as isize);
            // 2004 以前没有“不拍进去”，说了会变成一块黑，不如不说
            if look.hidden && super::build() >= 19041 { let _ = SetWindowDisplayAffinity(made, WDA_EXCLUDEFROMCAPTURE); }
            if look.framed { me.outer(at) }
            VIEWS.with_borrow_mut(|v| v.insert(me, view));
            Some(me)
        }
    }
    /// 让里面那块正好是 `at`。
    fn outer(self, at: Rect) {
        let mut r = RECT { left: at.x as i32, top: at.y as i32, right: at.right() as i32, bottom: at.bottom() as i32 };
        // SAFETY: 只算大小、挪自己的窗口
        unsafe {
            let _ = windows::Win32::UI::HiDpi::AdjustWindowRectExForDpi(&mut r, WS_OVERLAPPEDWINDOW, false, WINDOW_EX_STYLE(0), GetDpiForWindow(hwnd(self)));
            let _ = SetWindowPos(hwnd(self), None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }
    /// 一点几个像素。
    pub fn dpi(self) -> f64 {
        // SAFETY: 窗口没了返回 0
        (f64::from(unsafe { GetDpiForWindow(hwnd(self)) }) / 96.0).max(1.0)
    }
    /// 里面有多大，像素。
    pub fn inside(self) -> (u32, u32) {
        let mut r = RECT::default();
        // SAFETY: 只写进 `r`
        unsafe { let _ = GetClientRect(hwnd(self), &mut r); }
        (r.right.max(0) as u32, r.bottom.max(0) as u32)
    }
    /// 里面的左上角在整个桌面的哪里。
    pub fn origin(self) -> Point {
        let mut p = POINT::default();
        // SAFETY: 只写进 `p`
        unsafe { let _ = ClientToScreen(hwnd(self), &mut p); }
        pt(p.x.into(), p.y.into())
    }
    pub fn frame(self) -> Rect {
        let mut r = RECT::default();
        // SAFETY: 只写进 `r`
        unsafe { let _ = GetWindowRect(hwnd(self), &mut r); }
        super::from_rect(r)
    }
    pub fn place(self, at: Rect) {
        // SAFETY: 自己的窗口
        unsafe { let _ = SetWindowPos(hwnd(self), None, at.x.round() as i32, at.y.round() as i32, at.w.round() as i32, at.h.round() as i32, SWP_NOZORDER | SWP_NOACTIVATE); }
    }
    /// 露面，不抢键盘。
    pub fn show(self) {
        // SAFETY: 自己的窗口
        unsafe { let _ = ShowWindow(hwnd(self), SW_SHOWNOACTIVATE); }
    }
    pub fn hide(self) {
        // SAFETY: 自己的窗口
        unsafe { let _ = ShowWindow(hwnd(self), SW_HIDE); }
    }
    pub fn shown(self) -> bool {
        // SAFETY: 只问一句
        unsafe { IsWindowVisible(hwnd(self)) }.as_bool()
    }
    /// 键盘给它。
    pub fn focus(self) {
        // SAFETY: 自己的窗口
        unsafe { let _ = ShowWindow(hwnd(self), SW_SHOW); }
        super::front(hwnd(self));
        // SAFETY: 自己的窗口
        unsafe { let _ = SetFocus(Some(hwnd(self))); }
    }
    pub fn focused(self) -> bool {
        // SAFETY: 只问一句
        unsafe { GetForegroundWindow() == hwnd(self) }
    }
    pub fn redraw(self) {
        // SAFETY: 自己的窗口
        unsafe { let _ = InvalidateRect(Some(hwnd(self)), None, false); }
    }
    pub fn title(self, text: &str) {
        // SAFETY: 字活到这一句完
        unsafe { let _ = SetWindowTextW(hwnd(self), &HSTRING::from(text)); }
    }
    pub fn through(self, on: bool) {
        // SAFETY: 只改自己窗口的样子
        unsafe {
            let old = GetWindowLongPtrW(hwnd(self), GWL_EXSTYLE);
            let bit = WS_EX_TRANSPARENT.0 as isize;
            SetWindowLongPtrW(hwnd(self), GWL_EXSTYLE, if on { old | bit } else { old & !bit });
        }
    }
    /// 换成这张图，左上角放到 `at`，`alpha` 是整个有多清楚。只有 `layered` 的能用。
    pub fn layer(self, image: &Pixels, at: Point, alpha: f64) {
        // SAFETY: 位图的内存够 w × h × 4；画布、位图用完都放掉
        unsafe {
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: image.w as i32, biHeight: -(image.h as i32), biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
            let mut bits = std::ptr::null_mut();
            if let Ok(bitmap) = CreateDIBSection(Some(screen), &about, DIB_RGB_COLORS, &mut bits, None, 0) {
                std::ptr::copy_nonoverlapping(image.data.as_ptr(), bits.cast(), image.data.len());
                let old = SelectObject(dc, bitmap.into());
                let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: (alpha.clamp(0.0, 1.0) * 255.0) as u8, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
                let _ = UpdateLayeredWindow(hwnd(self), Some(screen), Some(&POINT { x: at.x.round() as i32, y: at.y.round() as i32 }), Some(&SIZE { cx: image.w as i32, cy: image.h as i32 }), Some(dc), Some(&POINT::default()), COLORREF(0), Some(&blend), ULW_ALPHA);
                SelectObject(dc, old);
                let _ = DeleteObject(bitmap.into());
            }
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
        }
    }
    pub fn close(self) {
        VIEWS.with_borrow_mut(|v| v.remove(&self));
        // SAFETY: 自己的窗口，关了就不再用
        unsafe { let _ = DestroyWindow(hwnd(self)); }
    }
    pub fn timer(self, id: usize, ms: u32) {
        // SAFETY: 发成消息，没有回调
        unsafe { SetTimer(Some(hwnd(self)), id, ms, None); }
    }
    pub fn no_timer(self, id: usize) {
        // SAFETY: 没有这个也不要紧
        unsafe { let _ = KillTimer(Some(hwnd(self)), id); }
    }
    /// 拖着走，不用自己算。
    pub fn drag(self) {
        // SAFETY: 告诉系统按在了标题栏上
        unsafe { let _ = ReleaseCapture(); SendMessageW(hwnd(self), WM_NCLBUTTONDOWN, Some(WPARAM(HTCAPTION as usize)), None); }
    }
    /// 全局登记几个不带修饰的键，占一小会儿；用户在用的应用不会失去键盘。
    pub fn hold(self, keys: &[VIRTUAL_KEY]) {
        // SAFETY: 登记不上的跳过
        for (n, key) in keys.iter().enumerate() { unsafe { let _ = RegisterHotKey(Some(hwnd(self)), n as i32 + 1, MOD_NOREPEAT, u32::from(key.0)); } }
    }
    pub fn release(self, count: usize) {
        // SAFETY: 没登记上的，还也不要紧
        for n in 0..count { unsafe { let _ = UnregisterHotKey(Some(hwnd(self)), n as i32 + 1); } }
    }
    /// 输入法的候选框跟着光标走。`p` 是窗口里的像素。
    pub fn caret(self, p: Point) {
        // SAFETY: 拿到的要还回去
        unsafe {
            let ime = ImmGetContext(hwnd(self));
            if ime.is_invalid() { return }
            let at = POINT { x: p.x as i32, y: p.y as i32 };
            let _ = ImmSetCompositionWindow(ime, &COMPOSITIONFORM { dwStyle: CFS_POINT, ptCurrentPos: at, ..Default::default() });
            let _ = ImmReleaseContext(hwnd(self), ime);
        }
    }
    /// 弹一个菜单，等用户挑。空的字是分隔线。返回挑了第几个。
    pub fn menu(self, all: &[(String, bool, bool)], at: Point) -> Option<usize> {
        // SAFETY: 菜单用完就毁掉；等的时候别的窗口照样动
        unsafe {
            let menu = CreatePopupMenu().ok()?;
            for (n, (text, checked, on)) in all.iter().enumerate() {
                let how = if text.is_empty() { MF_SEPARATOR } else { MF_STRING | if *checked { MF_CHECKED } else { MF_UNCHECKED } | if *on { MF_ENABLED } else { MF_GRAYED } };
                let _ = AppendMenuW(menu, how, n + 1, &HSTRING::from(text.replace('&', "&&")));
            }
            // 不在最前面的话，点别处菜单不收
            let before = super::current();
            super::front(hwnd(self));
            let got = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, at.x as i32, at.y as i32, None, hwnd(self), None);
            let _ = DestroyMenu(menu);
            if before != hwnd(self) { super::front(before) }
            (got.0 > 0).then(|| got.0 as usize - 1)
        }
    }
}

/// 开着消息循环，直到 `exit`。`first` 在里面先做。
pub fn run(first: impl FnOnce() + 'static) -> ! {
    // SAFETY: 类和窗口都活到程序结束
    unsafe {
        let me = GetModuleHandleW(None).unwrap_or_default();
        let class = WNDCLASSEXW { cbSize: size_of::<WNDCLASSEXW>() as u32, style: CS_DBLCLKS, lpfnWndProc: Some(heard), hInstance: me.into(), lpszClassName: w!("AtlasCapture"), ..Default::default() };
        RegisterClassExW(&class);
        let hub = CreateWindowExW(WINDOW_EX_STYLE(0), w!("AtlasCapture"), w!(""), WINDOW_STYLE(0), 0, 0, 0, 0, Some(HWND_MESSAGE), None, Some(me.into()), None).unwrap_or_default();
        HUB.set(hub.0 as isize);
        HUB_AT.store(hub.0 as isize, std::sync::atomic::Ordering::Release);
        first();
        // 开消息循环以前就交过来的
        let _ = PostMessageW(Some(hub), RUN, WPARAM(0), LPARAM(0));
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&m);
            DispatchMessageW(&m);
        }
    }
    std::process::exit(0)
}
/// 过一会儿在界面这条线上做。
pub fn after(ms: u32, job: impl FnOnce() + 'static) {
    thread_local!(static N: Cell<usize> = const { Cell::new(1) });
    let id = N.replace(N.get() + 1);
    LATER.with_borrow_mut(|all| all.insert(id, Box::new(job)));
    // SAFETY: 发成消息，没有回调
    unsafe { SetTimer(Some(HWND(HUB.get() as *mut _)), id, ms.max(1), None); }
}
/// 别的线交给界面这条线做。
pub fn post(job: impl FnOnce() + Send + 'static) {
    POSTED.lock().unwrap().push(Box::new(job));
    let hub = HUB_AT.load(std::sync::atomic::Ordering::Acquire);
    // SAFETY: 窗口还没开好就先放着，开好了会看一遍
    if hub != 0 { unsafe { let _ = PostMessageW(Some(HWND(hub as *mut _)), RUN, WPARAM(0), LPARAM(0)); } }
}
/// 一行一条地听工具说话，在界面这条线上处理。对方关了就叫 `end`，再退出。
pub fn listen(handle: impl Fn(Value) + Send + Clone + 'static, end: impl FnOnce() + Send + 'static) {
    std::thread::spawn(move || {
        tool::listen(|message| { let handle = handle.clone(); post(move || handle(message)) });
        post(end);
    });
}

pub fn mods() -> Mods {
    // SAFETY: 只问键现在按着没有
    let on = |key: VIRTUAL_KEY| unsafe { GetKeyState(key.0.into()) } < 0;
    Mods { ctrl: on(VK_CONTROL), shift: on(VK_SHIFT), alt: on(VK_MENU) }
}
fn key(code: usize) -> Option<Key> {
    Some(match VIRTUAL_KEY(code as u16) {
        VK_ESCAPE => Key::Esc, VK_RETURN => Key::Enter, VK_TAB => Key::Tab, VK_BACK => Key::Back, VK_DELETE => Key::Delete, VK_SPACE => Key::Space, VK_LEFT => Key::Left, VK_RIGHT => Key::Right, VK_UP => Key::Up, VK_DOWN => Key::Down,
        VK_PRIOR => Key::PageUp, VK_NEXT => Key::PageDown, VK_HOME => Key::Home, VK_END => Key::End, VK_OEM_4 => Key::Char('['), VK_OEM_6 => Key::Char(']'), VK_OEM_PLUS | VK_ADD => Key::Char('='), VK_OEM_MINUS | VK_SUBTRACT => Key::Char('-'),
        VIRTUAL_KEY(n @ (0x30..=0x39 | 0x41..=0x5A)) => Key::Char((n as u8 as char).to_ascii_lowercase()),
        VIRTUAL_KEY(n @ 0x60..=0x69) => Key::Char((b'0' + (n - 0x60) as u8) as char),
        _ => return None,
    })
}
/// 交给它的那份状态；正用着就先排队，过一会儿再看。
fn give(me: Win, e: Event) {
    WAITING.with_borrow_mut(|w| w.push_back((me, e)));
    drain();
}
/// 弹着菜单、选文件的时候会一直忙，所以隔一会儿看一次，不能一直催。
const DRAIN: usize = usize::MAX;
fn drain() {
    loop {
        // 一次拿一个，处理的时候还会有新的进来
        let Some((me, e)) = WAITING.with_borrow_mut(VecDeque::pop_front) else { return };
        let Some(view) = VIEWS.with_borrow(|v| v.get(&me).cloned()) else { continue };
        let Ok(mut view) = view.try_borrow_mut() else {
            WAITING.with_borrow_mut(|w| w.push_front((me, e)));
            // SAFETY: 发成消息，没有回调
            unsafe { SetTimer(Some(HWND(HUB.get() as *mut _)), DRAIN, 15, None); }
            return;
        };
        view.event(me, e);
    }
}
extern "system" fn heard(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    let me = Win(window.0 as isize);
    if me.0 == HUB.get() && me.0 != 0 {
        match message {
            RUN => { let jobs = std::mem::take(&mut *POSTED.lock().unwrap()); for job in jobs { job() } drain() }
            WM_TIMER => {
                // SAFETY: 只响一次
                unsafe { let _ = KillTimer(Some(window), w.0); }
                if w.0 == DRAIN { drain() }
                if let Some(job) = LATER.with_borrow_mut(|all| all.remove(&w.0)) { job(); drain() }
            }
            _ => {}
        }
    }
    // SAFETY: 不认识的都交回系统
    let usual = || unsafe { DefWindowProcW(window, message, w, l) };
    if !VIEWS.with_borrow(|v| v.contains_key(&me)) { return usual() }
    let k = me.dpi();
    // 负坐标：两块屏幕时左边、上边是负的，要当有符号的读
    let (x, y) = (f64::from(l.0 as i16), f64::from((l.0 >> 16) as i16));
    let p = pt(x / k, y / k);
    let inside = || { let o = me.origin(); pt((x - o.x) / k, (y - o.y) / k) };
    let e = match message {
        WM_PAINT => {
            let mut about = PAINTSTRUCT::default();
            // SAFETY: 成对，告诉系统画过了；真的画在后面
            unsafe { BeginPaint(window, &mut about); let _ = EndPaint(window, &about); }
            Event::Paint
        }
        WM_ERASEBKGND => return LRESULT(1),
        WM_SIZE => Event::Size,
        WM_MOUSEMOVE => {
            let mut track = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: window, ..Default::default() };
            // SAFETY: 走开时说一声
            unsafe { let _ = TrackMouseEvent(&mut track); }
            Event::Move(p, mods())
        }
        WM_MOUSELEAVE => Event::Leave,
        WM_LBUTTONDOWN | WM_LBUTTONDBLCLK => {
            // SAFETY: 拖到窗口外面也要收得到
            unsafe { SetCapture(window); }
            Event::Down(p, mods(), if message == WM_LBUTTONDBLCLK { 2 } else { 1 })
        }
        WM_LBUTTONUP => {
            // SAFETY: 和上面成对
            unsafe { let _ = ReleaseCapture(); }
            Event::Up(p, mods())
        }
        WM_RBUTTONUP => Event::Right(p),
        WM_MOUSEWHEEL => Event::Wheel(inside(), 0.0, f64::from((w.0 >> 16) as i16) / 120.0, mods()),
        WM_MOUSEHWHEEL => Event::Wheel(inside(), f64::from((w.0 >> 16) as i16) / 120.0, 0.0, mods()),
        WM_KEYDOWN | WM_SYSKEYDOWN => match key(w.0) {
            // 单按 Alt、F10 会跑去菜单，Alt+F4 留给系统
            Some(key) => { give(me, Event::Key(key, mods())); return if message == WM_SYSKEYDOWN { usual() } else { LRESULT(0) } }
            None if message == WM_SYSKEYDOWN && w.0 != VK_F4.0 as usize => return LRESULT(0),
            None => return usual(),
        },
        WM_KEYUP | WM_SYSKEYUP => match key(w.0) { Some(key) => Event::KeyUp(key), None if message == WM_SYSKEYUP => return LRESULT(0), None => return usual() },
        WM_CHAR => {
            let unit = w.0 as u16;
            // 表情这类分两次来
            let text = match unit {
                0xD800..0xDC00 => { HIGH.set(unit); return LRESULT(0) }
                0xDC00..0xE000 => String::from_utf16_lossy(&[HIGH.get(), unit]),
                _ => String::from_utf16_lossy(&[unit]),
            };
            // 回车、退格、Ctrl 加字母走按键那边
            if text.chars().any(char::is_control) || mods().ctrl && !mods().alt { return LRESULT(0) }
            Event::Text(text)
        }
        WM_TIMER => Event::Timer(w.0),
        WM_HOTKEY => Event::Hotkey(w.0 - 1),
        WM_KILLFOCUS => Event::Blur,
        WM_CLOSE => Event::Close,
        WM_DISPLAYCHANGE => Event::Screens,
        WM_DPICHANGED => {
            // SAFETY: 系统给了建议的位置，指针只在这里用
            unsafe {
                let r = *(l.0 as *const RECT);
                if GetWindowLongPtrW(window, GWL_STYLE) as u32 & WS_CAPTION.0 == WS_CAPTION.0 { let _ = SetWindowPos(window, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE); }
            }
            Event::Size
        }
        WM_SETCURSOR if (l.0 & 0xFFFF) as u32 == HTCLIENT => {
            let view = VIEWS.with_borrow(|v| v.get(&me).cloned());
            if let Some(Ok(view)) = view.as_ref().map(|v| v.try_borrow()) {
                // SAFETY: 系统自带的样子
                unsafe { SetCursor(LoadCursorW(None, view.cursor(me)).ok()); }
            }
            return LRESULT(1);
        }
        WM_MOUSEACTIVATE => {
            // SAFETY: 只问一句
            let shy = unsafe { GetWindowLongPtrW(window, GWL_EXSTYLE) } as u32 & WS_EX_NOACTIVATE.0 != 0;
            return if shy { LRESULT(MA_NOACTIVATE as isize) } else { usual() };
        }
        _ => return usual(),
    };
    give(me, e);
    LRESULT(0)
}
