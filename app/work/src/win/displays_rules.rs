//! 显示器的亮度怎么走、压到多暗、外接屏怎么跟，和显示器说话（DDC/CI）的规矩。只管算，不碰显示器。
//! 前一半和 `app/senses/LightRules.swift` 一条条对着写，改一边要改另一边。

use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

/// 外接屏跟着内建屏变：两块从现在的样子出发，内建屏往上走了余下的几成，外接屏也走余下的几成，往下也一样。
/// 所以两块一起到最亮、一起到最暗，内建屏回到原处，外接屏也正好回来。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pair {
    pub inside: f64,
    pub outside: f64,
}
impl Pair {
    pub fn outside(&self, now: f64) -> f64 {
        let now = now.clamp(0.0, 1.0);
        if now >= self.inside {
            return if self.inside >= 1.0 { self.outside } else { self.outside + (1.0 - self.outside) * (now - self.inside) / (1.0 - self.inside) };
        }
        self.outside * now / self.inside
    }
}
/// 差得不多就不动：自动亮度一直在小幅变，每变一点都去叫显示器，它会反应不过来。到头了的除外。
pub fn worth_moving(now: f64, next: f64) -> bool {
    let far = (next - now).abs();
    far >= 0.02 || (next == 0.0 || next == 1.0) && far > 0.004
}
pub fn stepped(now: f64, up: bool, fine: bool) -> f64 {
    let one = if fine { 1.0 / 64.0 } else { 1.0 / 16.0 };
    (now + if up { one } else { -one }).clamp(0.0, 1.0)
}

/// 一块屏的亮度，和到底以后再用软件压暗几成。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Level {
    pub light: f64,
    pub dark: f64,
}
/// 这块屏最低能到多少，多低算到底了。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ground {
    pub bottom: f64,
    pub slack: f64,
}
/// 内建屏调到零，有的灯就灭了，留最后一格。它的亮度会自己小幅变，差一点也算到底。
pub const INSIDE: Ground = Ground { bottom: 1.0 / 16.0, slack: 0.05 };
pub const OUTSIDE: Ground = Ground { bottom: 0.0, slack: 0.005 };
impl Ground {
    pub fn low(&self, light: f64) -> bool {
        light <= self.bottom + self.slack
    }
}
/// 压到头画面还剩这么多。灯已经是最暗的，剩得多一些；灯一直是亮的（只能软件调的），可以更低。都还看得见字。
pub const DEEPEST: f64 = 0.15;
pub const SOFTEST: f64 = 0.08;
/// 画面要乘上多少。不管给什么，都不会低过上面两个数。
pub fn shade(level: Level, soft: bool) -> f64 {
    let part = |x: f64| if x.is_finite() { x.clamp(0.0, 1.0) } else { 1.0 };
    if soft { SOFTEST + (1.0 - SOFTEST) * part(level.light) } else { 1.0 - (1.0 - DEEPEST) * if level.dark.is_finite() { part(level.dark) } else { 0.0 } }
}
/// 盖一层黑的要多不透明，0 到 255。盖上去和把颜色乘小是一回事。
pub fn alpha(part: f64) -> u8 {
    ((1.0 - part.clamp(SOFTEST, 1.0)) * 255.0).round() as u8
}
/// 亮度离了底，压暗就收掉，不会又亮又压着。
pub fn settled(level: Level, ground: Ground) -> Level {
    if ground.low(level.light) { level } else { Level { dark: 0.0, ..level } }
}
/// 走一格：往下先到底，再压暗；往上先把压暗收回来。
pub fn walked(now: Level, up: bool, fine: bool, ground: Ground, soft: bool) -> Level {
    if soft {
        return Level { light: stepped(now.light, up, fine), dark: 0.0 };
    }
    let one = if fine { 1.0 / 32.0 } else { 1.0 / 8.0 };
    let dark = (now.dark + if up { -one } else { one }).clamp(0.0, 1.0);
    if up {
        return if now.dark > 0.0 { Level { light: now.light, dark } } else { Level { light: stepped(now.light, true, fine), dark: 0.0 } };
    }
    // Mac 上灯灭了就不再压；Windows 的 0% 多半还亮着，用户在系统里调到 0 以后也能接着压
    if ground.low(now.light) { Level { light: now.light, dark } } else { Level { light: stepped(now.light, false, fine).max(ground.bottom), dark: 0.0 } }
}
/// 马上恢复：压暗全收掉，灯在最低的也抬到看得清。没压过的不动。
pub fn rescued(now: Level, soft: bool) -> Level {
    if soft {
        Level { light: 1.0, dark: 0.0 }
    } else if now.dark > 0.0 {
        Level { light: now.light.max(0.25), dark: 0.0 }
    } else {
        now
    }
}
/// 少了哪块屏。少了就把压暗都收掉：接下来看哪块、在哪儿看，都说不准了。
pub fn lost(before: &[String], now: &[String]) -> bool {
    let now: HashSet<&String> = now.iter().collect();
    before.iter().any(|one| !now.contains(one))
}

