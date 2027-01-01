//! 语音输入：按住一个键说话，松开就打到光标处。按键、收音、认字、打字都在这一个程序里，每个工具自己一个（`works.rs` 的 `APART`）。
//! Mac 的在 `senses/Dictating.swift`。怎么按算什么、先做什么后做什么在 `dictate_rules.rs`，认字的在 `models/hear.rs`。没在真机上跑过。
//!
//! 四条线：这件活自己的（小条、打字）、听键盘的、收音的，和听的时候才有的认字的。键盘那条什么都不等，不然整台电脑打字都跟着卡。

use std::{
    cell::{Cell, RefCell},
    panic::{AssertUnwindSafe, catch_unwind},
    path::PathBuf,
    rc::Rc,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU8, AtomicU16, AtomicU32, Ordering},
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND},
        System::{DataExchange::*, Memory::*},
        UI::Input::KeyboardAndMouse::VIRTUAL_KEY,
    },
    core::{HSTRING, PCWSTR},
};

use super::{
    Job,
    dictate_rules::{self as rules, Do, Face, Keys, Order, Press, Talk},
    front::{self, App, app_of, ours},
    hear::PACKS,
    keys_rules::{CTRL, Layout, Stroke, place},
    line::{self, Bell, KeyEvent},
    panes, reading,
    screen::{desk::*, ink::*},
    screen_rules::{area, at, prompt::loudness},
    sound::{Com, clock},
    sound_hear::{Ear, From, Heard},
    sound_tape_rules::RATE,
    stays,
};
use crate::{Done, Trouble, Work, models::{self, fetch, hear::{Ears, known}, live::{Live, Said as Spoken}}};

// 听键盘

/// 两条线都看的。
#[derive(Default)]
struct Shared {
    /// 按住哪个键说，0 是没选。
    key: AtomicU16,
    listening: AtomicBool,
    over: AtomicBool,
    /// 叫醒听键盘的那条，和这件活自己的。
    ear: Bell,
    main: Bell,
}
/// 别的线告诉这件活的。
enum News {
    /// 钩子装上了没有。
    Hook(bool),
    Key(Order),
    /// 第几次听的，说了什么。
    Hear(u64, Hearing),
}
enum Hearing {
    Began,
    /// `true` 是定下来的一句。
    Text(String, bool),
    Over(Option<String>),
}
/// 放掉就不听键盘了，中途出错也一样。
struct Quit(Arc<Shared>);
impl Drop for Quit {
    fn drop(&mut self) {
        self.0.over.store(true, Ordering::Relaxed);
        self.0.ear.ring();
    }
}
/// 说一句，叫醒对方。
#[derive(Clone)]
struct Say(Sender<News>, Arc<Shared>);
impl Say {
    fn say(&self, news: News) {
        _ = self.0.send(news);
        self.1.main.ring();
    }
}

/// 没选键也没在听时不装钩子。鼠标不另外听，按着键的时候才看一眼点没点过。
fn keys(shared: &Shared, say: &Say) {
    line::aware();
    shared.ear.here();
    let (gate, clicks) = (Rc::new(RefCell::new(Keys::default())), Rc::new(Cell::new(0)));
    // 点自己的小条不算
    let clicked = move || {
        let now = line::clicks();
        let (x, y) = line::pointer();
        clicks.replace(now) != now && front::under(x, y).pid != std::process::id()
    };
    let clicked = Rc::new(clicked);
    let act = {
        let say = say.clone();
        move |heard: rules::Heard| {
            if heard.cover {
                line::blank();
            }
            if let Some(order) = heard.order {
                say.say(News::Key(order));
            }
            heard.eat
        }
    };
    let (mut on, mut told, mut checked) = (false, None, Instant::now());
    line::pump(|| {
        if shared.over.load(Ordering::Relaxed) {
            return None;
        }
        let key = shared.key.load(Ordering::Relaxed);
        gate.borrow_mut().choose(key);
        let wanted = key != 0 || shared.listening.load(Ordering::Relaxed);
        if wanted != on {
            let hand = wanted.then(|| {
                let (gate, clicked, act, shared) = (gate.clone(), clicked.clone(), act.clone(), say.1.clone());
                Rc::new(move |event: &KeyEvent| {
                    let press = Press { vk: event.key.vk, down: event.down, ghost: event.ghost, mods: event.mods, at: event.at };
                    let clicked = press.down && press.vk == shared.key.load(Ordering::Relaxed) && clicked();
                    // 先放开再做：垫的那个键会再走到钩子里
                    let heard = gate.borrow_mut().key(press, shared.listening.load(Ordering::Relaxed), clicked);
                    act(heard)
                }) as Rc<dyn Fn(&KeyEvent) -> bool>
            });
            on = line::keys(hand) && wanted;
        }
        // 选了键才说装没装上；装不上只说一次，过几秒再试
        let now = (key != 0).then_some(on);
        if told != now {
            told = now;
            now.into_iter().for_each(|on| say.say(News::Hook(on)));
        }
        if gate.borrow().waits() {
            let heard = gate.borrow_mut().tick(line::now(), line::down(VIRTUAL_KEY(key)), clicked());
            act(heard);
        }
        if on && checked.elapsed() > Duration::from_secs(3) {
            checked = Instant::now();
            line::check();
        }
        Some(if gate.borrow().waits() { 20 } else if wanted { 3000 } else { u32::MAX })
    });
    line::keys(None);
}

