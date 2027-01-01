//! 把声音变成模型要的样子：换成每秒 16000 个、几份叠成一份、算成 80 段的频谱。
//! 频谱的算法照 Kaldi 的 fbank，和训练时用的一样（参数照 sherpa-onnx 的 `features.h`，Apache-2.0），差一点都会认不准。

use std::{
    collections::{HashMap, VecDeque},
    f32::consts::PI,
};

/// 模型听的声音每秒多少个。
pub const RATE: u32 = 16_000;

/// 换每秒多少个。一块一块给，接得上。
pub struct Resampler {
    /// 每出 `phases.len()` 个，往前走 `step` 个。
    step: usize,
    phases: Vec<Vec<f32>>,
    half: usize,
    past: Vec<f32>,
    /// 下一个要出的，在 `past` 里的哪、是第几种。
    at: usize,
    phase: usize,
}
impl Resampler {
    pub fn new(from: u32) -> Self {
        let from = from.max(1);
        let (mut a, mut b) = (from, RATE);
        while b > 0 {
            (a, b) = (b, a % b);
        }
        let (step, many) = ((from / a) as usize, (RATE / a) as usize);
        // 变少的时候，新的装不下的高音先滤掉，不然会变成杂音
        let wide = (from as f32 / RATE as f32).max(1.0);
        let (cut, half) = (0.95 / wide, (16.0 * wide).ceil() as usize);
        let phases = (0..many).map(|phase| {
            let shift = phase as f32 / many as f32;
            let all: Vec<f32> = (0..half * 2).map(|n| {
                let x = n as f32 - (half as f32 - 1.0) - shift;
                let sinc = if x == 0.0 { 1.0 } else { (PI * x * cut).sin() / (PI * x * cut) };
                sinc * (0.5 + 0.5 * (PI * x / half as f32).cos()).max(0.0)
            }).collect();
            let whole: f32 = all.iter().sum();
            all.into_iter().map(|x| x / whole).collect()
        }).collect();
        Self { step, phases, half, past: vec![0.0; half - 1], at: 0, phase: 0 }
    }
    pub fn put(&mut self, samples: &[f32]) -> Vec<f32> {
        if self.step == 1 && self.phases.len() == 1 {
            return samples.to_vec();
        }
        self.past.extend_from_slice(samples);
        let mut out = Vec::with_capacity(samples.len() * self.phases.len() / self.step + 1);
        while let Some(part) = self.past.get(self.at..self.at + self.half * 2) {
            out.push(part.iter().zip(&self.phases[self.phase]).map(|(x, k)| x * k).sum());
            self.phase += self.step;
            self.at += self.phase / self.phases.len();
            self.phase %= self.phases.len();
        }
        let used = self.at.min(self.past.len());
        self.past.drain(..used);
        self.at -= used;
        out
    }
}
/// 几个声道合成一个。
pub fn mono(samples: &[f32], channels: usize) -> Vec<f32> {
    if channels < 2 { samples.to_vec() } else { samples.chunks_exact(channels).map(|all| all.iter().sum::<f32>() / channels as f32).collect() }
}

/// 一个应用可能开了几份声音，照各自的时间叠成一份。没有声音的时候给的是安静，时间不会断。
pub struct Blend {
    from: u32,
    /// 每一份：换到 16000 的，和写到第几个了。
    ways: HashMap<u32, (Resampler, i64)>,
    waiting: VecDeque<f32>,
    /// `waiting` 的头一个是第几个，从钟的 0 秒数起。
    start: i64,
}
impl Blend {
    /// 晚到这么久的还赶得上。
    pub const LATE: f64 = 0.15;
    /// `from` 是给的声音每秒多少个，`now` 是现在几秒。
    pub fn new(from: u32, now: f64) -> Self {
        Self { from, ways: HashMap::new(), waiting: VecDeque::new(), start: (now * f64::from(RATE)) as i64 }
    }
    /// 一块，单声道，`at` 是它从第几秒开始。
    pub fn put(&mut self, source: u32, samples: &[f32], at: f64) {
        let due = (at * f64::from(RATE)) as i64;
        let (way, end) = self.ways.entry(source).or_insert_with(|| (Resampler::new(self.from), due));
        let made = way.put(samples);
        // 差一点点的当作接着，不然拼接处会有杂音
        if (due - *end).abs() > i64::from(RATE) / 20 {
            *end = due;
        }
        let first = *end;
        *end += made.len() as i64;
        for (n, x) in (first..).zip(made) {
            let Ok(place) = usize::try_from(n - self.start) else { continue };
            // 时间乱写的不理，别把内存撑大
            if place > RATE as usize * 10 {
                break;
            }
            if place >= self.waiting.len() {
                self.waiting.resize(place + 1, 0.0);
            }
            self.waiting[place] += x;
        }
    }
    /// 拿走到现在为止的，和它从第几秒开始。
    pub fn take(&mut self, now: f64) -> (f64, Vec<f32>) {
        let at = self.start as f64 / f64::from(RATE);
        // 电脑睡过一觉的，中间不补
        if now - at > 5.0 {
            self.start = ((now - Self::LATE) * f64::from(RATE)) as i64;
            self.waiting.clear();
            return (now - Self::LATE, vec![]);
        }
        let count = (((now - Self::LATE) * f64::from(RATE)) as i64 - self.start).max(0) as usize;
        let mut out: Vec<f32> = self.waiting.drain(..count.min(self.waiting.len())).collect();
        out.resize(count, 0.0);
        self.start += count as i64;
        (at, out)
    }
}

