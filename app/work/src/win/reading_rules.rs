//! 看和操作别的应用的界面时，只算数的那些：谁碰不得、叫什么种类、怎么收成一棵小树、编号认不认、按了 Esc 停谁、填没填进去。
//! 对应 `app/senses/ReadingRules.swift`，改一边要改另一边。不碰 Windows，Mac 上也跑测试。

use std::collections::HashMap;

use serde_json::{Map, Value, json};

// 碰不得的应用

/// 系统设置、凭据管理器、安全中心、授权和锁屏的窗口。`rundll32` 是老的“存储的用户名和密码”用的。
const SYSTEM: &[&str] = &[
    "systemsettings.exe", "systemsettingsadminflows.exe", "control.exe", "useraccountcontrolsettings.exe", "credwiz.exe", "rundll32.exe", "credentialuibroker.exe", "credentialenrollmentmanager.exe",
    "consent.exe", "logonui.exe", "lockapp.exe", "winlogon.exe", "sechealthui.exe", "securityhealthhost.exe", "securityhealthsystray.exe", "securityhealthservice.exe", "atlas.exe",
    // 终端和注册表：能往里填命令，就等于绕过了“运行命令”那几项权限
    "cmd.exe", "conhost.exe", "openconsole.exe", "windowsterminal.exe", "wt.exe", "powershell.exe", "pwsh.exe", "powershell_ise.exe", "wsl.exe", "bash.exe", "mintty.exe", "wezterm-gui.exe", "alacritty.exe", "warp.exe", "tabby.exe", "hyper.exe", "rio.exe", "kitty.exe", "putty.exe", "regedit.exe", "mmc.exe",
];
/// 商店应用的编号开头。
const STORE: &[&str] = &["dev.atlas", "windows.immersivecontrolpanel", "microsoft.sechealthui", "microsoft.windows.sechealthui", "microsoft.lockapp", "microsoft.creddialoghost", "microsoft.aad.brokerplugin", "microsoft.accountscontrol", "microsoft.windowsterminal"];
const VAULTS: &[&str] = &["1password", "bitwarden", "keepass", "dashlane", "lastpass", "enpass", "strongbox", "nordpass", "proton pass", "protonpass"];

/// 看编号，也看程序真正在哪。问不出是谁的也不碰。
pub fn barred(id: &str, path: &str) -> bool {
    let (id, path) = (id.to_lowercase(), path.to_lowercase());
    let mut parts = path.split(['\\', '/']).filter(|part| !part.is_empty());
    let Some(file) = parts.next_back() else { return true };
    let own = |name: &str| SYSTEM.contains(&name) || name.starts_with("atlas-") && name.ends_with(".exe");
    own(file) || own(&id)
        || STORE.iter().any(|start| id.starts_with(start))
        // 商店应用的编号前面是开发者，例如 `AgileBits.1Password_…`
        || VAULTS.iter().any(|name| id.contains(name) || file.starts_with(name) || parts.clone().any(|part| part.starts_with(name)))
}
/// 资源管理器的窗口正开着控制面板（凭据管理器也在里面）。`path` 是它自己说的位置，不分语言。
pub fn control_panel(path: &str) -> bool {
    let path = path.to_uppercase();
    ["26EE0668-A00A-44D7-9371-BEB064C98683", "21EC2020-3AEA-1069-A2DD-08002B30309D", "1206F5F1-0569-412C-8FEC-3204630DFB70"].iter().any(|one| path.contains(one))
}

// 一个

