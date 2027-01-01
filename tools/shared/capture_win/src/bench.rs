//! 编辑窗口右边那栏：挑背景，给每个编号写一句。只管有哪些东西、点了怎样，画在 `win/face.rs`。

use tool::say;

use crate::{dress::{Style, canvas}, geo::{Point, Rect, pt, rect}, marks::{Kind, Mark, measure}};

pub const WIDE: f64 = 268.0;
const EDGE: f64 = 20.0;
const ROOM: f64 = WIDE - EDGE * 2.0;
/// 能挑的背景。空的是不垫。
pub const BACKS: [(Option<&str>, &str, &str); 9] = [
    (None, "无", "None"), (Some("auto"), "从图片取色", "From the image"), (Some("#FFFFFF"), "白", "White"), (Some("#1E1F22"), "深灰", "Dark gray"), (Some("none"), "透明", "Transparent"),
    (Some("#8EC5FC,#5B7FDB"), "天空", "Sky"), (Some("#F6D365,#F08A5D"), "落日", "Sunset"), (Some("#A8E6CF,#3A9188"), "湖水", "Lake"), (Some("#D9C2F0,#7A5BB5"), "薰衣草", "Lavender"),
];
const RATIOS: [(f64, &str); 6] = [(0.0, ""), (16.0 / 9.0, "16:9"), (4.0 / 3.0, "4:3"), (1.0, "1:1"), (0.75, "3:4"), (9.0 / 16.0, "9:16")];
/// 三条滑块：最大多少。
const MOST: [f64; 3] = [0.2, 0.06, 1.0];

#[derive(Clone, Debug, PartialEq)]
pub enum What {
    Title(String),
    Back(usize, bool),
    /// 第几条滑块、名字、现在在 0 到 1 的哪里。
    Slide(usize, String, f64),
    Ratio(usize, String, bool),
    /// 编号的说明：第几个标注、编号、写了什么、正在写。
    Note(usize, usize, String, bool),
    Give(String),
    Tip(String),
}
#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub what: What,
    pub frame: Rect,
}
/// 点了以后要外面做的。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Did { Nothing, Changed, Give }

