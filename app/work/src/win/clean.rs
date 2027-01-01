//! 去噪：录音和视频都行，画面一点不动。读写声音用 Media Foundation，算法在 `clean_rules.rs`，换视频里的声音在 `movie_rules.rs`。
//! 和 `app/senses/Cleaning.swift` 一样：视频里每条声音都做，录音只做第一条；WAV 还是 WAV（24 位），别的存成 M4A。没在真机上跑过。

use std::{
    ffi::c_void,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    ptr::null_mut,
    sync::{Mutex, MutexGuard, TryLockError},
    thread,
    time::Duration,
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Media::{Audio::*, MediaFoundation::*, Multimedia::WAVE_FORMAT_IEEE_FLOAT},
        System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize},
    },
    core::{Error, GUID, HSTRING, Interface, PCWSTR},
};

use super::{Job, clean_rules::*, movie_rules::{self, Bad}, once, stays};
use crate::{Done, Trouble, Work, held, place::Roots};

/// 用到时才去找的几个系统函数。没装“媒体功能包”的 Windows（N 版）没有这几个文件，照平常那样直接连上，整个 `atlas-work` 都开不了。
/// 所以别处不要直接叫 `MF` 开头的函数。
mod late {
    #![allow(non_snake_case)]
    use std::{ffi::c_void, mem::transmute, sync::LazyLock};

    use windows::{
        Win32::{Foundation::E_NOTIMPL, System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW}},
        core::{HRESULT, HSTRING, PCSTR, PCWSTR, Result},
    };

    fn find(file: &str, name: &'static str) -> Option<usize> {
        // SAFETY: 只从系统文件夹里找，找到了一直留着；名字以零结尾
        unsafe { GetProcAddress(LoadLibraryExW(&HSTRING::from(file), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?, PCSTR(name.as_ptr())) }.map(|at| at as usize)
    }
    macro_rules! late {
        ($($file:literal $name:ident($($arg:ident: $kind:ty),*);)*) => {$(
            /// SAFETY: 和系统的同名函数要的一样。
            pub unsafe fn $name($($arg: $kind),*) -> Result<()> {
                static AT: LazyLock<Option<usize>> = LazyLock::new(|| find($file, concat!(stringify!($name), "\0")));
                let at = (*AT).ok_or(E_NOTIMPL)?;
                // SAFETY: 参数照系统头文件里写的
                unsafe { transmute::<usize, unsafe extern "system" fn($($kind),*) -> HRESULT>(at)($($arg),*) }.ok()
            }
        )*};
    }
    late! {
        "mfplat.dll" MFStartup(version: u32, flags: u32);
        "mfplat.dll" MFShutdown();
        "mfplat.dll" MFCreateAttributes(made: *mut *mut c_void, many: u32);
        "mfplat.dll" MFCreateMediaType(made: *mut *mut c_void);
        "mfplat.dll" MFCreateMemoryBuffer(size: u32, made: *mut *mut c_void);
        "mfplat.dll" MFCreateSample(made: *mut *mut c_void);
        "mfreadwrite.dll" MFCreateSourceReaderFromURL(path: PCWSTR, options: *mut c_void, made: *mut *mut c_void);
        "mfreadwrite.dll" MFCreateSinkWriterFromURL(path: PCWSTR, stream: *mut c_void, options: *mut c_void, made: *mut *mut c_void);
    }
}
/// 新建一样，系统写进我们给的地方。
fn new<T: Interface>(make: impl FnOnce(*mut *mut c_void) -> windows::core::Result<()>) -> windows::core::Result<T> {
    let mut made = null_mut();
    make(&mut made)?;
    // SAFETY: 成功了就是一个新的，归我们
    if made.is_null() { Err(Error::empty()) } else { Ok(unsafe { T::from_raw(made) }) }
}
/// 这条线程开着 COM 和 Media Foundation，走的时候关掉。
struct Open(bool);
impl Open {
    fn new() -> Result<Self, Trouble> {
        // SAFETY: 开成几次就关几次，见 `Drop`
        unsafe {
            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            if late::MFStartup(MF_VERSION, MFSTARTUP_LITE).is_ok() {
                return Ok(Self(com));
            }
            // 没开成的话只该关 COM
            if com {
                CoUninitialize();
            }
            Err(Trouble("unsupported:media.pack".into()))
        }
    }
}
impl Drop for Open {
    fn drop(&mut self) {
        // SAFETY: 见上
        unsafe {
            _ = late::MFShutdown();
            if self.0 {
                CoUninitialize();
            }
        }
    }
}
fn said(error: Error) -> Trouble {
    super::shelf_carry::trouble(error)
}
fn stopped() -> Trouble {
    Trouble("failed:stopped".into())
}
/// 系统的写法，前面没有 `\\?\`。
fn plain(path: &Path) -> HSTRING {
    HSTRING::from(super::shelf_rules::usual(&path.to_string_lossy()))
}

