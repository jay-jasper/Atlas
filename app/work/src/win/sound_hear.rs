//! 听：麦克风、电脑里的全部声音、单独一个应用。只听，不动原来的声音。没在真机上跑过。

use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::{RecvTimeoutError, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{CloseHandle, E_ACCESSDENIED, E_FAIL, HANDLE},
        Media::{Audio::*, Multimedia::WAVE_FORMAT_IEEE_FLOAT},
        System::{
            Com::{BLOB, StructuredStorage::PROPVARIANT},
            SystemInformation::OSVERSIONINFOW,
            Threading::CreateEventW,
            Variant::VT_BLOB,
        },
    },
    core::{HRESULT, IUnknown, Interface, Ref, Result},
};

use super::{
    Job,
    sound::{Com, Way, clock, devices, find, roots, text, usual},
    sound_devices::mic_allowed,
    sound_rules::{Meter, loudness, usual_mic},
    sound_tape_rules::RATE,
    stays,
};
use crate::{Done, Trouble, Work};

/// 听哪里。
#[derive(Clone, Debug, PartialEq)]
pub enum From {
    /// 哪个麦克风，不写就用平时的。
    Mic(Option<String>),
    System,
    App(String),
}
impl From {
    /// `mic` 是写着哪个麦克风的那一栏叫什么。麦克风没让用、系统太旧，在这里就说。
    pub fn read(data: &Value, mic: &str) -> std::result::Result<Self, Trouble> {
        match text(data, "from")? {
            "mic" if !mic_allowed() => Err(Trouble("system:microphone".into())),
            "mic" => Ok(Self::Mic(data[mic].as_str().filter(|id| !id.is_empty()).map(Into::into))),
            "system" => Ok(Self::System),
            // 早一点的系统只能听全部，用户只点了一个应用，不能悄悄把别的也录进去
            _ if build() < 19041 => Err(Trouble("unsupported:windows 10 2004".into())),
            app => Ok(Self::App(app.into())),
        }
    }
}
fn build() -> u32 {
    let mut about = OSVERSIONINFOW { dwOSVersionInfoSize: size_of::<OSVERSIONINFOW>() as u32, ..Default::default() };
    // SAFETY: 大小照实写了
    _ = unsafe { windows::Wdk::System::SystemServices::RtlGetVersion(&mut about) };
    about.dwBuildNumber
}

/// 听到的一块，每秒 `RATE` 个，几声道的挨着排。
pub struct Heard {
    /// 哪一份。换了设备、应用重开，都算新的一份。
    pub source: u32,
    pub samples: Vec<f32>,
    /// 从第几秒开始，和 `clock` 同一个钟。
    pub at: f64,
}
/// 一直听着，放掉就停。换了耳机、应用重开会重新接；应用还没出声就等着。
pub struct Ear(Arc<AtomicBool>);
impl Ear {
    /// 真的听上了才返回。`got` 在后面的线上叫。
    pub fn open(from: From, channels: u16, got: impl FnMut(Heard) + Send + 'static) -> std::result::Result<Self, Trouble> {
        let ear = Self(Arc::default());
        let stop = ear.0.clone();
        let (to, ready) = channel();
        thread::spawn(move || listen(&from, channels, &stop, got, &to));
        ready.recv().map_err(|_| Trouble("failed:broken".into()))??;
        Ok(ear)
    }
}
impl Drop for Ear {
    fn drop(&mut self) {
        // 那条线 10 毫秒看一次，自己放掉设备，不用等它
        self.0.store(true, Ordering::Relaxed);
    }
}

