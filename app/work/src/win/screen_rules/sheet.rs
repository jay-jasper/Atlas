//! 按住 Ctrl 出来的那张快捷键单子：每条画在哪、什么时候该出来、菜单上的字怎么拆。

use super::{At, at, keys::{ALT, CTRL, SHIFT, WIN}};

/// 每条画在哪。放不下时排到右边去，滚过去看，不丢下任何一条。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Plan {
    pub line: f64,
    pub wide: f64,
    /// 每组标题和每条的左上角。
    pub heads: Vec<At>,
    pub rows: Vec<At>,
    pub columns: usize,
    /// 一眼能看到几列。
    pub shown: usize,
    pub width: f64,
    pub height: f64,
}
pub const PAD: f64 = 24.0;
/// 有看不到的时候，底下留一行说还有几条。
const FOOT: f64 = 26.0;

impl Plan {
    pub fn more(&self) -> bool {
        self.columns > self.shown
    }
    /// `groups` 是每组几条。先缩列宽，再缩行高；再小就看不清了。
    pub fn make(groups: &[usize], w: f64, h: f64) -> Plan {
        let tries = [(250.0, 22.0), (226.0, 21.0), (206.0, 19.0)].map(|(wide, line)| Plan::fit(groups, wide, line, w, h, 0.0));
        tries.into_iter().find(|plan| !plan.more()).unwrap_or_else(|| Plan::fit(groups, 226.0, 21.0, w, h, FOOT))
    }
    fn fit(groups: &[usize], wide: f64, line: f64, w: f64, h: f64, extra: f64) -> Plan {
        let can = (((w - PAD * 2.0) / wide) as usize).max(1);
        let full = (h - PAD * 2.0 - extra).max(line * 4.0);
        // 内容少就矮一点，几列差不多齐
        let total: f64 = groups.iter().map(|count| (*count as f64 + 1.6) * line).sum();
        let mut height = (total / can as f64 * 1.12).max(180.0).min(full);
        let mut plan = Plan::flow(groups, wide, line, height);
        while plan.columns > can && height < full {
            height = (height + line).min(full);
            plan = Plan::flow(groups, wide, line, height);
        }
        plan.shown = can.min(plan.columns);
        (plan.width, plan.height) = (plan.shown as f64 * wide + PAD * 2.0, height + PAD * 2.0 + extra);
        plan
    }
    fn flow(groups: &[usize], wide: f64, line: f64, height: f64) -> Plan {
        let mut plan = Plan { line, wide, ..Plan::default() };
        let (mut column, mut y) = (0usize, 0.0);
        let room = |need: f64, column: &mut usize, y: &mut f64| {
            if *y > 0.0 && *y + need > height + 0.5 {
                (*column, *y) = (*column + 1, 0.0);
            }
        };
        for count in groups {
            room(line * 2.0, &mut column, &mut y); // 标题不单独留在最底下
            plan.heads.push(at(column as f64 * wide, y));
            y += line;
            for _ in 0..*count {
                room(line, &mut column, &mut y);
                plan.rows.push(at(column as f64 * wide, y));
                y += line;
            }
            y += line * 0.6;
        }
        plan.columns = column + 1;
        plan
    }
    /// 滚到第几列时，左右各还有几条没露出来。
    pub fn hidden(&self, first: usize) -> (usize, usize) {
        let (left, right) = (first as f64 * self.wide - 1.0, (first + self.shown) as f64 * self.wide - 1.0);
        (self.rows.iter().filter(|p| p.x < left).count(), self.rows.iter().filter(|p| p.x > right).count())
    }
}

