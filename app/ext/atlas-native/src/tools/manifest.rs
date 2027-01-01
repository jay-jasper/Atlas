//! 工具的清单 `atlas.json`。不认识的字段忽略，不认识的权限和类别报错。

use std::{collections::BTreeMap, fmt};

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::permissions;

/// Atlas 提供的接口版本：主版本、次版本。
pub const API: (u32, u32) = (1, 9);
const MAX_ON_HOME: usize = 3;
pub const MAX_PICTURES: usize = 6;
/// 卡片里最多几条命令，几行内容。
const MAX_IN_WIDGET: usize = 8;
pub const WIDGET_ROWS: usize = 5;
/// 光标旁、屏幕底边、屏幕侧边，或者不要自己的窗口，在搜索面板里。
const WINDOWS: [&str; 4] = ["caret", "bottom", "side", "panel"];
const COLORS: [&str; 11] = ["pink", "red", "orange", "brown", "green", "teal", "blue", "indigo", "purple", "gray", "yellow"];
pub const CATEGORIES: [&str; 16] = [
    "launcher", "capture", "recording", "clipboard-text", "monitor", "desktop", "input", "files", "system", "audio", "speech",
    "ai", "productivity", "color", "developer", "automation",
];

/// 给人看的文字：一个字符串，或者按语言写。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Text {
    One(String),
    Many(BTreeMap<String, String>),
}

impl Default for Text {
    fn default() -> Self {
        Text::One(String::new())
    }
}

/// 语言标签换成好比的样子。中文按用哪种字分：`zh`、`zh-CN` 是 `zh-hans`，`zh-TW` 是 `zh-hant`。
fn plain_tag(tag: &str) -> String {
    let tag = tag.replace('_', "-").to_lowercase();
    let mut parts = tag.split('-');
    if parts.next() != Some("zh") {
        return tag;
    }
    let rest: Vec<_> = parts.collect();
    let old = !rest.contains(&"hans") && rest.iter().any(|p| ["hant", "tw", "hk", "mo"].contains(p));
    if old { "zh-hant" } else { "zh-hans" }.into()
}
fn base(tag: &str) -> &str {
    tag.split('-').next().unwrap_or(tag)
}

/// 有的几种里，用户最想看的是哪种。逐个找：一样的、去掉地区一样的、同一种语言的；都没有用英文，再没有用第一种。
pub fn closest<'a>(have: impl Iterator<Item = &'a str> + Clone, wanted: &[String]) -> Option<&'a str> {
    let find = |fits: &dyn Fn(&str) -> bool| have.clone().find(|tag| fits(&plain_tag(tag)));
    let near = |want: &String| {
        let want = plain_tag(want);
        let mut part = want.as_str();
        loop {
            if let Some(found) = find(&|tag| tag == part) {
                return Some(found);
            }
            let Some((shorter, _)) = part.rsplit_once('-') else { break };
            part = shorter;
        }
        find(&|tag| base(tag) == base(&want))
    };
    wanted.iter().find_map(near).or_else(|| find(&|tag| base(tag) == "en")).or_else(|| have.clone().next())
}

/// 清单按 Mac 写。Windows 上，按键的符号换成名字；`⌘` 在那边是 Windows 键。
#[cfg(any(windows, test))]
fn plain_keys(text: &str) -> String {
    let mut out = String::new();
    // 停掉全部按键规则的那一组，在 Windows 上不带 Windows 键
    let text = text.replace("⌃⌥⌘⎋", "Ctrl+Alt+Esc");
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let name = match c {
            '⌃' => "Ctrl",
            '⌥' => "Alt",
            '⇧' => "Shift",
            '⌘' => "Win",
            _ => {
                out.push(c);
                continue;
            }
        };
        out += name;
        if chars.peek().is_some_and(|next| next.is_alphanumeric() || "⌃⌥⇧⌘".contains(*next)) {
            out.push('+');
        }
    }
    out
}

/// 系统里东西的叫法，和 `sdk/src/words.ts` 的一样。
#[cfg(any(windows, test))]
#[rustfmt::skip]
const NAMES: &[(&str, &str)] = &[
    ("访达", "文件资源管理器"), ("Finder", "File Explorer"),
    ("系统设置", "设置"), ("System Settings", "Settings"),
    ("旁白", "讲述人"), ("VoiceOver", "Narrator"),
    ("废纸篓", "回收站"), ("the Trash", "the Recycle Bin"),
    ("The Trash", "The Recycle Bin"), ("Empty Trash", "Empty Recycle Bin"),
    ("这台 Mac", "这台电脑"), ("this Mac", "this PC"),
    ("your Mac", "your PC"), ("Your Mac", "Your PC"),
    ("登录项", "启动应用"), ("login items", "startup apps"), ("Login Items", "Startup Apps"),
    ("文本编辑", "记事本"), ("TextEdit", "Notepad"),
    ("菜单栏图标", "托盘图标"), ("从菜单栏", "从托盘"), ("在菜单栏", "在托盘"), ("menu bar icon", "tray icon"), ("Menu bar icon", "Tray icon"), ("from menu bar", "from the tray"), ("in the menu bar", "in the tray"),
    ("macOS", "Windows"),
];
/// 只有 Mac 能用的不换，不然“要 macOS”会变成“要 Windows”。
#[cfg(any(windows, test))]
fn for_windows(json: &str) -> String {
    #[derive(Deserialize)]
    struct Where {
        #[serde(default)]
        platforms: Vec<String>,
    }
    let keys = plain_keys(json);
    let here = serde_json::from_str::<Where>(json).is_ok_and(|m| m.platforms.is_empty() || m.platforms.iter().any(|p| p == "windows"));
    if here { NAMES.iter().fold(keys, |all, (mac, windows)| all.replace(mac, windows)) } else { keys }
}

impl Text {
    pub fn pick(&self, wanted: &[String]) -> &str {
        match self {
            Text::One(text) => text,
            Text::Many(all) => closest(all.keys().map(String::as_str), wanted).map_or("", |tag| &all[tag]),
        }
    }

    /// 用户的语言一种都没写时，给他看的是哪种。
    pub fn foreign(&self, wanted: &[String]) -> Option<&str> {
        let Text::Many(all) = self else { return None };
        let tag = closest(all.keys().map(String::as_str), wanted)?;
        let mine = |want: &String| base(&plain_tag(want)) == base(&plain_tag(tag));
        (!wanted.iter().any(mine)).then_some(tag)
    }