/// 一种声音的写法：多少位、一秒多少字节（压缩的才写）。
fn kind(sub: GUID, bits: u32, speed: Option<u32>) -> windows::core::Result<IMFMediaType> {
    let made: IMFMediaType = new(|made| {
        // SAFETY: 写进我们给的地方
        unsafe { late::MFCreateMediaType(made) }
    })?;
    // SAFETY: 刚建好的，只写几个数字
    unsafe {
        made.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        made.SetGUID(&MF_MT_SUBTYPE, &sub)?;
        made.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE)?;
        made.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
        made.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, bits)?;
        match speed {
            Some(speed) => made.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, speed)?,
            None => {
                made.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, bits / 4)?;
                made.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, RATE * bits / 4)?;
            }
        }
    }
    Ok(made)
}

/// 读声音。不管原来几路、多少赫兹，出来都是 48000 赫兹的两路小数，由系统换。
struct Source {
    reader: IMFSourceReader,
    /// 读得了的那几条声音。
    sounds: Vec<u32>,
    pictures: bool,
    /// 一共有几条声音，读不了的也算。
    all: usize,
    /// 一共几秒。
    length: f64,
}
impl Source {
    fn new(path: &Path) -> Result<Self, Trouble> {
        fs::metadata(path).map_err(|error| if error.kind() == io::ErrorKind::NotFound { Trouble(format!("gone:{}", path.display())) } else { error.into() })?;
        let name = plain(path);
        // SAFETY: 名字活到读完
        let reader: IMFSourceReader = new(|made| unsafe { late::MFCreateSourceReaderFromURL(PCWSTR(name.as_ptr()), null_mut(), made) }).map_err(|_| Trouble("failed:sound.open".into()))?;
        let float = kind(MFAudioFormat_Float, 32, None).map_err(said)?;
        let (mut sounds, mut pictures, mut all) = (vec![], false, 0);
        // SAFETY: 只问有哪几条、挑哪条
        unsafe {
            for n in 0.. {
                let major = match reader.GetNativeMediaType(n, 0) {
                    Ok(kind) => kind.GetMajorType().map_err(said)?,
                    Err(error) if error.code() == MF_E_INVALIDSTREAMNUMBER => break,
                    Err(_) => continue,
                };
                pictures |= major == MFMediaType_Video;
                if major == MFMediaType_Audio {
                    all += 1;
                    // 系统解不开的这里就不肯了
                    if reader.SetCurrentMediaType(n, None, &float).is_ok() {
                        sounds.push(n);
                    }
                }
            }
            let length = reader.GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION).ok().and_then(|long| u64::try_from(&long).ok()).unwrap_or(0);
            Ok(Self { reader, sounds, pictures, all, length: length as f64 / 1e7 })
        }
    }
    /// 从 `from` 秒起读第 `n` 条，一段段交出去；中间空着的补上。`each` 说不要了就停。
    fn read(&self, n: usize, from: f64, work: &Work, mut each: impl FnMut(&[f32]) -> Result<bool, Trouble>) -> Result<(), Trouble> {
        let stream = self.sounds[n];
        let start = (from * 1e7) as i64;
        // SAFETY: 都是自己的变量；锁着的时候才看里面
        unsafe {
            _ = self.reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false);
            self.reader.SetStreamSelection(stream, true).map_err(said)?;
            // 每次都从要的地方开始，上一条读到哪不管
            if let Err(error) = self.reader.SetCurrentPosition(&GUID::zeroed(), &start.into()) && (n > 0 || start > 0) {
                return Err(said(error));
            }
            let mut have = 0u64;
            loop {
                if work.stopped() {
                    return Err(stopped());
                }
                let (mut flags, mut at, mut sample) = (0, 0, None);
                self.reader.ReadSample(stream, 0, None, Some(&mut flags), Some(&mut at), Some(&mut sample)).map_err(|_| Trouble("failed:unreadable".into()))?;
                if flags & MF_SOURCE_READERF_ERROR.0 as u32 != 0 {
                    return Err(Trouble("failed:unreadable".into()));
                }
                if let Some(sample) = sample {
                    let buffer = sample.ConvertToContiguousBuffer().map_err(said)?;
                    let (mut data, mut size) = (null_mut(), 0);
                    buffer.Lock(&mut data, None, Some(&mut size)).map_err(said)?;
                    let sound: Vec<f32> = std::slice::from_raw_parts(data, size as usize).chunks_exact(4).map(|four| f32::from_le_bytes(four.try_into().unwrap())).collect();
                    _ = buffer.Unlock();
                    let (empty, skip) = joint(have, at - start);
                    // 坏文件的时间可能乱写，空的一次最多补十分钟
                    let mut empty = empty.min(u64::from(RATE) * 600);
                    while empty > 0 {
                        let part = empty.min(u64::from(RATE));
                        if !each(&vec![0.0; part as usize * 2])? {
                            return Ok(());
                        }
                        (empty, have) = (empty - part, have + part);
                    }
                    let sound = sound.get(skip as usize * 2..).unwrap_or_default();
                    have += sound.len() as u64 / 2;
                    if !sound.is_empty() && !each(sound)? {
                        return Ok(());
                    }
                }
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    return Ok(());
                }
            }
        }
    }
}

