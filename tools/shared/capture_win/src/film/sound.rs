//! 声音：录的时候和画面对齐、两路合成一路；剪的时候变速不变调；分开的两份存成 WAV。
//! 样本都是 48000 一秒、两个声道挨着放，-1 到 1。

use std::{collections::VecDeque, fs::File, io::{Read, Seek, SeekFrom, Write}, path::Path, sync::{Arc, Mutex}};

use tool::{Problem, Result};

use super::{cuts::Cuts, look::Loud};

pub const RATE: usize = 48000;

/// 录的时候的钟。画面和声音都照它算是录像里的第几秒。`host` 是系统的钟，秒。
#[derive(Clone, Debug, Default)]
pub struct Clock {
    began: Option<f64>,
    rests: Vec<(f64, f64)>,
}
impl Clock {
    pub fn begin(&mut self, host: f64) {
        self.began.get_or_insert(host);
    }
    pub fn paused(&self) -> bool {
        self.rests.last().is_some_and(|r| r.1 == f64::INFINITY)
    }
    pub fn rest(&mut self, on: bool, host: f64) {
        if on && !self.paused() { self.rests.push((host, f64::INFINITY)) } else if !on && self.paused() && let Some(last) = self.rests.last_mut() { last.1 = host }
    }
    /// 还没开始、正停着的时候没有。
    pub fn at(&self, host: f64) -> Option<f64> {
        let began = self.began.filter(|b| host >= *b)?;
        if self.rests.iter().any(|r| r.0 <= host && host < r.1) { return None }
        Some(host - began - self.rests.iter().filter(|r| r.1 <= host).map(|r| r.1 - r.0.max(began)).filter(|d| *d > 0.0).sum::<f64>())
    }
    /// 录了多久；停着时是停下那一刻。
    pub fn now(&self, host: f64) -> f64 {
        let host = if self.paused() { self.rests.last().map_or(host, |r| r.0) } else { host };
        let Some(began) = self.began.filter(|b| host > *b) else { return 0.0 };
        host - began - self.rests.iter().filter(|r| r.1 <= host).map(|r| r.1 - r.0.max(began)).filter(|d| *d > 0.0).sum::<f64>()
    }
}
/// 一路声音，写到了第几个样本。系统没声音时一块都不来，空的地方要自己补静音，不然后面全偏了。
#[derive(Default)]
pub struct Lane {
    /// 一共放进来多少个（两个声道算一个）。
    end: usize,
    held: VecDeque<f32>,
}
/// 差到多少才动手：再小的是时钟在抖。
const LOOSE: usize = RATE * 15 / 1000;
impl Lane {
    /// 一块声音，从录像的第 `at` 秒起。
    pub fn put(&mut self, at: f64, samples: &[f32]) {
        let start = (at * RATE as f64).round();
        let count = samples.len() / 2;
        // 开录以前的那截不要
        let skip = if start < 0.0 { (-start) as usize } else { 0 };
        if skip >= count { return }
        let start = start.max(0.0) as usize;
        if start > self.end + LOOSE { self.fill(start) }
        // 叠着太多的丢掉重复的那截
        let skip = skip + if start + LOOSE < self.end { (self.end - start).min(count - skip) } else { 0 };
        self.held.extend(&samples[skip * 2..count * 2]);
        self.end += count - skip;
    }
    /// 补静音，补到第几个。
    pub fn fill(&mut self, to: usize) {
        if to > self.end { self.held.extend(std::iter::repeat_n(0.0, (to - self.end) * 2)); self.end = to }
    }
    pub fn ready(&self) -> usize {
        self.held.len() / 2
    }
    pub fn take(&mut self, count: usize) -> Vec<f32> {
        self.held.drain(..(count * 2).min(self.held.len())).collect()
    }
}
/// 几路加在一起，太响的压在边上。
pub fn mix(all: &[(&[f32], f32)]) -> Vec<f32> {
    let long = all.iter().map(|a| a.0.len()).max().unwrap_or(0);
    (0..long).map(|n| all.iter().map(|(one, loud)| one.get(n).copied().unwrap_or(0.0) * loud).sum::<f32>().clamp(-1.0, 1.0)).collect()
}
/// 别的采样率、声道数换成 48000 两个声道。一块接一块地来，`rest` 记着上次停在两个样本中间的哪里。
pub struct Even {
    from: usize,
    channels: usize,
    rest: f64,
    last: [f32; 2],
}
impl Even {
    pub fn new(from: usize, channels: usize) -> Even {
        Even { from: from.max(1), channels: channels.max(1), rest: 0.0, last: [0.0; 2] }
    }
    pub fn feed(&mut self, samples: &[f32]) -> Vec<f32> {
        let frames: Vec<[f32; 2]> = samples.chunks_exact(self.channels).map(|f| if self.channels == 1 { [f[0]; 2] } else { [f[0], f[1]] }).collect();
        if self.from == RATE { return frames.into_flattened() }
        let step = self.from as f64 / RATE as f64;
        let mut out = vec![];
        // 0 是上一块的最后一个
        while self.rest < frames.len() as f64 {
            let n = self.rest as usize;
            let k = (self.rest - n as f64) as f32;
            let (a, b) = (if n == 0 { self.last } else { frames[n - 1] }, frames[n]);
            out.extend([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
            self.rest += step;
        }
        self.rest -= frames.len() as f64;
        if let Some(last) = frames.last() { self.last = *last }
        out
    }
}
/// 快放、慢放不变调：一小段一小段地接，每次在附近找最像的地方接上。
pub struct Stretch {
    speed: f64,
    input: Vec<f32>,
    /// `input` 的开头是原来的第几个。
    base: usize,
    /// 下一段该从原来的第几个取。
    next: f64,
    /// 上一段的后半截，等着和下一段叠起来。
    tail: Vec<f32>,
}
const HOP: usize = 480;
const SEEK: usize = 360;
impl Stretch {
    pub fn new(speed: f64) -> Stretch {
        Stretch { speed, input: vec![], base: 0, next: 0.0, tail: vec![] }
    }
    /// 放进来一些，拿走做好的。`last` 是后面没有了。
    pub fn feed(&mut self, samples: &[f32], last: bool) -> Vec<f32> {
        if self.speed == 1.0 { return samples.to_vec() }
        self.input.extend_from_slice(samples);
        if last { self.input.extend(std::iter::repeat_n(0.0, (HOP * 2 + SEEK * 2) * 2)) }
        let mut out = vec![];
        loop {
            let want = self.next as usize;
            // 前后各找一点，后面还要有完整的一段
            let low = want.saturating_sub(SEEK).max(self.base);
            if want + SEEK + HOP * 2 > self.base + self.input.len() / 2 { break }
            let at = if self.tail.is_empty() { want } else { (low..=want + SEEK).step_by(4).max_by(|a, b| self.alike(*a).total_cmp(&self.alike(*b))).unwrap_or(want) };
            let from = (at - self.base) * 2;
            for n in 0..HOP {
                let k = n as f32 / HOP as f32;
                for c in 0..2 { out.push(if self.tail.is_empty() { self.input[from + n * 2 + c] } else { self.tail[n * 2 + c] * (1.0 - k) + self.input[from + n * 2 + c] * k }) }
            }
            self.tail = self.input[from + HOP * 2..from + HOP * 4].to_vec();
            self.next += HOP as f64 * self.speed;
            // 用不着的放掉
            let keep = (self.next as usize).saturating_sub(SEEK).max(self.base);
            let gone = ((keep - self.base) * 2).min(self.input.len());
            self.input.drain(..gone);
            self.base += gone / 2;
        }
        out
    }
    /// 从 `at` 起的一段和上一段的尾巴有多像。隔几个比一次就够。
    fn alike(&self, at: usize) -> f32 {
        let from = (at - self.base) * 2;
        let (mut dot, mut own) = (0.0, 1e-6);
        for n in (0..HOP * 2).step_by(6) { let (a, b) = (self.tail[n], self.input[from + n]); dot += a * b; own += b * b }
        dot / own.sqrt()
    }
}
/// 一路声音，从哪读都行。
pub trait Voice {
    /// 从第 `at` 个起读 `count` 个，过了头是静音。
    fn read(&mut self, at: usize, count: usize) -> Result<Vec<f32>>;
}
/// 照留下的几段把声音拼好：各调各的大小，变速不变调。每段正好那么长，录多久都不会和画面错开。
pub struct Mixer<V> {
    voices: Vec<(String, V)>,
    loud: Arc<Mutex<Loud>>,
    cuts: Cuts,
    n: usize,
    /// 这一段读到了原来的第几个，还要做出多少个。
    at: usize,
    left: usize,
    stretch: Stretch,
    made: VecDeque<f32>,
}
impl<V: Voice> Mixer<V> {
    /// 从片子的第 `from` 秒起。
    pub fn new(voices: Vec<(String, V)>, loud: Arc<Mutex<Loud>>, cuts: Cuts, from: f64) -> Mixer<V> {
        let n = cuts.starts.iter().rposition(|s| *s <= from).unwrap_or(0);
        let mut one = Mixer { voices, loud, n, at: 0, left: 0, stretch: Stretch::new(1.0), made: VecDeque::new(), cuts };
        let at = one.cuts.source(from);
        one.part(at);
        one
    }
    fn part(&mut self, at: f64) {
        let p = self.cuts.parts[self.n];
        let place = |t: f64| (t * RATE as f64).round() as usize;
        // 按片子里的位置算长短，每段四舍五入的零头不会越攒越多
        let end = self.cuts.starts.get(self.n + 1).copied().unwrap_or(self.cuts.total);
        (self.at, self.left, self.stretch) = (place(at), place(end) - place(self.cuts.out(at.min(p.to - 1e-9))).min(place(end)), Stretch::new(p.speed));
        self.made.clear();
    }
    pub fn next(&mut self, count: usize) -> Result<Option<Vec<f32>>> {
        while self.left == 0 {
            self.n += 1;
            if self.n >= self.cuts.parts.len() { return Ok(None) }
            self.part(self.cuts.parts[self.n].from);
        }
        let count = count.min(self.left);
        while self.made.len() < count * 2 {
            let end = (self.cuts.parts[self.n].to * RATE as f64) as usize;
            let some = 4800.min(end.saturating_sub(self.at));
            let levels: Vec<f32> = { let loud = self.loud.lock().unwrap(); self.voices.iter().map(|v| loud.level(&v.0)).collect() };
            let read: Vec<(Vec<f32>, f32)> = self.voices.iter_mut().zip(levels).map(|(v, l)| Ok((v.1.read(self.at, some)?, l))).collect::<Result<_>>()?;
            let whole = if read.is_empty() { vec![0.0; some * 2] } else { mix(&read.iter().map(|(s, l)| (s.as_slice(), *l)).collect::<Vec<_>>()) };
            self.at += some;
            self.made.extend(self.stretch.feed(&whole, some == 0));
            // 原来的读完了，差的一点点补静音
            if some == 0 { let short = (count * 2).saturating_sub(self.made.len()); self.made.extend(std::iter::repeat_n(0.0, short)) }
        }
        self.left -= count;
        Ok(Some(self.made.drain(..count * 2).collect()))
    }
}
/// 每十分之一秒最响有多响，接着往后加。
pub fn peaks(samples: &[f32], from: usize, into: &mut [f32]) {
    let one = (RATE as f64 * super::cuts::BEAT) as usize;
    for (n, frame) in samples.chunks_exact(2).enumerate() {
        if let Some(peak) = into.get_mut((from + n) / one) { *peak = peak.max(((frame[0] + frame[1]) / 2.0).abs().min(1.0)) }
    }
}

/// 写 WAV，十六位两个声道。头上的长度最后才补，没补上的照文件有多大算，断电也读得出来。
pub struct WavOut(File, u64);
const HEAD: u64 = 44;
fn head(bytes: u32) -> Vec<u8> {
    let mut out = b"RIFF".to_vec();
    out.extend(bytes.saturating_add(36).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend([1, 0, 2, 0]);
    out.extend((RATE as u32).to_le_bytes());
    out.extend((RATE as u32 * 4).to_le_bytes());
    out.extend([4, 0, 16, 0]);
    out.extend(b"data");
    out.extend(bytes.to_le_bytes());
    out
}
impl WavOut {
    pub fn new(path: &Path) -> Result<WavOut> {
        let mut file = File::create(path)?;
        file.write_all(&head(0))?;
        Ok(WavOut(file, 0))
    }
    pub fn put(&mut self, samples: &[f32]) -> Result<()> {
        let data: Vec<u8> = samples.iter().flat_map(|s| ((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()).collect();
        self.1 += data.len() as u64;
        Ok(self.0.write_all(&data)?)
    }
    pub fn finish(mut self) -> Result<()> {
        self.0.seek(SeekFrom::Start(0))?;
        Ok(self.0.write_all(&head(u32::try_from(self.1).unwrap_or(u32::MAX - 36)))?)
    }
}
/// 读我们自己写的 WAV。
pub struct WavIn {
    file: File,
    /// 一共多少个样本（两个声道算一个）。
    pub count: usize,
}
impl WavIn {
    pub fn open(path: &Path) -> Result<WavIn> {
        let mut file = File::open(path)?;
        let mut start = [0; 44];
        let good = file.read_exact(&mut start).is_ok() && start[..4] == *b"RIFF" && start[36..40] == *b"data";
        if !good { return Err(Problem::new("声音那一份坏了", "The audio file is damaged")) }
        let count = (file.metadata()?.len().saturating_sub(HEAD) / 4) as usize;
        Ok(WavIn { file, count })
    }
    /// 从第 `at` 个起读 `count` 个，过了头是静音。
    pub fn read(&mut self, at: usize, count: usize) -> Result<Vec<f32>> {
        let mut out = vec![0.0; count * 2];
        let there = self.count.saturating_sub(at).min(count);
        let mut data = vec![0; there * 4];
        self.file.seek(SeekFrom::Start(HEAD + at as u64 * 4))?;
        self.file.read_exact(&mut data)?;
        for (to, two) in out.iter_mut().zip(data.chunks_exact(2)) { *to = f32::from(i16::from_le_bytes([two[0], two[1]])) / 32768.0 }
        Ok(out)
    }
}

/// 光标的图存成 base64，读回来。
pub fn unbase64(text: &str) -> Option<Vec<u8>> {
    let one = |c: u8| match c { b'A'..=b'Z' => Some(c - b'A'), b'a'..=b'z' => Some(c - b'a' + 26), b'0'..=b'9' => Some(c - b'0' + 52), b'+' => Some(62), b'/' => Some(63), _ => None };
    let all: Vec<u8> = text.bytes().filter(|c| *c != b'=').map(one).collect::<Option<_>>()?;
    Some(all.chunks(4).flat_map(|four| {
        let n = four.iter().fold(0u32, |n, v| n << 6 | u32::from(*v)) << (6 * (4 - four.len()));
        n.to_be_bytes()[1..four.len()].to_vec()
    }).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(hertz: f64, count: usize) -> Vec<f32> {
        (0..count).flat_map(|n| { let v = ((n as f64 / RATE as f64) * hertz * std::f64::consts::TAU).sin() as f32 * 0.5; [v, v] }).collect()
    }
    /// 某个频率有多响。
    fn strength(samples: &[f32], hertz: f64) -> f64 {
        let (mut a, mut b, mut n) = (0.0, 0.0, 0.0);
        for (at, frame) in samples.chunks_exact(2).enumerate() {
            let w = at as f64 / RATE as f64 * hertz * std::f64::consts::TAU;
            a += f64::from(frame[0]) * w.cos();
            b += f64::from(frame[0]) * w.sin();
            n += 1.0;
        }
        a.hypot(b) * 2.0 / n
    }

    #[test]
    fn the_clock_skips_pauses() {
        let mut clock = Clock::default();
        assert_eq!((clock.at(1.0), clock.now(1.0)), (None, 0.0));
        clock.rest(true, 98.0);
        clock.rest(false, 99.0);
        clock.begin(100.0);
        clock.rest(true, 102.0);
        assert_eq!((clock.at(101.5), clock.at(103.0), clock.now(104.0), clock.paused()), (Some(1.5), None, 2.0, true));
        clock.rest(false, 105.0);
        assert_eq!((clock.at(106.0), clock.now(108.0)), (Some(3.0), 5.0));
    }
    #[test]
    fn silence_fills_the_gaps() {
        let mut lane = Lane::default();
        lane.put(-0.005, &[1.0; 960]);
        assert_eq!(lane.ready(), 240, "开录以前的不要");
        // 差几毫秒是抖，接着放；差多了补静音
        lane.put(0.008, &[1.0; 480]);
        assert_eq!(lane.ready(), 480);
        lane.put(1.0, &[1.0; 480]);
        assert_eq!(lane.ready(), 48_240);
        assert_eq!(lane.take(48_240)[96_000..96_002], [1.0, 1.0]);
        lane.put(0.9, &[1.0; 960]);
        assert_eq!(lane.ready(), 0, "叠着的不重复放");
        lane.fill(50_000);
        assert_eq!(lane.ready(), 50_000 - 48_240);
        assert_eq!(mix(&[(&[0.9, 0.1], 1.0), (&[0.5], 2.0)]), [1.0, 0.1]);
    }
    #[test]
    fn other_rates_become_even() {
        let mono: Vec<f32> = (0..44_100).map(|n| ((n as f64 / 44_100.0) * 440.0 * std::f64::consts::TAU).sin() as f32 * 0.5).collect();
        let mut even = Even::new(44_100, 1);
        let out: Vec<f32> = mono.chunks(441).flat_map(|c| even.feed(c)).collect();
        assert!((out.len() / 2).abs_diff(48_000) < 3, "{}", out.len());
        assert!((strength(&out, 440.0) - 0.5).abs() < 0.02);
    }
    #[test]
    fn faster_keeps_the_pitch() {
        for speed in [0.5, 2.0, 4.0] {
            let mut stretch = Stretch::new(speed);
            let all = tone(440.0, RATE * 2);
            let mut out: Vec<f32> = all.chunks(9_600).flat_map(|c| stretch.feed(c, false)).collect();
            out.extend(stretch.feed(&[], true));
            let long = out.len() as f64 / 2.0 / RATE as f64;
            assert!((long - 2.0 / speed).abs() < 0.04, "{speed} 倍长 {long}");
            let middle = &out[9_600..out.len() - 9_600];
            assert!(strength(middle, 440.0) > 0.35 && strength(middle, 440.0 * speed) < 0.1, "{speed}: {}", strength(middle, 440.0));
        }
    }
    #[test]
    fn base64_goes_both_ways() {
        for text in ["", "a", "ab", "abc", "abcd"] { assert_eq!(unbase64(&tool::base64(text.as_bytes())).unwrap(), text.as_bytes()) }
        assert_eq!(unbase64("a b"), None);
    }
    /// 编的一路：每个样本就是它自己在第几秒，除以十。
    struct Ruler;
    impl Voice for Ruler {
        fn read(&mut self, at: usize, count: usize) -> Result<Vec<f32>> {
            Ok((at..at + count).flat_map(|n| [(n as f64 / RATE as f64 / 10.0) as f32; 2]).collect())
        }
    }
    #[test]
    fn mixed_sound_stays_with_the_picture() {
        let cuts = Cuts::new(&serde_json::json!([{ "from": 0.5, "to": 1.7, "speed": 1.0 }, { "from": 2.0, "to": 5.0, "speed": 2.0 }, { "from": 6.0, "to": 6.4, "speed": 0.5 }, { "from": 7.0, "to": 8.0, "speed": 1.0 }]), 8.0);
        for from in [0.0, 1.3, 3.0] {
            let mut mixer = Mixer::new(vec![("both".into(), Ruler)], Arc::default(), cuts.clone(), from);
            let mut all = vec![];
            while let Some(some) = mixer.next(1024).unwrap() { all.extend(some) }
            assert!((all.len() / 2).abs_diff(((cuts.total - from) * RATE as f64) as usize) < 4, "从 {from} 秒起长 {}", all.len() / 2);
            // 片子里每一刻听到的，和画面是录像里的同一刻
            let mut t = from + 0.05;
            while t < cuts.total - 0.05 {
                let heard = f64::from(all[((t - from) * RATE as f64) as usize * 2]) * 10.0;
                if cuts.starts.iter().all(|s| (s - t).abs() > 0.03) { assert!((heard - cuts.source(t)).abs() < 0.05, "从 {from} 秒起，第 {t} 秒听到 {heard}，画面是 {}", cuts.source(t)) }
                t += 0.1;
            }
        }
        let loud = Loud::of(&serde_json::json!({ "both": { "loud": 0.5 } }));
        let mut half = Mixer::new(vec![("both".into(), Ruler)], Arc::new(Mutex::new(loud)), cuts, 0.0);
        assert!((half.next(10).unwrap().unwrap()[0] - 0.025).abs() < 0.001);
    }
    #[test]
    fn wav_survives_a_crash() {
        let room = tool::Scratch::new("wav");
        let file = room.0.join("a.wav");
        let mut out = WavOut::new(&file).unwrap();
        out.put(&tone(440.0, 1000)).unwrap();
        drop(out); // 没有收尾
        let mut back = WavIn::open(&file).unwrap();
        assert_eq!(back.count, 1000);
        let some = back.read(990, 20).unwrap();
        assert!((some[0] - tone(440.0, 1000)[1980]).abs() < 0.001 && some[20..] == [0.0; 20]);
        assert!(back.read(5000, 2).unwrap() == [0.0; 4]);
        let mut loud = vec![0.0; 3];
        peaks(&tone(440.0, 4800), 4800, &mut loud);
        assert!(loud[0] == 0.0 && loud[1] > 0.4 && loud[2] == 0.0);
    }
}
