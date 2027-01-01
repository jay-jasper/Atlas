//! 语音输入里只判断、不碰系统的：那个键怎么按算什么，一段话从开始到打出来走哪几步，几句怎么拼。Mac 上也跑测试。
//! `TalkKey` 和 `app/senses/TalkKey.swift` 一样，`Talk` 照 `app/senses/Dictating.swift` 的 `Dictation`，改一边要改另一边。

use serde_json::{Value, json};

use super::{
    keys_rules::{ALT, CTRL, TYPING, WIN},
    screen_rules::{Area, At, at},
};

const ESC: u16 = 0x1B;
const LCTRL: u16 = 0xA2;
const RCTRL: u16 = 0xA3;
const RALT: u16 = 0xA5;
const RWIN: u16 = 0x5C;

/// 工具写的是 Mac 的键，在 Windows 上是哪个。`fn` 由键盘自己收着，系统看不到，和没选一样。
pub fn key_of(name: &str) -> Option<u16> {
    match name {
        "right-option" => Some(RALT),
        "right-command" => Some(RWIN),
        "right-control" => Some(RCTRL),
        _ => None,
    }
}
/// 修饰键和大写锁定：碰一下不算在打字。
fn soft(vk: u16) -> bool {
    matches!(vk, 0x10..=0x12 | 0x14 | 0x5B | 0x5C | 0xA0..=0xA5)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Order {
    /// `free` 是不用一直按着。
    Start { free: bool },
    /// 本来是按住说的，改成不用按着。
    StayOn,
    Stop,
    Cancel,
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum State {
    #[default]
    Idle,
    Pressed,
    Spoiled,
    Holding,
    Free,
    Leaving,
}
/// 同一个键怎么按是什么意思：按住说，松开停；连按两下免手持，再按一下停；和别的键、鼠标一起按是在用修饰键，不听。
#[derive(Default)]
struct TalkKey {
    state: State,
    since: f64,
    tapped: Option<f64>,
}
impl TalkKey {
    /// 碰一下不算，按住这么久才开始听。
    const LONG: f64 = 0.2;
    /// 比这短的都算点了一下；两下之间最多隔这么久。
    const TAP: f64 = 0.35;
    /// 开始听没多久又点了鼠标，是在用修饰键；说了一阵才点的，不能把说过的都扔了。
    const EARLY: f64 = 1.0;

    /// `alone` 是没有按着别的修饰键；`listening` 是现在真的在听，可能是命令开的，也可能早就停了。
    fn down(&mut self, now: f64, alone: bool, listening: bool) {
        self.since = now;
        if listening {
            self.state = if alone { State::Leaving } else { State::Free };
            return;
        }
        self.state = if alone { State::Pressed } else { State::Spoiled };
        if !alone {
            self.tapped = None;
        }
    }
    /// 按下以后过了 `LONG`。
    fn due(&mut self, now: f64) -> Option<Order> {
        if self.state != State::Pressed || now - self.since < Self::LONG - 0.01 {
            return None;
        }
        self.state = State::Holding;
        Some(Order::Start { free: false })
    }
    fn up(&mut self, now: f64) -> Option<Order> {
        let was = std::mem::take(&mut self.state);
        let last = self.tapped.take();
        match was {
            State::Leaving => Some(Order::Stop),
            State::Pressed | State::Holding => {
                let held = was == State::Holding;
                if now - self.since >= Self::TAP {
                    return held.then_some(Order::Stop);
                }
                if last.is_some_and(|last| self.since - last < Self::TAP) {
                    self.state = State::Free;
                    return Some(if held { Order::StayOn } else { Order::Start { free: true } });
                }
                self.tapped = Some(now);
                held.then_some(Order::Cancel)
            }
            _ => None,
        }
    }
    /// 按了别的键，或者点了鼠标、碰了别的修饰键（`soft`）。
    fn other(&mut self, now: f64, soft: bool) -> Option<Order> {
        self.tapped = None;
        match self.state {
            State::Pressed => self.state = State::Spoiled,
            State::Leaving => self.state = State::Free,
            State::Holding if !soft || now - self.since < Self::EARLY => {
                self.state = State::Spoiled;
                return Some(Order::Cancel);
            }
            _ => {}
        }
        None
    }
    /// 按 Esc 取消了。键可能还按着，松开时不能再当一回。
    fn ended(&mut self) {
        let down = matches!(self.state, State::Pressed | State::Spoiled | State::Holding | State::Leaving);
        (self.state, self.tapped) = (if down { State::Spoiled } else { State::Idle }, None);
    }
}

/// 键盘上的一下。
#[derive(Clone, Copy, Debug, Default)]
pub struct Press {
    pub vk: u16,
    pub down: bool,
    /// 系统自己补的，没有真的按。
    pub ghost: bool,
    /// 现在按着哪些修饰键。
    pub mods: u8,
    pub at: f64,
}
/// 听到一下以后怎么办。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Heard {
    /// 不交给别的应用。
    pub eat: bool,
    pub order: Option<Order>,
    /// 放它过去以前垫一个没用的键：单按右 Alt 会激活菜单栏，单按 Windows 键会打开“开始”。
    pub cover: bool,
}
/// 听着选好的那个键。它自己从来不吞：右 Alt 在很多键盘上要用来打特殊字符，吞了就打不出来。只吞正在听时的 Esc。
#[derive(Default)]
pub struct Keys {
    gate: TalkKey,
    /// 0 是没选。
    vk: u16,
    down: bool,
    /// 按着它的时候，没有别的键也按下去过。
    clean: bool,
    /// 右 Alt 带出来的假 Ctrl 正按着。
    fake: bool,
    /// Esc 被我们吞了，松开以前再来的都吞。
    escaping: bool,
}
impl Keys {
    pub fn choose(&mut self, vk: u16) {
        if self.vk != vk {
            *self = Keys { vk, fake: self.fake, escaping: self.escaping, ..Keys::default() };
        }
    }
    /// 要勤一点看：还没到时候、怕漏了松开、怕点了鼠标。
    pub fn waits(&self) -> bool {
        self.down
    }
    fn covers(&self) -> bool {
        self.clean && matches!(self.vk, RALT | RWIN)
    }
    /// `clicked` 是上次看过以后点过鼠标。
    pub fn key(&mut self, press: Press, listening: bool, clicked: bool) -> Heard {
        let order = |order| Heard { order, ..Heard::default() };
        if press.ghost {
            if press.vk == LCTRL {
                self.fake = press.down;
            }
            return Heard::default();
        }
        if press.vk == ESC && (listening || self.escaping) {
            let first = press.down && !self.escaping;
            self.escaping = press.down;
            if first {
                self.gate.ended();
            }
            return Heard { eat: true, order: first.then_some(Order::Cancel), cover: false };
        }
        if self.vk == 0 {
            return Heard::default();
        }
        if press.vk != self.vk {
            if !press.down {
                return Heard::default();
            }
            self.clean = false;
            return order(self.gate.other(press.at, soft(press.vk)));
        }
        if press.down == self.down {
            return Heard::default(); // 一直按着时系统会一遍遍地说
        }
        self.down = press.down;
        if !press.down {
            return Heard { cover: self.covers(), ..order(self.gate.up(press.at)) };
        }
        if clicked {
            self.gate.other(press.at, true);
        }
        let own = match self.vk { RALT => ALT | TYPING, RWIN => WIN, _ => CTRL };
        let others = press.mods & !own & if self.fake { !CTRL } else { !0 };
        self.clean = others == 0;
        self.gate.down(press.at, self.clean, listening);
        Heard::default()
    }
    /// 隔一小会儿叫一次。`held` 是系统说它还按着：切到管理员身份的窗口、锁了屏，松开时不会告诉我们。
    pub fn tick(&mut self, now: f64, held: bool, clicked: bool) -> Heard {
        if !self.down {
            return Heard::default();
        }
        let mut order = if clicked { self.gate.other(now, true) } else { None };
        // 刚按下时系统还没来得及记
        if !held && now - self.gate.since > 0.1 {
            self.down = false;
            order = order.or_else(|| self.gate.up(now));
        }
        let order = order.or_else(|| self.gate.due(now));
        Heard { eat: false, order, cover: order == Some(Order::Start { free: false }) && self.covers() }
    }
}

/// 接着写：前面一句的末尾是英文的，空一格。
fn join(all: &str, more: &str) -> String {
    let (last, first) = (all.chars().last(), more.chars().next());
    let close = last.is_none_or(|c| c > '\u{2E80}' || c.is_whitespace()) || first.is_none_or(|c| c.is_whitespace() || ",.!?:;".contains(c));
    format!("{all}{}{more}", if close { "" } else { " " })
}

/// 小条上写什么。
#[derive(Clone, Debug, PartialEq)]
pub enum Face {
    Listening { free: bool },
    Words(String),
    Finishing,
    /// 正在用 AI 整理。
    Tidying,
}
/// 要系统做的。
#[derive(Clone, Debug, PartialEq)]
pub enum Do {
    /// 开麦克风、准备认字。
    Hear,
    /// 关麦克风，把最后半句定下来。
    Finish,
    /// 不要了，听的、认的都停。
    Drop,
    Say(Value),
    Show(Face),
    Hide,
    /// 记下键盘现在在哪，字要打到那里。`asked` 是用命令停的，那会儿 Atlas 的面板可能还开着。
    Aim { asked: bool },
    Type(String),
}
/// 一次只听一段：从开始听，到打出来。时间由外面给，秒。
#[derive(Default)]
pub struct Talk {
    /// 打以前先交给工具改。
    pub fix: bool,
    pub tidy: bool,
    busy: bool,
    listening: bool,
    free: bool,
    shown: bool,
    sure: String,
    maybe: String,
    /// 最后一次听到字。
    last: f64,
    /// 什么时候真的停，是不是用命令停的。
    stop: Option<(f64, bool)>,
    /// 等着工具改的原话，和等到什么时候。
    raw: Option<(String, f64)>,
}
impl Talk {
    /// 手松得快，最后一个字还在路上。
    const TAIL: f64 = 0.25;
    /// 忘了停的，这么久没听到字就当说完了。
    const FORGOT: f64 = 60.0;

    pub fn busy(&self) -> bool {
        self.busy
    }
    pub fn listening(&self) -> bool {
        self.listening
    }
    /// 下一件到点要做的事在什么时候。
    pub fn due(&self) -> Option<f64> {
        self.stop.map(|one| one.0).or(self.raw.as_ref().map(|one| one.1))
    }
    pub fn start(&mut self, free: bool, now: f64) -> Vec<Do> {
        if self.busy {
            return vec![];
        }
        *self = Talk { fix: self.fix, tidy: self.tidy, busy: true, listening: true, free, last: now, ..Talk::default() };
        vec![Do::Say(json!({ "listening": true })), Do::Hear]
    }
    /// 麦克风真的开了。
    pub fn began(&mut self) -> Vec<Do> {
        self.shown = true;
        if self.listening { vec![Do::Show(Face::Listening { free: self.free })] } else { vec![] }
    }
    pub fn stay_on(&mut self, now: f64) -> Vec<Do> {
        if !self.listening || self.free {
            return vec![];
        }
        (self.free, self.last) = (true, now);
        if self.shown && self.sure.is_empty() && self.maybe.is_empty() { vec![Do::Show(Face::Listening { free: true })] } else { vec![] }
    }
    /// `sure` 是定下来的一句，不然是还会变的半句。
    pub fn heard(&mut self, text: &str, sure: bool, now: f64) -> Vec<Do> {
        self.last = now;
        if sure {
            self.sure = join(&self.sure, text);
            self.maybe.clear();
        } else {
            self.maybe = text.into();
        }
        let all = join(&self.sure, &self.maybe);
        if self.listening && !all.is_empty() { vec![Do::Show(Face::Words(all))] } else { vec![] }
    }
    pub fn stop(&mut self, asked: bool, now: f64) -> Vec<Do> {
        if !self.listening || self.stop.is_some() {
            return vec![];
        }
        self.stop = Some((now + Self::TAIL, asked));
        if asked { vec![] } else { vec![Do::Aim { asked }] }
    }
    pub fn cancel(&mut self) -> Vec<Do> {
        if self.listening { self.close() } else { vec![] }
    }
    /// 不要了：正在整理的也不打了。
    pub fn close(&mut self) -> Vec<Do> {
        let listening = self.listening;
        *self = Talk { fix: self.fix, tidy: self.tidy, ..Talk::default() };
        let mut all = vec![Do::Drop, Do::Hide];
        if listening {
            all.push(Do::Say(json!({ "listening": false })));
        }
        all
    }
    /// 认完了，或者认不下去了。听到过的字照样打，不丢。
    pub fn over(&mut self, problem: Option<String>, now: f64) -> Vec<Do> {
        if !self.busy {
            return vec![];
        }
        let mut all = vec![];
        if std::mem::take(&mut self.listening) {
            // 自己停的时候已经记过了
            if self.stop.take().is_none_or(|one| one.1) {
                all.push(Do::Aim { asked: false });
            }
            all.extend([Do::Drop, Do::Say(json!({ "listening": false }))]);
        }
        let text = if problem.is_some() { join(&self.sure, &self.maybe) } else { self.sure.clone() }.trim().to_owned();
        if text.is_empty() {
            self.busy = false;
            all.push(Do::Hide);
            all.extend(problem.map(|code| Do::Say(json!({ "problem": code }))));
        } else if self.fix || self.tidy {
            // 太短的不用整理
            let slow = self.tidy && text.chars().count() >= 6;
            if slow {
                all.push(Do::Show(Face::Tidying));
            }
            all.push(Do::Say(json!({ "heard": text })));
            // 太久没回来就照原话打
            self.raw = Some((text, now + if slow { 14.0 } else { 2.0 }));
        } else {
            all.extend(self.write(text));
        }
        all
    }
    /// 改好的送回来了。已经照原话打过就不要了。
    pub fn put(&mut self, text: &str) -> Vec<Do> {
        if self.raw.is_some() { self.write(text.into()) } else { vec![] }
    }
    fn write(&mut self, text: String) -> Vec<Do> {
        (self.raw, self.busy) = (None, false);
        vec![Do::Hide, Do::Type(text)]
    }
    pub fn tick(&mut self, now: f64) -> Vec<Do> {
        if let Some((_, asked)) = self.stop.filter(|one| one.0 <= now) {
            (self.stop, self.listening) = (None, false);
            let aim = asked.then_some(Do::Aim { asked });
            // 字还没收齐，小条留到打好为止
            return aim.into_iter().chain([Do::Finish, Do::Say(json!({ "listening": false })), Do::Show(Face::Finishing)]).collect();
        }
        if let Some((text, _)) = self.raw.take_if(|one| one.1 <= now) {
            return self.write(text);
        }
        if self.listening && self.free && now - self.last > Self::FORGOT { self.stop(false, now) } else { vec![] }
    }
}

/// 太长时留后面的，最新的字总在。`wide` 量一行字多宽。
pub fn ending(text: &str, room: f64, wide: impl Fn(&str) -> f64) -> String {
    if text.is_empty() || wide(text) <= room {
        return text.into();
    }
    let starts: Vec<usize> = text.char_indices().map(|one| one.0).collect();
    let shown = |n: usize| format!("…{}", text[starts[n]..].trim_start());
    // 越往后越短，对半找第一个放得下的
    let (mut low, mut high) = (0, starts.len().saturating_sub(1));
    while low < high {
        let middle = (low + high) / 2;
        if wide(&shown(middle)) <= room { high = middle } else { low = middle + 1 }
    }
    shown(low)
}
/// 有多响，画成 0 到 1。
pub fn meter(db: f64) -> f64 {
    ((db + 50.0) / 50.0).clamp(0.0, 1.0)
}
/// 小条放哪：上次拖到的地方还在哪块屏上就放那里，不然在 `here` 这块屏的下面正中。都是像素。
pub fn place(saved: Option<[f64; 2]>, screens: &[Area], here: Area, size: At, scale: f64) -> At {
    let kept = saved.filter(|one| screens.iter().any(|all| all.contains(at(one[0] + 20.0, one[1] + 20.0))));
    kept.map_or_else(|| at((here.middle().x - size.x / 2.0).round(), (here.bottom() - 40.0 * scale - size.y).round()), |one| at(one[0], one[1]))
}
/// 还在不在原来的应用。换回来要一点时间，所以多看几次；不知道原来是谁，就不放。
pub fn arrive(target: Option<u32>, mut look: impl FnMut() -> Option<u32>, mut wait: impl FnMut()) -> bool {
    target.is_some() && (0..10).any(|n| {
        if n > 0 {
            wait();
        }
        look() == target
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const FREE: Order = Order::Start { free: true };
    const HOLD: Order = Order::Start { free: false };

    /// 照着做一遍，返回下过哪些命令，和 `senses/check/CheckTalk.swift` 一样。
    /// `d` 按下、`u` 松开、`k` 别的键、`m` 鼠标、`e` Esc、`D` 按着别的修饰键时按下。
    fn play(steps: &[(char, f64)], mut listening: bool) -> Vec<Order> {
        let (mut keys, mut all, mut held) = (Keys::default(), vec![], false);
        keys.choose(RALT);
        let mut take = |heard: Heard, listening: &mut bool| if let Some(order) = heard.order {
            all.push(order);
            *listening = match order { Order::Start { .. } | Order::StayOn => true, Order::Stop | Order::Cancel => false };
        };
        for (n, (what, at)) in steps.iter().chain([&(' ', 99.0)]).enumerate() {
            // 中间每 20 毫秒看一次
            let from = if n == 0 { 0.0 } else { steps[n - 1].1 };
            for step in 1..((at - from) / 0.02) as usize {
                take(keys.tick(from + step as f64 * 0.02, held, false), &mut listening);
            }
            let press = |vk, down, mods| Press { vk, down, mods, at: *at, ghost: false };
            let heard = match what {
                'd' | 'D' => { held = true; keys.key(press(RALT, true, if *what == 'd' { 0 } else { CTRL }), listening, false) }
                'u' => { held = false; keys.key(press(RALT, false, ALT), listening, false) }
                'k' => keys.key(press(0x41, true, 0), listening, false),
                'm' => keys.tick(*at, held, true),
                'e' => keys.key(press(ESC, true, 0), listening, false),
                _ => Heard::default(),
            };
            take(heard, &mut listening);
        }
        all
    }

    #[test]
    fn one_key_does_it_all() {
        for (steps, want, why) in [
            (&[('d', 0.0), ('u', 2.0)][..], &[HOLD, Order::Stop][..], "按住说"),
            (&[('d', 0.0), ('u', 0.1)], &[], "碰一下"),
            (&[('d', 0.0), ('u', 0.1), ('d', 0.25), ('u', 0.35)], &[FREE], "连按两下"),
            (&[('d', 0.0), ('u', 0.1), ('d', 0.25), ('u', 0.35), ('k', 1.0), ('m', 2.0), ('d', 5.0), ('u', 5.1)], &[FREE, Order::Stop], "免手持时打字点鼠标不停，再按一下停"),
            (&[('d', 0.0), ('u', 0.1), ('d', 0.25), ('u', 0.35), ('d', 5.0), ('k', 5.1), ('u', 5.2)], &[FREE], "免手持时用它打特殊字符不停"),
            (&[('d', 0.0), ('u', 0.3), ('d', 0.5), ('u', 0.8)], &[HOLD, Order::Cancel, HOLD, Order::StayOn], "按得慢的两下"),
            (&[('d', 0.0), ('u', 0.1), ('d', 0.9), ('u', 1.0)], &[], "隔太久的两下"),
            (&[('d', 0.0), ('u', 0.1), ('d', 0.25), ('u', 2.0)], &[HOLD, Order::Stop], "点一下再按住，是按住说"),
            (&[('d', 0.0), ('m', 0.1), ('u', 1.0)], &[], "按着点鼠标"),
            (&[('d', 0.0), ('k', 0.1), ('u', 1.0)], &[], "按着按别的键"),
            (&[('d', 0.0), ('u', 0.1), ('k', 0.15), ('d', 0.25), ('u', 0.35)], &[], "两下中间按了别的"),
            (&[('D', 0.0), ('u', 1.0)], &[], "先按着别的修饰键"),
            (&[('d', 0.0), ('m', 0.5), ('u', 1.0)], &[HOLD, Order::Cancel], "刚开始就点鼠标"),
            (&[('d', 0.0), ('m', 5.0), ('u', 6.0)], &[HOLD, Order::Stop], "说了一阵才点鼠标，不丢"),
            (&[('d', 0.0), ('k', 5.0), ('u', 6.0)], &[HOLD, Order::Cancel], "按着按别的键，取消"),
            (&[('d', 0.0), ('e', 1.0), ('u', 2.0), ('d', 3.0), ('u', 5.0)], &[HOLD, Order::Cancel, HOLD, Order::Stop], "Esc 以后松开不算"),
        ] {
            assert_eq!(play(steps, false), want, "{why}");
        }
        assert_eq!(play(&[('d', 0.0), ('u', 0.1)], true), [Order::Stop], "命令开的也能按一下停");
    }

    fn press(vk: u16, down: bool, mods: u8, at: f64) -> Press {
        Press { vk, down, mods, at, ghost: false }
    }
    fn chosen(vk: u16) -> Keys {
        let mut keys = Keys::default();
        keys.choose(vk);
        keys
    }

    /// 德语、法语这些键盘上右 Alt 是 AltGr：系统先补一个假的左 Ctrl。
    #[test]
    fn special_letters_still_work() {
        let mut keys = chosen(RALT);
        let ghost = |down, at| Press { vk: LCTRL, down, ghost: true, mods: 0, at };
        // 假的 Ctrl 不算按着别的修饰键，按住照样能说
        assert_eq!(keys.key(ghost(true, 0.0), false, false), Heard::default());
        assert_eq!(keys.key(press(RALT, true, CTRL, 0.0), false, false), Heard::default());
        assert_eq!(keys.tick(0.2, true, false).order, Some(HOLD));
        // 按着它打 @：取消，字照样过去，也不用垫
        let typed = keys.key(press(0x51, true, CTRL | ALT | TYPING, 0.4), true, false);
        assert_eq!(typed, Heard { eat: false, order: Some(Order::Cancel), cover: false });
        keys.key(ghost(false, 0.5), false, false);
        assert_eq!(keys.key(press(RALT, false, ALT, 0.5), false, false), Heard::default());
        // 真的按着 Ctrl 的不算
        keys.key(press(RALT, true, CTRL, 2.0), false, false);
        assert_eq!(keys.tick(2.5, true, false), Heard::default());
    }
    #[test]
    fn a_key_alone_never_opens_a_menu() {
        for (vk, covers) in [(RALT, true), (RWIN, true), (RCTRL, false)] {
            let mut keys = chosen(vk);
            keys.key(press(vk, true, 0, 0.0), false, false);
            assert_eq!(keys.key(press(vk, false, 0, 0.1), false, false), Heard { eat: false, order: None, cover: covers }, "碰一下也垫");
            keys.key(press(vk, true, 0, 5.0), false, false);
            assert_eq!(keys.tick(5.2, true, false), Heard { eat: false, order: Some(HOLD), cover: covers });
            assert_eq!(keys.key(press(vk, false, 0, 7.0), true, false), Heard { eat: false, order: Some(Order::Stop), cover: covers });
        }
        // Shift+右 Alt 是换输入法，不能搅了它
        let mut keys = chosen(RALT);
        keys.key(press(RALT, true, super::super::keys_rules::SHIFT, 0.0), false, false);
        assert!(!keys.key(press(RALT, false, 0, 0.1), false, false).cover);
    }
    #[test]
    fn escape_is_ours_only_while_listening() {
        let mut keys = chosen(0);
        assert_eq!(keys.key(press(ESC, true, 0, 0.0), false, false), Heard::default());
        assert_eq!(keys.key(press(ESC, true, 0, 1.0), true, false), Heard { eat: true, order: Some(Order::Cancel), cover: false }, "没选键，用命令开的也能取消");
        // 一直按着的和松开的也吞掉，不然会关掉别人的窗口
        assert!(keys.key(press(ESC, true, 0, 1.5), false, false).eat && keys.key(press(ESC, false, 0, 1.6), false, false).eat);
        assert!(!keys.key(press(ESC, true, 0, 2.0), false, false).eat);
    }
    #[test]
    fn a_missed_release_still_ends_it() {
        let mut keys = chosen(RALT);
        keys.key(press(RALT, true, 0, 0.0), false, false);
        assert_eq!(keys.tick(0.05, false, false), Heard::default(), "系统还没记下");
        assert_eq!(keys.tick(0.2, true, false).order, Some(HOLD));
        // 按着不放，系统一遍遍地说
        assert_eq!(keys.key(press(RALT, true, ALT, 0.5), true, false), Heard::default());
        assert_eq!(keys.tick(3.0, false, false).order, Some(Order::Stop));
        assert!(!keys.waits());
        assert_eq!(["right-option", "right-command", "right-control", "fn", ""].map(key_of), [Some(RALT), Some(RWIN), Some(RCTRL), None, None]);
    }

    fn says(key: &str, value: impl Into<Value>) -> Do {
        Do::Say(json!({ key: value.into() }))
    }
    /// 说了两句，停下。
    fn spoken(fix: bool, tidy: bool) -> Talk {
        let mut talk = Talk { fix, tidy, ..Talk::default() };
        assert_eq!(talk.start(false, 0.0), [says("listening", true), Do::Hear]);
        assert_eq!(talk.start(true, 0.0), [], "一次只听一段");
        assert_eq!(talk.began(), [Do::Show(Face::Listening { free: false })]);
        talk.heard("今天开会", false, 1.0);
        talk.heard("今天开会。", true, 1.5);
        assert_eq!(talk.heard("带上", false, 2.0), [Do::Show(Face::Words("今天开会。带上".into()))]);
        assert_eq!(talk.stop(false, 3.0), [Do::Aim { asked: false }]);
        assert_eq!((talk.stop(false, 3.1), talk.tick(3.1), talk.due()), (vec![], vec![], Some(3.25)));
        assert_eq!(talk.tick(3.25), [Do::Finish, says("listening", false), Do::Show(Face::Finishing)]);
        // 收尾时才定下来的
        assert_eq!(talk.heard("带上合同。", true, 3.4), []);
        talk
    }
    #[test]
    fn types_what_was_said() {
        let mut talk = spoken(false, false);
        assert!(talk.busy() && !talk.listening());
        assert_eq!(talk.over(None, 3.5), [Do::Hide, Do::Type("今天开会。带上合同。".into())]);
        assert!(!talk.busy());
        assert_eq!((talk.put("晚了"), talk.tick(99.0)), (vec![], vec![]));
    }
    #[test]
    fn waits_for_the_tool_but_not_forever() {
        let all = "今天开会。带上合同。";
        let mut talk = spoken(true, false);
        assert_eq!(talk.over(None, 4.0), [says("heard", all)]);
        assert_eq!((talk.tick(5.9), talk.put("改过的"), talk.put("又来")), (vec![], vec![Do::Hide, Do::Type("改过的".into())], vec![]));
        let mut talk = spoken(true, false);
        talk.over(None, 4.0);
        assert_eq!(talk.tick(6.0), [Do::Hide, Do::Type(all.into())], "只改词的等 2 秒");
        let mut talk = spoken(false, true);
        assert_eq!(talk.over(None, 4.0), [Do::Show(Face::Tidying), says("heard", all)]);
        assert_eq!((talk.tick(17.9), talk.tick(18.0)), (vec![], vec![Do::Hide, Do::Type(all.into())]), "问 AI 的等 14 秒");
        // 太短的不等那么久
        let mut talk = Talk { tidy: true, ..Talk::default() };
        talk.start(false, 0.0);
        talk.heard("好的。", true, 0.5);
        talk.stop(false, 1.0);
        talk.tick(2.0);
        assert_eq!((talk.over(None, 2.0), talk.due()), (vec![says("heard", "好的。")], Some(4.0)));
        // 等的时候工具停了，就不打了
        assert_eq!((talk.close(), talk.tick(99.0)), (vec![Do::Drop, Do::Hide], vec![]));
    }
    #[test]
    fn cancelling_leaves_nothing_behind() {
        let mut talk = Talk::default();
        assert_eq!(talk.cancel(), []);
        talk.start(false, 0.0);
        talk.heard("不要的", false, 1.0);
        talk.stop(false, 1.1);
        assert_eq!(talk.cancel(), [Do::Drop, Do::Hide, says("listening", false)], "松手以后那一小会儿也能取消");
        assert_eq!((talk.tick(9.0), talk.busy(), talk.over(None, 9.0)), (vec![], false, vec![]));
        // 下一段从头来
        talk.start(true, 10.0);
        talk.heard("Hello.", true, 11.0);
        assert_eq!(talk.heard("And more", false, 12.0), [Do::Show(Face::Words("Hello. And more".into()))]);
    }
    #[test]
    fn says_why_and_keeps_the_words() {
        let gone = "gone:microphone";
        let mut talk = Talk::default();
        talk.start(false, 0.0);
        assert_eq!(talk.over(Some(gone.into()), 0.3), [Do::Aim { asked: false }, Do::Drop, says("listening", false), Do::Hide, says("problem", gone)]);
        talk.start(false, 1.0);
        talk.heard("说到一半", false, 2.0);
        assert_eq!(talk.over(Some("failed:model".into()), 3.0).last(), Some(&Do::Type("说到一半".into())));
        // 什么都没说：不吵
        talk.start(false, 4.0);
        talk.stop(true, 5.0);
        assert_eq!(talk.tick(5.3)[0], Do::Aim { asked: true }, "用命令停的，收尾时再看键盘在哪");
        assert_eq!(talk.over(None, 5.5), [Do::Hide]);
    }
    #[test]
    fn hands_free_stops_by_itself() {
        let mut talk = Talk::default();
        talk.start(false, 0.0);
        talk.began();
        assert_eq!((talk.tick(70.0), talk.stay_on(70.0), talk.stay_on(71.0)), (vec![], vec![Do::Show(Face::Listening { free: true })], vec![]), "按着的不管多久都听");
        talk.heard("字", false, 100.0);
        assert_eq!((talk.tick(160.0), talk.tick(160.1)), (vec![], vec![Do::Aim { asked: false }]));
    }

    #[test]
    fn sentences_join_the_usual_way() {
        for (all, more, want) in [("", "你好。", "你好。"), ("你好。", "", "你好。"), ("你好。", "Hello.", "你好。Hello."), ("Hello.", "你好。", "Hello. 你好。"), ("Hello.", "Bye.", "Hello. Bye."), ("Hello", ", you", "Hello, you")] {
            assert_eq!(join(all, more), want);
        }
    }
    #[test]
    fn the_latest_words_stay_in_sight() {
        let wide = |text: &str| text.chars().count() as f64;
        assert_eq!((ending("放得下", 3.0, wide), ending("一二三四五六", 4.0, wide), ending("one two", 5.0, wide)), ("放得下".into(), "…四五六".into(), "…two".into()));
        assert_eq!((ending("一二", 0.5, wide), ending("", -1.0, |_| 0.0)), ("…二".into(), String::new()), "再窄也留一个字，空的不出错");
        assert_eq!([-120.0, -50.0, -25.0, 3.0].map(meter), [0.0, 0.0, 0.5, 1.0]);
    }
    #[test]
    fn stays_where_it_was_dragged() {
        use super::super::screen_rules::area;
        let (main, left) = (area(0.0, 0.0, 1920.0, 1040.0), area(-1920.0, 0.0, 1920.0, 1040.0));
        let put = |saved| place(saved, &[main, left], main, at(300.0, 44.0), 1.0);
        assert_eq!((put(None), put(Some([-900.0, 50.0])), put(Some([5000.0, 50.0]))), (at(810.0, 956.0), at(-900.0, 50.0), at(810.0, 956.0)));
    }
    #[test]
    fn only_the_same_app_gets_it() {
        let mut waits = 0;
        let mut seen = [Some(8), None, Some(7)].into_iter();
        assert!(arrive(Some(7), || seen.next().flatten(), || waits += 1));
        assert_eq!(waits, 2);
        assert!(!arrive(Some(7), || Some(8), || ()) && !arrive(None, || None, || ()), "不知道原来是谁，就不放");
    }
}