// 收音、认字

const FINISH: u8 = 1;
const DROP: u8 = 2;
/// 正在听的这一次。放掉就不要了。
struct Take {
    order: Arc<AtomicU8>,
    /// 现在有多响，分贝，小数的样子存着。
    level: Arc<AtomicU32>,
}
impl Drop for Take {
    fn drop(&mut self) {
        self.order.store(DROP, Ordering::Relaxed);
    }
}
impl Take {
    fn begin(round: u64, from: From, home: PathBuf, hints: Vec<String>, say: Say) -> Take {
        let take = Take { order: Arc::default(), level: Arc::new(AtomicU32::new((-120f32).to_bits())) };
        let (order, level) = (take.order.clone(), take.level.clone());
        thread::spawn(move || {
            let tell = |hearing| say.say(News::Hear(round, hearing));
            let done = catch_unwind(AssertUnwindSafe(|| listen(from, &home, &hints, &order, &level, &tell))).unwrap_or_else(|_| Err(Trouble("failed:broken".into())));
            tell(Hearing::Over(done.err().map(|Trouble(code)| code)));
        });
        take
    }
    fn level(&self) -> f64 {
        rules::meter(f32::from_bits(self.level.load(Ordering::Relaxed)).into())
    }
}
/// 先开麦克风再开模型：模型要开一会儿，头几个字攒着，才不会丢。
fn listen(from: From, home: &std::path::Path, hints: &[String], order: &AtomicU8, level: &Arc<AtomicU32>, tell: &dyn Fn(Hearing)) -> Result<(), Trouble> {
    let _com = Com::new();
    let (to, heard) = channel::<Heard>();
    let (level, began) = (level.clone(), clock());
    let mut ear = Some(Ear::open(from, 1, move |part| {
        level.store((loudness(part.samples.iter().copied()) as f32).to_bits(), Ordering::Relaxed);
        _ = to.send(part);
    })?);
    tell(Hearing::Began);
    let mut live = Live::new(Ears::open(home, hints)?, RATE, began);
    let mut said = |said| match said {
        Spoken::Part(text) => tell(Hearing::Text(text, false)),
        Spoken::Line(line) => tell(Hearing::Text(line.text, true)),
        _ => {}
    };
    // 时间跟着声音走，不看钟：攒着的赶上来时，才不会被当成断过
    let (mut fed, mut last) = (began, began);
    let mut put = |live: &mut Live<Ears>, part: Heard, said: &mut dyn FnMut(Spoken)| {
        let end = part.at + part.samples.len() as f64 / f64::from(RATE);
        live.put(part.source, &part.samples, part.at);
        if end - fed >= 0.1 {
            fed = end;
            live.tick(end, end, said)?;
        }
        Ok::<_, Trouble>(end)
    };
    loop {
        match order.load(Ordering::Relaxed) {
            DROP => return Ok(()),
            FINISH => {
                drop(ear.take());
                for part in heard.try_iter() {
                    last = put(&mut live, part, &mut said)?;
                }
                return live.finish(last, last, &mut said);
            }
            _ => {}
        }
        match heard.recv_timeout(Duration::from_millis(50)) {
            Ok(part) => last = put(&mut live, part, &mut said)?,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err(Trouble("failed:broken".into())),
        }
    }
}

// 打字

