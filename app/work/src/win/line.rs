//! 听键盘鼠标和替用户按，各处共用的几样：消息循环、钩子、发按键。
//!
//! 钩子有两条要记着：管理员身份的窗口在最前面时系统不把键给我们；回调太慢会被系统悄悄摘掉，所以隔一会儿看一次、没动静就重装。
//! 按了什么不写日志、不留着。

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    sync::atomic::{AtomicU32, Ordering},
};

use windows::Win32::{
    Foundation::{LPARAM, LRESULT, POINT, WPARAM},
    System::{
        Com::{COINIT_MULTITHREADED, CoInitializeEx},
        SystemInformation::GetTickCount,
        Threading::GetCurrentThreadId,
    },
    UI::{HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

use super::keys_rules::{ALT, CTRL, Key, Layout, SHIFT, Stroke, TYPING, WIN, place};

/// 自己发的都带着它，自己的钩子会跳过。和 `atlas-native` 的 `win/typing.rs` 是同一个数，两边互相也跳过。
const OURS: usize = 0xA71A5;
/// 一个没用的键。按着 Alt、Windows 键时垫一下，松开就不会打开菜单、开始菜单。
const BLANK: VIRTUAL_KEY = VIRTUAL_KEY(0xE8);

/// 用系统组件前，每条线都要先说一声。
pub fn com() {
    // SAFETY: 每条线只叫一次，跟着线一起没
    thread_local!(static READY: () = _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) });
    READY.with(|()| ());
}
/// 这条线上的坐标都用真的像素，每块屏自己的缩放。
pub fn aware() {
    // SAFETY: 只影响这条线
    unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
}

/// 秒，和系统写在按键上的时间是同一个钟。
pub fn now() -> f64 {
    // SAFETY: 没有参数
    f64::from(unsafe { GetTickCount() }) / 1000.0
}

