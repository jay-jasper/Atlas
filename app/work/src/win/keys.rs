//! 听键盘：工具交来的规则、大写锁定、重复的字，在一个钩子里当场判断（`keys_rules.rs`），事后才告诉工具，工具收不到用户按了什么。
//! 对应 `app/senses/Keying.swift`。大写锁定在钩子里就拦下了，不改系统的键，这个程序没了它就是原来的样子。
//!
//! 访达那几样（`finder`）不用做：文件资源管理器自己就会 Ctrl+X 剪切、Ctrl+V 移动、F2 改名。

use std::{
    collections::HashMap,
    rc::Rc,
    sync::{LazyLock, Mutex, Once, mpsc},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::Win32::{Globalization::GetUserDefaultUILanguage, UI::WindowsAndMessaging::GetForegroundWindow};

use super::{
    Job,
    front::{self, lock},
    keys_rules::{Act, Card, Desk, How, Press},
    line::{self, Bell, KeyEvent, Mouse, MouseEvent, Real},
    paint::{self, BOLD, MEDIUM, Sheet, WHITE},
    sources, stays,
    switcher_rules::Box as Frame,
};
use crate::{Done, Trouble, Work};

/// 工具说不说中文。`language` 由 `main.rs` 从那一行里放进来，没有就跟系统。
pub fn chinese(data: &Value) -> bool {
    // SAFETY: 没有参数
    data["language"].as_str().map_or_else(|| unsafe { GetUserDefaultUILanguage() } & 0x3FF == 0x04, |language| language.starts_with("zh"))
}

#[derive(Default)]
struct State {
    desk: Desk,
    jobs: HashMap<u64, (Work, bool)>,
    /// 要停的，和为什么。
    ended: HashMap<u64, &'static str>,
    /// 上一次按键时最前面的应用。
    app: String,
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(Mutex::default);
/// 听键盘的那条线。
static EAR: Bell = Bell::new();
/// 说话、画提示的那条线。钩子里不等它。
static MOUTH: Bell = Bell::new();
static SAYS: Mutex<Option<mpsc::Sender<Act>>> = Mutex::new(None);

impl State {
    /// 换了应用，前面按到一半的不算了。
    fn moved(&mut self, app: &str) -> Vec<Act> {
        let mut acts = vec![];
        if self.app != app {
            self.app = app.into();
            self.desk.away(&mut acts);
        }
        acts
    }
    fn end(&mut self, why: &'static str) {
        self.ended.extend(self.jobs.keys().map(|id| (*id, why)));
        self.desk = Desk::default();
    }
}
/// 按键当场发，别的交给另一条线。
fn perform(acts: Vec<Act>) {
    for act in acts {
        match act {
            Act::Tap(at) => line::tap(at),
            Act::Escaped => lock(&STATE).end("failed:escaped"),
            other => {
                if let Some(to) = lock(&SAYS).as_ref() {
                    _ = to.send(other);
                }
                MOUTH.ring();
            }
        }
    }
}
fn on_key(event: &KeyEvent) -> bool {
    let (app, layout) = (front::front(), Real::now());
    let mut now = lock(&STATE);
    let mut acts = now.moved(&app.id);
    let (eaten, more) = now.desk.key(&Press { key: event.key, down: event.down, hand: event.hand, mods: event.mods, at: event.at, app: &app.id, clicks: line::clicks(), secret: front::secret() }, &layout);
    // 先放开再发：发出去的会再走到钩子里
    drop(now);
    acts.extend(more);
    perform(acts);
    eaten
}
fn on_mouse(event: &MouseEvent) -> bool {
    let (number, down) = match event.what {
        Mouse::Down(number) if number > 1 => (number, true),
        Mouse::Up(number) if number > 1 => (number, false),
        _ => return false,
    };
    let app = front::front();
    let (eaten, acts) = lock(&STATE).desk.button(number, down, &app.id, front::secret(), &Real::now());
    perform(acts);
    eaten
}

/// 开着两条线，一直到程序退出；没有要听的就把钩子摘掉，只等着叫醒。
fn start() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let (to, from) = mpsc::channel();
        *lock(&SAYS) = Some(to);
        _ = thread::Builder::new().name("mouth".into()).spawn(move || speak(&from));
        let (ready, wait) = mpsc::channel();
        _ = thread::Builder::new().name("ear".into()).spawn(move || listen(&ready));
        _ = wait.recv();
    });
    front::watch_secret();
    EAR.ring();
}
fn listen(ready: &mpsc::Sender<()>) {
    EAR.here();
    _ = ready.send(());
    let (mut keys, mut mouse, mut checked) = (false, false, Instant::now());
    line::pump(|| {
        let mut now = lock(&STATE);
        let (want_keys, want_mouse) = now.desk.wants();
        let waits = now.desk.waits();
        let acts = if waits {
            let app = front::front();
            let mut acts = now.moved(&app.id);
            acts.extend(now.desk.tick(line::now(), &app.id, line::clicks(), front::secret()));
            acts
        } else {
            vec![]
        };
        drop(now);
        perform(acts);
        let mut fine = true;
        if keys != want_keys {
            fine &= line::keys(want_keys.then(|| Rc::new(on_key) as _)) == want_keys;
            keys = want_keys;
        }
        if mouse != want_mouse {
            fine &= line::mouse(want_mouse.then(|| Rc::new(on_mouse) as _)) == want_mouse;
            mouse = want_mouse;
        }
        if !fine {
            lock(&STATE).end("failed:hook");
        }
        if (keys || mouse) && checked.elapsed() > Duration::from_secs(3) {
            checked = Instant::now();
            line::check();
        }
        Some(if waits { 10 } else if keys || mouse { 3000 } else { u32::MAX })
    });
}

