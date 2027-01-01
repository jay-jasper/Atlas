//! 暂存架的规则：怎样算晃、出现在哪、拖进来的是什么、一格格怎么排、怎么上色。不碰系统，在 Mac 上也测。
//! 数字照 `app/senses/Shelf.swift`。位置都从左上角量；写着“点”的要乘上屏幕的缩放才是像素。

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

/// 架子上的一件东西。文件只记在哪，不复制；从网页拖来的图才存一份。
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Item {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// 文件挪了地方、改了名，靠它还能找到：`盘的编号:文件的编号`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
}
impl Item {
    pub fn title(&self) -> String {
        if let Some(path) = &self.path {
            return path.rsplit(['\\', '/']).find(|part| !part.is_empty()).unwrap_or(path).to_owned();
        }
        self.link.clone().unwrap_or_else(|| self.text.as_deref().unwrap_or_default().trim().chars().take(60).collect())
    }
}
/// 记在硬盘里的。
#[derive(Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Kept {
    #[serde(default)]
    pub items: Vec<Item>,
    #[serde(default)]
    pub frame: Option<Frame>,
}
/// 上次放在哪：左上角是像素，大小是点，换到别的缩放的屏幕上还是一样大。
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct Frame {
    pub x: i32,
    pub y: i32,
    pub width: f64,
    pub height: f64,
}
pub const SIZE: (f64, f64) = (300.0, 220.0);
pub const LEAST: (f64, f64) = (220.0, 160.0);

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}
impl Area {
    pub fn holds(&self, x: i32, y: i32) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.width && y < self.y + self.height
    }
}

/// 拖着东西左右晃几下。
#[derive(Default)]
pub struct Shake {
    turns: Vec<f64>,
    low: f64,
    high: f64,
    way: i8,
}
impl Shake {
    pub fn start(&mut self, x: f64) {
        *self = Self { low: x, high: x, ..Default::default() };
    }
    /// 半秒多一点里来回三次，每次够远。`x` 是点，`at` 是秒。
    pub fn go(&mut self, x: f64, at: f64) -> bool {
        (self.low, self.high) = (self.low.min(x), self.high.max(x));
        if self.way >= 0 && self.high - x > 30.0 {
            if self.way > 0 {
                self.turns.push(at);
            }
            (self.way, self.low) = (-1, x);
        } else if self.way <= 0 && x - self.low > 30.0 {
            if self.way < 0 {
                self.turns.push(at);
            }
            (self.way, self.high) = (1, x);
        }
        if self.way > 0 {
            self.high = self.high.max(x);
            self.low = self.low.max(self.high - 31.0);
        } else if self.way < 0 {
            self.low = self.low.min(x);
            self.high = self.high.min(self.low + 31.0);
        }
        self.turns.retain(|turn| at - turn <= 0.7);
        self.turns.len() >= 3
    }
}

/// 出现在指针旁，或者上次放的地方。`screen` 是要放的那块屏能用的地方；`kept` 不在任何一块屏上时不要传。
pub fn place(kept: Option<Frame>, near: bool, mouse: (i32, i32), screen: Area, scale: f64) -> Area {
    let px = |points: f64| (points * scale).round() as i32;
    let (width, height) = kept.map_or(SIZE, |kept| (kept.width.max(LEAST.0), kept.height.max(LEAST.1)));
    let (width, height) = (px(width).min(screen.width), px(height).min(screen.height));
    let right = screen.x + screen.width;
    let (mut x, mut y) = kept.map_or((right - px(320.0), screen.y + screen.height / 2 - px(110.0)), |kept| (kept.x, kept.y));
    if near {
        (x, y) = (mouse.0 + px(24.0), mouse.1 - height / 2);
        if x + width > right {
            x = mouse.0 - width - px(24.0);
        }
    }
    Area { x: x.clamp(screen.x, right - width), y: y.clamp(screen.y, screen.y + screen.height - height), width, height }
}