#[derive(Debug, PartialEq)]
pub enum Say {
    Nothing,
    Wait(f64),
    Cancel,
}
/// 两下之间最多隔多久，按着时多久算是“按住”。
pub const GAP: f64 = 0.35;
const PRESS: f64 = 0.22;
/// 什么时候该出来：按住 Ctrl，或者连按两下并按住。中间碰了别的就是在用快捷键，不算。
pub struct Trigger {
    pub double: bool,
    pub hold: f64,
    now: u8,
    down: f64,
    /// 刚好好地点了一下，是什么时候松开的。
    tapped: f64,
    clean: bool,
}
impl Trigger {
    pub fn new(double: bool, hold: f64) -> Trigger {
        Trigger { double, hold, now: 0, down: -10.0, tapped: -10.0, clean: false }
    }
    pub fn flags(&mut self, mods: u8, time: f64) -> Say {
        let was = std::mem::replace(&mut self.now, mods);
        if self.hold <= 0.0 {
            return Say::Cancel;
        }
        if mods == CTRL && was == 0 {
            let second = time - self.tapped <= GAP;
            (self.down, self.clean, self.tapped) = (time, true, -10.0);
            return if !self.double { Say::Wait(self.hold) } else if second { Say::Wait(PRESS) } else { Say::Nothing };
        }
        self.tapped = if mods == 0 && was == CTRL && self.clean && time - self.down <= GAP { time } else { -10.0 };
        if mods != 0 {
            self.clean = false;
        }
        Say::Cancel
    }
    /// 按了别的键、点了鼠标、滚了一下。
    pub fn other(&mut self) {
        (self.clean, self.tapped) = (false, -10.0);
    }
}

/// 菜单上写的 `另存为(&A)...\tCtrl+Shift+S`，拆成名字和快捷键。没写快捷键的是 `None`。
pub fn split(text: &str) -> (String, Option<String>) {
    let (name, keys) = text.split_once('\t').map_or((text, None), |(name, keys)| (name, Some(keys.trim())));
    // 中文菜单把助记的字母写在括号里，英文的写在字中间；`&&` 才是真的 &
    let mut plain = String::new();
    let mut rest = name;
    while let Some(n) = rest.find('&') {
        let after = &rest[n + 1..];
        let letter = after.chars().next();
        if rest[..n].ends_with('(') && letter.is_some_and(|c| after[c.len_utf8()..].starts_with(')')) {
            plain.push_str(&rest[..n - 1]);
            rest = &after[letter.map_or(0, char::len_utf8) + 1..];
        } else {
            plain.push_str(&rest[..n]);
            if letter == Some('&') {
                plain.push('&');
                rest = &after[1..];
            } else {
                rest = after;
            }
        }
    }
    plain.push_str(rest);
    (plain.trim().to_owned(), keys.filter(|keys| !keys.is_empty()).map(str::to_owned))
}
/// 写出来的快捷键里有哪些修饰键。
pub fn mods(keys: &str) -> u8 {
    let lower = keys.to_lowercase();
    let parts: Vec<&str> = lower.split('+').map(str::trim).collect();
    let has = |names: &[&str], bit| if parts.iter().any(|part| names.contains(part)) { bit } else { 0 };
    has(&["ctrl", "control", "strg"], CTRL) | has(&["shift", "umschalt", "maj"], SHIFT) | has(&["alt"], ALT) | has(&["win"], WIN)
}

