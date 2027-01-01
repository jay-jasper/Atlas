//! 按住 Alt 按 Tab 换窗口，代替系统自己的；`cmd` 是按住 Windows 键。对应 `app/senses/Switcher.swift`、`SwitcherBoard.swift`。
//! 整块由 Atlas 画、由 Atlas 判断（`switcher_rules.rs`）：窗口的标题、小图、打了什么字都不告诉工具，也不写日志。
//!
//! 两条线：一条只装钩子，当场决定吃不吃这个键；一条列窗口、画面板。小图是系统直接画上去的活的，我们拿不到里面的内容。
//! 管理员身份的窗口在最前面时钩子收不到键，那时出来的是系统自己的。这个程序没了，系统的马上就回来，没有要还原的。

use std::{
    cell::{Cell, RefCell},
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    rc::Rc,
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

use base64::Engine;
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HLOCAL, HWND, LPARAM, LRESULT, LocalFree, RECT, WPARAM},
        Graphics::{Dwm::*, Gdi::ValidateRect},
        Security::Cryptography::*,
        UI::WindowsAndMessaging::*,
    },
    core::w,
};

use super::{
    Job,
    front::{self, Screen, app_of, lock, window},
    keys::chinese,
    keys_rules::{ALT, Layout, SHIFT, WIN, code_of, modifier},
    line::{self, Bell, KeyEvent, Real},
    paint::{BOLD, Canvas, Color, MEDIUM, Paper, Sheet, WHITE, wide},
    panes, stays,
    switcher_rules::{Box as Frame, *},
};
use crate::{Done, Trouble, Work};

// 收键

enum Heard {
    Hit(Hit),
    Released,
    /// 没切过去的是哪个应用。
    Refused(String),
}
/// 正开着，或者正在列。开着时别的键都收下。
static OPEN: AtomicBool = AtomicBool::new(false);
static HOLD: AtomicU8 = AtomicU8::new(ALT);
/// 全屏时把键让给它们的应用。
static YIELD: Mutex<Vec<String>> = Mutex::new(vec![]);
/// 画面板的那条线。
static BELL: Bell = Bell::new();
static EAR: Bell = Bell::new();