/// 按音量键该调哪块屏。声音不是从显示器出的、系统自己调得了的，都交给系统。
/// 有好几块都对得上就不猜，免得调错。`loud` 是编号和名字。
pub fn speaker(device: &str, on_display: bool, system_can: bool, loud: &[(String, String)]) -> Option<String> {
    if !on_display || system_can {
        return None;
    }
    let device = device.to_lowercase();
    let same = |name: &str| !name.is_empty() && !device.is_empty() && (device.contains(name) || name.contains(&device));
    let named: Vec<_> = loud.iter().filter(|(_, name)| same(&name.to_lowercase())).collect();
    match named.as_slice() {
        [one] => Some(one.0.clone()),
        [] if loud.len() == 1 => Some(loud[0].0.clone()),
        _ => None,
    }
}

// 和显示器说话

/// 显示器认的编号。
pub const LIGHT: u8 = 0x10;
pub const CONTRAST: u8 = 0x12;
pub const VOLUME: u8 = 0x62;
/// 静音：1 是静音，2 是出声。
pub const MUTE: u8 = 0x8D;

pub fn code(what: &str) -> Option<u8> {
    match what {
        "light" => Some(LIGHT),
        "contrast" => Some(CONTRAST),
        "volume" => Some(VOLUME),
        "mute" => Some(MUTE),
        _ => None,
    }
}
/// 显示器回的数换成 0 到 1。最大是 0、比最大还大的都是没读对，不能当成 0。
pub fn part(now: u32, most: u32) -> Option<f64> {
    (most > 0 && now <= most).then(|| f64::from(now) / f64::from(most))
}
/// 0 到 1 换成要发给显示器的数。
pub fn raw(part: f64, most: u32) -> u32 {
    if part.is_finite() { (part.clamp(0.0, 1.0) * f64::from(most)).round() as u32 } else { most }
}
/// 静音那一项回的是什么。高的那几位有的显示器拿去管黑屏，不看。认不出就当没有这一项。
pub fn muted(now: u32) -> Option<bool> {
    match now & 0xFF {
        1 => Some(true),
        2 => Some(false),
        _ => None,
    }
}

/// 问一次的结果。
#[derive(Debug, PartialEq)]
pub enum Heard<T> {
    Got(T),
    /// 没听清，再问。
    Again,
    /// 显示器说没有这一项，不用再问。
    Never,
}
/// 最多问 `tries` 次，两次之间越等越久。`wait` 是怎么等，测试里换掉。
pub fn patient<T>(tries: u32, mut wait: impl FnMut(Duration), mut ask: impl FnMut() -> Heard<T>) -> Option<T> {
    for n in 0..tries {
        if n > 0 {
            wait(Duration::from_millis(60) * n);
        }
        match ask() {
            Heard::Got(it) => return Some(it),
            Heard::Again => {}
            Heard::Never => return None,
        }
    }
    None
}