/// 剪贴板上记得住、还得回去的几样。别的（例如位图的句柄）系统会从这里面换出来。
const KEPT: [&str; 8] = ["HTML Format", "Rich Text Format", "PNG", "Preferred DropEffect", EXCLUDE, IGNORE, HISTORY, CLOUD];
const PLAIN: [u32; 2] = [13, 15]; // 文字、文件
const PICTURES: [u32; 2] = [17, 8]; // 位图，新的那种带透明
/// 剪贴板历史看到这几个就不记。
const EXCLUDE: &str = "ExcludeClipboardContentFromMonitorProcessing";
const IGNORE: &str = "Clipboard Viewer Ignore";
const HISTORY: &str = "CanIncludeInClipboardHistory";
const CLOUD: &str = "CanUploadToCloudClipboard";
/// 太大的不记，和 `atlas-native` 的 `clipboard/board.rs` 一样。
const LIMIT: usize = 100 << 20;

fn named(name: &str) -> u32 {
    let name = HSTRING::from(name);
    // SAFETY: 名字活到调用结束；同一个名字总是同一个编号
    unsafe { RegisterClipboardFormatW(PCWSTR(name.as_ptr())) }
}
/// 开着的剪贴板，放掉就关上。写法照 `atlas-native` 的 `win/board.rs`。
struct Board;
impl Drop for Board {
    fn drop(&mut self) {
        // SAFETY: 是这条线开的
        _ = unsafe { CloseClipboard() };
    }
}
impl Board {
    /// 别的程序正开着就等一下。
    fn open(owner: HWND) -> Option<Board> {
        (0..50).find_map(|n| {
            if n > 0 {
                thread::sleep(Duration::from_millis(10));
            }
            // SAFETY: 窗口是这条线自己的
            unsafe { OpenClipboard(Some(owner)) }.is_ok().then_some(Board)
        })
    }
    fn bytes(&self, format: u32) -> Option<Vec<u8>> {
        // SAFETY: 剪贴板开着时这块内存有效，长度是系统说的，抄完就放手
        unsafe {
            IsClipboardFormatAvailable(format).ok()?;
            let memory = HGLOBAL(GetClipboardData(format).ok()?.0);
            let (from, size) = (GlobalLock(memory), GlobalSize(memory));
            if from.is_null() {
                return None;
            }
            let bytes = (size <= LIMIT).then(|| std::slice::from_raw_parts(from.cast::<u8>(), size).to_vec());
            _ = GlobalUnlock(memory);
            bytes
        }
    }
    fn all(&self) -> Vec<(u32, Vec<u8>)> {
        let one = |format| Some((format, self.bytes(format)?));
        let mut all: Vec<_> = PLAIN.into_iter().chain(KEPT.map(named)).filter_map(one).collect();
        all.extend(PICTURES.into_iter().find_map(one));
        all
    }
    fn clear(&self) {
        // SAFETY: 剪贴板开着
        _ = unsafe { EmptyClipboard() };
    }
    fn put(&self, format: u32, bytes: &[u8]) -> bool {
        // SAFETY: 申请的大小不小于抄进去的；交给剪贴板以后归系统，没交成自己放
        unsafe {
            // 空的也要有一个字节，不然系统不收
            let Ok(memory) = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes.len().max(1)) else { return false };
            let to = GlobalLock(memory);
            if !to.is_null() {
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), to.cast(), bytes.len());
                _ = GlobalUnlock(memory);
            }
            let done = !to.is_null() && SetClipboardData(format, Some(HANDLE(memory.0))).is_ok();
            if !done {
                _ = GlobalFree(Some(memory));
            }
            done
        }
    }
}
/// 借用了剪贴板：原来有什么，借的时候是第几次变，什么时候还。
struct Borrowed {
    before: Vec<(u32, Vec<u8>)>,
    count: u32,
    due: Instant,
}
fn count() -> u32 {
    // SAFETY: 没有参数
    unsafe { GetClipboardSequenceNumber() }
}
/// 放进剪贴板。`borrow` 是用一下就还，剪贴板历史不记。放不进去是 `None`。
fn copy(text: &str, owner: HWND, borrow: bool) -> Option<Option<Borrowed>> {
    let board = Board::open(owner)?;
    let before = borrow.then(|| board.all());
    board.clear();
    let wide: Vec<u8> = text.replace("\r\n", "\n").replace('\n', "\r\n").encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
    if !board.put(PLAIN[0], &wide) {
        return None;
    }
    if borrow {
        board.put(named(EXCLUDE), &[]);
        board.put(named(HISTORY), &[0; 4]);
        board.put(named(CLOUD), &[0; 4]);
    }
    drop(board);
    Some(before.map(|before| Borrowed { before, count: count(), due: Instant::now() + Duration::from_millis(600) }))
}
impl Borrowed {
    /// 这会儿用户又复制了别的，就不能盖掉。
    fn give_back(self, owner: HWND) {
        if count() != self.count {
            return;
        }
        if let Some(board) = Board::open(owner) {
            board.clear();
            for (format, bytes) in &self.before {
                board.put(*format, bytes);
            }
            // Atlas 自己写回去的，它的剪贴板历史不用再记一遍，见 `clipboard/board.rs` 的 `OURS`
            board.put(named("dev.atlas.written"), &[]);
        }
    }
}

