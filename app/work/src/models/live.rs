//! 边听边给字的那一圈：几份声音叠好、暂停、没声音时歇着、算出每句是几点说的。从哪里来声音由别处给，这里不碰系统，Mac 上也能测。

use super::{hear::{Ears, Line}, sound::{Blend, HeardClock, RATE}};
use crate::Trouble;

/// 听出来的，写法和 `senses/Listening.swift` 说的一样。
#[derive(Debug, PartialEq)]
pub enum Said {
    /// 还会变的半句。
    Part(String),
    /// 定下来的一句，几点到几点，1970 年以来的秒。
    Line(Line),
    /// 有多响，分贝，一秒四次。
    Level(f64),
    Paused(bool),
    /// 开始以后一直没有一点声音，只说一次。
    Silent,
}
/// 会听的。测试里换一个假的。
pub trait Hears {
    fn feed(&mut self, samples: &[f32], say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble>;
    fn finish(&mut self, say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble>;
    fn waiting(&self) -> bool;
}
impl Hears for Ears {
    fn feed(&mut self, samples: &[f32], say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble> {
        Ears::feed(self, samples, say)
    }
    fn finish(&mut self, say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble> {
        Ears::finish(self, say)
    }
    fn waiting(&self) -> bool {
        Ears::waiting(self)
    }
}

/// 一点声音都没有时，过这么久就不喂了，省电。
const REST: f64 = 3.0;
/// 这么久没有一点声音，告诉用户一声。
const SILENT: f64 = 8.0;

pub struct Live<E> {
    ears: E,
    blend: Blend,
    clock: HeardClock,
    held: bool,
    top: f32,
    since: f64,
    /// 连着多久一点声音都没有；听到过没有，说过没有。
    still: f64,
    any: bool,
}
impl<E: Hears> Live<E> {
    /// `rate` 是给的声音每秒多少个，`now` 是现在第几秒，和声音上写的时间同一个钟。
    pub fn new(ears: E, rate: u32, now: f64) -> Self {
        Self { ears, blend: Blend::new(rate, now), clock: HeardClock::default(), held: false, top: 0.0, since: now, still: 0.0, any: false }
    }
    /// 一块，单声道。
    pub fn put(&mut self, source: u32, samples: &[f32], at: f64) {
        self.blend.put(source, samples, at);
    }
    pub fn hold(&mut self, yes: bool, say: &mut dyn FnMut(Said)) {
        self.held = yes;
        say(Said::Paused(yes));
    }
    /// 隔一小会儿叫一次。`wall` 是现在几点，1970 年以来的秒。
    pub fn tick(&mut self, now: f64, wall: f64, say: &mut dyn FnMut(Said)) -> Result<(), Trouble> {
        let (at, samples) = self.blend.take(now);
        if self.held {
            (self.top, self.since) = (0.0, now);
            return Ok(());
        }
        let loud = samples.iter().fold(0.0f32, |top, x| top.max(x.abs()));
        let seconds = samples.len() as f64 / f64::from(RATE);
        self.top = self.top.max(loud);
        if loud > 1e-6 {
            (self.still, self.any) = (0.0, true);
        } else {
            let before = self.still;
            self.still += seconds;
            if !self.any && before < SILENT && self.still >= SILENT {
                say(Said::Silent);
            }
        }
        if !samples.is_empty() && (self.still < REST || self.ears.waiting()) {
            self.clock.add(seconds, wall - (now - at));
            self.ears.feed(&samples, &mut told(&self.clock, say))?;
        }
        if now - self.since >= 0.25 {
            say(Said::Level(if self.top > 0.0 { f64::from(20.0 * self.top.log10()).max(-60.0) } else { -60.0 }));
            (self.top, self.since) = (0.0, now);
        }
        Ok(())
    }
    /// 不听了，最后半句也要定下来。
    pub fn finish(mut self, now: f64, wall: f64, say: &mut dyn FnMut(Said)) -> Result<(), Trouble> {
        // 还在路上的那一点也要
        self.tick(now + Blend::LATE, wall + Blend::LATE, &mut |said| if !matches!(said, Said::Level(_)) { say(said) })?;
        self.ears.finish(&mut told(&self.clock, say))
    }
}
/// 听到的第几秒换成几点。
fn told<'a>(clock: &'a HeardClock, say: &'a mut dyn FnMut(Said)) -> impl FnMut(Line, bool) + 'a {
    move |line, sure| say(if sure { Said::Line(Line { from: clock.at(line.from), to: clock.at(line.to), text: line.text }) } else { Said::Part(line.text) })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每听满一秒有声音的，就说一句。
    #[derive(Default)]
    struct Fake {
        heard: usize,
        loud: usize,
        fed: usize,
    }
    impl Hears for &mut Fake {
        fn feed(&mut self, samples: &[f32], say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble> {
            self.fed += samples.len();
            self.heard += samples.len();
            let loud = samples.iter().filter(|x| **x != 0.0).count();
            self.loud = if loud > 0 { self.loud + loud } else { 0 };
            if self.loud >= RATE as usize {
                self.loud = 0;
                let to = self.heard as f64 / f64::from(RATE);
                say(Line { from: to - 1.0, to, text: "一句".into() }, true);
            }
            Ok(())
        }
        fn finish(&mut self, say: &mut dyn FnMut(Line, bool)) -> Result<(), Trouble> {
            say(Line { from: 0.0, to: 0.0, text: "完".into() }, false);
            Ok(())
        }
        fn waiting(&self) -> bool {
            self.loud > 0
        }
    }

    #[test]
    fn tells_the_time_and_rests_when_quiet() {
        let mut fake = Fake::default();
        let mut live = Live::new(&mut fake, RATE, 100.0);
        let mut all = vec![];
        let go = |live: &mut Live<&mut Fake>, from: usize, to: usize, loud: bool, all: &mut Vec<Said>| for n in from..to {
            let at = 100.0 + n as f64 / 10.0;
            if loud {
                live.put(1, &[0.5; 1600], at);
            }
            live.tick(at + 0.1, at + 0.1 + 5000.0, &mut |said| all.push(said)).unwrap();
        };
        go(&mut live, 0, 12, true, &mut all);
        let Some(Said::Line(line)) = all.iter().find(|one| matches!(one, Said::Line(_))) else { panic!("{all:?}") };
        assert!((line.from - 5100.0).abs() < 0.11 && (line.to - 5101.0).abs() < 0.11, "{line:?}");
        assert!(all.iter().filter(|one| matches!(one, Said::Level(level) if (*level + 6.02).abs() < 0.1)).count() >= 3);
        // 暂停着的不要，说的时间照样对得上
        live.hold(true, &mut |said| all.push(said));
        go(&mut live, 12, 30, true, &mut all);
        live.hold(false, &mut |said| all.push(said));
        all.clear();
        go(&mut live, 30, 42, true, &mut all);
        let Some(Said::Line(line)) = all.iter().find(|one| matches!(one, Said::Line(_))) else { panic!("{all:?}") };
        assert!((line.to - 5104.0).abs() < 0.3, "{line:?}");
        // 安静久了就不喂了
        go(&mut live, 42, 200, false, &mut all);
        live.finish(120.0, 5120.0, &mut |said| all.push(said)).unwrap();
        assert_eq!(all.last(), Some(&Said::Part("完".into())));
        assert!(!all.contains(&Said::Silent), "听到过的不说");
        assert!(fake.fed < RATE as usize * 8, "{}", fake.fed);
    }

    /// 和真的一样走一遍：每秒 48000 个，一次来 10 毫秒，中间暂停过。
    #[test]
    #[ignore = "要先下载模型"]
    fn hears_a_real_stream() {
        use crate::models::{hear::tests::said_at, tests::real};
        let ears = Ears::open(&real(), &[]).unwrap();
        let sound = [said_at("Tingting", "我们先看第一个问题。", 48_000), vec![0.0; 48_000 * 2], said_at("Samantha", "Then we move on to the next one.", 48_000), vec![0.0; 48_000]].concat();
        let (mut live, mut all, mut now) = (Live::new(ears, 48_000, 50.0), vec![], 50.0);
        for (n, part) in sound.chunks(480).enumerate() {
            live.put(7, part, now);
            now += 0.01;
            if n % 10 == 9 {
                live.tick(now, now + 1000.0, &mut |said| all.push(said)).unwrap();
            }
        }
        live.finish(now, now + 1000.0, &mut |said| all.push(said)).unwrap();
        let lines: Vec<_> = all.iter().filter_map(|one| if let Said::Line(line) = one { Some(line) } else { None }).collect();
        println!("{lines:?}");
        assert_eq!(lines.iter().map(|line| line.text.as_str()).collect::<Vec<_>>(), ["我们先看第一个问题。", "Then we move on to the next one."]);
        assert!((lines[0].from - 1050.0).abs() < 0.5 && lines[1].from > lines[0].to + 1.5);
        assert!(all.iter().any(|one| matches!(one, Said::Part(_))));
    }

    #[test]
    fn says_once_that_there_is_nothing() {
        let mut fake = Fake::default();
        let mut live = Live::new(&mut fake, RATE, 0.0);
        let mut count = 0;
        (1..300).for_each(|n| live.tick(f64::from(n) / 10.0, 0.0, &mut |said| count += usize::from(said == Said::Silent)).unwrap());
        assert_eq!(count, 1);
    }
}
