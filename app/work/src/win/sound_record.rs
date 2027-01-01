//! 录音：几路各写各的原始声音，停的时候用系统自带的编码压成 M4A。文件怎么写、断了怎么找回在 `sound_tape_rules.rs`。没在真机上跑过。

use std::{
    ffi::c_void,
    fs,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{OnceLock, mpsc::channel},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Media::MediaFoundation::*,
        Storage::FileSystem::GetDiskFreeSpaceExW,
        System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW},
    },
    core::{GUID, HRESULT, HSTRING, Interface, PCSTR, PCWSTR, Result, s, w},
};

use super::{
    Job,
    sound::{Com, clock, started, text, trouble},
    sound_hear::{Ear, From, Heard},
    sound_tape_rules::{Busy, RATE, Raw, Samples, Track, finish, recover},
    stays,
};
use crate::{Done, Trouble, Work};

// —— 压成 M4A

type Make = unsafe extern "system" fn(*mut *mut c_void) -> HRESULT;
type MakeSized = unsafe extern "system" fn(*mut *mut c_void, u32) -> HRESULT;
type MakeBuffer = unsafe extern "system" fn(u32, *mut *mut c_void) -> HRESULT;
type MakeWriter = unsafe extern "system" fn(PCWSTR, *mut c_void, *mut c_void, *mut *mut c_void) -> HRESULT;
type Startup = unsafe extern "system" fn(u32, u32) -> HRESULT;
type Shutdown = unsafe extern "system" fn() -> HRESULT;
/// 系统的编码。欧洲、韩国的 N 版 Windows 没有它，直接链接的话整个 `atlas-work` 都开不了，所以用到才找。
struct Codec {
    startup: Startup,
    shutdown: Shutdown,
    attributes: MakeSized,
    kind: Make,
    sample: Make,
    buffer: MakeBuffer,
    writer: MakeWriter,
}
/// 开着的时候能用，放掉就关。
struct Media(&'static Codec);
impl Media {
    fn open() -> std::result::Result<Self, Trouble> {
        static CODEC: OnceLock<Option<Codec>> = OnceLock::new();
        let missing = || Trouble("unsupported:media.pack".into());
        let codec = CODEC.get_or_init(load).as_ref().ok_or_else(missing)?;
        // SAFETY: 和 `drop` 里的成对
        unsafe { (codec.startup)(MF_VERSION, MFSTARTUP_LITE) }.ok().map_err(|_| missing())?;
        Ok(Self(codec))
    }
}
impl Drop for Media {
    fn drop(&mut self) {
        // SAFETY: 用到的都已经放掉
        _ = unsafe { (self.0.shutdown)() };
    }
}
fn load() -> Option<Codec> {
    /// # Safety
    /// `T` 要是这个函数真正的样子。
    unsafe fn find<T: Copy>(library: PCWSTR, name: PCSTR) -> Option<T> {
        // SAFETY: 只从系统文件夹里找，装上就不卸；函数指针都一样大
        unsafe {
            let library = LoadLibraryExW(library, None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
            GetProcAddress(library, name).map(|found| std::mem::transmute_copy(&found))
        }
    }
    let base = w!("mfplat.dll");
    // SAFETY: 样子照着 `mfapi.h`、`mfreadwrite.h` 写
    unsafe {
        Some(Codec {
            startup: find(base, s!("MFStartup"))?,
            shutdown: find(base, s!("MFShutdown"))?,
            attributes: find(base, s!("MFCreateAttributes"))?,
            kind: find(base, s!("MFCreateMediaType"))?,
            sample: find(base, s!("MFCreateSample"))?,
            buffer: find(base, s!("MFCreateMemoryBuffer"))?,
            writer: find(w!("mfreadwrite.dll"), s!("MFCreateSinkWriterFromURL"))?,
        })
    }
}
/// # Safety
/// `make` 写进去的要真是 `T`。
unsafe fn made<T: Interface>(make: impl FnOnce(*mut *mut c_void) -> HRESULT) -> Result<T> {
    let mut raw = std::ptr::null_mut();
    make(&mut raw).ok()?;
    // SAFETY: 成了就不是空的，归我们放
    Ok(unsafe { T::from_raw(raw) })
}
impl Media {
    fn kind(&self, what: &GUID, numbers: &[(GUID, u32)]) -> Result<IMFMediaType> {
        // SAFETY: 都是照着文档填的
        unsafe {
            let kind: IMFMediaType = made(|to| (self.0.kind)(to))?;
            kind.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
            kind.SetGUID(&MF_MT_SUBTYPE, what)?;
            for (name, value) in [(MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE), (MF_MT_AUDIO_NUM_CHANNELS, 2), (MF_MT_AUDIO_BITS_PER_SAMPLE, 16)].iter().chain(numbers) {
                kind.SetUINT32(name, *value)?;
            }
            Ok(kind)
        }
    }
    fn writer(&self, path: &Path) -> Result<(IMFSinkWriter, u32)> {
        // SAFETY: 名字和几个设置都活到用完
        unsafe {
            let about: IMFAttributes = made(|to| (self.0.attributes)(to, 1))?;
            about.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)?;
            let name = HSTRING::from(path);
            let writer: IMFSinkWriter = made(|to| (self.0.writer)(PCWSTR(name.as_ptr()), std::ptr::null_mut(), about.as_raw(), to))?;
            // 每秒 160 千比特，和 Mac 上一样
            let stream = writer.AddStream(&self.kind(&MFAudioFormat_AAC, &[(MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 20_000)])?)?;
            writer.SetInputMediaType(stream, &self.kind(&MFAudioFormat_PCM, &[(MF_MT_AUDIO_BLOCK_ALIGNMENT, 4), (MF_MT_AUDIO_AVG_BYTES_PER_SECOND, RATE * 4)])?, None)?;
            writer.BeginWriting()?;
            Ok((writer, stream))
        }
    }
    /// 一块声音，从第几个开始。
    fn sample(&self, samples: &[f32], from: usize) -> Result<IMFSample> {
        let raw: Vec<u8> = samples.iter().flat_map(|x| ((x * 32768.0).clamp(-32768.0, 32767.0) as i16).to_le_bytes()).collect();
        // 一格 100 纳秒
        let time = |frames: usize| (frames as u64 * 10_000_000 / u64::from(RATE)) as i64;
        // SAFETY: 要了这么大才写这么多，写完就还
        unsafe {
            let buffer: IMFMediaBuffer = made(|to| (self.0.buffer)(raw.len() as u32, to))?;
            let mut place = std::ptr::null_mut();
            buffer.Lock(&mut place, None, None)?;
            std::ptr::copy_nonoverlapping(raw.as_ptr(), place, raw.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(raw.len() as u32)?;
            let sample: IMFSample = made(|to| (self.0.sample)(to))?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time(from))?;
            sample.SetSampleDuration(time(from + samples.len() / 2) - time(from))?;
            Ok(sample)
        }
    }
    fn encode(&self, path: &Path, frames: usize, step: &mut dyn FnMut(f64), samples: Samples) -> std::result::Result<(), Trouble> {
        let failed = |error: windows::core::Error| trouble(&error);
        let (writer, stream) = self.writer(path).map_err(failed)?;
        let mut at = 0;
        while at < frames {
            let count = (RATE as usize).min(frames - at);
            let part = self.sample(&samples(at, count)?, at).map_err(failed)?;
            // SAFETY: 这条流是上面加的
            unsafe { writer.WriteSample(stream, &part) }.map_err(failed)?;
            at += count;
            step(at as f64 / frames as f64);
        }
        // SAFETY: 写完了，只收一次尾
        unsafe { writer.Finalize() }.map_err(failed)
    }
}

/// 上次没录完的存好。
fn recover_sound(data: &Value, _: &Work) -> Done {
    let (home, place) = (text(data, "home")?, text(data, "folder")?);
    let _com = Com::new();
    let media = Media::open()?;
    let alive = |pid: u32, run: &str| started(pid) == run;
    Ok(json!(recover(Path::new(home), Path::new(place), &alive, &|path, frames, step, samples| media.encode(path, frames, step, samples))?))
}

// —— 录

fn fresh(home: &str) -> std::result::Result<PathBuf, Trouble> {
    let mut id = [0; 16];
    getrandom::fill(&mut id).map_err(|error| Trouble(format!("failed:{error}")))?;
    Ok(Path::new(home).join(format!("recording-{:032x}", u128::from_le_bytes(id))))
}
/// 录着的那个盘还剩多少。
fn room(folder: &Path) -> Option<u64> {
    let folder: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0;
    // SAFETY: 名字有结尾，写进自己的变量
    unsafe { GetDiskFreeSpaceExW(PCWSTR(folder.as_ptr()), Some(&mut free), None, None) }.ok()?;
    Some(free)
}
/// 建好文件夹和每一条轨。
fn ready(data: &Value, folder: &Path, sources: &[(From, String)]) -> std::result::Result<Vec<Track>, Trouble> {
    fs::create_dir_all(folder)?;
    let wide = |from: &From| if matches!(from, From::Mic(_)) { 1 } else { 2 };
    let tracks = sources.iter().enumerate().map(|(n, (from, name))| Track::new(folder, n, name, wide(from))).collect::<std::io::Result<Vec<_>>>()?;
    let word = |name: &str| data[name].as_str().unwrap_or_default().to_owned();
    let pid = std::process::id();
    let about = Raw { names: tracks.iter().map(|one| one.name.clone()).collect(), channels: tracks.iter().map(|one| one.channels).collect(), split: data["split"] == true, title: word("title"), mixed: word("mixed"), pid, run: started(pid) };
    about.save(folder)?;
    Ok(tracks)
}
fn record(data: &Value, work: &Work) -> Done {
    let (home, place) = (text(data, "home")?, Path::new(text(data, "folder")?));
    let _com = Com::new();
    // 压不了就别录，免得录完才说
    let media = Media::open()?;
    let sources = data["tracks"].as_array().into_iter().flatten().enumerate().map(|(n, one)| Ok((From::read(one, "id")?, one["name"].as_str().map_or_else(|| (n + 1).to_string(), Into::into)))).collect::<std::result::Result<Vec<_>, Trouble>>()?;
    if sources.is_empty() {
        return Err(Trouble("failed:from".into()));
    }
    let folder = fresh(home)?;
    let _busy = Busy::take(&folder);
    let (to, heard) = channel::<(usize, Heard)>();
    let start = || -> std::result::Result<_, Trouble> {
        let tracks = ready(data, &folder, &sources)?;
        let began = clock();
        let ears = sources
            .iter()
            .enumerate()
            .map(|(n, (from, _))| {
                let to = to.clone();
                Ear::open(from.clone(), tracks[n].channels as u16, move |part| _ = to.send((n, part)))
            })
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok((tracks, began, ears))
    };
    let (tracks, began, ears) = start().inspect_err(|_| _ = fs::remove_dir_all(&folder))?;
    work.say(json!({ "began": tracks.iter().map(|one| &one.name).collect::<Vec<_>>() }));
    let mut tape = Tape { tracks, began, skipped: 0.0, held: None };
    // 不要了、Atlas 退出：来不及压，原始声音留着，下次找回
    let because = tape.run(work, &heard, &folder).ok_or_else(|| Trouble("failed:stopped".into()))?;
    drop(ears);
    work.say(json!({ "saving": true }));
    // 停的那一下已经到了的也算
    heard.try_iter().for_each(|(n, part)| _ = tape.put(n, &part));
    let end = tape.at(clock());
    tape.tracks.into_iter().for_each(|one| _ = one.close(end));
    let mut told = 0.0;
    let files = finish(&folder, place, &|path, frames, step, samples| media.encode(path, frames, step, samples), &mut |at| {
        if at - told > 0.01 || at >= 1.0 {
            told = at;
            work.progress(json!(at));
        }
    })?;
    Ok(json!({ "files": files, "because": because }))
}
struct Tape {
    tracks: Vec<Track>,
    began: f64,
    /// 一共暂停了几秒，和正在暂停的话从什么时候起。
    skipped: f64,
    held: Option<f64>,
}
impl Tape {
    /// 现在录到第几秒，暂停的不算。
    fn at(&self, now: f64) -> f64 {
        self.held.unwrap_or(now) - self.began - self.skipped
    }
    fn put(&mut self, n: usize, part: &Heard) -> std::result::Result<(), Trouble> {
        if self.held.is_some() {
            return Ok(());
        }
        let at = part.at - self.began - self.skipped;
        Ok(self.tracks[n].put(part.source, &part.samples, at)?)
    }
    fn pause(&mut self, yes: bool, work: &Work) {
        match self.held {
            None if yes => self.held = Some(clock()),
            Some(from) if !yes => (self.skipped, self.held) = (self.skipped + clock() - from, None),
            _ => {}
        }
        work.say(json!({ "paused": self.held.is_some() }));
    }
    /// 一直录到停。返回为什么停的，用户自己停的是空的；不要了是 `None`。
    fn run(&mut self, work: &Work, heard: &std::sync::mpsc::Receiver<(usize, Heard)>, folder: &Path) -> Option<String> {
        const EVERY: Duration = Duration::from_millis(100);
        let (mut next, mut ticks) = (Instant::now() + EVERY, 0);
        loop {
            if work.stopped() {
                return None;
            }
            for said in work.told() {
                match said["do"].as_str() {
                    Some("pause") => self.pause(true, work),
                    Some("resume") => self.pause(false, work),
                    Some("finish") => return Some(String::new()),
                    _ => {}
                }
            }
            if let Ok((n, part)) = heard.recv_timeout(next.saturating_duration_since(Instant::now())) && let Err(Trouble(code)) = self.put(n, &part) {
                return Some(code);
            }
            if Instant::now() < next {
                continue;
            }
            next = Instant::now() + EVERY;
            work.say(json!({ "levels": self.tracks.iter_mut().map(Track::level).collect::<Vec<_>>(), "at": self.at(clock()) }));
            ticks += 1;
            // 硬盘快满就先停下存好
            if ticks % 100 == 0 && room(folder).is_some_and(|free| free < 500_000_000) {
                return Some("limit:disk".into());
            }
        }
    }
}

/// 两件都要等很久，不占“同时最多做几件”的名额。
pub const JOBS: &[Job] = &[stays("audio.record", record), stays("audio.recover", recover_sound)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    /// 不开真的声音：写两条轨，压出来看是不是一个能认的 M4A。没有编码的系统（N 版）上只看有没有照实说。
    #[test]
    fn makes_a_real_file() {
        let (_place, base) = scratch("sound-record");
        let _com = Com::new();
        let folder = fresh(&base.to_string_lossy()).unwrap();
        let sources = [(From::Mic(None), "我".to_owned()), (From::System, "电脑".to_owned())];
        let mut tracks = ready(&json!({ "title": "试", "mixed": "合", "split": true }), &folder, &sources).unwrap();
        let tone: Vec<f32> = (0..RATE as usize * 2).map(|n| (n as f32 * 0.05).sin() * 0.3).collect();
        tracks[0].put(1, &tone, 0.0).unwrap();
        tracks[1].put(2, &tone, 0.0).unwrap();
        tracks.into_iter().for_each(|one| one.close(2.0).unwrap());
        // 自己这个进程写的，没占着就能找回
        let made = recover_sound(&json!({ "home": base, "folder": base.join("out") }), &idle());
        if Media::open().is_err() {
            assert_eq!(made, Err(Trouble("unsupported:media.pack".into())));
            return;
        }
        let files: Vec<String> = serde_json::from_value(made.unwrap()).unwrap();
        assert_eq!(files.len(), 3);
        assert!(files.iter().all(|file| fs::read(file).unwrap().get(4..8) == Some(b"ftyp")));
        assert!(!folder.exists());
    }

    #[test]
    fn says_what_is_wrong() {
        let (_place, base) = scratch("sound-wrong");
        let ask = |tracks: Value| record(&json!({ "home": base, "folder": base.join("out"), "title": "x", "tracks": tracks }), &idle());
        assert!(ask(json!([])).is_err());
        assert!(ask(json!([{ "from": "", "name": "x" }])).is_err());
        assert_eq!(fs::read_dir(&base).unwrap().count(), 0, "没录成就什么都不留");
        assert!(room(&base).unwrap() > 0);
    }
}