/// 要接的是哪几个：设备的编号，或者进程的编号。和上次不一样就重新接。
#[derive(PartialEq)]
enum Wanted {
    Mic,
    Speaker(Option<String>),
    Apps(Vec<u32>),
}
fn wanted(from: &From) -> Wanted {
    match from {
        From::Mic(_) => Wanted::Mic,
        From::System => Wanted::Speaker(usual(Way::Out)),
        From::App(id) => Wanted::Apps(roots(id)),
    }
}
fn connect(from: &From, wanted: &Wanted, channels: u16) -> std::result::Result<Vec<Tap>, Trouble> {
    match wanted {
        Wanted::Mic => {
            let all = devices(Way::In);
            let kinds: Vec<_> = all.iter().map(|one| (one.id.clone(), one.kind)).collect();
            let chosen = if let From::Mic(Some(id)) = from { all.iter().find(|one| one.id == *id) } else { None };
            let now = usual(Way::In).unwrap_or_default();
            let mic = chosen.or_else(|| all.iter().find(|one| Some(one.id.as_str()) == usual_mic(&kinds, &now))).ok_or_else(|| Trouble("gone:microphone".into()))?;
            let tap = mic.client().and_then(|client| Tap::start(client, 0, channels));
            tap.map(|tap| vec![tap]).map_err(|error| Trouble(if error.code() == E_ACCESSDENIED { "system:microphone".into() } else { format!("failed:microphone {}", mic.name) }))
        }
        Wanted::Speaker(id) => {
            let speaker = id.as_ref().and_then(|id| find(id, Way::Out)).ok_or_else(|| Trouble("gone:speaker".into()))?;
            let tap = speaker.client().and_then(|client| Tap::start(client, AUDCLNT_STREAMFLAGS_LOOPBACK, channels));
            tap.map(|tap| vec![tap]).map_err(|_| Trouble("failed:sound.listen".into()))
        }
        // 有一个接不上，别的照样听；一个都接不上才说
        Wanted::Apps(all) => {
            let taps: Vec<_> = all.iter().map(|pid| Tap::of_app(*pid, channels)).collect();
            let some = all.is_empty() || taps.iter().any(Result::is_ok);
            some.then(|| taps.into_iter().flatten().collect()).ok_or_else(|| Trouble("failed:sound.listen".into()))
        }
    }
}
fn listen(from: &From, channels: u16, stop: &AtomicBool, mut got: impl FnMut(Heard), ready: &Sender<std::result::Result<(), Trouble>>) {
    let _com = Com::new();
    let mut now = Some(wanted(from));
    let mut taps = match now.as_ref().map_or(Ok(vec![]), |now| connect(from, now, channels)) {
        Ok(taps) => taps,
        Err(trouble) => {
            _ = ready.send(Err(trouble));
            return;
        }
    };
    _ = ready.send(Ok(()));
    let mut looked = Instant::now();
    while !stop.load(Ordering::Relaxed) {
        thread::sleep(Duration::from_millis(10));
        // 拔掉了、换了格式，都会读不下去
        if taps.iter().map(|tap| tap.read(&mut got)).filter(Result::is_err).count() > 0 {
            (taps, now) = (vec![], None);
        }
        if looked.elapsed() < Duration::from_millis(500) {
            continue;
        }
        let next = wanted(from);
        if now.as_ref() != Some(&next) {
            taps.clear();
            // 没接上就过一会儿再试
            now = connect(from, &next, channels).ok().map(|new| {
                taps = new;
                next
            });
        }
        looked = Instant::now();
    }
}

/// 接上的一份声音。
struct Tap {
    client: IAudioClient,
    from: IAudioCaptureClient,
    channels: usize,
    source: u32,
    /// 只听一个应用时系统非要一个，我们不等它。
    _event: Option<Event>,
}
struct Event(HANDLE);
impl Drop for Event {
    fn drop(&mut self) {
        // SAFETY: 自己建的，只关一次
        _ = unsafe { CloseHandle(self.0) };
    }
}
/// 每秒 48000 个小数。系统会从设备自己的格式换过来。
fn format(channels: u16) -> WAVEFORMATEX {
    let whole = channels * 4;
    WAVEFORMATEX { wFormatTag: WAVE_FORMAT_IEEE_FLOAT as u16, nChannels: channels, nSamplesPerSec: RATE, nAvgBytesPerSec: RATE * u32::from(whole), nBlockAlign: whole, wBitsPerSample: 32, cbSize: 0 }
}
impl Tap {
    fn start(client: IAudioClient, flags: u32, channels: u16) -> Result<Self> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let flags = flags | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
        // SAFETY: 格式和事件都活到用完
        unsafe {
            // 存得下 0.2 秒，这条线偶尔慢一下也不丢
            client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2_000_000, 0, &format(channels), None)?;
            let event = if flags & AUDCLNT_STREAMFLAGS_EVENTCALLBACK != 0 {
                let event = Event(CreateEventW(None, false, false, None)?);
                client.SetEventHandle(event.0)?;
                Some(event)
            } else {
                None
            };
            let from = client.GetService()?;
            client.Start()?;
            Ok(Self { client, from, channels: usize::from(channels), source: NEXT.fetch_add(1, Ordering::Relaxed), _event: event })
        }
    }
    /// 只听一个进程和它下面的。Windows 10 2004 起有。
    fn of_app(pid: u32, channels: u16) -> Result<Self> {
        let mut wanted = Box::new(AUDIOCLIENT_ACTIVATION_PARAMS {
            ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
            Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 { ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS { TargetProcessId: pid, ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE } },
        });
        // 里面指着上面那个，不能让它替我们放掉
        let mut given = Box::new(std::mem::ManuallyDrop::new(PROPVARIANT::default()));
        // SAFETY: 全是零的可以直接写；写的就是 `VT_BLOB` 该有的
        unsafe {
            let inside = &mut *given.Anonymous.Anonymous;
            inside.vt = VT_BLOB;
            inside.Anonymous.blob = BLOB { cbSize: size_of_val(&*wanted) as u32, pBlobData: (&raw mut *wanted).cast() };
        }
        let (to, opened) = channel();
        // SAFETY: `wanted` 和 `given` 活到问完；没等到的话系统可能还在看，就不放掉
        let client: IAudioClient = unsafe {
            let asked = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, &IAudioClient::IID, Some(&raw const **given), &IActivateAudioInterfaceCompletionHandler::from(Opened(to)))?;
            if opened.recv_timeout(Duration::from_secs(3)).is_err() {
                std::mem::forget((wanted, given));
                return Err(E_FAIL.into());
            }
            let (mut code, mut made) = (HRESULT(0), None::<IUnknown>);
            asked.GetActivateResult(&mut code, &mut made)?;
            code.ok()?;
            made.ok_or(E_FAIL)?.cast()?
        };
        Self::start(client, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK, channels)
    }
    /// 把到了的都拿走。
    fn read(&self, got: &mut impl FnMut(Heard)) -> Result<()> {
        // SAFETY: 这一块在还回去以前有效，长度是系统说的
        unsafe {
            while self.from.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags, mut time) = (std::ptr::null_mut(), 0, 0, 0);
                self.from.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut time))?;
                let count = frames as usize * self.channels;
                let has = |flag: _AUDCLNT_BUFFERFLAGS| flags & flag.0 as u32 != 0;
                let samples = if has(AUDCLNT_BUFFERFLAGS_SILENT) || data.is_null() { vec![0.0; count] } else { std::slice::from_raw_parts(data.cast::<f32>(), count).to_vec() };
                self.from.ReleaseBuffer(frames)?;
                // 系统写的时间不对劲，就按刚刚到的算
                let (told, now) = (time as f64 / 1e7, clock());
                let at = if has(AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR) || (told - now).abs() > 1.0 { now - f64::from(frames) / f64::from(RATE) } else { told };
                got(Heard { source: self.source, samples, at });
            }
        }
        Ok(())
    }
}
impl Drop for Tap {
    fn drop(&mut self) {
        // SAFETY: 还拿着；已经停了也不要紧
        _ = unsafe { self.client.Stop() };
    }
}
#[windows_core::implement(IActivateAudioInterfaceCompletionHandler)]
struct Opened(Sender<()>);
impl IActivateAudioInterfaceCompletionHandler_Impl for Opened_Impl {
    fn ActivateCompleted(&self, _: Ref<IActivateAudioInterfaceAsyncOperation>) -> Result<()> {
        _ = self.0.send(());
        Ok(())
    }
}

