//! 提词窗：稿子切成词、匀速往前走、有没有人在说话、窗口放哪。位置按 UTF-16 数，和脚本里的一样。

use serde_json::Value;

use super::{Area, At, area};

/// 要念出来的一个词：中文、日文、韩文一个字算一个，别的按空格分，连着的数字算一个。
#[derive(Debug, PartialEq)]
pub struct Token {
    pub start: usize,
    pub end: usize,
    /// 不快不慢念它要几秒：中文一分钟 240 字，英文 140 词。
    pub seconds: f64,
}
/// 词和词之间有空格的文字。
fn spaced(c: char) -> bool {
    c.is_alphabetic() && matches!(c as u32, 0..0x0E00 | 0x1E00..=0x2000 | 0xFF21..=0xFF5A)
}
fn tokens(text: &[(char, usize)]) -> Vec<Token> {
    let end = |n: usize| text[n].1 + text[n].0.len_utf16();
    let mut found = vec![];
    let mut n = 0;
    while n < text.len() {
        let (from, c) = (n, text[n].0);
        n += 1;
        let next = |n: usize| text.get(n + 1).map(|(c, _)| *c);
        let seconds = if c.is_ascii_digit() {
            while n < text.len() && (text[n].0.is_ascii_digit() || matches!(text[n].0, ',' | '.') && next(n).is_some_and(|c| c.is_ascii_digit())) {
                n += 1;
            }
            0.25 * text[from..n].iter().filter(|(c, _)| c.is_ascii_digit()).count() as f64
        } else if spaced(c) {
            while n < text.len() && (spaced(text[n].0) || matches!(text[n].0, '\'' | '’') && next(n).is_some_and(spaced)) {
                n += 1;
            }
            60.0 / 140.0
        } else if c.is_alphanumeric() {
            0.25
        } else {
            continue;
        };
        found.push(Token { start: text[from].1, end: end(n - 1), seconds });
    }
    found
}

/// 写“停”的地方停几秒。
const REST: f64 = 2.0;
/// 一份稿子。方括号里的是给自己看的，不念。
#[derive(Default)]
pub struct Script {
    pub units: usize,
    pub tokens: Vec<Token>,
    /// 方括号那几段。
    pub marks: Vec<(usize, usize)>,
    /// 念第几个词以前停几秒；最后一项是念完以后。
    pauses: Vec<f64>,
    /// 从第几个词念到最后还要几秒，语速按 1 算。
    pub left: Vec<f64>,
}
impl Script {
    pub fn new(text: &str) -> Script {
        let mut units = 0;
        let mut all: Vec<(char, usize)> = vec![];
        for c in text.chars() {
            all.push((c, units));
            units += c.len_utf16();
        }
        let (mut marks, mut rests) = (vec![], vec![]);
        let mut open: Option<usize> = None;
        for n in 0..all.len() {
            match all[n].0 {
                '[' | '【' => open = Some(n),
                '\n' => open = None,
                ']' | '】' => if let Some(from) = open.take().filter(|from| n > from + 1) {
                    let inside: String = all[from + 1..n].iter().map(|(c, _)| *c).collect();
                    marks.push((all[from].1, all[n].1 + 1));
                    if ["停", "停顿", "pause"].contains(&inside.trim().to_lowercase().as_str()) {
                        rests.push(all[from].1);
                    }
                    all[from..=n].iter_mut().for_each(|(c, _)| *c = ' ');
                },
                _ => {}
            }
        }
        let tokens = tokens(&all);
        let mut pauses = vec![0.0; tokens.len() + 1];
        for at in rests {
            pauses[tokens.iter().position(|one| one.start > at).unwrap_or(tokens.len())] += REST;
        }
        let mut left = vec![0.0; tokens.len() + 1];
        for n in (0..tokens.len()).rev() {
            left[n] = left[n + 1] + tokens[n].seconds + pauses[n + 1];
        }
        Script { units, tokens, marks, pauses, left }
    }
    /// 第几个词从哪个字开始；念完了就是末尾。
    pub fn offset(&self, token: usize) -> usize {
        self.tokens.get(token).map_or(self.units, |one| one.start)
    }
    /// 从这个字往后的第一个词。
    pub fn token(&self, offset: usize) -> usize {
        self.tokens.iter().position(|one| one.end > offset).unwrap_or(self.tokens.len())
    }
    /// 匀速往前走。`hold` 是还要停几秒。
    pub fn advance(&self, mut at: f64, seconds: f64, pace: f64, hold: &mut f64) -> f64 {
        let mut rest = seconds;
        while rest > 0.0 && (at as usize) < self.tokens.len() {
            if *hold > 0.0 {
                let used = hold.min(rest);
                *hold -= used;
                rest -= used;
                continue;
            }
            let n = at as usize;
            let need = ((n + 1) as f64 - at) * self.tokens[n].seconds / pace;
            if need > rest {
                return at + rest * pace / self.tokens[n].seconds;
            }
            rest -= need;
            at = (n + 1) as f64;
            *hold += self.pauses[n + 1];
        }
        at
    }
}

