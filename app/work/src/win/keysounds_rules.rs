//! 按键音里只管算的：哪个键放哪种声音、算不算新按的、声音怎么换采样率、怎么混。不听键盘，不出声，不记是哪个键。
//! 前一半和 `app/senses/KeySoundRules.swift` 分得一样，改一边要改另一边。

use std::{collections::HashMap, sync::Arc};

/// 左右两边各一个数，-1 到 1。
pub type Frame = [f32; 2];
pub type Sound = Arc<Vec<Frame>>;
/// 一个声音最长几秒。
pub const LONGEST: f64 = 5.0;

/// 声音是按哪一种录的。`scan` 是键的位置（加长的带 `0xE000`），和键盘布局无关。普通键一排一种，从上往下 0 到 3。
pub fn kind(scan: u16) -> &'static str {
    match scan {
        0x39 | 0xE039 => "space",
        0x1C | 0xE01C => "enter",
        0x0E | 0xE053 => "backspace",
        // Esc、F1 到 F12、数字那一排
        0x01..=0x0D | 0x29 | 0x3B..=0x44 | 0x57 | 0x58 => "row0",
        0x0F..=0x1B | 0x2B => "row1",
        0x1E..=0x28 | 0x3A => "row2",
        0x2A | 0x2C..=0x36 | 0xE036 => "row3",
        _ => "usual",
    }
}
/// 这一套没有单独录的，用普通键的。
pub fn pick<'a, T>(all: &'a HashMap<String, T>, kind: &str, down: bool) -> Option<&'a T> {
    let part = if down { "press" } else { "release" };
    all.get(&format!("{part}/{kind}")).or_else(|| all.get(&format!("{part}/usual")))
}

/// 按着不放时，系统最慢一秒开始重复，之后更快。隔得比这久又来一次按下，就是中间漏了抬起（锁屏、管理员窗口里听不到）。秒。
const STALE: f64 = 1.5;
/// 正按着的键，抬起就忘。
#[derive(Default)]
pub struct Held(HashMap<u32, f64>);
impl Held {
    /// 按下是 `true`，抬起是 `false`，不用响的是空的：按住不放只响一声，没看到按下的抬起也不算。
    pub fn take(&mut self, key: u32, down: bool, at: f64) -> Option<bool> {
        if down {
            return self.0.insert(key, at).is_none_or(|last| at - last > STALE).then_some(true);
        }
        self.0.remove(&key).map(|_| false)
    }
    pub fn clear(&mut self) {
        self.0.clear();
    }
}

/// 解出来的一段变成左右两边的。开头常有一小段空白，去掉才跟手。全是空白的没有。
pub fn framed(samples: &[f32], channels: usize) -> Option<Vec<Frame>> {
    let all = samples.chunks_exact(channels.max(1));
    let start = all.clone().position(|one| one[0].abs() > 0.01)?.saturating_sub(20);
    // 只有一个声道的，两边放一样的
    Some(all.skip(start).map(|one| [one[0], one[1.min(one.len() - 1)]]).collect())
}
/// 左右各看这么多个点。
const REACH: f64 = 16.0;
/// 换成声音设备的采样率，放的时候就不用再算。
pub fn resample(sound: &[Frame], from: u32, to: u32) -> Vec<Frame> {
    use std::f64::consts::PI;
    if from == to || from == 0 || to == 0 {
        return sound.to_vec();
    }
    let step = f64::from(from) / f64::from(to);
    // 往低了换时，放不下的高音先去掉，不然会变成杂音
    let cut = (1.0 / step).min(1.0);
    let reach = REACH / cut;
    (0..(sound.len() as f64 / step).ceil() as usize).map(|n| {
        let at = n as f64 * step;
        let (first, last) = ((at - reach).ceil().max(0.0) as usize, ((at + reach).floor() as usize).min(sound.len() - 1));
        let (mut sum, mut whole) = ([0.0; 2], 0.0);
        for (k, one) in sound.iter().enumerate().take(last + 1).skip(first) {
            let far = at - k as f64;
            let wave = if far == 0.0 { 1.0 } else { (PI * far * cut).sin() / (PI * far * cut) };
            let weight = cut * wave * (0.5 + 0.5 * (PI * far / reach).cos());
            whole += weight;
            sum = [sum[0] + weight * f64::from(one[0]), sum[1] + weight * f64::from(one[1])];
        }
        // 头尾只有半边，除了会放大，所以只在中间才除
        let whole = if first > 0 && last + 1 < sound.len() { whole } else { 1.0 };
        sum.map(|x| (x / whole) as f32)
    }).collect()
}

