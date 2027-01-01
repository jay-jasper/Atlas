//! 显示器：亮度、对比度、音量，到底以后的压暗，音量键。对应 `app/senses/DisplayDesk.swift`，数据和回话一样。没在真机上跑过。
//!
//! 一条线管窗口、系统消息和 `Desk`（`displays_desk_rules.rs`），`displays_line.rs` 那条和显示器说话。几个工具一起用时是同一份。
//!
//! 压暗盖的是一层点得穿的黑窗口，不碰系统的颜色表：程序退出、被强行停掉，窗口就没了，屏幕自己恢复。
//! 所以 `note` 只是个记号，和 Mac 一样压着时有、不压就没有；打开 Atlas 时见到剩下的，删掉就行（`mouse.rs` 的 `system.recover`）。

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;
use windows::{
    Win32::{
        Devices::FunctionDiscovery::PKEY_Device_DeviceDesc,
        Foundation::{COLORREF, HANDLE, HWND, LPARAM, LRESULT, WPARAM},
        Graphics::Gdi::{BLACK_BRUSH, GetStockObject, HBRUSH},
        Media::Audio::{DigitalAudioDisplayDevice, Endpoints::IAudioEndpointVolume, PKEY_AudioEndpoint_FormFactor, eMultimedia, eRender},
        System::{
            Com::{CLSCTX_ALL, STGM_READ},
            LibraryLoader::GetModuleHandleW,
            Power::{POWERBROADCAST_SETTING, RegisterPowerSettingNotification},
            SystemServices::GUID_CONSOLE_DISPLAY_STATE,
        },
        UI::{
            Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent},
            Input::KeyboardAndMouse::*,
            WindowsAndMessaging::*,
        },
    },
    core::{BSTR, PCWSTR, Result as Sys, w},
};

use super::{
    Job,
    displays_desk_rules::{Act, Desk, Display, Sound},
    displays_line::Line,
    displays_rules::{Area, alpha},
    displays_screens::{self as screens, Screen},
    front::lock,
    key_ear::{self, Ear},
    keys::chinese,
    line::{self, Bell},
    once,
    paint::{self, MEDIUM, Sheet, WHITE},
    sound::{listed, text},
    stays,
    switcher_rules::Box as Frame,
};
use crate::{Done, Trouble, Work};

// 三件活

fn list(_: &Value, _: &Work) -> Done {
    fresh()?;
    on_desk(|hands| hands.desk.list())
}
/// 调一块屏，真的写给显示器了才答。答这块屏现在怎样。
fn set(data: &Value, _: &Work) -> Done {
    let (key, tool) = (text(data, "key")?.to_owned(), tool(data));
    if Desk::asks_nothing(data) {
        return Err(Trouble("failed:displays.values".into()));
    }
    fresh()?;
    let (to, written) = mpsc::channel();
    let (own, values) = (key.clone(), data.clone());
    on_desk(move |hands| {
        hands.desk.set_once(&tool, &own, &values)?;
        hands.act();
        hands.line.done(to);
        Ok(())
    })?.map_err(Trouble)?;
    _ = written.recv();
    on_desk(move |hands| hands.desk.about(&key))
}
fn open(data: &Value, work: &Work) -> Done {
    let (id, note) = (work.id, PathBuf::from(text(data, "note")?));
    let (mine, data, tool) = (work.clone(), data.clone(), tool(data));
    on_desk(move |hands| {
        // 上次断了剩下的记号。正压着的那个不动
        if hands.mark.as_ref() != Some(&note) {
            _ = fs::remove_file(&note);
        }
        hands.works.insert(id, (mine, note));
        hands.desk.add(id, &tool, chinese(&data), &data);
    })?;
    while !work.stopped() {
        for next in work.told() {
            on_desk(move |hands| {
                let mouse = screens::under_mouse(&hands.screens).map(|one| one.key.clone());
                hands.desk.hear(id, &next, mouse.as_deref());
            })?;
        }
        thread::sleep(Duration::from_millis(30));
    }
    on_desk(move |hands| {
        hands.desk.leave(id);
        hands.act();
        hands.works.remove(&id);
    })?;
    Ok(Value::Null)
}
pub const JOBS: &[Job] = &[once("displays.list", list), once("displays.set", set), stays("displays.open", open)];

/// 放工具数据的文件夹一个工具一个，拿它认工具。
fn tool(data: &Value) -> String {
    data["home"].as_str().unwrap_or_default().into()
}
/// 有工具开着就一直是新的；没有就现在去问一遍，等它答完。
fn fresh() -> Result<(), Trouble> {
    let (to, found) = mpsc::channel();
    on_desk(move |hands| {
        if hands.desk.idle() || hands.desk.displays.is_empty() {
            hands.waiting.push(to);
            hands.line.look(false);
        }
    })?;
    // 不用等的，那头已经放掉了
    _ = found.recv();
    Ok(())
}