/// 名单里的应用正全屏着，键就归它，里面的系统自己换窗口。
fn gives() -> bool {
    let app = front::front();
    lock(&YIELD).contains(&app.id) && {
        // SAFETY: 没有参数
        let front = front::bounds(unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() });
        fills(front, &front::screens().iter().map(|screen| screen.whole).collect::<Vec<_>>())
    }
}
/// 返回吃不吃。`eaten` 是按下时吃掉、还没松开的。
fn heard(event: &KeyEvent, eaten: &mut HashSet<u16>, to: &mpsc::Sender<Heard>) -> bool {
    let (vk, hold) = (event.key.vk, HOLD.load(Ordering::Acquire));
    let send = |what| {
        _ = to.send(what);
        BELL.ring();
    };
    if !event.down {
        // 左右两个都松开才算。松开照样给应用，不然它以为一直按着
        let sides: [u16; 2] = if hold == WIN { [0x5B, 0x5C] } else { [0xA4, 0xA5] };
        if sides.contains(&vk) && OPEN.load(Ordering::Acquire) && !sides.iter().any(|side| *side != vk && line::down(windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY(*side))) {
            send(Heard::Released);
        }
        return eaten.remove(&vk);
    }
    if modifier(vk).is_some() {
        return false;
    }
    let same = code_of(event.key) == Some(50); // Alt+` 只看这个应用的
    let open = OPEN.load(Ordering::Acquire);
    if (vk == 0x09 || same) && event.mods & !SHIFT == hold {
        if !open {
            if gives() {
                return false;
            }
            OPEN.store(true, Ordering::Release);
            // 上次漏听了松开的，不算还按着
            eaten.clear();
            // 不垫一下，松开 Alt 会打开菜单，松开 Windows 键会打开开始菜单
            line::blank();
        }
        eaten.insert(vk);
        send(Heard::Hit(Hit::Tab { back: event.mods & SHIFT != 0, same }));
        return true;
    }
    if !open {
        return false;
    }
    // 按住不放会一直来，不能一口气关掉好几个
    let again = !eaten.insert(vk);
    let hit = match vk {
        0x1B => Some(Hit::Esc),
        0x08 => Some(Hit::Erase),
        0x25 => Some(Hit::Turn(Way::Left)),
        0x26 => Some(Hit::Turn(Way::Up)),
        0x27 => Some(Hit::Turn(Way::Right)),
        0x28 => Some(Hit::Turn(Way::Down)),
        0x0D | 0x20 => Some(Hit::Go),
        _ if again => None,
        _ => Real::now().text(event.key).filter(|c| c.is_alphanumeric() || "/-._".contains(*c)).map(Hit::Type),
    };
    hit.into_iter().for_each(|hit| send(Heard::Hit(hit)));
    true
}
/// 只装钩子的那条线。放掉就摘下来。
struct Ear(Option<thread::JoinHandle<()>>, std::sync::Arc<AtomicBool>);
impl Ear {
    fn new(to: mpsc::Sender<Heard>) -> Option<Ear> {
        let over = std::sync::Arc::new(AtomicBool::new(false));
        let (stop, (ready, wait)) = (over.clone(), mpsc::channel());
        let line = thread::Builder::new().name("tab".into()).spawn(move || {
            line::aware();
            EAR.here();
            let eaten = RefCell::new(HashSet::new());
            let on = line::keys(Some(Rc::new(move |event: &KeyEvent| eaten.try_borrow_mut().is_ok_and(|mut eaten| heard(event, &mut eaten, &to)))));
            _ = ready.send(on);
            let mut checked = Instant::now();
            line::pump(|| {
                if checked.elapsed() > Duration::from_secs(3) {
                    checked = Instant::now();
                    line::check();
                }
                (!stop.load(Ordering::Acquire)).then_some(3000)
            });
            line::keys(None);
        });
        let ear = Ear(line.ok(), over);
        (wait.recv() == Ok(true)).then_some(ear)
    }
}
impl Drop for Ear {
    fn drop(&mut self) {
        self.1.store(true, Ordering::Release);
        EAR.ring();
        _ = self.0.take().map(thread::JoinHandle::join);
        OPEN.store(false, Ordering::Release);
    }
}

// 画

