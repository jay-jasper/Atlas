//! 声音设备：有哪些、换哪个、多大声、静音。规则和 `app/senses/Mixing.swift` 一样。没在真机上跑过。

use std::{
    collections::{HashMap, HashSet},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc::{Receiver, Sender, channel},
    },
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::PROPERTYKEY,
        Media::Audio::{
            AUDIO_VOLUME_NOTIFICATION_DATA, DEVICE_STATE, EDataFlow, ERole,
            Endpoints::{IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioEndpointVolumeCallback_Impl},
            IMMDeviceEnumerator, IMMNotificationClient, IMMNotificationClient_Impl, eMultimedia, eRender,
        },
    },
    core::{PCWSTR, Result},
};
use winreg::{RegKey, enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}};

use super::{
    Job, once,
    sound::{Com, Device, Way, devices, find, listed, text, trouble, usual, use_it},
    sound_rules::{Softer, Spot, allowed, in_ears, softened},
    stays,
};
use crate::{Done, Trouble, Work};

fn mics(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    Ok(devices(Way::In).iter().map(|one| json!({ "id": one.id, "name": one.name })).collect())
}

/// 普通程序用麦克风，系统不弹窗问，只看“设置 › 隐私 › 麦克风”里的几个开关。
pub fn mic_allowed() -> bool {
    const PLACE: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
    let read = |root, place: &str| RegKey::predef(root).open_subkey(place).and_then(|key| key.get_value::<String, _>("Value")).ok();
    allowed(&[read(HKEY_LOCAL_MACHINE, PLACE), read(HKEY_CURRENT_USER, PLACE), read(HKEY_CURRENT_USER, &format!("{PLACE}\\NonPackaged"))])
}
fn allow_mic(_: &Value, _: &Work) -> Done {
    Ok(json!(mic_allowed()))
}

/// 现在这个喇叭。
fn speaker() -> Option<IAudioEndpointVolume> {
    find(&usual(Way::Out)?, Way::Out)?.volume().ok()
}
fn percent(speaker: &IAudioEndpointVolume) -> Value {
    // SAFETY: 只读
    unsafe { speaker.GetMasterVolumeLevelScalar() }.map_or(Value::Null, |now| json!((f64::from(now) * 100.0).round() as i64))
}
fn volume(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    Ok(speaker().map_or(Value::Null, |speaker| percent(&speaker)))
}
fn set_volume(data: &Value, _: &Work) -> Done {
    let _com = Com::new();
    let speaker = speaker().ok_or_else(|| Trouble("failed:volume".into()))?;
    set_loud(&speaker, data["percent"].as_f64().unwrap_or(50.0) / 100.0).map_err(|_| Trouble("failed:volume".into()))?;
    Ok(percent(&speaker))
}
fn set_loud(volume: &IAudioEndpointVolume, to: f64) -> Result<()> {
    // SAFETY: 在 0 到 1 之间；不用认是谁改的
    unsafe { volume.SetMasterVolumeLevelScalar(to.clamp(0.0, 1.0) as f32, std::ptr::null()) }
}
fn mute(volume: &IAudioEndpointVolume, on: bool) -> Result<()> {
    // SAFETY: 同上
    unsafe { volume.SetMute(on, std::ptr::null()) }
}
fn is_muted(volume: &IAudioEndpointVolume) -> Option<bool> {
    // SAFETY: 只读
    unsafe { volume.GetMute() }.ok().map(|on| on.as_bool())
}

fn shown() -> Value {
    let list = |way: Way| -> Value {
        let now = usual(way);
        devices(way).iter().map(|one| about(one, now.as_deref() == Some(&one.id))).collect()
    };
    json!({ "out": list(Way::Out), "in": list(Way::In) })
}
fn about(one: &Device, now: bool) -> Value {
    let volume = one.volume().ok();
    let muted = volume.as_ref().and_then(is_muted);
    let mut row = json!({ "id": one.id, "name": one.name, "kind": one.kind, "now": now, "muted": muted == Some(true), "canMute": muted.is_some() });
    // SAFETY: 只读
    if let Some(loud) = volume.and_then(|volume| unsafe { volume.GetMasterVolumeLevelScalar() }.ok()) {
        row["volume"] = json!(loud);
    }
    row
}