    /// 用户看得懂的几种，加上英文。拿来搜。
    pub fn known(&self, wanted: &[String]) -> Vec<&str> {
        match self {
            Text::One(text) => vec![text],
            Text::Many(all) => all.iter().filter(|(tag, _)| reads(tag, wanted)).map(|(_, text)| text.as_str()).collect(),
        }
    }

    pub fn all(&self) -> Vec<&str> {
        match self {
            Text::One(text) => vec![text],
            Text::Many(all) => all.values().map(String::as_str).collect(),
        }
    }

    /// 写了哪几种语言。只写了一种没说是哪种的，是空的。
    pub fn tags(&self) -> Vec<&str> {
        match self {
            Text::One(_) => vec![],
            Text::Many(all) => all.keys().map(String::as_str).collect(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.all().iter().all(|text| text.trim().is_empty())
    }
}

fn reads(tag: &str, wanted: &[String]) -> bool {
    let tag = plain_tag(tag);
    base(&tag) == "en" || wanted.iter().any(|w| base(&plain_tag(w)) == base(&tag))
}

/// 能搜到它的词：一个列表，或者按语言写。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Words {
    All(Vec<String>),
    Many(BTreeMap<String, Vec<String>>),
}
impl Default for Words {
    fn default() -> Self {
        Words::All(vec![])
    }
}
impl Words {
    pub fn known(&self, wanted: &[String]) -> Vec<&str> {
        match self {
            Words::All(all) => all.iter().map(String::as_str).collect(),
            Words::Many(all) => all.iter().filter(|(tag, _)| reads(tag, wanted)).flat_map(|(_, words)| words.iter().map(String::as_str)).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub id: String,
    pub title: Text,
    /// `view` 在面板里显示界面，`window` 打开工具自己的大窗口，`action` 只执行。
    #[serde(default)]
    pub mode: Mode,
    /// 建议的全局快捷键。用户在安装页看过、同意了才用。
    #[serde(default)]
    pub hotkey: Option<String>,
    /// 界面要不要搜索框。
    #[serde(default = "yes")]
    pub search: bool,
    /// 只由工具自己打开，搜索和设置里不列。
    #[serde(default)]
    pub hidden: bool,
    /// 只在这些系统上有这条命令，写法和清单的 `platforms` 一样；不写就是都有。
    #[serde(default)]
    pub platforms: Vec<String>,
    /// 能接收用户从别的工具转交来的什么：`text`、`files`。
    #[serde(default)]
    pub accepts: Vec<String>,
    #[serde(default)]
    pub keywords: Words,
    /// 包里的图标，白色线条。
    #[serde(default)]
    pub icon: Option<String>,
    /// 界面可以有自己的窗口：写一项设置的编号，它的值是 `WINDOWS` 里的一个。
    #[serde(default)]
    pub window: Option<String>,
    /// 移动窗口的命令会落在哪。
    #[serde(default)]
    pub preview: Option<Value>,
    /// 选中命令时，搜索框右边直接填的几格。
    #[serde(default)]
    pub arguments: Vec<Argument>,
}

/// 命令运行前能填的一格。没填也能运行，由工具决定怎么办。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Argument {
    pub id: String,
    pub title: Text,
    /// 密码：显示成圆点。
    #[serde(default)]
    pub secret: bool,
    /// 写了就是几个里选一个。
    #[serde(default)]
    pub options: Vec<Choice>,
}

const MAX_ARGUMENTS: usize = 3;
/// 搜索框边上放得下，编号不重。
pub fn arguments_fit(all: &[Argument]) -> bool {
    let mut seen = std::collections::HashSet::new();
    all.len() <= MAX_ARGUMENTS && all.iter().all(|a| is_name(&a.id) && seen.insert(&a.id) && !a.title.is_empty())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Action,
    View,
    Window,
}

/// 工具自己配的一套样子。`light`、`dark` 写一版也行。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Look {
    pub id: String,
    pub name: Text,
    #[serde(default)]
    pub font: Option<String>,
    #[serde(default)]
    pub light: Option<Palette>,
    #[serde(default)]
    pub dark: Option<Palette>,
}

/// 面板底、文字、次要文字、选中的那一行、强调色，都写 `#RRGGBB`。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Palette {
    pub panel: String,
    pub text: String,
    pub sub: String,
    pub selected: String,
    pub accent: String,
}

/// 一个工具最多带几套。
const MAX_LOOKS: usize = 6;
const FONTS: [&str; 4] = ["system", "rounded", "serif", "mono"];

