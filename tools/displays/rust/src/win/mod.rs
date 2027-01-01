//! Windows 那边的手脚：主线程管窗口、消息和 `Desk`，`line` 那条线和显示器说话，听键盘的又是一条。

mod layers;
mod line;
mod panel;
mod screens;
mod speaker;

use std::{
    collections::{HashMap, HashSet},
    env, process,
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    thread,
};

use serde_json::Value;
use tool::keys::{self, Keys};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        Graphics::Gdi::{BLACK_BRUSH, GetStockObject, HBRUSH},
        System::{
            Com::{COINIT_MULTITHREADED, CoInitializeEx},
            LibraryLoader::GetModuleHandleW,
            Power::{POWERBROADCAST_SETTING, RegisterPowerSettingNotification},
            SystemServices::GUID_CONSOLE_DISPLAY_STATE,
            Threading::GetCurrentThreadId,
        },
        UI::{
            HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext},
            Input::KeyboardAndMouse::*,
            WindowsAndMessaging::*,
        },
    },
    core::w,
};

use crate::desk::{Act, Desk, Display, Sound, stories};
use layers::{Hint, Layers};
use line::{Line, Wires};
use screens::Screen;

/// 别的线、系统告诉主线程的。
pub enum Event {
    /// 工具说的一行。
    Said(Value),
    /// 工具不要我们了。
    End,
    /// 插了、拔了屏，换了分辨率。
    Screens,
    /// 屏幕醒了，或者有的显示器刚才没回话。
    Woke,
    Found(bool, Vec<Display>),
    Inside(u64, HashMap<String, f64>),
    /// 按了音量键，第二个是不是一小格一小格地调。
    Volume(Sound, bool),
    /// 有别的窗口到前面来了。
    Raise,
}
static DOOR: OnceLock<(Sender<Event>, u32)> = OnceLock::new();
pub fn send(event: Event) {
    if let Some((to, main)) = DOOR.get()
        && to.send(event).is_ok()
    {
        // SAFETY: 只是叫醒主线程
        _ = unsafe { PostThreadMessageW(*main, WM_APP, WPARAM(0), LPARAM(0)) };
    }
}

/// 每秒看一次：跟着内建屏、黑窗口还在不在最上面、声音换没换地方。
const TICK: usize = 1;
/// 屏变了以后过几秒再找，刚醒时显示器还不理人。
const SOON: usize = 2;
const HINT: usize = 3;

pub fn main() {
    // SAFETY: 还没有窗口，这时设才算数。不设的话坐标是按 100% 缩放骗我们的
    _ = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    if env::args().nth(1).as_deref() == Some("show") {
        return tool::tell(&stories(&Wires::new().look()));
    }
    if let Err(error) = run() {
        tool::give_up(&tool::Problem(error.message()));
    }
    process::exit(0)
}

/// 屏幕关着。刚登记时系统会先说一次“开着”，那次不算醒。
static ASLEEP: AtomicBool = AtomicBool::new(false);
unsafe extern "system" fn told(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match message {
        WM_DISPLAYCHANGE => send(Event::Screens),
        WM_POWERBROADCAST if w.0 as u32 == PBT_APMRESUMEAUTOMATIC => send(Event::Woke),
        WM_POWERBROADCAST if w.0 as u32 == PBT_POWERSETTINGCHANGE && l.0 != 0 => {
            // SAFETY: 系统给的，在这次调用里有效；只登记了屏幕开关这一项
            let on = unsafe { (*(l.0 as *const POWERBROADCAST_SETTING)).Data[0] } == 1;
            if ASLEEP.swap(!on, Ordering::Relaxed) && on {
                send(Event::Woke);
            }
        }
        _ => {}
    }
    // SAFETY: 原样交给系统
    unsafe { DefWindowProcW(window, message, w, l) }
}
unsafe extern "system" fn plain(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: 原样交给系统
    unsafe { DefWindowProcW(window, message, w, l) }
}
/// 听系统通知的窗口，不露面。`WM_DISPLAYCHANGE` 只发给普通窗口，不能用只收消息的那种。
fn listener() -> windows::core::Result<HWND> {
    // SAFETY: 都在主线程上；窗口一直开到程序退出
    unsafe {
        let me = GetModuleHandleW(None)?.into();
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(told), hInstance: me, lpszClassName: w!("AtlasDisplays"), ..Default::default() });
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(plain), hInstance: me, lpszClassName: layers::BLACK, hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0), ..Default::default() });
        let window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, w!("AtlasDisplays"), w!(""), WS_POPUP, 0, 0, 0, 0, None, None, Some(me), None)?;
        // 只关屏幕、电脑没睡的，靠这个知道
        _ = RegisterPowerSettingNotification(window.into(), &GUID_CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_WINDOW_HANDLE);
        Ok(window)
    }
}

