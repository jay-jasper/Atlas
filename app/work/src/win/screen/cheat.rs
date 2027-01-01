//! 按住 Ctrl 等一下，列出当前应用和系统的快捷键，点一条就执行。按了什么、菜单里有什么都不告诉工具。
//! 应用那边只读得到传统菜单栏里写着的，多半是老式程序；Office、浏览器、商店应用没有这种菜单，只列系统的。

use std::{sync::atomic::AtomicU64, time::{Duration, Instant}};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::*,
        Storage::Packaging::Appx::GetApplicationUserModelId,
        System::{Shutdown::LockWorkStation, Threading::*},
        UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    },
    core::PWSTR,
};

use super::{desk::*, ears::{Ears, Heard, OURS, Secret}, ink::*};
use crate::{
    Done, Trouble, Work,
    win::menus_rules::findable,
    win::screen_rules::{Area, At, area, keys::CTRL, sheet::*},
};

/// 点了一条做什么。
#[derive(Clone, Debug, PartialEq)]
enum Run {
    /// 菜单里的第几号命令。
    Menu(u32),
    /// 按一遍这几个键。
    Press(&'static [VIRTUAL_KEY]),
    Lock,
}

/// Windows 自己的。只写 10 和 11 都有的，除了注明要 11 的。
fn system() -> Vec<Line<Run>> {
    use Run::*;
    let all: [(&str, &str, &str, Run); 23] = [
        ("搜索", "Search", "Win+S", Press(&[VK_LWIN, VK_S])),
        ("运行", "Run", "Win+R", Press(&[VK_LWIN, VK_R])),
        ("切换应用", "Switch apps", "Alt+Tab", Press(&[VK_MENU, VK_TAB])),
        ("所有窗口", "Task View", "Win+Tab", Press(&[VK_LWIN, VK_TAB])),
        ("显示桌面", "Show desktop", "Win+D", Press(&[VK_LWIN, VK_D])),
        ("窗口靠左", "Snap window left", "Win+←", Press(&[VK_LWIN, VK_LEFT])),
        ("窗口靠右", "Snap window right", "Win+→", Press(&[VK_LWIN, VK_RIGHT])),
        ("左边的桌面", "Desktop on the left", "Win+Ctrl+←", Press(&[VK_LWIN, VK_CONTROL, VK_LEFT])),
        ("右边的桌面", "Desktop on the right", "Win+Ctrl+→", Press(&[VK_LWIN, VK_CONTROL, VK_RIGHT])),
        ("新建桌面", "New desktop", "Win+Ctrl+D", Press(&[VK_LWIN, VK_CONTROL, VK_D])),
        ("文件资源管理器", "File Explorer", "Win+E", Press(&[VK_LWIN, VK_E])),
        ("设置", "Settings", "Win+I", Press(&[VK_LWIN, VK_I])),
        ("快捷设置或操作中心", "Quick settings", "Win+A", Press(&[VK_LWIN, VK_A])),
        ("快捷菜单", "Quick Link menu", "Win+X", Press(&[VK_LWIN, VK_X])),
        ("剪贴板历史", "Clipboard history", "Win+V", Press(&[VK_LWIN, VK_V])),
        ("表情和符号", "Emoji and symbols", "Win+.", Press(&[VK_LWIN, VK_OEM_PERIOD])),
        ("截取区域", "Capture an area", "Win+Shift+S", Press(&[VK_LWIN, VK_SHIFT, VK_S])),
        ("截取整个屏幕并保存", "Save a screenshot", "Win+PrtSc", Press(&[VK_LWIN, VK_SNAPSHOT])),
        ("投影到其他屏幕", "Project to a screen", "Win+P", Press(&[VK_LWIN, VK_P])),
        ("下一个输入法", "Next input method", "Win+Space", Press(&[VK_LWIN, VK_SPACE])),
        ("任务管理器", "Task Manager", "Ctrl+Shift+Esc", Press(&[VK_CONTROL, VK_SHIFT, VK_ESCAPE])),
        ("关闭窗口", "Close window", "Alt+F4", Press(&[VK_MENU, VK_F4])),
        ("锁定", "Lock", "Win+L", Lock),
    ];
    let group = words("系统", "System");
    all.into_iter().map(|(zh, en, keys, run)| (words(zh, en), keys, run)).map(|(title, keys, run)| Line { title: title.into(), group: group.into(), full: format!("{group} › {title}"), keys: keys.into(), on: true, run }).collect()
}
/// 传统菜单栏里写了快捷键的。菜单是系统管的，应用没反应也读得到。
fn menus(window: HWND) -> Vec<Line<Run>> {
    // SAFETY: 句柄可能随时没了，那样每一步都只是给空的；层数和个数都有上限
    unsafe fn walk(menu: HMENU, path: &[String], out: &mut Vec<Line<Run>>) {
        // SAFETY: 见上
        unsafe {
            for n in 0..GetMenuItemCount(Some(menu)).clamp(0, 300) {
                let mut text = [0u16; 260];
                let length = GetMenuStringW(menu, n as u32, Some(&mut text), MF_BYPOSITION).max(0) as usize;
                let (title, keys) = split(&String::from_utf16_lossy(&text[..length.min(text.len())]));
                if title.is_empty() || out.len() >= 1500 {
                    continue;
                }
                let sub = GetSubMenu(menu, n);
                let full: Vec<String> = path.iter().cloned().chain([title.clone()]).collect();
                if !sub.is_invalid() {
                    if path.len() < 5 {
                        walk(sub, &full, out);
                    }
                } else if let Some(keys) = keys {
                    let on = GetMenuState(menu, n as u32, MF_BYPOSITION) & (MF_GRAYED | MF_DISABLED).0 == 0;
                    out.push(Line { title, group: full[0].clone(), full: full.join(" › "), keys, on, run: Run::Menu(GetMenuItemID(menu, n)) });
                }
            }
        }
    }
    let mut out = vec![];
    // SAFETY: 见上
    unsafe {
        let menu = GetMenu(window);
        if !menu.is_invalid() {
            walk(menu, &[], &mut out);
        }
    }
    out
}
/// 应用的编号，和 `atlas-native/src/win/ax.rs` 的 `program` 一样：商店应用是它自己的编号，别的是小写的文件名。
fn program(window: HWND) -> Option<String> {
    // SAFETY: 缓冲区的长度照实给；句柄用完就关
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(window, Some(&mut pid));
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut id, mut length) = ([0u16; 256], 256);
        let store = GetApplicationUserModelId(process, &mut length, Some(PWSTR(id.as_mut_ptr()))) == ERROR_SUCCESS;
        let (mut path, mut size) = ([0u16; 1024], 1024);
        let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut size).is_ok();
        _ = CloseHandle(process);
        if store {
            return Some(String::from_utf16_lossy(&id[..(length as usize).saturating_sub(1)]));
        }
        named.then(|| String::from_utf16_lossy(&path[..size as usize]))?.rsplit('\\').next().map(str::to_lowercase)
    }
}
fn act(run: &Run, window: HWND) {
    // SAFETY: 只给系统递消息和按键，结构都是当场建的
    unsafe {
        match run {
            Run::Menu(id) => _ = PostMessageW(Some(window), WM_COMMAND, WPARAM(*id as usize), LPARAM(0)),
            Run::Lock => _ = LockWorkStation(),
            Run::Press(keys) => {
                let one = |key: VIRTUAL_KEY, up: bool| {
                    let extended = matches!(key, VK_LEFT | VK_RIGHT | VK_UP | VK_DOWN | VK_LWIN | VK_SNAPSHOT);
                    let flags = if up { KEYEVENTF_KEYUP } else { Default::default() } | if extended { KEYEVENTF_EXTENDEDKEY } else { Default::default() };
                    INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: key, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: OURS } } }
                };
                // 用户还按着 Ctrl，不先松开的话 Win+D 会变成 Win+Ctrl+D
                let loose = [VK_LCONTROL, VK_RCONTROL].into_iter().filter(|key| GetAsyncKeyState(key.0.into()) < 0).map(|key| one(key, true));
                let all: Vec<INPUT> = loose.chain(keys.iter().map(|key| one(*key, false))).chain(keys.iter().rev().map(|key| one(*key, true))).collect();
                SendInput(&all, size_of::<INPUT>() as i32);
            }
        }
    }
}

