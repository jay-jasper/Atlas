//! 按键怎么写：`Ctrl+Shift+K`，连着按写成 ×3。

pub const CTRL: u8 = 1;
pub const SHIFT: u8 = 2;
pub const ALT: u8 = 4;
pub const WIN: u8 = 8;

/// 不是字的键，写法和 Windows 自己的一样。
pub fn named(code: u16) -> Option<String> {
    let name = match code {
        0x08 => "Backspace",
        0x09 => "Tab",
        0x0D => "Enter",
        0x13 => "Pause",
        0x1B => "Esc",
        0x20 => "Space",
        0x21 => "PgUp",
        0x22 => "PgDn",
        0x23 => "End",
        0x24 => "Home",
        0x25 => "←",
        0x26 => "↑",
        0x27 => "→",
        0x28 => "↓",
        0x2C => "PrtSc",
        0x2D => "Insert",
        0x2E => "Delete",
        0x5D => "Menu",
        0x70..=0x87 => return Some(format!("F{}", code - 0x6F)),
        _ => return None,
    };
    Some(name.into())
}
/// 修饰键自己，左右都算。
pub fn modifier(code: u16) -> bool {
    matches!(code, 0x10..=0x12 | 0x14 | 0x5B | 0x5C | 0xA0..=0xA5)
}
pub fn written(held: u8, key: &str) -> String {
    let mut parts: Vec<&str> = [(WIN, "Win"), (CTRL, "Ctrl"), (ALT, "Alt"), (SHIFT, "Shift")].iter().filter(|(bit, _)| held & bit != 0).map(|(_, name)| *name).collect();
    parts.push(key);
    parts.join("+")
}
/// 平常只认带 Ctrl、Alt、Win 的组合。`all` 才连打的字也算；`typed` 是这个键打出来的字，`plain` 是键帽上的。
/// AltGr 在系统里是 Ctrl+Alt，打得出字就是在打字。
pub fn combo(code: u16, held: u8, typed: &str, plain: &str, all: bool) -> Option<String> {
    if modifier(code) {
        return None;
    }
    let printable = |text: &str| !text.is_empty() && !text.chars().any(char::is_control);
    let altgr = held & (CTRL | ALT) == CTRL | ALT && held & WIN == 0 && printable(typed);
    if held & (CTRL | ALT | WIN) == 0 || altgr {
        return all.then(|| named(code).map(|name| written(held & SHIFT, &name)).or_else(|| printable(typed).then(|| typed.to_owned())))?;
    }
    let key = named(code).or_else(|| printable(plain).then(|| plain.to_uppercase()))?;
    Some(written(held, &key))
}

/// 接着写还是另起一条：一样的连着按写成 ×3；打字就接着写。只记着正显示的这一条。
#[derive(Default)]
pub struct Pressed {
    last: String,
    times: u32,
    /// 上一下是什么时候，按秒。
    at: Option<f64>,
}
impl Pressed {
    pub fn add(&mut self, text: &str, all: bool, now: f64) -> String {
        let soon = self.at.is_some_and(|at| now - at < 1.2);
        let typed = all && text.chars().count() == 1 && self.last.chars().count() < 30 && !["Ctrl+", "Alt+", "Win+"].iter().any(|one| self.last.contains(one));
        if soon && text == self.last && !typed {
            self.times += 1;
        } else {
            self.last = if soon && typed { format!("{}{text}", self.last) } else { text.to_owned() };
            self.times = 1;
        }
        self.at = Some(now);
        if self.times > 1 { format!("{}  ×{}", self.last, self.times) } else { self.last.clone() }
    }
    /// 收起来就忘掉。
    pub fn forget(&mut self) {
        *self = Pressed::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_shortcuts_show_unless_everything_is_wanted() {
        assert_eq!(combo(0x4B, 0, "k", "k", false), None);
        assert_eq!(combo(0x4B, SHIFT, "K", "k", false), None);
        assert_eq!(combo(0x4B, 0, "k", "k", true), Some("k".into()));
        assert_eq!(combo(0x4B, CTRL | SHIFT, "\u{b}", "k", false), Some("Ctrl+Shift+K".into()));
        assert_eq!(combo(0x44, WIN, "d", "d", false), Some("Win+D".into()));
        assert_eq!(combo(0x73, ALT, "", "", false), Some("Alt+F4".into()));
        assert_eq!(combo(0x09, SHIFT, "\t", "\t", true), Some("Shift+Tab".into()));
        assert_eq!(combo(0x09, SHIFT, "\t", "\t", false), None);
    }
    #[test]
    fn modifiers_alone_and_silent_keys_are_not_shown() {
        for code in [0x10, 0x11, 0x5B, 0xA0, 0xA5, 0x14] {
            assert_eq!(combo(code, CTRL, "", "", true), None);
        }
        assert_eq!(combo(0xAF, 0, "", "", true), None);
    }
    #[test]
    fn altgr_types_letters_and_is_not_a_shortcut() {
        assert_eq!(combo(0x51, CTRL | ALT, "@", "q", false), None);
        assert_eq!(combo(0x51, CTRL | ALT, "@", "q", true), Some("@".into()));
        assert_eq!(combo(0x51, CTRL | ALT, "", "q", false), Some("Ctrl+Alt+Q".into()));
    }
    #[test]
    fn repeats_are_counted_and_typing_joins() {
        let mut one = Pressed::default();
        assert_eq!(one.add("Ctrl+Z", false, 0.0), "Ctrl+Z");
        assert_eq!(one.add("Ctrl+Z", false, 0.5), "Ctrl+Z  ×2");
        assert_eq!(one.add("Ctrl+Z", false, 2.0), "Ctrl+Z", "隔久了重新算");
        assert_eq!(one.add("a", true, 2.1), "a", "快捷键后面不接字");
        assert_eq!(one.add("b", true, 2.2), "ab");
        assert_eq!(one.add("b", true, 2.3), "abb");
        assert_eq!(one.add("c", true, 9.0), "c");
        one.forget();
        assert_eq!(one.add("c", true, 9.1), "c");
    }
}