// 两件活

/// 等到不要了，或者被停掉。`each` 隔一会儿叫一次。
fn wait(work: &Work, mut each: impl FnMut()) -> Done {
    let done = loop {
        if work.stopped() {
            break Ok(Value::Null);
        }
        if let Some(why) = lock(&STATE).ended.remove(&work.id) {
            break Err(Trouble(why.into()));
        }
        each();
        thread::sleep(Duration::from_millis(50));
    };
    let mut now = lock(&STATE);
    now.desk.drop(work.id);
    now.jobs.remove(&work.id);
    drop(now);
    EAR.ring();
    done
}
fn rules(data: &Value, work: &Work) -> Done {
    if data["rules"].as_array().is_none_or(Vec::is_empty) {
        return Err(Trouble("failed:rules".into()));
    }
    let bad = {
        let mut now = lock(&STATE);
        now.jobs.insert(work.id, (work.clone(), chinese(data)));
        now.desk.add(work.id, &data["rules"])
    };
    if !bad.is_empty() {
        work.say(json!({ "refused": bad.iter().map(|id| json!({ "id": id, "why": "invalid" })).collect::<Vec<_>>() }));
    }
    start();
    work.say(json!({ "access": true }));
    wait(work, || {})
}
/// 一个工具只有一份，后来的换掉先来的。
fn board(data: &Value, work: &Work) -> Done {
    {
        let mut now = lock(&STATE);
        if let Some(old) = now.desk.board() {
            now.ended.insert(old, "failed:replaced");
            now.desk.drop(old);
        }
        now.jobs.insert(work.id, (work.clone(), chinese(data)));
        now.desk.set(work.id, data);
        // 崩了重开的，照最后的来
        now.desk.set(work.id, &data["now"]);
    }
    start();
    work.say(json!({ "access": true }));
    wait(work, || {
        for next in work.told() {
            let mut now = lock(&STATE);
            if now.desk.board() == Some(work.id) {
                now.desk.set(work.id, &next);
            }
            drop(now);
            EAR.ring();
        }
    })
}
pub const JOBS: &[Job] = &[stays("input.rules", rules), stays("input.keyboard", board)];

// 说话，和拦下时的提示

