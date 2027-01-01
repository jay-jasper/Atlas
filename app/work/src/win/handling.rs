//! 替用户点、填、滚别的应用的界面。对应 `app/senses/Handling.swift`。动手时屏幕下方一直写着谁在操作谁，按 Esc 就停。
//! 动手之前都再认一遍（`reading::again`），对不上不做；密码框不点也不填。

use std::{
    rc::Rc,
    sync::{LazyLock, Mutex, mpsc},
    thread::{self, sleep},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HWND, POINT},
        UI::{Accessibility::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    },
    core::{BSTR, Interface},
};

use super::{
    Job,
    front::{self, lock},
    keys::chinese,
    keys_rules::{CTRL, Key, Layout, SHIFT, Stroke},
    line::{self, KeyEvent},
    once, panes,
    reading::{self, About, Eyes, gone, value},
    reading_rules::{Frame, LINGER, Piece, Reins, notice, strokes, took},
};
use crate::{Done, Trouble, Work};

fn bad<T>(code: &str) -> Result<T, Trouble> {
    Err(Trouble(code.into()))
}

// 提示条和 Esc

#[derive(Default)]
struct Watch {
    reins: Reins,
    listening: bool,
}
static WATCH: LazyLock<Mutex<Watch>> = LazyLock::new(Mutex::default);

/// 听 Esc 的那条线，只在动手时开，提示条收了就走。返回听上了没有。
fn listen() -> bool {
    let (say, up) = mpsc::channel();
    let hear = move || {
        // 我们和 Atlas 自己发的键，钩子那边已经跳过了
        let on = line::keys(Some(Rc::new(|event: &KeyEvent| {
            if event.down && event.key.vk == VK_ESCAPE.0 {
                lock(&WATCH).reins.escape(line::now());
            }
            false
        })));
        _ = say.send(on);
        let mut checked = Instant::now();
        line::pump(|| {
            if checked.elapsed() > Duration::from_secs(1) {
                checked = Instant::now();
                line::check();
            }
            let mut watch = lock(&WATCH);
            watch.listening = on && !watch.reins.quiet(line::now());
            watch.listening.then_some(100)
        });
        line::keys(None);
    };
    thread::Builder::new().name("escape".into()).spawn(hear).is_ok() && up.recv().unwrap_or(false)
}
/// 动手的这一段。放掉以后提示条再留两秒。
struct Shown<'a> {
    tool: &'a str,
    text: String,
    at: &'static str,
    said: Instant,
    work: &'a Work,
}
impl<'a> Shown<'a> {
    fn begin(tool: &'a str, text: String, spot: Option<Frame>, work: &'a Work) -> Result<Shown<'a>, Trouble> {
        let start = {
            let mut watch = lock(&WATCH);
            watch.reins.began(tool);
            !std::mem::replace(&mut watch.listening, true)
        };
        // 提示条不能盖在要动的那个上面
        let low = front::screen_here().zip(spot).is_some_and(|(screen, spot)| {
            let (x, y) = spot.middle();
            let (middle, bottom) = (screen.area.x + screen.area.w / 2.0, screen.area.y + screen.area.h);
            (x as f32 - middle).abs() < 320.0 * screen.scale && (y as f32 - bottom + 70.0 * screen.scale).abs() < 30.0 * screen.scale
        });
        let one = Shown { tool, text, at: if low { "top" } else { "bottom" }, said: Instant::now(), work };
        // 听不到 Esc 就不动手：停不下来
        if start && !listen() {
            lock(&WATCH).listening = false;
            return bad("failed:keyboard");
        }
        one.say(10.0);
        Ok(one)
    }
    /// 字号和别的工具的提示错开一点，才不会被换掉：一种字号一条。
    fn say(&self, seconds: f64) {
        if let Some(job) = super::find("overlay.hint") {
            _ = (job.run)(&json!({ "text": self.text, "at": self.at, "size": 15.5, "seconds": seconds }), self.work);
        }
    }
    /// 打很长的字时，快到点了再说一遍。
    fn keep(&mut self) {
        if self.said.elapsed() > Duration::from_secs(6) {
            self.said = Instant::now();
            self.say(10.0);
        }
    }
}
impl Drop for Shown<'_> {
    fn drop(&mut self) {
        lock(&WATCH).reins.ended(self.tool, line::now());
        self.say(LINGER);
    }
}