/// 去掉 `\\?\`：资源管理器、播放声音的都不认这种写法。
pub fn usual(path: &str) -> String {
    path.strip_prefix(r"\\?\UNC\").map_or_else(|| path.strip_prefix(r"\\?\").unwrap_or(path).to_owned(), |rest| format!(r"\\{rest}"))
}

/// 整段就是一个网址。
pub fn is_link(text: &str) -> bool {
    let rest = text.strip_prefix("https://").or_else(|| text.strip_prefix("http://"));
    rest.is_some_and(|rest| !rest.is_empty() && !rest.contains(char::is_whitespace))
}

/// 拖来的东西里有几样，收哪一样。
#[derive(Debug, PartialEq)]
pub enum Take {
    Files,
    /// 对方现给的：网页里的图、邮件附件。
    Made,
    Link,
    Text,
    /// 只有一张图，没有文件。
    Picture,
}
/// `made` 是对方现给的几个文件叫什么。浏览器拖一个链接，也会带一个 `.url` 文件，那是链接，不是文件。
pub fn take(files: bool, made: &[String], link: bool, text: bool, picture: bool) -> Option<Take> {
    let shortcut = link && matches!(made, [one] if one.to_lowercase().ends_with(".url"));
    [(files, Take::Files), (!made.is_empty() && !shortcut, Take::Made), (link, Take::Link), (text, Take::Text), (picture, Take::Picture)].into_iter().find(|(has, _)| *has).map(|(_, take)| take)
}

/// `FILEGROUPDESCRIPTORW` 里的名字，文件夹是空的：只收文件。
pub fn made_names(data: &[u8]) -> Vec<Option<String>> {
    const ONE: usize = 592;
    let number = |at: usize| data.get(at..at + 4).map_or(0, |four| u32::from_le_bytes(four.try_into().unwrap()));
    data.get(4..).unwrap_or_default().chunks_exact(ONE).take(number(0) as usize).enumerate().map(|(n, one)| {
        let base = 4 + n * ONE;
        // FD_ATTRIBUTES 写了才算数
        let folder = number(base) & 4 != 0 && number(base + 36) & 0x10 != 0;
        let name: Vec<u16> = one[72..].chunks_exact(2).map(|two| u16::from_le_bytes([two[0], two[1]])).take_while(|c| *c != 0).collect();
        (!folder).then(|| file_name(&String::from_utf16_lossy(&name)))
    }).collect()
}
/// 对方说的名字，换成能放心写的：只要最后一段，去掉系统不让用的字。
pub fn file_name(said: &str) -> String {
    let last = said.rsplit(['/', '\\']).next().unwrap_or_default();
    let clean: String = last.chars().map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
    let clean = clean.trim().trim_end_matches(['.', ' ']);
    let (stem, end) = clean.rsplit_once('.').filter(|(stem, _)| !stem.is_empty()).map_or((clean, String::new()), |(stem, end)| (stem, format!(".{}", end.chars().take(20).collect::<String>())));
    let stem: String = stem.chars().take(100).collect();
    let first = stem.split('.').next().unwrap_or_default().trim().to_uppercase();
    let taken = ["CON", "PRN", "AUX", "NUL"].contains(&first.as_str()) || first.len() == 4 && ["COM", "LPT"].iter().any(|one| first.starts_with(one)) && first.ends_with(|c: char| c.is_ascii_digit());
    format!("{}{}{end}", if taken || stem.is_empty() { "_" } else { "" }, stem)
}
/// 剪贴板里的 DIB 前面加上文件头，就是一张 BMP。
pub fn bmp(dib: &[u8]) -> Option<Vec<u8>> {
    let number = |at: usize| Some(u32::from_le_bytes(dib.get(at..at + 4)?.try_into().unwrap()));
    let (head, bits, packed, used) = (number(0)?, u32::from(u16::from_le_bytes(dib.get(14..16)?.try_into().unwrap())), number(16)?, number(32)?);
    if head < 40 || head as usize > dib.len() {
        return None;
    }
    let masks = if head == 40 && packed == 3 { 12 } else { 0 };
    let colors = if used > 0 { used } else if bits <= 8 { 1 << bits } else { 0 };
    let start = 14 + head + masks + colors.min(256) * 4;
    let mut out = b"BM".to_vec();
    for number in [14 + dib.len() as u32, 0, start] {
        out.extend(number.to_le_bytes());
    }
    out.extend(dib);
    Some(out)
}

/// 拖出去能做什么：复制 1、移动 2、链接 4，和系统的写法一样。
/// 文件默认只给复制，不然拖到同一块盘上会把原来的搬走；先按住 Shift 再拖才是移动（Windows 上 Ctrl 是复制）。
pub fn allowed(files: bool, shift: bool) -> u32 {
    if !files { 1 | 4 } else if shift { 2 } else { 1 }
}

// 一格格怎么排，都是点

pub const TOP: f64 = 38.0;
const FOOT: f64 = 28.0;
const CELL: (f64, f64) = (86.0, 100.0);
const EDGE: f64 = 8.0;
const GAP: f64 = 4.0;
/// 图在格子里的大小，和离上边多远。
pub const PICTURE: f64 = 56.0;
pub const ABOVE: f64 = 6.0;
pub const BUTTON: f64 = 26.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Button {
    Share,
    Clear,
    Hide,
}
pub const BUTTONS: [Button; 3] = [Button::Share, Button::Clear, Button::Hide];

/// 指着什么。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Spot {
    Button(Button),
    /// 上面那行字：按住能一次拖走全部。
    All,
    Item(usize),
    /// 格子之间的空地。
    Ground,
    /// 上面和下面空着的地方，按住能挪窗口。
    Bar,
}

