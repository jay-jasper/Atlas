//! 和显示器说话的那条线。慢，一句几十毫秒，都排在这里一句句说，界面那边不等。

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Condvar, Mutex, mpsc::Sender},
    thread,
    time::Instant,
};

use windows::Win32::{
    Devices::Display::PHYSICAL_MONITOR,
    Foundation::{ERROR_GRAPHICS_DDCCI_VCP_NOT_SUPPORTED, GetLastError, HANDLE},
    Graphics::Gdi::HMONITOR,
};

use super::{
    displays::{Event, send},
    displays_desk_rules::{Display, How},
    displays_panel::Panel,
    displays_rules::{self as wire, Heard, LIGHT, MUTE, Pace, VOLUME, Waiting, patient},
    displays_screens::{self as screens, Screen},
    line,
};

/// 和显示器说话的几个系统函数，用到时才去找。它们在 `dxva2.dll` 里，没装媒体功能包的 Windows 可能没有，
/// 照平常那样直接连上，整个 `atlas-work` 都会开不了，和 `film.rs` 的 `late` 一样。没有就都答 0，当显示器不接受控制。
mod late {
    #![allow(non_snake_case)]
    use std::{mem::transmute, sync::LazyLock};

    use windows::{
        Win32::{
            Devices::Display::PHYSICAL_MONITOR,
            Foundation::HANDLE,
            Graphics::Gdi::HMONITOR,
            System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW},
        },
        core::{PCSTR, w},
    };

    fn find(name: &'static str) -> Option<usize> {
        // SAFETY: 只从系统文件夹里找，找到了一直留着；名字以零结尾
        unsafe { GetProcAddress(LoadLibraryExW(w!("dxva2.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?, PCSTR(name.as_ptr())) }.map(|at| at as usize)
    }
    macro_rules! late {
        ($($name:ident($($arg:ident: $kind:ty),*);)*) => {$(
            /// SAFETY: 和系统的同名函数要的一样。
            pub unsafe fn $name($($arg: $kind),*) -> i32 {
                static AT: LazyLock<Option<usize>> = LazyLock::new(|| find(concat!(stringify!($name), "\0")));
                // SAFETY: 参数照系统头文件里写的
                AT.map_or(0, |at| unsafe { transmute::<usize, unsafe extern "system" fn($($kind),*) -> i32>(at)($($arg),*) })
            }
        )*};
    }
    late! {
        GetNumberOfPhysicalMonitorsFromHMONITOR(monitor: HMONITOR, many: *mut u32);
        GetPhysicalMonitorsFromHMONITOR(monitor: HMONITOR, many: u32, all: *mut PHYSICAL_MONITOR);
        DestroyPhysicalMonitor(handle: HANDLE);
        GetVCPFeatureAndVCPFeatureReply(handle: HANDLE, code: u8, kind: *mut i32, now: *mut u32, most: *mut u32);
        SetVCPFeature(handle: HANDLE, code: u8, value: u32);
    }
}

/// 一直说不上话的显示器，连着几次以后就当它不接受控制了。
const GIVE_UP: u8 = 3;

#[derive(Default)]
struct Todo {
    waiting: Waiting,
    look: Option<bool>,
    ask: Option<u64>,
    /// 等着前面要设的都写完的。
    done: Vec<Sender<()>>,
}
pub struct Line(Arc<(Mutex<Todo>, Condvar)>);
impl Line {
    pub fn open() -> Line {
        let todo = Arc::new((Mutex::new(Todo::default()), Condvar::new()));
        let line = Line(todo.clone());
        _ = thread::Builder::new().name("ddc".into()).spawn(move || work(&todo));
        line
    }
    fn add(&self, change: impl FnOnce(&mut Todo)) {
        change(&mut self.0.0.lock().unwrap_or_else(|e| e.into_inner()));
        self.0.1.notify_one();
    }
    pub fn set(&self, key: &str, what: &str, value: f64) {
        self.add(|todo| todo.waiting.put(key, what, value));
    }
    pub fn look(&self, again: bool) {
        // 用户自己要找的那次说了算
        self.add(|todo| todo.look = Some(again && todo.look.unwrap_or(true)));
    }
    pub fn ask(&self, number: u64) {
        self.add(|todo| todo.ask = Some(number));
    }
    /// 前面要设的都真的写给显示器了，说一声。
    pub fn done(&self, to: Sender<()>) {
        self.add(|todo| todo.done.push(to));
    }
}
enum Job {
    Set(String, String, f64),
    Look(bool),
    Ask(u64),
}
fn work(todo: &(Mutex<Todo>, Condvar)) {
    let mut wires = Wires::new();
    loop {
        let job = {
            let mut now = todo.0.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                // 先把要设的都设完，再去问，问到的才是新的
                if let Some((key, what, value)) = now.waiting.take() {
                    break Job::Set(key, what, value);
                }
                now.done.drain(..).for_each(|to| _ = to.send(()));
                if let Some(again) = now.look.take() {
                    break Job::Look(again);
                }
                if let Some(number) = now.ask.take() {
                    break Job::Ask(number);
                }
                now = todo.1.wait(now).unwrap_or_else(|e| e.into_inner());
            }
        };
        match job {
            Job::Set(key, what, value) => wires.set(&key, &what, value),
            Job::Look(again) => {
                if !again {
                    wires.missed.clear();
                }
                let displays = wires.look();
                send(Event::Found(again, displays));
            }
            Job::Ask(number) => send(Event::Inside(number, wires.inside())),
        }
    }
}

/// 一块显示器的控制通道，放掉就关。
struct Channel {
    handle: HANDLE,
    pace: Pace,
}
impl Drop for Channel {
    fn drop(&mut self) {
        // SAFETY: 句柄是自己开的，只关这一次
        _ = unsafe { late::DestroyPhysicalMonitor(self.handle) };
    }
}
impl Channel {
    fn open(monitor: isize) -> Vec<Channel> {
        let (monitor, mut many) = (HMONITOR(monitor as _), 0);
        // SAFETY: 数组的大小就是系统刚说的；句柄失效了只会失败
        unsafe {
            if late::GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, &mut many) == 0 || many == 0 {
                return vec![];
            }
            let mut all = vec![PHYSICAL_MONITOR::default(); many as usize];
            if late::GetPhysicalMonitorsFromHMONITOR(monitor, many, all.as_mut_ptr()) == 0 {
                return vec![];
            }
            all.iter().map(|one| Channel { handle: one.hPhysicalMonitor, pace: Pace::default() }).collect()
        }
    }
    /// 歇够了再说一句。
    fn say<T>(&mut self, job: impl FnOnce(HANDLE) -> T) -> T {
        thread::sleep(self.pace.wait(Instant::now()));
        let done = job(self.handle);
        self.pace.spoke(Instant::now());
        done
    }
    /// 读一项，`fit` 看回的数对不对。
    fn read<T>(&mut self, code: u8, fit: impl Fn(u32, u32) -> Option<T>) -> Option<T> {
        patient(4, thread::sleep, || self.say(|handle| {
            let (mut now, mut most) = (0, 0);
            // SAFETY: 只写这两个数；拔掉了的句柄只会失败
            if unsafe { late::GetVCPFeatureAndVCPFeatureReply(handle, code, std::ptr::null_mut(), &mut now, &mut most) } != 0 {
                return fit(now, most).map_or(Heard::Again, Heard::Got);
            }
            // SAFETY: 紧跟在上面那句后面，中间没有别的调用
            let why = unsafe { GetLastError() };
            if why.0 == ERROR_GRAPHICS_DDCCI_VCP_NOT_SUPPORTED.0 as u32 { Heard::Never } else { Heard::Again }
        }))
    }
    fn write(&mut self, code: u8, value: u32) -> bool {
        // SAFETY: 只是把数发出去；拔掉了的句柄只会失败
        patient(3, thread::sleep, || self.say(|handle| if unsafe { late::SetVCPFeature(handle, code, value) } != 0 { Heard::Got(()) } else { Heard::Again })).is_some()
    }
}

/// 上次问到的。显示器时好时坏，这次没回话就先用它，不会一下子变成“不接受控制”。
#[derive(Clone, Default)]
struct Known {
    values: BTreeMap<String, f64>,
    most: HashMap<String, u32>,
    quiet: Option<bool>,
    loud: f64,
}
enum Way {
    /// 系统管亮度的，里面是它的编号。
    System(String),
    Channel(Channel),
}
pub struct Wires {
    ways: HashMap<String, Way>,
    known: HashMap<String, Known>,
    /// 连着几次没回话。
    missed: HashMap<String, u8>,
    panel: Option<Panel>,
}
impl Wires {
    pub fn new() -> Wires {
        line::com();
        // 量屏的位置要用真的像素
        line::aware();
        Wires { ways: HashMap::new(), known: HashMap::new(), missed: HashMap::new(), panel: None }
    }
    /// 重新找一遍，每块都问现在是多少。
    pub fn look(&mut self) -> Vec<Display> {
        self.ways.clear();
        // 睡醒以后旧的那条可能断了，重新连
        self.panel = Panel::open().ok();
        let levels = self.panel.as_ref().map(Panel::levels).unwrap_or_default();
        let displays: Vec<Display> = screens::all().into_iter().map(|screen| self.probe(screen, &levels)).collect();
        // 没回话的过几秒再问
        if displays.iter().any(|one| self.missed.get(&one.key).is_some_and(|times| *times < GIVE_UP)) {
            send(Event::Woke);
        }
        displays
    }
    fn probe(&mut self, screen: Screen, levels: &[(String, f64)]) -> Display {
        let mut display = Display { key: screen.key.clone(), name: screen.name, inside: screen.inside, how: How::Soft, values: BTreeMap::from([("light".into(), 1.0)]), quiet: None, loud: 0.0 };
        if let Some((instance, now)) = levels.iter().find(|one| wire::same_monitor(&one.0, &screen.key)) {
            display.how = How::System;
            display.values = BTreeMap::from([("light".into(), *now), ("dark".into(), 0.0)]);
            self.ways.insert(screen.key, Way::System(instance.clone()));
        } else if !screen.inside && let Some((channel, known)) = self.reach(&screen.key, screen.monitor) {
            display.how = How::Channel;
            (display.values, display.quiet, display.loud) = (known.values.clone(), known.quiet, known.loud);
            display.values.insert("dark".into(), 0.0);
            self.known.insert(screen.key.clone(), known);
            self.ways.insert(screen.key, Way::Channel(channel));
        }
        display
    }
    fn reach(&mut self, key: &str, monitor: isize) -> Option<(Channel, Known)> {
        let mut channels = Channel::open(monitor);
        for n in 0..channels.len() {
            let Some(light) = channels[n].read(LIGHT, |now, most| Some((wire::part(now, most)?, most))) else { continue };
            let mut channel = channels.swap_remove(n);
            let mut known = Known::default();
            let mut keep = |what: &str, (value, most): (f64, u32)| {
                known.values.insert(what.into(), value);
                known.most.insert(what.into(), most);
            };
            keep("light", light);
            for (what, code) in [("contrast", wire::CONTRAST), ("volume", VOLUME)] {
                if let Some(got) = channel.read(code, |now, most| Some((wire::part(now, most)?, most))) {
                    keep(what, got);
                }
            }
            if let Some(volume) = known.values.get_mut("volume") {
                known.quiet = channel.read(MUTE, |now, _| Some(now)).and_then(wire::muted);
                known.loud = *volume;
                if known.quiet == Some(true) {
                    *volume = 0.0;
                }
            }
            self.missed.remove(key);
            return Some((channel, known));
        }
        let times = self.missed.entry(key.into()).or_default();
        *times = (*times + 1).min(GIVE_UP);
        if *times == GIVE_UP {
            self.known.remove(key);
        }
        Some((channels.pop()?, self.known.get(key)?.clone()))
    }
    fn set(&mut self, key: &str, what: &str, value: f64) {
        match self.ways.get_mut(key) {
            Some(Way::System(instance)) if what == "light" => _ = self.panel.as_ref().map(|panel| panel.set(instance, value)),
            Some(Way::Channel(channel)) => {
                let (Some(code), Some(known)) = (wire::code(what), self.known.get_mut(key)) else { return };
                if what == "mute" {
                    channel.write(code, if value > 0.0 { 1 } else { 2 });
                    known.quiet = Some(value > 0.0);
                } else if let Some(most) = known.most.get(what) {
                    channel.write(code, wire::raw(value, *most));
                    known.values.insert(what.into(), value);
                }
            }
            _ => {}
        }
    }
    /// 内建屏现在各是多亮。
    fn inside(&self) -> HashMap<String, f64> {
        let levels = self.panel.as_ref().map(Panel::levels).unwrap_or_default();
        let way = |instance: &str| self.ways.iter().find(|one| matches!(one.1, Way::System(own) if own == instance)).map(|one| one.0.clone());
        levels.into_iter().filter_map(|(instance, now)| Some((way(&instance)?, now))).collect()
    }
}
