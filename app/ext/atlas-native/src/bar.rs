//! 每个工具自己的图标：Mac 在菜单栏，Windows 在托盘。放哪些由界面定，画什么由工具给，点了告诉界面。
//! 这里是两边共用的：内容长什么样、放不下时挑哪一样。画在 `bar_mac.rs` 和 `win/bar.rs`。
//! NSH 的 `Tray` 整个程序只有一个，留给 Atlas 自己。

use std::{cell::RefCell, collections::{HashMap, HashSet}, path::{Path, PathBuf}};

use serde::Deserialize;

use crate::tools::runner::Main;

#[cfg_attr(target_os = "macos", path = "bar_mac.rs")]
#[cfg_attr(windows, path = "win/bar.rs")]
mod system;
#[cfg(windows)]
pub use system::hear;
#[cfg(any(windows, test))]
#[path = "win/bar_rules.rs"]
pub mod rules;

/// 哪个工具的哪个图标。主图标的第二个是空的。
pub type Key = (String, String);

/// 曲线最多几格，文字最长几个字，一共最多几样。不是限制工具，只防写错了的把整条菜单栏撑爆。
const MOST: usize = 200;
const LONG: usize = 200;
const PARTS: usize = 40;
/// 正在忙时转一圈分几步，一步多久。
pub const TURNS: u32 = 12;
pub const TURN_MS: u64 = 85;

/// 图标里的一样东西，从左到右排。
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Part {
    #[serde(flatten)]
    pub what: What,
    /// 只把这一样画成红的。
    #[serde(default)]
    pub alert: bool,
    /// 认不出的当没写。
    #[serde(default, deserialize_with = "color")]
    pub color: Option<Color>,
    /// 文字最宽会是什么，照它留地方，数字变长时左边的图标不动。
    #[serde(default)]
    pub wide: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    /// 系统符号的名字。
    Symbol(String),
    /// 包里的图标，白色线条。
    Icon(String),
    /// 彩色图，不上色。包里的，或者 `data:` 开头的整张图。
    Image(String),
    Text(String),
    /// 上下两行小字，例如上传和下载。
    Lines([String; 2]),
    /// 一条曲线，每格 0 到 1，新的在右边；给几格就画几格宽。
    Graph(Vec<f64>),
    /// 一根竖着的量条，0 到 1。
    Meter(f64),
    /// 圆环进度，0 到 1。
    Ring(f64),
}

/// 有名字的几种跟着系统的深浅变，别的写 `#rrggbb`，一直是那个颜色。
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Color {
    Exact([u8; 3]),
    Red,
    Orange,
    Yellow,
    Green,
    Blue,
    Purple,
    Gray,
}
fn color<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Option<Color>, D::Error> {
    Ok(serde_json::Value::deserialize(from)?.as_str().and_then(|name| Some(match name {
        "red" => Color::Red,
        "orange" => Color::Orange,
        "yellow" => Color::Yellow,
        "green" => Color::Green,
        "blue" => Color::Blue,
        "purple" => Color::Purple,
        "gray" => Color::Gray,
        _ => {
            let hex = name.strip_prefix('#').filter(|hex| hex.len() == 6)?;
            let [_, r, g, b] = u32::from_str_radix(hex, 16).ok()?.to_be_bytes();
            Color::Exact([r, g, b])
        }
    })))
}

/// 图在哪：包里的读文件，`data:` 的直接解开。太大的不要。
pub fn bytes(folder: &Path, image: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    const BIG: u64 = 4 << 20;
    if let Some(rest) = image.strip_prefix("data:image/") {
        let (_, text) = rest.split_once(";base64,").filter(|(_, text)| text.len() as u64 <= BIG)?;
        return base64::engine::general_purpose::STANDARD.decode(text).ok();
    }
    let file = folder.join(image);
    std::fs::read(&file).ok().filter(|_| file.metadata().is_ok_and(|about| about.len() <= BIG))
}

/// 工具给的内容。没给就只有图标。
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Shown {
    pub parts: Vec<Part>,
    /// 鼠标停着时、读屏软件念的。
    pub tip: String,
    /// 要用户马上看一眼，整个画成红的。
    pub alert: bool,
    /// 按住往下拖有用。只有 Mac 收得到。
    pub drag: bool,
    /// 只放得下一个小方块时画哪一样。
    pub small: Option<Part>,
    /// 图标换成转着的圆环。
    pub busy: bool,
    /// 工具停了也留着。
    pub keep: bool,
}

/// 右键菜单里的一项，界面已经挑好、截好了。
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Item {
    /// 空的点不了：有 `items` 是子菜单，有字是小标题，什么都没有是分隔线。
    pub id: String,
    pub title: String,
    pub note: Option<String>,
    pub symbol: Option<String>,
    /// 包里的图标，完整的位置。
    pub icon: Option<PathBuf>,
    /// 彩色图，不上色，见 `bytes`。
    pub image: Option<String>,
    /// 现在的快捷键，例如 `ctrl+alt+left`。只是写给人看，菜单开着时按才算。
    pub keys: Option<String>,
    pub on: bool,
    pub off: bool,
    pub items: Vec<Item>,
}

