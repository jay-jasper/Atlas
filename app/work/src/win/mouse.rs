//! 听鼠标：中键和侧键做什么、滤连点、滚轮、指针速度。要哪样才听哪样。对应 `app/senses/Mousing.swift`、`Rolling.swift`。
//! 判断在 `mouse_rules.rs`，指针在 `pointer.rs`。
//!
//! 钩子不说是哪只鼠标发的，Raw Input 说了却来得晚，所以按“上一次在动的是哪只”算。只接着一只时就是它，不用另外听。
//! 第 5 个以后的键 Windows 不发给程序，`learn` 等不到。

use std::{
    cell::{Cell, RefCell},
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Condvar, Mutex, Once, atomic::{AtomicU64, Ordering}, mpsc},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Devices::HumanInterfaceDevice::HidD_GetProductString,
        Foundation::{CloseHandle, HANDLE, HWND, LPARAM, LRESULT, POINT, WPARAM},
        Graphics::Dwm::DwmFlush,
        Storage::FileSystem::{CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING},
        UI::{Input::*, WindowsAndMessaging::*},
    },
    core::{HSTRING, w},
};

use super::{
    Job,
    front::{self, lock},
    keys::chinese,
    keys_rules::{ALT, CTRL, Key, Stroke, TYPING, WIN},
    line::{self, Bell, Escape, Mouse, MouseEvent, Real},
    mouse_rules::*,
    once,
    paint::Sheet,
    pointer, stays,
    switcher_rules::Box as Frame,
};
use crate::{Done, Trouble, Work};

// 接着哪几只

/// 一只普通鼠标。
struct Plugged {
    handle: isize,
    key: String,
}
fn devices() -> Vec<RAWINPUTDEVICELIST> {
    let size = size_of::<RAWINPUTDEVICELIST>() as u32;
    let mut count = 0;
    // SAFETY: 先问有几个，再给够地方；中间多插了一个就答失败，下次再看
    unsafe {
        GetRawInputDeviceList(None, &mut count, size);
        let mut all = vec![RAWINPUTDEVICELIST::default(); count as usize];
        let got = GetRawInputDeviceList(Some(all.as_mut_ptr()), &mut count, size);
        all.truncate(if got == u32::MAX { 0 } else { got as usize });
        all
    }
}
fn path_of(device: HANDLE) -> String {
    let mut count = 0;
    // SAFETY: 先问多长，再给够地方；长度按字算
    unsafe {
        GetRawInputDeviceInfoW(Some(device), RIDI_DEVICENAME, None, &mut count);
        let mut name = vec![0u16; count as usize + 1];
        GetRawInputDeviceInfoW(Some(device), RIDI_DEVICENAME, Some(name.as_mut_ptr().cast()), &mut count);
        String::from_utf16_lossy(&name[..name.iter().position(|c| *c == 0).unwrap_or(0)])
    }
}
/// 触控板的设备会同时说自己是鼠标，要去掉。
fn is_touchpad(device: HANDLE) -> bool {
    let mut about = RID_DEVICE_INFO { cbSize: size_of::<RID_DEVICE_INFO>() as u32, ..Default::default() };
    let mut size = about.cbSize;
    // SAFETY: 大小照实写了；`dwType` 说了是哪一种才读那一种
    unsafe {
        let got = GetRawInputDeviceInfoW(Some(device), RIDI_DEVICEINFO, Some((&raw mut about).cast()), &mut size);
        got != u32::MAX && about.dwType == RIM_TYPEHID && about.Anonymous.hid.usUsagePage == 0x0D && about.Anonymous.hid.usUsage == 0x05
    }
}
fn plugged() -> Vec<Plugged> {
    let all = devices();
    let pads: Vec<String> = all.iter().filter(|one| one.dwType == RIM_TYPEHID && is_touchpad(one.hDevice)).filter_map(|one| key_of(&path_of(one.hDevice))).collect();
    all.iter().filter(|one| one.dwType == RIM_TYPEMOUSE).filter_map(|one| Some(Plugged { handle: one.hDevice.0 as isize, key: key_of(&path_of(one.hDevice))? })).filter(|one| !pads.contains(&one.key)).collect()
}
/// 鼠标自己报的名字。
fn product(path: &str) -> Option<String> {
    let mut name = [0u16; 128];
    // SAFETY: 不要读写的权限，只问名字；用完就关
    let known = unsafe {
        let device = CreateFileW(&HSTRING::from(path), 0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None).ok()?;
        let known = HidD_GetProductString(device, name.as_mut_ptr().cast(), size_of_val(&name) as u32);
        _ = CloseHandle(device);
        known
    };
    let name = String::from_utf16_lossy(&name[..name.iter().position(|c| *c == 0).unwrap_or(0)]).trim().to_owned();
    (known && !name.is_empty()).then_some(name)
}
fn mice(data: &Value, _: &Work) -> Done {
    let plain = if chinese(data) { "鼠标" } else { "Mouse" };
    let mut all: BTreeMap<String, String> = BTreeMap::new();
    for one in plugged() {
        let name = product(&path_of(HANDLE(one.handle as *mut _)));
        let known = all.entry(one.key).or_insert_with(|| plain.into());
        if let Some(name) = name {
            *known = name;
        }
    }
    Ok(all.into_iter().map(|(key, name)| json!({ "key": key, "name": name })).collect())
}

