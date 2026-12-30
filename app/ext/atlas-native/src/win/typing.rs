//! 替用户按键、看输入法，Windows 上的写法。

use std::{sync::Mutex, thread::sleep, time::{Duration, Instant}};

use windows::Win32::{
    Foundation::{HWND, LPARAM, WPARAM},
    UI::{Input::{Ime::*, KeyboardAndMouse::*}, WindowsAndMessaging::*},
};

use crate::{hooks, tools::runner::later, windows::ax};

/// Atlas 自己发的按键带上它，自己的监听会跳过。
pub const OURS: usize = 0xA71A5;
pub const V: u16 = VK_V.0;

fn key(code: VIRTUAL_KEY, unit: u16, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    let ki = KEYBDINPUT { wVk: code, wScan: unit, dwFlags: flags, time: 0, dwExtraInfo: OURS };
    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki } }
}

fn tap(code: VIRTUAL_KEY, extended: bool) -> [INPUT; 2] {
    let flags = if extended { KEYEVENTF_EXTENDEDKEY } else { KEYBD_EVENT_FLAGS(0) };
    [key(code, 0, flags), key(code, 0, flags | KEYEVENTF_KEYUP)]
}

/// 一口气发出去，中间插不进别的按键。用户还按着的修饰键先松开，发完再按回去。
fn send(inputs: &[INPUT], control: bool) {
    let all = [VK_LSHIFT, VK_RSHIFT, VK_LMENU, VK_RMENU, VK_LWIN, VK_RWIN, VK_LCONTROL, VK_RCONTROL];
    let extended = |k: VIRTUAL_KEY| if [VK_RMENU, VK_LWIN, VK_RWIN, VK_RCONTROL].contains(&k) { KEYEVENTF_EXTENDEDKEY } else { KEYBD_EVENT_FLAGS(0) };
    let held: Vec<_> = all.into_iter().filter(|k| hooks::down(*k)).collect();
    let mut out = vec![];
    if !held.is_empty() {
        // 单独松开 Alt 会打开菜单，松开 Windows 键会打开开始菜单，中间垫一个没用的键就不会
        out.extend(tap(VIRTUAL_KEY(0xE8), false));
    }
    out.extend(held.iter().map(|k| key(*k, 0, extended(*k) | KEYEVENTF_KEYUP)));
    if control {
        out.push(key(VK_LCONTROL, 0, KEYBD_EVENT_FLAGS(0)));
    }
    out.extend(inputs);
    if control {
        out.push(key(VK_LCONTROL, 0, KEYEVENTF_KEYUP));
    }
    out.extend(held.iter().map(|k| key(*k, 0, extended(*k))));
    if held.iter().any(|k| [VK_LMENU, VK_RMENU, VK_LWIN, VK_RWIN].contains(k)) {
        out.extend(tap(VIRTUAL_KEY(0xE8), false));
    }
    unsafe { SendInput(&out, size_of::<INPUT>() as i32) };
}

/// 最前面的是哪个应用，Atlas 自己也算。
pub fn front() -> Option<i32> {
    if ax::ours_in_front() { Some(std::process::id() as i32) } else { ax::front().map(|app| app.pid) }
}

/// 从 Atlas 的普通窗口里粘贴时，回到它下面的那个应用。返回要放进哪个应用。
pub fn step_back() -> Option<i32> {
    // Atlas 在最前面时，这个是它下面的
    let under = ax::front().map(|app| app.pid);
    if ax::ours_in_front()
        && let Some(under) = ax::front_window().ok()
    {
        _ = ax::handle(under.id).map(|window| window.raise());
    }
    under
}

/// 等 Atlas 自己的窗口都让出键盘。面板收起要一点时间。
pub fn wait_until_away() {
    let start = Instant::now();
    while ax::ours_in_front() && start.elapsed() < Duration::from_millis(800) {
        sleep(Duration::from_millis(15));
    }
    sleep(Duration::from_millis(40));
}

