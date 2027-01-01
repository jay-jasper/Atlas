//! 工具条、尺寸条、下面那条：有哪些按钮、各在哪。只排位置，画在 `win/face.rs`。
//! 键不写在图标下面，停上去才说；收起来的，键照样能按。

use tool::say;

use crate::{editor::{Shared, Sizes}, geo::{Point, Rect, Size, rect, size}, marks::{INKS, Kind, measure}, pixels::Ink};

/// 完成后做什么。字母就是按键。
pub fn goal(key: char) -> Option<(&'static str, String)> {
    let (icon, zh, en) = match key {
        'c' => ("copy", "复制", "Copy"),
        's' => ("save", "保存", "Save"),
        'e' => ("save-as", "另存为…", "Save as…"),
        'p' => ("pin", "贴在屏幕上", "Pin to screen"),
        't' => ("text", "识别文字", "Read text"),
        'l' => ("translate", "翻译", "Translate"),
        'x' => ("hide", "自动打码", "Redact"),
        'b' => ("window", "在窗口中编辑、添加背景", "Edit in a window, add a background"),
        'u' => ("upload", "上传", "Upload"),
        'q' => ("chat", "询问 AI", "Ask AI"),
        'w' => ("scroll", "滚动截图", "Scrolling capture"),
        _ => return None,
    };
    Some((icon, say(zh, en)))
}
const GOALS: &str = "septlxbuqw";

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum More { Tools, Goals }
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Style {
    /// 只有图标，或者图标加字。
    Plain,
    /// 唯一亮的那个：复制。
    Main,
    Dot(Ink),
    /// 填数字的格子。
    Field,
    /// 只是一根竖线、一段字，点不了。
    Line,
    Words,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Button {
    pub id: String,
    pub icon: &'static str,
    pub text: String,
    /// 后面淡一点的字，是键。
    pub key: String,
    pub name: String,
    pub frame: Rect,
    pub on: bool,
    pub style: Style,
}
impl Button {
    pub fn shift(mut self, by: Point) -> Button {
        self.frame = self.frame.shift(by.x, by.y);
        self
    }
    /// 点得了。
    pub fn live(&self) -> bool {
        !matches!(self.style, Style::Line | Style::Words)
    }
}
/// 横着排的一行。
#[derive(Default)]
struct Row {
    x: f64,
    all: Vec<Button>,
}
impl Row {
    fn put(&mut self, id: &str, icon: &'static str, name: &str, key: &str, w: f64, h: f64, style: Style) -> &mut Button {
        self.all.push(Button { id: id.into(), icon, text: String::new(), key: key.into(), name: name.into(), frame: rect(self.x, (30.0 - h) / 2.0, w, h), on: false, style });
        self.x += w + 2.0;
        self.all.last_mut().unwrap()
    }
    fn icon(&mut self, id: &str, icon: &'static str, name: &str, key: &str, on: bool) {
        self.put(id, icon, name, key, 30.0, 30.0, Style::Plain).on = on;
    }
    fn hair(&mut self) {
        self.put("", "", "", "", 1.0, 18.0, Style::Line);
    }
    /// 这一行有多宽，放到第几行去。
    fn at(self, x: f64, y: f64) -> (f64, Vec<Button>) {
        ((self.x - 2.0).max(0.0), self.all.into_iter().map(|b| b.shift(Point { x, y })).collect())
    }
}
/// 工具条现在该是什么样。
pub struct Look<'a> {
    pub kind: Option<Kind>,
    pub ink: Ink,
    pub width: f64,
    pub using: bool,
    pub plate: bool,
    /// 点中的是一个窗口才有“只拍这个窗口”，真的是正单独拍着它。
    pub only: Option<bool>,
    pub more: Option<More>,
    pub whole: bool,
    pub note: Option<&'a str>,
}
pub fn kind_icon(kind: Kind) -> &'static str {
    ["box", "oval", "arrow", "line", "pen", "light", "type", "number", "cover", "mosaic", "spot", "loupe"][kind as usize]
}
pub fn tools(s: &Shared, look: &Look) -> (Size, Vec<Button>) {
    let shown = Kind::shown(&s.tools);
    let (front, extra): (Vec<Kind>, Vec<Kind>) = shown.into_iter().partition(|k| s.tools.contains(k.key()));
    let places: Vec<char> = GOALS.chars().filter(|k| s.allow.contains(*k) && !(look.whole && *k == 'w')).collect();
    let mark = |row: &mut Row, kind: Kind| row.icon(kind.key(), kind_icon(kind), &kind.name(), &kind.typed(&s.tools).to_uppercase(), look.using && look.kind == Some(kind));
    let go = |row: &mut Row, key: char| if let Some((icon, name)) = goal(key) { row.icon(&key.to_string(), icon, &name, &key.to_uppercase().to_string(), false) };

    let mut first = Row::default();
    front.iter().for_each(|k| mark(&mut first, *k));
    // 拿的是收起来的那几样，“更多”就换成它的样子
    let away = look.kind.filter(|k| look.using && extra.contains(k));
    if !extra.is_empty() { first.icon("tools", away.map_or("more", kind_icon), &say("更多标注工具", "More annotation tools"), "", look.more == Some(More::Tools) || away.is_some()) }
    first.hair();
    first.icon("undo", "undo", &say("撤销", "Undo"), "Ctrl+Z", false);
    first.hair();
    if let Some(on) = look.only { first.icon("o", "window", &say("仅截取此窗口，不含遮挡它的内容", "This window only, without what covers it"), "O", on) }
    s.front.chars().filter(|k| places.contains(k)).for_each(|k| go(&mut first, k));
    first.icon("goals", "down", &say("更多操作", "More actions"), "", look.more == Some(More::Goals));
    first.x += 6.0;
    let copy = say("复制", "Copy");
    let wide = measure(&copy, 13.0, true).w + measure("Enter", 11.0, false).w + 34.0;
    let main = first.put("c", "", &copy, "C  Enter", wide.ceil(), 30.0, Style::Main);
    (main.text, main.key) = (copy.clone(), "Enter".into());

    let mut second = Row::default();
    match look.more {
        Some(More::Tools) => extra.iter().for_each(|k| mark(&mut second, *k)),
        Some(More::Goals) => {
            places.iter().filter(|k| !s.front.contains(**k)).for_each(|k| go(&mut second, *k));
            second.icon("close", "close", &say("关闭", "Close"), "Esc", false);
        }
        // 聚光灯没有颜色粗细，马赛克只有格子大小，遮住只有颜色
        None => if let Some(kind) = look.kind.filter(|k| *k != Kind::Spot) {
            if kind != Kind::Mosaic {
                for (n, color) in INKS.iter().enumerate() { second.put(&format!("ink{n}"), "", &say(format!("颜色 {}", n + 1), format!("Color {}", n + 1)), &format!("Shift+{}", n + 1), 24.0, 26.0, Style::Dot(*color)).on = *color == look.ink }
                second.x += 8.0;
            }
            if kind != Kind::Hide {
                for (n, icon, zh, en) in [(2, "thin", "细", "Thin"), (3, "medium", "中", "Medium"), (6, "thick", "粗", "Thick")] { second.put(&format!("width{n}"), icon, &say(zh, en), "[ ]", 24.0, 26.0, Style::Plain).on = look.width == f64::from(n) }
                second.put("", "", "", "", 22.0, 26.0, Style::Words).text = (look.width as i64).to_string();
                second.x += 8.0;
            }
            if kind == Kind::Text { second.icon("d", "plate", &say("文字底色", "Fill behind text"), "D", look.plate) }
            if s.twins && matches!(kind, Kind::Hide | Kind::Mosaic) { second.icon("v", "find", &say("遮盖图中相同的文字", "Cover the same text elsewhere"), "V", false) }
        },
    }
    let (wide, mut all) = first.at(6.0, 5.0);
    let mut y = 39.0;
    let (more, buttons) = second.at(6.0, y);
    let wide = wide.max(more);
    if !buttons.is_empty() { all.extend(buttons); y += 34.0 }
    if let Some(note) = look.note {
        // 一行放不下就多放几行
        let one = measure(note, 12.0, false);
        let lines = (one.w * 1.08 / (wide - 8.0)).ceil().max(1.0);
        let tall = lines * one.h.max(16.0) + 4.0;
        all.push(Button { id: String::new(), icon: "", text: note.into(), key: String::new(), name: String::new(), frame: rect(10.0, y, wide - 8.0, tall), on: false, style: Style::Words });
        y += tall + 4.0;
    }
    (size(wide + 12.0, y + 1.0), all)
}