fn run() -> windows::core::Result<()> {
    let (to, from) = mpsc::channel();
    // SAFETY: 主线程自己的，一直开到程序退出；先看一眼消息，队列才建好，别的线才叫得醒
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        _ = PeekMessageW(&mut MSG::default(), None, 0, 0, PM_NOREMOVE);
        _ = DOOR.set((to, GetCurrentThreadId()));
    }
    let mut hands = Hands { window: listener()?, line: Line::open(), layers: Layers::default(), hint: Hint::default(), screens: screens::all(), keys: None, target: None, ticking: false };
    let mut desk = Desk::default();
    thread::spawn(|| {
        tool::listen(|line| send(Event::Said(line)));
        send(Event::End);
    });
    let mut message = MSG::default();
    // SAFETY: 主线程自己的消息循环，`message` 一直有效
    while unsafe { GetMessageW(&mut message, None, 0, 0) }.0 > 0 {
        if message.message == WM_APP && message.hwnd.is_invalid() {
            if !hands.events(&mut desk, &from) {
                break;
            }
        } else if message.message == WM_TIMER && message.hwnd == hands.window {
            hands.timer(&mut desk, message.wParam.0);
        } else {
            // SAFETY: 刚收到的那条
            _ = unsafe { DispatchMessageW(&message) };
        }
        hands.act(&mut desk);
    }
    Ok(())
}