/// 界面要放的一个图标。
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Wanted {
    pub tool: String,
    /// 工具的哪个图标，主图标是空的。
    #[serde(default)]
    pub which: String,
    /// 工具没给内容时画的图标，和它的包在哪。
    pub icon: Option<PathBuf>,
    pub folder: PathBuf,
    pub name: String,
    pub items: Vec<Item>,
    /// 还要收什么：`scroll`、`middle`、`drop`。
    #[serde(default)]
    pub hears: Vec<String>,
}
impl Wanted {
    pub fn key(&self) -> Key {
        (self.tool.clone(), self.which.clone())
    }
    pub fn hears(&self, what: &str) -> bool {
        self.hears.iter().any(|one| one == what)
    }
}

/// 只留放得下的。
pub fn tidy(mut shown: Shown) -> Shown {
    shown.parts.truncate(PARTS);
    let short = |text: &str| text.chars().take(LONG).collect::<String>();
    let part = |v: f64| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
    for one in shown.parts.iter_mut().chain(&mut shown.small) {
        one.wide = short(&one.wide);
        match &mut one.what {
            What::Text(text) => *text = short(text),
            What::Lines(lines) => lines.iter_mut().for_each(|line| *line = short(line)),
            What::Graph(all) => *all = all[all.len().saturating_sub(MOST)..].iter().map(|v| part(*v)).collect(),
            What::Meter(v) | What::Ring(v) => *v = part(*v),
            What::Symbol(_) | What::Icon(_) | What::Image(_) => {}
        }
    }
    // 不能指到包外面去
    let inside = |one: &Part| !matches!(&one.what, What::Icon(path) | What::Image(path) if !path.starts_with("data:image/") && !crate::tools::manifest::is_inside(path));
    shown.parts.retain(inside);
    shown.small = shown.small.filter(inside);
    shown.tip = shown.tip.chars().take(200).collect();
    shown
}

/// 一个小方块里画什么。
#[cfg(any(windows, test))]
#[derive(Debug, PartialEq)]
pub enum Square<'a> {
    Busy,
    Part(&'a Part),
    /// 工具自己的图标。
    Own,
}

/// 只放得下一样时挑最要紧的：工具说的、正在忙、要看一眼的、量出来的、很短的字、画着状态的符号。
#[cfg(any(windows, test))]
pub fn square(shown: &Shown) -> Square<'_> {
    if let Some(one) = &shown.small {
        return Square::Part(one);
    }
    if shown.busy {
        return Square::Busy;
    }
    let find = |fits: fn(&Part) -> bool| shown.parts.iter().find(|one| fits(one));
    find(|one| one.alert)
        .or_else(|| find(|one| matches!(one.what, What::Ring(_) | What::Meter(_) | What::Graph(_))))
        .or_else(|| find(|one| matches!(&one.what, What::Text(text) if (1..=3).contains(&text.trim().chars().count()))))
        // 有两个图的，后面那个才是现在怎样，例如“暂停”
        .or_else(|| shown.parts.iter().rfind(|one| matches!(one.what, What::Symbol(_) | What::Image(_) | What::Icon(_))))
        .map_or(Square::Own, Square::Part)
}

/// 鼠标停着时写什么。工具没写的，小方块里放不下的字补在名字后面。
#[cfg(any(windows, test))]
pub fn said(shown: &Shown, name: &str) -> String {
    if !shown.tip.is_empty() {
        return shown.tip.clone();
    }
    let words = shown.parts.iter().flat_map(|one| match &one.what {
        What::Text(text) => vec![text.trim()],
        What::Lines(lines) => lines.iter().map(|line| line.trim()).collect(),
        _ => vec![],
    });
    std::iter::once(name).chain(words).filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ")
}

thread_local! {
    static SHOWN: RefCell<HashMap<Key, Shown>> = RefCell::default();
    /// 工具停了还留着的。图标拿掉时它们也要清掉。
    static LEFT: RefCell<HashSet<Key>> = RefCell::default();
    /// 转到第几步，和有没有在转。
    static TURN: RefCell<(u32, bool)> = RefCell::default();
}

fn shown(key: &Key) -> Shown {
    SHOWN.with_borrow(|all| all.get(key).cloned()).unwrap_or_default()
}
fn turn() -> u32 {
    TURN.with_borrow(|(at, _)| *at)
}

/// 工具给了新内容。
pub fn set(main: Main, key: Key, new: Shown) {
    LEFT.with_borrow_mut(|left| left.remove(&key));
    if SHOWN.with_borrow_mut(|all| all.insert(key.clone(), new.clone())).as_ref() != Some(&new) {
        system::draw(main, &key);
        spin(main);
    }
}