/// WCAG 的亮度。不是 `#RRGGBB` 就是 `None`。
fn brightness(hex: &str) -> Option<f64> {
    let digits = hex.strip_prefix('#').filter(|d| d.len() == 6 && d.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let part = |at: usize| {
        let v = f64::from(u8::from_str_radix(&digits[at..at + 2], 16).unwrap_or_default()) / 255.0;
        if v <= 0.03928 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
    };
    Some(0.2126 * part(0) + 0.7152 * part(2) + 0.0722 * part(4))
}

/// 字和底差得够不够多，看不清的不收。
fn readable(p: &Palette) -> bool {
    let apart = |a: &str, b: &str, least: f64| match (brightness(a), brightness(b)) {
        (Some(a), Some(b)) => (a.max(b) + 0.05) / (a.min(b) + 0.05) >= least,
        _ => false,
    };
    [&p.panel, &p.selected].iter().all(|below| apart(&p.text, below, 4.5) && apart(&p.sub, below, 4.5)) && apart(&p.accent, &p.panel, 3.0)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setting {
    pub id: String,
    /// `switch`、`select`、`text`、`number`、`apps`。
    #[serde(rename = "type")]
    pub kind: String,
    pub title: Text,
    #[serde(default)]
    pub note: Option<Text>,
    #[serde(default)]
    pub options: Vec<Choice>,
    #[serde(default)]
    pub default: Value,
    /// 只在这些系统上有这一项，不写就是都有。没有的系统上，工具读到的是空的。
    #[serde(default, skip_serializing)]
    pub platforms: Vec<String>,
}

impl Setting {
    /// 工具自己能改成这个值吗。加应用走 `settings.addApps`，由用户在系统对话框里选。
    pub fn takes(&self, value: &Value) -> bool {
        match self.kind.as_str() {
            "switch" => value.is_boolean(),
            "number" => value.is_number(),
            "text" => value.is_string(),
            "apps" => value.as_array().is_some_and(|ids| ids.iter().all(Value::is_string)),
            "select" => self.options.iter().any(|one| match one {
                Choice::Named { value: own, .. } | Choice::Plain(own) => value.as_str() == Some(own),
            }),
            _ => false,
        }
    }
}

/// 一个选项：直接写名字，或者写值和名字。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Choice {
    Named { value: String, title: Text },
    Plain(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: Text,
    /// 一句话介绍，至少写一种语言。
    #[serde(default)]
    pub summary: Text,
    /// 长一点的介绍，应用市场里看，空行分段。可以不写。
    #[serde(default)]
    pub about: Text,
    pub version: String,
    pub atlas_api: String,
    pub category: String,
    #[serde(default)]
    pub platforms: Vec<String>,
    #[serde(default)]
    pub background: bool,
    /// 停用、删除以前要先还原它改过的系统设置，例如默认浏览器。
    #[serde(default)]
    pub leave: bool,
    /// 能在几台电脑之间同步，写同步哪些内容。
    #[serde(default)]
    pub sync: Option<Text>,
    /// 默认放上首页的命令。
    #[serde(default)]
    pub home: Vec<String>,
    /// 首页上的卡片。
    #[serde(default)]
    pub widget: Option<Widget>,
    /// 选中的文字符合这个正则，就问工具要结果。空的是都问。要 `selection.read`。
    #[serde(default)]
    pub results: Option<String>,
    /// 图标底色，不写就按类别。
    #[serde(default)]
    pub color: Option<String>,
    /// 工具自己的彩色图标，包里的一张方图，自己带圆角。不写就用第一条命令的线条图标加底色。
    #[serde(default)]
    pub logo: Option<String>,
    /// 应用市场里给人看的截图，包里的 PNG 或 JPEG，宽一点的，最多 6 张。
    #[serde(default)]
    pub pictures: Vec<String>,
    /// 能在菜单栏里有自己的图标。放不放由用户定。
    #[serde(default)]
    pub menu_bar: Option<MenuBar>,
    /// 会运行电脑上的哪些命令，一条一条写死，工具只能填空。
    #[serde(default)]
    pub runs: BTreeMap<String, super::runs::Run>,
    /// 自己配的几套样子，第一套是默认的。用户在工具自己的界面里换；不写就跟 Atlas 一样。
    #[serde(default)]
    pub looks: Vec<Look>,
    #[serde(default)]
    pub commands: Vec<Command>,
    /// 能让外面的 AI 和“连着做”用的事。装上后都关着，由用户一项一项打开。
    #[serde(default)]
    pub abilities: Vec<super::abilities::Ability>,
    #[serde(default)]
    pub settings: Vec<Setting>,
    /// 权限和用途。
    #[serde(default)]
    pub permissions: BTreeMap<String, Text>,
}

/// 工具在菜单栏里的图标。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct MenuBar {
    /// 包里的线条图标，不写就用第一条命令的。
    #[serde(default)]
    pub icon: Option<String>,
    /// 左键打开哪条命令。不写就打开工具用 `menuBar.panel` 登记的小窗。
    #[serde(default)]
    pub command: Option<String>,
    /// 有什么用，给用户看。
    #[serde(default)]
    pub note: Text,
    /// 建议装的时候就放上。用户在安装页能看到、能关。
    #[serde(default)]
    pub suggested: bool,
    /// 右键菜单里工具自己的那一段。不写就列前几条命令；运行时能用 `menuBar.menu` 换掉。
    #[serde(default)]
    pub menu: Vec<Entry>,
    /// 还要收什么，见 `HEARS`。写在这里，工具没运行时也收得到。
    #[serde(default)]
    pub hears: Vec<String>,
    /// 主图标以外的，每个由用户各自决定放不放。
    #[serde(default)]
    pub more: Vec<MoreBar>,
}

/// 同一个工具的另一个图标。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct MoreBar {
    pub id: String,
    /// 用户靠它分辨是哪个。
    pub title: Text,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub note: Text,
    #[serde(default)]
    pub menu: Vec<Entry>,
    #[serde(default)]
    pub hears: Vec<String>,
}

impl MoreBar {
    pub fn fits(&self) -> bool {
        is_name(&self.id) && !self.title.is_empty() && self.icon.as_deref().is_none_or(is_inside)
    }
}

/// 滚轮、中键、拖来的文件。拖文件只有 Mac 收得到，写了不算错。
const HEARS: [&str; 3] = ["scroll", "middle", "drop"];

impl MenuBar {
    /// 主图标和别的图标里都有的几样：图标、左键的命令、菜单、要收的。
    fn each(&self) -> impl Iterator<Item = (Option<&String>, Option<&String>, &[Entry], &[String])> {
        let more = self.more.iter().map(|one| (one.icon.as_ref(), one.command.as_ref(), &one.menu[..], &one.hears[..]));
        std::iter::once((self.icon.as_ref(), self.command.as_ref(), &self.menu[..], &self.hears[..])).chain(more)
    }
    /// 哪里写错了。
    fn fault(&self, written: &std::collections::HashSet<String>) -> Option<String> {
        let mut seen = std::collections::HashSet::new();
        if let Some(one) = self.more.iter().find(|one| !is_name(&one.id) || one.title.is_empty() || !seen.insert(&one.id)) {
            return Some(one.id.clone());
        }
        self.each().find_map(|(.., menu, hears)| menu_fault(menu, written, DEEP).or_else(|| hears.iter().map(String::as_str).find(|one| !HEARS.contains(one))).map(str::to_owned))
    }
}

/// 右键菜单里的一项：命令的编号、`-` 是分隔线，或者写细一点。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Entry {
    Name(String),
    Item(Box<MenuItem>),
}

/// `command` 运行命令，`id` 交给工具自己，`items` 是子菜单；都没有的是一组的小标题。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MenuItem {
    pub command: String,
    /// 带给命令的文字。
    pub text: String,
    pub id: String,
    /// 不写用命令的名字。
    pub title: Text,
    pub note: Text,
    /// 系统符号的名字，或者包里的线条图标。
    pub symbol: String,
    pub icon: String,
    /// 彩色图，不上色：包里的，或者 `data:` 开头的整张图。
    pub image: String,
    pub on: bool,
    pub off: bool,
    pub items: Vec<Entry>,
    /// 只在这些系统上有这一项，不写就是都有。
    pub platforms: Vec<String>,
}

/// 一层最多几项，最多几层。只防写错了的，正常用不会碰到。
pub const MENU: usize = 500;
const DEEP: usize = 8;