/// 规范要求两句话之间歇一歇，不然显示器会漏听。
pub const REST: Duration = Duration::from_millis(50);
/// 一块屏上次说话是什么时候。
#[derive(Default)]
pub struct Pace(Option<Instant>);
impl Pace {
    /// 现在说的话，还要等多久。
    pub fn wait(&self, now: Instant) -> Duration {
        self.0.map_or(Duration::ZERO, |last| REST.saturating_sub(now.saturating_duration_since(last)))
    }
    pub fn spoke(&mut self, now: Instant) {
        self.0 = Some(now);
    }
}

/// 排着要设的。拖得比显示器快：同一块屏的同一项只留最后一次的，先来的先做。
#[derive(Default)]
pub struct Waiting(Vec<(String, String, f64)>);
impl Waiting {
    pub fn put(&mut self, key: &str, what: &str, value: f64) {
        match self.0.iter_mut().find(|one| one.0 == key && one.1 == what) {
            Some(one) => one.2 = value,
            None => self.0.push((key.into(), what.into(), value)),
        }
    }
    pub fn take(&mut self) -> Option<(String, String, f64)> {
        (!self.0.is_empty()).then(|| self.0.remove(0))
    }
}

/// 系统管亮度的那块屏的编号（`DISPLAY\LGD05E5\4&1234&0&UID265988_0`），是不是这个设备路径（`\\?\DISPLAY#LGD05E5#4&1234&0&UID265988#{…}`）。
pub fn same_monitor(instance: &str, path: &str) -> bool {
    let path = path.trim_start_matches(r"\\?\").to_lowercase();
    let path = path.split("#{").next().unwrap_or_default().replace('#', "\\");
    let instance = instance.to_lowercase();
    let instance = instance.rsplit_once('_').map_or(instance.as_str(), |(front, _)| front);
    !path.is_empty() && instance == path
}
/// 同名的加上编号，不然分不清。
pub fn numbered(names: Vec<String>) -> Vec<String> {
    let count = |name: &String, until: usize| names[..until].iter().filter(|one| *one == name).count();
    names.iter().enumerate().map(|(n, name)| if count(name, names.len()) > 1 { format!("{name} ({})", count(name, n) + 1) } else { name.clone() }).collect()
}

/// 屏幕上的一块地方，左边、上边可以是负的。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Area {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}
impl Area {
    pub fn has(&self, x: i32, y: i32) -> bool {
        (self.left..self.right).contains(&x) && (self.top..self.bottom).contains(&y)
    }
    /// 提示放哪：左右居中，离底边一成二，和 Mac 一样。
    pub fn hint(&self, width: i32, height: i32) -> (i32, i32) {
        let (x, y) = ((self.left + self.right) / 2, self.bottom - (f64::from(self.bottom - self.top) * 0.12).round() as i32);
        (x - width / 2, y - height / 2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 0.0001
    }
    fn at(light: f64, dark: f64) -> Level {
        Level { light, dark }
    }
    fn named(all: &[(&str, &str)]) -> Vec<(String, String)> {
        all.iter().map(|(key, name)| (key.to_string(), name.to_string())).collect()
    }

    #[test]
    fn follows_in_proportion_and_meets_at_both_ends() {
        let pair = Pair { inside: 0.5, outside: 0.8 };
        for (now, want) in [(1.0, 1.0), (0.0, 0.0), (0.5, 0.8), (0.75, 0.9), (0.25, 0.4), (9.0, 1.0), (-1.0, 0.0)] {
            assert!(near(pair.outside(now), want), "{now}");
        }
        let (top, bottom) = (Pair { inside: 1.0, outside: 0.6 }, Pair { inside: 0.0, outside: 0.3 });
        assert!(near(top.outside(1.0), 0.6) && near(top.outside(0.5), 0.3));
        assert!(near(bottom.outside(0.0), 0.3) && near(bottom.outside(1.0), 1.0));
    }
    #[test]
    fn small_changes_are_left_alone_except_at_the_ends() {
        assert!(!worth_moving(0.5, 0.51) && worth_moving(0.5, 0.53) && worth_moving(0.99, 1.0) && !worth_moving(1.0, 1.0));
        assert!(near(stepped(0.5, true, false), 0.5625) && stepped(0.99, true, false) == 1.0 && stepped(0.01, false, true) == 0.0);
    }
    #[test]
    fn goes_to_the_bottom_then_darkens_and_comes_back_the_same_way() {
        let mut walk = vec![at(0.1, 0.0)];
        for _ in 0..12 {
            walk.push(walked(*walk.last().unwrap(), false, false, OUTSIDE, false));
        }
        assert!(walk[1].light > 0.0 && walk[2] == at(0.0, 0.0) && near(walk[3].dark, 0.125) && walk[12] == at(0.0, 1.0));
        for _ in 0..8 {
            walk.push(walked(*walk.last().unwrap(), true, false, OUTSIDE, false));
        }
        assert_eq!(walk[20], at(0.0, 0.0));
        assert!(near(walked(walk[20], true, false, OUTSIDE, false).light, 0.0625));
    }
    #[test]
    fn the_built_in_lamp_never_goes_out() {
        assert!(near(walked(at(0.12, 0.0), false, false, INSIDE, false).light, 0.0625));
        assert_eq!(walked(at(0.0, 0.0), false, false, INSIDE, false), at(0.0, 0.125));
        assert!(near(walked(at(0.07, 0.0), false, false, INSIDE, false).dark, 0.125));
    }
    #[test]
    fn never_too_dark_to_see_whatever_is_given() {
        for x in [-9.0, 0.0, 0.5, 1.0, 9.0, f64::NAN, f64::INFINITY] {
            assert!(shade(at(0.0, x), false) >= DEEPEST && shade(at(x, 0.0), true) >= SOFTEST, "{x}");
        }
        assert!(shade(at(0.0, 0.0), false) == 1.0 && shade(at(1.0, 0.0), true) == 1.0);
        assert_eq!([alpha(1.0), alpha(DEEPEST), alpha(SOFTEST), alpha(-3.0)], [0, 217, 235, 235]);
    }
    #[test]
    fn darkening_ends_once_it_is_brighter_and_can_be_undone() {
        assert_eq!([settled(at(0.5, 1.0), OUTSIDE).dark, settled(at(0.0, 1.0), OUTSIDE).dark, settled(at(0.1, 0.5), INSIDE).dark], [0.0, 1.0, 0.5]);
        assert_eq!(rescued(at(0.0, 1.0), false), at(0.25, 0.0));
        assert_eq!(rescued(at(0.1, 0.0), true), at(1.0, 0.0));
        assert_eq!(rescued(at(0.1, 0.0), false), at(0.1, 0.0));
    }
    #[test]
    fn knows_when_a_display_is_gone() {
        let keys = |all: &[&str]| all.iter().map(|one| one.to_string()).collect::<Vec<_>>();
        assert!(lost(&keys(&["a", "b"]), &keys(&["a"])) && lost(&keys(&["a"]), &keys(&["b"])));
        assert!(!lost(&keys(&["a"]), &keys(&["a", "b"])) && !lost(&keys(&["a"]), &keys(&["a"])));
    }
    #[test]
    fn volume_keys_only_go_where_there_is_no_doubt() {
        let one = named(&[("a", "DELL U2723QE")]);
        let two = named(&[("a", "DELL U2723QE"), ("b", "LG HDR 4K")]);
        assert_eq!(speaker("HDMI", true, false, &one).as_deref(), Some("a"));
        assert_eq!(speaker("LG HDR 4K", true, false, &two).as_deref(), Some("b"));
        assert_eq!(speaker("HDMI", true, false, &two), None);
        assert_eq!(speaker("LG", true, false, &named(&[("a", "LG"), ("b", "LG")])), None);
        assert_eq!(speaker("DELL U2723QE", true, true, &one), None);
        assert_eq!(speaker("Speakers", false, false, &one), None);
        assert_eq!(speaker("x", true, false, &[]), None);
    }
    #[test]
    fn numbers_go_both_ways_and_bad_ones_are_not_zero() {
        assert_eq!([part(0, 100), part(50, 100), part(255, 255)], [Some(0.0), Some(0.5), Some(1.0)]);
        assert_eq!([part(0, 0), part(7, 0), part(255, 100)], [None, None, None]);
        assert_eq!([raw(0.5, 100), raw(0.333, 255), raw(2.0, 80), raw(-1.0, 80), raw(f64::NAN, 80)], [50, 85, 80, 0, 80]);
        for n in 0..=100 {
            assert_eq!(raw(part(n, 100).unwrap(), 100), n);
        }
        assert_eq!([muted(1), muted(2), muted(0x0101), muted(0), muted(100)], [Some(true), Some(false), Some(true), None, None]);
        assert_eq!([code("light"), code("mute"), code("dark")], [Some(0x10), Some(0x8D), None]);
    }
    #[test]
    fn asks_again_but_not_forever_and_not_when_told_no() {
        let ask = |mut answers: Vec<Heard<u32>>| {
            let (mut asked, mut waited) = (0, Duration::ZERO);
            let got = patient(4, |time| waited += time, || {
                asked += 1;
                answers.remove(0)
            });
            (got, asked, waited.as_millis())
        };
        use Heard::*;
        assert_eq!(ask(vec![Got(3)]), (Some(3), 1, 0));
        assert_eq!(ask(vec![Again, Again, Got(3)]), (Some(3), 3, 180));
        assert_eq!(ask(vec![Again, Again, Again, Again]), (None, 4, 360));
        assert_eq!(ask(vec![Again, Never]), (None, 2, 60));
    }
    #[test]
    fn rests_between_two_messages() {
        let (mut pace, now) = (Pace::default(), Instant::now());
        assert_eq!(pace.wait(now), Duration::ZERO);
        pace.spoke(now);
        assert_eq!(pace.wait(now), REST);
        assert_eq!(pace.wait(now + Duration::from_millis(20)), Duration::from_millis(30));
        assert_eq!(pace.wait(now + Duration::from_secs(1)), Duration::ZERO);
    }
    #[test]
    fn only_the_last_value_is_sent() {
        let mut waiting = Waiting::default();
        for n in 0..100 {
            waiting.put("a", "light", f64::from(n) / 100.0);
        }
        waiting.put("b", "light", 0.2);
        waiting.put("a", "volume", 0.3);
        waiting.put("a", "light", 1.0);
        let all: Vec<_> = std::iter::from_fn(|| waiting.take()).map(|(key, what, value)| format!("{key} {what} {value}")).collect();
        assert_eq!(all, ["a light 1", "b light 0.2", "a volume 0.3"]);
    }
    #[test]
    fn finds_the_built_in_panel_by_its_path() {
        let path = r"\\?\DISPLAY#LGD05E5#4&1234abcd&0&UID265988#{e6f07b5f-ee97-4a90-b076-33f57bf4eaa7}";
        assert!(same_monitor(r"DISPLAY\LGD05E5\4&1234ABCD&0&UID265988_0", path));
        assert!(!same_monitor(r"DISPLAY\LGD05E5\4&1234abcd&0&UID265989_0", path));
        assert!(!same_monitor("", path) && !same_monitor("_0", "") && !same_monitor("", ""));
    }
    #[test]
    fn same_names_get_numbers() {
        let names = |all: &[&str]| numbered(all.iter().map(|one| one.to_string()).collect());
        assert_eq!(names(&["LG", "DELL", "LG"]), ["LG (1)", "DELL", "LG (2)"]);
        assert_eq!(names(&["LG", "DELL"]), ["LG", "DELL"]);
    }
    #[test]
    fn screens_left_of_the_main_one_have_negative_numbers() {
        let left = Area { left: -1920, top: -200, right: 0, bottom: 880 };
        assert!(left.has(-1, 0) && left.has(-1920, -200) && !left.has(0, 0) && !left.has(-5, 880));
        assert_eq!(left.hint(200, 40), (-1060, 730));
    }
}
