//! 键盘规则里只判断、不碰系统的那些，对应 `app/senses/KeyRules.swift` 和 `Keying.swift`：按了一个键，吃不吃、要做什么。
//! 钩子当场问这里，这里不等别人；要做的事写成 `Act` 交出去。
//!
//! 工具按 Mac 写：`⌘` 和 `⌃` 在 Windows 上都是 Ctrl，和 `sdk/src/words.ts` 显示给用户的一样。

use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};

pub const CTRL: u8 = 1;
pub const ALT: u8 = 2;
pub const SHIFT: u8 = 4;
pub const WIN: u8 = 8;
/// 右 Alt 在有的键盘上是用来打特殊字符的，系统会同时按下一个假的 Ctrl。带着它的不算快捷键。
pub const TYPING: u8 = 16;
/// 大写锁定当“超级键”时加上的。不带 Windows 键：Ctrl+Alt+Shift+Win 是系统打开 Office 的键。
pub const HYPER: u8 = CTRL | ALT | SHIFT;

pub const CAPS: u16 = 0x14;
const ESC: u16 = 0x1B;
const LCTRL: u16 = 0xA2;
const RCTRL: u16 = 0xA3;

/// 键盘上的一个键：系统的虚拟键码，和它在键盘上的位置（扫描码，加长的带 `0xE000`）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Key {
    pub vk: u16,
    pub scan: u16,
}
/// 按下去的一次：哪个键，带着哪些修饰键。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stroke {
    pub key: Key,
    pub mods: u8,
}

/// 苹果键码在 Windows 上是哪个键。位置照美式键盘。
const PLACES: &[(u16, u16, u16)] = &[
    (0, 0x41, 0x1E), (1, 0x53, 0x1F), (2, 0x44, 0x20), (3, 0x46, 0x21), (4, 0x48, 0x23), (5, 0x47, 0x22), (6, 0x5A, 0x2C), (7, 0x58, 0x2D), (8, 0x43, 0x2E), (9, 0x56, 0x2F),
    (11, 0x42, 0x30), (12, 0x51, 0x10), (13, 0x57, 0x11), (14, 0x45, 0x12), (15, 0x52, 0x13), (16, 0x59, 0x15), (17, 0x54, 0x14), (18, 0x31, 0x02), (19, 0x32, 0x03), (20, 0x33, 0x04),
    (21, 0x34, 0x05), (22, 0x36, 0x07), (23, 0x35, 0x06), (24, 0xBB, 0x0D), (25, 0x39, 0x0A), (26, 0x37, 0x08), (27, 0xBD, 0x0C), (28, 0x38, 0x09), (29, 0x30, 0x0B), (30, 0xDD, 0x1B),
    (31, 0x4F, 0x18), (32, 0x55, 0x16), (33, 0xDB, 0x1A), (34, 0x49, 0x17), (35, 0x50, 0x19), (37, 0x4C, 0x26), (38, 0x4A, 0x24), (39, 0xDE, 0x28), (40, 0x4B, 0x25), (41, 0xBA, 0x27),
    (42, 0xDC, 0x2B), (43, 0xBC, 0x33), (44, 0xBF, 0x35), (45, 0x4E, 0x31), (46, 0x4D, 0x32), (47, 0xBE, 0x34), (50, 0xC0, 0x29),
    // 下面这些不分键盘布局
    (36, 0x0D, 0x1C), (48, 0x09, 0x0F), (49, 0x20, 0x39), (51, 0x08, 0x0E), (53, 0x1B, 0x01), (76, 0x0D, 0xE01C), (117, 0x2E, 0xE053), (115, 0x24, 0xE047), (119, 0x23, 0xE04F),
    (116, 0x21, 0xE049), (121, 0x22, 0xE051), (123, 0x25, 0xE04B), (124, 0x27, 0xE04D), (125, 0x28, 0xE050), (126, 0x26, 0xE048),
    (122, 0x70, 0x3B), (120, 0x71, 0x3C), (99, 0x72, 0x3D), (118, 0x73, 0x3E), (96, 0x74, 0x3F), (97, 0x75, 0x40), (98, 0x76, 0x41), (100, 0x77, 0x42), (101, 0x78, 0x43), (109, 0x79, 0x44),
    (103, 0x7A, 0x57), (111, 0x7B, 0x58), (105, 0x7C, 0x64), (107, 0x7D, 0x65), (113, 0x7E, 0x66), (106, 0x7F, 0x67), (64, 0x80, 0x68), (79, 0x81, 0x69), (80, 0x82, 0x6A), (90, 0x83, 0x6B),
];
/// 打字的那些键。它们认位置，别的认键码。
fn types(code: u16) -> bool {
    code <= 50 && !matches!(code, 36 | 48 | 49)
}
pub fn place(code: u16) -> Option<Key> {
    PLACES.iter().find(|(mac, ..)| *mac == code).map(|&(_, vk, scan)| Key { vk, scan })
}
/// 反过来：这个键的苹果键码。扫描码是 0 的（别的软件发的）照键码认。
pub fn code_of(key: Key) -> Option<u16> {
    let one = |fits: &dyn Fn(&(u16, u16, u16)) -> bool| PLACES.iter().find(|one| fits(one)).map(|one| one.0);
    let by_place = if key.scan == 0 { None } else { one(&|&(code, _, scan)| types(code) && scan == key.scan) };
    by_place.or_else(|| one(&|&(code, vk, _)| (key.scan == 0 || !types(code)) && vk == key.vk))
}

/// 问键盘布局的两件事。测试里用假的。
pub trait Layout {
    /// 这个键不带修饰键打出什么字，小写。
    fn text(&self, key: Key) -> Option<char>;
    /// 打出这个字要按哪个键。
    fn key(&self, letter: char) -> Option<Key>;
    /// 这个位置上的键，在这个布局里的键码。
    fn there(&self, key: Key) -> Key {
        key
    }
}