/// 单子上的一条。`run` 是点了做什么。
#[derive(Clone, Debug, PartialEq)]
pub struct Line<R> {
    pub title: String,
    pub group: String,
    /// 从菜单名写到底，置顶按它认。
    pub full: String,
    pub keys: String,
    pub on: bool,
    pub run: R,
}
/// 置顶的单独一组放最前，别的按菜单分。
pub fn grouped<R: Clone>(lines: Vec<Line<R>>, pins: &[String], pinned: &str) -> Vec<(String, Vec<Line<R>>)> {
    let first: Vec<_> = lines.iter().filter(|one| pins.contains(&one.full)).cloned().collect();
    let mut groups: Vec<(String, Vec<Line<R>>)> = if first.is_empty() { vec![] } else { vec![(pinned.to_owned(), first)] };
    let start = groups.len();
    for one in lines {
        match groups[start..].iter_mut().find(|(name, _)| *name == one.group) {
            Some((_, all)) => all.push(one),
            None => groups.push((one.group.clone(), vec![one])),
        }
    }
    groups
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_fits_or_goes_to_the_right() {
        let small = Plan::make(&[3, 4], 1800.0, 900.0);
        assert!(!small.more() && small.rows.len() == 7 && small.heads.len() == 2 && small.line == 22.0);
        let huge = Plan::make(&[200, 300, 100], 1000.0, 600.0);
        assert!(huge.more() && huge.rows.len() == 600, "一条都不丢");
        assert!(huge.width <= 1000.0 && huge.height <= 600.0);
        let (left, right) = huge.hidden(0);
        assert!(left == 0 && right > 0);
        let end = huge.columns - huge.shown;
        assert_eq!(huge.hidden(end).1, 0);
        assert!(huge.hidden(end).0 > 0);
    }
    #[test]
    fn a_heading_is_never_left_alone_at_the_bottom() {
        let plan = Plan::make(&[9, 9, 9, 9, 9, 9], 900.0, 400.0);
        let mut n = 0;
        for head in &plan.heads {
            assert_eq!((plan.rows[n].x, plan.rows[n].y), (head.x, head.y + plan.line));
            n += 9;
        }
    }
    #[test]
    fn holding_waits_and_anything_else_cancels() {
        let mut one = Trigger::new(false, 1.0);
        assert_eq!(one.flags(CTRL, 0.0), Say::Wait(1.0));
        assert_eq!(one.flags(CTRL | SHIFT, 0.2), Say::Cancel);
        assert_eq!(one.flags(CTRL, 0.3), Say::Cancel, "松开 Shift 不重新算");
        assert_eq!(one.flags(0, 0.4), Say::Cancel);
        assert_eq!(one.flags(CTRL, 0.5), Say::Wait(1.0));
        assert_eq!(Trigger::new(false, 0.0).flags(CTRL, 0.0), Say::Cancel, "0 秒是不出来");
    }
    #[test]
    fn two_taps_must_be_quick_and_clean() {
        let mut one = Trigger::new(true, 1.0);
        assert_eq!(one.flags(CTRL, 0.0), Say::Nothing);
        one.flags(0, 0.1);
        assert_eq!(one.flags(CTRL, 0.3), Say::Wait(PRESS));
        one.flags(0, 5.0);
        assert_eq!(one.flags(CTRL, 5.1), Say::Nothing, "按得久的那下不算点");
        one.other(); // Ctrl+C
        one.flags(0, 5.2);
        assert_eq!(one.flags(CTRL, 5.3), Say::Nothing);
        one.flags(0, 5.4);
        assert_eq!(one.flags(CTRL, 6.0), Say::Nothing, "隔太久");
    }
    #[test]
    fn menu_text_is_split() {
        assert_eq!(split("&Save\tCtrl+S"), ("Save".into(), Some("Ctrl+S".into())));
        assert_eq!(split("另存为(&A)...\tCtrl+Shift+S"), ("另存为...".into(), Some("Ctrl+Shift+S".into())));
        assert_eq!(split("Find && Replace"), ("Find & Replace".into(), None));
        assert_eq!(split("Cu&t\t"), ("Cut".into(), None));
        assert_eq!(split("结尾&"), ("结尾".into(), None));
    }
    #[test]
    fn modifiers_are_read_from_the_text() {
        assert_eq!((mods("Ctrl+Shift+S"), mods("Alt+F4"), mods("F5"), mods("Win+D"), mods("Strg+S")), (CTRL | SHIFT, ALT, 0, WIN, CTRL));
        assert_eq!(mods("Ctrl++"), CTRL);
    }
    #[test]
    fn pinned_come_first_and_stay_in_their_menu() {
        let line = |group: &str, title: &str| Line { title: title.into(), group: group.into(), full: format!("{group} › {title}"), keys: "Ctrl+A".into(), on: true, run: () };
        let all = grouped(vec![line("文件", "存储"), line("编辑", "复制"), line("文件", "打开")], &["文件 › 打开".into()], "常用");
        let shape: Vec<_> = all.iter().map(|(name, lines)| (name.as_str(), lines.iter().map(|one| one.title.as_str()).collect::<Vec<_>>())).collect();
        assert_eq!(shape, [("常用", vec!["打开"]), ("文件", vec!["存储", "打开"]), ("编辑", vec!["复制"])]);
        assert_eq!(grouped(vec![line("常用", "x")], &["常用 › x".into()], "常用").len(), 2, "菜单刚好也叫这个名字，不混在一起");
    }
}
