//! 听系统的广播：电源、插拔、换显示器、解锁。

use std::{cell::RefCell, sync::Arc, thread::{self, JoinHandle}, time::{Duration, Instant}};

use serde_json::Value;
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::{Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize}, LibraryLoader::GetModuleHandleW},
        UI::WindowsAndMessaging::*,
    },
    core::w,
};

use crate::{Done, Trouble, Work};

/// 用系统组件前，每条线自己说一声，用完放掉。写在用它的东西前面，这样最后才放。
pub struct Com(bool);
impl Com {
    pub fn new() -> Self {
        // SAFETY: 没有别的参数；成了的在 `drop` 里放掉
        Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: 和 `new` 里成功的那次成对，在同一条线上
            unsafe { CoUninitialize() };
        }
    }
}

thread_local!(static HEARD: RefCell<Vec<(u32, usize)>> = const { RefCell::new(vec![]) });

unsafe extern "system" fn hear(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if matches!(message, WM_POWERBROADCAST | WM_DEVICECHANGE | WM_DISPLAYCHANGE | WM_WTSSESSION_CHANGE) {
        HEARD.with_borrow_mut(|all| all.push((message, w.0)));
    }
    // SAFETY: 参数原样交给系统
    unsafe { DefWindowProcW(window, message, w, l) }
}

/// 不显示的窗口。只收消息的那种（`HWND_MESSAGE`）收不到广播，所以是一个普通窗口，只是从来不显示。
pub struct Ears(pub HWND);
impl Ears {
    pub fn open() -> Result<Self, Trouble> {
        let name = w!("AtlasWorkEars");
        // SAFETY: 名字是写死的，`hear` 一直在；登记过了会失败，不要紧
        let made = unsafe {
            let program = GetModuleHandleW(None).unwrap_or_default().into();
            RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(hear), hInstance: program, lpszClassName: name, ..Default::default() });
            CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, name, name, WS_POPUP, 0, 0, 0, 0, None, None, Some(program), None)
        };
        made.map(Self).map_err(|error| Trouble(format!("failed:{error}")))
    }
    /// 等一小会儿，返回这期间听到的。时间要短：工具不听了，得马上停。
    pub fn wait(&self) -> Vec<(u32, usize)> {
        let mut message = MSG::default();
        // SAFETY: 窗口是这条线开的，`message` 够大
        unsafe {
            MsgWaitForMultipleObjects(None, false, 150, QS_ALLINPUT);
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&message);
            }
        }
        HEARD.take()
    }
}
impl Drop for Ears {
    fn drop(&mut self) {
        // SAFETY: 自己开的窗口，在同一条线上关
        _ = unsafe { DestroyWindow(self.0) };
    }
}

/// 有动静就重新看一遍，和上次不一样才说；一开始先说一次。
/// `wakes` 说这条消息过多久再看，不相干的是空的；`every` 是没有动静也看一次。
/// 看的时候可能要等磁盘、等网络，所以另开一条线：窗口不能停着，不然别的程序的广播会卡在这里。
pub fn follow(work: &Work, ears: &Ears, every: Duration, wakes: impl Fn(u32, usize) -> Option<Duration>, look: impl Fn() -> Value + Send + Sync + 'static, same: fn(&Value, &Value) -> bool) -> Done {
    let look = Arc::new(look);
    let mut due = Instant::now();
    let mut looking: Option<JoinHandle<Value>> = None;
    let mut last: Option<Value> = None;
    while !work.stopped() {
        for after in ears.wait().into_iter().filter_map(|(message, w)| wakes(message, w)) {
            due = Instant::now() + after;
        }
        if looking.is_none() && due <= Instant::now() {
            due = Instant::now() + every;
            let look = look.clone();
            looking = Some(thread::spawn(move || look()));
        }
        if let Some(now) = looking.take_if(|one| one.is_finished()).and_then(|one| one.join().ok()) {
            if !last.as_ref().is_some_and(|old| same(old, &now)) {
                work.say(now.clone());
            }
            last = Some(now);
        }
    }
    Ok(Value::Null)
}