// 正在动的是哪只

thread_local!(static MOVING: Cell<isize> = const { Cell::new(0) });
/// 听每只鼠标的动静，接着不止一只、又要分开对待时才开。放掉就不听了。
struct Ears(HWND);
impl Ears {
    fn new() -> Option<Ears> {
        unsafe extern "system" fn heard(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
            if message == WM_INPUT {
                let (mut head, mut size) = (RAWINPUTHEADER::default(), size_of::<RAWINPUTHEADER>() as u32);
                // SAFETY: 只读开头那一段，大小照实写了
                let got = unsafe { GetRawInputData(HRAWINPUT(l.0 as *mut _), RID_HEADER, Some((&raw mut head).cast()), &mut size, size_of::<RAWINPUTHEADER>() as u32) };
                // 别的程序发的没有设备
                if got != u32::MAX && !head.hDevice.is_invalid() {
                    MOVING.set(head.hDevice.0 as isize);
                }
            }
            // SAFETY: 原样交给系统
            unsafe { DefWindowProcW(window, message, w, l) }
        }
        let class = WNDCLASSW { lpfnWndProc: Some(heard), lpszClassName: w!("AtlasMice"), ..Default::default() };
        // SAFETY: 回调是静态的函数；只收消息的窗口，看不见
        unsafe {
            RegisterClassW(&class);
            let ears = Ears(CreateWindowExW(WINDOW_EX_STYLE(0), class.lpszClassName, w!(""), WINDOW_STYLE(0), 0, 0, 0, 0, Some(HWND_MESSAGE), None, None, None).ok()?);
            ears.ask(RIDEV_INPUTSINK, ears.0).then_some(ears)
        }
    }
    fn ask(&self, flags: RAWINPUTDEVICE_FLAGS, window: HWND) -> bool {
        // SAFETY: 大小照实写了
        unsafe { RegisterRawInputDevices(&[RAWINPUTDEVICE { usUsagePage: 1, usUsage: 2, dwFlags: flags, hwndTarget: window }], size_of::<RAWINPUTDEVICE>() as u32) }.is_ok()
    }
}
impl Drop for Ears {
    fn drop(&mut self) {
        self.ask(RIDEV_REMOVE, HWND::default());
        // SAFETY: 自己建的，只删一次
        _ = unsafe { DestroyWindow(self.0) };
        MOVING.set(0);
    }
}

// 滚