/// 有没有人在说话。安静时有多响自己学，停下来超过半秒多才算停。
pub struct Voice {
    floor: f64,
    quiet: f64,
}
impl Voice {
    pub fn new() -> Voice {
        Voice { floor: -50.0, quiet: 9.0 }
    }
    pub fn speaking(&self) -> bool {
        self.quiet < 0.6
    }
    pub fn hear(&mut self, db: f64, seconds: f64) {
        let db = db.max(-90.0);
        self.floor += if db < self.floor { (db - self.floor) * 0.3 } else { (db - self.floor).min(0.5 * seconds) };
        self.quiet = if db > (self.floor + 10.0).max(-52.0) { 0.0 } else { self.quiet + seconds };
    }
}
/// 一段声音有多响，分贝。
pub fn loudness(samples: impl Iterator<Item = f32>) -> f64 {
    let (sum, count) = samples.fold((0.0, 0u32), |(sum, count), one| (sum + f64::from(one) * f64::from(one), count + 1));
    if count == 0 || sum == 0.0 { -120.0 } else { (10.0 * (sum / f64::from(count)).log10()).max(-120.0) }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Options {
    /// `even` 匀速，`voice` 出声才走，`follow` 跟读。
    pub mode: String,
    pub pace: f64,
    pub size: f64,
    pub gap: f64,
    pub center: bool,
    pub mirror: bool,
    pub back: f64,
    pub count: bool,
    pub mic: String,
    /// 中间在哪、上边在哪（像素，多块屏连着算）、多宽、多高（点）。
    pub place: Option<[f64; 4]>,
    pub docked: bool,
}
impl Default for Options {
    fn default() -> Options {
        Options { mode: "even".into(), pace: 1.0, size: 28.0, gap: 1.4, center: false, mirror: false, back: 0.9, count: true, mic: String::new(), place: None, docked: true }
    }
}
impl Options {
    /// 没写的不变。
    pub fn take(&mut self, said: &Value) {
        let number = |key: &str, now: f64| said[key].as_f64().unwrap_or(now);
        let flag = |key: &str, now: bool| said[key].as_bool().unwrap_or(now);
        for (key, to) in [("mode", &mut self.mode), ("mic", &mut self.mic)] {
            if let Some(text) = said[key].as_str() {
                *to = text.to_owned();
            }
        }
        self.pace = number("pace", self.pace).clamp(0.4, 2.5);
        self.size = number("size", self.size).clamp(14.0, 96.0);
        self.gap = number("gap", self.gap).clamp(1.0, 3.0);
        self.back = number("back", self.back).clamp(0.0, 1.0);
        self.center = said["align"].as_str().map_or(self.center, |align| align == "center");
        (self.mirror, self.count, self.docked) = (flag("mirror", self.mirror), flag("count", self.count), flag("docked", self.docked));
        if let Some(place) = said["place"].as_array().and_then(|all| all.iter().map(Value::as_f64).collect::<Option<Vec<_>>>()?.try_into().ok()) {
            self.place = Some(place);
        }
    }
}

/// 一块屏：整块和去掉任务栏的，像素；一点几个像素。第一块是主屏。
#[derive(Clone, Copy, Debug)]
pub struct Spot {
    pub all: Area,
    pub work: Area,
    pub scale: f64,
}
const LEAST: (f64, f64) = (300.0, 110.0);
fn limited(spot: &Spot, w: f64, h: f64) -> (f64, f64) {
    let s = spot.scale;
    (w.max(LEAST.0 * s).min(spot.all.w), h.max(LEAST.1 * s).min(spot.all.h * 0.8))
}
fn docked(spot: &Spot, w: f64, h: f64) -> Area {
    area((spot.all.middle().x - w / 2.0).round(), spot.work.y, w.round(), h.round())
}
/// 一开始放哪。没拖过就贴着主屏上边；上次那块屏不在了也一样。返回放在第几块屏。
pub fn home(o: &Options, spots: &[Spot]) -> (Area, bool, usize) {
    let old = o.place.and_then(|p| spots.iter().position(|one| one.all.contains(At { x: p[0], y: p[1] + 1.0 })));
    let n = old.unwrap_or(0);
    let on = &spots[n];
    let (w, h) = o.place.map_or((560.0, o.size * o.gap * 4.6), |p| (p[2], p[3]));
    let (w, h) = limited(on, w * on.scale, h * on.scale);
    match o.place {
        Some(p) if !o.docked && old.is_some() => (area((p[0] - w / 2.0).round(), p[1].round(), w.round(), h.round()), false, n),
        _ => (docked(on, w, h), true, n),
    }
}
/// 按在哪条边上：左右 -1、1，底下 1；零是中间，拖着走。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Grip {
    pub x: i8,
    pub y: i8,
}
pub fn grip(p: At, w: f64, h: f64) -> Grip {
    let corner = p.y > h - 16.0;
    let reach = if corner { 16.0 } else { 7.0 };
    Grip { x: if p.x < reach { -1 } else if p.x > w - reach { 1 } else { 0 }, y: i8::from(p.y > h - 7.0 || corner && (p.x < 16.0 || p.x > w - 16.0)) }
}
/// 从 `from` 拖了 `by` 以后。贴着上边时左右一起变，保持在正中。
pub fn pulled(from: Area, grip: Grip, by: At, docked: bool, on: &Spot) -> Area {
    if grip == Grip::default() {
        return area(from.x + by.x, from.y + by.y, from.w, from.h);
    }
    let mut next = from;
    let (w, h) = limited(on, from.w + by.x * f64::from(grip.x) * if docked { 2.0 } else { 1.0 }, from.h + by.y);
    if grip.x != 0 {
        next.w = w;
        next.x = if docked { from.middle().x - w / 2.0 } else if grip.x < 0 { from.right() - w } else { from.x };
    }
    if grip.y != 0 {
        next.h = h;
    }
    next
}
/// 松手时离屏幕上边正中很近，就贴上去。
pub fn settled(at: Area, spots: &[Spot]) -> (Area, bool) {
    let near = |one: &&Spot| one.all.touches(at) && (at.middle().x - one.all.middle().x).abs() < 40.0 * one.scale && (at.y - one.work.y).abs() < 28.0 * one.scale;
    spots.iter().find(near).map_or((at, false), |one| (docked(one, at.w, at.h), true))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn words(text: &str) -> Vec<String> {
        let units: Vec<u16> = text.encode_utf16().collect();
        Script::new(text).tokens.iter().map(|one| String::from_utf16(&units[one.start..one.end]).unwrap()).collect()
    }
    const MAIN: Spot = Spot { all: area(0.0, 0.0, 1920.0, 1080.0), work: area(0.0, 0.0, 1920.0, 1032.0), scale: 1.0 };
    const LEFT: Spot = Spot { all: area(-3840.0, 0.0, 3840.0, 2160.0), work: area(-3840.0, 80.0, 3840.0, 2080.0), scale: 2.0 };

    #[test]
    fn text_is_cut_the_way_it_is_read() {
        assert_eq!(words("你好，world! It’s 1,024 号。"), ["你", "好", "world", "It’s", "1,024", "号"]);
        assert_eq!(words("😀 café"), ["café"]);
        assert_eq!(words("こんにちは"), ["こ", "ん", "に", "ち", "は"]);
        assert!(words("——……").is_empty());
        assert_eq!(Script::new("1,024").tokens[0].seconds, 1.0);
    }
    #[test]
    fn notes_to_self_are_skipped_and_rests_wait() {
        let script = Script::new("开头[看镜头]接着【停】结尾");
        assert_eq!(script.tokens.len(), 6);
        assert_eq!(script.marks, [(2, 7), (9, 12)]);
        assert_eq!(script.left[0], 6.0 * 0.25 + REST);
        let mut hold = 0.0;
        assert_eq!(script.advance(0.0, 1.0, 1.0, &mut hold), 4.0);
        assert_eq!(hold, REST);
        assert_eq!(script.advance(4.0, 1.5, 1.0, &mut hold), 4.0);
        assert_eq!(script.advance(4.0, 0.75, 1.0, &mut hold), 5.0);
        assert_eq!(script.advance(5.0, 99.0, 1.0, &mut hold), 6.0, "念完停在最后");
    }
    #[test]
    fn unfinished_brackets_are_just_text() {
        assert_eq!(words("[没写完\n下一行]"), ["没", "写", "完", "下", "一", "行"]);
        assert_eq!(Script::new("[]空的").marks, []);
    }
    #[test]
    fn pace_changes_how_fast_it_moves() {
        let script = Script::new("一二三四五六七八");
        let mut hold = 0.0;
        assert_eq!(script.advance(0.0, 1.0, 2.0, &mut hold), 8.0);
        assert_eq!(script.advance(0.0, 1.0, 0.5, &mut hold), 2.0);
        assert_eq!(script.advance(0.5, 0.125, 1.0, &mut hold), 1.0);
    }
    #[test]
    fn offsets_count_like_javascript() {
        let script = Script::new("😀你好");
        assert_eq!((script.offset(0), script.offset(1), script.offset(9), script.units), (2, 3, 4, 4));
        assert_eq!((script.token(0), script.token(2), script.token(3), script.token(99)), (0, 0, 1, 2));
        assert_eq!(Script::new("").offset(0), 0);
    }
    #[test]
    fn talking_is_told_from_background_noise() {
        let mut voice = Voice::new();
        assert!(!voice.speaking());
        (0..50).for_each(|_| voice.hear(-60.0, 0.02));
        assert!(!voice.speaking());
        voice.hear(-25.0, 0.02);
        assert!(voice.speaking());
        (0..20).for_each(|_| voice.hear(-60.0, 0.02));
        assert!(voice.speaking(), "一口气还没换完");
        (0..20).for_each(|_| voice.hear(-60.0, 0.02));
        assert!(!voice.speaking());
    }
    #[test]
    fn loudness_is_in_decibels() {
        assert_eq!(loudness([1.0f32, -1.0].into_iter()), 0.0);
        assert!((loudness([0.1f32; 8].into_iter()) + 20.0).abs() < 0.01);
        assert_eq!((loudness([0.0f32; 8].into_iter()), loudness([].into_iter())), (-120.0, -120.0));
    }
    #[test]
    fn options_keep_what_is_not_said() {
        let mut o = Options::default();
        o.take(&json!({ "mode": "voice", "pace": 9, "align": "center", "place": [1, 2, 3, 4], "docked": false }));
        assert_eq!((o.mode.as_str(), o.pace, o.center, o.place, o.docked), ("voice", 2.5, true, Some([1.0, 2.0, 3.0, 4.0]), false));
        o.take(&json!({ "size": 5, "place": null }));
        assert_eq!((o.mode.as_str(), o.size, o.place), ("voice", 14.0, Some([1.0, 2.0, 3.0, 4.0])));
        o.take(&json!({ "place": [1, 2] }));
        assert_eq!(o.place, Some([1.0, 2.0, 3.0, 4.0]));
    }
    #[test]
    fn it_starts_at_the_top_and_comes_back_where_it_was() {
        let mut o = Options::default();
        let (at, stuck, n) = home(&o, &[MAIN, LEFT]);
        assert_eq!((at.x, at.y, at.w, stuck, n), (680.0, 0.0, 560.0, true, 0));
        o.place = Some([-1000.0, 500.0, 400.0, 200.0]);
        o.docked = false;
        assert_eq!(home(&o, &[MAIN, LEFT]), (area(-1400.0, 500.0, 800.0, 400.0), false, 1), "高分屏上一点是两个像素");
        assert_eq!(home(&o, &[MAIN]), (area(760.0, 0.0, 400.0, 200.0), true, 0), "那块屏拔了");
        o.docked = true;
        assert_eq!(home(&o, &[MAIN, LEFT]).0, area(-2320.0, 80.0, 800.0, 400.0), "任务栏在上面就让开它");
    }
    #[test]
    fn edges_resize_and_the_middle_moves() {
        assert_eq!(grip(at(200.0, 50.0), 400.0, 200.0), Grip::default());
        assert_eq!((grip(at(3.0, 50.0), 400.0, 200.0), grip(at(200.0, 197.0), 400.0, 200.0), grip(at(390.0, 190.0), 400.0, 200.0)), (Grip { x: -1, y: 0 }, Grip { x: 0, y: 1 }, Grip { x: 1, y: 1 }));
        let from = area(100.0, 100.0, 400.0, 200.0);
        assert_eq!(pulled(from, Grip::default(), at(5.0, -5.0), false, &MAIN), area(105.0, 95.0, 400.0, 200.0));
        assert_eq!(pulled(from, Grip { x: 1, y: 0 }, at(50.0, 9.0), true, &MAIN), area(50.0, 100.0, 500.0, 200.0), "贴着时两边一起变");
        assert_eq!(pulled(from, Grip { x: -1, y: 1 }, at(300.0, -500.0), false, &MAIN), area(200.0, 100.0, 300.0, 110.0), "不会小过最小的");
    }
    #[test]
    fn it_snaps_back_to_the_top_when_close() {
        assert_eq!(settled(area(700.0, 20.0, 560.0, 180.0), &[MAIN, LEFT]), (area(680.0, 0.0, 560.0, 180.0), true));
        assert!(!settled(area(700.0, 60.0, 560.0, 180.0), &[MAIN, LEFT]).1);
        assert!(!settled(area(100.0, 0.0, 560.0, 180.0), &[MAIN, LEFT]).1);
    }
    use super::super::at;
}