// 那条线

/// 别的线、系统告诉那条线的。
pub enum Event {
    Do(Box<dyn FnOnce(&mut Hands) + Send>),
    /// 插了、拔了屏，换了分辨率。
    Screens,
    /// 屏幕醒了，或者有的显示器刚才没回话。
    Woke,
    Found(bool, Vec<Display>),
    Inside(u64, HashMap<String, f64>),
    /// 按了音量键，第二个是不是一小格一小格地调。
    Volume(Sound, bool),
    /// 有别的窗口到前面来了。
    Raise,
}
static DOOR: Mutex<Option<Sender<Event>>> = Mutex::new(None);
static BELL: Bell = Bell::new();
pub fn send(event: Event) {
    if let Some(to) = lock(&DOOR).as_ref() {
        _ = to.send(event);
    }
    BELL.ring();
}
/// 在那条线上做一件事，等它做完。第一次用到才开线，以后一直留着，没人用时它睡着。
fn on_desk<T: Send + 'static>(job: impl FnOnce(&mut Hands) -> T + Send + 'static) -> Result<T, Trouble> {
    let broken = || Trouble("failed:broken".into());
    let (answer, done) = mpsc::channel();
    {
        let mut door = lock(&DOOR);
        let mut event = Event::Do(Box::new(move |hands| _ = answer.send(job(hands))));
        if let Some(to) = door.as_ref() {
            match to.send(event) {
                Ok(()) => {
                    drop(door);
                    BELL.ring();
                    return done.recv().map_err(|_| broken());
                }
                // 那条线出过错没了，重开一条
                Err(mpsc::SendError(back)) => event = back,
            }
        }
        let ((to, from), (ready, wait)) = (mpsc::channel(), mpsc::channel());
        _ = to.send(event);
        *door = Some(to);
        thread::Builder::new().name("displays".into()).spawn(move || run(&from, &ready)).map_err(|_| broken())?;
        drop(door);
        _ = wait.recv();
    }
    BELL.ring();
    done.recv().map_err(|_| broken())
}
fn run(from: &Receiver<Event>, ready: &Sender<()>) {
    line::com();
    // 不说的话，坐标是按 100% 缩放骗我们的
    line::aware();
    BELL.here();
    _ = ready.send(());
    let window = listener();
    let mut hands = Hands { desk: Desk::default(), works: HashMap::new(), mark: None, line: Line::open(), layers: Layers::default(), hint: Hint::default(), screens: screens::all(), ear: None, target: None, waiting: vec![], look: None, save: None, tick: None };
    line::pump(|| {
        for event in from.try_iter() {
            hands.event(event);
            // 一件一件做，后面的才看得到前面的结果
            hands.act();
        }
        Some(hands.due())
    });
    // SAFETY: 自己的窗口，只关这一次
    _ = window.map(|window| unsafe { DestroyWindow(window) });
}