/// 换成界面要的样子：挑好语言，截短，图标不能指到包外面去。
pub fn menu(all: &[Entry], wanted: &[String]) -> Vec<Value> {
    menu_at(all, wanted, DEEP)
}
fn menu_at(all: &[Entry], wanted: &[String], deep: usize) -> Vec<Value> {
    let short = |text: &str, most: usize| text.chars().take(most).collect::<String>();
    let here = |one: &&Entry| !matches!(one, Entry::Item(item) if !runs_here(&item.platforms));
    all.iter().filter(here).take(MENU).map(|one| match one {
        Entry::Name(name) if name == "-" => json!({}),
        Entry::Name(name) => json!({ "command": name }),
        Entry::Item(item) => json!({
            "command": item.command, "text": short(&item.text, 1000), "id": short(&item.id, 200), "title": short(item.title.pick(wanted), 200), "note": short(item.note.pick(wanted), 300),
            "symbol": item.symbol, "icon": is_inside(&item.icon).then_some(&item.icon), "image": (is_inside(&item.image) || item.image.starts_with("data:image/")).then_some(&item.image), "on": item.on, "off": item.off,
            "items": if deep > 1 { menu_at(&item.items, wanted, deep - 1) } else { Vec::new() },
        }),
    }).collect()
}

/// 清单里的菜单哪里写错了，报第一处。
fn menu_fault<'a>(all: &'a [Entry], has: &std::collections::HashSet<String>, deep: usize) -> Option<&'a str> {
    if all.len() > MENU {
        return Some("500");
    }
    all.iter().find_map(|one| match one {
        Entry::Name(name) => (name != "-" && !has.contains(name)).then_some(name.as_str()),
        Entry::Item(item) if item.platforms.iter().any(|p| !SYSTEMS.contains(&p.as_str())) => Some("platforms"),
        Entry::Item(item) if !item.command.is_empty() => (!has.contains(&item.command)).then_some(&item.command),
        Entry::Item(item) if item.title.is_empty() => Some("title"),
        Entry::Item(item) if !item.items.is_empty() && deep < 2 => Some("items"),
        Entry::Item(item) => menu_fault(&item.items, has, deep - 1),
    })
}

/// 首页卡片里放什么：几条命令，或者写 `"list"`，由工具用 `widget.set` 给内容。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Widget {
    Commands(Vec<String>),
    Given(String),
}

/// 清单哪里不对。`key` 对应界面上的一句话，`detail` 填进那句话里。
#[derive(Debug, Clone, PartialEq)]
pub struct Problem {
    pub key: &'static str,
    pub detail: String,
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.key, self.detail)
    }
}

pub fn problem<T>(key: &'static str, detail: impl Into<String>) -> Result<T, Problem> {
    Err(Problem { key, detail: detail.into() })
}

fn yes() -> bool {
    true
}

/// 小写字母、数字和短横线，不以短横线开头。
pub fn is_name(text: &str) -> bool {
    let ok = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-';
    !text.is_empty() && text.len() <= 64 && !text.starts_with('-') && text.chars().all(ok)
}

/// 清单的 `platforms` 里能写哪几个系统。
pub const SYSTEMS: [&str; 2] = ["macos", "windows"];
/// 写给用户看的系统名。
pub fn system_name(system: &str) -> &str {
    match system {
        "macos" => "macOS",
        "windows" => "Windows",
        other => other,
    }
}
/// `platforms` 里有没有这个系统，不写就是都有。
pub fn runs_here(platforms: &[String]) -> bool {
    platforms.is_empty() || platforms.iter().any(|p| p == std::env::consts::OS)
}

/// `主人.名字`。它会变成文件夹名，所以不能有斜杠和 `..`。
pub fn is_id(id: &str) -> bool {
    id.split_once('.').is_some_and(|(owner, name)| is_name(owner) && is_name(name))
}

/// 包里的一个文件：相对路径，不能跑到包外面。
pub fn is_inside(path: &str) -> bool {
    !path.is_empty() && !path.contains('\\') && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

fn numbers(version: &str) -> Option<Vec<u32>> {
    version.split('.').map(|part| part.parse().ok()).collect()
}

impl Manifest {
    /// 名字写了哪几种语言，就是支持哪几种。只写了一种没说是哪种的，是空的。
    pub fn languages(&self) -> Vec<&str> {
        self.name.tags()
    }
    /// 除了命令还能用在哪，装以前给人看：自己的窗口、菜单栏、首页卡片、选中文字的结果、同步。
    pub fn has(&self) -> Vec<&'static str> {
        [
            ("window", self.commands.iter().any(|c| c.mode == Mode::Window)),
            ("menuBar", self.menu_bar.is_some()),
            ("widget", self.widget.is_some()),
            ("results", self.results.is_some()),
            ("sync", self.sync.is_some()),
        ]
        .into_iter()
        .filter_map(|(name, on)| on.then_some(name))
        .collect()
    }
    /// 给这个用户看哪种。没说支持哪几种的，就是用户最想看的那种。
    pub fn language(&self, wanted: &[String]) -> String {
        closest(self.languages().into_iter(), wanted).or(wanted.first().map(String::as_str)).unwrap_or("en").to_owned()
    }
}

/// 建议的键换成统一的写法，好比较。写法不认识，或者会抢走平时用的键的，是空的。
fn global_keys(keys: &str) -> Option<String> {
    let mut held = std::collections::BTreeSet::new();
    let mut parts = keys.split('+').rev();
    let key = parts.next()?;
    for part in parts {
        let part = match part {
            "mod" => "cmd",
            "cmd" | "ctrl" | "alt" | "shift" => part,
            _ => return None,
        };
        held.insert(part).then_some(())?;
    }
    let function = key.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()).is_some_and(|n| (1..=24).contains(&n));
    let named = ["left", "right", "up", "down", "enter", "space", "tab", "escape", "backspace", "delete", "home", "end", "pageup", "pagedown"].contains(&key);
    let single = key.chars().count() == 1 && key.chars().all(|c| c.is_ascii_graphic() && !c.is_ascii_uppercase());
    (function || (held.len() >= 2 && (named || single))).then(|| held.into_iter().chain([key]).collect::<Vec<_>>().join("+"))
}