fn set_device(data: &Value, _: &Work) -> Done {
    let _com = Com::new();
    let (way, id) = (Way::read(data)?, text(data, "id")?);
    let one = find(id, way).ok_or_else(|| Trouble(format!("gone:{id}")))?;
    if data["use"] == true {
        // 用户亲手换的麦克风：固定着别的，就改成固定它。先说，听的那边才不会又抢回去
        if way == Way::In {
            tell(|| Event::Moved(id.into()));
        }
        use_it(id, way).map_err(|error| trouble(&error))?;
    }
    if data["volume"].is_number() || data["mute"].is_boolean() {
        let volume = one.volume().map_err(|error| trouble(&error))?;
        let change = || -> Result<()> {
            if let Some(to) = data["volume"].as_f64() {
                set_loud(&volume, to)?;
                if to > 0.0 {
                    mute(&volume, false)?;
                }
            }
            data["mute"].as_bool().map_or(Ok(()), |on| mute(&volume, on))
        };
        change().map_err(|error| trouble(&error))?;
    }
    tell(|| Event::Look);
    Ok(json!(true))
}

/// 哪个应用用的都不一定是默认的，全部一起关；都关着就全部打开。
fn mute_mics(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    let all: Vec<_> = devices(Way::In).iter().map(|one| one.volume().ok()).collect();
    let on = !all.iter().all(|one| one.as_ref().and_then(is_muted).unwrap_or(true));
    let done = all.iter().flatten().filter(|one| mute(one, on).is_ok()).count();
    tell(|| Event::Look);
    Ok(json!({ "muted": on, "some": done < all.len() }))
}

// —— 一直看着：有变化就说，按排好的先后换，固定的麦克风抢回来，耳机断开时压低外放

enum Event {
    /// 多了或少了设备。
    Devices,
    /// 默认的换了。
    Usual(Way),
    /// 音量、静音变了。
    Look,
    /// 用户在 Atlas 里亲手换了麦克风。
    Moved(String),
}
/// 正在看着的。换设备的是另一件活，换完在这里说一声。
static WATCHING: Mutex<Vec<(u64, Sender<Event>)>> = Mutex::new(vec![]);
fn tell(what: impl Fn() -> Event) {
    WATCHING.lock().unwrap_or_else(|e| e.into_inner()).iter().for_each(|(_, to)| _ = to.send(what()));
}
struct Listed(u64);
impl Listed {
    fn new(to: Sender<Event>) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        WATCHING.lock().unwrap_or_else(|e| e.into_inner()).push((id, to));
        Self(id)
    }
}
impl Drop for Listed {
    fn drop(&mut self) {
        WATCHING.lock().unwrap_or_else(|e| e.into_inner()).retain(|(id, _)| *id != self.0);
    }
}

/// 系统在它自己的线上叫这些，里面只转告，不做事。
#[windows_core::implement(IMMNotificationClient)]
struct Plugs(Sender<Event>);
impl Plugs_Impl {
    fn say(&self, what: Event) -> Result<()> {
        _ = self.0.send(what);
        Ok(())
    }
}
impl IMMNotificationClient_Impl for Plugs_Impl {
    fn OnDeviceStateChanged(&self, _: &PCWSTR, _: DEVICE_STATE) -> Result<()> {
        self.say(Event::Devices)
    }
    fn OnDeviceAdded(&self, _: &PCWSTR) -> Result<()> {
        self.say(Event::Devices)
    }
    fn OnDeviceRemoved(&self, _: &PCWSTR) -> Result<()> {
        self.say(Event::Devices)
    }
    fn OnDefaultDeviceChanged(&self, flow: EDataFlow, role: ERole, _: &PCWSTR) -> Result<()> {
        // 平时用的和听歌用的总是一起换，少看一次
        if role == eMultimedia { Ok(()) } else { self.say(Event::Usual(if flow == eRender { Way::Out } else { Way::In })) }
    }
    fn OnPropertyValueChanged(&self, _: &PCWSTR, _: &PROPERTYKEY) -> Result<()> {
        Ok(())
    }
}
#[windows_core::implement(IAudioEndpointVolumeCallback)]
struct Knob(Sender<Event>);
impl IAudioEndpointVolumeCallback_Impl for Knob_Impl {
    fn OnNotify(&self, _: *mut AUDIO_VOLUME_NOTIFICATION_DATA) -> Result<()> {
        _ = self.0.send(Event::Look);
        Ok(())
    }
}
struct OnPlugs(IMMDeviceEnumerator, IMMNotificationClient);
impl OnPlugs {
    fn new(to: Sender<Event>) -> Result<Self> {
        let (all, own) = (listed()?, IMMNotificationClient::from(Plugs(to)));
        // SAFETY: 两个都拿着，直到取消
        unsafe { all.RegisterEndpointNotificationCallback(&own)? };
        Ok(Self(all, own))
    }
}
impl Drop for OnPlugs {
    fn drop(&mut self) {
        // SAFETY: 登记过的那一个
        _ = unsafe { self.0.UnregisterEndpointNotificationCallback(&self.1) };
    }
}
struct OnKnob(IAudioEndpointVolume, IAudioEndpointVolumeCallback);
impl OnKnob {
    fn new(one: &Device, to: Sender<Event>) -> Result<Self> {
        let (volume, own) = (one.volume()?, IAudioEndpointVolumeCallback::from(Knob(to)));
        // SAFETY: 同 `OnPlugs`
        unsafe { volume.RegisterControlChangeNotify(&own)? };
        Ok(Self(volume, own))
    }
}
impl Drop for OnKnob {
    fn drop(&mut self) {
        // SAFETY: 登记过的那一个
        _ = unsafe { self.0.UnregisterControlChangeNotify(&self.1) };
    }
}