/// 跑消息循环，画窗口、装钩子的线都要。每来一批消息、或者过了 `each` 给的毫秒数，叫一次 `each`；它答 `None` 就停。
pub fn pump(mut each: impl FnMut() -> Option<u32>) {
    let mut message = MSG::default();
    while let Some(wait) = each() {
        // SAFETY: `message` 一直在；没有要等的句柄
        unsafe {
            MsgWaitForMultipleObjectsEx(None, wait, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                // 登记的快捷键不发给哪个窗口，发给这条线
                if message.message == WM_HOTKEY {
                    CALLED.set(true);
                }
                _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
    }
}
thread_local!(static CALLED: Cell<bool> = const { Cell::new(false) });
/// 急停的快捷键：Ctrl+Alt+Esc，多按着 Windows 键也算。只听鼠标的用它，不用为这个听键盘。放掉就不要了。
pub struct Escape(Vec<i32>);
impl Escape {
    /// 别的程序先占着的话是 `None`，过一会儿再试。
    pub fn new() -> Option<Escape> {
        // SAFETY: 登记在这条线上，编号只在这条线里用
        let held = [(1, HOT_KEY_MODIFIERS(0)), (2, MOD_WIN)].into_iter().filter(|(id, more)| unsafe { RegisterHotKey(None, *id, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT | *more, VK_ESCAPE.0.into()) }.is_ok()).map(|(id, _)| id).collect::<Vec<_>>();
        (!held.is_empty()).then_some(Escape(held))
    }
    /// 按过没有，问一次就清掉。
    pub fn pressed(&self) -> bool {
        CALLED.take()
    }
}
impl Drop for Escape {
    fn drop(&mut self) {
        // SAFETY: 是这条线自己登记的
        self.0.iter().for_each(|id| _ = unsafe { UnregisterHotKey(None, *id) });
    }
}
/// 一条在跑 `pump` 的线，用来叫醒它。
#[derive(Default)]
pub struct Bell(AtomicU32);
impl Bell {
    pub const fn new() -> Bell {
        Bell(AtomicU32::new(0))
    }
    /// 在那条线上叫，叫过才有人听。
    pub fn here(&self) {
        // SAFETY: 看一眼消息，系统就给这条线建好队列
        unsafe {
            _ = PeekMessageW(&mut MSG::default(), None, 0, 0, PM_NOREMOVE);
            self.0.store(GetCurrentThreadId(), Ordering::Release);
        }
    }
    pub fn ring(&self) {
        let id = self.0.load(Ordering::Acquire);
        if id != 0 {
            // SAFETY: 线没了只是发不到
            _ = unsafe { PostThreadMessageW(id, WM_NULL, WPARAM(0), LPARAM(0)) };
        }
    }
}

// 听

#[derive(Clone, Copy)]
pub struct KeyEvent {
    pub key: Key,
    pub down: bool,
    /// 手按的，不是别的软件发的。
    pub hand: bool,
    /// 没有真的按：右 Alt 带出来的 Ctrl、数字区带出来的 Shift，系统自己补的。
    pub ghost: bool,
    pub mods: u8,
    pub at: f64,
}
#[derive(Clone, Copy, PartialEq)]
pub enum Mouse {
    Move,
    /// 编号和 Mac 一样：0 左、1 右、2 中、3 后退、4 前进。
    Down(u32),
    Up(u32),
    /// 0 横 1 竖，和转了多少。
    Wheel(usize, i32),
}
#[derive(Clone, Copy)]
pub struct MouseEvent {
    pub what: Mouse,
    pub hand: bool,
    pub x: i32,
    pub y: i32,
    pub at: f64,
}
type KeyHand = Rc<dyn Fn(&KeyEvent) -> bool>;
type MouseHand = Rc<dyn Fn(&MouseEvent) -> bool>;

#[derive(Default)]
struct Hooks {
    keys: Option<(HHOOK, KeyHand)>,
    mouse: Option<(HHOOK, MouseHand)>,
}
impl Drop for Hooks {
    fn drop(&mut self) {
        self.keys.take().map(|one| one.0).into_iter().chain(self.mouse.take().map(|one| one.0)).for_each(unhook);
    }
}
thread_local! {
    static HOOKS: RefCell<Hooks> = RefCell::default();
    /// 上次听到动静是什么时候（系统的毫秒数）；右 Alt 带出来的假 Ctrl 正按着。
    static HEARD: Cell<u32> = const { Cell::new(0) };
    static TYPES: Cell<bool> = const { Cell::new(false) };
}
fn unhook(hook: HHOOK) {
    // SAFETY: 是这条线自己装的，只摘一次
    _ = unsafe { UnhookWindowsHookEx(hook) };
}
fn hook(kind: WINDOWS_HOOK_ID, f: unsafe extern "system" fn(i32, WPARAM, LPARAM) -> LRESULT) -> Option<HHOOK> {
    // SAFETY: 回调是静态的函数；低级钩子在装它的这条线上叫，不注入别的程序
    unsafe { SetWindowsHookExW(kind, Some(f), None, 0) }.ok()
}
/// 听键盘。返回 `true` 就不交给别的应用，要马上返回。`None` 是不听了。返回装上了没有。
pub fn keys(hand: Option<KeyHand>) -> bool {
    HOOKS.with_borrow_mut(|all| {
        all.keys.take().into_iter().for_each(|one| unhook(one.0));
        all.keys = hand.and_then(|hand| Some((hook(WH_KEYBOARD_LL, on_key)?, hand)));
        all.keys.is_some()
    })
}
pub fn mouse(hand: Option<MouseHand>) -> bool {
    HOOKS.with_borrow_mut(|all| {
        all.mouse.take().into_iter().for_each(|one| unhook(one.0));
        all.mouse = hand.and_then(|hand| Some((hook(WH_MOUSE_LL, on_mouse)?, hand)));
        all.mouse.is_some()
    })
}
/// 几秒叫一次：用户在动，我们却一直没听到，多半是被系统摘掉了，重装。装一次不到一毫秒，多装几次不要紧。
pub fn check() {
    let mut last = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, ..Default::default() };
    // SAFETY: 大小照实写了
    let fine = unsafe { GetLastInputInfo(&mut last) }.as_bool() && last.dwTime.wrapping_sub(HEARD.get()) as i32 > 1000;
    if fine {
        HEARD.set(last.dwTime);
        let (key, pointer) = HOOKS.with_borrow(|all| (all.keys.as_ref().map(|one| one.1.clone()), all.mouse.as_ref().map(|one| one.1.clone())));
        if key.is_some() {
            keys(key);
        }
        if pointer.is_some() {
            mouse(pointer);
        }
    }
}
fn at(time: u32) -> f64 {
    if time == 0 { now() } else { f64::from(time) / 1000.0 }
}
unsafe extern "system" fn on_key(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: 系统给的，在这次调用里一直有效
        let one = unsafe { *(l.0 as *const KBDLLHOOKSTRUCT) };
        HEARD.set(one.time);
        if one.dwExtraInfo != OURS {
            let down = matches!(w.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            // 右 Alt 用来打特殊字符的键盘，系统先发一个扫描码是 0x21D 的假 Ctrl
            if one.scanCode == 0x21D {
                TYPES.set(down);
            }
            let long = if one.flags.contains(LLKHF_EXTENDED) { 0xE000 } else { 0 };
            let event = KeyEvent { key: Key { vk: one.vkCode as u16, scan: one.scanCode as u16 & 0xFF | long }, down, hand: !one.flags.contains(LLKHF_INJECTED), ghost: one.scanCode > 0xFF, mods: mods(), at: at(one.time) };
            // 先拿出来再叫：叫的时候可能会发按键，又走到这里
            let hand = HOOKS.try_with(|all| all.try_borrow().ok().and_then(|all| all.keys.as_ref().map(|one| one.1.clone()))).ok().flatten();
            if hand.is_some_and(|hand| hand(&event)) {
                return LRESULT(1);
            }
        }
    }
    // SAFETY: 原样往下传
    unsafe { CallNextHookEx(None, code, w, l) }
}
unsafe extern "system" fn on_mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: 系统给的，在这次调用里一直有效
        let one = unsafe { *(l.0 as *const MSLLHOOKSTRUCT) };
        HEARD.set(one.time);
        let high = (one.mouseData >> 16) as u16;
        let side = u32::from(high) + 2;
        let what = match w.0 as u32 {
            WM_MOUSEMOVE => Some(Mouse::Move),
            WM_LBUTTONDOWN => Some(Mouse::Down(0)),
            WM_LBUTTONUP => Some(Mouse::Up(0)),
            WM_RBUTTONDOWN => Some(Mouse::Down(1)),
            WM_RBUTTONUP => Some(Mouse::Up(1)),
            WM_MBUTTONDOWN => Some(Mouse::Down(2)),
            WM_MBUTTONUP => Some(Mouse::Up(2)),
            WM_XBUTTONDOWN => Some(Mouse::Down(side)),
            WM_XBUTTONUP => Some(Mouse::Up(side)),
            WM_MOUSEWHEEL => Some(Mouse::Wheel(1, (high as i16).into())),
            WM_MOUSEHWHEEL => Some(Mouse::Wheel(0, (high as i16).into())),
            _ => None,
        };
        if let Some(what) = what.filter(|_| one.dwExtraInfo != OURS) {
            let event = MouseEvent { what, hand: one.flags & LLMHF_INJECTED == 0, x: one.pt.x, y: one.pt.y, at: at(one.time) };
            let hand = HOOKS.try_with(|all| all.try_borrow().ok().and_then(|all| all.mouse.as_ref().map(|one| one.1.clone()))).ok().flatten();
            // 移动不能拦，拦了指针就不动了
            if hand.is_some_and(|hand| hand(&event)) && what != Mouse::Move {
                return LRESULT(1);
            }
        }
    }
    // SAFETY: 原样往下传
    unsafe { CallNextHookEx(None, code, w, l) }
}