/// 补成连续的滚动，和自动滚动的起点。钩子只往里加，另一条线照屏幕刷新的节奏发出去。
struct Roll {
    glide: Option<Glide>,
    anchor: Option<(f64, f64)>,
}
static ROLL: (Mutex<Roll>, Condvar) = (Mutex::new(Roll { glide: None, anchor: None }), Condvar::new());
fn roll(change: impl FnOnce(&mut Roll)) {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| _ = thread::Builder::new().name("roll".into()).spawn(rolling));
    change(&mut lock(&ROLL.0));
    ROLL.1.notify_one();
}
fn busy(roll: &Roll) -> bool {
    roll.anchor.is_some() || roll.glide.as_ref().is_some_and(Glide::busy)
}
fn rolling() {
    line::aware();
    let mut part = [0.0; 2];
    loop {
        drop(ROLL.1.wait_while(lock(&ROLL.0), |roll| !busy(roll)));
        let mut last = Instant::now();
        loop {
            // SAFETY: 等下一次刷新。不行就自己等一会儿，免得空转
            if unsafe { DwmFlush() }.is_err() || last.elapsed() < Duration::from_millis(2) {
                thread::sleep(Duration::from_millis(8));
            }
            // 卡了一下也不会突然跳很远
            let passed = last.elapsed().as_secs_f64().min(0.1);
            last = Instant::now();
            let mut now = lock(&ROLL.0);
            if !busy(&now) {
                part = [0.0; 2];
                break;
            }
            let mut by = now.glide.as_mut().map_or([0; 2], |glide| glide.step(passed));
            if let Some(from) = now.anchor {
                let (x, y) = line::pointer();
                by[0] += whole(&mut part[0], wheel_of(pace(f64::from(x) - from.0) * passed));
                // 往下推，页面往下走，系统的滚轮是负的
                by[1] -= whole(&mut part[1], wheel_of(pace(f64::from(y) - from.1) * passed));
            }
            drop(now);
            (0..2).for_each(|axis| line::wheel(axis, by[axis]));
        }
    }
}
/// 那个点上是什么，一层层往外。别的应用可能很久才回答，不能在钩子里问。
fn kinds(x: f64, y: f64) -> Vec<i32> {
    line::aware();
    let mut out = vec![];
    // SAFETY: 这条线已经说过要用系统组件
    unsafe {
        let Some(ask) = front::automation() else { return out };
        let (Ok(mut one), Ok(walker)) = (ask.ElementFromPoint(POINT { x: x as i32, y: y as i32 }), ask.ControlViewWalker()) else { return out };
        while out.len() < 12 {
            let Ok(kind) = one.CurrentControlType() else { break };
            out.push(kind.0);
            let Ok(next) = walker.GetParentElement(&one) else { break };
            one = next;
        }
    }
    out
}

// 整个鼠标

struct Desk {
    work: Work,
    wants: Value,
    bounce: Bounce,
    plans: HashMap<u32, Plan>,
    /// 按住能拖的那个键：从哪开始，做过没有。没拖就是点了一下。
    held: Option<(i32, i32, bool)>,
    roam: Roam,
    /// 点一下停掉了滚动，那个键松开也不给应用。
    ending: Option<u32>,
    mice: Vec<Plugged>,
    asked: mpsc::Sender<bool>,
}
/// 等着回答的那条线。
static BELL: Bell = Bell::new();

impl Desk {
    fn does(&self, button: u32) -> &Value {
        &self.wants["buttons"][button.to_string()]
    }
    /// 要不要听按键、滚轮。
    fn hears(&self) -> bool {
        self.wants["wheel"].is_object() || self.bounce.gap > 0.0 || self.wants["buttons"].as_object().is_some_and(|all| all.values().any(|does| *does != "none"))
    }
    /// 要分开对待每只鼠标的。
    fn splits(&self) -> bool {
        let some = |of: &Value| of.as_object().is_some_and(|all| !all.is_empty());
        some(&self.wants["speeds"]) || some(&self.wants["wheel"]["natural"])
    }
    /// 正在动的那只。
    fn mouse(&self) -> Option<&str> {
        let moving = MOVING.get();
        let one = if self.mice.iter().all(|one| one.key == self.mice[0].key) { self.mice.first() } else { self.mice.iter().find(|one| one.handle == moving) };
        one.map(|one| one.key.as_str())
    }
    fn set(&mut self, new: &Value) {
        for (name, value) in new.as_object().into_iter().flatten().filter(|(name, _)| *name != "now") {
            self.wants[name] = value.clone();
        }
        let gap = self.wants["bounce"].as_f64().unwrap_or(0.0).clamp(0.0, 300.0) / 1000.0;
        if gap != self.bounce.gap {
            self.bounce = Bounce::new(gap);
        }
        if !self.wants["buttons"].as_object().is_some_and(|all| all.values().any(|does| *does == "auto")) {
            self.stop();
        }
        let smooth = self.wants["wheel"].is_object() && self.wants["wheel"]["smooth"] != false;
        roll(|roll| roll.glide = smooth.then(|| roll.glide.take().unwrap_or_default()));
    }
    /// 不滚了。
    fn stop(&mut self) {
        self.roam = Roam::Idle;
        self.show();
    }
    fn show(&self) {
        let anchor = self.roam.anchor();
        roll(|roll| roll.anchor = anchor);
    }

