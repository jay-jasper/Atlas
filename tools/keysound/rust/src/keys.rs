//! 按下的键该放哪个声音、算不算新按的。只管算，不记、不打印是哪个键。

use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

/// 声音是按哪一种录的。普通键一排一种，从上往下 0 到 4。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Which {
    Space,
    Enter,
    Backspace,
    Row(u8),
}
impl Which {
    /// `scan` 是键的位置，和键盘布局无关；`extended` 是右边那组的同名键。和 Mac 分得一样。
    pub fn of(scan: u32, extended: bool) -> Which {
        match (scan, extended) {
            (0x39, _) => Which::Space,
            (0x1C, _) => Which::Enter,
            (0x0E, false) | (0x53, true) => Which::Backspace,
            // Esc、F1 到 F12、数字那一排
            (0x01..=0x0D | 0x29 | 0x3B..=0x44 | 0x57 | 0x58, false) => Which::Row(0),
            (0x0F..=0x1B | 0x2B, false) => Which::Row(1),
            (0x1E..=0x28 | 0x3A, false) => Which::Row(2),
            (0x2A | 0x2C..=0x36, false) | (0x36, true) => Which::Row(3),
            _ => Which::Row(4),
        }
    }
    pub fn name(self, down: bool) -> String {
        match self {
            Which::Space => "SPACE".into(),
            Which::Enter => "ENTER".into(),
            Which::Backspace => "BACKSPACE".into(),
            Which::Row(n) if down => format!("GENERIC_R{n}"),
            Which::Row(_) => "GENERIC".into(),
        }
    }
}

/// 按着不放时，系统最慢一秒开始重复，之后更快。隔得比这久又来一次按下，就是中间漏了抬起（锁屏、管理员窗口里听不到）。
const STALE: Duration = Duration::from_millis(1500);
/// 正按着的键，抬起就忘。
#[derive(Default)]
pub struct Held(HashMap<u32, Instant>);
impl Held {
    /// 新按下的才算，按住不放重复来的不算。
    pub fn press(&mut self, key: u32, now: Instant) -> bool {
        self.0.insert(key, now).is_none_or(|last| now.saturating_duration_since(last) > STALE)
    }
    /// 没看到按下的，抬起也不算。
    pub fn lift(&mut self, key: u32) -> bool {
        self.0.remove(&key).is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_row_has_its_own_sound() {
        let at = |scan, extended| Which::of(scan, extended).name(true);
        assert_eq!([at(0x01, false), at(0x02, false), at(0x57, false)], ["GENERIC_R0"; 3]);
        assert_eq!([at(0x0F, false), at(0x10, false), at(0x2B, false)], ["GENERIC_R1"; 3]);
        assert_eq!([at(0x3A, false), at(0x1E, false), at(0x28, false)], ["GENERIC_R2"; 3]);
        assert_eq!([at(0x2A, false), at(0x2C, false), at(0x36, true)], ["GENERIC_R3"; 3]);
        // 右边的 Ctrl、方向键、数字区的除号和小数点、位置写 0 的
        assert_eq!([at(0x1D, true), at(0x48, true), at(0x35, true), at(0x53, false), at(0, false)], ["GENERIC_R4"; 5]);
        assert_eq!([at(0x39, false), at(0x1C, true), at(0x0E, false), at(0x53, true)], ["SPACE", "ENTER", "BACKSPACE", "BACKSPACE"]);
        assert_eq!([Which::Row(2).name(false), Which::Space.name(false)], ["GENERIC", "SPACE"]);
    }
    #[test]
    fn holding_a_key_sounds_once() {
        let (mut held, start) = (Held::default(), Instant::now());
        assert!(held.press(1, start));
        for n in 0..200 {
            assert!(!held.press(1, start + Duration::from_millis(500 + 33 * n)));
        }
        assert!(held.press(2, start) && held.lift(1) && !held.lift(1) && held.lift(2));
        assert!(held.press(1, start));
    }
    #[test]
    fn a_missed_release_does_not_silence_the_key() {
        let (mut held, start) = (Held::default(), Instant::now());
        assert!(held.press(1, start) && !held.press(1, start + Duration::from_secs(1)));
        assert!(held.press(1, start + Duration::from_secs(9)));
    }
}
