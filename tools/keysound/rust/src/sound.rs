//! 声音素材怎么读、怎么混。只管算，不碰声音设备。

use std::{collections::HashMap, fs, path::Path, sync::Arc};

use tool::Result;

use crate::keys::Which;

/// 左右两边各一个数，-1 到 1。
pub type Frame = [f32; 2];
pub type Sound = Arc<Vec<Frame>>;

/// 一套音色，名字是 `press/SPACE` 这样的。
#[derive(Default)]
pub struct Bank(HashMap<String, (Vec<Frame>, u32)>);
impl Bank {
    pub fn load(folder: &Path) -> Result<Bank> {
        let mut all = HashMap::new();
        for part in ["press", "release"] {
            for file in fs::read_dir(folder.join(part))? {
                let file = file?.path();
                if file.extension().is_some_and(|end| end == "mp3") {
                    let (sound, rate) = decode(&fs::read(&file)?);
                    if !sound.is_empty() {
                        all.insert(format!("{part}/{}", file.file_stem().unwrap_or_default().to_string_lossy()), (sound, rate));
                    }
                }
            }
        }
        Ok(Bank(all))
    }
    #[cfg(test)]
    pub fn count(&self) -> usize {
        self.0.len()
    }
    /// 换成声音设备的采样率，放的时候就不用再算。
    pub fn ready(&self, rate: u32) -> Ready {
        Ready(self.0.iter().map(|(name, (sound, from))| (name.clone(), Arc::new(resample(sound, *from, rate)))).collect())
    }
}
#[derive(Default)]
pub struct Ready(HashMap<String, Sound>);
impl Ready {
    /// 这一套没有单独录的，用普通键的。
    pub fn find(&self, which: Which, down: bool) -> Option<Sound> {
        let (part, usual) = if down { ("press", "press/GENERIC_R4") } else { ("release", "release/GENERIC") };
        self.0.get(&format!("{part}/{}", which.name(down))).or_else(|| self.0.get(usual)).cloned()
    }
}

fn decode(file: &[u8]) -> (Vec<Frame>, u32) {
    let all = nanomp3::decode_all::<f32>(file);
    let many = all.channels.map_or(1, |channels| channels as usize);
    // MP3 开头有一小段空白，去掉才跟手
    let start = all.samples.chunks_exact(many).position(|one| one[0].abs() > 0.01).map_or(0, |at| at.saturating_sub(20));
    (all.samples.chunks_exact(many).skip(start).map(|one| [one[0], one[many - 1]]).collect(), all.sample_rate)
}
/// 左右各看这么多个点。
const REACH: f64 = 16.0;
fn resample(sound: &[Frame], from: u32, to: u32) -> Vec<Frame> {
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
    fn every_key_has_a_sound_in_every_pack() {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/sounds");
        for (pack, count) in [("buckling", 12), ("holypanda", 12), ("mxblue", 6), ("mxbrown", 12), ("topre", 12)] {
            let bank = Bank::load(&folder.join(pack)).unwrap();
            assert_eq!(bank.count(), count, "{pack}");
            let ready = bank.ready(48000);
            for which in [Which::Space, Which::Enter, Which::Backspace, Which::Row(0), Which::Row(4)] {
                for down in [true, false] {
                    let sound = ready.find(which, down).unwrap();
                    let loud = |part: &[Frame]| part.iter().map(|one| one[0].abs()).fold(0.0, f32::max);
                    assert!((500..48000).contains(&sound.len()), "{pack} {which:?}");
                    // 一按就响，开头没有空白
                    assert!(loud(&sound[..40]) > 0.005 && loud(&sound) <= 1.2, "{pack} {which:?}");
                }
            }
        }
        assert!(Bank::load(&folder.join("nope")).is_err());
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
            mixer.play(flat(1.0, 100), 1.0, 0);
            mixer.play(flat(-1.0, 100), 1.0, 0);
            mixer.play(flat(1.0, 100), 1.0, 0);
        }
        let mut out = [[0.0; 2]; 64];
        mixer.mix(&mut out);
        assert!(out.iter().flatten().all(|x| x.is_finite() && x.abs() <= 1.0));
        assert!(soft(0.5) == 0.5 && soft(-0.8) == -0.8 && soft(1.0) < 1.0 && soft(-99.0) >= -1.0 && soft(0.9) > soft(0.85));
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