/// 写到一半的文件，没做成就删。
struct Draft(PathBuf);
impl Draft {
    fn beside(path: &Path) -> Self {
        Self(tool::temporary(path))
    }
}
impl Drop for Draft {
    fn drop(&mut self) {
        // 做成的已经改了名字，这里找不到
        _ = fs::remove_file(&self.0);
    }
}

enum Sink {
    Wav(io::BufWriter<File>, u64),
    M4a(IMFSinkWriter, u32, u64),
}
impl Sink {
    fn wav(path: &Path) -> Result<Self, Trouble> {
        let mut file = io::BufWriter::new(File::create(path)?);
        // 多长最后才知道，先占着地方
        file.write_all(&[0; 44])?;
        Ok(Self::Wav(file, 0))
    }
    fn m4a(path: &Path) -> Result<Self, Trouble> {
        let name = plain(path);
        let made = || -> windows::core::Result<Self> {
            // SAFETY: 名字和设置都活到用完
            unsafe {
                let options: IMFAttributes = new(|made| late::MFCreateAttributes(made, 1))?;
                // 临时文件没有扩展名，写哪种要说清楚
                options.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)?;
                let writer: IMFSinkWriter = new(|made| late::MFCreateSinkWriterFromURL(PCWSTR(name.as_ptr()), null_mut(), options.as_raw(), made))?;
                // 系统的 AAC 只有几档，192 kbps 是最高的
                let stream = writer.AddStream(&kind(MFAudioFormat_AAC, 16, Some(24_000))?)?;
                writer.SetInputMediaType(stream, &kind(MFAudioFormat_PCM, 16, None)?, None)?;
                writer.BeginWriting()?;
                Ok(Self::M4a(writer, stream, 0))
            }
        };
        made().map_err(|_| Trouble("failed:notWritten".into()))
    }
    fn write(&mut self, sound: &[f32]) -> Result<(), Trouble> {
        let count = sound.len() as u64 / 2;
        if count == 0 {
            return Ok(());
        }
        match self {
            Self::Wav(file, have) => {
                file.write_all(&to_24(sound))?;
                *have += count;
            }
            Self::M4a(writer, stream, have) => {
                let (data, time) = (to_16(sound), |frames: u64| (frames * 10_000_000 / u64::from(RATE)) as i64);
                // SAFETY: 缓冲区正好那么大，锁着的时候才写
                let done = || -> windows::core::Result<()> { unsafe {
                    let buffer: IMFMediaBuffer = new(|made| late::MFCreateMemoryBuffer(data.len() as u32, made))?;
                    let mut to = null_mut();
                    buffer.Lock(&mut to, None, None)?;
                    to.copy_from_nonoverlapping(data.as_ptr(), data.len());
                    buffer.Unlock()?;
                    buffer.SetCurrentLength(data.len() as u32)?;
                    let sample: IMFSample = new(|made| late::MFCreateSample(made))?;
                    sample.AddBuffer(&buffer)?;
                    sample.SetSampleTime(time(*have))?;
                    sample.SetSampleDuration(time(*have + count) - time(*have))?;
                    writer.WriteSample(*stream, &sample)
                } };
                done().map_err(said)?;
                *have += count;
            }
        }
        Ok(())
    }
    fn finish(self) -> Result<(), Trouble> {
        match self {
            Self::Wav(file, have) => {
                let mut file = file.into_inner().map_err(|error| Trouble::from(error.into_error()))?;
                file.seek(SeekFrom::Start(0))?;
                Ok(file.write_all(&wav_head(have).ok_or_else(|| Trouble("limit:long".into()))?)?)
            }
            // SAFETY: 写完了，只叫一次
            Self::M4a(writer, ..) => unsafe { writer.Finalize() }.map_err(said),
        }
    }
}