struct Hands {
    window: HWND,
    line: Line,
    layers: Layers,
    hint: Hint,
    screens: Vec<Screen>,
    /// 音量键归我们管时才听键盘。
    keys: Option<Keys>,
    /// 音量键现在调哪块屏。
    target: Option<String>,
    ticking: bool,
}
impl Hands {
    /// 工具不要我们了就回 `false`。
    fn events(&mut self, desk: &mut Desk, from: &Receiver<Event>) -> bool {
        for event in from.try_iter() {
            match event {
                Event::Said(line) => {
                    let mouse = screens::under_mouse(&self.screens).map(|one| one.key.clone());
                    desk.hear(&line, mouse.as_deref());
                    if !line["volume"].is_null() {
                        self.sound(desk);
                    }
                }
                Event::End => return false,
                Event::Screens => {
                    self.screens = screens::all();
                    let keys: Vec<String> = self.screens.iter().map(|one| one.key.clone()).collect();
                    desk.screens(&keys);
                    self.layers.fit(&self.screens);
                    self.after(SOON, 3000);
                }
                Event::Woke => self.after(SOON, 3000),
                Event::Found(again, displays) => {
                    self.screens = screens::all();
                    self.layers.fit(&self.screens);
                    desk.found(again, displays);
                    self.sound(desk);
                }
                Event::Inside(asked, real) => desk.heard(asked, &real),
                Event::Volume(pressed, fine) => {
                    if let Some(key) = &self.target {
                        desk.sound(key, pressed, fine);
                    }
                }
                Event::Raise => {
                    self.layers.raise();
                    self.hint.raise();
                }
            }
            // 一件一件做，后面的才看得到前面的结果
            self.act(desk);
        }
        true
    }
    fn timer(&mut self, desk: &mut Desk, which: usize) {
        match which {
            TICK => {
                if desk.watching() {
                    desk.ask();
                }
                self.sound(desk);
                self.layers.raise();
                self.hint.raise();
            }
            SOON => {
                self.stop(SOON);
                self.line.look(true);
            }
            _ => {
                self.stop(HINT);
                self.hint.hide();
            }
        }
    }
    fn act(&mut self, desk: &mut Desk) {
        for act in desk.acts.drain(..) {
            match act {
                Act::Send { key, what, value } => self.line.set(&key, &what, value),
                Act::Shade(key, part) => self.layers.put(&key, &self.screens, part),
                Act::Clear => self.layers.clear(),
                Act::Ask(number) => self.line.ask(number),
                Act::Look { again } => self.line.look(again),
                Act::Hint { key, words, seconds } => {
                    let screen = key.map_or_else(|| screens::under_mouse(&self.screens), |key| self.screens.iter().find(|one| one.key == key));
                    if let Some(screen) = screen {
                        self.hint.show(&words, screen);
                        self.after(HINT, seconds * 1000);
                    }
                }
                Act::Tell(said) => tool::tell(&said),
            }
        }
        let wanted = desk.watching() || desk.volume || self.layers.any();
        if wanted != self.ticking {
            self.ticking = wanted;
            if wanted { self.after(TICK, 1000) } else { self.stop(TICK) }
        }
    }
    /// 音量键现在该调哪块屏；没有就不听键盘，全交给系统。
    fn sound(&mut self, desk: &Desk) {
        self.target = desk.volume.then(speaker::now).and_then(Result::ok).and_then(|now| desk.speaker(&now.name, now.display, now.can));
        match (&self.target, &self.keys) {
            (Some(_), None) => self.keys = volume_keys(),
            (None, Some(_)) => self.keys = None,
            _ => {}
        }
    }
    fn after(&self, which: usize, wait: u32) {
        // SAFETY: 自己的窗口；同一个编号再设就是重新数
        unsafe { SetTimer(Some(self.window), which, wait, None) };
    }
    fn stop(&self, which: usize) {
        // SAFETY: 自己的窗口，没设过也只会失败
        _ = unsafe { KillTimer(Some(self.window), which) };
    }
}

fn volume_keys() -> Option<Keys> {
    // 按下时接管了的，抬起也要一起拦，不然系统只收到一半。
    let mut taken = HashSet::new();
    keys::listen(move |key| {
        let pressed = match VIRTUAL_KEY(key.code) {
            VK_VOLUME_UP => Sound::Up,
            VK_VOLUME_DOWN => Sound::Down,
            VK_VOLUME_MUTE => Sound::Mute,
            _ => return false,
        };
        if !key.down {
            return taken.remove(&key.code);
        }
        // SAFETY: 只问这个键现在按着没有
        let held = |key: VIRTUAL_KEY| unsafe { GetAsyncKeyState(key.0.into()) } < 0;
        // 静音键按着不放会连着来，只算第一下
        if taken.insert(key.code) || pressed != Sound::Mute {
            send(Event::Volume(pressed, held(VK_SHIFT) && held(VK_MENU)));
        }
        true
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 没有桌面、没有显示器、没有声卡也不能崩；不改任何东西。
    #[test]
    fn looking_around_never_fails() {
        for screen in screens::all() {
            assert!(!screen.key.is_empty() && !screen.name.is_empty() && screen.scale() > 0.0);
        }
        // SAFETY: 测试这条线自己的
        _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        _ = speaker::now();
        assert!(panel::Panel::open().map(|panel| panel.levels()).unwrap_or_default().iter().all(|one| (0.0..=1.0).contains(&one.1)));
    }
}
