//! 放声音的那条线。没活时睡着，按了键才醒。

use std::{
    sync::{
        Arc,
        mpsc::{self, Receiver, Sender},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use windows::{
    Win32::{
        Foundation::{CloseHandle, HANDLE, PROPERTYKEY},
        Media::Audio::*,
        System::{
            Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx},
            Threading::*,
        },
    },
    core::{PCWSTR, Result, implement, w},
};

use super::stream::Stream;
use crate::{
    keys::Which,
    sound::{Bank, Mixer, Ready},
};

/// 一分钟没打字就放开声音设备。
const REST: Duration = Duration::from_secs(60);
/// 接不上设备（没有输出设备、被别人独占）时，隔这么久才再试。
const AGAIN: Duration = Duration::from_secs(1);
/// 设备这么久没来要数据就是坏了，毫秒。
const DEAD: u32 = 2000;

pub enum Say {
    Key(Which, bool),
    /// 按一下再抬起，给用户听听。
    Sample,
    Pack(Bank),
    Set { volume: f32, release: bool },
    /// 默认的输出设备换了。
    Moved,
    End,
}
/// 叫醒别的线用的铃。
struct Bell(HANDLE);
// SAFETY: 系统允许在哪条线上响都行
unsafe impl Send for Bell {}
// SAFETY: 同上
unsafe impl Sync for Bell {}
impl Bell {
    fn new() -> Result<Bell> {
        // SAFETY: 没有名字，只有自己用
        unsafe { CreateEventW(None, false, false, None) }.map(Bell)
    }
    fn ring(&self) {
        // SAFETY: 铃还在
        _ = unsafe { SetEvent(self.0) };
    }
}
impl Drop for Bell {
    fn drop(&mut self) {
        // SAFETY: 自己建的，只关这一次
        _ = unsafe { CloseHandle(self.0) };
    }
}
#[derive(Clone)]
pub struct Door(Sender<Say>, Arc<Bell>);
impl Door {
    pub fn say(&self, one: Say) {
        if self.0.send(one).is_ok() {
            self.1.ring();
        }
    }
}

pub struct Player {
    pub door: Door,
    thread: Option<JoinHandle<()>>,
}
impl Player {
    pub fn open() -> Result<Player> {
        let (to, from) = mpsc::channel();
        let door = Door(to, Arc::new(Bell::new()?));
        let mine = door.clone();
        let thread = thread::spawn(move || _ = work(&mine, &from));
        Ok(Player { door, thread: Some(thread) })
    }
}
impl Drop for Player {
    fn drop(&mut self) {
        self.door.say(Say::End);
        _ = self.thread.take().map(JoinHandle::join);
    }
}

#[implement(IMMNotificationClient)]
struct Watch(Door);
impl IMMNotificationClient_Impl for Watch_Impl {
    fn OnDefaultDeviceChanged(&self, flow: EDataFlow, role: ERole, _: &PCWSTR) -> Result<()> {
        if flow == eRender && role == eConsole {
            self.0.say(Say::Moved);
        }
        Ok(())
    }
    fn OnDeviceStateChanged(&self, _: &PCWSTR, _: DEVICE_STATE) -> Result<()> {
        Ok(())
    }
    fn OnDeviceAdded(&self, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn OnDeviceRemoved(&self, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn OnPropertyValueChanged(&self, _: &PCWSTR, _: &PROPERTYKEY) -> Result<()> {
        Ok(())
    }
}

struct Desk {
    all: IMMDeviceEnumerator,
    stream: Option<Stream>,
    /// 设备来要数据时响。
    ready: Bell,
    mixer: Mixer,
    bank: Bank,
    sounds: Ready,
    volume: f32,
    release: bool,
    /// 上次放声音、上次没接上设备是什么时候。
    last: Instant,
    failed: Option<Instant>,
}
impl Desk {
    /// 接好设备，知道它的采样率。接不上就安静着。
    fn reach(&mut self) -> bool {
        if self.stream.is_none() && self.failed.is_none_or(|at| at.elapsed() > AGAIN) {
            self.stream = Stream::open(&self.all, self.ready.0).ok();
            self.failed = self.stream.is_none().then(Instant::now);
            if let Some(stream) = &self.stream {
                self.sounds = self.bank.ready(stream.rate);
            }
        }
        self.stream.is_some()
    }
    fn play(&mut self, which: Which, down: bool, after: Duration) {
        if !down && !self.release || !self.reach() {
            return;
        }
        let rate = self.stream.as_ref().map_or(0, |stream| stream.rate);
        if let Some(sound) = self.sounds.find(which, down) {
            self.mixer.play(sound, self.volume, (after.as_secs_f64() * f64::from(rate)) as u32);
            self.last = Instant::now();
        }
    }
    /// 该开的开、该写的写、该停的停。设备没了就丢掉，下次按键接新的。
    fn tend(&mut self, asked: bool) {
        let Some(stream) = &mut self.stream else { return };
        let done = if !stream.running {
            if self.mixer.quiet() { Ok(()) } else { stream.start(&mut self.mixer) }
        } else if self.mixer.quiet() && self.last.elapsed() > REST {
            stream.stop()
        } else if asked {
            stream.fill(&mut self.mixer)
        } else {
            Ok(())
        };
        if done.is_err() {
            self.drop_stream();
        }
    }
    fn drop_stream(&mut self) {
        self.stream = None;
        self.mixer.clear();
    }
}
fn work(door: &Door, from: &Receiver<Say>) -> Result<()> {
    // SAFETY: 这条线自己的，走的时候整个程序也要退了
    let all: IMMDeviceEnumerator = unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        // 让系统优先排到这条线，忙的时候也不断
        _ = AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut 0);
        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?
    };
    let watch: IMMNotificationClient = Watch(door.clone()).into();
    // SAFETY: 下面走之前取消
    unsafe { all.RegisterEndpointNotificationCallback(&watch) }?;
    let seed = SystemTime::now().duration_since(UNIX_EPOCH).map_or(1, |at| at.subsec_nanos());
    let mut desk = Desk { all, stream: None, ready: Bell::new()?, mixer: Mixer::new(seed), bank: Bank::default(), sounds: Ready::default(), volume: 0.6, release: true, last: Instant::now(), failed: None };
    'on: loop {
        let running = desk.stream.as_ref().is_some_and(|stream| stream.running);
        let bells = [door.1.0, desk.ready.0];
        // SAFETY: 两个铃都还在
        let rung = unsafe { WaitForMultipleObjects(&bells[..if running { 2 } else { 1 }], false, if running { DEAD } else { INFINITE }) }.0;
        for one in from.try_iter() {
            match one {
                Say::Key(which, down) => desk.play(which, down, Duration::ZERO),
                Say::Sample => {
                    // A 键那一排，和 Mac 一样
                    desk.play(Which::Row(2), true, Duration::ZERO);
                    desk.play(Which::Row(2), false, Duration::from_millis(90));
                }
                Say::Pack(bank) => {
                    desk.sounds = desk.stream.as_ref().map(|stream| bank.ready(stream.rate)).unwrap_or_default();
                    desk.bank = bank;
                    // 先接好、换好采样率，第一下按键不用等；没开始放，不费电
                    desk.reach();
                }
                Say::Set { volume, release } => (desk.volume, desk.release) = (volume, release),
                Say::Moved => {
                    desk.drop_stream();
                    desk.failed = None;
                    desk.reach();
                }
                Say::End => break 'on,
            }
        }
        if running && rung == windows::Win32::Foundation::WAIT_TIMEOUT.0 {
            desk.drop_stream();
        }
        desk.tend(rung == 1);
    }
    // SAFETY: 上面登记过的那一个
    unsafe { desk.all.UnregisterEndpointNotificationCallback(&watch) }
}
