//! 声音设备：录电脑放出来的（WASAPI 环回）、录麦克风、试听时放出来。都要 48000 两个声道，别的由系统换。

use std::{sync::{Arc, atomic::{AtomicBool, AtomicU32, Ordering}}, thread, time::Duration};

use tool::{Problem, Result};
use windows::{
    Win32::{
        Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
        Media::{Audio::*, KernelStreaming::WAVE_FORMAT_EXTENSIBLE, Multimedia::KSDATAFORMAT_SUBTYPE_IEEE_FLOAT},
        System::{Com::*, Performance::{QueryPerformanceCounter, QueryPerformanceFrequency}},
    },
    core::HSTRING,
};

use super::Did;
use crate::film::sound::RATE;

/// 系统的钟，秒。抓屏的画面、声音的每一块、鼠标点击都照它对。
pub fn now() -> f64 {
    let (mut at, mut one) = (0, 0);
    // SAFETY: 只写进两个数
    unsafe { let _ = QueryPerformanceCounter(&mut at); let _ = QueryPerformanceFrequency(&mut one); }
    at as f64 / one.max(1) as f64
}
fn all() -> Did<IMMDeviceEnumerator> {
    super::com();
    // SAFETY: 这条线说过要用了
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}
/// 接着的麦克风：编号和名字。
pub fn microphones() -> Vec<(String, String)> {
    // SAFETY: 名字、编号读完由系统的类型自己放
    let go = || -> Did<Vec<(String, String)>> {
        unsafe {
            let list = all()?.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)?;
            (0..list.GetCount()?).map(|n| {
                let one = list.Item(n)?;
                let raw = one.GetId()?;
                let id = raw.to_string().unwrap_or_default();
                CoTaskMemFree(Some(raw.0.cast_const().cast()));
                Ok((id, one.OpenPropertyStore(STGM_READ)?.GetValue(&PKEY_Device_FriendlyName)?.to_string()))
            }).collect()
        }
    };
    go().unwrap_or_default()
}
fn format() -> WAVEFORMATEXTENSIBLE {
    WAVEFORMATEXTENSIBLE {
        Format: WAVEFORMATEX { wFormatTag: WAVE_FORMAT_EXTENSIBLE as u16, nChannels: 2, nSamplesPerSec: RATE as u32, nAvgBytesPerSec: RATE as u32 * 8, nBlockAlign: 8, wBitsPerSample: 32, cbSize: 22 },
        Samples: WAVEFORMATEXTENSIBLE_0 { wValidBitsPerSample: 32 }, dwChannelMask: 3, SubFormat: KSDATAFORMAT_SUBTYPE_IEEE_FLOAT,
    }
}
fn open(device: &IMMDevice, more: u32) -> Did<IAudioClient> {
    // SAFETY: 格式活到这一句完
    unsafe {
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
        let wanted = format();
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY | more, 2_000_000, 0, (&raw const wanted).cast(), None)?;
        Ok(client)
    }
}
/// 正在听的一路。放掉就停。
pub struct Ear {
    stop: Arc<AtomicBool>,
    /// 最近有多响，和到现在最响的一下，0 到 1。
    level: Arc<AtomicU32>,
    most: Arc<AtomicU32>,
    hand: Option<thread::JoinHandle<()>>,
}
/// 听哪个：电脑放出来的，或者一个麦克风的编号。
#[derive(Clone, Debug, PartialEq)]
pub enum Source { Computer, Microphone(String) }
impl Ear {
    /// `heard` 在另一条线上叫：这一块从系统的钟第几秒起，和样本。麦克风打不开就抛错；中途拔了会等它回来。
    pub fn open(source: Source, heard: impl Fn(f64, Vec<f32>) + Send + 'static) -> Result<Ear> {
        let (stop, level, most) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicU32::new(0)), Arc::new(AtomicU32::new(0)));
        let (first, told) = std::sync::mpsc::channel();
        let mine = (stop.clone(), level.clone(), most.clone());
        let hand = thread::spawn(move || {
            let mut first = Some(first);
            while !mine.0.load(Ordering::Relaxed) {
                let done = hear(&source, &mine.0, &mut first, &|at, samples: Vec<f32>| {
                    let peak = samples.iter().fold(0.0f32, |a, s| a.max(s.abs()));
                    mine.1.store(peak.to_bits(), Ordering::Relaxed);
                    if peak > f32::from_bits(mine.2.load(Ordering::Relaxed)) { mine.2.store(peak.to_bits(), Ordering::Relaxed) }
                    heard(at, samples);
                });
                // 第一次就打不开的，说出来
                if let (Err(e), Some(first)) = (done, first.take()) { let _ = first.send(Err(e)); return }
                // 换了耳机、拔了线，等一等再接上
                thread::sleep(Duration::from_millis(400));
            }
        });
        match told.recv() {
            Ok(Ok(())) => Ok(Ear { stop, level, most, hand: Some(hand) }),
            Ok(Err(e)) => Err(Problem(e.message())),
            Err(_) => Err(Problem::new("无法打开音频设备", "Couldn’t open the audio device")),
        }
    }
    pub fn level(&self) -> f32 {
        f32::from_bits(self.level.load(Ordering::Relaxed))
    }
    pub fn most(&self) -> f32 {
        f32::from_bits(self.most.load(Ordering::Relaxed))
    }
}
impl Drop for Ear {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(hand) = self.hand.take() { let _ = hand.join(); }
    }
}
/// 0 到 1，说话大概在中间。
pub fn loud(level: f32) -> f64 {
    let db = 20.0 * f64::from(level.max(1e-6)).log10();
    ((db + 55.0) / 50.0).clamp(0.0, 1.0)
}
type First = Option<std::sync::mpsc::Sender<Did<()>>>;
fn hear(source: &Source, stop: &AtomicBool, first: &mut First, heard: &dyn Fn(f64, Vec<f32>)) -> Did<()> {
    // SAFETY: 每块读完马上还；内存只在还之前读
    unsafe {
        let list = all()?;
        let (device, more) = match source {
            Source::Computer => (list.GetDefaultAudioEndpoint(eRender, eConsole)?, AUDCLNT_STREAMFLAGS_LOOPBACK),
            Source::Microphone(id) => (list.GetDevice(&HSTRING::from(id.as_str())).or_else(|_| list.GetDefaultAudioEndpoint(eCapture, eConsole))?, 0),
        };
        let client = open(&device, more)?;
        let port: IAudioCaptureClient = client.GetService()?;
        client.Start()?;
        if let Some(first) = first.take() { let _ = first.send(Ok(())); }
        while !stop.load(Ordering::Relaxed) {
            thread::sleep(Duration::from_millis(10));
            while port.GetNextPacketSize()? > 0 {
                let (mut data, mut count, mut flags, mut at) = (std::ptr::null_mut(), 0, 0, 0);
                port.GetBuffer(&mut data, &mut count, &mut flags, None, Some(&mut at))?;
                let samples = if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 { vec![0.0; count as usize * 2] } else { std::slice::from_raw_parts(data.cast::<f32>(), count as usize * 2).to_vec() };
                port.ReleaseBuffer(count)?;
                // 时间不可靠的，就当是刚刚的
                let at = if flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 != 0 || at == 0 { now() - f64::from(count) / RATE as f64 } else { at as f64 / 1e7 };
                heard(at, samples);
            }
        }
        client.Stop()
    }
}