fn ids(way: Way) -> HashSet<String> {
    devices(way).into_iter().map(|one| one.id).collect()
}
struct Watch<'a> {
    work: &'a Work,
    to: Sender<Event>,
    order: HashMap<String, Vec<String>>,
    /// 不管谁来抢，输入一直用这个。
    lock: String,
    /// 耳机断开时外放压到多少，不写就是不压。
    soft: Option<f32>,
    softer: Softer,
    present: [HashSet<String>; 2],
    knobs: HashMap<String, OnKnob>,
    since: Instant,
    /// 什么时候把现在的样子说一遍；连着变的只说一次。
    say_at: Option<Instant>,
    /// 设备变了以后，隔一会儿再看几次。
    again: Vec<Instant>,
}
impl Watch<'_> {
    fn take(&mut self, now: &Value) {
        if let Ok(next) = serde_json::from_value(now["order"].clone()) {
            self.order = next;
        }
        if let Some(next) = now["soft"].as_f64() {
            self.soft = (next >= 0.0).then_some(next as f32);
        }
        if let Some(next) = now["lock"].as_str() {
            self.lock = next.into();
            self.hold();
        }
        self.refresh();
    }
    fn heard(&mut self, what: Event) {
        match what {
            Event::Devices => {
                self.arrange();
                self.soften();
                // 蓝牙耳机连上以后，系统隔一会儿才把默认换过去，换完再看一次
                let now = Instant::now();
                self.again = vec![now + Duration::from_millis(600), now + Duration::from_secs(2)];
            }
            Event::Usual(Way::In) => {
                self.hold();
                self.refresh();
            }
            Event::Usual(Way::Out) => {
                self.soften();
                self.refresh();
            }
            Event::Look => self.refresh(),
            Event::Moved(id) => {
                if !self.lock.is_empty() {
                    self.work.say(json!({ "lock": id }));
                    self.lock = id;
                }
            }
        }
    }
    /// 设备多了或少了：按排好的顺序挑在的第一个。平时用户自己换的不动。
    fn arrange(&mut self) {
        for (way, was) in Way::ALL.into_iter().zip(&mut self.present) {
            let here = ids(way);
            if *was != here && let Some(best) = self.order.get(way.name()).and_then(|order| order.iter().find(|id| here.contains(*id))) {
                _ = use_it(best, way);
            }
            *was = here;
        }
        self.hold();
    }
    fn hold(&self) {
        if !self.lock.is_empty() && find(&self.lock, Way::In).is_some() {
            _ = use_it(&self.lock, Way::In);
        }
    }
    fn refresh(&mut self) {
        self.say_at.get_or_insert_with(|| Instant::now() + Duration::from_millis(80));
    }
    /// 每台设备的音量都听着，没了的放掉。
    fn listen(&mut self) {
        let all: Vec<Device> = Way::ALL.into_iter().flat_map(devices).collect();
        self.knobs.retain(|id, _| all.iter().any(|one| one.id == *id));
        for one in &all {
            if !self.knobs.contains_key(&one.id) && let Ok(knob) = OnKnob::new(one, self.to.clone()) {
                self.knobs.insert(one.id.clone(), knob);
            }
        }
    }
    /// 设备或默认设备变了就看一眼。关着也看，打开时才知道原来从哪放。
    fn soften(&mut self) {
        let all = devices(Way::Out);
        let Some(one) = usual(Way::Out).and_then(|id| all.iter().find(|one| one.id == id)) else { return };
        let mic = !one.body.is_empty() && devices(Way::In).iter().any(|other| other.body == one.body);
        let spot = Spot { id: one.id.clone(), own: in_ears(one.kind, &one.maker, one.form, mic) };
        if !self.softer.see(spot, &all.iter().map(|one| one.id.clone()).collect(), self.since.elapsed().as_secs_f64()) {
            return;
        }
        let Ok(volume) = one.volume() else { return };
        // SAFETY: 只读
        if let Some(to) = unsafe { volume.GetMasterVolumeLevelScalar() }.ok().and_then(|now| softened(now, self.soft)) {
            _ = set_loud(&volume, f64::from(to));
        }
    }
    fn run(&mut self, heard: &Receiver<Event>) {
        while !self.work.stopped() {
            self.work.told().iter().for_each(|now| self.take(now));
            if let Ok(what) = heard.recv_timeout(Duration::from_millis(50)) {
                self.heard(what);
            }
            let now = Instant::now();
            if self.again.iter().any(|at| *at <= now) {
                self.again.retain(|at| *at > now);
                self.hold();
                self.refresh();
            }
            if self.say_at.is_some_and(|at| at <= now) {
                self.say_at = None;
                self.listen();
                self.work.say(json!({ "devices": shown() }));
            }
        }
    }
}
fn on_devices(data: &Value, work: &Work) -> Done {
    let _com = Com::new();
    let (to, heard) = channel();
    let _listed = Listed::new(to.clone());
    let _plugs = OnPlugs::new(to.clone()).map_err(|error| trouble(&error))?;
    let mut watch = Watch { work, to, order: HashMap::new(), lock: String::new(), soft: None, softer: Softer::default(), present: Way::ALL.map(ids), knobs: HashMap::new(), since: Instant::now(), say_at: None, again: vec![] };
    watch.soften();
    watch.listen();
    work.say(json!({ "devices": shown() }));
    if data["now"].is_object() {
        watch.take(&data["now"]);
    }
    watch.run(&heard);
    Ok(Value::Null)
}