/// 视频和去噪一次只做一个，两个工具一起用也是。
fn lane(work: &Work) -> Result<MutexGuard<'static, ()>, Trouble> {
    static LANE: Mutex<()> = Mutex::new(());
    loop {
        match LANE.try_lock() {
            Ok(mine) => return Ok(mine),
            Err(TryLockError::Poisoned(mine)) => return Ok(mine.into_inner()),
            Err(TryLockError::WouldBlock) if work.stopped() => return Err(stopped()),
            Err(TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(50)),
        }
    }
}
fn options(data: &Value) -> (f64, bool) {
    (data["amount"].as_f64().unwrap_or(100.0), data["gate"] == true)
}
/// 结果放哪、叫什么：用户交来的文件旁边，或者 Atlas 替工具拿着。
fn wanted(data: &Value, roots: &Roots, end: &str) -> Result<PathBuf, Trouble> {
    let Some(beside) = data["beside"].as_str() else { return held::fresh(data, end) };
    let beside = roots.whole(beside)?;
    // 只能是名字的一部分，不能绕到别的文件夹
    let add: String = data["add"].as_str().unwrap_or_default().chars().filter(|c| !matches!(c, '/' | '\\' | ':') && !c.is_control()).take(60).collect();
    Ok(beside.with_file_name(format!("{}{add}.{end}", beside.file_stem().unwrap_or_default().to_string_lossy())))
}
fn bad(bad: Bad) -> Trouble {
    match bad {
        // 不是 MP4、MOV，或者写法认不得：先转一遍就行
        Bad::Shape => Trouble("failed:sound.open".into()),
        Bad::Disk(io::ErrorKind::Interrupted) => stopped(),
        Bad::Disk(kind) => io::Error::from(kind).into(),
    }
}
/// 抄一份，随时能停。
fn copy(from: &Path, to: &Path, work: &Work) -> Result<File, Trouble> {
    let mut from = File::open(from)?;
    let mut to = OpenOptions::new().read(true).write(true).create_new(true).open(to)?;
    while io::copy(&mut Read::by_ref(&mut from).take(16 << 20), &mut to)? > 0 {
        if work.stopped() {
            return Err(stopped());
        }
    }
    Ok(to)
}