pub struct Hands {
    desk: Desk,
    /// 开着的几件活，和压暗的记号放哪。
    works: HashMap<u64, (Work, PathBuf)>,
    /// 正压着，记号在这里。
    mark: Option<PathBuf>,
    line: Line,
    layers: Layers,
    hint: Hint,
    screens: Vec<Screen>,
    /// 音量键归我们管时才听键盘。
    ear: Option<Ear>,
    /// 音量键现在调哪块屏。
    target: Option<String>,
    /// 等着找完屏的。
    waiting: Vec<Sender<()>>,
    /// 到时候要做的：重新找屏，告诉工具存下来，每秒看一次。
    look: Option<Instant>,
    save: Option<Instant>,
    tick: Option<Instant>,
}
/// 到时候了没有，到了就清掉。
fn over(at: &mut Option<Instant>) -> bool {
    at.take_if(|at| *at <= Instant::now()).is_some()
}
fn after(milliseconds: u64) -> Option<Instant> {
    Some(Instant::now() + Duration::from_millis(milliseconds))
}
impl Hands {
    fn event(&mut self, event: Event) {
        match event {
            Event::Do(job) => {
                let volume = self.desk.volume();
                job(self);
                if volume != self.desk.volume() {
                    self.sound();
                }
            }
            Event::Screens => {
                self.screens = screens::all();
                let keys: Vec<String> = self.screens.iter().map(|one| one.key.clone()).collect();
                self.desk.screens(&keys);
                self.layers.fit(&self.screens);
                self.soon();
            }
            Event::Woke => self.soon(),
            Event::Found(again, displays) => {
                self.screens = screens::all();
                self.layers.fit(&self.screens);
                self.desk.found(again, displays);
                self.sound();
                self.waiting.clear();
            }
            Event::Inside(asked, real) => self.desk.heard(asked, &real),
            Event::Volume(pressed, fine) => {
                if let Some(key) = &self.target {
                    self.desk.sound(key, pressed, fine);
                }
            }
            Event::Raise => self.raise(),
        }
    }
    /// 过几秒再找，刚醒时显示器还不理人。没有工具开着就不用找，要用时会现问。
    fn soon(&mut self) {
        if !self.desk.idle() {
            self.look = after(3000);
        }
    }
    /// 黑的那层提回最上面。正写着提示就先不提，不然盖住它。
    fn raise(&self) {
        if self.hint.until.is_none() {
            self.layers.raise();
        }
    }
    /// 到时候的都做了，返回再过多少毫秒要醒。
    fn due(&mut self) -> u32 {
        if over(&mut self.look) && !self.desk.idle() {
            self.line.look(true);
        }
        if over(&mut self.save) {
            self.desk.saved();
        }
        if over(&mut self.hint.until) {
            self.hint.hide();
        }
        if over(&mut self.tick) {
            if self.desk.watching() {
                self.desk.ask();
            }
            // 声音可能换了地方出
            self.sound();
            self.raise();
        }
        self.act();
        if self.tick.is_none() && (self.desk.watching() || self.desk.volume() || self.layers.any()) {
            self.tick = after(1000);
        }
        let next = [self.look, self.save, self.tick, self.hint.until].into_iter().flatten().min();
        next.map_or(u32::MAX, |at| at.saturating_duration_since(Instant::now()).as_millis() as u32 + 1)
    }
    fn act(&mut self) {
        for act in std::mem::take(&mut self.desk.acts) {
            match act {
                Act::Send { key, what, value } => self.line.set(&key, &what, value),
                Act::Shade(key, part) => self.layers.put(&key, &self.screens, part),
                Act::Clear => self.layers.clear(),
                Act::Ask(number) => self.line.ask(number),
                Act::Look { again } => self.line.look(again),
                Act::Save(wait) => self.save = after(wait),
                Act::Say(id, what) => _ = self.works.get(&id).filter(|one| !one.0.stopped()).map(|one| one.0.say(what)),
                Act::Hint { key, words, seconds } => {
                    let screen = key.map_or_else(|| screens::under_mouse(&self.screens), |key| self.screens.iter().find(|one| one.key == key));
                    if let Some(screen) = screen {
                        self.hint.show(&words, screen, seconds);
                    }
                }
            }
        }
        self.note();
    }
    /// 压着时有记号，不压就没有。
    fn note(&mut self) {
        if !self.layers.any() {
            _ = self.mark.take().map(fs::remove_file);
        } else if self.mark.is_none() && let Some((_, place)) = self.works.values().next() {
            _ = place.parent().map(fs::create_dir_all);
            self.mark = fs::write(place, "").is_ok().then(|| place.clone());
        }
    }
    /// 音量键现在该调哪块屏；没有就不听键盘，全交给系统。
    fn sound(&mut self) {
        let now = self.desk.volume().then(speaker).and_then(Result::ok);
        self.target = now.and_then(|(name, display, can)| self.desk.speaker(&name, display, can));
        match (&self.target, &self.ear) {
            (Some(_), None) => self.ear = volume_keys(),
            (None, Some(_)) => self.ear = None,
            _ => {}
        }
    }
}

/// 声音现在从哪里出来：叫什么，是不是从显示器出的，设备自己有没有音量。没有音量的，Windows 只能在电脑里把声音乘小，显示器的不变。
fn speaker() -> Sys<(String, bool, bool)> {
    /// `ENDPOINT_HARDWARE_SUPPORT_VOLUME`。
    const VOLUME: u32 = 1;
    let all = listed()?;
    // SAFETY: 这条线上开过组件；拿到的对象、文字都由 `windows` 自己放掉
    unsafe {
        let device = all.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let about = device.OpenPropertyStore(STGM_READ)?;
        let display = u32::try_from(&about.GetValue(&PKEY_AudioEndpoint_FormFactor)?)? == DigitalAudioDisplayDevice.0 as u32;
        let name = BSTR::try_from(&about.GetValue(&PKEY_Device_DeviceDesc)?)?.to_string();
        // 多半不是从显示器出的，后面的就不用问了
        let can = !display || device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)?.QueryHardwareSupport()? & VOLUME != 0;
        Ok((name, display, can))
    }
}
fn volume_keys() -> Option<Ear> {
    // 按下时接管了的，抬起也要一起拦，不然系统只收到一半
    let taken = Mutex::new(HashSet::new());
    key_ear::listen(move |event| {
        let pressed = match VIRTUAL_KEY(event.key.vk) {
            VK_VOLUME_UP => Sound::Up,
            VK_VOLUME_DOWN => Sound::Down,
            VK_VOLUME_MUTE => Sound::Mute,
            _ => return false,
        };
        let mut taken = lock(&taken);
        if !event.down {
            return taken.remove(&event.key.vk);
        }
        // 静音键按着不放会连着来，只算第一下
        if taken.insert(event.key.vk) || pressed != Sound::Mute {
            send(Event::Volume(pressed, line::down(VK_SHIFT) && line::down(VK_MENU)));
        }
        true
    })
}