/// 一个值、一段字最多留多长。
pub const LONG: usize = 2000;
/// 一个父级下面最多读几个；更多的只看露在外面的。
#[cfg_attr(not(windows), allow(dead_code))]
pub const CROWD: usize = 300;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Frame {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}
impl Frame {
    pub fn middle(self) -> (i32, i32) {
        (self.x + self.w / 2, self.y + self.h / 2)
    }
}
#[derive(Clone, Debug, PartialEq)]
pub struct Piece {
    pub role: &'static str,
    pub name: String,
    pub value: String,
    pub on: bool,
    pub focused: bool,
    pub secret: bool,
    pub at: Option<Frame>,
    /// 下面还有，没全给。
    pub more: bool,
}
impl Default for Piece {
    fn default() -> Self {
        Self { role: "other", name: String::new(), value: String::new(), on: true, focused: false, secret: false, at: None, more: false }
    }
}
impl Piece {
    /// 没有用处的中间层：只有一个孩子时，直接看孩子。
    fn hollow(&self) -> bool {
        matches!(self.role, "group" | "other") && self.name.is_empty() && self.value.is_empty() && !self.focused && !self.secret
    }
    /// 给工具的样子，空的省掉。
    fn said(&self) -> Map<String, Value> {
        let mut one = Map::new();
        one.insert("role".into(), json!(self.role));
        if !self.name.is_empty() {
            one.insert("name".into(), json!(self.name));
        }
        if !self.value.is_empty() && !self.secret {
            one.insert("value".into(), json!(self.value));
        }
        if !self.on {
            one.insert("on".into(), json!(false));
        }
        for (name, yes) in [("focused", self.focused), ("secret", self.secret)] {
            if yes {
                one.insert(name.into(), json!(true));
            }
        }
        if let Some(at) = self.at {
            one.insert("box".into(), json!({ "x": at.x, "y": at.y, "width": at.w, "height": at.h }));
        }
        one
    }
    /// 动手前再认一遍：种类和名字没变，中点还在原来的框里。差一行的不算，免得点到隔壁。
    pub fn same(&self, now: &Piece) -> bool {
        if self.role != now.role || self.name != now.name || self.secret != now.secret {
            return false;
        }
        match (self.at, now.at) {
            (None, None) => true,
            (Some(was), Some(now)) => {
                let (a, b) = (was.middle(), now.middle());
                (a.0 - b.0).abs() <= (was.w / 2).max(4) && (a.1 - b.1).abs() <= (was.h / 2).max(4)
            }
            _ => false,
        }
    }
}
/// 两个系统一样的一小套种类。`edits` 是里面的字能改，`web` 是浏览器画的。
pub fn role(kind: i32, edits: bool, web: bool) -> &'static str {
    match kind {
        50000 | 50031 => "button",
        50003 => if edits { "field" } else { "button" },
        50004 => "field",
        50030 => if web && !edits { "web" } else { "field" },
        50020 => "text",
        50002 => "checkbox",
        50013 => "radio",
        50009 | 50010 => "menu",
        50011 => "item",
        50005 => "link",
        50008 | 50023 | 50028 | 50036 => "list",
        50007 | 50024 | 50029 | 50034 => "row",
        50035 => "cell",
        50019 => "tab",
        50006 => "image",
        50014..=50016 => "slider",
        50032 => "window",
        50001 | 50017 | 50018 | 50021 | 50026 | 50033 | 50037 | 50039 | 50040 => "group",
        _ => "other",
    }
}
/// 勾上、选中写 `on`，没勾是 `off`，一半是 `mixed`。
pub fn ticked(state: i32) -> &'static str {
    match state {
        0 => "off",
        1 => "on",
        _ => "mixed",
    }
}
pub fn short(text: &str) -> String {
    text.chars().take(LONG).collect()
}

// 一棵

pub const MOST: usize = 2000;
pub const DEEPEST: usize = 40;

/// 一层层往下读，收成一棵小树。`E` 是系统给的那个东西，测试里用假的。
pub struct Climb<'a, E> {
    pub id: String,
    pub deep: usize,
    /// 读一个和它的孩子；不该看的、已经没了的是空的。
    pub read: &'a dyn Fn(&E) -> Option<(Piece, Vec<E>)>,
    /// 到点了，或者对方没反应。
    pub over: &'a dyn Fn() -> bool,
    pub cut: bool,
    pub all: Vec<(E, Piece)>,
}
impl<'a, E> Climb<'a, E> {
    pub fn new(id: String, deep: Option<u64>, over: &'a dyn Fn() -> bool, read: &'a dyn Fn(&E) -> Option<(Piece, Vec<E>)>) -> Self {
        Self { id, deep: deep.map_or(DEEPEST, |deep| deep.clamp(1, DEEPEST as u64) as usize), read, over, cut: false, all: vec![] }
    }
    pub fn items(&mut self, from: Vec<E>) -> Vec<Value> {
        self.level(from, 1, 0)
    }
    /// `sunk` 是真的往下走了多少层。压扁的不算进 `depth`，所以要另外防着绕圈。
    fn level(&mut self, from: Vec<E>, depth: usize, sunk: usize) -> Vec<Value> {
        let mut out = vec![];
        for one in from {
            if self.all.len() >= MOST || (self.over)() {
                self.cut = true;
                break;
            }
            let Some((piece, kids)) = (self.read)(&one) else { continue };
            self.cut |= piece.more;
            if piece.hollow() && kids.len() == 1 && sunk < 150 {
                out.extend(self.level(kids, depth, sunk + 1));
                continue;
            }
            let mut said = piece.said();
            said.insert("ref".into(), json!(format!("{}.{}", self.id, self.all.len())));
            self.all.push((one, piece));
            if !kids.is_empty() {
                if depth >= self.deep {
                    self.cut = true;
                } else {
                    let below = self.level(kids, depth + 1, sunk + 1);
                    if !below.is_empty() {
                        said.insert("kids".into(), below.into());
                    }
                }
            }
            out.push(said.into());
        }
        out
    }
}