/// 要多少样本，给多少；给不出就是放完了。
pub type More = Box<dyn FnMut(usize) -> Option<Vec<f32>>>;
/// 试听时放出来。`make` 在放的那条线上叫：读文件的东西不能换线。
pub struct Mouth {
    stop: Arc<AtomicBool>,
    quiet: Arc<AtomicBool>,
    /// 放到第几个样本。
    at: Arc<AtomicU32>,
    over: Arc<AtomicBool>,
}
impl Mouth {
    pub fn play(quiet: bool, make: impl FnOnce() -> More + Send + 'static) -> Mouth {
        let made = Mouth { stop: Arc::default(), quiet: Arc::new(AtomicBool::new(quiet)), at: Arc::default(), over: Arc::default() };
        let (stop, quiet, at, over) = (made.stop.clone(), made.quiet.clone(), made.at.clone(), made.over.clone());
        thread::spawn(move || {
            let mut more = make();
            if speak(&stop, &quiet, &at, &mut more).is_err() {
                // 没有喇叭、放到一半拔了：照钟走，画面不停
                let (from, start) = (now(), at.load(Ordering::Relaxed));
                while !stop.load(Ordering::Relaxed) {
                    if more(RATE / 50).is_none() { break }
                    let due = start + ((now() - from) * RATE as f64) as u32;
                    let done = at.fetch_add(RATE as u32 / 50, Ordering::Relaxed) + RATE as u32 / 50;
                    if done > due { thread::sleep(Duration::from_secs_f64(f64::from(done - due) / RATE as f64)) }
                }
            }
            over.store(true, Ordering::Relaxed);
        });
        made
    }
    pub fn seconds(&self) -> f64 {
        f64::from(self.at.load(Ordering::Relaxed)) / RATE as f64
    }
    pub fn over(&self) -> bool {
        self.over.load(Ordering::Relaxed)
    }
    pub fn quiet(&self, on: bool) {
        self.quiet.store(on, Ordering::Relaxed);
    }
}
impl Drop for Mouth {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}
fn speak(stop: &AtomicBool, quiet: &AtomicBool, at: &AtomicU32, more: &mut dyn FnMut(usize) -> Option<Vec<f32>>) -> Did<()> {
    // SAFETY: 要了多少就写多少，写完马上还
    unsafe {
        let client = open(&all()?.GetDefaultAudioEndpoint(eRender, eConsole)?, 0)?;
        let (port, clock): (IAudioRenderClient, IAudioClock) = (client.GetService()?, client.GetService()?);
        let (room, one) = (client.GetBufferSize()?, clock.GetFrequency()?.max(1));
        let (mut started, mut sent, mut done) = (false, 0u64, false);
        loop {
            if stop.load(Ordering::Relaxed) { return client.Stop() }
            let free = room - client.GetCurrentPadding()?;
            if !done && free > RATE as u32 / 100 {
                match more(free as usize) {
                    Some(samples) => {
                        let count = (samples.len() / 2) as u32;
                        if count > 0 {
                            let to = std::slice::from_raw_parts_mut(port.GetBuffer(count)?.cast::<f32>(), samples.len());
                            if quiet.load(Ordering::Relaxed) { to.fill(0.0) } else { to.copy_from_slice(&samples) }
                            port.ReleaseBuffer(count, 0)?;
                            sent += u64::from(count);
                        }
                    }
                    None => done = true,
                }
            }
            if !started { client.Start()?; started = true }
            let mut now = 0;
            clock.GetPosition(&mut now, None)?;
            let heard = (u128::from(now) * RATE as u128 / u128::from(one)) as u64;
            at.store(heard.min(sent) as u32, Ordering::Relaxed);
            if done && heard >= sent { return client.Stop() }
            thread::sleep(Duration::from_millis(8));
        }
    }
}