/// 一个键加修饰键。有 `letter` 的认打出来的字，没有的认键盘上的位置。
#[derive(Clone, Debug, PartialEq)]
pub struct Combo {
    pub code: u16,
    pub mods: u8,
    pub letter: Option<char>,
}
impl Combo {
    pub fn of(given: &Value) -> Option<Combo> {
        let code = u16::try_from(given["key"].as_u64()?).ok().filter(|code| place(*code).is_some())?;
        let flags = given["flags"].as_u64().unwrap_or(0);
        let one = |bit: u64, to: u8| if flags & 1 << bit != 0 { to } else { 0 };
        let letter = given["letter"].as_str().and_then(|text| text.chars().next()).map(|c| c.to_ascii_lowercase());
        Some(Combo { code, mods: one(17, SHIFT) | one(18, CTRL) | one(19, ALT) | one(20, CTRL), letter })
    }
    /// 俄语这类打不出拉丁字母的，照键的位置认。
    pub fn fits(&self, at: Stroke, layout: &dyn Layout) -> bool {
        if at.mods != self.mods {
            return false;
        }
        let here = code_of(at.key) == Some(self.code);
        match self.letter {
            // 字母和数字的键码跟着布局走，不用再问
            Some(c) if c.is_ascii_alphanumeric() => at.key.vk == c.to_ascii_uppercase() as u16,
            Some(c) => match layout.text(at.key) {
                Some(text) => text == c || here && !text.is_ascii(),
                None => here,
            },
            None => here,
        }
    }
    /// 替用户按时按哪个键。
    pub fn stroke(&self, layout: &dyn Layout) -> Stroke {
        let here = || place(self.code).map(|key| if types(self.code) { layout.there(key) } else { key });
        let key = self.letter.and_then(|c| layout.key(c)).or_else(here).unwrap_or_default();
        Stroke { key, mods: self.mods }
    }
}
/// 给人看的写法：`Ctrl+Shift+K`。
pub fn signs(at: Stroke, layout: &dyn Layout) -> String {
    let mods = [(CTRL, "Ctrl"), (ALT, "Alt"), (SHIFT, "Shift"), (WIN, "Win")].into_iter().filter(|(bit, _)| at.mods & bit != 0).map(|(_, name)| name.to_owned());
    let name = match at.key.vk {
        0x0D => "Enter".into(), 0x09 => "Tab".into(), 0x20 => "Space".into(), 0x08 => "Backspace".into(), ESC => "Esc".into(), 0x2E => "Delete".into(),
        0x24 => "Home".into(), 0x23 => "End".into(), 0x21 => "PgUp".into(), 0x22 => "PgDn".into(), 0x25 => "←".into(), 0x26 => "↑".into(), 0x27 => "→".into(), 0x28 => "↓".into(),
        vk @ 0x70..=0x87 => format!("F{}", vk - 0x6F),
        vk @ (0x30..=0x39 | 0x41..=0x5A) => char::from(vk as u8).to_string(),
        _ => layout.text(at.key).map(|c| c.to_uppercase().collect()).unwrap_or_default(),
    };
    mods.chain([name]).filter(|part| !part.is_empty()).collect::<Vec<_>>().join("+")
}