// 编号

/// 读过的一次。`P` 是哪个窗口、哪个进程，`E` 是系统给的那个东西。
pub struct Page<P, E> {
    pub id: String,
    pub tool: String,
    pub about: P,
    pub all: Vec<(E, Piece)>,
}
/// 记着的最近几次。编号猜不着，别的工具拿去也没用。
pub struct Looks<P, E>(Vec<Page<P, E>>);
impl<P: Clone, E: Clone> Looks<P, E> {
    /// 一个工具留几次、一共留几次。
    const EACH: usize = 6;
    const ALL: usize = 24;
    pub const fn new() -> Self {
        Self(vec![])
    }
    pub fn keep(&mut self, page: Page<P, E>) {
        let tool = page.tool.clone();
        self.0.push(page);
        if self.0.iter().filter(|one| one.tool == tool).count() > Self::EACH {
            if let Some(at) = self.0.iter().position(|one| one.tool == tool) {
                self.0.remove(at);
            }
        } else if self.0.len() > Self::ALL {
            self.0.remove(0);
        }
    }
    fn place(&self, name: &str, tool: &str) -> Option<(usize, usize)> {
        let (id, n) = name.split_once('.')?;
        let n: usize = n.parse().ok()?;
        let at = self.0.iter().position(|page| page.id == id && page.tool == tool && n < page.all.len())?;
        Some((at, n))
    }
    pub fn find(&self, name: &str, tool: &str) -> Option<(P, E, Piece)> {
        let (at, n) = self.place(name, tool)?;
        let (one, piece) = &self.0[at].all[n];
        Some((self.0[at].about.clone(), one.clone(), piece.clone()))
    }
    /// 我们自己把它滚到别处了，以后照新的地方认。
    pub fn moved(&mut self, name: &str, tool: &str, to: Option<Frame>) {
        if let Some((at, n)) = self.place(name, tool) {
            self.0[at].all[n].1.at = to;
        }
    }
}

// Esc

/// 提示条多留几秒；按了 Esc 以后几秒不许再动。
pub const LINGER: f64 = 2.0;
const REST: f64 = 10.0;
/// 谁在动手，按了 Esc 停谁。
#[derive(Default)]
pub struct Reins {
    busy: HashMap<String, usize>,
    last: HashMap<String, f64>,
    until: HashMap<String, f64>,
}
impl Reins {
    pub fn began(&mut self, tool: &str) {
        *self.busy.entry(tool.into()).or_default() += 1;
    }
    pub fn ended(&mut self, tool: &str, now: f64) {
        if let Some(count) = self.busy.get_mut(tool) {
            *count -= 1;
            if *count == 0 {
                self.busy.remove(tool);
            }
        }
        self.last.insert(tool.into(), now);
    }
    /// 正在动手的，和提示条还没收掉的，都停。
    pub fn escape(&mut self, now: f64) {
        for tool in self.busy.keys().chain(self.last.iter().filter(|(_, at)| now - **at < LINGER).map(|(tool, _)| tool)) {
            self.until.insert(tool.clone(), now + REST);
        }
    }
    pub fn stopped(&self, tool: &str, now: f64) -> bool {
        self.until.get(tool).is_some_and(|until| now < *until)
    }
    /// 提示条能收了没有。
    pub fn quiet(&self, now: f64) -> bool {
        self.busy.is_empty() && self.last.values().all(|at| now - at >= LINGER - 0.05)
    }
}

