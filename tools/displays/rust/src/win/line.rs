//! 和显示器说话的那条线。慢，一句几十毫秒，都排在这里一句句说，界面那边不等。

use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Condvar, Mutex},
    thread,
    time::Instant,
};

use windows::Win32::{
    Devices::Display::*,
    Foundation::{ERROR_GRAPHICS_DDCCI_VCP_NOT_SUPPORTED, GetLastError, HANDLE},
    Graphics::Gdi::HMONITOR,
    System::Com::{COINIT_MULTITHREADED, CoInitializeEx},
};

use super::{Event, panel::Panel, screens::{self, Screen}, send};
use crate::{
    desk::{Display, How},
    wire::{self, Heard, LIGHT, MUTE, Pace, VOLUME, Waiting, patient},
};

/// 一直说不上话的显示器，连着几次以后就当它不接受控制了。
const GIVE_UP: u8 = 3;

#[derive(Default)]
struct Todo {
    waiting: Waiting,
    look: Option<bool>,
    ask: Option<u64>,
}
pub struct Line(Arc<(Mutex<Todo>, Condvar)>);
impl Line {
    pub fn open() -> Line {
        let todo = Arc::new((Mutex::new(Todo::default()), Condvar::new()));
        let line = Line(todo.clone());
        thread::spawn(move || work(&todo));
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
        _ = unsafe { DestroyPhysicalMonitor(self.handle) };
    }
}
impl Channel {
    fn open(monitor: isize) -> Vec<Channel> {
        let (monitor, mut many) = (HMONITOR(monitor as _), 0);
        // SAFETY: 数组的大小就是系统刚说的；句柄失效了只会失败
        unsafe {
            if GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, &mut many).is_err() || many == 0 {
                return vec![];
            }
            let mut all = vec![PHYSICAL_MONITOR::default(); many as usize];
            if GetPhysicalMonitorsFromHMONITOR(monitor, &mut all).is_err() {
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
            if unsafe { GetVCPFeatureAndVCPFeatureReply(handle, code, None, &mut now, Some(&mut most)) } != 0 {
                return fit(now, most).map_or(Heard::Again, Heard::Got);
            }
            // SAFETY: 紧跟在上面那句后面，中间没有别的调用
            let why = unsafe { GetLastError() };
            if why.0 == ERROR_GRAPHICS_DDCCI_VCP_NOT_SUPPORTED.0 as u32 { Heard::Never } else { Heard::Again }
        }))
    }
    fn write(&mut self, code: u8, value: u32) -> bool {
        // SAFETY: 只是把数发出去；拔掉了的句柄只会失败
        patient(3, thread::sleep, || self.say(|handle| if unsafe { SetVCPFeature(handle, code, value) } != 0 { Heard::Got(()) } else { Heard::Again })).is_some()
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
        // SAFETY: 这条线自己的，一直开到程序退出
        _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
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