pub const JOBS: &[Job] = &[
    once("audio.mics", mics),
    once("audio.allowMic", allow_mic),
    once("audio.volume", volume),
    once("audio.setVolume", set_volume),
    once("audio.setDevice", set_device),
    once("audio.muteMics", mute_mics),
    stays("audio.onDevices", on_devices),
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn reads_without_changing() {
        assert!(mics(&Value::Null, &idle()).unwrap().is_array());
        assert!(allow_mic(&Value::Null, &idle()).unwrap().is_boolean());
        let now = volume(&Value::Null, &idle()).unwrap();
        assert!(now.is_null() || (0..=100).contains(&now.as_i64().unwrap()));
        let _com = Com::new();
        let all = shown();
        assert!(all["out"].is_array() && all["in"].is_array());
    }

    #[test]
    fn says_what_is_wrong() {
        assert_eq!(set_device(&json!({ "way": "up", "id": "x" }), &idle()), Err(Trouble("failed:way".into())));
        assert_eq!(set_device(&json!({ "way": "in", "id": "" }), &idle()), Err(Trouble("failed:id".into())));
        assert_eq!(set_device(&json!({ "way": "in", "id": "x", "use": true }), &idle()), Err(Trouble("gone:x".into())));
    }

    #[test]
    fn stops_when_told() {
        let work = idle();
        let other = work.clone();
        let done = std::thread::spawn(move || on_devices(&Value::Null, &other));
        std::thread::sleep(Duration::from_millis(300));
        work.stop();
        let asked = Instant::now();
        // 没有声音服务的机器上打不开，也算
        _ = done.join().unwrap();
        assert!(asked.elapsed() < Duration::from_secs(2));
    }
}