/// 在哪些应用里管用。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Scope {
    only: Option<Vec<String>>,
    not: Vec<String>,
}
fn list(given: &Value) -> Option<Vec<String>> {
    given.as_array().map(|all| all.iter().filter_map(Value::as_str).map(str::to_owned).collect())
}
impl Scope {
    pub fn of(given: &Value) -> Scope {
        Scope { only: list(&given["only"]), not: list(&given["not"]).unwrap_or_default() }
    }
    pub fn has(&self, app: &str) -> bool {
        self.only.as_ref().map_or_else(|| !self.not.iter().any(|one| one == app), |only| only.iter().any(|one| one == app))
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum How {
    /// 已经有结果了，只等松手。
    Off,
    Hold,
    Twice,
}
#[derive(Clone, Debug, PartialEq)]
pub enum When {
    Keys(Combo),
    Tap(String),
    Hold(String, f64),
    Button(u32),
}
#[derive(Clone, Debug, PartialEq)]
pub enum Then {
    Tell,
    Block,
    Send(Combo),
    Needs(How, f64),
}
#[derive(Clone, Debug, PartialEq)]
pub struct Rule {
    pub id: String,
    pub when: When,
    pub then: Then,
    pub apps: Scope,
    /// 拦下时提示里写的话，`{app}` 换成应用的名字。
    pub words: Option<String>,
}
impl Rule {
    /// 写得不对就是空的。
    pub fn of(given: &Value) -> Option<Rule> {
        let (id, when, then) = (given["id"].as_str()?, &given["when"], &given["then"]);
        let made = if !when["keys"].is_null() {
            When::Keys(Combo::of(&when["keys"])?)
        } else if let Some(name) = when["tap"].as_str().filter(|name| Lone::known(name)) {
            When::Tap(name.into())
        } else if let Some(name) = when["hold"].as_str().filter(|name| Lone::known(name)) {
            When::Hold(name.into(), when["seconds"].as_f64().unwrap_or(0.5).clamp(0.1, 5.0))
        } else {
            When::Button(when["button"].as_u64().filter(|n| (2..32).contains(n))? as u32)
        };
        let does = if then["tell"] == true {
            Then::Tell
        } else if then["block"] == true {
            Then::Block
        } else if !then["send"].is_null() {
            Then::Send(Combo::of(&then["send"])?)
        } else if let Some(seconds) = then["needs"]["hold"].as_f64() {
            Then::Needs(How::Hold, seconds.clamp(0.2, 5.0))
        } else {
            Then::Needs(How::Twice, then["needs"]["twice"].as_f64()?.clamp(0.3, 5.0))
        };
        // 修饰键只告诉工具，照样放过去：吃掉它，组合键就都没了
        let fine = match (&made, &does) {
            (When::Keys(_), _) => true,
            (When::Button(_), does) => !matches!(does, Then::Needs(..)),
            (_, does) => *does == Then::Tell,
        };
        fine.then(|| Rule { id: id.into(), when: made, then: does, apps: Scope::of(&when["apps"]), words: then["say"].as_str().map(|text| text.chars().take(120).collect()) })
    }
}

// 要按住、再按一次才放行

/// 一条要按住或再按一次的规则。
#[derive(Clone, Debug, PartialEq)]
pub struct Guard {
    pub id: String,
    pub how: How,
    pub seconds: f64,
}
#[derive(Debug, PartialEq)]
pub enum Next {
    Pass,
    Swallow,
    Ask,
    Release,
}
#[derive(Clone, Debug)]
struct Kept {
    what: Guard,
    how: How,
    key: u16,
    app: String,
    at: f64,
    /// 手是不是松了，是不是已经放给应用了。
    up: bool,
    sent: bool,
}
/// 拦着的这一下。有结果以后手还按着，重复的要接着吃掉，不然下一个窗口、下一个应用也会被关掉。
#[derive(Default)]
pub struct Keeper(Option<Kept>);
impl Keeper {
    pub fn busy(&self) -> bool {
        self.0.is_some()
    }
    pub fn holding(&self) -> bool {
        self.0.as_ref().is_some_and(|one| one.how == How::Hold)
    }
    pub fn down(&mut self, what: Option<Guard>, key: u16, app: &str, at: f64, again: bool) -> Next {
        // 按着不放时一直重复。拦过的那一下，重复的也不能漏过去
        if again {
            return if self.0.as_ref().is_some_and(|one| one.key == key && !one.up) { Next::Swallow } else { Next::Pass };
        }
        if let Some(old) = self.0.as_mut().filter(|old| old.how == How::Twice && Some(&old.what) == what.as_ref() && old.app == app && old.up && at - old.at <= old.what.seconds) {
            (old.how, old.key, old.at, old.up, old.sent) = (How::Off, key, at, false, true);
            return Next::Release;
        }
        self.0 = what.filter(|what| what.how != How::Off).map(|what| Kept { how: what.how, what, key, app: app.into(), at, up: false, sent: false });
        if self.0.is_some() { Next::Ask } else { Next::Pass }
    }
    /// 松开字母键。返回 `true` 是这一下也要吃掉。
    pub fn up(&mut self, key: u16) -> bool {
        let Some(old) = self.0.as_mut().filter(|old| old.key == key && !old.up) else { return false };
        let sent = old.sent;
        if old.how == How::Twice {
            old.up = true;
        } else {
            self.0 = None;
        }
        !sent
    }
    /// 松开修饰键：长按的不算了；按两次的可以松开再按。
    pub fn let_go(&mut self) {
        if let Some(old) = self.0.as_mut().filter(|old| old.how == How::Hold) {
            old.how = How::Off;
        }
    }
    /// 按够时间了。返回 `true` 就真的按下去。按着的时候换了应用就不算，免得退错。
    pub fn full(&mut self, app: &str, at: f64) -> bool {
        let Some(old) = self.0.as_mut().filter(|old| old.how == How::Hold && !old.up && at - old.at >= old.what.seconds - 0.02) else { return false };
        old.how = How::Off;
        old.app == app
    }
    /// 换了应用：前面那一下不算了。
    pub fn leave(&mut self) {
        match self.0.as_mut() {
            Some(old) if !old.up => old.how = How::Off,
            _ => self.0 = None,
        }
    }
}

/// 键老了，按一下出两个字：松开以后只隔几毫秒又按下。人打叠字没有这么快。
#[derive(Default)]
pub struct Echo {
    /// 秒。0 是不滤。
    pub gap: f64,
    ups: HashMap<u16, f64>,
    eaten: HashSet<u16>,
}
impl Echo {
    pub fn new(gap: f64) -> Echo {
        Echo { gap, ..Echo::default() }
    }
    /// 返回 `false` 是吃掉。
    pub fn down(&mut self, key: u16, at: f64, again: bool) -> bool {
        // 吃掉的那下一直按着，系统开始重复了，那就是真按着
        if again || !self.ups.get(&key).is_some_and(|up| at - up < self.gap) {
            self.eaten.remove(&key);
            return true;
        }
        self.eaten.insert(key);
        false
    }
    pub fn up(&mut self, key: u16, at: f64) -> bool {
        self.ups.insert(key, at);
        !self.eaten.remove(&key)
    }
}

/// 修饰键：键码、名字、左右、是哪一个。Windows 键没有名字能指到它，但按着它时别的都不算单独按。
const MODS: &[(u16, &str, &str, u8)] = &[
    (LCTRL, "ctrl", "ctrl-left", CTRL), (RCTRL, "ctrl", "ctrl-right", CTRL), (0xA4, "alt", "alt-left", ALT), (0xA5, "alt", "alt-right", ALT),
    (0xA0, "shift", "shift-left", SHIFT), (0xA1, "shift", "shift-right", SHIFT), (0x5B, "", "", WIN), (0x5C, "", "", WIN),
];
pub fn modifier(vk: u16) -> Option<u8> {
    MODS.iter().find(|one| one.0 == vk).map(|one| one.3)
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Said {
    Tap(u16),
    Up(u16),
}
/// 单独点一下、单独按住一个修饰键。中间按了别的键、点了鼠标，就是在用快捷键，不算。
#[derive(Default)]
pub struct Lone {
    /// 哪个键、什么时候按的、那时点过几次鼠标、是不是已经算按住了。
    pub now: Option<(u16, f64, u32, bool)>,
}
impl Lone {
    const QUICK: f64 = 0.35;
    /// `cmd` 和 `ctrl` 是同一个键。Windows 不让程序知道 fn，所以没有它。
    fn plain(name: &str) -> String {
        name.replacen("cmd", "ctrl", 1)
    }
    pub fn known(name: &str) -> bool {
        let name = Self::plain(name);
        !name.is_empty() && MODS.iter().any(|one| one.1 == name || one.2 == name)
    }
    pub fn fits(name: &str, key: u16) -> bool {
        let name = Self::plain(name);
        MODS.iter().any(|one| one.0 == key && (one.1 == name || one.2 == name))
    }
    /// 修饰键有变化。`mods` 是变完以后按着的。
    pub fn change(&mut self, key: u16, mods: u8, at: f64, clicks: u32) -> Option<Said> {
        let mine = modifier(key).unwrap_or(0);
        let Some((old, since, before, held)) = self.now else {
            if mine != 0 && mods == mine {
                self.now = Some((key, at, clicks, false));
            }
            return None;
        };
        // 按着不放时系统一直重复同一个键
        if old == key && mods == mine {
            return None;
        }
        if old != key || mods != 0 {
            return self.leave();
        }
        self.now = None;
        if held { Some(Said::Up(key)) } else { (at - since < Self::QUICK && before == clicks).then_some(Said::Tap(key)) }
    }
    /// 按了别的键，或者换了应用。已经算按住的，要说一声松开了。
    pub fn leave(&mut self) -> Option<Said> {
        self.now.take().filter(|now| now.3).map(|now| Said::Up(now.0))
    }
}

// 整个键盘

/// 键盘上发生的一下。
pub struct Press<'a> {
    pub key: Key,
    pub down: bool,
    /// 手按的，不是别的软件发的。
    pub hand: bool,
    /// 这一下以前按着的修饰键。
    pub mods: u8,
    /// 秒，一直往前走就行。
    pub at: f64,
    /// 最前面的应用。
    pub app: &'a str,
    /// 点过几次鼠标，只看变没变。
    pub clicks: u32,
    /// 正在输密码。
    pub secret: bool,
}
/// 拦下时屏幕上的提示。
#[derive(Clone, Debug, PartialEq)]
pub struct Card {
    pub keys: String,
    pub words: Option<String>,
    pub how: How,
    pub seconds: f64,
}
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    /// 对哪件活说什么。
    Say(u64, Value),
    /// 替用户按一下。
    Tap(Stroke),
    /// 换到下一个输入法。
    Source,
    Show(Card),
    Hide,
    /// 用户按了急停。
    Escaped,
}
struct Board {
    job: u64,
    caps: Option<Value>,
    repeats: f64,
}
#[derive(Default)]
pub struct Desk {
    rules: Vec<(u64, Vec<Rule>)>,
    board: Option<Board>,
    /// 正按着大写锁定：什么时候按下的，按着时有没有用过别的键。
    held: Option<(f64, bool)>,
    /// 按下时吃掉了的，松开也要吃掉。
    swallowed: HashSet<u16>,
    /// 按着的键上次是什么时候说的。系统不说是不是重复的，要自己记。
    down: HashMap<u16, f64>,
    keeper: Keeper,
    /// 正拦着的那一条要按着哪几个修饰键，和够了时间按什么。
    guarded: Option<Stroke>,
    echo: Echo,
    lone: Lone,
    /// 说过“按住了”的，松开时要再说一声。
    holding: HashSet<String>,
    clicked: HashMap<u32, (u64, Rule)>,
}
/// 按着不放时，最多隔这么久重复一次；再久就是上次松开没听到。
const REPEAT: f64 = 1.2;

impl Desk {
    /// 登记一批规则，返回写得不对的编号。
    pub fn add(&mut self, job: u64, given: &Value) -> Vec<String> {
        let given: Vec<_> = given.as_array().into_iter().flatten().collect();
        let all: Vec<_> = given.iter().take(300).filter_map(|one| Rule::of(one)).collect();
        let bad = given.iter().filter_map(|one| one["id"].as_str()).filter(|id| !all.iter().any(|rule| rule.id == *id)).map(str::to_owned).collect();
        self.rules.push((job, all));
        self.fresh();
        bad
    }
    /// 改键盘的那一份，没写的不变。
    pub fn set(&mut self, job: u64, now: &Value) {
        if self.board.as_ref().is_none_or(|board| board.job != job) {
            self.board = Some(Board { job, caps: None, repeats: 0.0 });
        }
        let Some(board) = self.board.as_mut() else { return };
        if let Some(caps) = now.get("caps") {
            board.caps = caps.is_object().then(|| caps.clone());
        }
        if let Some(repeats) = now.get("repeats") {
            board.repeats = repeats.as_f64().unwrap_or(0.0).clamp(0.0, 200.0);
        }
        let gap = board.repeats / 1000.0;
        if gap != self.echo.gap {
            self.echo = Echo::new(gap);
        }
        self.fresh();
    }
    pub fn board(&self) -> Option<u64> {
        self.board.as_ref().map(|board| board.job)
    }
    pub fn drop(&mut self, job: u64) {
        self.rules.retain(|one| one.0 != job);
        if self.board() == Some(job) {
            self.board = None;
            self.echo = Echo::default();
        }
        self.fresh();
    }
    fn fresh(&mut self) {
        (self.keeper, self.held, self.lone, self.guarded) = (Keeper::default(), None, Lone::default(), None);
        self.holding.clear();
    }
    fn all(&self) -> impl Iterator<Item = &Rule> {
        self.rules.iter().flat_map(|(_, all)| all)
    }
    /// 要不要听键盘、鼠标。
    pub fn wants(&self) -> (bool, bool) {
        let button = |rule: &Rule| matches!(rule.when, When::Button(_));
        let board = self.board.as_ref().is_some_and(|board| board.caps.is_some() || board.repeats > 0.0);
        (board || self.all().any(|rule| !button(rule)), self.all().any(button))
    }
    /// 有等着时间到的。
    pub fn waits(&self) -> bool {
        self.keeper.holding() || self.lone.now.is_some_and(|now| self.all().any(|rule| matches!(&rule.when, When::Hold(name, _) if Lone::fits(name, now.0))))
    }