/// 现在收着键盘的是哪个应用。从 Atlas 的面板里按的“结束”，面板马上就收起，算它下面那个；Atlas 的大窗口不跳过。
fn target(asked: bool) -> Option<Arc<App>> {
    let now = front::front();
    let app = if asked && ours(now.pid) {
        panes::listed(&Value::Null, false).first().map(|one| app_of(front::window(one.id)))?
    } else {
        now
    };
    (app.pid != 0).then_some(app)
}

// 小条

const SIZE: (f64, f64) = (300.0, 44.0);
const RED: u32 = 0xFF453A;
/// 听的时候浮着的小条：音量、听到的字。能拖。
struct Pill {
    pane: Pane,
    shown: bool,
    text: String,
    level: f64,
    /// 正拖着，上次鼠标在哪；拖过没有。
    drag: Option<crate::win::screen_rules::At>,
    moved: bool,
}
impl Pill {
    fn new() -> Result<Pill, Trouble> {
        // 录屏里没有它
        let window = Window::open(How { hidden: Hidden::Gone, ..How::default() }, "Atlas Dictation")?;
        Ok(Pill { pane: Pane::new(window, &Ink::new()?, false), shown: false, text: String::new(), level: 0.0, drag: None, moved: false })
    }
    fn show(&mut self, saved: Option<[f64; 2]>) {
        if self.shown {
            return;
        }
        let all: Vec<_> = screens().iter().map(|one| one.work).collect();
        let screen = screen_at(mouse());
        let size = |scale: f64| at((SIZE.0 * scale).round(), (SIZE.1 * scale).round());
        let mut to = rules::place(saved, &all, screen.work, size(screen.scale), screen.scale);
        // 记着的地方可能在另一块屏，缩放不一样
        let scale = screen_at(at(to.x + 20.0, to.y + 20.0)).scale;
        if saved.is_none() {
            to = rules::place(None, &all, screen.work, size(scale), scale);
        }
        let size = size(scale);
        self.pane.place(area(to.x, to.y, size.x, size.y), scale);
        (self.shown, self.moved, self.drag) = (true, false, None);
        self.draw();
        self.pane.window.show();
    }
    /// 收起。拖过的话返回现在在哪。
    fn hide(&mut self) -> Option<[f64; 2]> {
        if !std::mem::take(&mut self.shown) {
            return None;
        }
        self.pane.window.hide();
        (self.level, self.drag) = (0.0, None);
        std::mem::take(&mut self.moved).then_some([self.pane.at.x, self.pane.at.y])
    }
    fn write(&mut self, text: String) {
        if self.text != text {
            self.text = text;
            self.draw();
        }
    }
    fn hear(&mut self, level: f64) {
        // 看不出来的变化不重画
        if (self.level - level).abs() > 0.02 {
            self.level = level;
            self.draw();
        }
    }
    fn draw(&mut self) {
        if !self.shown {
            return;
        }
        let (ink, level) = (self.pane.ink.clone(), self.level);
        let room = area(100.0, 0.0, SIZE.0 - 118.0, SIZE.1);
        let text = rules::ending(&self.text, room.w, |text| ink.measure(text, 13.0, 400).0);
        self.pane.draw(None, |pen| {
            pen.round(pen.room, SIZE.1 / 2.0, plate());
            pen.center(pen.ink.icon('\u{E720}', 15.0), area(14.0, 0.0, 20.0, SIZE.1), rgb(RED, 1.0));
            let bar = area(44.0, SIZE.1 / 2.0 - 2.0, 44.0, 4.0);
            pen.round(bar, 2.0, white(0.22));
            if level > 0.0 {
                pen.round(area(bar.x, bar.y, (bar.w * level).max(4.0), bar.h), 2.0, white(0.92));
            }
            pen.text(&text, 13.0, 400, white(1.0), room, Side::Left);
        });
    }
    fn said(&mut self, said: Said) {
        match said {
            Said::Down { right: false, .. } => self.drag = Some(mouse()),
            Said::Up { right: false, .. } => self.drag = None,
            Said::Move(_) => if let Some(last) = self.drag.filter(|_| self.shown) {
                let (now, own) = (mouse(), self.pane.at);
                self.pane.place(area(own.x + now.x - last.x, own.y + now.y - last.y, own.w, own.h), self.pane.scale);
                (self.drag, self.moved) = (Some(now), true);
            },
            Said::Screens if self.shown && self.drag.is_none() => {
                // 它在的那块屏可能拔掉了
                let at = [self.pane.at.x, self.pane.at.y];
                self.shown = false;
                self.show(Some(at));
            }
            Said::Paint => self.draw(),
            _ => {}
        }
    }
}