/// 同时最多几个声音，再多就换掉最早的，和 Mac 一样。
const MOST: usize = 16;
struct Voice {
    sound: Sound,
    /// 放到第几个点，负的是还要等多久。
    at: i64,
    volume: f32,
}
pub struct Mixer {
    voices: [Option<Voice>; MOST],
    next: usize,
    dice: u32,
}
impl Mixer {
    pub fn new(seed: u32) -> Mixer {
        Mixer { voices: std::array::from_fn(|_| None), next: 0, dice: seed | 1 }
    }
    /// `after` 是过几个点再响。
    pub fn play(&mut self, sound: Sound, volume: f32, after: u32) {
        // 每次大小差一点点，听着不像同一个录音
        self.dice ^= self.dice << 13;
        self.dice ^= self.dice >> 17;
        self.dice ^= self.dice << 5;
        let luck = 0.85 + 0.15 * (self.dice as f32 / u32::MAX as f32);
        self.voices[self.next] = Some(Voice { sound, at: -i64::from(after), volume: volume * luck });
        self.next = (self.next + 1) % MOST;
    }
    pub fn quiet(&self) -> bool {
        self.voices.iter().all(Option::is_none)
    }
    pub fn clear(&mut self) {
        self.voices = std::array::from_fn(|_| None);
    }
    /// 把接下来这一段写满。
    pub fn mix(&mut self, out: &mut [Frame]) {
        out.fill([0.0; 2]);
        for slot in &mut self.voices {
            let Some(voice) = slot else { continue };
            let wait = (-voice.at).clamp(0, out.len() as i64) as usize;
            let from = voice.at.max(0) as usize;
            for (to, one) in out[wait..].iter_mut().zip(&voice.sound[from.min(voice.sound.len())..]) {
                *to = [to[0] + one[0] * voice.volume, to[1] + one[1] * voice.volume];
            }
            voice.at += out.len() as i64;
            if voice.at >= voice.sound.len() as i64 {
                *slot = None;
            }
        }
        out.iter_mut().for_each(|one| *one = one.map(soft));
    }
}
/// 好几个叠在一起超了，慢慢压住，不会削平了爆音。
fn soft(x: f32) -> f32 {
    const KNEE: f32 = 0.8;
    if x.abs() <= KNEE { x } else { x.signum() * (KNEE + (1.0 - KNEE) * ((x.abs() - KNEE) / (1.0 - KNEE)).tanh()) }
}
/// 写成设备要的样子：只有一个喇叭就合起来，多出来的不出声。
pub fn spread(from: &[Frame], channels: usize, to: &mut [f32]) {
    for (one, out) in from.iter().zip(to.chunks_exact_mut(channels)) {
        out.fill(0.0);
        match out {
            [only] => *only = (one[0] + one[1]) / 2.0,
            [left, right, ..] => (*left, *right) = (one[0], one[1]),
            [] => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flat(value: f32, long: usize) -> Sound {
        Arc::new(vec![[value; 2]; long])
    }

    #[test]
    fn each_row_has_its_own_sound() {
        assert_eq!([0x01, 0x02, 0x57].map(kind), ["row0"; 3]);
        assert_eq!([0x0F, 0x10, 0x2B].map(kind), ["row1"; 3]);
        assert_eq!([0x3A, 0x1E, 0x28].map(kind), ["row2"; 3]);
        assert_eq!([0x2A, 0x2C, 0xE036].map(kind), ["row3"; 3]);
        // 右边的 Ctrl、方向键、数字区的除号和小数点、位置写 0 的
        assert_eq!([0xE01D, 0xE048, 0xE035, 0x53, 0].map(kind), ["usual"; 5]);
        assert_eq!([0x39, 0xE01C, 0x0E, 0xE053].map(kind), ["space", "enter", "backspace", "backspace"]);
    }
    #[test]
    fn keys_without_their_own_sound_use_the_usual_one() {
        let pack = HashMap::from([("press/usual", 1), ("press/space", 2), ("press/row2", 3), ("release/usual", 4)].map(|(name, n)| (name.to_owned(), n)));
        let find = |kind, down| pick(&pack, kind, down).copied();
        assert_eq!([find("space", true), find("row2", true), find("row0", true), find("space", false)], [Some(2), Some(3), Some(1), Some(4)]);
        let quiet = HashMap::from([("press/usual".to_owned(), 1)]);
        assert_eq!(pick(&quiet, "space", false), None, "没有抬起的就不响");
    }
    #[test]
    fn holding_a_key_sounds_once() {
        let mut held = Held::default();
        assert_eq!(held.take(1, true, 0.0), Some(true));
        for n in 0..200 {
            assert_eq!(held.take(1, true, 0.5 + 0.033 * f64::from(n)), None);
        }
        assert_eq!([held.take(2, true, 0.0), held.take(1, false, 8.0), held.take(1, false, 8.0), held.take(2, false, 8.0)], [Some(true), Some(false), None, Some(false)]);
        assert_eq!(held.take(1, true, 8.1), Some(true));
        // 漏了抬起，再按还响
        assert_eq!([held.take(1, true, 9.0), held.take(1, true, 20.0)], [None, Some(true)]);
        held.clear();
        assert_eq!(held.take(1, false, 21.0), None, "输过密码以后，从前的抬起不响");
    }
    #[test]
    fn the_silence_at_the_start_is_cut() {
        let mono: Vec<f32> = std::iter::repeat_n(0.0, 100).chain([0.5; 50]).collect();
        let made = framed(&mono, 1).unwrap();
        assert_eq!((made.len(), made[0], made[20]), (70, [0.0; 2], [0.5; 2]));
        assert_eq!(framed(&[0.5, -0.5, 0.25, -0.25], 2).unwrap(), [[0.5, -0.5], [0.25, -0.25]]);
        assert_eq!((framed(&[0.0; 9], 1), framed(&[], 2)), (None, None));
    }
    #[test]
    fn changing_the_rate_keeps_pitch_and_loudness() {
        let wave = |rate: f32, long: usize| (0..long).map(|n| [(n as f32 / rate * 1000.0 * std::f32::consts::TAU).sin() * 0.5; 2]).collect::<Vec<_>>();
        for to in [22050, 48000, 96000, 192000] {
            let (made, wanted) = (resample(&wave(44100.0, 4410), 44100, to), wave(to as f32, to as usize / 10));
            assert!(made.len().abs_diff(wanted.len()) <= 1, "{to}");
            let middle = made.len() / 4..made.len() * 3 / 4;
            assert!(made[middle.clone()].iter().zip(&wanted[middle]).all(|(a, b)| (a[0] - b[0]).abs() < 0.01), "{to}");
        }
        assert_eq!(resample(&wave(44100.0, 9), 44100, 44100).len(), 9);
        assert!(resample(&[], 44100, 48000).is_empty());
    }
    #[test]
    fn many_at_once_never_go_over() {
        let mut mixer = Mixer::new(7);
        for _ in 0..40 {
            for value in [1.0, -1.0, 1.0] {
                mixer.play(flat(value, 100), 1.0, 0);
            }
        }
        let mut out = [[0.0; 2]; 64];
        mixer.mix(&mut out);
        assert!(out.iter().flatten().all(|x| x.is_finite() && x.abs() <= 1.0));
        assert!(soft(0.5) == 0.5 && soft(-0.8) == -0.8 && soft(1.0) < 1.0 && soft(-99.0) >= -1.0 && soft(0.9) > soft(0.85));
        mixer.clear();
        assert!(mixer.quiet());
    }
    #[test]
    fn sounds_go_on_across_buffers_then_end() {
        let mut mixer = Mixer::new(7);
        mixer.play(flat(0.5, 10), 1.0, 0);
        mixer.play(flat(0.5, 4), 1.0, 12);
        let mut heard = vec![];
        for _ in 0..3 {
            let mut out = [[0.0; 2]; 8];
            mixer.mix(&mut out);
            heard.extend(out.map(|one| one[0] > 0.0));
        }
        assert_eq!(heard, (0..24).map(|n| n < 10 || (12..16).contains(&n)).collect::<Vec<_>>());
        assert!(mixer.quiet());
    }
    #[test]
    fn each_press_is_a_little_different_but_never_louder() {
        let mut mixer = Mixer::new(99);
        let all: Vec<f32> = (0..50).map(|_| {
            mixer.play(flat(0.5, 1), 1.0, 0);
            let mut out = [[0.0; 2]; 1];
            mixer.mix(&mut out);
            out[0][0]
        }).collect();
        assert!(all.iter().all(|x| (0.424..=0.5).contains(x)) && all.windows(2).any(|two| two[0] != two[1]));
    }
    #[test]
    fn fits_any_number_of_speakers() {
        let from = [[0.25, 0.75], [0.5, 0.0]];
        let to = |channels: usize| {
            let mut out = vec![9.0; channels * 2];
            spread(&from, channels, &mut out);
            out
        };
        assert_eq!(to(1), [0.5, 0.25]);
        assert_eq!(to(2), [0.25, 0.75, 0.5, 0.0]);
        assert_eq!(to(4), [0.25, 0.75, 0.0, 0.0, 0.5, 0.0, 0.0, 0.0]);
    }
}