pub fn parse(json: &str) -> Result<Manifest, Problem> {
    #[cfg(windows)]
    let json = &for_windows(json);
    let mut m: Manifest = serde_json::from_str(json).or_else(|e| problem("manifest.unreadable", e.to_string()))?;
    // 建议的键里，`mod` 在 Mac 上是 ⌘。Windows 上的 Ctrl 组合各个应用自己都在用，所以换成 Windows 键
    #[cfg(windows)]
    for keys in m.commands.iter_mut().filter_map(|c| c.hotkey.as_mut()) {
        *keys = keys.split('+').map(|key| if key == "mod" { "cmd" } else { key }).collect::<Vec<_>>().join("+");
    }
    if !is_id(&m.id) {
        return problem("manifest.id", m.id);
    }
    if m.name.is_empty() {
        return problem("manifest.name", m.id);
    }
    if m.summary.is_empty() {
        return problem("manifest.summary", m.id);
    }
    if numbers(&m.version).is_none_or(|v| v.len() != 3) {
        return problem("manifest.version", m.version);
    }
    match numbers(&m.atlas_api).as_deref() {
        Some(&[major, minor]) if major == API.0 && minor <= API.1 => {}
        Some(&[major, minor]) if (major, minor) > API => return problem("manifest.newer", m.atlas_api),
        _ => return problem("manifest.api", m.atlas_api),
    }
    if !CATEGORIES.contains(&m.category.as_str()) {
        return problem("manifest.category", m.category);
    }
    if let Some(wrong) = m.platforms.iter().chain(m.commands.iter().flat_map(|c| &c.platforms)).chain(m.settings.iter().flat_map(|s| &s.platforms)).find(|p| !SYSTEMS.contains(&p.as_str())) {
        return problem("manifest.system", wrong);
    }
    if !runs_here(&m.platforms) {
        return problem("manifest.platform", m.platforms.iter().map(|p| system_name(p)).collect::<Vec<_>>().join(", "));
    }
    // 别的系统才有的命令也能写在菜单里，这里只是不显示
    let written: std::collections::HashSet<String> = m.commands.iter().map(|c| c.id.clone()).collect();
    if let Some(fault) = m.menu_bar.as_ref().and_then(|b| b.fault(&written)) {
        return problem("manifest.menu", fault);
    }
    m.commands.retain(|c| runs_here(&c.platforms));
    m.settings.retain(|s| runs_here(&s.platforms));
    let mut seen = std::collections::HashSet::new();
    for command in &m.commands {
        if !is_name(&command.id) || !seen.insert(&command.id) || command.title.is_empty() || !arguments_fit(&command.arguments) {
            return problem("manifest.command", command.id.clone());
        }
        if let Some(icon) = command.icon.as_deref().filter(|icon| !is_inside(icon)) {
            return problem("manifest.path", icon);
        }
    }
    super::abilities::check(&m.id, &m.abilities)?;
    m.abilities.retain(|one| runs_here(&one.platforms));
    let mut taken = std::collections::HashSet::new();
    for (id, keys) in m.commands.iter().filter_map(|c| Some((&c.id, c.hotkey.as_ref()?))) {
        if !global_keys(keys).is_some_and(|keys| taken.insert(keys)) {
            return problem("manifest.hotkey", format!("{id}: {keys}"));
        }
    }
    let in_widget = match &m.widget {
        Some(Widget::Commands(ids)) if ids.is_empty() || ids.len() > MAX_IN_WIDGET => return problem("manifest.widget", MAX_IN_WIDGET.to_string()),
        // 内容要一直是新的，所以工具得一直在运行，或者定时更新
        Some(Widget::Given(kind)) if kind != "list" || !(m.background || m.permissions.contains_key("schedule")) => return problem("manifest.widget", MAX_IN_WIDGET.to_string()),
        Some(Widget::Commands(ids)) => ids.as_slice(),
        _ => &[],
    };
    let bar = m.menu_bar.as_ref();
    if let Some(path) = m.logo.iter().chain(bar.into_iter().flat_map(|b| b.each().filter_map(|(icon, ..)| icon))).find(|path| !is_inside(path)) {
        return problem("manifest.path", path.clone());
    }
    let shows = |path: &String| is_inside(path) && [".png", ".jpg", ".jpeg"].iter().any(|end| path.ends_with(end));
    if m.pictures.len() > MAX_PICTURES || !m.pictures.iter().all(shows) {
        return problem("manifest.pictures", MAX_PICTURES.to_string());
    }
    let opens = bar.into_iter().flat_map(|b| b.each().filter_map(|(_, command, ..)| command));
    if let Some(id) = m.home.iter().chain(in_widget).chain(opens).find(|id| !written.contains(*id)) {
        return problem("manifest.command", id.clone());
    }
    if m.home.len() > MAX_ON_HOME {
        return problem("manifest.home", MAX_ON_HOME.to_string());
    }
    // 指到别的系统才有的命令：这里略过，不让整个工具装不上
    let here: std::collections::HashSet<String> = m.commands.iter().map(|c| c.id.clone()).collect();
    m.home.retain(|id| here.contains(id));
    if let Some(Widget::Commands(ids)) = &mut m.widget {
        ids.retain(|id| here.contains(id));
    }
    m.widget = m.widget.filter(|widget| !matches!(widget, Widget::Commands(ids) if ids.is_empty()));
    m.menu_bar = m.menu_bar.filter(|bar| bar.command.as_ref().is_none_or(|id| here.contains(id)));
    if let Some(bar) = &mut m.menu_bar {
        bar.more.retain(|one| one.command.as_ref().is_none_or(|id| here.contains(id)));
    }
    if let Some(color) = m.color.as_deref().filter(|c| !COLORS.contains(c)) {
        return problem("manifest.color", color);
    }
    let mut seen = std::collections::HashSet::new();
    for look in &m.looks {
        let known = look.font.as_deref().is_none_or(|font| FONTS.contains(&font));
        let mut palettes = [&look.light, &look.dark].into_iter().flatten().peekable();
        // `follow` 是跟 Atlas 一样，留给界面用
        let named = is_name(&look.id) && look.id != "follow" && seen.insert(&look.id) && !look.name.is_empty();
        if !known || !named || palettes.peek().is_none() || !palettes.all(readable) || m.looks.len() > MAX_LOOKS {
            return problem("manifest.look", look.id.clone());
        }
    }
    let mut seen = std::collections::HashSet::new();
    for setting in &m.settings {
        let known = ["switch", "select", "text", "number", "apps"].contains(&setting.kind.as_str());
        if !known || setting.id.is_empty() || !seen.insert(&setting.id) || setting.title.is_empty() {
            return problem("manifest.setting", setting.id.clone());
        }
    }
    for command in &m.commands {
        let Some(id) = &command.window else { continue };
        let choices = m.settings.iter().find(|s| s.id == *id && s.kind == "select").map(|s| s.options.as_slice()).unwrap_or_default();
        let known = |o: &Choice| matches!(o, Choice::Named { value, .. } | Choice::Plain(value) if WINDOWS.contains(&value.as_str()));
        if command.mode != Mode::View || choices.is_empty() || !choices.iter().all(known) {
            return problem("manifest.window", id.clone());
        }
    }
    if let Some(pattern) = &m.results
        && (Regex::new(pattern).is_err() || !m.permissions.contains_key("selection.read"))
    {
        return problem("manifest.results", pattern);
    }
    for (name, run) in &m.runs {
        let written = m.permissions.contains_key(&format!("shell:{}", run.name()));
        if !written || !run.is_fine() {
            return problem("manifest.runs", name.clone());
        }
    }
    for (name, why) in &m.permissions {
        if permissions::level(name).is_none() {
            return problem("manifest.permission", name.clone());
        }
        if why.is_empty() {
            return problem("manifest.why", name.clone());
        }
    }
    Ok(m)
}

