//! 看别的应用的界面：把窗口里有什么收成一棵小树。对应 `app/senses/Reading.swift`，动手的在 `handling.rs`，只算数的在 `reading_rules.rs`。
//! 密码框只说有这么一个，里面的字从来不问。坐标是像素，主屏左上角是 0。

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    sync::{Mutex, Once},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{CloseHandle, HANDLE, HWND},
        Security::*,
        System::{Com::*, Threading::*, Variant::VARIANT},
        UI::{Accessibility::*, Shell::*, WindowsAndMessaging::*},
    },
    core::{BSTR, Interface},
};

use super::{
    Job,
    front::{self, app_of, class, lock, pid_of},
    line, menus, once,
    reading_rules::{self as rules, CROWD, Climb, Frame, LONG, Looks, Page, Piece, role, short, ticked},
    who,
};
use crate::{Done, Trouble, Work};

/// 每问一句最多等多久；整次最多多久。
const PATIENCE: u32 = 1000;
const WHOLE: Duration = Duration::from_secs(4);

pub fn gone() -> Trouble {
    Trouble("gone:element".into())
}
/// 哪个工具在问，主程序写的。没有就不做：不然分不清编号是谁的。
pub fn tool(data: &Value) -> Result<&str, Trouble> {
    data["tool"].as_str().filter(|tool| !tool.is_empty()).ok_or_else(|| Trouble("failed:tool".into()))
}

/// 系统给的一个东西，留着以后动手用。
#[derive(Clone)]
pub struct Kept(pub IUIAutomationElement);
// SAFETY: UI Automation 客户端的对象哪条线都能用；`Eyes::open` 让系统一直留着它们住的地方
unsafe impl Send for Kept {}

/// 读的是哪个窗口、哪个进程。
#[derive(Clone, Debug)]
pub struct About {
    pub window: u32,
    pub pid: u32,
    born: u64,
    pub app: String,
    id: String,
}
static LOOKS: Mutex<Looks<About, Kept>> = Mutex::new(Looks::new());
pub fn moved(name: &str, tool: &str, to: Option<Frame>) {
    lock(&LOOKS).moved(name, tool, to);
}

// 碰不碰得

/// 一个进程的权限有多高，问不出来是空的。
fn rank(process: HANDLE) -> Option<u32> {
    // SAFETY: 句柄用完就关；缓冲区八个字节一格，大小照实写了，里面的指针指在它自己里面
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(process, TOKEN_QUERY, &mut token).ok()?;
        let (mut room, mut size) = ([0u64; 16], 0);
        let found = GetTokenInformation(token, TokenIntegrityLevel, Some(room.as_mut_ptr().cast()), size_of_val(&room) as u32, &mut size);
        _ = CloseHandle(token);
        found.ok()?;
        let sid = (*room.as_ptr().cast::<TOKEN_MANDATORY_LABEL>()).Label.Sid;
        let last = (*GetSidSubAuthorityCount(sid)).checked_sub(1)?;
        Some(*GetSidSubAuthority(sid, last.into()))
    }
}
/// 权限比我们高的不碰；问不出来的多半就是。
pub fn above(pid: u32) -> bool {
    // SAFETY: 当前进程的句柄不用关
    let own = rank(unsafe { GetCurrentProcess() });
    let theirs = who::open(pid, PROCESS_QUERY_LIMITED_INFORMATION).and_then(|process| rank(process.0));
    match (own, theirs) {
        (Some(own), Some(theirs)) => theirs > own,
        _ => true,
    }
}
/// Atlas、我们自己，和 Atlas 开的别的小程序。
fn ours(pid: u32, all: &[who::One]) -> bool {
    front::ours(pid) || all.iter().find(|one| one.pid == pid).is_some_and(|one| one.parent != 0 && front::ours(one.parent))
}
fn barred(pid: u32, all: &[who::One]) -> bool {
    ours(pid, all) || who::program(pid).is_none_or(|one| rules::barred(&one.id, &one.path.to_string_lossy())) || above(pid)
}
/// 资源管理器的窗口开着控制面板。它不答的当成是：凭据管理器就在里面。
fn panel(window: HWND) -> bool {
    if !["CabinetWClass", "ExploreWClass"].contains(&&*class(window)) {
        return false;
    }
    // SAFETY: 都是系统给的对象，用完自己放
    let places = || -> windows::core::Result<Vec<String>> {
        unsafe {
            let all: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER)?;
            let mut out = vec![];
            // Windows 11 的每个标签页各算一个，句柄是同一个
            for n in 0..all.Count()? {
                let Ok(one) = all.Item(&VARIANT::from(n)).and_then(|one| one.cast::<IWebBrowser2>()) else { continue };
                if one.HWND()?.0 as usize as u32 == front::id_of(window) {
                    let folder: Folder2 = one.Document()?.cast::<IShellFolderViewDual>()?.Folder()?.cast()?;
                    out.push(folder.Self_()?.Path()?.to_string());
                }
            }
            Ok(out)
        }
    };
    places().map_or(true, |all| all.is_empty() || all.iter().any(|path| rules::control_panel(path)))
}
/// 资源管理器的“运行”：填了字点“确定”就是运行命令。它的别的对话框也分不开，一起不碰。
fn run_box(window: HWND, pid: u32) -> bool {
    &*class(window) == "#32770" && who::program(pid).is_none_or(|one| one.path.file_name().is_some_and(|name| name.eq_ignore_ascii_case("explorer.exe")))
}
/// 这个窗口碰不碰得。商店应用的外框和里面是两个进程，都要看。
fn check(window: HWND, pid: u32) -> Result<Vec<who::One>, Trouble> {
    let all = who::table();
    let frame = pid_of(window);
    let bad = barred(pid, &all) || frame != pid && barred(frame, &all) || panel(window) || run_box(window, pid);
    if bad { Err(Trouble("denied:guarded".into())) } else { Ok(all) }
}
fn born(pid: u32, all: &[who::One]) -> u64 {
    all.iter().find(|one| one.pid == pid).map_or(0, |one| one.born)
}