// 合起来

/// 能随时换的。没写的照旧。
struct Options {
    key: u16,
    language: String,
    mic: String,
    hints: Vec<String>,
    pill: bool,
    place: Option<[f64; 2]>,
}
impl Options {
    fn take(&mut self, now: &Value, talk: &mut Talk) {
        let text = |name: &str| now[name].as_str().map(str::to_owned);
        if let Some(key) = now["key"].as_str() {
            self.key = rules::key_of(key).unwrap_or(0);
        }
        self.language = text("language").unwrap_or_else(|| std::mem::take(&mut self.language));
        self.mic = text("mic").unwrap_or_else(|| std::mem::take(&mut self.mic));
        if let Some(words) = now["words"].as_array() {
            self.hints = words.iter().filter_map(Value::as_str).map(str::to_owned).take(100).collect();
        }
        self.pill = now["pill"].as_bool().unwrap_or(self.pill);
        talk.fix = now["fix"].as_bool().unwrap_or(talk.fix);
        talk.tidy = now["tidy"].as_bool().unwrap_or(talk.tidy);
        if let Some([x, y]) = now["place"].as_array().map(Vec::as_slice) {
            self.place = x.as_f64().zip(y.as_f64()).map(|(x, y)| [x, y]);
        }
    }
}
struct Dictation<'a> {
    work: &'a Work,
    home: PathBuf,
    options: Options,
    talk: Talk,
    pill: Pill,
    say: Say,
    round: u64,
    take: Option<Take>,
    /// 说完那一刻键盘在哪，字就打到哪。
    aim: Option<Arc<App>>,
    borrowed: Option<Borrowed>,
}
impl Dictation<'_> {
    /// 听之前先看能不能听。没下载的不替用户下，见 `speech.fetch`。
    fn ready(&self) -> Result<From, Trouble> {
        let bad = |code: &str| Err(Trouble(code.into()));
        if front::secret() {
            return bad("failed:speech.secret");
        }
        if known(&self.options.language).is_none() {
            return bad("unsupported:speech.language");
        }
        if fetch::left(&self.home, &PACKS) > 0 {
            return bad("failed:speech.download");
        }
        From::read(&json!({ "from": "mic", "mic": self.options.mic }), "mic")
    }
    fn start(&mut self, free: bool) {
        if self.talk.busy() {
            return;
        }
        match self.ready() {
            Err(Trouble(code)) => self.work.say(json!({ "problem": code })),
            Ok(from) => for one in self.talk.start(free, line::now()) {
                if one == Do::Hear {
                    self.round += 1;
                    self.take = Some(Take::begin(self.round, from.clone(), self.home.clone(), self.options.hints.clone(), self.say.clone()));
                } else {
                    self.act(one);
                }
            },
        }
        self.tell();
    }
    fn order(&mut self, order: Order) {
        let now = line::now();
        let all = match order {
            Order::Start { free } => return self.start(free),
            Order::StayOn => self.talk.stay_on(now),
            Order::Stop => self.talk.stop(false, now),
            Order::Cancel => self.talk.cancel(),
        };
        self.run(all);
    }
    fn told(&mut self, said: &Value) {
        match said["do"].as_str() {
            Some("put") => {
                let all = self.talk.put(said["text"].as_str().unwrap_or_default());
                self.run(all);
            }
            Some("toggle") if self.talk.listening() => {
                let all = self.talk.stop(true, line::now());
                self.run(all);
            }
            Some("toggle") => self.start(true),
            _ => {
                self.options.take(said, &mut self.talk);
                self.tell();
            }
        }
    }
    fn heard(&mut self, hearing: Hearing) {
        let now = line::now();
        let all = match hearing {
            Hearing::Began => self.talk.began(),
            Hearing::Text(text, sure) => self.talk.heard(&text, sure, now),
            Hearing::Over(problem) => {
                self.take = None;
                self.talk.over(problem, now)
            }
        };
        self.run(all);
    }
    fn run(&mut self, all: Vec<Do>) {
        all.into_iter().for_each(|one| self.act(one));
        self.tell();
    }
    /// 听键盘的那条线要知道选了哪个键、是不是在听。
    fn tell(&self) {
        let shared = &self.say.1;
        let key = shared.key.swap(self.options.key, Ordering::Relaxed) != self.options.key;
        if shared.listening.swap(self.talk.listening(), Ordering::Relaxed) != self.talk.listening() || key {
            shared.ear.ring();
        }
    }
    fn act(&mut self, one: Do) {
        match one {
            Do::Hear => {}
            Do::Finish => self.take.iter().for_each(|take| take.order.store(FINISH, Ordering::Relaxed)),
            Do::Drop => {
                // 晚到的不算这一次的
                self.round += 1;
                self.take = None;
            }
            Do::Say(what) => self.work.say(what),
            Do::Show(face) => {
                let text = match face {
                    Face::Listening { free: false } => words("正在聆听", "Listening").into(),
                    Face::Listening { free: true } => words("正在聆听，再按一次结束", "Listening. Press again to finish").into(),
                    Face::Words(text) => text,
                    Face::Finishing => words("正在整理", "Finishing up").into(),
                    Face::Tidying => words("正在用 AI 整理", "Tidying up with AI").into(),
                };
                self.pill.write(text);
                if !self.talk.listening() {
                    self.pill.hear(0.0);
                } else if self.options.pill {
                    self.pill.show(self.options.place);
                }
            }
            Do::Hide => if let Some(place) = self.pill.hide() {
                self.options.place = Some(place);
                self.work.say(json!({ "place": place }));
            },
            Do::Aim { asked } => self.aim = target(asked),
            Do::Type(text) => self.write(&text),
        }
    }
    /// 打到光标处：借一下剪贴板，马上还。等整理的时候可能换了应用，打过去就打错地方了，只留在剪贴板。
    fn write(&mut self, text: &str) {
        let aim = self.aim.take();
        let pid = aim.as_ref().map(|app| app.pid);
        let here = rules::arrive(pid, || Some(front::front().pid), || thread::sleep(Duration::from_millis(50)));
        if self.work.stopped() {
            return;
        }
        // 上次借的还没还，先还了再借
        let owner = self.pill.pane.window.0;
        self.borrowed.take().into_iter().for_each(|old| old.give_back(owner));
        // 管理员身份的窗口收不到我们按的键，密码框里不打
        let able = here && !front::secret() && !pid.is_some_and(reading::above);
        let copied = copy(text, owner, able);
        let lost = copied.is_none();
        let key = line::Real::now().key('v').or_else(|| place(9));
        let typed = match (copied.flatten(), key) {
            (Some(borrowed), Some(key)) => {
                line::tap(Stroke { key, mods: CTRL });
                self.borrowed = Some(borrowed);
                true
            }
            _ => false,
        };
        let mut told = json!({ "text": text, "typed": typed });
        if !here {
            told["moved"] = json!(aim.map_or(String::new(), |app| front::name(&app)));
        }
        self.work.say(told);
        if lost {
            self.work.say(json!({ "problem": "failed:clipboard" }));
        }
    }
    /// 到点的事。返回最多再等多久。
    fn tick(&mut self) -> Duration {
        let all = self.talk.tick(line::now());
        if !all.is_empty() {
            self.run(all);
        }
        if let Some(level) = self.take.as_ref().filter(|_| self.talk.listening()).map(Take::level) {
            self.pill.hear(level);
        }
        if let Some(old) = self.borrowed.take_if(|one| one.due <= Instant::now()) {
            old.give_back(self.pill.pane.window.0);
        }
        // 键盘和认字的那两条会叫醒这里；工具说的话要自己去看
        let usual = if self.talk.busy() || self.borrowed.is_some() { IDLE } else { Duration::from_millis(100) };
        let due = self.talk.due().map(|at| Duration::from_secs_f64((at - line::now()).max(0.005)));
        due.map_or(usual, |due| due.min(usual))
    }
}

