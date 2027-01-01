//! 去噪的算法和试听怎么切。声音都是 48000 赫兹、左右交错的两路小数。不碰系统，在 Mac 上也测。
//! 模型是 RNNoise 自带的那份，在 `nnnoiseless` 里（BSD-3-Clause）；其余照 `app/senses/Cleaning.swift`。

use nnnoiseless::DenoiseState;

pub const RATE: u32 = 48000;
/// 一次算这么多，十毫秒。
const FRAME: usize = DenoiseState::FRAME_SIZE;
/// 模型要的是 16 位整数那么大的数。
const LOUD: f32 = 32768.0;

/// 没人说话时慢慢关小，一开口马上打开。
struct Gate {
    gain: f32,
    held: u32,
}
impl Gate {
    fn run(&mut self, frame: &mut [f32]) {
        let count = (frame.len() / 2) as f32;
        let loud = (frame.iter().map(|one| one * one).sum::<f32>() / frame.len() as f32).sqrt() > 0.0056; // -45 分贝
        self.held = if loud { 30 } else { self.held.saturating_sub(1) };
        let goal = if self.held > 0 { 1.0 } else { 0.02 };
        let step = if goal > self.gain { (goal - self.gain) / count } else { ((goal - self.gain) / count).max(-1.0 / 9600.0) };
        for two in frame.chunks_exact_mut(2) {
            self.gain = (self.gain + step).clamp(0.02, 1.0);
            two.iter_mut().for_each(|one| *one *= self.gain);
        }
    }
}