// 窗口

/// 屏幕关着。刚登记时系统会先说一次“开着”，那次不算醒。
static ASLEEP: AtomicBool = AtomicBool::new(false);
unsafe extern "system" fn told(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match message {
        WM_DISPLAYCHANGE => send(Event::Screens),
        WM_POWERBROADCAST if w.0 as u32 == PBT_APMRESUMEAUTOMATIC => send(Event::Woke),
        WM_POWERBROADCAST if w.0 as u32 == PBT_POWERSETTINGCHANGE && l.0 != 0 => {
            // SAFETY: 系统给的，在这次调用里有效；只登记了屏幕开关这一项
            let on = unsafe { (*(l.0 as *const POWERBROADCAST_SETTING)).Data[0] } == 1;
            if ASLEEP.swap(!on, Ordering::Relaxed) && on {
                send(Event::Woke);
            }
        }
        _ => {}
    }
    // SAFETY: 原样交给系统
    unsafe { DefWindowProcW(window, message, w, l) }
}
unsafe extern "system" fn plain(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: 原样交给系统
    unsafe { DefWindowProcW(window, message, w, l) }
}
/// 压暗用的那种窗口，底是黑的。
const BLACK: PCWSTR = w!("AtlasDim");
/// 听系统通知的窗口，不露面。`WM_DISPLAYCHANGE` 只发给普通窗口，不能用只收消息的那种。
fn listener() -> Option<HWND> {
    // SAFETY: 都在这条线上；回调是静态的函数；已经登记过的只会失败
    unsafe {
        let me = GetModuleHandleW(None).ok()?.into();
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(told), hInstance: me, lpszClassName: w!("AtlasDisplays"), ..Default::default() });
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(plain), hInstance: me, lpszClassName: BLACK, hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0), ..Default::default() });
        let window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, w!("AtlasDisplays"), w!(""), WS_POPUP, 0, 0, 0, 0, None, None, Some(me), None).ok()?;
        // 只关屏幕、电脑没睡的，靠这个知道
        _ = RegisterPowerSettingNotification(window.into(), &GUID_CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_WINDOW_HANDLE);
        Some(window)
    }
}