fn clean(data: &Value, work: &Work) -> Done {
    let roots = Roots::of(data);
    let path = roots.whole(data["path"].as_str().unwrap_or_default())?;
    let (amount, gate) = options(data);
    let _turn = lane(work)?;
    let _open = Open::new()?;
    let source = Source::new(&path)?;
    if source.all == 0 {
        return Err(Trouble("failed:noSound".into()));
    }
    if source.sounds.is_empty() {
        return Err(Trouble("failed:sound.open".into()));
    }
    let ext = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let wav = ext == "wav" && !source.pictures;
    let end = if wav { "wav" } else if !source.pictures { "m4a" } else if ext == "mov" { "mov" } else { "mp4" };
    let wanted = wanted(data, &roots, end)?;
    if source.pictures {
        // 先看换不换得了，免得算完才说不行
        movie_rules::tracks(&mut File::open(&path)?).map_err(bad)?;
    }
    let count = if source.pictures { source.sounds.len() } else { 1 };
    let mut cleaned = vec![];
    let mut told = 0.0;
    for n in 0..count {
        let draft = Draft::beside(&wanted);
        let mut sink = if wav { Sink::wav(&draft.0)? } else { Sink::m4a(&draft.0)? };
        let (mut cleaner, mut out, mut have) = (Cleaner::new(amount, gate), vec![], 0);
        source.read(n, 0.0, work, |sound| {
            out.clear();
            cleaner.push(sound, &mut out);
            sink.write(&out)?;
            have += sound.len() / 2;
            let at = (n as f64 + (have as f64 / f64::from(RATE) / source.length.max(0.1)).min(1.0)) / count as f64 * 0.95;
            if at >= told + 0.01 {
                told = at;
                work.progress(json!(at));
            }
            Ok(true)
        })?;
        out.clear();
        cleaner.finish(&mut out);
        sink.write(&out)?;
        if have == 0 {
            return Err(Trouble("failed:noSound".into()));
        }
        sink.finish()?;
        cleaned.push(draft);
    }
    drop(source);
    let done = if end == "wav" || end == "m4a" { cleaned.remove(0) } else {
        let draft = Draft::beside(&wanted);
        let mut movie = copy(&path, &draft.0, work)?;
        let mut sounds = cleaned.iter().map(|one| File::open(&one.0)).collect::<io::Result<Vec<_>>>()?;
        movie_rules::swap(&mut movie, &mut sounds, &|| work.stopped()).map_err(bad)?;
        draft
    };
    let place = tool::keep(&done.0, &wanted)?;
    Ok(json!({ "path": place, "size": place.metadata()?.len() }))
}

/// 试听用的两段：原来的和去噪的。
fn clip(data: &Value, work: &Work) -> Result<[Vec<f32>; 2], Trouble> {
    let path = Roots::of(data).whole(data["path"].as_str().unwrap_or_default())?;
    let source = Source::new(&path)?;
    if source.sounds.is_empty() {
        return Err(Trouble(if source.all == 0 { "failed:noSound" } else { "failed:sound.open" }.into()));
    }
    let most = (CLIP * f64::from(RATE)) as usize * 2;
    let mut old: Vec<f32> = vec![];
    source.read(0, clip_from(source.length), work, |sound| {
        old.extend(sound);
        Ok(old.len() < most)
    })?;
    old.truncate(most);
    if old.is_empty() {
        return Err(Trouble("failed:noSound".into()));
    }
    let (amount, gate) = options(data);
    let (mut cleaner, mut new) = (Cleaner::new(amount, gate), vec![]);
    cleaner.push(&old, &mut new);
    cleaner.finish(&mut new);
    Ok([old, new])
}

