//! 录音写成的文件：几路各写各的原始声音，边录边进硬盘，停的时候再压。断电、崩了，已经录的都在，见 `recover`。
//! `info.json` 和 `0.pcm` 这些和 `app/senses/Recording.swift` 写的一样。怎么压由别处给，这里不碰系统，Mac 上也能跑它的测试。
#![cfg_attr(not(windows), allow(dead_code))]

use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, MutexGuard},
    time::Duration,
};

use serde::{Deserialize, Serialize};

use super::sound_rules::decibels;
use crate::Trouble;

pub const RATE: u32 = 48_000;

/// 太响就压圆，不破音。
fn round_off(x: f32) -> f32 {
    if x.abs() > 0.9 { x.signum() * (0.9 + 0.1 * ((x.abs() - 0.9) * 10.0).tanh()) } else { x }
}

/// 一条轨。一个应用开了几份时，几份各记各的录到哪，叠在一起。
pub struct Track {
    pub name: String,
    pub channels: usize,
    file: File,
    /// 文件里已经有多少。
    frames: u64,
    ends: HashMap<u32, u64>,
    top: f32,
}
impl Track {
    pub fn new(folder: &Path, n: usize, name: &str, channels: usize) -> io::Result<Self> {
        let file = File::options().read(true).write(true).create(true).truncate(true).open(folder.join(format!("{n}.pcm")))?;
        Ok(Self { name: name.into(), channels, file, frames: 0, ends: HashMap::new(), top: 0.0 })
    }
    /// `source` 是哪一份，`at` 是这一块该在录音里的第几秒。
    pub fn put(&mut self, source: u32, samples: &[f32], at: f64) -> io::Result<()> {
        if at < -0.05 {
            return Ok(());
        }
        let count = (samples.len() / self.channels) as u64;
        let mut start = self.ends.get(&source).copied().unwrap_or(0);
        // 中间断过就空出来，几条轨才对得齐
        let due = (at.max(0.0) * f64::from(RATE)) as u64;
        if due > start + 4800 {
            start = due;
        }
        let whole: Vec<i16> = samples[..count as usize * self.channels].iter().map(|x| (x * 32768.0).clamp(-32768.0, 32767.0) as i16).collect();
        self.top = whole.iter().fold(self.top, |top, x| top.max(f32::from(*x).abs() / 32768.0));
        self.write(start, whole)?;
        self.ends.insert(source, start + count);
        Ok(())
    }
    fn write(&mut self, start: u64, mut samples: Vec<i16>) -> io::Result<()> {
        self.silence(start)?;
        // 别的那份已经写过的，叠上去
        let shared = (((self.frames - start) as usize) * self.channels).min(samples.len());
        let place = start * self.channels as u64 * 2;
        if shared > 0 {
            let mut old = vec![0; shared * 2];
            self.file.seek(SeekFrom::Start(place))?;
            self.file.read_exact(&mut old)?;
            for (new, old) in samples.iter_mut().zip(old.chunks_exact(2)) {
                *new = new.saturating_add(i16::from_le_bytes([old[0], old[1]]));
            }
        }
        self.file.seek(SeekFrom::Start(place))?;
        self.file.write_all(&samples.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>())?;
        self.frames = self.frames.max(start + (samples.len() / self.channels) as u64);
        Ok(())
    }
    /// 空着的补到 `to`。
    fn silence(&mut self, to: u64) -> io::Result<()> {
        let mut left = to.saturating_sub(self.frames) as usize * self.channels * 2;
        if left == 0 {
            return Ok(());
        }
        self.file.seek(SeekFrom::Start(self.frames * self.channels as u64 * 2))?;
        let none = vec![0; left.min(1 << 20)];
        while left > 0 {
            let part = left.min(none.len());
            self.file.write_all(&none[..part])?;
            left -= part;
        }
        self.frames = to;
        Ok(())
    }
    /// 上次问到现在有多响，分贝，最小 -60。
    pub fn level(&mut self) -> f64 {
        decibels(std::mem::take(&mut self.top), -60.0)
    }
    pub fn close(mut self, end: f64) -> io::Result<()> {
        self.silence((end.max(0.0) * f64::from(RATE)) as u64)
    }
}