struct Board {
    groups: Vec<(String, Vec<Line<Run>>)>,
    plan: Plan,
    /// 现在按着什么；多按了别的，对不上的就暗下去。
    mods: u8,
    over: Option<usize>,
    /// 左边第一列是第几列。
    first: usize,
    rolled: f64,
    /// 打开时在用的窗口。
    window: HWND,
}
impl Board {
    fn lines(&self) -> impl Iterator<Item = &Line<Run>> {
        self.groups.iter().flat_map(|(_, lines)| lines)
    }
    fn left(&self, x: f64) -> f64 {
        PAD + x - self.first as f64 * self.plan.wide
    }
    fn seen(&self, x: f64) -> bool {
        x >= self.first as f64 * self.plan.wide - 1.0 && x < (self.first + self.plan.shown) as f64 * self.plan.wide - 1.0
    }
    fn spot(&self, n: usize) -> Area {
        let p = self.plan.rows[n];
        area(self.left(p.x), PAD + p.y, self.plan.wide - 12.0, self.plan.line)
    }
    fn row(&self, pane: &Pane, p: At) -> Option<usize> {
        let p = pane.inside(p);
        (0..self.plan.rows.len()).find(|n| self.seen(self.plan.rows[*n].x) && self.spot(*n).contains(p))
    }
    fn show(&mut self, pane: &mut Pane, window: HWND, pins: &Value) {
        let app = menus(window);
        let pins: Vec<String> = program(window).and_then(|id| pins[id].as_array().cloned()).unwrap_or_default().iter().filter_map(|one| one.as_str().map(str::to_owned)).collect();
        let none = app.is_empty();
        self.groups = grouped(app.into_iter().chain(system()).collect(), &pins, words("常用", "Pinned"));
        if none {
            self.groups.insert(0, (words("此应用没有列出快捷键", "This app doesn’t list its own").into(), vec![]));
        }
        let screen = screen_at(mouse());
        let s = screen.scale;
        let counts: Vec<usize> = self.groups.iter().map(|(_, lines)| lines.len()).collect();
        self.plan = Plan::make(&counts, screen.work.w / s * 0.92, screen.work.h / s * 0.86);
        (self.mods, self.over, self.first, self.rolled, self.window) = (CTRL, None, 0, 0.0, window);
        let (w, h, middle) = ((self.plan.width * s).round(), (self.plan.height * s).round(), screen.work.middle());
        pane.place(area((middle.x - w / 2.0).round(), (middle.y - h / 2.0).round(), w, h), s);
        self.draw(pane);
        pane.window.show();
    }
    fn hide(&mut self, pane: &Pane) {
        pane.window.hide();
        self.groups.clear();
    }
    fn roll(&mut self, by: f64) -> bool {
        self.rolled -= by;
        let columns = self.rolled.trunc();
        self.rolled -= columns;
        let next = (self.first as f64 + columns).clamp(0.0, (self.plan.columns - self.plan.shown) as f64) as usize;
        let moved = next != self.first;
        if moved {
            (self.first, self.over) = (next, None);
        }
        moved
    }
    fn draw(&self, pane: &mut Pane) {
        let small = if self.plan.line < 21.0 { 12.0 } else { 13.0 };
        pane.draw(None, |pen| {
            pen.round(pen.room, 18.0, rgb(0x202023, 0.97));
            for (head, (name, _)) in self.plan.heads.iter().zip(&self.groups).filter(|(head, _)| self.seen(head.x)) {
                pen.text(name, small, 600, white(0.95), area(self.left(head.x) + 8.0, PAD + head.y, self.plan.wide - 24.0, self.plan.line), Side::Left);
            }
            for (n, one) in self.lines().enumerate().filter(|(n, _)| self.seen(self.plan.rows[*n].x)) {
                let r = self.spot(n);
                if self.over == Some(n) {
                    pen.round(r, 6.0, white(0.12));
                }
                let only = self.mods != CTRL;
                let (key, name) = if only && mods(&one.keys) != self.mods { (0.18, 0.18) } else if only { (0.95, 0.95) } else if one.on { (0.95, 0.65) } else { (0.35, 0.35) };
                // 这边的快捷键写得长，给它多留一点
                let wide = pen.ink.measure(&one.keys, small, 500).0.min(r.w * 0.55) + 2.0;
                pen.text(&one.keys, small, 500, white(key), area(r.right() - 8.0 - wide, r.y, wide, r.h), Side::Right);
                pen.text(&one.title, small, 400, white(name), area(r.x + 8.0, r.y, r.w - 24.0 - wide, r.h), Side::Left);
            }
            if self.plan.more() {
                let (left, right) = self.plan.hidden(self.first);
                let foot = area(PAD + 8.0, pen.room.h - PAD - 14.0, pen.room.w - PAD * 2.0 - 16.0, 20.0);
                if left > 0 {
                    pen.text(&if chinese() { format!("左侧还有 {left} 条") } else { format!("{left} more on the left") }, small, 500, white(0.65), foot, Side::Left);
                }
                let more = if chinese() { format!("右侧还有 {right} 条，滚动查看") } else { format!("{right} more on the right. Scroll to see them") };
                pen.text(if right > 0 { &more } else { words("已显示全部", "That’s all") }, small, 500, white(0.65), foot, Side::Right);
            }
        });
    }
}

