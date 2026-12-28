//! 工具的清单 `atlas.json`。不认识的字段忽略，不认识的权限和类别报错。

use std::{collections::BTreeMap, fmt};

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::permissions;

/// Atlas 提供的接口版本：主版本、次版本。
pub const API: (u32, u32) = (1, 2);
const MAX_ON_HOME: usize = 3;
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

/// 清单按 Mac 写。Windows 上，按键的符号换成名字；`⌘` 在那边是 Windows 键。
#[cfg(any(windows, test))]
fn plain_keys(text: &str) -> String {
    let mut out = String::new();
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

impl Text {
    pub fn pick(&self, chinese: bool) -> &str {
        let wanted = if chinese { "zh" } else { "en" };
        match self {
            Text::One(text) => text,
            Text::Many(all) => all
                .iter()
                .find(|(lang, _)| lang.starts_with(wanted))
                .or_else(|| all.iter().find(|(lang, _)| lang.starts_with("en")))
                .or_else(|| all.iter().next())
                .map_or("", |(_, text)| text),
        }
    }

    pub fn all(&self) -> Vec<&str> {
        match self {
            Text::One(text) => vec![text],
            Text::Many(all) => all.values().map(String::as_str).collect(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.all().iter().all(|text| text.trim().is_empty())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub id: String,
    pub title: Text,
    /// `view` 在面板里显示界面，`action` 只执行。
    #[serde(default)]
    pub mode: Mode,
    /// 建议的快捷键。被占用就留空。
    #[serde(default)]
    pub hotkey: Option<String>,
    /// 界面要不要搜索框。
    #[serde(default = "yes")]
    pub search: bool,
    /// 只由工具自己打开，搜索和设置里不列。
    #[serde(default)]
    pub hidden: bool,
    /// 能接收用户从别的工具转交来的什么：`text`、`files`。
    #[serde(default)]
    pub accepts: Vec<String>,
    #[serde(default)]
    pub keywords: Vec<String>,
    /// 包里的图标，白色线条。
    #[serde(default)]
    pub icon: Option<String>,
    /// 界面可以有自己的窗口：写一项设置的编号，它的值是 `WINDOWS` 里的一个。
    #[serde(default)]
    pub window: Option<String>,
    /// 移动窗口的命令会落在哪。
    #[serde(default)]
    pub preview: Option<Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Action,
    View,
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
    #[serde(default)]
    pub summary: Text,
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
    #[serde(default)]
    pub commands: Vec<Command>,
    #[serde(default)]
    pub settings: Vec<Setting>,
    /// 权限和用途。
    #[serde(default)]
    pub permissions: BTreeMap<String, Text>,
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

pub fn parse(json: &str) -> Result<Manifest, Problem> {
    #[cfg(windows)]
    let json = &plain_keys(json);
    #[cfg_attr(not(windows), allow(unused_mut))]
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
    if !m.platforms.is_empty() && !m.platforms.iter().any(|p| p == std::env::consts::OS) {
        return problem("manifest.platform", m.platforms.join(", "));
    }
    let mut seen = std::collections::HashSet::new();
    for command in &m.commands {
        if !is_name(&command.id) || !seen.insert(&command.id) || command.title.is_empty() {
            return problem("manifest.command", command.id.clone());
        }
        if let Some(icon) = command.icon.as_deref().filter(|icon| !is_inside(icon)) {
            return problem("manifest.path", icon);
        }
    }
    let in_widget = match &m.widget {
        Some(Widget::Commands(ids)) if ids.is_empty() || ids.len() > MAX_IN_WIDGET => return problem("manifest.widget", MAX_IN_WIDGET.to_string()),
        // 内容要一直是新的，所以工具得一直在运行
        Some(Widget::Given(kind)) if kind != "list" || !m.background => return problem("manifest.widget", MAX_IN_WIDGET.to_string()),
        Some(Widget::Commands(ids)) => ids.as_slice(),
        _ => &[],
    };
    if let Some(id) = m.home.iter().chain(in_widget).find(|id| !seen.contains(id)) {
        return problem("manifest.command", id.clone());
    }
    if m.home.len() > MAX_ON_HOME {
        return problem("manifest.home", MAX_ON_HOME.to_string());
    }
    if let Some(color) = m.color.as_deref().filter(|c| !COLORS.contains(c)) {
        return problem("manifest.color", color);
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
            "id": "alice.window-tool", "name": { "zh-Hans": "窗口", "en": "Windows" }, "version": "1.2.0", "atlasApi": "1.0",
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

    fn key(result: Result<Manifest, Problem>) -> &'static str {
        result.expect_err("应该报错").key
    }

    #[test]
    fn key_symbols_become_names() {
        assert_eq!(["按住 ⌃⌥ 甩窗口", "⌃⌘", "⌘V", "没有"].map(plain_keys), ["按住 Ctrl+Alt 甩窗口", "Ctrl+Win", "Win+V", "没有"]);
    }

    #[test]
    fn reads_a_manifest() {
        let m = parse(&sample().to_string()).unwrap();
        assert_eq!((m.name.pick(true), m.name.pick(false)), ("窗口", "Windows"));
        assert_eq!(m.commands[0].title.pick(false), "左半屏"); // 只写了一种，就用这一种
        assert_eq!((m.commands[0].mode, m.commands[1].mode), (Mode::Action, Mode::View));
        assert!(m.commands[0].search && !m.background);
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
        assert_eq!(key(with("/atlasApi", json!("1.9"))), "manifest.newer");
        assert_eq!(key(with("/atlasApi", json!("2.0"))), "manifest.newer");
        assert_eq!(key(with("/atlasApi", json!("0.9"))), "manifest.api");
        assert_eq!(key(with("/version", json!("1.2"))), "manifest.version");
        assert_eq!(key(with("/home", json!(["nope"]))), "manifest.command");
        assert_eq!(key(with("/widget", json!(["nope"]))), "manifest.command");
        assert_eq!(key(with("/widget", json!([]))), "manifest.widget");
        assert_eq!(key(with("/widget", json!("list"))), "manifest.widget"); // 不是后台工具
        assert_eq!(key(with("/color", json!("#ff0000"))), "manifest.color");
        assert_eq!(key(with("/commands/1/id", json!("left"))), "manifest.command");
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
}