/// 删掉光标前面几个字。
pub fn delete(count: usize) {
    (0..count).for_each(|_| send(&tap(VK_BACK, false), false));
    sleep(Duration::from_millis(30 + count as u64 * 10));
}

/// 像键盘一样打出来，不经过输入法。
pub fn write(text: &str) {
    let units: Vec<u16> = text.encode_utf16().collect();
    let press = |unit: &u16| [key(VIRTUAL_KEY(0), *unit, KEYEVENTF_UNICODE), key(VIRTUAL_KEY(0), *unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)];
    send(&units.iter().flat_map(press).collect::<Vec<_>>(), false);
    sleep(Duration::from_millis(8));
}

/// 替用户按一次粘贴。
pub fn press_paste() {
    send(&tap(VK_V, false), true);
}

/// 替用户按一次复制。
pub fn copy() {
    send(&tap(VK_C, false), true);
}

/// 光标往回退几个字。
pub fn left(count: usize) {
    (0..count).for_each(|_| send(&tap(VK_LEFT, true), false));
}

/// 现在按着哪些修饰键；0 是一个都没按。
pub fn modifiers() -> u32 {
    hooks::held(None).into()
}

/// Windows 没有"谁都收不到按键"这种状态。
pub fn secure() -> bool {
    false
}

pub fn secure_holder() -> Option<String> {
    None
}

#[derive(Default)]
pub struct Keyboard {
    /// 按键会进 Atlas 自己的窗口。
    pub ours: bool,
    /// 直接出字，没有输入法在拼写。
    pub layout: bool,
    /// 输入法是哪个应用。这里不知道，候选框按窗口的种类认。
    pub input_method: String,
}

const GET_MODE: usize = 1;
const SET_MODE: usize = 2;
const GET_OPEN: usize = 5;

/// 问一个窗口的输入法。对方没反应就不等了。
fn ask(window: HWND, what: usize, with: isize) -> Option<usize> {
    let mut answer = 0;
    unsafe {
        let ime = ImmGetDefaultIMEWnd(window);
        if ime.is_invalid() {
            return None;
        }
        SendMessageTimeoutW(ime, WM_IME_CONTROL, WPARAM(what), LPARAM(with), SMTO_ABORTIFHUNG, 100, Some(&mut answer)).0
    };
    Some(answer)
}

/// 输入法开着，而且正在打中文这类要拼写的字。
fn composing_mode(window: HWND) -> bool {
    ask(window, GET_OPEN, 0).is_some_and(|open| open != 0) && ask(window, GET_MODE, 0).is_some_and(|mode| mode as u32 & IME_CMODE_NATIVE.0 != 0)
}

pub fn keyboard() -> Keyboard {
    let front = unsafe { GetForegroundWindow() };
    Keyboard { ours: ax::ours_in_front(), layout: !composing_mode(front), input_method: String::new() }
}

/// 把键盘还给下面那个应用。
pub fn release_keyboard() {
    if ax::ours_in_front() {
        _ = ax::listed().first().map(|window| ax::handle(window.id).map(|window| window.raise()));
    }
}

/// 只会换英文，没有别的可选。
pub fn keyboards() -> Vec<Vec<String>> {
    vec![]
}

/// 打开面板时换成英文，关上时换回来。
pub fn switch(to: Option<String>) {
    /// 换过哪个窗口的，原来是什么。
    static BEFORE: Mutex<Option<(isize, usize)>> = Mutex::new(None);
    if to.is_none() {
        if let Some((window, mode)) = BEFORE.lock().unwrap_or_else(|e| e.into_inner()).take() {
            ask(HWND(window as *mut _), SET_MODE, mode as isize);
        }
        return;
    }
    // 面板刚要出来，等它到最前面再换
    later(Duration::from_millis(60), |_| {
        let front = unsafe { GetForegroundWindow() };
        if !ax::ours_in_front() || !composing_mode(front) {
            return;
        }
        let Some(mode) = ask(front, GET_MODE, 0) else { return };
        ask(front, SET_MODE, mode as isize & !(IME_CMODE_NATIVE.0 as isize));
        BEFORE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert((front.0 as isize, mode));
    });
}