// 读一个

/// 问界面用的几样。一次把一层孩子和它们的样子都要来，不一个个问。
pub struct Eyes {
    pub ask: IUIAutomation,
    wants: IUIAutomationCacheRequest,
    seen: IUIAutomationCondition,
}
/// 不问里面的字：是不是密码框，要先看了才知道。
const WANTED: [UIA_PROPERTY_ID; 17] = [
    UIA_ControlTypePropertyId, UIA_NamePropertyId, UIA_HelpTextPropertyId, UIA_IsEnabledPropertyId, UIA_HasKeyboardFocusPropertyId, UIA_IsPasswordPropertyId, UIA_BoundingRectanglePropertyId, UIA_ProcessIdPropertyId,
    UIA_FrameworkIdPropertyId, UIA_IsOffscreenPropertyId, UIA_IsValuePatternAvailablePropertyId, UIA_ValueIsReadOnlyPropertyId, UIA_IsTogglePatternAvailablePropertyId, UIA_ToggleToggleStatePropertyId,
    UIA_IsSelectionItemPatternAvailablePropertyId, UIA_SelectionItemIsSelectedPropertyId, UIA_IsRangeValuePatternAvailablePropertyId,
];
impl Eyes {
    pub fn open() -> Result<Eyes, Trouble> {
        static STAY: Once = Once::new();
        line::aware();
        let bad = || Trouble("failed:automation".into());
        let ask = front::automation().ok_or_else(bad)?;
        // SAFETY: 这条线已经说过要用系统组件
        unsafe {
            // 留着的东西比这条线活得久
            STAY.call_once(|| _ = CoIncrementMTAUsage());
            if let Ok(quick) = ask.cast::<IUIAutomation2>() {
                _ = quick.SetConnectionTimeout(PATIENCE);
                _ = quick.SetTransactionTimeout(PATIENCE);
            }
            let made = || -> windows::core::Result<_> {
                let wants = ask.CreateCacheRequest()?;
                for one in WANTED {
                    wants.AddProperty(one)?;
                }
                Ok((wants, ask.ControlViewCondition()?))
            };
            let (wants, seen) = made().map_err(|_| bad())?;
            Ok(Eyes { ask, wants, seen })
        }
    }
    fn top(&self, window: HWND) -> Option<IUIAutomationElement> {
        // SAFETY: 窗口没了就答失败
        unsafe { self.ask.ElementFromHandleBuildCache(window, &self.wants) }.ok()
    }
    /// 现在的样子。已经没了是空的。
    pub fn again(&self, one: &IUIAutomationElement) -> Option<IUIAutomationElement> {
        // SAFETY: 对方没了就答失败
        unsafe { one.BuildUpdatedCache(&self.wants) }.ok()
    }
    /// 第二个是没全给。
    fn kids(&self, one: &IUIAutomationElement) -> (Vec<IUIAutomationElement>, bool) {
        // SAFETY: 同上
        let mut all: Vec<_> = unsafe {
            let Ok(all) = one.FindAllBuildCache(TreeScope_Children, &self.seen, &self.wants) else { return (vec![], false) };
            (0..all.Length().unwrap_or(0)).filter_map(|n| all.GetElement(n).ok()).collect()
        };
        let more = all.len() > CROWD;
        if more {
            let shown: Vec<_> = all.iter().filter(|one| !flag(one, UIA_IsOffscreenPropertyId)).cloned().collect();
            all = if shown.is_empty() { all } else { shown };
            all.truncate(CROWD);
        }
        (all, more)
    }
}
fn cached(one: &IUIAutomationElement, what: UIA_PROPERTY_ID) -> Option<VARIANT> {
    // SAFETY: 只读已经要来的
    unsafe { one.GetCachedPropertyValue(what) }.ok()
}
fn flag(one: &IUIAutomationElement, what: UIA_PROPERTY_ID) -> bool {
    cached(one, what).and_then(|said| bool::try_from(&said).ok()).unwrap_or(false)
}
/// 里面的字。密码框不问，叫之前看过了这里也再看一次。
pub fn value(one: &IUIAutomationElement) -> String {
    // SAFETY: 对方没了就答失败
    unsafe {
        if one.CurrentIsPassword().map_or(true, |yes| yes.as_bool()) {
            return String::new();
        }
        if let Ok(said) = one.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId).and_then(|it| it.CurrentValue()) && !said.is_empty() {
            return said.to_string();
        }
        one.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).and_then(|it| it.DocumentRange()).and_then(|all| all.GetText(100_000)).map(|said| said.to_string()).unwrap_or_default()
    }
}
/// 只要前面一段，整篇文章不让对方全给过来。
fn start(one: &IUIAutomationElement) -> String {
    // SAFETY: 同上
    let long = unsafe { one.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).and_then(|it| it.DocumentRange()).and_then(|all| all.GetText(LONG as i32)) };
    match long {
        Ok(said) if !said.is_empty() => said.to_string(),
        _ => value(one),
    }
}
/// `one` 是刚要来的，样子都带着。
pub fn piece(one: &IUIAutomationElement) -> Option<Piece> {
    // SAFETY: 只读已经要来的
    let (kind, name, help, on, focused, secret, r, web) = unsafe {
        let text = |said: windows::core::Result<BSTR>| said.map(|said| said.to_string().trim().to_owned()).unwrap_or_default();
        let web = one.CachedFrameworkId().is_ok_and(|id| ["Chrome", "Gecko", "InternetExplorer", "MicrosoftEdge"].contains(&&*id.to_string()));
        (one.CachedControlType().ok()?, text(one.CachedName()), text(one.CachedHelpText()), one.CachedIsEnabled().is_ok_and(|on| on.as_bool()), one.CachedHasKeyboardFocus().is_ok_and(|on| on.as_bool()), one.CachedIsPassword(), one.CachedBoundingRectangle().ok(), web)
    };
    let edits = flag(one, UIA_IsValuePatternAvailablePropertyId) && !flag(one, UIA_ValueIsReadOnlyPropertyId);
    let mut now = Piece { role: role(kind.0, edits, web), name: short(if name.is_empty() { &help } else { &name }), on, focused, ..Piece::default() };
    // 说不清是不是密码框的，当成是
    now.secret = secret.map_or(true, |yes| yes.as_bool());
    now.at = r.map(|r| Frame { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top }).filter(|at| at.w > 0 && at.h > 0);
    if now.secret {
        return Some(now);
    }
    let state = || cached(one, UIA_ToggleToggleStatePropertyId).and_then(|said| i32::try_from(&said).ok());
    let chosen = || flag(one, UIA_IsSelectionItemPatternAvailablePropertyId).then(|| flag(one, UIA_SelectionItemIsSelectedPropertyId));
    now.value = match now.role {
        "field" => short(&start(one)),
        "checkbox" | "radio" | "tab" => if flag(one, UIA_IsTogglePatternAvailablePropertyId) { state().map(ticked) } else { chosen().map(|on| if on { "on" } else { "off" }) }.unwrap_or_default().into(),
        "row" | "cell" | "item" => if flag(one, UIA_IsTogglePatternAvailablePropertyId) && state() == Some(1) || chosen() == Some(true) { "on".into() } else { String::new() },
        // 只能选的下拉框，选着哪一个
        "button" if flag(one, UIA_IsValuePatternAvailablePropertyId) => short(&value(one)),
        // SAFETY: 对方没了就答失败
        "slider" | "other" if flag(one, UIA_IsRangeValuePatternAvailablePropertyId) => unsafe { one.GetCurrentPatternAs::<IUIAutomationRangeValuePattern>(UIA_RangeValuePatternId).and_then(|it| it.CurrentValue()) }.map(|now| now.to_string()).unwrap_or_default(),
        _ => String::new(),
    };
    Some(now)
}