/// 工具停了：说了要留的留着，别的回到只有图标。
pub fn stopped(main: Main, tool: &str) {
    let mine: Vec<Key> = SHOWN.with_borrow(|all| all.keys().filter(|key| key.0 == tool).cloned().collect());
    for key in mine {
        SHOWN.with_borrow_mut(|all| match all.get_mut(&key) {
            Some(one) if one.keep => {
                (one.busy, one.drag) = (false, false);
                LEFT.with_borrow_mut(|left| left.insert(key.clone()));
            }
            _ => _ = all.remove(&key),
        });
        system::draw(main, &key);
    }
}

/// 要放的就是这些，多的拿掉。
pub fn set_all(main: Main, wanted: Vec<Wanted>) {
    let here: HashSet<Key> = wanted.iter().map(Wanted::key).collect();
    LEFT.with_borrow_mut(|left| left.retain(|key| here.contains(key) || SHOWN.with_borrow_mut(|all| all.remove(key)).is_none()));
    system::set_all(main, wanted);
    spin(main);
}

/// 有图标在转才跑，都停了就不跑。
fn spin(main: Main) {
    if !TURN.with_borrow(|(_, on)| *on) && !turning(main).is_empty() {
        TURN.with_borrow_mut(|turn| turn.1 = true);
        next();
    }
}
fn turning(main: Main) -> Vec<Key> {
    system::placed(main).into_iter().filter(|key| SHOWN.with_borrow(|all| all.get(key).is_some_and(|one| one.busy))).collect()
}
fn next() {
    crate::tools::runner::later(std::time::Duration::from_millis(TURN_MS), |main| {
        let all = turning(main);
        TURN.with_borrow_mut(|turn| *turn = ((turn.0 + 1) % TURNS, !all.is_empty()));
        if !all.is_empty() {
            all.iter().for_each(|key| system::draw(main, key));
            next();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn given(what: Value) -> Shown {
        tidy(serde_json::from_value(what).unwrap())
    }

    #[test]
    fn keeps_what_fits() {
        let shown = given(json!({
            "parts": [{ "graph": (0..400).map(|i| i as f64).collect::<Vec<_>>() }, { "icon": "../secret.svg" }, { "text": "很".repeat(600), "color": "pink" }, { "meter": -3 }, { "ring": 9, "color": "green" }, { "image": "/etc/a.png" }, { "image": "data:image/png;base64,AAEC", "color": "#0A66d0" }],
            "small": { "image": "../a.png" },
        }));
        assert_eq!(shown.parts.len(), 5); // 包外面的图不要
        assert_eq!(shown.small, None);
        assert!(matches!(&shown.parts[0].what, What::Graph(all) if all.len() == MOST && all.iter().all(|v| *v == 1.0)));
        assert!(matches!(&shown.parts[1].what, What::Text(text) if text.chars().count() == LONG));
        assert_eq!((shown.parts[1].color, &shown.parts[2].what), (None, &What::Meter(0.0)));
        assert_eq!((shown.parts[3].color, &shown.parts[3].what), (Some(Color::Green), &What::Ring(1.0)));
        assert_eq!(shown.parts[4].color, Some(Color::Exact([10, 102, 208])));
        assert_eq!(bytes(Path::new("/"), "data:image/png;base64,AAEC"), Some(vec![0, 1, 2]));
    }

    #[test]
    fn picks_one_for_a_small_square() {
        let of = |what: Value| {
            let shown = given(what);
            match square(&shown) {
                Square::Part(one) => format!("{:?}", one.what),
                other => format!("{other:?}"),
            }
        };
        let meter = json!([{ "symbol": "cpu" }, { "text": "37%" }, { "meter": 0.5 }]);
        assert_eq!(of(json!({ "parts": meter })), "Meter(0.5)");
        assert_eq!(of(json!({ "parts": meter, "busy": true })), "Busy");
        assert_eq!(of(json!({ "parts": meter, "busy": true, "small": { "text": "3" } })), "Text(\"3\")");
        assert_eq!(of(json!({ "parts": [{ "meter": 0.5 }, { "text": "很烫了", "alert": true }] })), "Text(\"很烫了\")");
        assert_eq!(of(json!({ "parts": [{ "icon": "a.svg" }, { "text": "12:30" }] })), "Icon(\"a.svg\")");
        assert_eq!(of(json!({ "parts": [{ "icon": "a.svg" }, { "symbol": "pause.fill" }] })), "Symbol(\"pause.fill\")");
        assert_eq!(of(json!({ "parts": [{ "text": "12:30" }] })), "Own");
    }

    #[test]
    fn says_what_the_square_left_out() {
        let shown = given(json!({ "parts": [{ "text": " 12:30" }, { "lines": ["↑ 1 K", "↓ 2 K"] }] }));
        assert_eq!(said(&shown, "计时"), "计时 12:30 ↑ 1 K ↓ 2 K");
        assert_eq!(said(&given(json!({ "tip": "还有五分钟" })), "计时"), "还有五分钟");
    }
}
