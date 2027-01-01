//! 听全局的键盘和鼠标。都在一条线上，按名字登记；谁都不要了就不听。

use std::sync::{Arc, RwLock, mpsc};

use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::Threading::GetCurrentThreadId,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

use crate::typing::OURS;

/// 按着的修饰键，和 `windows/hold.rs` 里的一样。`COMMAND` 是 Windows 键。
pub const COMMAND: u8 = 1;
pub const CONTROL: u8 = 2;
pub const OPTION: u8 = 4;
pub const SHIFT: u8 = 8;

#[derive(Clone, Copy, PartialEq)]
pub enum What {
    /// `again` 是按着不放时重复的。
    KeyDown { code: u16, again: bool },
    KeyUp(u16),
    Move,
    /// `right` 是右键，中键两个都不是。
    Down { left: bool, right: bool },
    Up { left: bool, right: bool },
    /// 滚轮，向上为正，一格是 120，触控板一次不满一格。
    Scroll(i32),
}

#[derive(Clone, Copy)]
pub struct Event {
    pub what: What,
    /// 这件事发生以后，按着哪些修饰键。
    pub held: u8,
    pub x: f64,
    pub y: f64,
}

/// 返回 `true` 就不交给别的应用。要马上返回，不然系统会把监听停掉。
type Listener = Arc<dyn Fn(&Event) -> bool + Send + Sync>;

struct Entry {
    name: &'static str,
    keys: bool,
    mouse: bool,
    listener: Listener,
}

static LISTENERS: RwLock<Vec<Entry>> = RwLock::new(vec![]);
/// 听的那条线的编号，用来告诉它登记的变了。
static THREAD: RwLock<Option<u32>> = RwLock::new(None);

/// 登记，同名的换掉。
pub fn listen(name: &'static str, keys: bool, mouse: bool, f: impl Fn(&Event) -> bool + Send + Sync + 'static) {
    {
        let mut all = LISTENERS.write().unwrap_or_else(|e| e.into_inner());
        all.retain(|entry| entry.name != name);
        all.push(Entry { name, keys, mouse, listener: Arc::new(f) });
    }
    changed();
}

pub fn listening(name: &str) -> bool {
    LISTENERS.read().unwrap_or_else(|e| e.into_inner()).iter().any(|entry| entry.name == name)
}

pub fn forget(name: &str) {
    LISTENERS.write().unwrap_or_else(|e| e.into_inner()).retain(|entry| entry.name != name);
    changed();
}

fn changed() {
    let mut thread = THREAD.write().unwrap_or_else(|e| e.into_inner());
    if thread.is_none() {
        let (ready, id) = mpsc::channel();
        _ = std::thread::Builder::new().name("hooks".into()).spawn(move || watch(ready));
        *thread = id.recv().ok();
    }
    _ = thread.map(|id| unsafe { PostThreadMessageW(id, WM_APP, WPARAM(0), LPARAM(0)) });
}

fn watch(ready: mpsc::Sender<u32>) {
    let mut message = MSG::default();
    unsafe {
        // 先有消息队列，别的线程才能发过来
        _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
        _ = ready.send(GetCurrentThreadId());
        let (mut keys, mut mouse) = (None, None);
        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            if message.hwnd.is_invalid() && message.message == WM_APP {
                let wants = |of: fn(&Entry) -> bool| LISTENERS.read().unwrap_or_else(|e| e.into_inner()).iter().any(of);
                set(&mut keys, wants(|e| e.keys), WH_KEYBOARD_LL, on_key);
                set(&mut mouse, wants(|e| e.mouse), WH_MOUSE_LL, on_mouse);
            }
        }
    }
}

fn set(hook: &mut Option<HHOOK>, wanted: bool, kind: WINDOWS_HOOK_ID, f: unsafe extern "system" fn(i32, WPARAM, LPARAM) -> LRESULT) {
    if !wanted {
        _ = hook.take().map(|hook| unsafe { UnhookWindowsHookEx(hook) });
    } else if hook.is_none() {
        *hook = unsafe { SetWindowsHookExW(kind, Some(f), None, 0) }.ok();
    }
}