fn dictate(data: &Value, work: &Work) -> Done {
    let home = models::home(data)?;
    let _stage = Stage::open(data);
    front::watch_secret();
    let ((to, news), shared) = (channel(), Arc::new(Shared::default()));
    shared.main.here();
    let say = Say(to, shared.clone());
    let mut all = Dictation {
        work,
        home,
        options: Options { key: 0, language: "en-US".into(), mic: String::new(), hints: vec![], pill: true, place: None },
        talk: Talk::default(),
        pill: Pill::new()?,
        say: say.clone(),
        round: 0,
        take: None,
        aim: None,
        borrowed: None,
    };
    let ear = {
        let shared = shared.clone();
        thread::Builder::new().name("ear".into()).spawn(move || keys(&shared, &say))?
    };
    let quit = Quit(shared);
    all.told(&data["now"]);
    follow(&mut all, &news);
    // 不要了：正在整理的也不打了，小条马上收，借的还回去
    let last = all.talk.close();
    all.run(last);
    drop(quit);
    if let Some(old) = all.borrowed.take() {
        thread::sleep(old.due.saturating_duration_since(Instant::now()));
        old.give_back(all.pill.pane.window.0);
    }
    _ = ear.join();
    Ok(Value::Null)
}
fn follow(all: &mut Dictation, news: &Receiver<News>) {
    while !all.work.stopped() {
        let wait = all.tick();
        for (window, said) in pump(wait) {
            if window == all.pill.pane.window.0 {
                all.pill.said(said);
            }
        }
        for one in news.try_iter() {
            match one {
                News::Hook(true) => all.work.say(json!({ "access": true })),
                News::Hook(false) => all.work.say(json!({ "problem": "failed:hook" })),
                News::Key(order) => all.order(order),
                News::Hear(round, hearing) if round == all.round => all.heard(hearing),
                News::Hear(..) => {}
            }
        }
        for said in all.work.told() {
            all.told(&said);
        }
    }
}