/// 名字都在开始录时定好，找回时才写得出来。`run` 是哪个程序在录：编号会给别的程序重用，加上启动时间才认得准。
#[derive(Serialize, Deserialize)]
pub struct Raw {
    pub names: Vec<String>,
    pub channels: Vec<usize>,
    pub split: bool,
    pub title: String,
    pub mixed: String,
    pub pid: u32,
    pub run: String,
}
impl Raw {
    fn load(folder: &Path) -> Result<Self, Trouble> {
        Ok(serde_json::from_slice(&fs::read(folder.join("info.json"))?)?)
    }
    /// 先写到旁边再改名，不会留下半个。
    pub fn save(&self, folder: &Path) -> Result<(), Trouble> {
        let part = folder.join("info.part");
        fs::write(&part, serde_json::to_vec(self)?)?;
        Ok(fs::rename(part, folder.join("info.json"))?)
    }
}

/// 这个程序正在录、正在压的。放掉就不占了。
pub struct Busy(String);
static BUSY: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);
fn busy() -> MutexGuard<'static, HashSet<String>> {
    BUSY.lock().unwrap_or_else(|e| e.into_inner())
}
impl Busy {
    pub fn take(folder: &Path) -> Option<Self> {
        let name = folder.file_name()?.to_string_lossy().into_owned();
        // 分两句：没占到时不能先建一个再丢，丢的时候会放掉别人占的，还会等自己手里的锁
        let first = busy().insert(name.clone());
        first.then(|| Self(name))
    }
}
impl Drop for Busy {
    fn drop(&mut self) {
        busy().remove(&self.0);
    }
}

fn unused(path: PathBuf) -> PathBuf {
    if !path.exists() {
        return path;
    }
    let end = path.extension().filter(|end| *end == "m4a").map_or("", |_| ".m4a");
    let whole = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let base = whole.strip_suffix(end).unwrap_or(&whole);
    (2..).map(|n| path.with_file_name(format!("{base} {n}{end}"))).find(|path| !path.exists()).unwrap_or(path)
}
/// 名字里不能有的换掉。Windows 上还有几个名字留给了设备。
pub fn plain_name(text: &str) -> String {
    let made: String = text.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '-' } else { c }).collect();
    let made: String = made.trim_matches(['.', ' ']).chars().take(100).collect();
    let made = made.trim_end_matches(['.', ' ']);
    let stem = made.split('.').next().unwrap_or_default().trim_end().to_uppercase();
    let device = ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str()) || (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.chars().count() == 4 && stem.ends_with(|c: char| c.is_ascii_digit());
    if made.is_empty() { "Audio".into() } else if device { format!("_{made}") } else { made.into() }
}
/// 杀毒软件常常刚好在看新文件，等它一下。
fn rename(from: &Path, to: &Path) -> io::Result<()> {
    for _ in 0..10 {
        match fs::rename(from, to) {
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied => std::thread::sleep(Duration::from_millis(100)),
            done => return done,
        }
    }
    fs::rename(from, to)
}

/// 从第几个起、要几个，给左右左右排着的。
pub type Samples<'a> = &'a mut dyn FnMut(usize, usize) -> io::Result<Vec<f32>>;
/// 压成一个文件：写到哪、一共多少、做到哪了、去哪拿声音。
pub type Encode<'a> = &'a dyn Fn(&Path, usize, &mut dyn FnMut(f64), Samples) -> Result<(), Trouble>;