    /// 返回吃不吃。
    fn heard(&mut self, event: &MouseEvent) -> bool {
        match event.what {
            Mouse::Move => {
                self.moved(event.x, event.y);
                false
            }
            Mouse::Wheel(axis, delta) => self.wheel(axis, delta),
            Mouse::Down(button) | Mouse::Up(button) => {
                let down = matches!(event.what, Mouse::Down(_));
                // 别的软件自己发的点击常常很密，不能当成连点
                if event.hand && self.bounce.gap > 0.0 && !(if down { self.bounce.down(button, event.at) } else { self.bounce.up(button, event.at) }) {
                    return true;
                }
                self.pressed(button, down, event)
            }
        }
    }
    fn pressed(&mut self, button: u32, down: bool, event: &MouseEvent) -> bool {
        // 点一下以后手已经松开了，用哪个键点都是停下，那一下不给应用
        if down && button < 2 && matches!(self.roam, Roam::Rolling { held: false, .. }) {
            self.stop();
            self.ending = Some(button);
            return true;
        }
        if !down && self.ending == Some(button) {
            self.ending = None;
            return true;
        }
        if button < 2 {
            return false;
        }
        if down {
            let under = front::under(event.x, event.y);
            let plan = plan(self.does(button), &under.id, &front::front().id, &self.wants);
            if plan != Plan::Roam {
                self.stop();
            }
            self.plans.insert(button, plan);
        }
        let plan = if down { self.plans.get(&button).cloned() } else { self.plans.remove(&button) };
        match plan {
            None | Some(Plan::Leave) => return false,
            // 本来就是这个键，原样给
            Some(Plan::Number(number)) if number == button => return false,
            Some(Plan::Number(number)) => line::button(number, down),
            Some(Plan::Does(what)) if !down => self.act(&what, button),
            Some(Plan::Send(combo)) if !down => line::tap(combo.stroke(&Real::now())),
            Some(Plan::Does(_) | Plan::Send(_)) => {}
            Some(Plan::Drag) if down => self.held = Some((event.x, event.y, false)),
            Some(Plan::Drag) => {
                if self.held.take().is_some_and(|held| !held.2) {
                    self.act("windows", button);
                }
            }
            Some(Plan::Roam) if down => {
                self.roam.down(event.x.into(), event.y.into());
                self.show();
            }
            Some(Plan::Roam) => {
                if let Some((x, y)) = self.roam.up() {
                    let to = self.asked.clone();
                    thread::spawn(move || {
                        _ = to.send(pressable(&kinds(x, y)));
                        BELL.ring();
                    });
                }
                self.show();
            }
        }
        true
    }
    fn moved(&mut self, x: i32, y: i32) {
        if let Some((from_x, from_y, false)) = self.held
            && let Some(what) = pushed((x - from_x).into(), (y - from_y).into())
        {
            self.held = Some((from_x, from_y, true));
            self.act(what, 0);
        }
        if self.roam.moved((x.into(), y.into())) {
            self.show();
        }
    }
    fn wheel(&mut self, axis: usize, delta: i32) -> bool {
        let wheel = &self.wants["wheel"];
        if !wheel.is_object() || !notched(delta) || wheel["skip"].as_array().is_some_and(|all| !all.is_empty() && all.iter().any(|app| *app == front::front().id)) {
            return false;
        }
        let sign = sign(wheel, self.mouse().unwrap_or_default());
        // 按着 Ctrl 是放大缩小，要一格一格的
        if wheel["smooth"] == false || line::mods() & CTRL != 0 {
            if sign < 0.0 {
                line::wheel(axis, -delta);
            }
            return sign < 0.0;
        }
        let by = f64::from(delta) / 120.0 * step(wheel) * sign;
        roll(|roll| roll.glide.get_or_insert_default().add(axis, by));
        true
    }
    fn act(&self, what: &str, button: u32) {
        let media = |vk| line::tap(Stroke { key: Key { vk, scan: 0 }, mods: line::mods() & !TYPING });
        match what {
            // 要做什么只有工具知道，这里只说按了哪个键
            "tell" => self.work.say(json!({ "button": button })),
            "left" => line::press(123, CTRL | WIN),
            "right" => line::press(124, CTRL | WIN),
            "windows" => line::press(48, WIN),
            // Windows 没有“只看这个应用的窗口”
            "app" => self.work.say(json!({ "problem": "unsupported:" })),
            "back" => line::press(123, ALT),
            "forward" => line::press(124, ALT),
            "copy" => line::press(8, CTRL),
            "paste" => line::press(9, CTRL),
            "close" => line::press(13, CTRL),
            "mute" => media(0xAD),
            "quieter" => media(0xAE),
            "louder" => media(0xAF),
            "next" => media(0xB0),
            "previous" => media(0xB1),
            "play" => media(0xB3),
            _ => {} // 包括 `block`
        }
    }
    /// 改指针。返回没成的代号。
    fn point(&self, note: &Path) -> Option<&'static str> {
        pointer::apply(note, self.wants["straight"] == true, &self.wants["speeds"], self.mouse())
    }
}