// 填

/// 填进去了没有。电话、卡号这类，对方会自己加空格和横线，字和数字一样就算。
pub fn took(asked: &str, got: &str) -> bool {
    let plain = |text: &str| text.replace("\r\n", "\n").replace('\r', "\n").trim_matches('\n').to_owned();
    if plain(asked) == plain(got) {
        return true;
    }
    let bare = |text: &str| text.chars().filter(|c| c.is_alphanumeric()).collect::<String>();
    // 标点也是要填的：去掉的只能是空白，多出来的只能是标点和空白
    let marks = |text: &str| text.chars().filter(|c| !c.is_alphanumeric() && !c.is_whitespace()).count();
    !bare(asked).is_empty() && bare(asked) == bare(got) && marks(got) >= marks(asked)
}
/// 一个字一个字按。只有一行的框里换行是提交，所以换成空格；按 Tab 会跳到下一个框，也换掉。
pub fn strokes(text: &str, lines: bool) -> Vec<char> {
    text.replace("\r\n", "\n").chars().filter_map(|c| match c {
        '\n' | '\r' => Some(if lines { '\n' } else { ' ' }),
        '\t' => Some(' '),
        c if c.is_control() => None,
        c => Some(c),
    }).collect()
}
/// 提示条上的话。名字是别人起的，换行和太长的收一收。
pub fn notice(tool: &str, app: &str, chinese: bool) -> String {
    let tidy = |name: &str, none: &str| Some(name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect::<String>()).filter(|name| !name.is_empty()).unwrap_or_else(|| none.into());
    if chinese {
        format!("{}正在操作{}，按 Esc 停", tidy(tool, "一个工具"), tidy(app, "别的应用"))
    } else {
        format!("{} is controlling {}. Press Esc to stop", tidy(tool, "A tool"), tidy(app, "another app"))
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;

    #[test]
    fn some_apps_are_never_touched() {
        let system = r"C:\Windows\System32\";
        for name in ["consent.exe", "LogonUI.exe", "CredentialUIBroker.exe", "SecurityHealthSystray.exe", "control.exe", "cmd.exe", "conhost.exe", "regedit.exe"] {
            assert!(barred(&name.to_lowercase(), &format!("{system}{name}")), "{name}");
        }
        assert!(barred("windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel", r"C:\Windows\ImmersiveControlPanel\SystemSettings.exe"));
        assert!(barred("Microsoft.SecHealthUI_8wekyb3d8bbwe!SecHealthUI", r"C:\Program Files\WindowsApps\Microsoft.SecHealthUI\SecHealthUI.exe"));
        for path in [r"C:\Users\a\AppData\Local\1Password\app\8\1Password.exe", r"C:\Program Files\Bitwarden\Bitwarden.exe", r"C:\Program Files\KeePassXC\KeePassXC.exe", r"D:\x\Dashlane.exe", r"C:\LastPass\LastPass.exe", r"C:\Program Files (x86)\Enpass\Enpass.exe", r"C:\Apps\Atlas\atlas.exe", r"C:\Apps\Atlas\atlas-work.exe", r"C:\Program Files\PowerShell\7\pwsh.exe", r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal_1\WindowsTerminal.exe"] {
            assert!(barred(&path.rsplit('\\').next().unwrap().to_lowercase(), path), "{path}");
        }
        // 名字换了，看它真正在哪；问不出来的不碰
        assert!(barred("x.exe", r"C:\Users\a\AppData\Local\1Password\app\8\x.exe"));
        assert!(barred("agilebits.1password_abc!app", r"C:\x\y.exe"));
        assert!(barred("", "") && barred("notepad.exe", ""));
        for path in [r"C:\Windows\System32\notepad.exe", r"C:\Windows\explorer.exe", r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Apps\atlasmap.exe"] {
            assert!(!barred(&path.rsplit('\\').next().unwrap().to_lowercase(), path), "{path}");
        }
    }
    #[test]
    fn the_control_panel_inside_explorer_is_found_in_any_language() {
        assert!(control_panel(r"::{26EE0668-A00A-44D7-9371-BEB064C98683}\0\::{1206F5F1-0569-412C-8FEC-3204630DFB70}"));
        assert!(control_panel("::{21ec2020-3aea-1069-a2dd-08002b30309d}"));
        assert!(!control_panel(r"C:\Users\a\Documents") && !control_panel("::{20D04FE0-3AEA-1069-A2D8-08002B30309D}"));
    }
    #[test]
    fn kinds_have_the_same_names_on_both_systems() {
        let all = [(50000, "button"), (50004, "field"), (50020, "text"), (50002, "checkbox"), (50013, "radio"), (50009, "menu"), (50011, "item"), (50005, "link"), (50008, "list"), (50023, "list"), (50007, "row"), (50029, "row"), (50019, "tab"), (50006, "image"), (50015, "slider"), (50032, "window"), (50033, "group"), (50025, "other"), (1, "other")];
        for (kind, name) in all {
            assert_eq!(role(kind, false, false), name, "{kind}");
        }
        // 能打字的下拉框是输入框，只能选的是按钮；浏览器里的整页和记事本的正文是同一种
        assert_eq!([role(50003, true, false), role(50003, false, false), role(50030, false, true), role(50030, true, true), role(50030, false, false)], ["field", "button", "web", "field", "field"]);
        assert_eq!([0, 1, 2].map(ticked), ["off", "on", "mixed"]);
    }

    /// 假的界面上的一个。
    #[derive(Clone)]
    struct Fake(Piece, Vec<Fake>);
    fn fake(role: &'static str, name: &str, kids: Vec<Fake>) -> Fake {
        Fake(Piece { role, name: name.into(), ..Piece::default() }, kids)
    }
    fn read(one: &Fake) -> Option<(Piece, Vec<Fake>)> {
        (one.0.name != "没了").then(|| (one.0.clone(), one.1.clone()))
    }
    fn outline(items: &[Value]) -> String {
        items.iter().map(|one| {
            let name = one["name"].as_str().map(|name| format!(":{name}")).unwrap_or_default();
            let kids = one["kids"].as_array().map(|kids| format!("({})", outline(kids))).unwrap_or_default();
            format!("{}{name}{kids}", one["role"].as_str().unwrap())
        }).collect::<Vec<_>>().join(" ")
    }
    fn climb(deep: Option<u64>, from: Vec<Fake>) -> (String, bool, usize) {
        let mut one = Climb::new("x".into(), deep, &|| false, &read);
        let items = one.items(from);
        (outline(&items), one.cut, one.all.len())
    }
    #[test]
    fn empty_layers_are_folded_away() {
        let from = vec![fake("group", "", vec![fake("other", "", vec![fake("button", "好", vec![])])]), fake("group", "工具栏", vec![fake("button", "存", vec![])]), fake("group", "", vec![fake("text", "甲", vec![]), fake("text", "没了", vec![])]), fake("button", "没了", vec![])];
        assert_eq!(climb(None, from), ("button:好 group:工具栏(button:存) group(text:甲)".into(), false, 5));
        // 光标在里面的留着，不然不知道键盘在哪
        let mut held = fake("group", "", vec![fake("text", "甲", vec![])]);
        held.0.focused = true;
        assert_eq!(climb(None, vec![held]).0, "group(text:甲)");
        let thin = (0..100).fold(fake("button", "底", vec![]), |below, _| fake("group", "", vec![below]));
        assert_eq!(climb(None, vec![thin]), ("button:底".into(), false, 1));
    }
    #[test]
    fn it_stops_in_time() {
        let (_, cut, count) = climb(None, (0..2500).map(|n| fake("text", &n.to_string(), vec![])).collect());
        assert!(cut && count == MOST);
        let tower = (0..60).fold(fake("button", "底", vec![]), |below, n| fake("group", &n.to_string(), vec![below]));
        let (_, cut, count) = climb(None, vec![tower]);
        assert!(cut && count == DEEPEST);
        assert_eq!(climb(Some(1), vec![fake("list", "单", vec![fake("row", "", vec![])])]), ("list:单".into(), true, 1));
        let asked = Cell::new(0);
        let over = || {
            asked.set(asked.get() + 1);
            asked.get() > 3
        };
        let mut late = Climb::new("x".into(), None, &over, &read);
        late.items((0..9).map(|n| fake("text", &n.to_string(), vec![])).collect());
        assert!(late.cut && late.all.len() == 3);
    }
    #[test]
    fn a_secret_says_nothing_but_that() {
        let secret = Piece { role: "field", value: "不能给".into(), secret: true, on: false, at: Some(Frame { x: 1, y: 2, w: 3, h: 4 }), ..Piece::default() };
        assert_eq!(Value::from(secret.said()), json!({ "role": "field", "secret": true, "on": false, "box": { "x": 1, "y": 2, "width": 3, "height": 4 } }));
        assert_eq!(short(&"长".repeat(3000)).chars().count(), LONG);
    }
    #[test]
    fn it_must_still_be_the_same_one() {
        let was = Piece { role: "button", name: "存".into(), at: Some(Frame { x: 100, y: 100, w: 80, h: 20 }), ..Piece::default() };
        let at = |x, y| Piece { at: Some(Frame { x, y, w: 80, h: 20 }), ..was.clone() };
        assert!(was.same(&was) && was.same(&at(120, 105)));
        assert!(!was.same(&at(100, 120)) && !was.same(&Piece { name: "删".into(), ..was.clone() }) && !was.same(&Piece { role: "link", ..was.clone() }) && !was.same(&Piece { at: None, ..was.clone() }) && !was.same(&Piece { secret: true, ..was.clone() }));
    }
    #[test]
    fn a_number_works_only_for_its_own_tool() {
        let page = |id: &str, tool: &str| Page { id: id.into(), tool: tool.into(), about: 1, all: vec![(7, Piece::default())] };
        let mut looks = Looks::new();
        looks.keep(page("a", "one"));
        assert_eq!(looks.find("a.0", "one").unwrap().1, 7);
        for (name, tool) in [("a.0", "two"), ("a.1", "one"), ("a.-1", "one"), ("b.0", "one"), ("a", "one"), ("a.0.0", "one"), ("", "one")] {
            assert!(looks.find(name, tool).is_none(), "{name}");
        }
        let to = Some(Frame { x: 1, y: 2, w: 3, h: 4 });
        looks.moved("a.0", "two", to);
        assert!(looks.find("a.0", "one").unwrap().2.at.is_none());
        looks.moved("a.0", "one", to);
        assert_eq!(looks.find("a.0", "one").unwrap().2.at, to);
        (0..6).for_each(|n| looks.keep(page(&format!("n{n}"), "one")));
        assert!(looks.find("a.0", "one").is_none() && looks.find("n0.0", "one").is_some());
        (0..40).for_each(|n| looks.keep(page(&format!("m{n}"), &format!("tool{n}"))));
        assert!(looks.find("m16.0", "tool16").is_some() && looks.find("m15.0", "tool15").is_none() && looks.find("n5.0", "one").is_none());
    }
    #[test]
    fn escape_stops_whoever_is_at_it() {
        let mut reins = Reins::default();
        reins.began("one");
        reins.escape(100.0);
        assert!(reins.stopped("one", 100.0) && reins.stopped("one", 109.9) && !reins.stopped("one", 110.0) && !reins.stopped("two", 100.0));
        reins.ended("one", 101.0);
        reins.ended("two", 90.0);
        reins.escape(102.0);
        assert!(reins.stopped("one", 111.9) && !reins.stopped("two", 102.0));
        assert!(!reins.quiet(102.0) && reins.quiet(103.1));
        reins.began("one");
        assert!(!reins.quiet(200.0));
    }
    #[test]
    fn what_was_filled_is_checked() {
        assert!(took("a\r\nb", "a\nb") && took("字", "字\n") && took("13800138000", "138 0013 8000") && took("", ""));
        assert!(!took("abc", "") && !took("abc", "ab") && !took("", "旧的") && !took("!!", "") && !took("a.b", "ab") && !took("abc", "xabc"));
        assert_eq!(strokes("a\r\n\tb\u{7}", true), ['a', '\n', ' ', 'b']);
        assert_eq!(strokes("a\nb", false), ['a', ' ', 'b']);
        assert_eq!(notice("翻译", "记事本", true), "翻译正在操作记事本，按 Esc 停");
        assert_eq!(notice("", "Notepad", false), "A tool is controlling Notepad. Press Esc to stop");
        assert_eq!(notice("a\nb", "", true), "a b正在操作别的应用，按 Esc 停");
    }
}