/// 一层黑的，点得穿，不抢焦点，不进任务栏。放掉就没了。
struct Cover(HWND);
impl Cover {
    fn new() -> Sys<Cover> {
        let style = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
        // SAFETY: 窗口在这条线上建、在这条线上关
        unsafe {
            let window = CreateWindowExW(style, BLACK, w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None)?;
            // 告诉任务栏这不是全屏应用，免得它躲到后面去
            _ = SetPropW(window, w!("NonRudeHWND"), Some(HANDLE(1 as _)));
            // 截图、录屏里不带这层黑的；Windows 10 2004 以前没有这个，失败了就带着
            _ = SetWindowDisplayAffinity(window, WDA_EXCLUDEFROMCAPTURE);
            Ok(Cover(window))
        }
    }
    fn top(&self) {
        // SAFETY: 自己的窗口，只改前后
        _ = unsafe { SetWindowPos(self.0, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW) };
    }
    fn place(&self, at: Area) {
        // SAFETY: 自己的窗口
        _ = unsafe { SetWindowPos(self.0, Some(HWND_TOPMOST), at.left, at.top, at.right - at.left, at.bottom - at.top, SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW) };
    }
}
impl Drop for Cover {
    fn drop(&mut self) {
        // SAFETY: 自己的窗口，只关这一次
        _ = unsafe { DestroyWindow(self.0) };
    }
}
/// 有人换到前面来就说一声，好把黑窗口提回最上面。
struct Front(HWINEVENTHOOK);
impl Front {
    fn new() -> Front {
        unsafe extern "system" fn moved(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
            send(Event::Raise);
        }
        // SAFETY: 在这条线上叫 `moved`，它只发一句话
        Front(unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(moved), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS) })
    }
}
impl Drop for Front {
    fn drop(&mut self) {
        // SAFETY: 自己装的，只拿掉这一次
        _ = unsafe { UnhookWinEvent(self.0) };
    }
}
/// 每块屏一层黑的。
#[derive(Default)]
struct Layers {
    all: HashMap<String, Cover>,
    front: Option<Front>,
}
impl Layers {
    fn any(&self) -> bool {
        !self.all.is_empty()
    }
    /// 这块屏的画面乘上多少。
    fn put(&mut self, key: &str, screens: &[Screen], part: f64) {
        let alpha = alpha(part);
        let area = screens.iter().find(|one| one.key == key).map(|one| one.area);
        let (Some(area), true) = (area, alpha > 0) else {
            self.all.remove(key);
            if self.all.is_empty() {
                self.front = None;
            }
            return;
        };
        if !self.all.contains_key(key) {
            let Ok(cover) = Cover::new() else { return };
            self.all.insert(key.into(), cover);
            self.front.get_or_insert_with(Front::new);
        }
        let cover = &self.all[key];
        // SAFETY: 自己的窗口，一直在
        _ = unsafe { SetLayeredWindowAttributes(cover.0, COLORREF(0), alpha, LWA_ALPHA) };
        cover.place(area);
    }
    fn clear(&mut self) {
        (self.all, self.front) = Default::default();
    }
    /// 屏的位置、大小变了，跟着变。
    fn fit(&mut self, screens: &[Screen]) {
        self.all.retain(|key, cover| screens.iter().find(|one| one.key == *key).map(|one| cover.place(one.area)).is_some());
    }
    /// 后来弹出来的置顶窗口会盖住黑的那层，提回去。
    fn raise(&self) {
        self.all.values().for_each(Cover::top);
    }
}

/// 屏幕下方的一句话。
#[derive(Default)]
struct Hint {
    sheet: Option<Sheet>,
    until: Option<Instant>,
}
impl Hint {
    fn hide(&self) {
        _ = self.sheet.as_ref().map(Sheet::hide);
    }
    fn show(&mut self, words: &str, screen: &Screen, seconds: u64) {
        const HIGH: f32 = 36.0;
        if self.sheet.is_none() {
            self.sheet = Sheet::new();
        }
        let (scale, wide) = (screen.scale() as f32, paint::wide(words, 15.0, MEDIUM) + 26.0);
        let (x, y) = screen.area.hint((wide * scale) as i32, (HIGH * scale) as i32);
        let drawn = self.sheet.as_ref().and_then(|sheet| sheet.show(x as f32, y as f32, wide, HIGH, scale, |paper| {
            paper.block(Frame::new(0.0, 0.0, wide, HIGH), 9.0, [0.12, 0.12, 0.12, 0.92], None);
            paper.text(words, Frame::new(0.0, (HIGH - 21.0) / 2.0, wide, 21.0), 15.0, MEDIUM, WHITE, true);
        }));
        if drawn.is_some() {
            self.until = after(seconds * 1000);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::{tests::idle, win::displays_panel::Panel};

    /// 没有桌面、没有显示器、没有声卡也不能崩；不改任何东西，不压暗，不听键盘。
    #[test]
    fn looking_around_never_fails() {
        line::com();
        for screen in screens::all() {
            assert!(!screen.key.is_empty() && !screen.name.is_empty() && screen.scale() > 0.0);
        }
        _ = speaker();
        assert!(Panel::open().map(|panel| panel.levels()).unwrap_or_default().iter().all(|one| (0.0..=1.0).contains(&one.1)));
    }
    #[test]
    fn says_what_is_wrong() {
        let no = |data: Value| set(&data, &idle()).unwrap_err().0;
        assert_eq!([no(json!({ "light": 1 })), no(json!({ "key": "x" }))], ["failed:key", "failed:displays.values"]);
        assert_eq!(no(json!({ "key": "nothing like this", "light": 1 })), "gone:display");
        assert_eq!(open(&json!({}), &idle()), Err(Trouble("failed:note".into())));
        assert!(list(&Value::Null, &idle()).unwrap().is_array());
    }
    #[test]
    fn opens_and_leaves_without_a_trace() {
        let (_kept, base) = crate::tests::scratch("displays");
        let work = idle();
        work.stop();
        assert_eq!(open(&json!({ "note": base.join("changed/a.dim"), "home": "a" }), &work), Ok(Value::Null));
        assert!(!base.join("changed").exists());
    }
}