/// 认好了、能动手的一个。
struct Grip<'a> {
    eyes: Eyes,
    about: About,
    one: IUIAutomationElement,
    now: Piece,
    shown: Shown<'a>,
    work: &'a Work,
}
fn go(tool: &str, work: &Work) -> Result<(), Trouble> {
    if work.stopped() || lock(&WATCH).reins.stopped(tool, line::now()) { bad("failed:stopped") } else { Ok(()) }
}
fn act(data: &Value, work: &Work, secret: bool, f: impl FnOnce(&mut Grip) -> Result<(), Trouble>) -> Done {
    /// 一个一个来，两个工具的字不会混在一起。
    static TURN: Mutex<()> = Mutex::new(());
    let (tool, name) = (reading::tool(data)?, data["ref"].as_str().ok_or_else(|| Trouble("failed:ref".into()))?);
    go(tool, work)?;
    let _turn = lock(&TURN);
    go(tool, work)?;
    let eyes = Eyes::open()?;
    let (about, one, now) = reading::again(&eyes, name, tool)?;
    if now.secret && !secret {
        return bad("denied:secret");
    }
    let shown = Shown::begin(tool, notice(data["name"].as_str().unwrap_or_default(), &about.app, chinese(data)), now.at, work)?;
    f(&mut Grip { eyes, about, one, now, shown, work })?;
    Ok(json!(true))
}
impl Grip<'_> {
    fn go(&self) -> Result<(), Trouble> {
        go(self.shown.tool, self.work)
    }
    /// 它会的一样本事，不会就是空的。
    fn can<T: Interface>(&self, what: UIA_PATTERN_ID) -> Option<T> {
        // SAFETY: 对方没了就答失败
        unsafe { self.one.GetCurrentPatternAs(what) }.ok()
    }
    fn window(&self) -> HWND {
        front::window(self.about.window)
    }
}

// 点

/// 弹出要回答的窗口时，对方要等它关掉才回答：等满了算点到了。别的不再补一下，免得点两次。
fn pressed(done: windows::core::Result<()>) -> Result<(), Trouble> {
    match done {
        Ok(()) => Ok(()),
        Err(error) if error.code().0 as u32 == UIA_E_TIMEOUT => Ok(()),
        Err(error) if error.code().0 as u32 == UIA_E_ELEMENTNOTAVAILABLE => Err(gone()),
        Err(_) => bad("failed:cantPress"),
    }
}
fn click(data: &Value, work: &Work) -> Done {
    act(data, work, false, |grip| {
        if !grip.now.on {
            return bad("failed:cantPress");
        }
        // SAFETY: 对方没了就答失败
        unsafe {
            if let Some(it) = grip.can::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
                return pressed(it.Invoke());
            }
            if let Some(it) = grip.can::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
                return pressed(it.Toggle());
            }
            if let Some(it) = grip.can::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) {
                return pressed(it.Select());
            }
            if grip.now.role == "field" && grip.one.SetFocus().is_ok() {
                return Ok(());
            }
            if let Some(it) = grip.can::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
                let open = it.CurrentExpandCollapseState().is_ok_and(|now| now == ExpandCollapseState_Expanded);
                return pressed(if open { it.Collapse() } else { it.Expand() });
            }
        }
        poke(grip)
    })
}
/// 那一点上最上面的是不是它，或者它里面的。
fn exposed(grip: &Grip, x: i32, y: i32) -> bool {
    // SAFETY: 对方没了就答失败
    unsafe {
        let (Ok(mut hit), Ok(walker)) = (grip.eyes.ask.ElementFromPoint(POINT { x, y }), grip.eyes.ask.RawViewWalker()) else { return false };
        for _ in 0..60 {
            if grip.eyes.ask.CompareElements(&hit, &grip.one).is_ok_and(|same| same.as_bool()) {
                return true;
            }
            let Ok(next) = walker.GetParentElement(&hit) else { return false };
            hit = next;
        }
        false
    }
}
/// 没有现成的动作，在它中间点一下，指针马上放回去。
fn poke(grip: &Grip) -> Result<(), Trouble> {
    let (x, y) = grip.now.at.ok_or_else(|| Trouble("failed:cantPress".into()))?.middle();
    // 用户正拖着东西，等他放手
    let from = Instant::now();
    while line::down(VK_LBUTTON) {
        if from.elapsed() > Duration::from_secs(1) {
            return bad("failed:cantPress");
        }
        sleep(Duration::from_millis(20));
    }
    if !exposed(grip, x, y) {
        return bad("failed:covered");
    }
    grip.go()?;
    let back = line::pointer();
    // SAFETY: 只挪指针
    if unsafe { SetCursorPos(x, y) }.is_err() {
        return bad("failed:cantPress");
    }
    line::button(0, true);
    sleep(Duration::from_millis(40));
    line::button(0, false);
    sleep(Duration::from_millis(40));
    // SAFETY: 同上
    _ = unsafe { SetCursorPos(back.0, back.1) };
    Ok(())
}