#[cfg(test)]
pub mod tests {
    use serde_json::json;

    use super::*;

    pub fn sample() -> Value {
        json!({
            "id": "alice.window-tool", "name": { "zh-Hans": "窗口", "en": "Windows" }, "summary": { "ja": "ウィンドウを動かす" }, "version": "1.2.0", "atlasApi": "1.0",
            "category": "desktop", "home": ["left"], "widget": ["left"], "color": "blue", "unknown": 1,
            "commands": [{ "id": "left", "title": "左半屏" }, { "id": "list", "title": "列表", "mode": "view", "icon": "assets/list.svg" }],
            "settings": [{ "id": "gap", "type": "number", "title": "间距", "default": 0 }],
            "permissions": { "windows.control": "移动窗口", "network:api.example.com": "取数据" }
        })
    }

    fn with(path: &str, value: Value) -> Result<Manifest, Problem> {
        let mut all = sample();
        *all.pointer_mut(path).unwrap_or_else(|| panic!("没有 {path}")) = value;
        parse(&all.to_string())
    }

    #[test]
    fn every_official_manifest_is_accepted() {
        let tools = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools");
        let mut seen = 0;
        let mut wrong = vec![];
        for entry in std::fs::read_dir(tools).unwrap().flatten() {
            let Ok(text) = std::fs::read_to_string(entry.path().join("atlas.json")) else { continue };
            seen += 1;
            match parse(&text) {
                Err(bad) if bad.key != "manifest.platform" => wrong.push(format!("{:?}: {} {:?}", entry.file_name(), bad.key, bad.detail)),
                Ok(m) if m.id != format!("atlas.{}", entry.file_name().to_string_lossy()) => wrong.push(m.id),
                _ => {}
            }
        }
        assert!(seen > 0 && wrong.is_empty(), "{wrong:#?}");
    }

    #[test]
    fn commands_for_other_systems_are_left_out() {
        let commands = |only: &str| with("/commands", json!([{ "id": "left", "title": "左半屏" }, { "id": "top", "title": "置顶", "platforms": [only] }])).unwrap().commands.len();
        let other = if cfg!(target_os = "macos") { "windows" } else { "macos" };
        assert_eq!((commands(std::env::consts::OS), commands(other)), (2, 1));
        let settings = |only: &str| with("/settings", json!([{ "id": "usage", "type": "switch", "title": "记用量", "default": false, "platforms": [only] }])).map(|m| m.settings.len());
        assert_eq!((settings(std::env::consts::OS).unwrap(), settings(other).unwrap(), key(with("/settings", json!([{ "id": "a", "type": "switch", "title": "甲", "platforms": ["linux"] }])))), (1, 0, "manifest.system"));
    }