/// 起点上的记号：一个小圆，中间一点，上下两个尖。
fn mark(sheet: &Sheet, at: (f64, f64)) -> Option<()> {
    let scale = front::screen_here()?.scale;
    let half = 18.0 * scale;
    sheet.show(at.0 as f32 - half, at.1 as f32 - half, 36.0, 36.0, scale, |paper| {
        const INK: [f32; 4] = [0.1, 0.1, 0.1, 1.0];
        paper.block(Frame::new(2.0, 2.0, 32.0, 32.0), 16.0, [0.97, 0.97, 0.97, 0.94], None);
        paper.block(Frame::new(2.5, 2.5, 31.0, 31.0), 15.5, [0.1, 0.1, 0.1, 0.35], Some(1.0));
        paper.dot(18.0, 18.0, 2.0, INK);
        for up in [1.0, -1.0] {
            paper.shape(&[(18.0, 18.0 + 12.0 * up), (14.0, 18.0 + 7.0 * up), (22.0, 18.0 + 7.0 * up)], INK);
        }
    })
}

/// 一个工具同时只有一份，后来的换掉先来的。钩子、窗口都在这条线上。
fn open(data: &Value, work: &Work) -> Done {
    static NOW: AtomicU64 = AtomicU64::new(0);
    let note = PathBuf::from(data["note"].as_str().ok_or_else(|| Trouble("failed:note".into()))?);
    NOW.store(work.id, Ordering::Release);
    line::aware();
    BELL.here();
    let (asked, answers) = mpsc::channel();
    let desk = Rc::new(RefCell::new(Desk { work: work.clone(), wants: json!({}), bounce: Bounce::default(), plans: HashMap::new(), held: None, roam: Roam::Idle, ending: None, mice: plugged(), asked }));
    desk.borrow_mut().set(data);
    // 崩了重开的，照最后的来
    desk.borrow_mut().set(&data["now"]);
    work.say(json!({ "access": true }));

    let (mut hooked, mut ears, mut escape, mut sheet) = (false, None::<Ears>, Escape::new(), None::<Sheet>);
    let (mut looked, mut app, mut shown, mut said) = (Instant::now(), String::new(), None, None);
    // 哪只在动、设置变了，才再改一次指针
    let (mut pointed, mut changed) = (None::<String>, true);
    let mut end = Ok(Value::Null);
    line::pump(|| {
        if work.stopped() {
            return None;
        }
        if NOW.load(Ordering::Acquire) != work.id {
            end = Err(Trouble("failed:replaced".into()));
            return None;
        }
        if escape.as_ref().is_some_and(Escape::pressed) {
            end = Err(Trouble("failed:escaped".into()));
            return None;
        }
        for next in work.told() {
            desk.borrow_mut().set(&next);
            changed = true;
        }
        if looked.elapsed() > Duration::from_secs(3) {
            looked = Instant::now();
            line::check();
            // 后插上的鼠标也算
            desk.borrow_mut().mice = plugged();
            escape = escape.take().or_else(Escape::new);
        }
        let wants = desk.borrow().hears();
        if wants != hooked {
            let inner = desk.clone();
            hooked = line::mouse(wants.then(|| Rc::new(move |event: &MouseEvent| inner.try_borrow_mut().is_ok_and(|mut desk| desk.heard(event))) as _));
            if wants && !hooked {
                end = Err(Trouble("failed:hook".into()));
                return None;
            }
        }
        let mut now = desk.borrow_mut();
        let many = now.splits() && now.mice.iter().any(|one| one.key != now.mice[0].key);
        if many != ears.is_some() {
            ears = if many { Ears::new() } else { None };
        }
        let moving = now.mouse().map(str::to_owned);
        if changed || moving != pointed {
            (pointed, changed) = (moving, false);
            let wrong = now.point(&note);
            if wrong.is_some() && wrong != said {
                work.say(json!({ "problem": wrong }));
            }
            said = wrong;
        }
        // 吃掉以后一直按着没松，那是真的按下，补给应用
        for button in now.bounce.real(line::now()) {
            line::button(button, true);
        }
        for link in answers.try_iter() {
            if now.roam.answer(link) {
                line::button(2, true);
                line::button(2, false);
            }
            now.show();
        }
        let rolling = now.roam != Roam::Idle;
        if rolling {
            let front = front::front();
            if app != front.id {
                if !app.is_empty() {
                    now.stop();
                }
                app = front.id.clone();
            }
        } else {
            app.clear();
        }
        let anchor = now.roam.anchor();
        if anchor != shown {
            shown = anchor;
            match anchor {
                Some(at) => {
                    sheet = sheet.take().or_else(Sheet::new);
                    sheet.as_ref().and_then(|sheet| mark(sheet, at));
                }
                None => _ = sheet.as_ref().map(Sheet::hide),
            }
        }
        Some(if now.bounce.waits() { 10 } else { 100 })
    });
    line::mouse(None);
    // 换成别的键、还按着的，替它松开
    for (button, plan) in desk.borrow_mut().plans.drain() {
        if let Plan::Number(number) = plan && number != button {
            line::button(number, false);
        }
    }
    roll(|roll| (roll.glide, roll.anchor) = (None, None));
    pointer::give_back(&note);
    end
}
/// 上次没来得及还原的，Atlas 一打开就来还原。答没还原成的。
fn recover(data: &Value, _: &Work) -> Done {
    let folder = Path::new(data["folder"].as_str().ok_or_else(|| Trouble("failed:folder".into()))?);
    pointer::recover(folder);
    dims(folder);
    Ok(json!(super::staging::recover(folder)))
}
/// 显示器压暗时断了剩下的记号。压暗的黑窗口跟着程序一起没，屏幕自己就恢复了，见 `displays.rs`，所以删掉就行。
fn dims(folder: &Path) {
    for file in std::fs::read_dir(folder).into_iter().flatten().flatten().map(|one| one.path()).filter(|file| file.extension().is_some_and(|end| end == "dim")) {
        _ = std::fs::remove_file(file);
    }
}
pub const JOBS: &[Job] = &[stays("input.mouse", open), once("input.mice", mice), once("system.recover", recover)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_left_by_dimming_are_cleared() {
        let (_kept, base) = crate::tests::scratch("dims");
        for name in ["a.dim", "a.caps"] {
            std::fs::write(base.join(name), "").unwrap();
        }
        dims(&base);
        assert!(!base.join("a.dim").exists() && base.join("a.caps").exists());
        dims(&base.join("none"));
    }
    #[test]
    fn lists_the_mice_that_are_there() {
        // CI 上可能一只都没有
        let all = mice(&json!({ "language": "zh" }), &crate::tests::idle()).unwrap();
        assert!(all.as_array().unwrap().iter().all(|one| one["key"].as_str().unwrap().contains(':') && !one["name"].as_str().unwrap().is_empty()));
        assert!(product("没有").is_none());
    }
    /// 不装钩子，只看设置怎么合。
    #[test]
    fn settings_decide_what_is_heard() {
        let mut desk = Desk { work: crate::tests::idle(), wants: json!({}), bounce: Bounce::default(), plans: HashMap::new(), held: None, roam: Roam::Idle, ending: None, mice: vec![], asked: mpsc::channel().0 };
        desk.set(&json!({ "buttons": { "3": "none" }, "bounce": 0, "speeds": {}, "wheel": null }));
        assert!(!desk.hears() && !desk.splits() && desk.mouse().is_none());
        desk.set(&json!({ "bounce": 9999 }));
        assert!(desk.hears() && desk.bounce.gap == 0.3);
        desk.set(&json!({ "bounce": 0, "speeds": { "1:2": 2 }, "buttons": { "2": "tell" } }));
        assert!(desk.hears() && desk.splits());
        desk.mice = vec![Plugged { handle: 1, key: "1:2".into() }, Plugged { handle: 2, key: "1:2".into() }];
        assert_eq!(desk.mouse(), Some("1:2"), "一只鼠标常常有好几个设备");
        desk.mice.push(Plugged { handle: 3, key: "9:9".into() });
        assert_eq!(desk.mouse(), None, "不止一只时，动过才知道");
        MOVING.set(3);
        assert_eq!(desk.mouse(), Some("9:9"));
    }
}