// 滚

fn scroll_to(data: &Value, work: &Work) -> Done {
    act(data, work, true, |grip| {
        // SAFETY: 对方没了就答失败
        let done = grip.can::<IUIAutomationScrollItemPattern>(UIA_ScrollItemPatternId).is_some_and(|it| unsafe { it.ScrollIntoView() }.is_ok());
        if !done {
            return bad("failed:cantScroll");
        }
        // 会慢慢滚过去，停稳了再记它在哪
        let place = || grip.eyes.again(&grip.one).and_then(|one| reading::piece(&one)).and_then(|now| now.at);
        let mut last = place();
        for _ in 0..12 {
            sleep(Duration::from_millis(80));
            let now = place();
            if now == last {
                break;
            }
            last = now;
        }
        reading::moved(data["ref"].as_str().unwrap_or_default(), grip.shown.tool, last);
        Ok(())
    })
}

// 填

fn fill(data: &Value, work: &Work) -> Done {
    let text = data["text"].as_str().ok_or_else(|| Trouble("failed:text".into()))?;
    if text.encode_utf16().count() > 100_000 {
        return bad("limit:text");
    }
    act(data, work, false, |grip| {
        if grip.now.role != "field" || !grip.now.on {
            return bad("failed:cantFill");
        }
        if let Some(it) = grip.can::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
            // SAFETY: 对方没了就答失败
            let (fixed, set) = unsafe { (it.CurrentIsReadOnly().is_ok_and(|fixed| fixed.as_bool()), || it.SetValue(&BSTR::from(text)).is_ok()) };
            if fixed {
                return bad("failed:cantFill");
            }
            if set() {
                // 有的网页过一会儿又改回去，等它改完再看
                sleep(Duration::from_millis(250));
                if took(text, &value(&grip.one)) {
                    return Ok(());
                }
            }
        }
        type_in(grip, text)?;
        sleep(Duration::from_millis(200));
        if took(text, &value(&grip.one)) { Ok(()) } else { bad("failed:notFilled") }
    })
}
/// 键盘真的在它那里，而且不是密码框。
fn typing(grip: &Grip) -> bool {
    // SAFETY: 对方没了就答失败
    unsafe {
        GetAncestor(GetForegroundWindow(), GA_ROOT) == GetAncestor(grip.window(), GA_ROOT)
            && grip.eyes.ask.GetFocusedElement().is_ok_and(|now| grip.eyes.ask.CompareElements(&now, &grip.one).is_ok_and(|same| same.as_bool()) && now.CurrentIsPassword().is_ok_and(|secret| !secret.as_bool()))
    }
}
/// 直接出字，不经过输入法。
fn letter(c: char) {
    /// 和 `line.rs` 里的是同一个数，自己的钩子会跳过。
    const OURS: usize = 0xA71A5;
    let one = |unit: u16, up: KEYBD_EVENT_FLAGS| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0), wScan: unit, dwFlags: KEYEVENTF_UNICODE | up, time: 0, dwExtraInfo: OURS } } };
    let all: Vec<INPUT> = c.encode_utf16(&mut [0; 2]).iter().flat_map(|unit| [one(*unit, KEYBD_EVENT_FLAGS(0)), one(*unit, KEYEVENTF_KEYUP)]).collect();
    // SAFETY: 大小照实写了
    unsafe { SendInput(&all, size_of::<INPUT>() as i32) };
}
/// 像键盘一样打，不动剪贴板。每打几个字看一眼键盘还在不在那里，用户换了地方就停。
fn type_in(grip: &mut Grip, text: &str) -> Result<(), Trouble> {
    let old = value(&grip.one);
    // SAFETY: 只读已经要来的。网页的单行框也是 `Edit`，分不出来的当成一行，换行就不会变成提交
    let lines = unsafe { grip.one.CachedControlType() }.is_ok_and(|kind| kind == UIA_DocumentControlTypeId) || old.contains('\n');
    let keys = strokes(text, lines);
    if keys.len() > 5000 {
        return bad("limit:text");
    }
    panes::raise(grip.window());
    // SAFETY: 对方没了就答失败
    _ = unsafe { grip.one.SetFocus() };
    let from = Instant::now();
    while !typing(grip) && from.elapsed() < Duration::from_secs(1) {
        sleep(Duration::from_millis(50));
    }
    let here = |grip: &Grip| if typing(grip) { Ok(()) } else { bad("failed:cantFocus") };
    here(grip)?;
    // 先选中原来的，打上去就换掉了
    if !old.is_empty() {
        // SAFETY: 同上
        let chosen = grip.can::<IUIAutomationTextPattern>(UIA_TextPatternId).is_some_and(|it| unsafe { it.DocumentRange().and_then(|all| all.Select()) }.is_ok());
        if !chosen && let Some(key) = line::Real::now().key('a') {
            line::tap(Stroke { key, mods: CTRL });
        }
        sleep(Duration::from_millis(60));
        here(grip)?;
        if keys.is_empty() {
            line::tap(Stroke { key: Key { vk: VK_DELETE.0, scan: 0xE053 }, mods: 0 });
        }
    }
    for (n, c) in keys.into_iter().enumerate() {
        grip.go()?;
        if n % 8 == 0 {
            here(grip)?;
            grip.shown.keep();
        }
        // 聊天的框里单按回车是发出去，带着 Shift 才是换行
        if c == '\n' { line::tap(Stroke { key: Key { vk: VK_RETURN.0, scan: 0x1C }, mods: SHIFT }) } else { letter(c) }
        sleep(Duration::from_millis(4));
    }
    Ok(())
}
pub const JOBS: &[Job] = &[once("elements.click", click), once("elements.fill", fill), once("elements.scrollTo", scroll_to)];

#[cfg(test)]
mod tests {
    use super::*;

    /// 没认出来的什么都不做，提示条也不出来。
    #[test]
    fn nothing_moves_without_a_known_number() {
        let work = crate::tests::idle();
        for f in [click, scroll_to] {
            assert_eq!(f(&json!({ "tool": "t", "ref": "x.0" }), &work).unwrap_err().0, "gone:element");
            assert_eq!(f(&json!({ "ref": "x.0" }), &work).unwrap_err().0, "failed:tool");
            assert_eq!(f(&json!({ "tool": "t" }), &work).unwrap_err().0, "failed:ref");
        }
        assert_eq!(fill(&json!({ "tool": "t", "ref": "x.0" }), &work).unwrap_err().0, "failed:text");
        assert_eq!(fill(&json!({ "tool": "t", "ref": "x.0", "text": "字".repeat(100_001) }), &work).unwrap_err().0, "limit:text");
        lock(&WATCH).reins.began("halted");
        lock(&WATCH).reins.escape(line::now());
        assert_eq!(click(&json!({ "tool": "halted", "ref": "x.0" }), &work).unwrap_err().0, "failed:stopped");
        lock(&WATCH).reins.ended("halted", 0.0);
    }
}