pub struct Side {
    /// 空的是不垫背景。
    pub style: Option<Style>,
    /// 挑过的，关了背景再打开还是这样。
    pub last: Style,
    /// 正在写第几个标注的说明。
    pub field: Option<usize>,
    sliding: Option<usize>,
    pub scroll: f64,
    tall: f64,
}
impl Side {
    pub fn new(last: Style, on: bool) -> Side {
        Side { style: on.then(|| last.clone()), last, field: None, sliding: None, scroll: 0.0, tall: 0.0 }
    }
    /// 从上往下排，左上角是这一栏的 0,0。
    pub fn items(&mut self, marks: &[Mark]) -> Vec<Item> {
        let mut out = vec![];
        let mut y = 20.0 - self.scroll;
        let mut put = |what, x: f64, y: f64, w: f64, h: f64| out.push(Item { what, frame: rect(x, y, w, h) });
        put(What::Title(say("背景", "Background")), EDGE, y, ROOM, 18.0);
        y += 28.0;
        for (n, back) in BACKS.iter().enumerate() {
            let on = back.0 == self.style.as_ref().map(|s| s.back.as_str());
            put(What::Back(n, on), EDGE + (n % 5) as f64 * 46.0, y + (n / 5) as f64 * 42.0, 40.0, 36.0);
        }
        y += 92.0;
        if self.style.is_some() {
            for (n, (name, now)) in [(say("留白", "Padding"), self.last.pad), (say("圆角", "Corners"), self.last.radius), (say("阴影", "Shadow"), self.last.shadow)].into_iter().enumerate() {
                put(What::Slide(n, name, (now / MOST[n]).clamp(0.0, 1.0)), EDGE, y, ROOM, 24.0);
                y += 30.0;
            }
            put(What::Tip(say("比例", "Ratio")), EDGE, y, ROOM, 16.0);
            y += 20.0;
            for (n, (ratio, name)) in RATIOS.iter().enumerate() {
                let name = if name.is_empty() { say("跟随图片", "Same as image") } else { name.to_string() };
                put(What::Ratio(n, name, (self.last.ratio - ratio).abs() < 0.001), EDGE + (n % 3) as f64 * 77.0, y + (n / 3) as f64 * 30.0, 74.0, 26.0);
            }
            y += 70.0;
        }
        let mut numbers: Vec<(usize, &Mark)> = marks.iter().enumerate().filter(|(_, m)| m.kind == Kind::Number).collect();
        numbers.sort_by_key(|(_, m)| m.number);
        if !numbers.is_empty() {
            y += 10.0;
            put(What::Title(say("编号", "Numbers")), EDGE, y, ROOM, 18.0);
            y += 28.0;
            for (n, mark) in numbers {
                put(What::Note(n, mark.number, mark.text.clone(), self.field == Some(n)), EDGE, y, ROOM, 28.0);
                y += 34.0;
            }
            put(What::Give(say("复制给编程助手", "Copy for a coding agent")), EDGE, y + 6.0, ROOM, 32.0);
            y += 48.0;
            let tip = say("复制的是文字，包括图片的保存位置、每个编号在图中的位置和你写的说明。可粘贴到 Claude Code 或 Codex 中使用。", "Copies text: where the image is saved, where each number sits, and what you wrote. Paste it into Claude Code or Codex.");
            let lines = (measure(&tip, 11.0, false).w * 1.1 / ROOM).ceil();
            put(What::Tip(tip), EDGE, y, ROOM, lines * 16.0);
            y += lines * 16.0;
        }
        self.tall = y + self.scroll + 20.0;
        out
    }
    pub fn wheel(&mut self, by: f64, room: f64) {
        self.scroll = (self.scroll - by * 48.0).min(self.tall - room).max(0.0);
    }
    pub fn down(&mut self, p: Point, marks: &[Mark]) -> Did {
        self.field = None;
        let Some(hit) = self.items(marks).into_iter().find(|i| i.frame.has(p)) else { return Did::Nothing };
        match hit.what {
            What::Back(n, _) => {
                self.style = BACKS[n].0.map(|back| { self.last.back = back.into(); self.last.clone() });
                Did::Changed
            }
            What::Slide(n, ..) => { self.sliding = Some(n); self.dragged(p) }
            What::Ratio(n, ..) => { self.last.ratio = RATIOS[n].0; self.style = Some(self.last.clone()); Did::Changed }
            What::Note(n, ..) => { self.field = Some(n); Did::Nothing }
            What::Give(_) => Did::Give,
            _ => Did::Nothing,
        }
    }
    pub fn dragged(&mut self, p: Point) -> Did {
        let Some(n) = self.sliding else { return Did::Nothing };
        let (x, w) = slide_at();
        let v = ((p.x - x) / w).clamp(0.0, 1.0) * MOST[n];
        *[&mut self.last.pad, &mut self.last.radius, &mut self.last.shadow][n] = v;
        self.style = Some(self.last.clone());
        Did::Changed
    }
    pub fn up(&mut self) {
        self.sliding = None;
    }
    /// 回车去下一个编号，最后一个就回到图上。
    pub fn next(&mut self, marks: &[Mark]) {
        let now = self.field.and_then(|n| marks.get(n)).map_or(0, |m| m.number);
        self.field = marks.iter().enumerate().filter(|(_, m)| m.kind == Kind::Number && m.number > now).min_by_key(|(_, m)| m.number).map(|(n, _)| n);
    }
    /// 垫好背景的整张有多大，图放在中间。
    pub fn framed(&self, b: Rect) -> Rect {
        let Some(style) = &self.style else { return b };
        let all = canvas(b.size(), style).0;
        rect(b.mid().x - all.w / 2.0, b.mid().y - all.h / 2.0, all.w, all.h)
    }
}
/// 滑块的槽从哪到哪。
pub fn slide_at() -> (f64, f64) {
    (EDGE + 64.0, ROOM - 72.0)
}
/// 给编程助手的话：图在哪，每个编号在图上的哪个像素，要改什么。`all` 是成品那块，`dots` 是一点几个像素。
pub fn brief(file: &str, marks: &[Mark], all: Rect, dots: f64) -> String {
    let mut numbers: Vec<&Mark> = marks.iter().filter(|m| m.kind == Kind::Number).collect();
    numbers.sort_by_key(|m| m.number);
    let lines = numbers.into_iter().map(|m| {
        let at = m.tip().unwrap_or(m.points[0]);
        let p = pt(((at.x - all.x) * dots).round(), ((at.y - all.y) * dots).round());
        format!("{}. (x {}, y {}) {}", m.number, p.x, p.y, m.text.trim()).trim_end().to_owned()
    });
    [format!("{}{file}", say("请看这张截图：", "Look at this screenshot: ")), say("图中标有编号，位置以像素为单位，左上角为 0,0：", "It has numbered marks. Positions are in pixels from the top left (0,0):")].into_iter().chain(lines).collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::marks::INKS;
    fn numbers() -> Vec<Mark> {
        [(2, 50.0, "改大"), (1, 10.0, "")].map(|(n, x, text)| Mark { number: n, text: text.into(), ..Mark::new(Kind::Number, pt(x, 20.0), INKS[0], 3.0) }).into()
    }

    #[test]
    fn picks_a_background_and_slides() {
        let mut side = Side::new(Style::read("{}").unwrap(), false);
        let at = |side: &mut Side, want: fn(&What) -> bool| side.items(&[]).into_iter().find(|i| want(&i.what)).unwrap().frame;
        assert!(!side.items(&[]).iter().any(|i| matches!(i.what, What::Slide(..))), "没垫背景就没有滑块");
        let sky = at(&mut side, |w| matches!(w, What::Back(5, _)));
        assert_eq!(side.down(sky.mid(), &[]), Did::Changed);
        assert_eq!(side.style.as_ref().unwrap().back, "#8EC5FC,#5B7FDB");
        let pad = at(&mut side, |w| matches!(w, What::Slide(0, ..)));
        side.down(pt(slide_at().0 + slide_at().1 / 2.0, pad.mid().y), &[]);
        assert!((side.style.as_ref().unwrap().pad - 0.1).abs() < 1e-9);
        side.dragged(pt(9999.0, 0.0));
        side.up();
        assert_eq!((side.dragged(pt(0.0, 0.0)), side.last.pad), (Did::Nothing, 0.2));
        assert_eq!(side.framed(rect(100.0, 100.0, 200.0, 100.0)), rect(80.0, 80.0, 240.0, 140.0));
        let none = at(&mut side, |w| matches!(w, What::Back(0, _)));
        side.down(none.mid(), &[]);
        assert_eq!(side.style, None);
    }
    #[test]
    fn notes_go_in_order() {
        let (mut side, marks) = (Side::new(Style::read("{}").unwrap(), false), numbers());
        let first = side.items(&marks).into_iter().find(|i| matches!(i.what, What::Note(..))).unwrap();
        assert_eq!(first.what, What::Note(1, 1, String::new(), false));
        side.down(first.frame.mid(), &marks);
        side.next(&marks);
        assert_eq!(side.field, Some(0));
        side.next(&marks);
        assert_eq!(side.field, None);
        let text = brief("C:\\a.png", &marks, rect(5.0, 10.0, 100.0, 100.0), 2.0);
        assert!(text.ends_with("1. (x 10, y 20)\n2. (x 90, y 20) 改大"), "{text}");
    }
}