/// 一直说有多响，一秒二十次。只算响度，不留声音。
fn levels(data: &Value, work: &Work) -> Done {
    const EVERY: Duration = Duration::from_millis(50);
    let from = From::read(data, "mic")?;
    let mic = matches!(from, From::Mic(_));
    let (to, heard) = channel();
    let _ear = Ear::open(from, 2, move |part| _ = to.send(part))?;
    work.say(json!({ "on": true }));
    // 一个应用开了几份，一份一个；很久没声音的收走
    let mut meters: HashMap<u32, (Meter, Instant)> = HashMap::new();
    let (mut next, mut last) = (Instant::now() + EVERY, Instant::now());
    while !work.stopped() {
        match heard.recv_timeout(next.saturating_duration_since(Instant::now())) {
            Ok(part) => {
                let one = meters.entry(part.source).or_insert_with(|| (Meter::default(), Instant::now()));
                one.0.take(&part.samples);
                one.1 = Instant::now();
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err(Trouble("failed:broken".into())),
        }
        if Instant::now() < next {
            continue;
        }
        next = Instant::now() + EVERY;
        if let Some((peak, rms)) = loudness(meters.values_mut().map(|(meter, _)| meter)) {
            last = Instant::now();
            work.say(json!({ "peak": peak, "rms": rms }));
        } else if !mic && last.elapsed() > EVERY * 3 {
            // 没有应用在放声音时，系统什么都不给，不是没听上
            work.say(json!({ "peak": [-90, -90], "rms": [-90, -90] }));
        }
        meters.retain(|_, (_, at)| at.elapsed() < Duration::from_secs(2));
    }
    Ok(Value::Null)
}

pub const JOBS: &[Job] = &[stays("audio.levels", levels)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn knows_where_to_listen() {
        assert_eq!(From::read(&json!({ "from": "" }), "mic"), Err(Trouble("failed:from".into())));
        assert_eq!(From::read(&json!({ "from": "system" }), "mic"), Ok(From::System));
        if build() >= 19041 {
            assert_eq!(From::read(&json!({ "from": "a.exe" }), "mic"), Ok(From::App("a.exe".into())));
        }
    }

    /// 听一个没开着的应用：一直等着，叫停就停。没有声卡也一样。
    #[test]
    fn waits_for_an_app_and_stops() {
        if build() < 19041 {
            return;
        }
        let work = idle();
        let other = work.clone();
        let done = thread::spawn(move || levels(&json!({ "from": "nothing-like-this.exe" }), &other));
        thread::sleep(Duration::from_millis(300));
        work.stop();
        let asked = Instant::now();
        assert_eq!(done.join().unwrap(), Ok(Value::Null));
        assert!(asked.elapsed() < Duration::from_millis(500));
    }
}