/// 现在的样子。`foot` 是下面有没有那行说明。
pub struct Board {
    pub width: f64,
    pub height: f64,
    pub count: usize,
    pub foot: bool,
    pub scroll: f64,
    pub scale: f64,
}
impl Board {
    fn px(&self, points: f64) -> i32 {
        (points * self.scale).round() as i32
    }
    fn area(&self, x: f64, y: f64, width: f64, height: f64) -> Area {
        let (left, top) = (self.px(x), self.px(y));
        Area { x: left, y: top, width: self.px(x + width) - left, height: self.px(y + height) - top }
    }
    pub fn columns(&self) -> usize {
        (((self.width - EDGE * 2.0 + GAP) / (CELL.0 + GAP)).floor() as usize).max(1)
    }
    pub fn grid(&self) -> Area {
        self.area(0.0, TOP, self.width, self.view())
    }
    fn view(&self) -> f64 {
        (self.height - TOP - if self.foot { FOOT } else { 0.0 }).max(0.0)
    }
    pub fn foot_line(&self) -> Area {
        self.area(14.0, self.height - FOOT, self.width - 28.0, FOOT - 6.0)
    }
    /// 上面那行字，不压到按钮。
    pub fn all_line(&self) -> Area {
        self.area(14.0, 6.0, self.width - 28.0 - BUTTON * 3.0, BUTTON)
    }
    pub fn button(&self, n: usize) -> Area {
        self.area(self.width - 8.0 - BUTTON * (BUTTONS.len() - n) as f64, 6.0, BUTTON, BUTTON)
    }
    /// 第几件画在哪。
    pub fn cell(&self, n: usize) -> Area {
        let columns = self.columns();
        let spare = if columns > 1 { (self.width - EDGE * 2.0 - CELL.0 * columns as f64) / (columns - 1) as f64 } else { 0.0 };
        self.area(EDGE + (n % columns) as f64 * (CELL.0 + spare), TOP + (n / columns) as f64 * (CELL.1 + GAP) - self.scroll, CELL.0, CELL.1)
    }
    fn full(&self) -> f64 {
        let rows = self.count.div_ceil(self.columns());
        (rows as f64 * (CELL.1 + GAP) - GAP + EDGE).max(0.0)
    }
    /// 能滚到哪，不超出去。
    pub fn clamped(&self, scroll: f64) -> f64 {
        scroll.clamp(0.0, (self.full() - self.view()).max(0.0))
    }
    /// 滚到看得见第 `n` 件。
    pub fn showing(&self, n: usize) -> f64 {
        let top = (n / self.columns()) as f64 * (CELL.1 + GAP);
        self.clamped(self.scroll.clamp((top + CELL.1 + EDGE - self.view()).min(top), top))
    }
    /// 右边的滚动条，装得下就没有。
    pub fn bar(&self) -> Option<Area> {
        let (view, full) = (self.view(), self.full());
        let long = (view * view / full).max(24.0);
        (full > view && view > long).then(|| self.area(self.width - 6.0, TOP + (view - long) * self.scroll / (full - view), 3.0, long))
    }
    pub fn at(&self, x: i32, y: i32) -> Spot {
        if let Some(n) = (0..BUTTONS.len()).find(|n| self.button(*n).holds(x, y)) {
            return Spot::Button(BUTTONS[n]);
        }
        if self.count > 0 && self.all_line().holds(x, y) {
            return Spot::All;
        }
        if !self.grid().holds(x, y) {
            return Spot::Bar;
        }
        // 空架子整个都能按住挪
        (0..self.count).find(|n| self.cell(*n).holds(x, y)).map_or(if self.count > 0 { Spot::Ground } else { Spot::Bar }, Spot::Item)
    }
}

