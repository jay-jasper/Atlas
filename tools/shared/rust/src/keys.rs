//! 听全局的键盘，只有 Windows。放掉就不听了。
//!
//! 听的那条线什么都不干，只问 `hear` 一句：回得慢，系统会悄悄把监听拿掉，整台电脑打字也跟着卡。

use std::{
    cell::RefCell,
    sync::mpsc,
    thread::{self, JoinHandle},
};

use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::Threading::{GetCurrentThread, GetCurrentThreadId, SetThreadPriority, THREAD_PRIORITY_HIGHEST},
    UI::WindowsAndMessaging::*,
};

pub struct Key {
    /// 系统给键的编号（`VK_…`）。
    pub code: u16,
    /// 键在键盘上的位置，和键盘布局无关。
    pub scan: u32,
    /// 右边那组的同名键，例如数字区的回车。
    pub extended: bool,
    pub down: bool,
}
/// 返回 `true` 就不交给别的应用。
type Hear = Box<dyn FnMut(&Key) -> bool>;
thread_local! {
    static HEAR: RefCell<Option<Hear>> = const { RefCell::new(None) };
}
/// 多久重新装一次，毫秒。系统嫌慢拿掉监听时不说一声，只能自己定时换新的。
const AGAIN: u32 = 60_000;

pub struct Keys {
    id: u32,
    thread: Option<JoinHandle<()>>,
}
impl Drop for Keys {
    fn drop(&mut self) {
        // SAFETY: 只是给那条线发一句“走吧”，线已经没了也只会失败
        _ = unsafe { PostThreadMessageW(self.id, WM_QUIT, WPARAM(0), LPARAM(0)) };
        _ = self.thread.take().map(JoinHandle::join);
    }
}
/// 开始听。装不上就没有。
pub fn listen(hear: impl FnMut(&Key) -> bool + Send + 'static) -> Option<Keys> {
    let (ready, id) = mpsc::channel();
    let thread = thread::Builder::new().name("keys".into()).spawn(move || watch(Box::new(hear), &ready)).ok()?;
    let id = id.recv().ok()?;
    Some(Keys { id, thread: Some(thread) })
}
fn watch(hear: Hear, ready: &mpsc::Sender<u32>) {
    HEAR.set(Some(hear));
    let mut message = MSG::default();
    // SAFETY: 都在这条线上；`message` 一直有效，监听在退出前拿掉
    unsafe {
        // 先有消息队列，别的线程才能发过来
        _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
        _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
        let Ok(mut hook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(heard), None, 0) else { return };
        _ = ready.send(GetCurrentThreadId());
        SetTimer(None, 0, AGAIN, None);
        while GetMessageW(&mut message, None, 0, 0).0 > 0 {
            // 先装新的再拿掉旧的，中间不漏；都在这条线上，同一个键不会听到两次
            if message.message == WM_TIMER && let Ok(fresh) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(heard), None, 0) {
                _ = UnhookWindowsHookEx(std::mem::replace(&mut hook, fresh));
            }
        }
        _ = UnhookWindowsHookEx(hook);
    }
}
unsafe extern "system" fn heard(code: i32, what: WPARAM, about: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY: 系统给的，在这次调用里一直有效
        let key = unsafe { &*(about.0 as *const KBDLLHOOKSTRUCT) };
        let key = Key { code: key.vkCode as u16, scan: key.scanCode, extended: key.flags.contains(LLKHF_EXTENDED), down: matches!(what.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN) };
        if HEAR.with_borrow_mut(|hear| hear.as_mut().is_some_and(|hear| hear(&key))) {
            return LRESULT(1);
        }
    }
    // SAFETY: 原样交给下一个
    unsafe { CallNextHookEx(None, code, what, about) }
}