    /// 键盘上有动静。返回吃不吃，和要做什么。
    pub fn key(&mut self, press: &Press, layout: &dyn Layout) -> (bool, Vec<Act>) {
        let mut acts = vec![];
        let eaten = self.heard(press, layout, &mut acts);
        (eaten, acts)
    }
    fn heard(&mut self, press: &Press, layout: &dyn Layout, acts: &mut Vec<Act>) -> bool {
        let vk = press.key.vk;
        let again = press.down && self.down.get(&vk).is_some_and(|at| press.at - at < REPEAT);
        if press.down { self.down.insert(vk, press.at) } else { self.down.remove(&vk) };
        // 几个工具可能各有各的监听，放过去，让每一个都听得到
        if press.down && !again && escapes(press.key, press.mods) {
            acts.push(Act::Escaped);
            return false;
        }
        if press.secret {
            if self.held.is_some() || self.keeper.busy() || self.lone.now.is_some() {
                self.held = None;
                self.away(acts);
            }
            return !press.down && self.swallowed.remove(&vk);
        }
        let own = modifier(vk);
        if own.is_none() && self.echo.gap > 0.0 && press.hand {
            let fine = if press.down { self.echo.down(vk, press.at, again) } else { self.echo.up(vk, press.at) };
            if !fine {
                return true;
            }
        }
        if let Some(bit) = own {
            let now = after(press, bit);
            self.alone(vk, now, press, acts);
            if self.keeper.holding() && self.guarded.is_some_and(|at| at.mods & !now != 0) {
                self.keeper.let_go();
                acts.push(Act::Hide);
            }
            return false;
        }
        if press.down {
            let said = self.lone.leave();
            self.said(said, press.app, acts);
        }
        if vk == CAPS && let Some(caps) = self.board.as_ref().and_then(|board| board.caps.clone()) {
            self.caps(press, &caps, acts);
            return true;
        }
        if !press.down {
            // 两边都要记，不能只问前一个
            let kept = self.keeper.up(vk);
            if kept && !self.keeper.busy() {
                acts.push(Act::Hide);
            }
            return self.swallowed.remove(&vk) || kept;
        }
        let at = Stroke { key: press.key, mods: press.mods };
        match self.changed(at, press, again, layout, acts) {
            // 换成了别的键：原来的吃掉，换好的过一遍防误按再按
            Some(Some(to)) => {
                self.swallowed.insert(vk);
                if self.keep(to, press, again, layout, acts) { true } else { acts.push(Act::Tap(to)); true }
            }
            Some(None) => { self.swallowed.insert(vk); true }
            None => self.keep(at, press, again, layout, acts),
        }
    }
    /// 第一条对得上的。
    fn find(&self, at: Stroke, app: &str, layout: &dyn Layout, which: impl Fn(&Then) -> bool) -> Option<(u64, &Rule)> {
        self.rules.iter().flat_map(|(job, all)| all.iter().map(move |rule| (*job, rule))).find(|(_, rule)| matches!(&rule.when, When::Keys(combo) if which(&rule.then) && rule.apps.has(app) && combo.fits(at, layout)))
    }
    /// 大写锁定和换键。`None` 是没变，`Some(None)` 是用掉了，`Some(Some)` 是换成这个。
    fn changed(&mut self, at: Stroke, press: &Press, again: bool, layout: &dyn Layout, acts: &mut Vec<Act>) -> Option<Option<Stroke>> {
        if let (Some(held), Some(board)) = (self.held.as_mut(), self.board.as_ref()) {
            held.1 = true;
            let caps = board.caps.as_ref()?;
            let hyper = caps["hold"] != "control";
            if hyper && let Some(code) = code_of(at.key) && caps["keys"].as_array().is_some_and(|all| all.iter().any(|one| one.as_u64() == Some(code.into()))) {
                // 按着不放只算一次。做什么只有工具知道，这里只说按了哪个键
                if !again {
                    acts.push(Act::Say(board.job, json!({ "key": code })));
                }
                return Some(None);
            }
            return Some(Some(Stroke { key: at.key, mods: at.mods & !TYPING | if hyper { HYPER } else { CTRL } }));
        }
        let (job, rule) = self.find(at, press.app, layout, |then| !matches!(then, Then::Needs(..)))?;
        match &rule.then {
            Then::Send(to) => Some(Some(to.stroke(layout))),
            Then::Tell if !again => {
                acts.push(Act::Say(job, json!({ "rule": rule.id, "up": false })));
                Some(None)
            }
            _ => Some(None),
        }
    }
    fn caps(&mut self, press: &Press, caps: &Value, acts: &mut Vec<Act>) {
        if press.down {
            self.held.get_or_insert((press.at, false));
            return;
        }
        let Some((since, used)) = self.held.take() else { return };
        if used || press.at - since >= Lone::QUICK {
            return;
        }
        let tap = |vk, scan| Act::Tap(Stroke { key: Key { vk, scan }, mods: press.mods });
        match caps["tap"].as_str().unwrap_or("caps") {
            "caps" => acts.push(tap(CAPS, 0x3A)),
            "esc" => acts.push(tap(ESC, 1)),
            "source" => acts.push(Act::Source),
            _ => {}
        }
    }
    /// 要不要拦下来等按住、再按一次。
    fn keep(&mut self, at: Stroke, press: &Press, again: bool, layout: &dyn Layout, acts: &mut Vec<Act>) -> bool {
        if !press.hand {
            return false;
        }
        let found = self.find(at, press.app, layout, |then| matches!(then, Then::Needs(..))).and_then(|(_, rule)| match rule.then {
            Then::Needs(how, seconds) => Some((Guard { id: rule.id.clone(), how, seconds }, rule.words.clone())),
            _ => None,
        });
        if found.is_none() && !self.keeper.busy() {
            return false;
        }
        let (what, words) = found.map_or((None, None), |(what, words)| (Some(what), words));
        match self.keeper.down(what.clone(), press.key.vk, press.app, press.at, again) {
            Next::Swallow => true,
            Next::Ask => {
                let Some(what) = what else { return false };
                self.guarded = Some(at);
                acts.push(Act::Show(Card { keys: signs(at, layout), words, how: what.how, seconds: what.seconds }));
                true
            }
            next => {
                if next == Next::Release || !self.keeper.busy() {
                    acts.push(Act::Hide);
                }
                false
            }
        }
    }
    /// 单独点、单独按住修饰键。都照样放过去。
    fn alone(&mut self, vk: u16, now: u8, press: &Press, acts: &mut Vec<Act>) {
        if self.all().any(|rule| matches!(rule.when, When::Tap(_) | When::Hold(..))) {
            let said = self.lone.change(vk, now, press.at, press.clicks);
            self.said(said, press.app, acts);
        }
    }
    fn tell(&self, which: impl Fn(&Rule) -> bool, up: bool, acts: &mut Vec<Act>) {
        for (job, all) in &self.rules {
            acts.extend(all.iter().filter(|rule| which(rule)).map(|rule| Act::Say(*job, json!({ "rule": rule.id, "up": up }))));
        }
    }
    fn said(&mut self, what: Option<Said>, app: &str, acts: &mut Vec<Act>) {
        match what {
            Some(Said::Tap(key)) => self.tell(|rule| matches!(&rule.when, When::Tap(name) if Lone::fits(name, key)) && rule.apps.has(app), false, acts),
            Some(Said::Up(_)) => {
                let held = std::mem::take(&mut self.holding);
                self.tell(|rule| held.contains(&rule.id), true, acts);
            }
            None => {}
        }
    }
    /// 换了应用，或者要停了。
    pub fn away(&mut self, acts: &mut Vec<Act>) {
        if self.keeper.busy() {
            acts.push(Act::Hide);
        }
        self.keeper.leave();
        let said = self.lone.leave();
        self.said(said, "", acts);
    }
    /// 隔一会儿看一次，只在 `waits` 时叫。
    pub fn tick(&mut self, at: f64, app: &str, clicks: u32, secret: bool) -> Vec<Act> {
        let mut acts = vec![];
        if self.keeper.full(app, at) {
            acts.push(Act::Hide);
            acts.extend(self.guarded.map(Act::Tap));
        }
        let Some((key, since, ..)) = self.lone.now.filter(|now| !secret && now.2 == clicks) else { return acts };
        let due: Vec<String> = self.all().filter(|rule| matches!(&rule.when, When::Hold(name, seconds) if Lone::fits(name, key) && at - since >= *seconds) && rule.apps.has(app) && !self.holding.contains(&rule.id)).map(|rule| rule.id.clone()).collect();
        if !due.is_empty() {
            self.tell(|rule| due.contains(&rule.id), false, &mut acts);
            self.holding.extend(due);
            self.lone.now = self.lone.now.map(|now| (now.0, now.1, now.2, true));
        }
        acts
    }
    /// 鼠标键。松开时才做，和真的点一下一样。
    pub fn button(&mut self, number: u32, down: bool, app: &str, secret: bool, layout: &dyn Layout) -> (bool, Vec<Act>) {
        if down {
            let found = self.rules.iter().flat_map(|(job, all)| all.iter().map(move |rule| (*job, rule))).find(|(_, rule)| rule.when == When::Button(number) && rule.apps.has(app));
            let Some((job, rule)) = found.filter(|_| !secret).map(|(job, rule)| (job, rule.clone())) else { return (false, vec![]) };
            self.clicked.insert(number, (job, rule));
            return (true, vec![]);
        }
        let Some((job, rule)) = self.clicked.remove(&number) else { return (false, vec![]) };
        (true, match rule.then {
            Then::Send(to) => vec![Act::Tap(to.stroke(layout))],
            Then::Tell => vec![Act::Say(job, json!({ "rule": rule.id, "up": false }))],
            _ => vec![],
        })
    }
}
/// 修饰键变完以后按着哪些。左右各一个，另一边还按着的话，系统下一次会说。
fn after(press: &Press, bit: u8) -> u8 {
    let mods = press.mods & !TYPING;
    if press.down { mods | bit } else { mods & !bit }
}
/// 急停：Ctrl+Alt+Esc，多按着 Windows 键也算。
pub fn escapes(key: Key, mods: u8) -> bool {
    key.vk == ESC && mods & !WIN == CTRL | ALT
}

/// 清洁锁该不该解开。只看时间。
pub struct Clock {
    pub end: f64,
    pub pressed: Option<f64>,
}
impl Clock {
    pub const HOLD: f64 = 3.0;
    /// 最少十秒，最多十分钟。
    pub fn length(wanted: Option<f64>) -> f64 {
        wanted.filter(|n| n.is_finite()).unwrap_or(60.0).clamp(10.0, 600.0)
    }
    pub fn held(&self, now: f64) -> f64 {
        self.pressed.map_or(0.0, |at| now - at)
    }
    pub fn over(&self, now: f64) -> bool {
        now >= self.end || self.held(now) >= Self::HOLD
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 美式键盘。
    struct Plain;
    impl Layout for Plain {
        fn text(&self, key: Key) -> Option<char> {
            let code = code_of(key)?;
            types(code).then(|| match key.vk { 0xBB => '=', 0xBD => '-', 0xDB => '[', 0xDD => ']', vk => (vk as u8 as char).to_ascii_lowercase() })
        }
        fn key(&self, letter: char) -> Option<Key> {
            PLACES.iter().map(|&(_, vk, scan)| Key { vk, scan }).find(|key| self.text(*key) == Some(letter))
        }
    }
    struct Russian;
    impl Layout for Russian {
        fn text(&self, _: Key) -> Option<char> {
            Some('х')
        }
        fn key(&self, _: char) -> Option<Key> {
            None
        }
    }
    fn mac(code: u16) -> Key {
        place(code).unwrap()
    }
    fn keys(code: u16, letter: &str, flags: u64) -> Value {
        let mut one = json!({ "key": code, "flags": flags });
        if !letter.is_empty() {
            one["letter"] = json!(letter);
        }
        one
    }
    const CMD: u64 = 1 << 20;
    fn rule(when: Value, then: Value) -> Option<Rule> {
        Rule::of(&json!({ "id": "x", "when": when, "then": then }))
    }

    /// 一双假手：按、松，记着按着哪些修饰键。
    struct Hands {
        desk: Desk,
        mods: u8,
        at: f64,
        app: &'static str,
        secret: bool,
        clicks: u32,
    }
    impl Hands {
        fn new(rules: Value) -> Hands {
            let mut desk = Desk::default();
            assert!(desk.add(1, &rules).is_empty());
            Hands { desk, mods: 0, at: 100.0, app: "a.exe", secret: false, clicks: 0 }
        }
        fn raw(&mut self, key: Key, down: bool) -> (bool, Vec<Act>) {
            self.at += 0.01;
            let press = Press { key, down, hand: true, mods: self.mods, at: self.at, app: self.app, clicks: self.clicks, secret: self.secret };
            let done = self.desk.key(&press, &Plain);
            if let Some(bit) = modifier(key.vk) {
                if down { self.mods |= bit } else { self.mods &= !bit }
            }
            done
        }
        fn down(&mut self, code: u16) -> (bool, Vec<Act>) {
            self.raw(mac(code), true)
        }
        fn up(&mut self, code: u16) -> (bool, Vec<Act>) {
            self.raw(mac(code), false)
        }
        fn ctrl(&mut self, down: bool) -> Vec<Act> {
            let (eaten, acts) = self.raw(Key { vk: LCTRL, scan: 0x1D }, down);
            assert!(!eaten, "修饰键总是放过去");
            acts
        }
        fn caps(&mut self, down: bool) -> Vec<Act> {
            let (eaten, acts) = self.raw(Key { vk: CAPS, scan: 0x3A }, down);
            assert!(eaten);
            acts
        }
        fn wait(&mut self, seconds: f64) -> Vec<Act> {
            self.at += seconds;
            self.desk.tick(self.at, self.app, self.clicks, self.secret)
        }
    }
    fn tap(code: u16, mods: u8) -> Act {
        Act::Tap(Stroke { key: mac(code), mods })
    }

    #[test]
    fn every_key_the_sdk_knows_has_a_place() {
        // `sdk/src/keys.ts` 里的全部键码
        let all = (0..=50).filter(|n| !matches!(n, 10 | 36 | 48 | 49)).chain([36, 48, 49, 51, 53, 117, 115, 119, 116, 121, 123, 124, 125, 126, 122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90]);
        for code in all {
            assert_eq!(code_of(mac(code)), Some(code), "{code}");
            assert_eq!(code_of(Key { scan: 0, ..mac(code) }), Some(code), "没有扫描码的照键码认");
        }
        let mut seen = HashSet::new();
        assert!(PLACES.iter().all(|one| seen.insert(one.0)) && PLACES.iter().map(|one| one.2).collect::<HashSet<_>>().len() == PLACES.len());
    }
    #[test]
    fn letters_follow_the_layout_and_places_do_not() {
        let q = Combo::of(&keys(12, "q", CMD)).unwrap();
        let at = |vk: u16, scan: u16, mods: u8| Stroke { key: Key { vk, scan }, mods };
        assert!(q.fits(at(0x51, 0x10, CTRL), &Plain));
        // 法语键盘：Q 在美式键盘的 A 那里
        assert!(q.fits(at(0x51, 0x1E, CTRL), &Plain) && !q.fits(at(0x41, 0x10, CTRL), &Plain));
        assert!(!q.fits(at(0x51, 0x10, 0), &Plain) && !q.fits(at(0x51, 0x10, CTRL | SHIFT), &Plain));
        assert!(!q.fits(at(0x51, 0x10, CTRL | ALT | TYPING), &Plain), "右 Alt 打特殊字符");
        let place = Combo::of(&keys(12, "", CMD)).unwrap();
        assert!(place.fits(at(0x41, 0x10, CTRL), &Plain) && !place.fits(at(0x51, 0x1E, CTRL), &Plain));
        // 括号要问布局；打不出拉丁字的照位置
        let bracket = Combo::of(&keys(33, "[", CMD)).unwrap();
        assert!(bracket.fits(at(0xDB, 0x1A, CTRL), &Plain) && bracket.fits(at(0xDB, 0x1A, CTRL), &Russian) && !bracket.fits(at(0xDD, 0x1B, CTRL), &Russian));
        assert_eq!(bracket.stroke(&Plain), at(0xDB, 0x1A, CTRL));
        assert_eq!(Combo::of(&keys(12, "", 1 << 18 | 1 << 19 | 1 << 17 | 1 << 20)).unwrap().mods, HYPER);
        assert_eq!([signs(at(0x51, 0x10, CTRL), &Plain), signs(at(0x4B, 0x25, CTRL | SHIFT), &Plain), signs(at(0x25, 0xE04B, ALT), &Plain), signs(at(0x73, 0x3E, ALT), &Plain)], ["Ctrl+Q", "Ctrl+Shift+K", "Alt+←", "Alt+F4"]);
    }
    #[test]
    fn rules_that_make_no_sense_are_refused() {
        let q = keys(12, "q", CMD);
        let made = rule(json!({ "keys": q, "apps": { "only": ["a"] } }), json!({ "needs": { "hold": 0.8 }, "say": "按住，退出{app}" })).unwrap();
        assert_eq!((made.then, made.apps.has("a"), made.apps.has("b")), (Then::Needs(How::Hold, 0.8), true, false));
        assert_eq!(rule(json!({ "hold": "cmd", "seconds": 99.0 }), json!({ "tell": true })).unwrap().when, When::Hold("cmd".into(), 5.0));
        for (when, then) in [
            (json!({ "keys": q }), json!({})), (json!({}), json!({ "tell": true })), (json!({ "keys": { "key": 999 } }), json!({ "tell": true })), (json!({ "tap": "x" }), json!({ "tell": true })),
            (json!({ "tap": "fn" }), json!({ "tell": true })), (json!({ "tap": "" }), json!({ "tell": true })), (json!({ "tap": "cmd" }), json!({ "block": true })), (json!({ "button": 0 }), json!({ "block": true })), (json!({ "button": 5 }), json!({ "needs": { "hold": 1 } })),
        ] {
            assert_eq!(rule(when.clone(), then), None, "{when}");
        }
        let mut desk = Desk::default();
        assert_eq!(desk.add(1, &json!([{ "id": "好", "when": { "keys": q }, "then": { "tell": true } }, { "id": "坏" }])), ["坏"]);
        assert_eq!(desk.wants(), (true, false));
        desk.drop(1);
        assert_eq!(desk.wants(), (false, false));
    }
    #[test]
    fn told_once_and_the_app_never_sees_it() {
        let mut hands = Hands::new(json!([{ "id": "go", "when": { "keys": keys(40, "k", CMD), "apps": { "not": ["b.exe"] } }, "then": { "tell": true } }]));
        assert_eq!(hands.down(40), (false, vec![]), "没按 Ctrl");
        assert_eq!(hands.up(40), (false, vec![]));
        hands.ctrl(true);
        assert_eq!(hands.down(40), (true, vec![Act::Say(1, json!({ "rule": "go", "up": false }))]));
        assert_eq!(hands.down(40), (true, vec![]), "按着不放只说一次");
        assert_eq!(hands.up(40), (true, vec![]));
        hands.app = "b.exe";
        assert_eq!(hands.down(40), (false, vec![]));
        hands.up(40);
        // 正在输密码：都停下
        (hands.app, hands.secret) = ("a.exe", true);
        assert_eq!(hands.down(40), (false, vec![]));
    }
    #[test]
    fn a_missed_key_up_heals_itself() {
        let mut hands = Hands::new(json!([{ "id": "go", "when": { "keys": keys(40, "k", 0) }, "then": { "tell": true } }]));
        assert_eq!(hands.down(40).1.len(), 1);
        hands.at += 5.0; // 松开那下在管理员窗口里，没听到
        assert_eq!(hands.down(40).1.len(), 1);
    }
    #[test]
    fn swapped_keys_go_through_the_guard() {
        let mut hands = Hands::new(json!([
            { "id": "swap", "when": { "keys": keys(40, "k", CMD) }, "then": { "send": keys(12, "q", CMD) } },
            { "id": "alt", "when": { "keys": keys(38, "j", CMD) }, "then": { "send": keys(118, "", 1 << 19) } },
            { "id": "quit", "when": { "keys": keys(12, "q", CMD) }, "then": { "needs": { "twice": 1.5 }, "say": "再按一次" } },
        ]));
        hands.ctrl(true);
        assert_eq!(hands.down(38), (true, vec![tap(118, ALT)]));
        assert_eq!(hands.down(38), (true, vec![tap(118, ALT)]), "按着不放也跟着重复");
        assert_eq!(hands.up(38), (true, vec![]));
        let (eaten, acts) = hands.down(40);
        assert!(eaten && matches!(&acts[..], [Act::Show(Card { keys, how: How::Twice, .. })] if keys == "Ctrl+Q"));
        assert_eq!(hands.up(40), (true, vec![]));
        assert_eq!(hands.down(40), (true, vec![Act::Hide, tap(12, CTRL)]), "第二次才真的按");
        assert!(hands.up(40).0, "原来的键应用没见过，松开也不给");
    }
    #[test]
    fn holding_long_enough_really_presses() {
        let mut hands = Hands::new(json!([{ "id": "quit", "when": { "keys": keys(12, "q", CMD) }, "then": { "needs": { "hold": 0.8 } } }]));
        hands.ctrl(true);
        assert!(hands.down(12).0 && hands.desk.waits());
        assert_eq!(hands.wait(0.3), []);
        assert_eq!(hands.wait(0.6), [Act::Hide, tap(12, CTRL)]);
        for _ in 0..20 {
            assert_eq!(hands.down(12), (true, vec![]), "还按着，不会退下一个");
            assert_eq!(hands.wait(0.1), []);
        }
        assert!(hands.up(12).0 && !hands.desk.waits());
        // 提前松开 Ctrl
        hands.down(12);
        assert_eq!(hands.ctrl(false), [Act::Hide]);
        assert_eq!(hands.wait(1.0), []);
        hands.up(12);
        // 换了应用
        hands.ctrl(true);
        hands.down(12);
        hands.app = "b.exe";
        assert_eq!(hands.wait(1.0), [], "不退换过去的那个");
    }
    #[test]
    fn guard_keeps_every_case_from_the_mac() {
        let (quit, close) = (Guard { id: "quit".into(), how: How::Hold, seconds: 0.8 }, Guard { id: "close".into(), how: How::Twice, seconds: 1.5 });
        let (q, w) = (Some(quit), Some(close));
        let mut k = Keeper::default();
        assert_eq!(k.down(None, 12, "a", 0.0, false), Next::Pass);
        assert_eq!(k.down(q.clone(), 12, "a", 1.0, false), Next::Ask);
        assert_eq!(k.down(q.clone(), 12, "a", 1.3, true), Next::Swallow);
        assert!(!k.full("a", 1.4) && k.up(12) && !k.full("a", 2.0));
        k.down(q.clone(), 12, "a", 3.0, false);
        assert!(k.full("a", 3.8) && !k.full("a", 3.9));
        k.leave();
        assert_eq!(k.down(q.clone(), 12, "b", 4.0, true), Next::Swallow);
        assert!(k.up(12));
        assert_eq!(k.down(q.clone(), 12, "b", 4.2, true), Next::Pass);
        k.down(q.clone(), 12, "a", 5.0, false);
        assert!(!k.full("b", 5.8));
        assert_eq!(k.down(w.clone(), 13, "a", 8.0, false), Next::Ask);
        assert_eq!(k.down(w.clone(), 13, "a", 8.5, true), Next::Swallow);
        k.up(13);
        k.let_go();
        assert_eq!(k.down(w.clone(), 13, "a", 9.0, false), Next::Release);
        assert_eq!(k.down(w.clone(), 13, "a", 9.1, true), Next::Swallow);
        assert!(!k.up(13), "放行的松开不吃");
        assert_eq!(k.down(w.clone(), 13, "a", 9.2, false), Next::Ask);
        k.up(13);
        assert_eq!(k.down(w.clone(), 13, "a", 11.0, false), Next::Ask, "隔太久");
        k.up(13);
        assert_eq!(k.down(w.clone(), 13, "b", 11.2, false), Next::Ask, "换了应用");
        k.up(13);
        assert_eq!(k.down(None, 0, "b", 11.3, false), Next::Pass);
        assert_eq!(k.down(w, 13, "b", 11.4, false), Next::Ask, "中间按过别的");
    }
    #[test]
    fn bouncing_keys_are_dropped() {
        let mut e = Echo::new(0.05);
        assert!(e.down(0, 1.0, false) && e.up(0, 1.08));
        assert!(!e.down(0, 1.09, false) && !e.up(0, 1.1));
        assert!(e.down(1, 1.11, false) && e.down(0, 1.2, false) && e.up(0, 1.28));
        assert!(!e.down(0, 1.3, false) && e.down(0, 1.7, true) && e.up(0, 2.0), "一直按着就是真的");
        let mut off = Echo::default();
        off.up(0, 1.0);
        assert!(off.down(0, 1.0, false));
    }
    #[test]
    fn a_modifier_pressed_alone() {
        let mut hands = Hands::new(json!([
            { "id": "tap", "when": { "tap": "cmd" }, "then": { "tell": true } }, { "id": "right", "when": { "tap": "ctrl-right" }, "then": { "tell": true } }, { "id": "hold", "when": { "hold": "ctrl-left", "seconds": 1 }, "then": { "tell": true } },
        ]));
        let say = |id: &str, up: bool| Act::Say(1, json!({ "rule": id, "up": up }));
        hands.ctrl(true);
        assert_eq!(hands.ctrl(false), [say("tap", false)]);
        hands.ctrl(true);
        hands.down(8);
        hands.up(8);
        assert_eq!(hands.ctrl(false), [], "Ctrl+C 不算");
        hands.ctrl(true);
        hands.clicks += 1;
        assert_eq!(hands.ctrl(false), [], "Ctrl 点击不算");
        hands.ctrl(true);
        assert!(hands.desk.waits());
        assert_eq!(hands.wait(0.5), []);
        hands.ctrl(true); // 系统在重复
        assert_eq!(hands.wait(0.6), [say("hold", false)]);
        assert_eq!(hands.wait(0.6), []);
        assert_eq!(hands.ctrl(false), [say("hold", true)]);
        hands.ctrl(true);
        hands.wait(1.1);
        assert_eq!(hands.down(8), (false, vec![say("hold", true)]), "按了别的键也算松开");
        assert_eq!(hands.ctrl(false), []);
        assert_eq!([Lone::fits("cmd", RCTRL), Lone::fits("cmd-left", RCTRL), Lone::fits("cmd-right", RCTRL), Lone::fits("alt", 0x5B)], [true, false, true, false]);
    }
    #[test]
    fn caps_lock_becomes_something_useful() {
        let mut hands = Hands::new(json!([]));
        hands.desk.set(2, &json!({ "caps": { "tap": "esc", "hold": "hyper", "keys": [0, 40] }, "repeats": 0 }));
        assert_eq!((hands.desk.board(), hands.desk.wants()), (Some(2), (true, false)));
        hands.caps(true);
        hands.caps(true);
        assert_eq!(hands.caps(false), [tap(53, 0)], "单独按一下");
        hands.caps(true);
        hands.at += 0.5;
        assert_eq!(hands.caps(false), [], "按久了不算点");
        hands.caps(true);
        assert_eq!(hands.down(40), (true, vec![Act::Say(2, json!({ "key": 40 }))]));
        assert_eq!(hands.down(40), (true, vec![]));
        assert_eq!(hands.up(40), (true, vec![]));
        assert_eq!(hands.down(8), (true, vec![tap(8, HYPER)]), "别的键带上超级键");
        assert!(hands.up(8).0);
        assert_eq!(hands.caps(false), [], "用过别的键就不算点");
        hands.desk.set(2, &json!({ "caps": { "tap": "source", "hold": "control", "keys": [40] } }));
        hands.caps(true);
        assert_eq!(hands.down(40), (true, vec![tap(40, CTRL)]));
        hands.up(40);
        hands.caps(false);
        hands.caps(true);
        assert_eq!(hands.caps(false), [Act::Source]);
        // 关掉以后大写锁定还是大写锁定
        hands.desk.set(2, &json!({ "caps": null, "repeats": 50 }));
        assert_eq!(hands.raw(Key { vk: CAPS, scan: 0x3A }, true), (false, vec![]));
        assert!(!hands.up(0).0 && hands.down(0).0, "松开以后太快又按下");
        hands.desk.drop(2);
        assert_eq!((hands.desk.board(), hands.desk.wants()), (None, (false, false)));
    }
    #[test]
    fn caps_as_control_is_guarded_too() {
        let mut hands = Hands::new(json!([{ "id": "quit", "when": { "keys": keys(12, "q", CMD) }, "then": { "needs": { "hold": 0.8 } } }]));
        hands.desk.set(2, &json!({ "caps": { "hold": "control" } }));
        hands.caps(true);
        assert!(matches!(&hands.down(12), (true, acts) if matches!(acts[..], [Act::Show(_)])));
        assert_eq!(hands.wait(0.9), [Act::Hide, tap(12, CTRL)]);
    }
    #[test]
    fn mouse_buttons_act_on_release() {
        let mut hands = Hands::new(json!([{ "id": "side", "when": { "button": 3 }, "then": { "tell": true } }, { "id": "copy", "when": { "button": 2, "apps": { "only": ["a.exe"] } }, "then": { "send": keys(8, "c", CMD) } }]));
        assert_eq!(hands.desk.wants(), (false, true));
        assert_eq!(hands.desk.button(3, true, "a.exe", false, &Plain), (true, vec![]));
        assert_eq!(hands.desk.button(3, false, "b.exe", false, &Plain), (true, vec![Act::Say(1, json!({ "rule": "side", "up": false }))]));
        assert_eq!(hands.desk.button(2, true, "b.exe", false, &Plain), (false, vec![]));
        assert_eq!(hands.desk.button(2, false, "a.exe", false, &Plain), (false, vec![]), "按下时没管，松开也不管");
        hands.desk.button(2, true, "a.exe", false, &Plain);
        assert_eq!(hands.desk.button(2, false, "a.exe", false, &Plain), (true, vec![tap(8, CTRL)]));
        assert_eq!(hands.desk.button(3, true, "a.exe", true, &Plain), (false, vec![]));
    }
    #[test]
    fn the_way_out_always_works() {
        let mut hands = Hands::new(json!([{ "id": "all", "when": { "keys": keys(53, "", 1 << 18 | 1 << 19) }, "then": { "block": true } }]));
        hands.ctrl(true);
        hands.raw(Key { vk: 0xA4, scan: 0x38 }, true);
        assert_eq!(hands.down(53), (false, vec![Act::Escaped]), "规则拦不住它");
        let esc = mac(53);
        assert_eq!([escapes(esc, CTRL | ALT | WIN), escapes(esc, CTRL), escapes(mac(12), CTRL | ALT), escapes(esc, CTRL | ALT | SHIFT)], [true, false, false, false]);
    }
    #[test]
    fn the_cleaning_lock_always_ends() {
        assert_eq!([Some(5.0), Some(60.0), Some(9999.0), Some(f64::NAN), None].map(Clock::length), [10.0, 60.0, 600.0, 60.0, 60.0]);
        let mut clock = Clock { end: 100.0, pressed: None };
        assert_eq!([clock.over(50.0), clock.over(100.0)], [false, true]);
        clock.pressed = Some(60.0);
        assert_eq!([clock.over(62.9), clock.over(63.0)], [false, true]);
        clock.pressed = None;
        assert!(!clock.over(70.0));
    }
}