/// 识别只知道“听到的第几秒”，中间断过、暂停过就和钟对不上。这里记着每一段从几点开始。和 `senses/Listening.swift` 的一样。
#[derive(Default)]
pub struct HeardClock {
    marks: Vec<(f64, f64)>,
    heard: f64,
}
impl HeardClock {
    /// 又听了一块，`at` 是它从几点开始。
    pub fn add(&mut self, seconds: f64, at: f64) {
        if self.marks.is_empty() || (at - self.at(self.heard)).abs() > 0.3 {
            self.marks.push((self.heard, at));
        }
        self.heard += seconds;
    }
    pub fn at(&self, second: f64) -> f64 {
        self.marks.iter().rev().find(|mark| mark.0 <= second + 0.01).or(self.marks.first()).map_or(0.0, |(heard, at)| at + second - heard)
    }
}

/// 一截 25 毫秒，每次往前 10 毫秒。
const FRAME: usize = 400;
const SHIFT: usize = 160;
const FFT: usize = 512;
pub const BINS: usize = 80;

/// 边听边算频谱。
pub struct Fbank {
    wave: Vec<f32>,
    /// `wave` 的头一个是第几个。
    start: usize,
    frame: usize,
    window: Vec<f32>,
    /// 每一段从第几格起、各占多少。
    bins: Vec<(usize, Vec<f32>)>,
    turns: Vec<(f32, f32)>,
}
impl Fbank {
    pub fn new() -> Self {
        let window = (0..FRAME).map(|n| (0.5 - 0.5 * (2.0 * PI * n as f32 / (FRAME - 1) as f32).cos()).powf(0.85)).collect();
        let mel = |hertz: f32| 1127.0 * (1.0 + hertz / 700.0).ln();
        let (low, high) = (mel(20.0), mel(RATE as f32 / 2.0 - 400.0));
        let wide = (high - low) / (BINS + 1) as f32;
        let bins = (0..BINS).map(|bin| {
            let left = low + bin as f32 * wide;
            let weight = |n: usize| {
                let x = (mel(n as f32 * RATE as f32 / FFT as f32) - left) / wide;
                if x <= 1.0 { x } else { 2.0 - x }
            };
            let first = (0..FFT / 2).find(|n| weight(*n) > 0.0).unwrap_or(0);
            (first, (first..FFT / 2).map(weight).take_while(|w| *w > 0.0).collect())
        }).collect();
        let turns = (0..FFT / 2).map(|n| (2.0 * PI * n as f32 / FFT as f32).sin_cos()).map(|(s, c)| (c, -s)).collect();
        Self { wave: vec![], start: 0, frame: 0, window, bins, turns }
    }
    /// 又来一块，给出算好的几截，接在 `out` 后面。
    pub fn put(&mut self, samples: &[f32], out: &mut Vec<f32>) {
        self.wave.extend_from_slice(samples);
        // 第一截的中间在 5 毫秒处，前面不够的用倒影补
        while self.frame * SHIFT + SHIFT / 2 + FRAME / 2 <= self.start + self.wave.len() {
            let first = (self.frame * SHIFT + SHIFT / 2) as isize - (FRAME / 2) as isize;
            let own: Vec<f32> = (first..first + FRAME as isize).map(|n| self.wave[(if n < 0 { -n - 1 } else { n }) as usize - self.start]).collect();
            self.compute(own, out);
            self.frame += 1;
        }
        let used = (self.frame * SHIFT + SHIFT / 2).saturating_sub(FRAME / 2).saturating_sub(self.start).min(self.wave.len());
        // 头几截还要照倒影，先不丢
        if self.frame > 2 {
            self.wave.drain(..used);
            self.start += used;
        }
    }
    fn compute(&self, mut own: Vec<f32>, out: &mut Vec<f32>) {
        let middle = own.iter().sum::<f32>() / FRAME as f32;
        own.iter_mut().for_each(|x| *x -= middle);
        for n in (1..FRAME).rev() {
            own[n] -= 0.97 * own[n - 1];
        }
        own[0] -= 0.97 * own[0];
        let mut all: Vec<(f32, f32)> = own.iter().zip(&self.window).map(|(x, w)| (x * w, 0.0)).collect();
        all.resize(FFT, (0.0, 0.0));
        fft(&mut all, &self.turns);
        for (first, weights) in &self.bins {
            let energy: f32 = all[*first..].iter().zip(weights).map(|((re, im), w)| (re * re + im * im) * w).sum();
            out.push(energy.max(f32::EPSILON).ln());
        }
    }
}
/// 平常的快速傅里叶变换，长度是 2 的几次方。
fn fft(all: &mut [(f32, f32)], turns: &[(f32, f32)]) {
    let count = all.len();
    let bits = count.trailing_zeros();
    for n in 0..count {
        let other = n.reverse_bits() >> (usize::BITS - bits);
        if other > n {
            all.swap(n, other);
        }
    }
    let mut size = 2;
    while size <= count {
        for part in all.chunks_exact_mut(size) {
            let (left, right) = part.split_at_mut(size / 2);
            for (n, (a, b)) in left.iter_mut().zip(right).enumerate() {
                let (c, s) = turns[n * (count / size)];
                let turned = (b.0 * c - b.1 * s, b.0 * s + b.1 * c);
                (*a, *b) = ((a.0 + turned.0, a.1 + turned.1), (a.0 - turned.0, a.1 - turned.1));
            }
        }
        size *= 2;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, hertz: f32, seconds: f32) -> Vec<f32> {
        (0..(rate as f32 * seconds) as usize).map(|n| (2.0 * PI * hertz * n as f32 / rate as f32).sin() * 0.5).collect()
    }
    fn loud(all: &[f32]) -> f32 {
        (all.iter().map(|x| x * x).sum::<f32>() / all.len().max(1) as f32).sqrt()
    }

    #[test]
    fn changes_the_rate() {
        for from in [48_000, 44_100, 22_050, 8_000] {
            let mut way = Resampler::new(from);
            // 一小块一小块给，和一次给完一样
            let made: Vec<f32> = tone(from, 440.0, 1.0).chunks(441).flat_map(|part| way.put(part)).collect();
            assert!((made.len() as i32 - 16_000).abs() < 40, "{from}: {}", made.len());
            let wanted = tone(RATE, 440.0, 1.0);
            let off = made[200..15_000].iter().zip(&wanted[200..]).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
            assert!(off < 0.01, "{from}: {off}");
        }
        // 装不下的高音滤掉了，没有变成别的音
        assert!(loud(&Resampler::new(48_000).put(&tone(48_000, 11_000.0, 1.0))) < 0.005);
        assert_eq!(Resampler::new(RATE).put(&[0.1, 0.2]), [0.1, 0.2]);
        assert_eq!(mono(&[1.0, 0.0, 0.5, 0.5], 2), [0.5, 0.5]);
    }

    #[test]
    fn lays_sources_over_each_other() {
        let mut all = Blend::new(RATE, 10.0);
        all.put(1, &[0.25; 1600], 10.0);
        all.put(2, &[0.5; 1600], 10.05);
        all.put(1, &[0.25; 1600], 10.101); // 差一毫秒，接着放
        let (at, made) = all.take(10.4);
        assert_eq!((at, made.len()), (10.0, 4000));
        assert_eq!([made[0], made[799], made[800], made[1601], made[2399], made[2400], made[3199], made[3200]], [0.25, 0.25, 0.75, 0.75, 0.75, 0.25, 0.25, 0.0]);
        // 什么都没来，给的是安静；太晚到的不要
        all.put(1, &[1.0; 160], 10.0);
        let (at, made) = all.take(10.5);
        assert!((at - 10.25).abs() < 1e-6 && made.len() == 1600 && made.iter().all(|x| *x == 0.0));
        // 睡了一觉
        let (at, made) = all.take(100.0);
        assert!((at - 99.85).abs() < 1e-6 && made.is_empty());
    }

    #[test]
    fn keeps_the_time_of_day() {
        let mut clock = HeardClock::default();
        assert_eq!(clock.at(1.0), 0.0);
        clock.add(1.0, 100.0);
        clock.add(1.0, 101.05);
        clock.add(1.0, 200.0);
        assert_eq!((clock.at(0.5), clock.at(1.5), clock.at(2.5)), (100.5, 101.5, 200.5));
    }

    /// 一个纯音只有它那一段响，是哪一段照 Kaldi 的公式算。
    #[test]
    fn hears_a_tone_in_its_own_band() {
        let (mut one, mut two) = (vec![], vec![]);
        let sound = tone(RATE, 1000.0, 0.5);
        Fbank::new().put(&sound, &mut one);
        let mut parts = Fbank::new();
        sound.chunks(97).for_each(|part| parts.put(part, &mut two));
        assert_eq!(one, two, "分几块给都一样");
        assert_eq!(one.len() / BINS, 49);
        let frame = &one[20 * BINS..21 * BINS];
        let top = (0..BINS).max_by(|a, b| frame[*a].total_cmp(&frame[*b])).unwrap();
        // 1000 赫兹是 999.9 梅尔，在 31.7 到 2787 之间 80 段里
        let want = ((1127.0 * (1.0 + 1000.0_f32 / 700.0).ln() - 31.75) / ((1127.0 * (1.0 + 7600.0_f32 / 700.0).ln() - 31.75) / 81.0) - 1.0).round() as usize;
        assert_eq!(top, want);
        assert!(frame[top] > 3.0 && frame[70] < -3.0, "{} {}", frame[top], frame[70]);
        let mut quiet = vec![];
        Fbank::new().put(&[0.0; 800], &mut quiet);
        assert!(quiet.iter().all(|x| (*x - f32::EPSILON.ln()).abs() < 1e-3));
    }
}