// 现在按着什么

pub fn down(code: VIRTUAL_KEY) -> bool {
    // SAFETY: 只读
    unsafe { GetAsyncKeyState(code.0.into()) < 0 }
}
const MODS: [(VIRTUAL_KEY, u8); 8] = [(VK_LSHIFT, SHIFT), (VK_RSHIFT, SHIFT), (VK_LMENU, ALT), (VK_RMENU, ALT), (VK_LWIN, WIN), (VK_RWIN, WIN), (VK_LCONTROL, CTRL), (VK_RCONTROL, CTRL)];
/// 按着的修饰键。
pub fn mods() -> u8 {
    let held = MODS.iter().filter(|(key, _)| down(*key)).fold(0, |all, (_, bit)| all | bit);
    if TYPES.get() && down(VK_RMENU) { held | TYPING } else { held }
}
/// 点过几次鼠标，只用来看变没变。不为这个另外听鼠标：系统会说上次问过以后按没按过。
pub fn clicks() -> u32 {
    thread_local!(static COUNT: Cell<u32> = const { Cell::new(0) });
    // SAFETY: 只读
    let pressed = [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON].iter().fold(false, |any, key| unsafe { GetAsyncKeyState(key.0.into()) } != 0 || any);
    COUNT.set(COUNT.get().wrapping_add(pressed.into()));
    COUNT.get()
}
/// 普通的箭头指针，给自己画的窗口用。
pub fn arrow() -> HCURSOR {
    // SAFETY: 系统自带的，不用还
    unsafe { LoadCursorW(None, IDC_ARROW) }.unwrap_or_default()
}
pub fn pointer() -> (i32, i32) {
    let mut at = POINT::default();
    // SAFETY: `at` 一直在
    _ = unsafe { GetCursorPos(&mut at) };
    (at.x, at.y)
}