struct Tape {
    file: File,
    channels: usize,
    frames: usize,
}
impl Tape {
    fn open(folder: &Path, n: usize, channels: usize) -> io::Result<Self> {
        let file = File::open(folder.join(format!("{n}.pcm")))?;
        let channels = channels.max(1);
        let frames = file.metadata()?.len() as usize / 2 / channels;
        Ok(Self { file, channels, frames })
    }
    fn read(&mut self, from: usize, count: usize) -> io::Result<Vec<f32>> {
        let mut out = vec![0.0; count * 2];
        let have = count.min(self.frames.saturating_sub(from));
        if have > 0 {
            let mut raw = vec![0; have * self.channels * 2];
            self.file.seek(SeekFrom::Start((from * self.channels * 2) as u64))?;
            self.file.read_exact(&mut raw)?;
            for (pair, frame) in out.chunks_exact_mut(2).zip(raw.chunks_exact(self.channels * 2)) {
                for (c, x) in pair.iter_mut().enumerate() {
                    let at = c.min(self.channels - 1) * 2;
                    *x = f32::from(i16::from_le_bytes([frame[at], frame[at + 1]])) / 32768.0;
                }
            }
        }
        Ok(out)
    }
}

/// 录好的一堆原始声音变成 `place` 里的文件。分轨时一条一个，外加合在一起的，放一个文件夹。
/// 先在临时文件夹里做完再改名：压到一半断了，留下的不是半个文件，下次从头压。
pub fn finish(folder: &Path, place: &Path, encode: Encode, progress: &mut dyn FnMut(f64)) -> Result<Vec<String>, Trouble> {
    static NAMING: Mutex<()> = Mutex::new(());
    let info = Raw::load(folder)?;
    let mut tapes = info.channels.iter().enumerate().map(|(n, channels)| Tape::open(folder, n, *channels)).collect::<io::Result<Vec<_>>>()?;
    let most = tapes.iter().map(|tape| tape.frames).max().unwrap_or(0);
    if most == 0 {
        drop(tapes);
        _ = fs::remove_dir_all(folder);
        return Ok(vec![]);
    }
    fs::create_dir_all(place)?;
    let draft = place.join(format!(".atlas-{}", folder.file_name().unwrap_or_default().to_string_lossy()));
    _ = fs::remove_dir_all(&draft);
    fs::create_dir_all(&draft)?;
    let mut make = || -> Result<Vec<String>, Trouble> {
        let split = info.split && tapes.len() > 1;
        let parts = if split { tapes.len() + 1 } else { 1 } as f64;
        let all = draft.join(plain_name(if split { &info.mixed } else { "mixed" }) + ".m4a");
        encode(&all, most, &mut |at| progress(at / parts), &mut |from, count| {
            let mut out = vec![0.0; count * 2];
            for tape in &mut tapes {
                tape.read(from, count)?.iter().zip(&mut out).for_each(|(x, sum)| *sum += x);
            }
            Ok(out.into_iter().map(round_off).collect())
        })?;
        let title = plain_name(&info.title);
        let text = |path: PathBuf| path.to_string_lossy().into_owned();
        if !split {
            let _one = NAMING.lock().unwrap_or_else(|e| e.into_inner());
            let home = unused(place.join(title + ".m4a"));
            rename(&all, &home)?;
            return Ok(vec![text(home)]);
        }
        let mut names = vec![all];
        for (n, tape) in tapes.iter_mut().enumerate() {
            let name = info.names.get(n).map_or("", String::as_str);
            let file = unused(draft.join(plain_name(name) + ".m4a"));
            encode(&file, most, &mut |at| progress(((n + 1) as f64 + at) / parts), &mut |from, count| tape.read(from, count))?;
            names.push(file);
        }
        let _one = NAMING.lock().unwrap_or_else(|e| e.into_inner());
        let home = unused(place.join(title));
        rename(&draft, &home)?;
        Ok(names.iter().filter_map(|path| path.file_name()).map(|name| text(home.join(name))).collect())
    };
    let made = make();
    _ = fs::remove_dir_all(&draft);
    let made = made?;
    // 文件都放好了才删原始的；开着的删不掉，先放手
    drop(tapes);
    fs::remove_dir_all(folder)?;
    Ok(made)
}