    fn key(result: Result<Manifest, Problem>) -> &'static str {
        result.expect_err("应该报错").key
    }

    #[test]
    fn its_own_icons_stay_in_the_package() {
        let with = |name: &str, value: Value| {
            let mut all = sample();
            all[name] = value;
            parse(&all.to_string())
        };
        assert_eq!(with("logo", json!("assets/logo.svg")).unwrap().logo.as_deref(), Some("assets/logo.svg"));
        assert_eq!(with("logo", json!("../logo.svg")).unwrap_err().key, "manifest.path");
        assert_eq!(with("menuBar", json!({ "icon": "/etc/a.svg" })).unwrap_err().key, "manifest.path");
        assert_eq!(with("pictures", json!(["shots/a.svg"])).unwrap_err().key, "manifest.pictures");
        assert_eq!(with("menuBar", json!({ "command": "nope" })).unwrap_err().key, "manifest.command");
        assert!(with("menuBar", json!({ "command": "list", "suggested": true })).unwrap().menu_bar.unwrap().suggested);
        assert_eq!(with("menuBar", json!({})).unwrap().has(), ["menuBar", "widget"]);
        // 另外的图标：编号、名字、菜单、图标、命令都要查，要收的只认那几种
        let more = |one: Value| with("menuBar", json!({ "more": [one] })).map(|m| m.menu_bar.unwrap().more.len()).map_err(|e| e.key);
        assert_eq!(more(json!({ "id": "net", "title": "网速", "command": "list", "menu": ["list"], "hears": ["scroll", "drop"] })), Ok(1));
        assert_eq!(more(json!({ "id": "Net!", "title": "网速" })), Err("manifest.menu"));
        assert_eq!(more(json!({ "id": "net", "title": "" })), Err("manifest.menu"));
        assert_eq!(more(json!({ "id": "net", "title": "网速", "menu": ["nope"] })), Err("manifest.menu"));
        assert_eq!(more(json!({ "id": "net", "title": "网速", "hears": ["keys"] })), Err("manifest.menu"));
        assert_eq!(more(json!({ "id": "net", "title": "网速", "icon": "../a.svg" })), Err("manifest.path"));
        assert_eq!(more(json!({ "id": "net", "title": "网速", "command": "nope" })), Err("manifest.command"));
        assert_eq!(with("menuBar", json!({ "more": [{ "id": "a", "title": "一" }, { "id": "a", "title": "二" }] })).unwrap_err().key, "manifest.menu");
    }

    #[test]
    fn the_menu_is_the_authors() {
        let with = |menu: Value| {
            let mut all = sample();
            all["menuBar"] = json!({ "menu": menu });
            parse(&all.to_string())
        };
        let good = with(json!(["list", "-", { "title": { "zh": "更多", "en": "More" }, "items": [{ "command": "list", "text": "5", "symbol": "timer" }, { "title": "深", "items": [] }] }])).unwrap();
        let shown = menu(&good.menu_bar.unwrap().menu, &["en".into()]);
        assert_eq!((&shown[0]["command"], &shown[1], &shown[2]["title"]), (&json!("list"), &json!({}), &json!("More")));
        assert_eq!((&shown[2]["items"][0]["text"], &shown[2]["items"][0]["symbol"]), (&json!("5"), &json!("timer")));
        // 好几层、工具没运行时也收得到的都行
        for good in [json!([{ "id": "a", "title": "一" }]), json!([{ "title": "一", "items": [{ "title": "二", "items": ["list"] }] }])] {
            assert!(with(good).is_ok());
        }
        // 别的系统才有的那一项不显示
        let other = if cfg!(windows) { "macos" } else { "windows" };
        let split = with(json!(["list", { "title": "一", "id": "a", "platforms": [other] }, { "title": "二", "id": "b", "platforms": [std::env::consts::OS] }])).unwrap();
        assert_eq!(menu(&split.menu_bar.unwrap().menu, &[]).iter().filter_map(|one| one["id"].as_str()).collect::<Vec<_>>(), ["b"]);
        // 没有的命令、没有字的、套得没完的、没有的系统
        let deep = (0..DEEP).fold(json!(["list"]), |inner, _| json!([{ "title": "深", "items": inner }]));
        for bad in [json!(["nope"]), json!([{ "symbol": "x" }]), json!([{ "title": "一", "platforms": ["linux"] }]), deep] {
            assert_eq!(with(bad).unwrap_err().key, "manifest.menu");
        }
        // 运行时给的不报错，只留放得下的
        let given: Vec<Entry> = serde_json::from_value(json!([{ "id": "a", "title": "很".repeat(300), "icon": "../b.svg", "off": true }])).unwrap();
        let one = &menu(&given, &[])[0];
        assert_eq!((one["title"].as_str().unwrap().chars().count(), &one["icon"], &one["off"]), (200, &Value::Null, &json!(true)));
    }

    #[test]
    fn key_symbols_become_names() {
        assert_eq!(["按住 ⌃⌥ 甩窗口", "⌃⌘", "⌘V", "按 ⌃⌥⌘⎋ 停", "没有"].map(plain_keys), ["按住 Ctrl+Alt 甩窗口", "Ctrl+Win", "Win+V", "按 Ctrl+Alt+Esc 停", "没有"]);
    }

    #[test]
    fn names_change_only_for_tools_that_run_on_windows() {
        let make = |platforms: Value| json!({ "platforms": platforms, "summary": "清空废纸篓，要 macOS，按 ⌘V" }).to_string();
        for on in [json!([]), json!(["macos", "windows"])] {
            assert!(for_windows(&make(on)).contains("清空回收站，要 Windows，按 Win+V"));
        }
        assert!(for_windows(&make(json!(["macos"]))).contains("清空废纸篓，要 macOS，按 Win+V"));
        let theirs = include_str!("../../../../../sdk/src/words.ts");
        let table = &theirs[theirs.find("const NAMES").unwrap()..];
        let table = &table[..table.find("\n];").unwrap()];
        assert_eq!(table.matches("\", \"").count(), NAMES.len());
        for (mac, windows) in NAMES {
            assert!(table.contains(&format!("[\"{mac}\", \"{windows}\"]")), "{mac}");
        }
    }

    #[test]
    fn reads_a_manifest() {
        let m = parse(&sample().to_string()).unwrap();
        assert_eq!((m.name.pick(&["zh-CN".into()]), m.name.pick(&["fr".into()])), ("窗口", "Windows"));
        assert_eq!(m.commands[0].title.pick(&["en".into()]), "左半屏"); // 只写了一种，就用这一种
        assert_eq!((m.commands[0].mode, m.commands[1].mode), (Mode::Action, Mode::View));
        assert!(m.commands[0].search && !m.background);
    }

    #[test]
    fn picks_the_language_the_user_reads() {
        let pick = |have: &[&'static str], wanted: &[&str]| closest(have.iter().copied(), &wanted.iter().map(|w| w.to_string()).collect::<Vec<_>>());
        let all = ["en", "ja", "pt-BR", "zh-Hans", "zh-Hant"];
        for (wanted, want) in [
            (&["ja-JP"][..], "ja"), (&["zh-CN"], "zh-Hans"), (&["zh"], "zh-Hans"), (&["zh-Hant-HK"], "zh-Hant"), (&["zh-TW"], "zh-Hant"),
            (&["pt-PT"], "pt-BR"), (&["ko", "ja"], "ja"), (&["ko"], "en"), (&["en-GB"], "en"), (&[], "en"),
        ] {
            assert_eq!(pick(&all, wanted), Some(want), "{wanted:?}");
        }
        assert_eq!(pick(&["en", "zh"], &["zh-TW"]), Some("zh")); // 只有简体，也比英文好
        assert_eq!(pick(&["de", "fr"], &["ko"]), Some("de"));
        assert_eq!(pick(&[], &["ko"]), None);

        let words: Words = serde_json::from_value(json!({ "en": ["agent"], "ja": ["会話"], "de": ["Sitzung"] })).unwrap();
        assert_eq!(words.known(&["ja-JP".into()]), ["agent", "会話"]);
    }

    #[test]
    fn suggested_shortcuts_cannot_take_everyday_keys() {
        for keys in ["cmd+shift+2", "ctrl+alt+left", "mod+shift+v", "alt+cmd+l", "f5", "ctrl+alt+mod+right"] {
            assert!(global_keys(keys).is_some(), "{keys}");
        }
        for keys in ["cmd+c", "a", "shift+a", "", "cmd+alt+", "cmd+cmd+k", "ctrl+alt+nothing", "ctrl+alt+K"] {
            assert!(global_keys(keys).is_none(), "{keys}");
        }
        let mut twice = sample();
        twice["commands"][0]["hotkey"] = json!("cmd+shift+k");
        twice["commands"][1]["hotkey"] = json!("shift+mod+k");
        assert_eq!(parse(&twice.to_string()).unwrap_err().key, "manifest.hotkey");
    }

    #[test]
    fn refuses_ids_that_could_leave_their_folder() {
        for id in ["../x", "alice", "alice./x", "alice.a/b", "Alice.x", "alice..x", "alice.", ".x", "alice.x.y"] {
            assert_eq!(key(with("/id", json!(id))), "manifest.id", "{id}");
        }
    }

    #[test]
    fn refuses_files_outside_the_package() {
        for icon in ["../a.svg", "/etc/passwd", "a/../../b", "a\\b", ""] {
            assert_eq!(key(with("/commands/1/icon", json!(icon))), "manifest.path", "{icon}");
        }
    }

    #[test]
    fn refuses_what_it_does_not_know() {
        assert_eq!(key(parse("{")), "manifest.unreadable");
        assert_eq!(key(with("/category", json!("games"))), "manifest.category");
        assert_eq!(key(with("/permissions", json!({ "keyboard.all": "看按键" }))), "manifest.permission");
        assert_eq!(key(with("/permissions", json!({ "windows.control": " " }))), "manifest.why");
        assert_eq!(key(with("/atlasApi", json!("1.99"))), "manifest.newer");
        assert_eq!(key(with("/atlasApi", json!("2.0"))), "manifest.newer");
        assert_eq!(key(with("/atlasApi", json!("0.9"))), "manifest.api");
        assert_eq!(key(with("/version", json!("1.2"))), "manifest.version");
        assert_eq!(key(with("/home", json!(["nope"]))), "manifest.command");
        assert_eq!(key(with("/widget", json!(["nope"]))), "manifest.command");
        assert_eq!(key(with("/widget", json!([]))), "manifest.widget");
        assert_eq!(key(with("/widget", json!("list"))), "manifest.widget"); // 不是后台工具
        assert_eq!(key(with("/color", json!("#ff0000"))), "manifest.color");
        assert_eq!(key(with("/commands/1/id", json!("left"))), "manifest.command");
        let setting = |kind: &str| Setting { id: "a".into(), kind: kind.into(), title: Text::default(), note: None, options: vec![Choice::Plain("x".into())], default: Value::Null, platforms: Vec::new() };
        assert!(setting("switch").takes(&json!(true)) && setting("number").takes(&json!(3)) && setting("text").takes(&json!("")) && setting("select").takes(&json!("x")) && setting("apps").takes(&json!(["com.apple.Notes"])));
        assert!(!setting("switch").takes(&json!("on")) && !setting("select").takes(&json!("y")) && !setting("apps").takes(&json!([1])));
        let looks = |looks: Value| {
            let mut all = sample();
            all["looks"] = looks;
            parse(&all.to_string())
        };
        let look = |text: &str| json!({ "id": "paper", "name": "纸", "font": "rounded", "light": { "panel": "#FFFFFF", "text": text, "sub": "#555555", "selected": "#EEEEEE", "accent": "#0A66D0" } });
        assert_eq!(looks(json!([look("#111111")])).unwrap().looks.len(), 1);
        let changed = |key: &str, value: Value| {
            let mut one = look("#111111");
            one[key] = value;
            json!([one])
        };
        for bad in [
            json!([look("#CCCCCC")]), json!([look("red")]), json!([look("#11")]), json!([look("#é1111")]), json!([look("#111111"), look("#111111")]),
            changed("font", json!("comic")), changed("id", json!("follow")), changed("name", json!("")), changed("light", Value::Null),
        ] {
            assert_eq!(key(looks(bad)), "manifest.look");
        }
        let arguments = |ids: &[&str]| {
            let mut all = sample();
            all["commands"][0]["arguments"] = ids.iter().map(|id| json!({ "id": id, "title": "字" })).collect();
            parse(&all.to_string())
        };
        assert_eq!(arguments(&["a", "b", "c"]).unwrap().commands[0].arguments.len(), 3);
        for ids in [&["a", "b", "c", "d"][..], &["a", "a"], &["../a"]] {
            assert_eq!(key(arguments(ids)), "manifest.command");
        }
        let results = |pattern: &str, permissions: Value| {
            let mut all = sample();
            (all["results"], all["permissions"]) = (json!(pattern), permissions);
            parse(&all.to_string())
        };
        assert_eq!(key(results("(", json!({ "selection.read": "算" }))), "manifest.results");
        assert_eq!(key(results("^a", json!({}))), "manifest.results");
        assert!(results("^a", json!({ "selection.read": "算" })).is_ok());
        assert_eq!(key(with("/settings/0/type", json!("html"))), "manifest.setting");
    }

    #[test]
    fn a_window_follows_a_setting_with_known_choices() {
        let with_window = |command: usize, options: Value| {
            let mut all = sample();
            all["settings"] = json!([{ "id": "look", "type": "select", "title": "样子", "options": options }]);
            all["commands"][command]["window"] = json!("look");
            parse(&all.to_string())
        };
        assert!(with_window(1, json!(["caret", { "value": "panel", "title": "面板" }])).is_ok());
        assert_eq!(key(with_window(1, json!(["caret", "everywhere"]))), "manifest.window");
        assert_eq!(key(with_window(1, json!([]))), "manifest.window");
        assert_eq!(key(with_window(0, json!(["caret"]))), "manifest.window"); // 没有界面
    }

    #[test]
    fn what_another_system_has_is_left_out_here() {
        let other = if std::env::consts::OS == "macos" { "windows" } else { "macos" };
        let mut all = sample();
        all["commands"] = json!([{ "id": "left", "title": "左" }, { "id": "top", "title": "置顶", "platforms": [other] }]);
        all["home"] = json!(["left", "top"]);
        all["widget"] = json!(["top"]);
        all["menuBar"] = json!({ "command": "top", "menu": ["top"] });
        let m = parse(&all.to_string()).unwrap();
        assert_eq!((m.commands.len(), m.home, m.widget, m.menu_bar), (1, vec!["left".to_owned()], None, None));
        all["home"] = json!(["gone"]);
        assert_eq!(parse(&all.to_string()).unwrap_err().key, "manifest.command", "哪个系统都没有的还是写错了");
    }

    #[test]
    fn systems_are_spelled_right_and_read_well() {
        let with = |platforms: Value| {
            let mut all = sample();
            all["platforms"] = platforms;
            parse(&all.to_string()).unwrap_err()
        };
        assert_eq!(with(json!(["macos", "windows", "MacOS"])), Problem { key: "manifest.system", detail: "MacOS".into() });
        let (other, name) = if std::env::consts::OS == "macos" { ("windows", "Windows") } else { ("macos", "macOS") };
        assert_eq!(with(json!([other])), Problem { key: "manifest.platform", detail: name.into() });
    }
}