struct Skin {
    panel: Color,
    text: Color,
    sub: Color,
    selected: Color,
    accent: Color,
}
impl Skin {
    /// 没给的跟系统一样。
    fn of(given: &Value) -> Skin {
        let personal = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
        let dark = given["dark"].as_bool().unwrap_or_else(|| personal.is_ok_and(|key| key.get_value::<u32, _>("AppsUseLightTheme").is_ok_and(|light| light == 0)));
        let one = |name: &str, dark_one: u32, light: u32| color(&given[name]).unwrap_or_else(|| (if dark { dark_one } else { light }).to_be_bytes().map(|part| f32::from(part) / 255.0));
        // 小图要盖在不透明的底上
        let mut panel = one("panel", 0x2020_20FF, 0xF6F6_F6FF);
        panel[3] = 1.0;
        Skin { panel, text: one("text", 0xF5F5_F5FF, 0x1D1D_1FFF), sub: one("sub", 0xB0B0_B0FF, 0x5C5C_61FF), selected: one("selected", 0xFFFF_FF24, 0x0000_0018), accent: one("accent", 0x4CC2_FFFF, 0x0067_C0FF) }
    }
}
thread_local! {
    /// 鼠标在面板上做了什么：消息、位置（像素）、滚轮转了多少。
    static POINTED: RefCell<Vec<(u32, f32, f32, i32)>> = const { RefCell::new(vec![]) };
    /// 系统要重画。
    static STALE: Cell<bool> = const { Cell::new(false) };
}
unsafe extern "system" fn on_panel(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match message {
        WM_MOUSEMOVE | WM_LBUTTONUP | WM_MBUTTONUP | WM_MOUSEWHEEL => {
            let part = |by: usize| f32::from((l.0 >> by) as i16);
            POINTED.with_borrow_mut(|all| all.push((message, part(0), part(16), ((w.0 >> 16) as i16).into())));
            LRESULT(0)
        }
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        WM_PAINT => {
            // SAFETY: 说一声画好了，不然系统一直来要；真的画在外面
            _ = unsafe { ValidateRect(Some(window), None) };
            STALE.set(true);
            LRESULT(0)
        }
        WM_ERASEBKGND => LRESULT(1),
        // SAFETY: 别的原样交给系统
        _ => unsafe { DefWindowProcW(window, message, w, l) },
    }
}
/// 面板的窗口，和它上面活的小图。
struct Panel {
    window: HWND,
    canvas: Option<Canvas>,
    /// 关闭的叉要盖在小图上面，小图又总在窗口最上面，所以叉另外一层。
    cross: Option<Sheet>,
    /// 0 是登记不上的。
    shots: HashMap<u32, isize>,
}
impl Drop for Panel {
    fn drop(&mut self) {
        self.clear();
        self.canvas = None;
        // SAFETY: 自己建的，只删一次；画布先放掉了
        _ = unsafe { DestroyWindow(self.window) };
    }
}
/// 正文、名字、图标在卡片里的位置，照 Mac 那边。
struct Look<'a> {
    paper: &'a Paper,
    skin: &'a Skin,
    chinese: bool,
    screen: Frame,
}
impl Panel {
    fn new() -> Option<Panel> {
        let class = WNDCLASSW { style: CS_DROPSHADOW, lpfnWndProc: Some(on_panel), hCursor: line::arrow(), lpszClassName: w!("AtlasSwitcher"), ..Default::default() };
        // SAFETY: 回调是静态的函数；登记第二遍只是答失败。圆角只有 11 有，10 上不成就是直角
        unsafe {
            RegisterClassW(&class);
            let window = CreateWindowExW(WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW, class.lpszClassName, w!(""), WS_POPUP, 0, 0, 1, 1, None, None, None, None).ok()?;
            let round = DWMWCP_ROUND;
            _ = DwmSetWindowAttribute(window, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw const round).cast(), size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32);
            Some(Panel { window, canvas: None, cross: None, shots: HashMap::new() })
        }
    }
    /// 小图都不留着。
    fn clear(&mut self) {
        // SAFETY: 自己登记的，只去掉一次
        self.shots.drain().filter(|one| one.1 != 0).for_each(|(_, shot)| _ = unsafe { DwmUnregisterThumbnail(shot) });
    }
    fn hide(&mut self) {
        self.clear();
        _ = self.cross.as_ref().map(Sheet::hide);
        // SAFETY: 窗口还在
        _ = unsafe { ShowWindow(self.window, SW_HIDE) };
    }
    /// 登记一张小图，返回它和原来多大。收着的窗口系统没有画面。
    fn shot(&mut self, one: &Pane) -> Option<(isize, (f32, f32))> {
        if one.spot == Spot::Minimized {
            return None;
        }
        // SAFETY: 两个都是最外层的窗口；不成就是 0
        let shot = *self.shots.entry(one.id).or_insert_with(|| unsafe { DwmRegisterThumbnail(self.window, window(one.id)) }.unwrap_or(0));
        if shot == 0 {
            return None;
        }
        // SAFETY: 还登记着
        let size = unsafe { DwmQueryThumbnailSourceSize(shot) }.ok()?;
        (size.cx > 1 && size.cy > 1).then_some((shot, (size.cx as f32, size.cy as f32)))
    }
    fn draw(&mut self, switch: &Switch, screen: &Screen, skin: &Skin) {
        let Some(board) = &switch.board else { return };
        let scale = screen.scale;
        let (w, h) = ((board.plan.size.0 * scale).round(), (board.plan.size.1 * scale).round());
        let (x, y) = (screen.area.x + (screen.area.w - w) / 2.0, screen.area.y + (screen.area.h - h) / 2.0);
        // SAFETY: 窗口还在；不抢焦点
        unsafe {
            _ = SetWindowPos(self.window, Some(HWND_TOPMOST), x as i32, y as i32, w as i32, h as i32, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        // 活的小图：一列字时只要选中的那张，要大的
        let wanted: Vec<(usize, Frame)> = match board.plan.tier {
            Tier::List => vec![(switch.chosen, board.preview())].into_iter().map(|(n, at)| (n, Frame { h: at.h - 52.0, ..at })).collect(),
            _ => (0..switch.list.len()).filter(|n| board.seen(*n)).filter_map(|n| Some((n, board.picture(n)?))).collect(),
        };
        let mut live = HashSet::new();
        let mut used = HashSet::new();
        for (n, at) in wanted {
            let Some(one) = switch.list.get(n) else { continue };
            let Some((shot, size)) = self.shot(one) else { continue };
            let Some((to, from)) = crop(at.fit(size.0 / scale, size.1 / scale, 1.0), board.view(), size) else { continue };
            let rect = |b: Frame, by: f32| RECT { left: (b.x * by).round() as i32, top: (b.y * by).round() as i32, right: (b.right() * by).round() as i32, bottom: (b.bottom() * by).round() as i32 };
            let about = DWM_THUMBNAIL_PROPERTIES { dwFlags: DWM_TNP_RECTDESTINATION | DWM_TNP_RECTSOURCE | DWM_TNP_VISIBLE | DWM_TNP_OPACITY, rcDestination: rect(to, scale), rcSource: rect(from, 1.0), opacity: 255, fVisible: true.into(), fSourceClientAreaOnly: false.into() };
            // SAFETY: 还登记着
            if unsafe { DwmUpdateThumbnailProperties(shot, &about) }.is_ok() {
                live.insert(n);
                used.insert(one.id);
            }
        }
        // 滚出去的、关掉的
        let gone: Vec<u32> = self.shots.keys().filter(|id| !used.contains(id)).copied().collect();
        for shot in gone.iter().filter_map(|id| self.shots.remove(id)).filter(|shot| *shot != 0) {
            // SAFETY: 自己登记的，只去掉一次
            _ = unsafe { DwmUnregisterThumbnail(shot) };
        }
        for _ in 0..2 {
            if self.canvas.is_none() {
                self.canvas = Canvas::new(self.window, w as u32, h as u32);
            }
            let Some(canvas) = &self.canvas else { break };
            if canvas.draw(w as u32, h as u32, scale, skin.panel, |paper| Look { paper, skin, chinese: switch.chinese, screen: screen.whole }.all(switch, board, &live)) {
                break;
            }
            // 显卡重来了，换一张再画一遍
            self.canvas = None;
        }
        // 一列字时叉不在小图上，直接画在面板里
        let spot = (board.plan.tier != Tier::List && switch.closable(switch.chosen)).then(|| board.cross(switch.chosen));
        match spot {
            Some(at) => {
                self.cross = self.cross.take().or_else(Sheet::new);
                _ = self.cross.as_ref().and_then(|cross| cross.show(x + at.x * scale, y + at.y * scale, at.w, at.h, scale, |paper| draw_cross(paper, Frame::new(0.0, 0.0, at.w, at.h))));
            }
            None => _ = self.cross.as_ref().map(Sheet::hide),
        }
    }
}
fn draw_cross(paper: &Paper, at: Frame) {
    let (x, y) = (at.x + at.w / 2.0, at.y + at.h / 2.0);
    paper.dot(x, y, at.w / 2.0, [0.0, 0.0, 0.0, 0.66]);
    paper.sign('\u{E711}', x, y, 9.0, WHITE);
}
impl Look<'_> {
    fn say(&self, zh: &'static str, en: &'static str) -> &'static str {
        if self.chinese { zh } else { en }
    }
    /// 它在哪、什么状态，用小图标说。
    fn mark(&self, one: &Pane) -> Option<(char, &'static str)> {
        match one.spot {
            Spot::Minimized => Some(('\u{E921}', self.say("已最小化", "Minimized"))),
            Spot::Away => Some(('\u{E7C4}', self.say("在其他桌面", "On another desktop"))),
            Spot::Here => (!self.screen.meets(one.frame)).then(|| ('\u{E7F4}', self.say("在另一个屏幕", "On another display"))),
        }
    }
    fn icon(&self, one: &Pane, at: Frame, faint: f32) {
        // 大图小图都从一张 64 的缩，取一次就够
        if let Some(image) = panes::icon(&one.app, &app_of(window(one.id)).path, 64) {
            self.paper.picture(&one.app, &image, at, faint);
        }
    }
    fn middle(&self, one: &Pane, at: Frame, side: f32) {
        self.icon(one, Frame::new(at.x + (at.w - side) / 2.0, at.y + (at.h - side) / 2.0, side, side), if one.spot == Spot::Minimized { 0.6 } else { 1.0 });
    }
    fn title(one: &Pane) -> &str {
        if one.title.is_empty() { &one.name } else { &one.title }
    }
    fn chosen(&self, at: Frame, round: f32) {
        self.paper.block(at.inset(1.0), round, self.skin.selected, None);
        self.paper.block(at.inset(1.0), round, self.skin.accent, Some(2.0));
    }
    fn all(&self, switch: &Switch, board: &Board, live: &HashSet<usize>) {
        let (view, list) = (board.view(), board.plan.tier == Tier::List);
        // 滚着的时候不盖住下面那行字
        self.paper.within(Frame { y: view.y - 3.0, h: view.h + 6.0, ..view }, || {
            for n in (0..switch.list.len()).filter(|n| board.seen(*n)) {
                if list { self.line(switch, board, n) } else { self.card(switch, board, n, live.contains(&n)) }
            }
            for (y, n) in board.heads.iter().map(|(y, n)| (board.head(*y), *n)).filter(|(y, _)| y + HEAD > view.y && *y < view.bottom()) {
                self.icon(&switch.list[n], Frame::new(PAD + 8.0, y + 6.0, 16.0, 16.0), 1.0);
                self.paper.text(&switch.list[n].name, Frame::new(PAD + 32.0, y + 6.0, LIST - 40.0, 17.0), 11.5, BOLD, self.skin.sub, false);
            }
            if list && let Some(one) = switch.list.get(switch.chosen) {
                self.preview(one, board.preview(), live.contains(&switch.chosen));
            }
            if let Some(bar) = board.bar() {
                let [r, g, b, _] = self.skin.sub;
                self.paper.block(bar, 1.5, [r, g, b, 0.5], None);
            }
        });
        self.paper.text(&switch.note(), Frame::new(PAD, board.plan.size.1 - 33.0, view.w - PAD * 2.0, 20.0), 12.5, MEDIUM, self.skin.sub, true);
    }
    fn card(&self, switch: &Switch, board: &Board, n: usize, live: bool) {
        let (one, at, small) = (&switch.list[n], board.cell(n), board.plan.tier == Tier::Small);
        if n == switch.chosen {
            self.chosen(at, 10.0);
        }
        if let Some(area) = board.picture(n).filter(|_| !live) {
            self.middle(one, area, if small { 44.0 } else { 64.0 });
        }
        let (side, foot, icon) = if small { (8.0, 36.0, 15.0) } else { (10.0, 46.0, 18.0) };
        let (y, under) = (at.bottom() - foot + 5.0, switch.under(one));
        let down = if under.is_empty() { 1.0 } else if small { 7.0 } else { 8.0 };
        self.icon(one, Frame::new(at.x + side, y + down, icon, icon), 1.0);
        let mut right = at.right() - side;
        if let Some((sign, _)) = self.mark(one) {
            self.paper.sign(sign, right - 6.0, y + if small { 8.0 } else { 9.0 }, if small { 9.0 } else { 10.0 }, self.skin.sub);
            right -= 16.0;
        }
        let left = at.x + side + icon + 6.0;
        self.paper.text(Self::title(one), Frame::new(left, y - 1.0, right - left, 19.0), if small { 11.5 } else { 12.5 }, MEDIUM, self.skin.text, false);
        if !under.is_empty() {
            self.paper.text(&under, Frame::new(left, y + if small { 13.0 } else { 15.0 }, at.right() - side - left, 17.0), if small { 10.0 } else { 11.0 }, 400, self.skin.sub, false);
        }
    }
    fn line(&self, switch: &Switch, board: &Board, n: usize) {
        let (one, at) = (&switch.list[n], board.cell(n));
        if n == switch.chosen {
            self.chosen(at, 7.0);
        }
        let closable = switch.closable(n);
        let mut right = at.right() - if closable { 32.0 } else { 10.0 };
        if let Some((sign, _)) = self.mark(one) {
            self.paper.sign(sign, right - 6.0, at.y + at.h / 2.0, 10.0, self.skin.sub);
            right -= 16.0;
        }
        // 上面那行已经是应用的名字
        self.paper.text(Self::title(one), Frame::new(at.x + 32.0, at.y + 5.0, right - at.x - 32.0, 19.0), 12.5, 400, self.skin.text, false);
        if closable {
            draw_cross(self.paper, board.cross(n));
        }
    }
    fn preview(&self, one: &Pane, at: Frame, live: bool) {
        if !live {
            self.middle(one, Frame { h: at.h - 52.0, ..at }, 96.0);
        }
        self.paper.text(Self::title(one), Frame::new(at.x, at.bottom() - 43.0, at.w, 21.0), 14.0, BOLD, self.skin.text, true);
        let name = (!one.title.is_empty()).then_some(one.name.as_str());
        let about: Vec<&str> = name.into_iter().chain(self.mark(one).map(|mark| mark.1)).collect();
        self.paper.text(&about.join(self.say("，", ", ")), Frame::new(at.x, at.bottom() - 22.0, at.w, 18.0), 12.0, 400, self.skin.sub, true);
    }
}