/// 一段段喂进去，一段段出来，前后对得齐。最后叫一次 `finish`，出来的和进去的一样长。
pub struct Cleaner {
    ears: [Box<DenoiseState<'static>>; 2],
    /// 去掉多少，0 到 1。
    amount: f32,
    gate: Option<Gate>,
    /// 还不够十毫秒的。
    waiting: Vec<f32>,
    /// 上一个十毫秒原来的样子：模型出来的晚一格，混的时候要和它对齐。
    last: Option<Vec<f32>>,
}
impl Cleaner {
    /// `amount` 是 0 到 100。
    pub fn new(amount: f64, gate: bool) -> Self {
        Self { ears: [DenoiseState::new(), DenoiseState::new()], amount: (amount / 100.0).clamp(0.0, 1.0) as f32, gate: gate.then_some(Gate { gain: 1.0, held: 0 }), waiting: vec![], last: None }
    }
    pub fn push(&mut self, sound: &[f32], out: &mut Vec<f32>) {
        self.waiting.extend_from_slice(sound);
        let whole = self.waiting.len() / (FRAME * 2) * FRAME * 2;
        let ready: Vec<f32> = self.waiting.drain(..whole).collect();
        ready.chunks_exact(FRAME * 2).for_each(|frame| self.one(frame, out));
    }
    pub fn finish(mut self, out: &mut Vec<f32>) {
        let left = self.waiting.len();
        let mut frame = std::mem::take(&mut self.waiting);
        frame.resize(FRAME * 2, 0.0);
        self.one(&frame, out);
        // 再推一格，把晚的那格推出来
        let from = out.len();
        self.one(&vec![0.0; FRAME * 2], out);
        out.truncate(from + left);
    }
    fn one(&mut self, frame: &[f32], out: &mut Vec<f32>) {
        let mut wet = vec![0.0; FRAME * 2];
        for (side, ear) in self.ears.iter_mut().enumerate() {
            let input: Vec<f32> = frame.iter().skip(side).step_by(2).map(|one| one * LOUD).collect();
            let mut output = [0.0; FRAME];
            ear.process_frame(&mut output, &input);
            wet.iter_mut().skip(side).step_by(2).zip(output).for_each(|(to, one)| *to = one / LOUD);
        }
        // 第一格出来的是开头以前的，不要
        if let Some(dry) = self.last.replace(frame.to_vec()) {
            wet.iter_mut().zip(dry).for_each(|(wet, dry)| *wet = (dry + (*wet - dry) * self.amount).clamp(-1.0, 1.0));
            if let Some(gate) = &mut self.gate {
                gate.run(&mut wet);
            }
            out.extend(wet);
        }
    }
}

/// 读出来的一段该接在哪。`have` 是已经有多少（一左一右算一个），`at` 是它的时间，一格 100 纳秒。
/// 返回前面补多少个空的、这一段开头去掉多少个。差一点点是时间记得不细，不管。
pub fn joint(have: u64, at: i64) -> (u64, u64) {
    let want = (i128::from(at) * i128::from(RATE) + 5_000_000).div_euclid(10_000_000) as i64;
    let gap = want - have as i64;
    if gap > i64::from(RATE) / 20 { (gap as u64, 0) } else if want < 0 { (0, want.unsigned_abs()) } else { (0, 0) }
}

/// 24 位的 WAV 文件头。`frames` 是一共多少个，太长写不下就是空的。
pub fn wav_head(frames: u64) -> Option<[u8; 44]> {
    let size = u32::try_from(frames.checked_mul(6)?).ok().filter(|size| *size <= u32::MAX - 36)?;
    let mut out = [0; 44];
    out[..4].copy_from_slice(b"RIFF");
    out[4..8].copy_from_slice(&(size + 36).to_le_bytes());
    out[8..16].copy_from_slice(b"WAVEfmt ");
    for (at, number) in [(16, 16), (24, RATE), (28, RATE * 6), (40, size)] {
        out[at..at + 4].copy_from_slice(&number.to_le_bytes());
    }
    for (at, number) in [(20, 1u16), (22, 2), (32, 6), (34, 24)] {
        out[at..at + 2].copy_from_slice(&number.to_le_bytes());
    }
    out[36..40].copy_from_slice(b"data");
    Some(out)
}
pub fn to_24(sound: &[f32]) -> Vec<u8> {
    sound.iter().flat_map(|one| { let [a, b, c, _] = ((one.clamp(-1.0, 1.0) * 8_388_607.0).round() as i32).to_le_bytes(); [a, b, c] }).collect()
}
pub fn to_16(sound: &[f32]) -> Vec<u8> {
    sound.iter().flat_map(|one| ((one.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes()).collect()
}

/// 开头常常没人说话，从三分之一处取 12 秒。从第几秒开始。
pub fn clip_from(length: f64) -> f64 {
    if length > 20.0 { length / 3.0 } else { 0.0 }
}
pub const CLIP: f64 = 12.0;

/// 试听：两段一样长的一起往前走，只听其中一段，所以换过去正好接得上。换的时候十毫秒滑过去，不会“啪”一声。
pub struct Player {
    both: [Vec<f32>; 2],
    at: usize,
    /// 现在听去噪的有多少，0 到 1。
    mix: f32,
    /// 听哪一段：0 是原来的，1 是去噪的。
    pub which: usize,
}
impl Player {
    pub fn new(old: Vec<f32>, new: Vec<f32>, which: usize) -> Self {
        Self { both: [old, new], at: 0, mix: which as f32, which }
    }
    /// 接着放，到头了从头来。
    pub fn fill(&mut self, out: &mut [f32]) {
        let long = self.both[0].len().min(self.both[1].len()) / 2 * 2;
        for two in out.chunks_exact_mut(2) {
            let goal = self.which as f32;
            self.mix += (goal - self.mix).clamp(-1.0 / FRAME as f32, 1.0 / FRAME as f32);
            for (side, to) in two.iter_mut().enumerate() {
                let [old, new] = [0, 1].map(|n| self.both[n].get(self.at + side).copied().unwrap_or(0.0));
                *to = old + (new - old) * self.mix;
            }
            self.at = if self.at + 2 >= long { 0 } else { self.at + 2 };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 不靠随机数，每次都一样的沙沙声。
    fn noise(count: usize, loud: f32) -> Vec<f32> {
        let mut seed = 0x2545_f491u32;
        (0..count).map(|_| { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; (seed as f32 / u32::MAX as f32 * 2.0 - 1.0) * loud }).collect()
    }
    /// 像人声：130 赫兹上下的一串泛音，一个字一个字地响，字和字之间停一下。
    fn voice(count: usize) -> Vec<f32> {
        (0..count).map(|n| {
            let t = n as f32 / RATE as f32;
            let word = (t * std::f32::consts::TAU * 1.7).sin().max(0.0).sqrt();
            let tone = t * 130.0 + (t * std::f32::consts::TAU * 3.0).sin() * 0.6;
            (1..24).map(|k| { let k = k as f32; let shape = (-(k * 130.0 - 600.0).powi(2) / 180_000.0).exp() + 0.5 * (-(k * 130.0 - 1700.0).powi(2) / 250_000.0).exp() + 0.05; (tone * k * std::f32::consts::TAU).sin() * shape }).sum::<f32>() * word * 0.06
        }).collect()
    }
    fn both(one: &[f32]) -> Vec<f32> {
        one.iter().flat_map(|one| [*one, *one]).collect()
    }
    fn power(sound: &[f32]) -> f32 {
        sound.iter().map(|one| one * one).sum::<f32>() / sound.len() as f32
    }
    fn clean(sound: &[f32], amount: f64, gate: bool, step: usize) -> Vec<f32> {
        let (mut cleaner, mut out) = (Cleaner::new(amount, gate), vec![]);
        sound.chunks(step).for_each(|part| cleaner.push(part, &mut out));
        cleaner.finish(&mut out);
        out
    }

    #[test]
    fn takes_the_noise_and_leaves_the_voice() {
        let long = RATE as usize * 8;
        let hiss = noise(long, 0.05);
        let quiet = clean(&both(&hiss), 100.0, false, 9600);
        assert_eq!(quiet.len(), long * 2);
        // 头两秒它在认噪声
        let after = RATE as usize * 4;
        let less = 10.0 * (power(&both(&hiss)[after..]) / power(&quiet[after..]).max(1e-12)).log10();
        assert!(less > 15.0, "只有噪声时小了 {less} 分贝");
        // 人声里加上一样的噪声：剩下的更像干净的人声
        let said = voice(long);
        let mixed: Vec<f32> = said.iter().zip(&hiss).map(|(a, b)| a + b).collect();
        let out = clean(&both(&mixed), 100.0, false, 9600);
        let left: Vec<f32> = out.iter().step_by(2).copied().collect();
        let after = after / 2;
        let kept = 10.0 * (power(&left[after..]) / power(&said[after..])).log10();
        assert!(kept.abs() < 4.0, "人声变了 {kept} 分贝");
        // 前后对得齐：错开几毫秒就不像了
        let like = |shift: isize| (after..after + 24_000).map(|n| said[n] * left[n.saturating_add_signed(shift)]).sum::<f32>();
        let best = (-600..=600).step_by(4).max_by(|a, b| like(*a).total_cmp(&like(*b))).unwrap();
        assert!(best.abs() <= 12, "差了 {best} 个");
    }

    #[test]
    fn as_much_as_asked_and_as_long_as_given() {
        let sound: Vec<f32> = noise(30_000, 0.2);
        // 一点不去：原样，怎么切着喂都一样
        for step in [2, 958, 960, 962, 30_000] {
            let out = clean(&sound, 0.0, false, step);
            assert!(out.len() == sound.len() && out.iter().zip(&sound).all(|(a, b)| (a - b).abs() < 1e-6), "{step}");
        }
        assert!(clean(&[], 100.0, true, 960).is_empty());
        assert_eq!(clean(&sound[..10], 100.0, true, 960).len(), 10);
        assert_eq!(clean(&sound, 60.0, false, 960), clean(&sound, 60.0, false, 1234 * 2));
        let half = power(&clean(&sound, 50.0, false, 960));
        assert!(half > power(&clean(&sound, 100.0, false, 960)) && half < power(&sound));
    }

    #[test]
    fn the_gate_closes_slowly_and_opens_at_once() {
        let mut gate = Gate { gain: 1.0, held: 0 };
        let mut run = |loud: f32, frames: usize| { let mut last = 0.0; for _ in 0..frames { let mut frame = vec![loud; FRAME * 2]; gate.run(&mut frame); last = frame[FRAME * 2 - 1] / loud; } last };
        assert_eq!(run(0.1, 5), 1.0);
        assert_eq!(run(0.001, 29), 1.0, "停一下不关");
        assert!(run(0.001, 5) > 0.7);
        assert!((run(0.001, 60) - 0.02).abs() < 1e-4);
        assert!(run(0.1, 1) > 0.99);
    }

    #[test]
    fn parts_are_put_where_their_time_says() {
        assert_eq!(joint(0, 0), (0, 0));
        assert_eq!(joint(0, 5_000_000), (24_000, 0), "晚半秒才有声音");
        assert_eq!(joint(48_000, 10_000_200), (0, 0));
        assert_eq!(joint(0, -10_000_000 / 48), (0, 1000), "开头以前的不要");
        assert_eq!((clip_from(60.0), clip_from(15.0)), (20.0, 0.0));
    }

    #[test]
    fn writes_sound_the_way_files_want_it() {
        let head = wav_head(2).unwrap();
        assert_eq!((&head[..4], u32::from_le_bytes(head[4..8].try_into().unwrap()), u32::from_le_bytes(head[40..44].try_into().unwrap())), (&b"RIFF"[..], 48, 12));
        assert!(wav_head(u64::MAX).is_none() && wav_head(800_000_000).is_none());
        assert_eq!(to_24(&[0.0, 1.0, -1.0, 9.0]), [0, 0, 0, 0xff, 0xff, 0x7f, 1, 0, 0x80, 0xff, 0xff, 0x7f]);
        assert_eq!(to_16(&[1.0, -1.0]), [0xff, 0x7f, 1, 0x80]);
    }

    #[test]
    fn switching_does_not_lose_the_place() {
        let mut player = Player::new(vec![0.2; 4000], vec![-0.2; 4000], 1);
        let mut out = vec![0.0; 1000];
        player.fill(&mut out);
        assert!(out.iter().all(|one| (one + 0.2).abs() < 1e-6));
        player.which = 0;
        player.fill(&mut out);
        assert!(out.windows(3).all(|three| (three[2] - three[0]).abs() < 0.002), "滑过去");
        assert!((out[999] - 0.2).abs() < 1e-3);
        player.fill(&mut vec![0.0; 2000]);
        assert_eq!(player.at, 0, "到头了从头来");
        Player::new(vec![], vec![], 1).fill(&mut out);
        assert!(out.iter().all(|one| *one == 0.0));
    }
}