pub const RATIOS: [(Option<f64>, &str); 6] = [(None, ""), (Some(1.0), "1:1"), (Some(4.0 / 3.0), "4:3"), (Some(1.5), "3:2"), (Some(16.0 / 9.0), "16:9"), (Some(9.0 / 16.0), "9:16")];
/// 框上面的尺寸条：输入宽高，锁比例。平时只露出现在的比例，点了才摊开。
pub fn sizes(now: &Sizes, (w, h): (i64, i64), ratio: Option<f64>) -> (Size, Vec<Button>) {
    let mut row = Row::default();
    for (n, (value, name)) in [(w, say("宽，像素", "Width in pixels")), (h, say("高，像素", "Height in pixels"))].into_iter().enumerate() {
        if n == 1 { row.put("", "", "", "", 12.0, 22.0, Style::Words).text = "×".into() }
        let field = row.put(&format!("field{n}"), "", &name, "Tab", 50.0, 22.0, Style::Field);
        field.on = now.field == Some(n);
        field.text = if now.field.is_some() { now.text[n].clone() } else { value.to_string() };
    }
    row.x += 6.0;
    for (n, (one, name)) in RATIOS.iter().enumerate().filter(|(_, r)| now.wide || r.0 == ratio) {
        let text = if !name.is_empty() { name.to_string() } else if now.wide { say("自由", "Free") } else { say("比例", "Ratio") };
        let wide = measure(&text, 11.0, false).w.ceil() + 14.0;
        let tip = if one.is_none() { say("不锁定比例", "Any proportions") } else { say(format!("比例 {name}"), format!("Ratio {name}")) };
        let button = row.put(&if now.wide { format!("ratio{n}") } else { "wide".into() }, "", &tip, "", wide, 22.0, Style::Plain);
        (button.text, button.on) = (text, *one == ratio);
    }
    let (wide, all) = row.at(6.0, 0.0);
    (size(wide + 12.0, 30.0), all)
}

