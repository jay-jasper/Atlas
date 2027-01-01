//! 旁听键盘和鼠标：按键显示、快捷键单子用。钩子单独一条线，只往外递一句就放行，别的活再忙也不拖慢整台电脑的键盘。
//! 键码只在内存里走一趟，不写日志，不告诉工具。

use std::{
    cell::RefCell,
    sync::{Arc, atomic::{AtomicBool, Ordering}, mpsc},
    thread::JoinHandle,
};

use windows::Win32::{
    Foundation::*,
    System::{Com::{CLSCTX_INPROC_SERVER, CoCreateInstance}, Threading::GetCurrentThreadId},
    UI::{Accessibility::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
use windows::core::Interface;

use crate::win::screen_rules::keys::{ALT, CTRL, SHIFT, WIN, modifier};

/// Atlas 自己替用户打的字，和 `atlas-native/src/win/typing.rs` 里的 `OURS` 一样。
pub const OURS: usize = 0xA71A5;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Heard {
    /// 按着的修饰键变了。
    Mods(u8),
    /// 按下一个别的键，连同当时按着哪些修饰键。只有 `letters` 开着才说是哪个，不然都是 0。
    Key { code: u16, scan: u32, held: u8 },
    Click,
    Wheel(f64),
}
#[derive(Default)]
struct Wants {
    letters: bool,
    /// 要不要听鼠标。平时不听。
    mouse: AtomicBool,
    /// 滚轮收走，不给别的应用。
    eat: AtomicBool,
}
struct Line {
    say: mpsc::Sender<Heard>,
    /// 说了以后叫醒哪条线。
    wake: u32,
    wants: Arc<Wants>,
    held: u8,
}
impl Line {
    fn say(&self, what: Heard) {
        _ = self.say.send(what);
        // SAFETY: 只叫醒，不带东西
        _ = unsafe { PostThreadMessageW(self.wake, WM_NULL, WPARAM(0), LPARAM(0)) };
    }
}
thread_local! {
    static LINE: RefCell<Option<Line>> = const { RefCell::new(None) };
}

/// 放掉就不听了。
pub struct Ears {
    pub heard: mpsc::Receiver<Heard>,
    wants: Arc<Wants>,
    thread: u32,
    line: Option<JoinHandle<()>>,
}
impl Ears {
    /// `letters` 是要知道按了哪个键。要在自己有消息循环的线上开。
    pub fn open(letters: bool) -> Option<Ears> {
        let wants = Arc::new(Wants { letters, ..Wants::default() });
        let ((say, heard), (ready, up)) = (mpsc::channel(), mpsc::channel());
        // SAFETY: 没有参数
        let line = Line { say, wake: unsafe { GetCurrentThreadId() }, wants: wants.clone(), held: 0 };
        let line = std::thread::Builder::new().name("ears".into()).spawn(move || listen(line, &ready)).ok()?;
        let thread = up.recv().ok()?;
        Some(Ears { heard, wants, thread, line: Some(line) })
    }
    fn tell(&self, message: u32) {
        // SAFETY: 那条线在 `drop` 以前一直在
        _ = unsafe { PostThreadMessageW(self.thread, message, WPARAM(0), LPARAM(0)) };
    }
    pub fn mouse(&self, on: bool) {
        if self.wants.mouse.swap(on, Ordering::Relaxed) != on {
            self.tell(WM_APP);
        }
    }
    pub fn eat(&self, on: bool) {
        self.wants.eat.store(on, Ordering::Relaxed);
    }
}
impl Drop for Ears {
    fn drop(&mut self) {
        self.tell(WM_QUIT);
        _ = self.line.take().map(JoinHandle::join);
    }
}

struct Hook(HHOOK);
impl Hook {
    fn new(kind: WINDOWS_HOOK_ID, f: unsafe extern "system" fn(i32, WPARAM, LPARAM) -> LRESULT) -> Option<Hook> {
        // SAFETY: 回调是静态的；这条线有消息循环
        unsafe { SetWindowsHookExW(kind, Some(f), None, 0) }.ok().map(Hook)
    }
}
impl Drop for Hook {
    fn drop(&mut self) {
        // SAFETY: 自己装的
        _ = unsafe { UnhookWindowsHookEx(self.0) };
    }
}
fn listen(line: Line, ready: &mpsc::Sender<u32>) {
    let wants = line.wants.clone();
    let Some(_keys) = Hook::new(WH_KEYBOARD_LL, on_key) else { return };
    LINE.set(Some(line));
    let (mut mouse, mut message) = (None, MSG::default());
    // SAFETY: 只收自己这条线上的；先看一眼就有了消息队列，别的线才说得上话
    unsafe {
        _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
        _ = ready.send(GetCurrentThreadId());
        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            if message.message == WM_APP {
                mouse = wants.mouse.load(Ordering::Relaxed).then(|| mouse.take().or_else(|| Hook::new(WH_MOUSE_LL, on_mouse))).flatten();
            }
        }
    }
    LINE.set(None);
}
/// 正在变的那个键，系统还没算上，按它自己说的来。
fn held(code: u16, down: bool) -> u8 {
    // SAFETY: 只问键现在按着没有
    let one = |key: VIRTUAL_KEY| if key.0 == code { down } else { unsafe { GetAsyncKeyState(key.0.into()) < 0 } };
    [(VK_LCONTROL, CTRL), (VK_RCONTROL, CTRL), (VK_LSHIFT, SHIFT), (VK_RSHIFT, SHIFT), (VK_LMENU, ALT), (VK_RMENU, ALT), (VK_LWIN, WIN), (VK_RWIN, WIN)].iter().filter(|(key, _)| one(*key)).fold(0, |all, (_, bit)| all | bit)
}
unsafe extern "system" fn on_key(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: 系统给的，在这次调用里一直有效
        let key = unsafe { &*(l.0 as *const KBDLLHOOKSTRUCT) };
        let (vk, down) = (key.vkCode as u16, matches!(w.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN));
        if key.dwExtraInfo != OURS {
            LINE.with_borrow_mut(|line| {
                let Some(line) = line else { return };
                let now = held(vk, down);
                if modifier(vk) {
                    // 按着不放会一直重复，没变就不说
                    if std::mem::replace(&mut line.held, now) != now {
                        line.say(Heard::Mods(now));
                    }
                } else if down {
                    line.say(if line.wants.letters { Heard::Key { code: vk, scan: key.scanCode, held: now } } else { Heard::Key { code: 0, scan: 0, held: 0 } });
                }
            });
        }
    }
    // SAFETY: 原样交给下一个
    unsafe { CallNextHookEx(None, code, w, l) }
}
unsafe extern "system" fn on_mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: 系统给的，在这次调用里一直有效
        let mouse = unsafe { &*(l.0 as *const MSLLHOOKSTRUCT) };
        let eaten = LINE.with_borrow(|line| {
            let Some(line) = line else { return false };
            match w.0 as u32 {
                WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN => line.say(Heard::Click),
                WM_MOUSEWHEEL | WM_MOUSEHWHEEL => {
                    line.say(Heard::Wheel(f64::from((mouse.mouseData >> 16) as i16) / f64::from(WHEEL_DELTA)));
                    return line.wants.eat.load(Ordering::Relaxed);
                }
                _ => {}
            }
            false
        });
        if eaten {
            return LRESULT(1);
        }
    }
    // SAFETY: 原样交给下一个
    unsafe { CallNextHookEx(None, code, w, l) }
}

/// 用户是不是正在密码框里。Windows 没有“密码框占着键盘”这回事，只能问正在打字的那个框；它不答就当是，宁可不显示。
pub struct Secret(Option<IUIAutomation>);
impl Secret {
    pub fn new() -> Secret {
        // SAFETY: 这条线已经开了 COM
        let made = unsafe { CoCreateInstance::<_, IUIAutomation>(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }.ok();
        if let Some(quick) = made.as_ref().and_then(|one| one.cast::<IUIAutomation2>().ok()) {
            // SAFETY: 应用没反应时最多等 0.2 秒
            _ = unsafe { quick.SetConnectionTimeout(200).and_then(|()| quick.SetTransactionTimeout(200)) };
        }
        Secret(made)
    }
    pub fn typing(&self) -> bool {
        // SAFETY: 只读一个属性
        self.0.as_ref().and_then(|all| unsafe { all.GetFocusedElement().ok()?.CurrentIsPassword().ok() }).is_none_or(|yes| yes.as_bool())
    }
}