/// 系统自己的快捷键，给工具列出来。编号就是第几个。
pub fn shortcuts(data: &Value, _: &Work) -> Done {
    let _stage = Stage::open(data);
    Ok(system().iter().enumerate().map(|(n, one)| json!({ "id": n, "titles": [one.group, one.title], "find": [findable(&one.group), findable(&one.title)], "keys": one.keys, "on": one.on })).collect())
}
pub fn press_shortcut(data: &Value, _: &Work) -> Done {
    let one = data["id"].as_u64().and_then(|n| system().into_iter().nth(n as usize)).ok_or_else(|| Trouble("gone:shortcut".into()))?;
    // 等搜索面板收起来，焦点回到原来的应用
    std::thread::sleep(Duration::from_millis(150));
    act(&one.run, HWND::default());
    Ok(json!(true))
}

pub fn open(data: &Value, work: &Work) -> Done {
    static ONE: AtomicU64 = AtomicU64::new(0);
    let turn = Turn::take(&ONE);
    let _stage = Stage::open(data);
    let ink = Ink::new()?;
    let ears = Ears::open(false).ok_or_else(|| Trouble("failed:keyboard".into()))?;
    let secret = Secret::new();
    let mut pane = Pane::new(Window::open(How::default(), "")?, &ink, false);
    let mut board = Board { groups: vec![], plan: Plan::default(), mods: CTRL, over: None, first: 0, rolled: 0.0, window: HWND::default() };
    // Windows 不用授权
    work.say(json!({ "access": true }));
    let (mut options, mut trigger) = (json!({}), Trigger::new(false, 1.0));
    let mut said = vec![data["now"].clone()];
    let (start, mut due, mut shown): (_, Option<Instant>, _) = (Instant::now(), None, false);
    loop {
        for one in said.iter().filter_map(Value::as_object) {
            one.iter().for_each(|(key, value)| options[key] = value.clone());
            let (hold, double) = (options["hold"].as_f64().unwrap_or(1.0), options["double"] == true);
            if (trigger.hold, trigger.double) != (hold, double) {
                trigger = Trigger::new(double, hold);
            }
        }
        if work.stopped() {
            return Ok(json!(null));
        }
        if turn.lost() {
            return Err(Trouble("failed:replaced".into()));
        }
        let events = pump(due.map_or(IDLE, |at| at.saturating_duration_since(Instant::now()).min(IDLE)));
        let (mut cancel, mut changed) = (false, false);
        for heard in ears.heard.try_iter() {
            match heard {
                Heard::Mods(mods) => {
                    let wants = trigger.flags(mods, start.elapsed().as_secs_f64());
                    ears.mouse(mods & CTRL != 0 && trigger.hold > 0.0);
                    // 开着时再按 Shift、Alt：只亮对得上的，不收
                    if shown && mods & CTRL != 0 {
                        (board.mods, changed) = (mods, true);
                    } else if let Say::Wait(hold) = wants {
                        due = Some(Instant::now() + Duration::from_secs_f64(hold.min(30.0)));
                    } else {
                        cancel = true;
                    }
                }
                Heard::Wheel(by) if shown && board.plan.more() => changed |= board.roll(by),
                // 点的是单子自己
                Heard::Click if shown && pane.at.contains(mouse()) => {}
                _ => {
                    trigger.other();
                    cancel = true;
                }
            }
        }
        let mut chosen = None;
        for (_, said) in events.into_iter().filter(|(window, _)| shown && *window == pane.window.0) {
            match said {
                Said::Move(p) => {
                    let now = board.row(&pane, p);
                    changed |= now != board.over;
                    board.over = now;
                }
                Said::Leave => changed |= board.over.take().is_some(),
                Said::Up { p, right: false } => if let Some(n) = board.row(&pane, p) {
                    chosen = board.lines().nth(n).filter(|one| one.on).map(|one| one.run.clone());
                    cancel = true;
                },
                Said::Paint => changed = true,
                Said::Screens => cancel = true,
                _ => {}
            }
        }
        // 松手的消息漏了也收得起来
        cancel |= shown && held() & CTRL == 0;
        // SAFETY: 没有参数
        let front = unsafe { GetForegroundWindow() };
        cancel |= shown && front != board.window;
        if cancel {
            due = None;
            if std::mem::take(&mut shown) {
                ears.eat(false);
                board.hide(&pane);
            }
            chosen.iter().for_each(|run| act(run, board.window));
        } else if due.is_some_and(|at| at <= Instant::now()) {
            due = None;
            if !front.is_invalid() && !secret.typing() {
                board.show(&mut pane, front, &options["pins"]);
                shown = true;
                ears.eat(board.plan.more());
            }
        } else if changed && shown {
            board.draw(&mut pane);
        }
        said = work.told();
    }
}