/// 还没框的时候，屏幕下面那条：不拖、不点窗口，还能干什么。开始拖就收起来。
pub fn ways(s: &Shared) -> (Size, Vec<Button>) {
    let groups: [&[(&str, &'static str, &str, &str)]; 3] = [
        &[("a", "screen", "全屏", "Screen"), ("r", "again", "上次区域", "Last area"), ("d", "timer", "延时", "Delay")],
        &[("w", "scroll", "长图", "Scrolling"), ("t", "text", "识别文字", "Read text"), ("x", "hide", "打码", "Redact")],
        &[("v", "record", "录屏", "Record")],
    ];
    let can = |key: &str| match key { "r" => !s.regions.is_empty(), "v" => s.record, "w" | "t" | "x" => s.allow.contains(key), _ => true };
    let mut row = Row::default();
    for group in groups {
        let some: Vec<_> = group.iter().filter(|b| can(b.0)).collect();
        if some.is_empty() { continue }
        if !row.all.is_empty() { row.x += 2.0; row.hair(); row.x += 2.0 }
        for (key, icon, zh, en) in some {
            let (name, short) = (say(*zh, *en), if *key == "v" { String::new() } else { key.to_uppercase() });
            let wide = measure(&name, 13.0, false).w + measure(&short, 11.0, false).w + 50.0;
            let button = row.put(key, icon, &name, &short, wide.ceil(), 32.0, Style::Plain);
            (button.text, button.on) = (name, s.preset.is_some_and(|p| key.starts_with(p)));
            row.x += 2.0;
        }
    }
    let (wide, all) = row.at(7.0, 7.0);
    (size(wide + 12.0, 44.0), all)
}