// 看一次

fn fresh() -> Result<String, Trouble> {
    getrandom::u64().map(|n| format!("{n:x}")).map_err(|_| Trouble("failed:random".into()))
}
fn hung(window: HWND) -> bool {
    // SAFETY: 只读
    unsafe { IsHungAppWindow(window) }.as_bool()
}
fn look(data: &Value, work: &Work) -> Done {
    let (from, tool, id) = (Instant::now(), tool(data)?, fresh()?);
    let eyes = Eyes::open()?;
    let (about, top, all) = if let Some(name) = data["within"].as_str() {
        let (about, one, _) = again(&eyes, name, tool)?;
        (about, one, who::table())
    } else {
        let window = menus::target(data)?;
        let app = app_of(window);
        let all = check(window, app.pid)?;
        let name = front::name(&app);
        let quiet = || Trouble(format!("failed:quiet {name}"));
        if hung(window) {
            return Err(quiet());
        }
        let top = eyes.top(window).ok_or_else(quiet)?;
        (About { window: front::id_of(window), pid: app.pid, born: born(app.pid, &all), app: name.clone(), id: app.id.clone() }, top, all)
    };
    let window = front::window(about.window);
    let known = RefCell::new(HashMap::from([(about.pid, false), (pid_of(window), false)]));
    let stuck = Cell::new(false);
    let over = || stuck.get() || work.stopped() || from.elapsed() > WHOLE;
    let read = |one: &IUIAutomationElement| {
        // 窗口里可能嵌着别的程序画的一块
        // SAFETY: 只读已经要来的
        let pid = unsafe { one.CachedProcessId() }.ok()? as u32;
        if *known.borrow_mut().entry(pid).or_insert_with(|| barred(pid, &all)) {
            return None;
        }
        let asked = Instant::now();
        let mut now = piece(one)?;
        let kids = if now.secret { vec![] } else {
            let (kids, more) = eyes.kids(one);
            now.more = more;
            kids
        };
        // 等满了还没回答：后面的也不会答，不一个个等
        if asked.elapsed() > Duration::from_millis(u64::from(PATIENCE) * 4 / 5) && hung(window) {
            stuck.set(true);
        }
        Some((now, kids))
    };
    let mut climb = Climb::new(id.clone(), data["deep"].as_u64(), &over, &read);
    let (kids, more) = eyes.kids(&top);
    let items = climb.items(kids);
    let (cut, kept) = (climb.cut || more || stuck.get(), climb.all.into_iter().map(|(one, piece)| (Kept(one), piece)).collect());
    let said = json!({ "app": about.app, "pid": about.pid, "id": about.id, "window": front::title(window), "items": items, "cut": cut });
    lock(&LOOKS).keep(Page { id, tool: tool.into(), about, all: kept });
    Ok(said)
}