/// 选了哪几件，照系统的习惯：Ctrl 一个个加减，Shift 从上一个连着选。
#[derive(Default)]
pub struct Picked {
    pub all: BTreeSet<usize>,
    from: usize,
}
impl Picked {
    pub fn only(&mut self, n: usize) {
        (self.all, self.from) = ([n].into(), n);
    }
    pub fn press(&mut self, n: usize, control: bool, shift: bool) {
        if shift {
            self.all = (self.from.min(n)..=self.from.max(n)).collect();
        } else if control {
            if !self.all.remove(&n) {
                self.all.insert(n);
            }
            self.from = n;
        } else {
            self.only(n);
        }
    }
    /// 方向键：左右一件，上下一行。返回新选的。
    pub fn step(&mut self, by: isize, count: usize) -> Option<usize> {
        let last = count.checked_sub(1)?;
        let to = if self.all.is_empty() { 0 } else { self.from.min(last).saturating_add_signed(by).min(last) };
        self.only(to);
        Some(to)
    }
}

/// 名字太长就从中间省掉，扩展名看得见。
pub fn shortened(text: &str, fits: &dyn Fn(&str) -> bool) -> String {
    if fits(text) {
        return text.to_owned();
    }
    let all: Vec<char> = text.chars().collect();
    let cut = |keep: usize| -> String {
        let tail = keep / 2;
        all[..keep - tail].iter().chain(&['…']).chain(&all[all.len() - tail..]).collect()
    };
    let (mut low, mut high) = (0, all.len());
    while low + 1 < high {
        let middle = (low + high) / 2;
        if fits(&cut(middle)) { low = middle } else { high = middle }
    }
    cut(low)
}

