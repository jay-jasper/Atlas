//! 和显示器说话（DDC/CI）的规矩：数值怎么换、没回话怎么重试、多久说一次、来不及时只说最后一句。只管算，不碰显示器。

use std::time::{Duration, Instant};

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
/// 圆角框里外：里面 1，外面 0，边上半个点慢慢变。
pub fn corner(x: f64, y: f64, wide: f64, high: f64, round: f64) -> f64 {
    let (x, y) = ((x - wide / 2.0).abs() - wide / 2.0 + round, (y - high / 2.0).abs() - high / 2.0 + round);
    (round + 0.5 - x.max(0.0).hypot(y.max(0.0)) - x.max(y).min(0.0)).clamp(0.0, 1.0)
}
/// 提示的一个点：深色底上的白字。`ink` 是字有多浓，0 到 255。系统要的是颜色已经乘过不透明度的。
pub fn dot(ink: u32, inside: f64) -> u32 {
    const BACK: f64 = 38.0;
    let ink = f64::from(ink.min(255)) / 255.0;
    let alpha = inside * (0.9 + 0.1 * ink);
    let gray = (inside * (0.9 * BACK * (1.0 - ink) + 255.0 * ink)).round() as u32;
    (alpha * 255.0).round() as u32 * 0x100_0000 + gray.min((alpha * 255.0).round() as u32) * 0x1_0101
}

#[cfg(test)]
mod tests {
    use super::*;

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
    #[test]
    fn the_hint_has_round_corners_and_white_letters() {
        assert_eq!([corner(50.0, 20.0, 100.0, 40.0, 9.0), corner(0.5, 0.5, 100.0, 40.0, 9.0), corner(50.0, 0.5, 100.0, 40.0, 9.0)], [1.0, 0.0, 1.0]);
        assert_eq!([dot(255, 1.0), dot(0, 0.0), dot(255, 0.0)], [0xFFFF_FFFF, 0, 0]);
        assert_eq!(dot(0, 1.0) >> 24, 230);
    }
}