// 替用户按

fn key(code: VIRTUAL_KEY, scan: u16, up: bool) -> INPUT {
    let long = scan & 0xE000 != 0 || [VK_RMENU, VK_LWIN, VK_RWIN, VK_RCONTROL].contains(&code);
    let flags = if long { KEYEVENTF_EXTENDEDKEY } else { KEYBD_EVENT_FLAGS(0) } | if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) };
    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: code, wScan: scan & 0xFF, dwFlags: flags, time: 0, dwExtraInfo: OURS } } }
}
fn send(all: &[INPUT]) {
    // SAFETY: 大小照实写了
    unsafe { SendInput(all, size_of::<INPUT>() as i32) };
}
/// 按一下，一口气发出去，中间插不进别的按键。用户按着、用不着的修饰键先松开，按完再按回去，所以不会留下一直按着的键。
pub fn tap(at: Stroke) {
    if at.key.vk == 0 {
        return;
    }
    let held: Vec<_> = MODS.iter().filter(|(code, _)| down(*code)).collect();
    let away: Vec<_> = held.iter().filter(|(_, bit)| at.mods & bit == 0).map(|(code, _)| *code).collect();
    let add: Vec<_> = [(VK_LCONTROL, CTRL), (VK_LMENU, ALT), (VK_LSHIFT, SHIFT), (VK_LWIN, WIN)].into_iter().filter(|(_, bit)| at.mods & bit != 0 && !held.iter().any(|one| one.1 == *bit)).map(|(code, _)| code).collect();
    let blank = || [key(BLANK, 0, false), key(BLANK, 0, true)];
    let mut all = vec![];
    if !away.is_empty() {
        all.extend(blank());
    }
    all.extend(away.iter().map(|code| key(*code, 0, true)));
    all.extend(add.iter().map(|code| key(*code, 0, false)));
    all.extend([key(VIRTUAL_KEY(at.key.vk), at.key.scan, false), key(VIRTUAL_KEY(at.key.vk), at.key.scan, true)]);
    all.extend(add.iter().rev().map(|code| key(*code, 0, true)));
    all.extend(away.iter().map(|code| key(*code, 0, false)));
    if !away.is_empty() {
        all.extend(blank());
    }
    send(&all);
}
/// 垫一下没用的键，见 `BLANK`。刚发过按键的程序，系统也让它换最前面的窗口。
pub fn blank() {
    send(&[key(BLANK, 0, false), key(BLANK, 0, true)]);
}
fn act(flags: MOUSE_EVENT_FLAGS, data: i32) -> INPUT {
    INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: OURS } } }
}
/// 滚一点，正数是往上、往右。
pub fn wheel(axis: usize, by: i32) {
    if by != 0 {
        send(&[act(if axis == 1 { MOUSEEVENTF_WHEEL } else { MOUSEEVENTF_HWHEEL }, by)]);
    }
}
/// 按下或松开一个鼠标键，在指针现在的地方。
pub fn button(number: u32, down: bool) {
    // SAFETY: 只读。左右键换过的，发出去还会再换一次
    let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
    let (press, lift, data) = match number {
        0 | 1 if (number == 0) != swapped => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, 0),
        0 | 1 => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, 0),
        2 => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, 0),
        side => (MOUSEEVENTF_XDOWN, MOUSEEVENTF_XUP, side as i32 - 2),
    };
    send(&[act(if down { press } else { lift }, data)]);
}