pub fn down(code: VIRTUAL_KEY) -> bool {
    let state = unsafe { GetAsyncKeyState(code.0 as i32) };
    state < 0
}

/// 现在按着的修饰键。`changing` 是正在变的那个键：系统还没算上它。
pub fn held(changing: Option<(u16, bool)>) -> u8 {
    let one = |code: VIRTUAL_KEY| match changing {
        Some((which, now)) if which == code.0 => now,
        _ => down(code),
    };
    let either = |keys: [VIRTUAL_KEY; 2], bit| if keys.into_iter().any(one) { bit } else { 0 };
    either([VK_LWIN, VK_RWIN], COMMAND) | either([VK_LCONTROL, VK_RCONTROL], CONTROL) | either([VK_LMENU, VK_RMENU], OPTION) | either([VK_LSHIFT, VK_RSHIFT], SHIFT)
}

/// 是修饰键。
pub fn modifier(code: u16) -> bool {
    [VK_LWIN, VK_RWIN, VK_LCONTROL, VK_RCONTROL, VK_LMENU, VK_RMENU, VK_LSHIFT, VK_RSHIFT, VK_CONTROL, VK_MENU, VK_SHIFT].iter().any(|k| k.0 == code)
}

fn tell(event: Event, keys: bool) -> bool {
    // 先拿出来再叫：叫的时候可能有人在改登记
    let all: Vec<Listener> = {
        let all = LISTENERS.read().unwrap_or_else(|e| e.into_inner());
        all.iter().filter(|e| if keys { e.keys } else { e.mouse }).map(|e| e.listener.clone()).collect()
    };
    let mut taken = false;
    for listener in all {
        taken |= listener(&event);
    }
    taken
}

unsafe extern "system" fn on_key(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // 系统给的，在这次调用里一直有效
        let key = unsafe { &*(l.0 as *const KBDLLHOOKSTRUCT) };
        if key.dwExtraInfo != OURS {
            let vk = key.vkCode as u16;
            let pressed = matches!(w.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            let what = if pressed { What::KeyDown { code: vk, again: down(VIRTUAL_KEY(vk)) } } else { What::KeyUp(vk) };
            if tell(Event { what, held: held(Some((vk, pressed))), x: 0.0, y: 0.0 }, true) {
                return LRESULT(1);
            }
        }
    }
    unsafe { CallNextHookEx(None, code, w, l) }
}

unsafe extern "system" fn on_mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let mouse = unsafe { &*(l.0 as *const MSLLHOOKSTRUCT) };
        let what = match w.0 as u32 {
            WM_MOUSEMOVE => Some(What::Move),
            WM_LBUTTONDOWN => Some(What::Down { left: true, right: false }),
            WM_RBUTTONDOWN => Some(What::Down { left: false, right: true }),
            WM_MBUTTONDOWN => Some(What::Down { left: false, right: false }),
            WM_LBUTTONUP => Some(What::Up { left: true, right: false }),
            WM_RBUTTONUP => Some(What::Up { left: false, right: true }),
            WM_MBUTTONUP => Some(What::Up { left: false, right: false }),
            WM_MOUSEWHEEL => Some(What::Scroll(i32::from((mouse.mouseData >> 16) as u16 as i16))),
            _ => None,
        };
        if let Some(what) = what.filter(|_| mouse.dwExtraInfo != OURS) {
            let event = Event { what, held: held(None), x: mouse.pt.x.into(), y: mouse.pt.y.into() };
            // 移动不能拦，拦了指针就不动了
            if tell(event, false) && what != What::Move {
                return LRESULT(1);
            }
        }
    }
    unsafe { CallNextHookEx(None, code, w, l) }
}