// 记得上次选了谁

/// 存在硬盘上的由系统按这个用户加密，再加上 Atlas 给的密钥；没给就只记在内存里。
struct Kept {
    file: PathBuf,
    key: Vec<u8>,
}
impl Kept {
    fn of(data: &Value) -> Option<Kept> {
        let key = base64::engine::general_purpose::STANDARD.decode(data["lock"].as_str()?).ok().filter(|key| key.len() == 32)?;
        Some(Kept { file: PathBuf::from(data["home"].as_str()?).join("habits.json"), key })
    }
    fn turn(&self, given: &[u8], lock: bool) -> Option<Vec<u8>> {
        let blob = |of: &[u8]| CRYPT_INTEGER_BLOB { cbData: of.len() as u32, pbData: of.as_ptr().cast_mut() };
        let mut out = CRYPT_INTEGER_BLOB::default();
        // SAFETY: 给进去的只读；拿到的抄一份就还给系统
        unsafe {
            let (from, key) = (blob(given), blob(&self.key));
            if lock { CryptProtectData(&from, None, Some(&key), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) } else { CryptUnprotectData(&from, None, Some(&key), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.ok()?;
            let made = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            LocalFree(Some(HLOCAL(out.pbData.cast())));
            Some(made)
        }
    }
    fn read(&self) -> Vec<[String; 2]> {
        let Ok(locked) = fs::read(&self.file) else { return vec![] };
        let known = self.turn(&locked, false).and_then(|plain| serde_json::from_slice(&plain).ok());
        if known.is_none() {
            // 打不开的留着没用
            _ = fs::remove_file(&self.file);
        }
        known.unwrap_or_default()
    }
    fn write(&self, all: &[[String; 2]]) -> Option<()> {
        let locked = self.turn(&serde_json::to_vec(all).ok()?, true)?;
        let draft = self.file.with_extension("new");
        fs::write(&draft, locked).ok()?;
        fs::rename(draft, &self.file).ok()
    }
}

// 整个开着

struct Desk {
    switch: Switch,
    panel: Panel,
    skin: Skin,
    kept: Option<Kept>,
    /// 面板在哪块屏上，和按 Tab 时最前面的是谁。
    screen: Option<Screen>,
    front: u32,
    to: mpsc::Sender<Heard>,
}
impl Desk {
    fn set(&mut self, new: &Value) {
        self.switch.set(new);
        let options = self.switch.options();
        self.skin = Skin::of(&options["skin"]);
        HOLD.store(if options["key"] == "cmd" { WIN } else { ALT }, Ordering::Release);
        *lock(&YIELD) = options["yield"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
    }
    fn perform(&mut self, acts: Vec<Do>) {
        for act in acts {
            match act {
                Do::List => {
                    self.screen = front::screen_here();
                    let room = self.screen.map_or((1280.0, 700.0), |s| (s.area.w / s.scale, s.area.h / s.scale));
                    let options = self.switch.options();
                    let panes = panes::listed(&options["ignore"], options["away"] != false);
                    let more = self.switch.arrived(panes, self.front, room, line::now());
                    self.perform(more);
                }
                Do::Draw => {
                    if let Some(screen) = &self.screen {
                        self.panel.draw(&self.switch, screen, &self.skin);
                    }
                }
                Do::Hide => self.panel.hide(),
                Do::Go(one) => {
                    let to = self.to.clone();
                    // 等它到最前面要一会儿，不占着这条线
                    thread::spawn(move || {
                        line::aware();
                        if !panes::go(one.id) {
                            _ = to.send(Heard::Refused(one.name));
                            BELL.ring();
                        }
                    });
                }
                Do::Close(id) => _ = panes::close(id),
                Do::Minimize(id) => panes::minimize(id),
                Do::HideApp(pid) => self.each(pid, panes::minimize),
                Do::Quit(pid) => self.each(pid, |id| _ = panes::close(id)),
                Do::Learn(all) => _ = self.kept.as_ref().and_then(|kept| kept.write(&all)),
            }
        }
    }
    /// 这个应用的每个窗口，用户不让列的桌面上的也算。
    fn each(&self, pid: u32, f: impl Fn(u32)) {
        panes::listed(&Value::Null, true).iter().filter(|one| one.pid == pid).for_each(|one| f(one.id));
    }
}
/// 切不过去时说一声，几秒后自己走。
fn refuse(sheet: &Sheet, name: &str, chinese: bool) -> Option<()> {
    let text = if chinese { format!("系统不允许 Atlas 切换到 {name}") } else { format!("Windows didn’t let Atlas switch to {name}") };
    let screen = front::screen_here()?;
    let (w, h, s) = ((wide(&text, 14.0, MEDIUM) + 40.0).min(460.0), 46.0, screen.scale);
    sheet.show(screen.area.x + (screen.area.w - w * s) / 2.0, screen.area.y + (screen.area.h - h * s) / 2.0, w, h, s, |paper| {
        paper.block(Frame::new(0.0, 0.0, w, h), 14.0, [0.1, 0.1, 0.1, 0.92], None);
        paper.text(&text, Frame::new(20.0, 13.0, w - 40.0, 21.0), 14.0, MEDIUM, WHITE, true);
    })
}

/// 键只有一份，所以同时只有一份，后来的换掉先来的。
fn open(data: &Value, work: &Work) -> Done {
    static NOW: AtomicU64 = AtomicU64::new(0);
    static TURN: Mutex<()> = Mutex::new(());
    NOW.store(work.id, Ordering::Release);
    BELL.ring();
    // 等先来的收拾好
    let _turn = lock(&TURN);
    line::aware();
    BELL.here();
    let (to, from) = mpsc::channel();
    let kept = Kept::of(data);
    let mut switch = Switch::default();
    (switch.chinese, switch.habits) = (chinese(data), kept.as_ref().map(Kept::read).unwrap_or_default());
    let panel = Panel::new().ok_or_else(|| Trouble("unsupported:".into()))?;
    let mut desk = Desk { switch, panel, skin: Skin::of(&Value::Null), kept, screen: None, front: 0, to: to.clone() };
    desk.set(&data["now"]);
    let _ear = Ear::new(to).ok_or_else(|| Trouble("failed:hook".into()))?;
    work.say(json!({ "access": true }));
    // 名字和图标第一次要读文件，先在后面备好，第一次按 Tab 就不慢
    thread::spawn(|| {
        line::aware();
        panes::listed(&Value::Null, true).iter().for_each(|one| _ = panes::icon(&one.app, &app_of(window(one.id)).path, 64));
    });
    let mut said: Option<(Sheet, Instant)> = None;
    let mut end = Ok(Value::Null);
    line::pump(|| {
        if work.stopped() {
            return None;
        }
        if NOW.load(Ordering::Acquire) != work.id {
            end = Err(Trouble("failed:replaced".into()));
            return None;
        }
        for next in work.told() {
            let acts = desk.switch.cancel(line::now());
            desk.perform(acts);
            desk.set(&next);
        }
        let now = line::now();
        for one in from.try_iter() {
            let acts = match one {
                Heard::Hit(hit) => {
                    if desk.switch.idle() {
                        desk.front = front::front().pid;
                    }
                    desk.switch.hit(hit, desk.front, now)
                }
                Heard::Released => desk.switch.released(now),
                Heard::Refused(name) => {
                    said = Sheet::new().map(|sheet| (sheet, Instant::now()));
                    said.as_ref().and_then(|(sheet, _)| refuse(sheet, &name, desk.switch.chinese));
                    vec![]
                }
            };
            desk.perform(acts);
        }
        if desk.switch.shown() {
            let scale = desk.screen.map_or(1.0, |screen| screen.scale);
            for (message, x, y, turned) in POINTED.take() {
                let (x, y) = (x / scale, y / scale);
                let acts = match message {
                    WM_MOUSEMOVE => desk.switch.pointed(x, y),
                    WM_MOUSEWHEEL => desk.switch.wheeled(-(turned.signum() as isize)),
                    _ => desk.switch.clicked(x, y, message == WM_MBUTTONUP, now),
                };
                desk.perform(acts);
            }
            if STALE.take() && desk.switch.shown() {
                desk.perform(vec![Do::Draw]);
            }
        } else {
            POINTED.take();
        }
        if !desk.switch.idle() {
            let holding = line::mods() & HOLD.load(Ordering::Acquire) != 0;
            let acts = desk.switch.tick(holding, now);
            desk.perform(acts);
        }
        OPEN.store(!desk.switch.idle(), Ordering::Release);
        said = said.take().filter(|(_, since)| since.elapsed() < Duration::from_secs(5));
        Some(if desk.switch.idle() { 100 } else { 15 })
    });
    end
}
pub const JOBS: &[Job] = &[stays("windows.switcher", open)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn habits_are_locked_on_disk() {
        let (_kept, base) = crate::tests::scratch("habits");
        let key = |n: u8| base64::engine::general_purpose::STANDARD.encode([n; 32]);
        let open = |n: u8| Kept::of(&json!({ "home": base, "lock": key(n) })).unwrap();
        let all = vec![["bwl".to_owned(), "notes.exe".to_owned()]];
        open(7).write(&all).unwrap();
        assert_eq!(open(7).read(), all);
        let locked = fs::read(base.join("habits.json")).unwrap();
        assert!(!locked.windows(3).any(|part| part == b"bwl") && !locked.windows(5).any(|part| part == b"notes"), "硬盘上看不到");
        assert!(open(8).read().is_empty() && !base.join("habits.json").exists(), "换了密钥就打不开，删掉");
        assert!(Kept::of(&json!({ "home": base })).is_none(), "没有密钥只记在内存里");
    }
    /// 只看判断，不装钩子、不开面板、不发按键。
    #[test]
    fn keys_pass_while_nothing_is_open() {
        use super::super::keys_rules::place;
        let (to, from) = mpsc::channel();
        let mut eaten = HashSet::new();
        let press = |code: u16, mods: u8, down: bool| KeyEvent { key: place(code).unwrap(), down, hand: true, ghost: false, mods, at: 1.0 };
        assert!(!heard(&press(48, 0, true), &mut eaten, &to), "单按 Tab");
        assert!(!heard(&press(48, ALT | WIN, true), &mut eaten, &to));
        assert!(!heard(&press(0, ALT, true), &mut eaten, &to) && !heard(&press(0, ALT, false), &mut eaten, &to));
        assert!(from.try_recv().is_err() && eaten.is_empty());
    }
    #[test]
    fn colors_fall_back_to_the_system() {
        let skin = Skin::of(&json!({ "panel": "#10203080", "dark": true }));
        assert_eq!((skin.panel[3], skin.text), (1.0, color(&json!("#f5f5f5")).unwrap()));
    }
}