/// 一块画布，一格一个 `0xAARRGGBB`。
pub struct Sheet<'a> {
    pub dots: &'a mut [u32],
    pub width: i32,
    pub height: i32,
}
/// 一张图，颜色已经乘过透明度。
#[derive(Clone, Debug, PartialEq)]
pub struct Picture {
    pub dots: Vec<u32>,
    pub width: i32,
    pub height: i32,
}
/// `over` 按 `part`（0 到 255）盖在 `under` 上；`over` 没乘过透明度。
fn mix(under: u32, over: u32, part: u32) -> u32 {
    let one = |shift: u32| ((under >> shift & 255) * (255 - part) + (over >> shift & 255) * part + 127) / 255;
    0xff00_0000 | one(16) << 16 | one(8) << 8 | one(0)
}
impl Sheet<'_> {
    /// 圆角的一块，边上是平滑的。`clip` 以外不画。
    pub fn round(&mut self, area: Area, radius: f64, color: u32, clip: Area) {
        let radius = radius.min(f64::from(area.width.min(area.height)) / 2.0);
        let (left, top) = (f64::from(area.x), f64::from(area.y));
        let (right, bottom) = (left + f64::from(area.width), top + f64::from(area.height));
        self.each(area, clip, |x, y, under| {
            let (cx, cy) = (f64::from(x) + 0.5, f64::from(y) + 0.5);
            let (dx, dy) = (cx - cx.clamp(left + radius, right - radius), cy - cy.clamp(top + radius, bottom - radius));
            let part = (radius - dx.hypot(dy) + 0.5).clamp(0.0, 1.0);
            mix(under, color, (part * 255.0) as u32)
        });
    }
    /// 贴一张图。`strength` 是 0 到 255，找不到的那件淡一点。
    pub fn paste(&mut self, picture: &Picture, x: i32, y: i32, strength: u32, clip: Area) {
        self.each(Area { x, y, width: picture.width, height: picture.height }, clip, |at, down, under| {
            let over = picture.dots[((down - y) * picture.width + at - x) as usize];
            let rest = 255 - (over >> 24) * strength / 255;
            let one = |shift: u32| (((over >> shift & 255) * strength + (under >> shift & 255) * rest + 127) / 255).min(255);
            0xff00_0000 | one(16) << 16 | one(8) << 8 | one(0)
        });
    }
    fn each(&mut self, area: Area, clip: Area, dot: impl Fn(i32, i32, u32) -> u32) {
        for y in area.y.max(clip.y).max(0)..(area.y + area.height).min(clip.y + clip.height).min(self.height) {
            for x in area.x.max(clip.x).max(0)..(area.x + area.width).min(clip.x + clip.width).min(self.width) {
                let under = &mut self.dots[(y * self.width + x) as usize];
                *under = dot(x, y, *under);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shaken(path: &[(f64, f64)]) -> bool {
        let mut shake = Shake::default();
        shake.start(path[0].0);
        path.iter().any(|(x, at)| shake.go(*x, *at))
    }
    #[test]
    fn shaking_is_fast_turns_that_go_far_enough() {
        let path = |far: f64, step: f64| (0..60).map(|n| (500.0 + far * (f64::from(n) * 0.8).sin(), f64::from(n) * step)).collect::<Vec<_>>();
        assert!(shaken(&path(40.0, 0.02)));
        assert!(!shaken(&path(12.0, 0.02)), "手抖");
        assert!(!shaken(&path(40.0, 0.2)), "慢慢来回挪");
        assert!(!shaken(&(0..100).map(|n| (f64::from(n) * 20.0, f64::from(n) * 0.01)).collect::<Vec<_>>()), "一直往一边拖");
        // 左边那块屏的坐标是负的
        assert!(shaken(&path(40.0, 0.02).into_iter().map(|(x, at)| (x - 3000.0, at)).collect::<Vec<_>>()));
    }

    #[test]
    fn appears_near_the_pointer_and_inside_the_screen() {
        let screen = Area { x: -1920, y: 0, width: 1920, height: 1040 };
        assert_eq!(place(None, false, (0, 0), screen, 1.0), Area { x: -320, y: 410, width: 300, height: 220 });
        assert_eq!(place(None, true, (-1000, 500), screen, 1.0), Area { x: -976, y: 390, width: 300, height: 220 });
        assert_eq!(place(None, true, (-10, 5), screen, 1.0), Area { x: -334, y: 0, width: 300, height: 220 }, "右边放不下就放左边");
        assert_eq!(place(None, true, (-1000, 500), screen, 2.0), Area { x: -952, y: 280, width: 600, height: 440 });
        let kept = Frame { x: -100, y: 900, width: 400.0, height: 300.0 };
        assert_eq!(place(Some(kept), false, (0, 0), screen, 1.0), Area { x: -400, y: 740, width: 400, height: 300 });
        assert_eq!(place(Some(Frame { width: 1.0, height: 9000.0, ..kept }), false, (0, 0), screen, 1.0).height, 1040);
    }

    #[test]
    fn takes_the_most_useful_form() {
        let made = |names: &[&str]| names.iter().map(|name| (*name).to_owned()).collect::<Vec<_>>();
        assert_eq!(take(true, &made(&["a.png"]), true, true, true), Some(Take::Files));
        assert_eq!(take(false, &made(&["a.png"]), true, true, true), Some(Take::Made));
        assert_eq!(take(false, &made(&["网页.URL"]), true, true, false), Some(Take::Link), "拖的是链接");
        assert_eq!(take(false, &made(&["a.url"]), false, true, false), Some(Take::Made));
        assert_eq!((take(false, &[], false, true, true), take(false, &[], false, false, true), take(false, &[], false, false, false)), (Some(Take::Text), Some(Take::Picture), None));
        assert!(is_link("https://a.b/c?d") && !is_link("https://") && !is_link("看 https://a.b") && !is_link("https://a.b c") && !is_link("ftp://a"));
        assert_eq!((usual(r"\\?\C:\图"), usual(r"\\?\UNC\nas\a"), usual(r"D:\a")), (r"C:\图".into(), r"\\nas\a".into(), r"D:\a".into()));
        assert_eq!((allowed(true, false), allowed(true, true), allowed(false, true)), (1, 2, 5));
    }

    #[test]
    fn names_from_others_cannot_climb_out() {
        for (said, name) in [("..\\..\\a.png", "a.png"), ("C:\\x\\图 1.png", "图 1.png"), ("a:b?.txt", "a_b_.txt"), ("..", "_"), ("", "_"), ("con.txt", "_con.txt"), ("COM1", "_COM1"), ("comet.txt", "comet.txt"), ("a.", "a"), (".png", ".png")] {
            assert_eq!(file_name(said), name, "{said}");
        }
        assert_eq!(file_name(&format!("{}.png", "长".repeat(300))).chars().count(), 104);
        // 两个：一个文件，一个文件夹
        let mut data = 2u32.to_le_bytes().to_vec();
        for (name, folder) in [("图\\一.png", false), ("夹", true)] {
            let mut one = vec![0u8; 592];
            one[0] = 4;
            one[36] = if folder { 0x10 } else { 0x20 };
            for (n, unit) in name.encode_utf16().enumerate() {
                one[72 + n * 2..74 + n * 2].copy_from_slice(&unit.to_le_bytes());
            }
            data.extend(one);
        }
        assert_eq!(made_names(&data), [Some("一.png".to_owned()), None]);
        assert!(made_names(&[]).is_empty() && made_names(&9u32.to_le_bytes()).is_empty());
    }

    #[test]
    fn a_picture_on_the_clipboard_becomes_a_file() {
        // 2×1，32 位：一格红，一格蓝
        let mut dib = vec![0u8; 40];
        for (at, number) in [(0, 40u32), (4, 2), (8, 1), (12, 1 | 32 << 16)] {
            dib[at..at + 4].copy_from_slice(&number.to_le_bytes());
        }
        dib.extend([0, 0, 255, 255, 255, 0, 0, 255]);
        let read = image::load_from_memory_with_format(&bmp(&dib).unwrap(), image::ImageFormat::Bmp).unwrap().to_rgb8();
        assert_eq!((read.dimensions(), read.get_pixel(0, 0).0, read.get_pixel(1, 0).0), ((2, 1), [255, 0, 0], [0, 0, 255]));
        assert!(bmp(&[1, 2, 3]).is_none());
    }

    #[test]
    fn cells_are_found_where_they_are_drawn() {
        let mut board = Board { width: 300.0, height: 220.0, count: 8, foot: true, scroll: 0.0, scale: 1.5 };
        assert_eq!(board.columns(), 3);
        for scroll in [0.0, 40.0] {
            board.scroll = scroll;
            for n in 0..8 {
                let cell = board.cell(n);
                let (x, y) = (cell.x + cell.width / 2, cell.y + cell.height / 2);
                assert_eq!(board.at(x, y), if board.grid().holds(x, y) { Spot::Item(n) } else { Spot::Bar });
            }
        }
        for (n, button) in BUTTONS.into_iter().enumerate() {
            let area = board.button(n);
            assert_eq!(board.at(area.x + 2, area.y + 2), Spot::Button(button));
            assert!(area.x + area.width <= 450);
        }
        assert_eq!(board.at(30, 20), Spot::All);
        assert_eq!(board.clamped(1e9), 8.0 + 3.0 * 104.0 - 4.0 - 154.0);
        board.scroll = 0.0;
        let last = board.showing(7);
        assert!(last > 0.0 && last <= board.clamped(1e9) && board.showing(0) == 0.0);
        assert!(board.bar().is_some());
        board.count = 0;
        assert_eq!((board.at(30, 20), board.at(200, 200), board.bar()), (Spot::Bar, Spot::Bar, None));
    }

    #[test]
    fn picks_like_the_system_does() {
        let mut picked = Picked::default();
        let all = |picked: &Picked| picked.all.iter().copied().collect::<Vec<_>>();
        picked.press(2, false, false);
        picked.press(5, false, true);
        assert_eq!(all(&picked), [2, 3, 4, 5]);
        picked.press(3, true, false);
        assert_eq!(all(&picked), [2, 4, 5]);
        picked.press(0, false, false);
        assert_eq!((picked.step(1, 3), picked.step(5, 3), picked.step(-9, 3), picked.step(1, 0)), (Some(1), Some(2), Some(0), None));
    }

    #[test]
    fn long_names_lose_their_middle() {
        let fits = |text: &str| text.chars().count() <= 9;
        assert_eq!(shortened("短.png", &fits), "短.png");
        assert_eq!(shortened("一二三四五六七八九十.png", &fits), "一二三四….png");
        assert_eq!(shortened("abc", &|_| false), "…");
        assert_eq!(Item { path: Some("C:\\a\\b.txt".into()), ..Default::default() }.title(), "b.txt");
        assert_eq!(Item { text: Some("  字\n ".into()), ..Default::default() }.title(), "字");
    }

    #[test]
    fn paints_without_leaving_the_sheet() {
        let mut dots = vec![0xff00_0000u32; 100];
        let mut sheet = Sheet { dots: &mut dots, width: 10, height: 10 };
        let whole = Area { x: 0, y: 0, width: 10, height: 10 };
        sheet.round(Area { x: 0, y: 0, width: 10, height: 10 }, 5.0, 0xffff_ffff, whole);
        sheet.round(Area { x: -50, y: -50, width: 20, height: 20 }, 3.0, 0xffff_ffff, whole);
        assert_eq!((sheet.dots[0], sheet.dots[55]), (0xff00_0000, 0xffff_ffff));
        let half = Picture { dots: vec![0x8080_0000; 4], width: 2, height: 2 };
        sheet.paste(&half, 9, 9, 255, whole);
        sheet.paste(&half, 4, 4, 255, whole);
        assert_eq!(sheet.dots[44], 0xffff_7f7f);
        let before = sheet.dots.to_vec();
        sheet.paste(&half, 4, 0, 255, Area { x: 0, y: 5, width: 10, height: 5 });
        assert_eq!(sheet.dots, before, "画不到格子外面");
    }
}
