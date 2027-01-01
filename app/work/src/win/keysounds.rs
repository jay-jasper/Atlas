//! 按键音：打字时放工具给的声音。对应 `app/senses/KeySounds.swift`，数据和回话一样。没在真机上跑过。
//! 工具收不到任何按键：按了哪个、什么时候按的、按了几下，都不说，出错了也不说，不写日志。密码框里不响。
//! 会告诉工具的只有声音文件打不打得开、听不听得到键盘，都是开始或者打开开关时说的，和按键无关。

use std::{
    collections::HashMap,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde_json::Value;
use windows::{
    Win32::{
        Foundation::{CloseHandle, HANDLE, PROPERTYKEY, WAIT_TIMEOUT},
        Media::{
            Audio::*,
            KernelStreaming::WAVE_FORMAT_EXTENSIBLE,
            MediaFoundation::*,
            Multimedia::{KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT},
        },
        System::{
            Com::{CLSCTX_ALL, CoTaskMemFree},
            Threading::*,
        },
    },
    core::{Interface, PCWSTR, Result as Sys},
};

use super::{
    Job,
    film::{Mf, attributes, kind as shape, next, open_file, read_file, with},
    front::{self, lock},
    key_ear::{self, Ear},
    keysounds_rules::{Frame, Held, LONGEST, Mixer, Sound, framed, kind, pick, resample, spread},
    making::{failed, givens, plain},
    sound::{Com, listed},
    stays,
};
use crate::{Done, Trouble, Work};

/// 正开着的那件活。同时只有一份，后来的换掉先来的，不然每个键响两声。
static NOW: AtomicU64 = AtomicU64::new(0);

fn open(data: &Value, work: &Work) -> Done {
    let names: Vec<&str> = data["names"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let many = data["paths"].as_array().map_or(0, Vec::len);
    if names.len() != many || !(1..=24).contains(&many) || !names.contains(&"press/usual") {
        return Err(failed("sounds.pack"));
    }
    NOW.store(work.id, Ordering::Relaxed);
    let done = keep(data, &names, work);
    _ = NOW.compare_exchange(work.id, 0, Ordering::Relaxed, Ordering::Relaxed);
    done
}
fn keep(data: &Value, names: &[&str], work: &Work) -> Done {
    let mut bank = Bank::new();
    for (name, path) in names.iter().zip(givens(data, "paths")?) {
        bank.insert((*name).to_owned(), read(&path)?);
    }
    let player = Player::open()?;
    player.door.say(Say::Pack(bank));
    let mut ear = None;
    // 换哪一套要重新开：能不能读那些文件，开始时才问
    let mut settle = |next: &Value, first: bool| -> Result<(), Trouble> {
        player.door.say(Say::Set { volume: next["volume"].as_f64().map(|volume| volume.clamp(0.0, 1.0) as f32), up: next["up"].as_bool() });
        if next["do"] == "sample" {
            player.door.say(Say::Sample);
        }
        match next["on"].as_bool().or(first.then_some(true)) {
            Some(true) if ear.is_none() => ear = Some(listen(player.door.clone()).ok_or_else(|| failed("hook"))?),
            Some(false) => ear = None,
            _ => {}
        }
        Ok(())
    };
    // 崩了重开的，一开始就照最后的来
    let mut start = data.clone();
    for (name, value) in data["now"].as_object().into_iter().flatten() {
        start[name] = value.clone();
    }
    settle(&start, true)?;
    while !work.stopped() {
        if NOW.load(Ordering::Relaxed) != work.id {
            return Err(failed("replaced"));
        }
        for next in work.told() {
            settle(&next, false)?;
        }
        thread::sleep(Duration::from_millis(30));
    }
    Ok(Value::Null)
}
pub const JOBS: &[Job] = &[stays("sounds.keys", open)];

/// 只听不拦。告诉放声音的那条线的只有“哪一种、按下还是抬起”。
fn listen(door: Door) -> Option<Ear> {
    front::watch_secret();
    let held = Mutex::new(Held::default());
    key_ear::listen(move |event| {
        let mut held = lock(&held);
        if front::secret() {
            held.clear();
        } else if !event.ghost {
            // 别的程序发的键可能没写位置，用键码分开
            let one = if event.key.scan == 0 { 0x1_0000 | u32::from(event.key.vk) } else { event.key.scan.into() };
            if let Some(down) = held.take(one, event.down, event.at) {
                door.say(Say::Key(kind(event.key.scan), down));
            }
        }
        false
    })
}

// 读声音文件

/// 一套声音和各自的采样率，名字是 `press/space` 这样的。
type Bank = HashMap<String, (Vec<Frame>, u32)>;

/// 系统能解的都行：MP3、WAV、M4A。
fn read(path: &Path) -> Result<(Vec<Frame>, u32), Trouble> {
    let _com = Com::new();
    let _mf = Mf::open()?;
    let bad = |_| failed("sound.open");
    let options = attributes(&[]).map_err(bad)?;
    let reader = read_file(&open_file(&plain(path)).map_err(bad)?, &options).map_err(bad)?;
    let first = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
    // SAFETY: 都是刚拿到的零件；只读几个数
    let (rate, channels) = unsafe {
        let native = reader.GetNativeMediaType(first, 0).map_err(|_| failed("sound.none"))?;
        let number = |from: &IMFMediaType, name| from.GetUINT32(name).unwrap_or(0);
        let (rate, channels) = (number(&native, &MF_MT_AUDIO_SAMPLES_PER_SECOND).max(8000), number(&native, &MF_MT_AUDIO_NUM_CHANNELS).clamp(1, 8));
        // 只让它解码，采样率由我们换：系统的不一定肯换
        let want = shape(MFMediaType_Audio, MFAudioFormat_PCM, &[
            (MF_MT_AUDIO_BITS_PER_SAMPLE, 16), (MF_MT_AUDIO_SAMPLES_PER_SECOND, rate), (MF_MT_AUDIO_NUM_CHANNELS, channels),
            (MF_MT_AUDIO_BLOCK_ALIGNMENT, channels * 2), (MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate * channels * 2), (MF_MT_ALL_SAMPLES_INDEPENDENT, 1),
        ]).map_err(bad)?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false).map_err(bad)?;
        reader.SetStreamSelection(first, true).map_err(bad)?;
        reader.SetCurrentMediaType(first, None, &want).map_err(bad)?;
        // 真的给的是什么，以它说的为准
        let now = reader.GetCurrentMediaType(first).map_err(bad)?;
        (number(&now, &MF_MT_AUDIO_SAMPLES_PER_SECOND).max(1), number(&now, &MF_MT_AUDIO_NUM_CHANNELS).max(1))
    };
    let (mut all, most) = (Vec::<f32>::new(), (LONGEST * f64::from(rate)) as usize * channels as usize);
    loop {
        let got = next(&reader, first).map_err(bad)?;
        if got.is(MF_SOURCE_READERF_ERROR) {
            return Err(failed("sound.open"));
        }
        if let Some(sample) = &got.sample {
            with(sample, |bytes| all.extend(bytes.chunks_exact(2).map(|two| f32::from(i16::from_le_bytes([two[0], two[1]])) / 32768.0))).map_err(bad)?;
        }
        // 边读边看，不先把一首歌全读进来
        if all.len() > most {
            return Err(Trouble("limit:sound".into()));
        }
        if got.is(MF_SOURCE_READERF_ENDOFSTREAM) {
            return framed(&all, channels as usize).map(|sound| (sound, rate)).ok_or_else(|| failed("sound.none"));
        }
    }
}

// 放声音的那条线。没活时睡着，按了键才醒。放不出来就算了，不说：说了就等于告诉工具刚才按了键

/// 一分钟没打字就放开声音设备，不费电。
const REST: Duration = Duration::from_secs(60);
/// 接不上设备（没有输出设备、被别人独占）时，隔这么久才再试。
const AGAIN: Duration = Duration::from_secs(1);
/// 设备这么久没来要数据就是坏了，毫秒。
const DEAD: u32 = 2000;

enum Say {
    Key(&'static str, bool),
    /// 按一下再抬起，给用户听听。
    Sample,
    Pack(Bank),
    /// 没写的不动。
    Set { volume: Option<f32>, up: Option<bool> },
    /// 默认的输出设备换了。
    Moved,
    End,
}
/// 叫醒那条线用的铃。
struct Ring(HANDLE);
// SAFETY: 系统允许在哪条线上响都行
unsafe impl Send for Ring {}
// SAFETY: 同上
unsafe impl Sync for Ring {}
impl Ring {
    fn new() -> Sys<Ring> {
        // SAFETY: 没有名字，只有自己用
        unsafe { CreateEventW(None, false, false, None) }.map(Ring)
    }
}
impl Drop for Ring {
    fn drop(&mut self) {
        // SAFETY: 自己建的，只关这一次
        _ = unsafe { CloseHandle(self.0) };
    }
}
#[derive(Clone)]
struct Door(Sender<Say>, Arc<Ring>);
impl Door {
    fn say(&self, one: Say) {
        if self.0.send(one).is_ok() {
            // SAFETY: 铃还在
            _ = unsafe { SetEvent(self.1.0) };
        }
    }
}
struct Player {
    door: Door,
    thread: Option<JoinHandle<()>>,
}
impl Player {
    fn open() -> Result<Player, Trouble> {
        let (to, from) = mpsc::channel();
        let door = Door(to, Arc::new(Ring::new().map_err(|_| failed("broken"))?));
        let mine = door.clone();
        let thread = thread::Builder::new().name("keysounds".into()).spawn(move || _ = run(&mine, &from))?;
        Ok(Player { door, thread: Some(thread) })
    }
}
impl Drop for Player {
    fn drop(&mut self) {
        self.door.say(Say::End);
        _ = self.thread.take().map(JoinHandle::join);
    }
}

#[windows_core::implement(IMMNotificationClient)]
struct Plugs(Door);
impl IMMNotificationClient_Impl for Plugs_Impl {
    fn OnDefaultDeviceChanged(&self, flow: EDataFlow, role: ERole, _: &PCWSTR) -> Sys<()> {
        if flow == eRender && role == eConsole {
            self.0.say(Say::Moved);
        }
        Ok(())
    }
    fn OnDeviceStateChanged(&self, _: &PCWSTR, _: DEVICE_STATE) -> Sys<()> {
        Ok(())
    }
    fn OnDeviceAdded(&self, _: &PCWSTR) -> Sys<()> {
        Ok(())
    }
    fn OnDeviceRemoved(&self, _: &PCWSTR) -> Sys<()> {
        Ok(())
    }
    fn OnPropertyValueChanged(&self, _: &PCWSTR, _: &PROPERTYKEY) -> Sys<()> {
        Ok(())
    }
}

struct Desk {
    all: IMMDeviceEnumerator,
    stream: Option<Stream>,
    /// 设备来要数据时响。
    ready: Ring,
    mixer: Mixer,
    bank: Bank,
    /// 换成了设备采样率的。
    sounds: HashMap<String, Sound>,
    volume: f32,
    up: bool,
    /// 上次放声音、上次没接上设备是什么时候。
    last: Instant,
    failed: Option<Instant>,
}
impl Desk {
    fn tune(&mut self) {
        let rate = self.stream.as_ref().map_or(0, |stream| stream.rate);
        self.sounds = self.bank.iter().map(|(name, (sound, from))| (name.clone(), Arc::new(resample(sound, *from, rate)))).collect();
    }
    /// 接好设备，知道它的采样率。接不上就安静着。
    fn reach(&mut self) -> bool {
        if self.stream.is_none() && self.failed.is_none_or(|at| at.elapsed() > AGAIN) {
            self.stream = Stream::open(&self.all, self.ready.0).ok();
            self.failed = self.stream.is_none().then(Instant::now);
            if self.stream.is_some() {
                self.tune();
            }
        }
        self.stream.is_some()
    }
    fn play(&mut self, kind: &str, down: bool, after: Duration) {
        if !down && !self.up || !self.reach() {
            return;
        }
        let rate = self.stream.as_ref().map_or(0, |stream| stream.rate);
        if let Some(sound) = pick(&self.sounds, kind, down) {
            self.mixer.play(sound.clone(), self.volume, (after.as_secs_f64() * f64::from(rate)) as u32);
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
fn run(door: &Door, from: &Receiver<Say>) -> Sys<()> {
    let _com = Com::new();
    let all = listed()?;
    // 让系统优先排到这条线，忙的时候也不断
    // SAFETY: 只影响这条线
    _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL) };
    let plugs: IMMNotificationClient = Plugs(door.clone()).into();
    // SAFETY: 下面走之前取消
    unsafe { all.RegisterEndpointNotificationCallback(&plugs) }?;
    let seed = SystemTime::now().duration_since(UNIX_EPOCH).map_or(1, |at| at.subsec_nanos());
    let mut desk = Desk { all, stream: None, ready: Ring::new()?, mixer: Mixer::new(seed), bank: Bank::new(), sounds: HashMap::new(), volume: 0.6, up: true, last: Instant::now(), failed: None };
    'on: loop {
        let running = desk.stream.as_ref().is_some_and(|stream| stream.running);
        let rings = [door.1.0, desk.ready.0];
        // SAFETY: 两个铃都还在
        let rung = unsafe { WaitForMultipleObjects(&rings[..if running { 2 } else { 1 }], false, if running { DEAD } else { INFINITE }) };
        for one in from.try_iter() {
            match one {
                Say::Key(kind, down) => desk.play(kind, down, Duration::ZERO),
                Say::Sample => {
                    // A 键那一排，和 Mac 一样
                    desk.play("row2", true, Duration::ZERO);
                    desk.play("row2", false, Duration::from_millis(90));
                }
                Say::Pack(bank) => {
                    desk.bank = bank;
                    // 先接好、换好采样率，第一下按键不用等；没开始放，不费电
                    if desk.stream.is_some() { desk.tune() } else { _ = desk.reach() }
                }
                Say::Set { volume, up } => (desk.volume, desk.up) = (volume.unwrap_or(desk.volume), up.unwrap_or(desk.up)),
                Say::Moved => {
                    desk.drop_stream();
                    desk.failed = None;
                    desk.reach();
                }
                Say::End => break 'on,
            }
        }
        if running && rung == WAIT_TIMEOUT {
            desk.drop_stream();
        }
        desk.tend(rung.0 == 1);
    }
    // SAFETY: 上面登记过的那一个
    unsafe { desk.all.UnregisterEndpointNotificationCallback(&plugs) }
}

/// 一条通到声音设备的路：共享模式，设备要数据时叫一声。能用小缓冲就用小的，跟手。
struct Stream {
    client: IAudioClient,
    out: IAudioRenderClient,
    rate: u32,
    channels: usize,
    size: u32,
    running: bool,
    room: Vec<Frame>,
}
/// 系统给的格式，用完还给它。
struct Format(*mut WAVEFORMATEX);
impl Drop for Format {
    fn drop(&mut self) {
        // SAFETY: `GetMixFormat` 给的，只放这一次
        unsafe { CoTaskMemFree(Some(self.0.cast())) };
    }
}
impl Format {
    fn floats(&self) -> bool {
        // SAFETY: 系统给的一直有效；写着是长的那种，后面才有 `SubFormat`。都按没对齐的读
        unsafe {
            let short = self.0.read_unaligned();
            let (tag, bits) = (u32::from(short.wFormatTag), short.wBitsPerSample);
            let kind = || self.0.cast::<WAVEFORMATEXTENSIBLE>().read_unaligned().SubFormat;
            bits == 32 && (tag == WAVE_FORMAT_IEEE_FLOAT || tag == WAVE_FORMAT_EXTENSIBLE && short.cbSize >= 22 && kind() == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT)
        }
    }
}
impl Stream {
    /// 接到现在的默认设备。没有输出设备就会失败。`ready` 是设备要数据时响的铃。
    fn open(all: &IMMDeviceEnumerator, ready: HANDLE) -> Sys<Stream> {
        // SAFETY: 都在声音那条线上；`format` 用完才放；`ready` 比这条路活得久
        unsafe {
            let device = all.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let first: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = Format(first.GetMixFormat()?);
            let shape = format.0.read_unaligned();
            let (rate, channels) = (shape.nSamplesPerSec, shape.nChannels);
            let quick = || -> Sys<IAudioClient> {
                let client: IAudioClient3 = device.Activate(CLSCTX_ALL, None)?;
                let (mut usual, mut unit, mut least, mut most) = (0, 0, 0, 0);
                client.GetSharedModeEnginePeriod(format.0, &mut usual, &mut unit, &mut least, &mut most)?;
                client.InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, least, format.0, None)?;
                client.cast()
            };
            let (client, channels) = match if format.floats() { quick().ok() } else { None } {
                Some(client) => (client, channels),
                // 驱动不肯用小缓冲的，用普通的，格式让系统换
                None => {
                    let plain = WAVEFORMATEX { wFormatTag: WAVE_FORMAT_IEEE_FLOAT as u16, nChannels: 2, nSamplesPerSec: rate, nAvgBytesPerSec: rate * 8, nBlockAlign: 8, wBitsPerSample: 32, cbSize: 0 };
                    first.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 0, 0, &plain, None)?;
                    (first, 2)
                }
            };
            client.SetEventHandle(ready)?;
            let (size, out) = (client.GetBufferSize()?, client.GetService()?);
            Ok(Stream { client, out, rate, channels: channels.into(), size, running: false, room: vec![] })
        }
    }
    /// 先写满再开，第一声不用等下一轮。
    fn start(&mut self, mixer: &mut Mixer) -> Sys<()> {
        self.fill(mixer)?;
        // SAFETY: 自己的，已经准备好
        unsafe { self.client.Start() }?;
        self.running = true;
        Ok(())
    }
    /// 放开设备，不费电；要用时再开很快。
    fn stop(&mut self) -> Sys<()> {
        self.running = false;
        // SAFETY: 自己的；停了才能清空
        unsafe {
            self.client.Stop()?;
            self.client.Reset()
        }
    }
    /// 设备里空出来多少就写多少。设备没了会失败。
    fn fill(&mut self, mixer: &mut Mixer) -> Sys<()> {
        // SAFETY: 要了多少格就写多少格，写完马上还；设备给的地方按 4 字节对齐
        unsafe {
            let free = self.size.saturating_sub(self.client.GetCurrentPadding()?);
            if free == 0 {
                return Ok(());
            }
            let to = self.out.GetBuffer(free)?;
            if mixer.quiet() {
                return self.out.ReleaseBuffer(free, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32);
            }
            self.room.resize(free as usize, [0.0; 2]);
            mixer.mix(&mut self.room);
            spread(&self.room, self.channels, std::slice::from_raw_parts_mut(to.cast(), free as usize * self.channels));
            self.out.ReleaseBuffer(free, 0)
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::tests::{idle, scratch};

    /// 没有声卡也不能卡住、不能崩。不放声音，不听键盘。
    #[test]
    fn opens_and_closes_without_a_speaker() {
        let player = Player::open().unwrap();
        player.door.say(Say::Set { volume: Some(0.0), up: None });
        player.door.say(Say::Pack(Bank::from([("press/usual".into(), (vec![[0.5; 2]; 100], 44100))])));
        player.door.say(Say::Moved);
    }
    #[test]
    fn says_what_is_wrong() {
        let (_kept, base) = scratch("keysounds");
        let ask = |names: Value, file: &str| {
            let paths: Vec<_> = names.as_array().unwrap().iter().map(|_| base.join(file)).collect();
            open(&json!({ "names": names, "paths": paths, "roots": [base], "on": false }), &idle()).unwrap_err().0
        };
        assert_eq!([ask(json!([]), "a"), ask(json!(["press/space"]), "a")], ["failed:sounds.pack", "failed:sounds.pack"]);
        assert!(ask(json!(["press/usual"]), "none.mp3").starts_with("gone:"));
        std::fs::write(base.join("a.mp3"), "不是声音").unwrap();
        // N 版 Windows 没有解码的东西
        assert!(["failed:sound.open", "failed:needsCodec Media"].contains(&ask(json!(["press/usual"]), "a.mp3").as_str()));
    }
    /// 编一个 WAV：开头空 0.1 秒，后面一直响。
    #[test]
    fn reads_a_sound_and_cuts_the_silence() {
        let (_kept, base) = scratch("keysounds-read");
        let file = |seconds: usize| {
            let sound: Vec<u8> = (0..22050 * seconds).flat_map(|n| (if n < 2205 { 0i16 } else { 16384 }).to_le_bytes()).collect();
            let (size, mut all) = (sound.len() as u32, b"RIFF".to_vec());
            all.extend((size + 36).to_le_bytes());
            all.extend(b"WAVEfmt ");
            all.extend([16u32.to_le_bytes(), 0x0001_0001u32.to_le_bytes(), 22050u32.to_le_bytes(), 44100u32.to_le_bytes(), 0x0010_0002u32.to_le_bytes()].concat());
            all.extend(b"data");
            all.extend(size.to_le_bytes());
            all.extend(sound);
            let path = base.join(format!("{seconds}.wav"));
            std::fs::write(&path, all).unwrap();
            path
        };
        match read(&file(1)) {
            Ok((sound, rate)) => {
                assert_eq!((sound.len(), rate), (22050 - 2205 + 20, 22050));
                assert!((sound[1000][0] - 0.5).abs() < 0.01 && sound[1000][0] == sound[1000][1]);
                assert_eq!(read(&file(6)).unwrap_err(), Trouble("limit:sound".into()));
            }
            Err(error) => assert_eq!(error, Trouble("failed:needsCodec Media".into())),
        }
    }
}