/// 用户正在用的那个窗口的键盘布局。
pub struct Real(HKL);
impl Real {
    pub fn now() -> Real {
        // SAFETY: 只读
        Real(unsafe { GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), None)) })
    }
}
impl Layout for Real {
    fn text(&self, key: Key) -> Option<char> {
        // SAFETY: 只读。最高位是“还要等下一个键”的记号
        let c = unsafe { MapVirtualKeyExW(key.vk.into(), MAPVK_VK_TO_CHAR, Some(self.0)) } & 0x7FFF_FFFF;
        char::from_u32(c).filter(|c| *c > ' ').and_then(|c| c.to_lowercase().next())
    }
    fn key(&self, letter: char) -> Option<Key> {
        // SAFETY: 只读
        let found = unsafe { VkKeyScanExW(u16::try_from(u32::from(letter)).ok()?, self.0) };
        // 高位是要按着哪些修饰键，要按着才打得出的不算
        if !(0..256).contains(&found) {
            return None;
        }
        Some(Key { vk: found as u16, scan: self.scan(found as u16) })
    }
    fn there(&self, key: Key) -> Key {
        // SAFETY: 只读
        let vk = unsafe { MapVirtualKeyExW(key.scan.into(), MAPVK_VSC_TO_VK_EX, Some(self.0)) } as u16;
        if vk == 0 { key } else { Key { vk, ..key } }
    }
}
impl Real {
    fn scan(&self, vk: u16) -> u16 {
        // SAFETY: 只读
        unsafe { MapVirtualKeyExW(vk.into(), MAPVK_VK_TO_VSC_EX, Some(self.0)) as u16 }
    }
}
/// 按一个苹果键码写的组合，和用户自己按一样。
pub fn press(code: u16, mods: u8) {
    if let Some(key) = place(code) {
        tap(Stroke { key, mods });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_the_layout_without_touching_anything() {
        let real = Real::now();
        // 没有桌面也有默认的布局；空格不算字
        assert_eq!(real.text(Key { vk: 0x20, scan: 0x39 }), None);
        assert!(real.key('\u{1F600}').is_none());
        _ = (mods(), clicks(), pointer(), now());
    }
    #[test]
    fn the_loop_wakes_and_stops() {
        let mut left = 3;
        pump(|| {
            left -= 1;
            (left > 0).then_some(1)
        });
        assert_eq!(left, 0);
    }
}