/// 上次没录完的：程序没了，原始声音还在。正在录的不动；`alive` 是别的程序还在不在。
pub fn recover(home: &Path, place: &Path, alive: &dyn Fn(u32, &str) -> bool, encode: Encode) -> Result<Vec<String>, Trouble> {
    let (mut made, mut problem) = (vec![], None);
    for folder in fs::read_dir(home).into_iter().flatten().flatten().map(|item| item.path()) {
        if !folder.file_name().is_some_and(|name| name.to_string_lossy().starts_with("recording-")) {
            continue;
        }
        let Ok(info) = Raw::load(&folder) else { continue };
        if info.pid != std::process::id() && alive(info.pid, &info.run) {
            continue;
        }
        let Some(_busy) = Busy::take(&folder) else { continue };
        match finish(&folder, place, encode, &mut |_| ()) {
            Ok(files) => made.extend(files),
            Err(trouble) => problem = Some(trouble),
        }
    }
    // 有一份压不成，别的照样给；一份都没有才说
    match problem {
        Some(trouble) if made.is_empty() => Err(trouble),
        _ => Ok(made),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 假的压法：把听到的原样写下来。
    fn plain(path: &Path, frames: usize, step: &mut dyn FnMut(f64), samples: Samples) -> Result<(), Trouble> {
        let mut out = vec![];
        let mut at = 0;
        while at < frames {
            let count = 1000.min(frames - at);
            out.extend(samples(at, count)?.iter().flat_map(|x| x.to_le_bytes()));
            at += count;
            step(at as f64 / frames as f64);
        }
        Ok(fs::write(path, out)?)
    }
    fn heard(path: &str) -> Vec<f32> {
        fs::read(path).unwrap().chunks_exact(4).map(|x| f32::from_le_bytes(x.try_into().unwrap())).collect()
    }
    fn raw(names: &[&str], channels: &[usize], split: bool) -> Raw {
        Raw { names: names.iter().map(|n| (*n).to_owned()).collect(), channels: channels.to_vec(), split, title: "会议 1:2".into(), mixed: "合在一起".into(), pid: 1, run: "x".into() }
    }

    #[test]
    fn keeps_tracks_in_step() {
        let (_place, base) = crate::tests::scratch("tape-step");
        let mut one = Track::new(&base, 0, "a", 1).unwrap();
        one.put(1, &[0.5; 480], -1.0).unwrap();
        assert_eq!(one.level(), -60.0, "开始以前的不要");
        one.put(1, &[0.5; 480], 0.0).unwrap();
        assert!((one.level() + 6.02).abs() < 0.01);
        assert_eq!(one.level(), -60.0);
        // 差一点点不管，断久了补空白
        one.put(1, &[0.5; 480], 0.05).unwrap();
        one.put(1, &[0.25; 480], 1.0).unwrap();
        // 另一份叠上去
        one.put(2, &[0.25; 960], 1.0).unwrap();
        one.close(2.0).unwrap();
        let mut tape = Tape::open(&base, 0, 1).unwrap();
        assert_eq!(tape.frames, 96_000);
        let mut at = |n| tape.read(n, 1).unwrap()[0];
        assert_eq!([at(0), at(959), at(960), at(47_999), at(48_000), at(48_479), at(48_480), at(48_960)], [0.5, 0.5, 0.0, 0.0, 0.5, 0.5, 0.25, 0.0]);
        assert_eq!(tape.read(95_999, 3).unwrap(), [0.0; 6], "过了头是空的");
    }

    #[test]
    fn makes_one_file_or_a_folder() {
        let (_place, base) = crate::tests::scratch("tape-finish");
        let to = base.join("out");
        let record = |split| {
            let folder = base.join("recording-1");
            fs::create_dir_all(&folder).unwrap();
            let mut mic = Track::new(&folder, 0, "我", 1).unwrap();
            mic.put(1, &[0.25; 4800], 0.0).unwrap();
            let mut app = Track::new(&folder, 1, "我", 2).unwrap();
            app.put(2, &[0.5, -0.25].repeat(2400), 0.0).unwrap();
            raw(&["我", "我"], &[1, 2], split).save(&folder).unwrap();
            let mut steps = vec![];
            let made = finish(&folder, &to, &plain, &mut |at| steps.push(at)).unwrap();
            assert!(!folder.exists() && steps.is_sorted() && steps.last() == Some(&1.0));
            made
        };
        let one = record(false);
        assert_eq!(one, [to.join("会议 1-2.m4a").to_string_lossy()]);
        let sound = heard(&one[0]);
        assert_eq!((sound.len(), &sound[..2], &sound[sound.len() - 2..]), (9600, &[0.75, 0.0][..], &[0.25, 0.25][..]));
        assert_eq!(record(false), [to.join("会议 1-2 2.m4a").to_string_lossy()]);
        let home = to.join("会议 1-2");
        assert_eq!(record(true), ["合在一起.m4a", "我.m4a", "我 2.m4a"].map(|name| home.join(name).to_string_lossy().into_owned()));
        assert_eq!(heard(&home.join("我 2.m4a").to_string_lossy())[..2], [0.5, -0.25]);
        assert_eq!(fs::read_dir(&to).unwrap().count(), 3, "没有留下临时的");
    }

    #[test]
    fn brings_back_what_was_cut_off() {
        let (_place, base) = crate::tests::scratch("tape-recover");
        let to = base.join("out");
        let leave = |name: &str, pid: u32, bytes: usize| {
            let folder = base.join(name);
            fs::create_dir_all(&folder).unwrap();
            // 断在半个采样上也不要紧
            fs::write(folder.join("0.pcm"), vec![1; bytes]).unwrap();
            Raw { pid, ..raw(&["a"], &[2], false) }.save(&folder).unwrap();
            folder
        };
        let (dead, live, empty, mine) = (leave("recording-a", 1, 4003), leave("recording-b", 2, 4000), leave("recording-c", 1, 0), leave("recording-d", 1, 4000));
        let held = Busy::take(&mine).unwrap();
        fs::create_dir_all(base.join("recording-e")).unwrap();
        let alive = |pid: u32, run: &str| pid == 2 && run == "x";
        let made = recover(&base, &to, &alive, &plain).unwrap();
        assert_eq!((made.len(), heard(&made[0]).len()), (1, 2000));
        assert_eq!([&dead, &live, &empty, &mine].map(|folder| folder.exists()), [false, true, false, true]);
        drop(held);
        // 压不成就留着，下次再来
        let refuse = |_: &Path, _: usize, _: &mut dyn FnMut(f64), _: Samples| Err(Trouble("limit:disk".into()));
        assert_eq!(recover(&base, &to, &alive, &refuse), Err(Trouble("limit:disk".into())));
        assert!(mine.exists() && !to.join(".atlas-recording-d").exists());
        assert_eq!(recover(&base, &to, &alive, &plain).unwrap().len(), 1);
        assert_eq!(recover(&base.join("none"), &to, &alive, &plain).unwrap(), Vec::<String>::new());
    }

    #[test]
    fn names_files_safely() {
        assert_eq!(["a/b\\c:d", " .x. ", "", "con", "COM1.txt", "commit", "录音 2026"].map(plain_name), ["a-b-c-d", "x", "Audio", "_con", "_COM1.txt", "commit", "录音 2026"]);
        assert!(round_off(5.0) <= 1.0 && round_off(-5.0) >= -1.0 && round_off(0.5) == 0.5);
    }
}