/// 一直开着，不占“同时最多做几件”的名额。
pub const JOBS: &[Job] = &[stays("speech.dictate", dictate)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    fn quiet(home: PathBuf, work: &Work) -> Option<Dictation<'_>> {
        let (to, _) = channel();
        Some(Dictation {
            work, home, options: Options { key: 0, language: "zh-CN".into(), mic: String::new(), hints: vec![], pill: false, place: None },
            talk: Talk::default(), pill: Pill::new().ok()?, say: Say(to, Arc::default()), round: 0, take: None, aim: None, borrowed: None,
        })
    }

    /// 没下载的不听也不下载；不开麦克风、不装钩子。
    #[test]
    fn never_downloads_by_itself() {
        let (_kept, home) = scratch("win-dictate");
        let (work, _stage) = (idle(), Stage::open(&json!({ "language": "zh-Hans" })));
        let Some(mut all) = quiet(home.clone(), &work) else { return };
        assert_eq!(all.ready(), Err(Trouble("failed:speech.download".into())));
        all.start(true);
        assert!(!all.talk.busy() && all.take.is_none());
        all.told(&json!({ "key": "right-option", "language": "fr-FR", "words": ["Atlas"], "fix": true, "place": [10, 20] }));
        assert_eq!((all.options.key, all.options.hints.len(), all.options.place, all.talk.fix, all.talk.tidy), (0xA5, 1, Some([10.0, 20.0]), true, false));
        assert_eq!(all.ready(), Err(Trouble("unsupported:speech.language".into())));
        all.told(&json!({ "key": "fn" }));
        assert_eq!((all.options.key, all.options.language.as_str()), (0, "fr-FR"), "没写的照旧");
        assert_eq!(std::fs::read_dir(home).unwrap().count(), 0);
        assert!(dictate(&json!({ "now": {} }), &work).is_err(), "不知道模型在哪");
    }
}