/// 现在的默认设备，开好了还没出声。
struct Voice {
    client: IAudioClient,
    into: IAudioRenderClient,
    room: u32,
}
impl Voice {
    fn new() -> windows::core::Result<Self> {
        let shape = WAVEFORMATEX { wFormatTag: WAVE_FORMAT_IEEE_FLOAT as u16, nChannels: 2, nSamplesPerSec: RATE, nAvgBytesPerSec: RATE * 8, nBlockAlign: 8, wBitsPerSample: 32, cbSize: 0 };
        // SAFETY: `shape` 活到叫完；设备要别的样子由系统换
        unsafe {
            let all: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let client: IAudioClient = all.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)?;
            client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 1_000_000, 0, &shape, None)?;
            Ok(Self { into: client.GetService()?, room: client.GetBufferSize()?, client })
        }
    }
    /// 空着的地方填满。
    fn fill(&self, player: &mut Player) -> windows::core::Result<()> {
        // SAFETY: 要了多少就写多少，再还回去
        unsafe {
            let count = self.room - self.client.GetCurrentPadding()?;
            if count > 0 {
                let to = self.into.GetBuffer(count)?;
                player.fill(std::slice::from_raw_parts_mut(to.cast(), count as usize * 2));
                self.into.ReleaseBuffer(count, 0)?;
            }
        }
        Ok(())
    }
}
/// 一小段反复放。工具中途说 `{which}` 就换着听：0 是原来的，1 是去噪的。
fn compare(data: &Value, work: &Work) -> Done {
    let _open = Open::new()?;
    let [old, new] = clip(data, work)?;
    let mut player = Player::new(old, new, usize::from(data["now"]["which"] != 0));
    let silent = |_| Trouble("gone:speaker".into());
    let mut ready = false;
    // 拔了耳机、换了默认设备，就在新的上接着放
    while !work.stopped() {
        let voice = Voice::new().map_err(silent)?;
        voice.fill(&mut player).map_err(silent)?;
        // SAFETY: 填好了才开始，走的时候停
        unsafe { voice.client.Start() }.map_err(silent)?;
        if !ready {
            work.say(json!({ "ready": true }));
            ready = true;
        }
        while !work.stopped() {
            for now in work.told() {
                if let Some(which) = now["which"].as_u64() {
                    player.which = usize::from(which != 0);
                }
            }
            if voice.fill(&mut player).is_err() {
                // 设备刚没的时候，新的可能还没排上
                thread::sleep(Duration::from_millis(150));
                break;
            }
            thread::sleep(Duration::from_millis(15));
        }
        // SAFETY: 见上
        _ = unsafe { voice.client.Stop() };
    }
    Ok(Value::Null)
}

pub const JOBS: &[Job] = &[once("media.clean", clean), stays("media.compare", compare)];

#[cfg(test)]
mod tests {
    use super::*;

    /// 不出声：读一段自己写的 WAV，去噪，再读回来。没装“媒体功能包”的机器上说做不了就行。
    #[test]
    fn cleans_a_recording_and_puts_it_beside() {
        let place = tool::Scratch::new("clean");
        let base = place.0.canonicalize().unwrap();
        let file = base.join("录音.wav");
        let sound: Vec<f32> = (0..RATE as usize * 4).map(|n| (n as f32 * 0.03).sin() * 0.2).collect();
        fs::write(&file, [&wav_head(sound.len() as u64 / 2).unwrap()[..], &to_24(&sound)].concat()).unwrap();
        let data = json!({ "path": file, "beside": file, "add": "（去噪）", "amount": 0, "roots": [base] });
        let done = match clean(&data, &crate::tests::idle()) {
            Err(trouble) => return assert_eq!(trouble.0, "unsupported:media.pack"),
            Ok(done) => done,
        };
        let made = PathBuf::from(done["path"].as_str().unwrap());
        assert!(made.ends_with("录音（去噪）.wav") && file.exists());
        assert_eq!(done["size"], 44 + sound.len() * 3);
        assert_eq!(fs::read_dir(&base).unwrap().count(), 2, "没留下写到一半的");
        // 停下：什么都不留
        let work = crate::tests::idle();
        work.stop();
        assert_eq!(clean(&data, &work), Err(stopped()));
        assert_eq!(fs::read_dir(&base).unwrap().count(), 2);
        fs::write(base.join("字.mp3"), "不是声音").unwrap();
        assert_eq!(clean(&json!({ "path": base.join("字.mp3"), "roots": [base] }), &crate::tests::idle()), Err(Trouble("failed:sound.open".into())));
    }
}