/// 动手之前再认一遍。对不上就抛，不猜。
pub fn again(eyes: &Eyes, name: &str, tool: &str) -> Result<(About, IUIAutomationElement, Piece), Trouble> {
    let (about, Kept(one), was) = lock(&LOOKS).find(name, tool).ok_or_else(gone)?;
    let window = front::window(about.window);
    // SAFETY: 只读
    if !unsafe { IsWindow(Some(window)) }.as_bool() || app_of(window).pid != about.pid {
        return Err(gone());
    }
    let all = check(window, about.pid)?;
    if born(about.pid, &all) != about.born {
        return Err(gone());
    }
    let one = eyes.again(&one).ok_or_else(gone)?;
    // SAFETY: 只读已经要来的
    let pid = unsafe { one.CachedProcessId() }.map_err(|_| gone())? as u32;
    if pid != about.pid && pid != pid_of(window) && barred(pid, &all) {
        return Err(Trouble("denied:guarded".into()));
    }
    let now = piece(&one).ok_or_else(gone)?;
    // 刚变成密码框的也不行，先说清楚是因为这个
    if now.secret && !was.secret {
        return Err(Trouble("denied:secret".into()));
    }
    if !was.same(&now) {
        return Err(gone());
    }
    Ok((about, one, now))
}
pub const JOBS: &[Job] = &[once("elements.look", look)];

#[cfg(test)]
mod tests {
    use super::*;

    /// 只看自己和编的，不看任何应用。
    #[test]
    fn our_own_windows_are_never_read() {
        let all = who::table();
        assert!(barred(std::process::id(), &all) && barred(0, &all));
        assert!(!above(std::process::id()));
        assert!(!panel(HWND::default()));
    }
    #[test]
    fn a_number_nobody_gave_is_gone() {
        let work = crate::tests::idle();
        assert_eq!(look(&json!({}), &work).unwrap_err().0, "failed:tool");
        assert_eq!(look(&json!({ "tool": "t", "within": "x.0" }), &work).unwrap_err().0, "gone:element");
        assert_eq!(look(&json!({ "tool": "t", "pid": 4294967295u32 }), &work).unwrap_err().0, "gone:app");
        assert_ne!(fresh().unwrap(), fresh().unwrap());
    }
}