fn speak(from: &mpsc::Receiver<Act>) {
    line::aware();
    MOUTH.here();
    let mut face = Face::default();
    line::pump(|| {
        for act in from.try_iter() {
            match act {
                Act::Say(id, what) => {
                    let work = lock(&STATE).jobs.get(&id).map(|one| one.0.clone());
                    if let Some(work) = work.filter(|work| !work.stopped()) {
                        work.say(what);
                    }
                }
                Act::Source => _ = thread::spawn(sources::next),
                Act::Show(card) => face.show(card),
                Act::Hide => face.hide(),
                Act::Tap(_) | Act::Escaped => {}
            }
        }
        Some(if face.step() { 15 } else { u32::MAX })
    });
}
/// 屏幕中下方的提示：键画得很大，一圈走完就真的按下去；按两次的画两个点。
#[derive(Default)]
struct Face {
    sheet: Option<Sheet>,
    now: Option<(Card, String, Instant)>,
}
const HIGH: f32 = 176.0;
impl Face {
    fn show(&mut self, card: Card) {
        let chinese = lock(&STATE).jobs.values().any(|one| one.1);
        let plain = match (card.how, chinese) {
            (How::Hold, true) => "按住才生效",
            (How::Hold, false) => "Hold to confirm",
            (_, true) => "再按一次才生效",
            (_, false) => "Press again to confirm",
        };
        let app = front::name(&front::front());
        let words = card.words.as_deref().unwrap_or(plain).replace("{app}", &app);
        self.now = Some((card, words, Instant::now()));
        self.draw();
    }
    fn hide(&mut self) {
        self.now = None;
        _ = self.sheet.as_ref().map(Sheet::hide);
    }
    /// 返回还要不要接着画。
    fn step(&mut self) -> bool {
        let Some((card, _, since)) = &self.now else { return false };
        let (share, hold) = (since.elapsed().as_secs_f64() / card.seconds, card.how == How::Hold);
        if share > if hold { 1.3 } else { 1.0 } {
            self.hide();
            return false;
        }
        if hold {
            self.draw();
        }
        true
    }
    fn draw(&mut self) -> Option<()> {
        let (card, words, since) = self.now.as_ref()?;
        if self.sheet.is_none() {
            self.sheet = Sheet::new();
        }
        // SAFETY: 没有参数
        let screen = front::screen_of(unsafe { GetForegroundWindow() })?;
        let wide = (paint::wide(words, 15.0, MEDIUM) + 48.0).clamp(200.0, 420.0);
        let (scale, area) = (screen.scale, screen.area);
        let (x, y) = (area.x + (area.w - wide * scale) / 2.0, area.y + area.h * 0.82 - HIGH * scale);
        let (middle, twice) = (wide / 2.0, card.how == How::Twice);
        let share = (since.elapsed().as_secs_f64() / card.seconds).min(1.0) as f32;
        // Ctrl+Shift+K 这样的比 Mac 的符号长，缩到圈里放得下
        let size = (34.0 * 78.0 / paint::wide(&card.keys, 34.0, BOLD).max(1.0)).clamp(12.0, 34.0);
        self.sheet.as_ref()?.show(x, y, wide, HIGH, scale, |paper| {
            paper.block(Frame::new(0.0, 0.0, wide, HIGH), 26.0, [0.1, 0.1, 0.1, 0.92], None);
            let line = |text: &str, y: f32, size: f32, weight| paper.text(text, Frame::new(16.0, y - size * 0.67, wide - 32.0, size * 1.4), size, weight, WHITE, true);
            line(&card.keys, if twice { 66.0 } else { 74.0 }, size, BOLD);
            let faint = |alpha| [1.0, 1.0, 1.0, alpha];
            if twice {
                paper.dot(middle - 10.0, 107.0, 5.0, WHITE);
                paper.dot(middle + 10.0, 107.0, 5.0, faint(0.28));
            } else {
                paper.arc(middle, 74.0, 48.0, 1.0, 6.0, faint(0.18));
                paper.arc(middle, 74.0, 48.0, share, 6.0, WHITE);
            }
            line(words, 149.0, 15.0, MEDIUM);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 不登记真的规则：测试里绝不装钩子。
    #[test]
    fn nothing_to_listen_for_is_an_error() {
        let work = crate::tests::idle();
        assert_eq!(rules(&json!({ "rules": [] }), &work), Err(Trouble("failed:rules".into())));
        assert_eq!(rules(&json!({}), &work), Err(Trouble("failed:rules".into())));
        assert!(chinese(&json!({ "language": "zh-Hans" })) && !chinese(&json!({ "language": "en" })));
    }
    #[test]
    fn leaving_an_app_forgets_what_was_half_done() {
        let mut now = State::default();
        assert!(now.moved("a.exe").is_empty() && now.moved("a.exe").is_empty());
        let work = crate::tests::idle();
        now.jobs.insert(work.id, (work, true));
        now.end("failed:escaped");
        assert_eq!((now.ended.len(), now.desk.wants()), (1, (false, false)));
    }
}
