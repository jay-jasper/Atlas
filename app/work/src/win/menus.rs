//! 读别的应用的菜单和任务栏右边的图标，替用户点其中一项。对应 `app/senses/Elements.swift`。
//!
//! 老式菜单（记事本以前的样子、很多桌面软件）系统能整份读出来。自己画菜单的应用（Office、浏览器、VS Code 这类）
//! 不打开就不说里面有什么，又不能替用户一个个弹开，所以只列得出最上面那一排，点它就是打开它。
//!
//! 任务栏的图标全归资源管理器，问不出各是哪个应用的，所以 `pid` 都是它，只有名字没有图。Windows 11 收在小箭头里的，没打开时读不到。

use std::sync::Mutex;

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        System::{Com::SAFEARRAY, Ole::*},
        UI::{Accessibility::*, WindowsAndMessaging::*},
    },
    core::{PWSTR, w},
};

use super::{
    Job,
    front::{self, App, app_of, lock, ours, window},
    line, once,
    menus_rules::{findable, split},
    panes,
};
use crate::{Done, Trouble, Work};

/// 最多列这么多条。
const MOST: usize = 6000;

struct Item {
    path: String,
    titles: Vec<String>,
    keys: String,
    on: bool,
    checked: bool,
}
/// 要读哪个窗口：给了 `pid` 就是它最前面的那个，不给就是用户正在用的，Atlas 自己的跳过。
pub fn target(data: &Value) -> Result<HWND, Trouble> {
    line::aware();
    let gone = || Trouble("gone:app".into());
    let pid = match &data["pid"] {
        Value::Null => None,
        pid => Some(pid.as_u64().ok_or_else(gone)?),
    };
    // SAFETY: 没有参数
    let front = unsafe { GetForegroundWindow() };
    let fits = |app: &App| pid.map_or(!ours(app.pid), |pid| u64::from(app.pid) == pid);
    if !front.is_invalid() && fits(&app_of(front)) {
        return Ok(front);
    }
    panes::listed(&Value::Null, pid.is_some()).into_iter().map(|one| window(one.id)).find(|one| fits(&app_of(*one))).ok_or_else(gone)
}
fn quiet(app: &App) -> Trouble {
    Trouble(format!("failed:quiet {}", front::name(app)))
}

// 老式菜单

/// 请应用把这一层准备好：能不能点、最近打开的文件，很多是打开时才填的。它卡着就不等。
fn ready(window: HWND, menu: HMENU, n: usize) {
    // SAFETY: 菜单是它自己的；最多等 0.2 秒
    unsafe { SendMessageTimeoutW(window, WM_INITMENUPOPUP, WPARAM(menu.0 as usize), LPARAM(n as isize), SMTO_ABORTIFHUNG, 200, None) };
}
struct Entry {
    title: String,
    keys: String,
    id: u32,
    menu: HMENU,
    on: bool,
    checked: bool,
}
/// 分隔线、自己画的没有字，是空的。
fn entry(menu: HMENU, n: usize) -> Option<Entry> {
    let mut text = [0u16; 512];
    let mut about = MENUITEMINFOW { cbSize: size_of::<MENUITEMINFOW>() as u32, fMask: MIIM_STRING | MIIM_ID | MIIM_SUBMENU | MIIM_STATE | MIIM_FTYPE, dwTypeData: PWSTR(text.as_mut_ptr()), cch: text.len() as u32 - 1, ..Default::default() };
    // SAFETY: 大小照实写了，`text` 一直在
    unsafe { GetMenuItemInfoW(menu, n as u32, true, &mut about) }.ok()?;
    if about.fType.contains(MFT_SEPARATOR) {
        return None;
    }
    let (title, keys) = split(&String::from_utf16_lossy(&text[..(about.cch as usize).min(text.len())]));
    // 灰掉的两位都置上，才算不能点
    Some(Entry { title, keys, id: about.wID, menu: about.hSubMenu, on: about.fState.0 & 3 == 0, checked: about.fState.contains(MFS_CHECKED) }).filter(|one| !one.title.is_empty())
}
fn count(menu: HMENU) -> usize {
    // SAFETY: 菜单没了是 -1
    unsafe { GetMenuItemCount(Some(menu)) }.max(0) as usize
}
fn walk(window: HWND, menu: HMENU, path: &str, titles: &[String], work: &Work, out: &mut Vec<Item>) {
    for n in 0..count(menu) {
        if out.len() >= MOST || work.stopped() || titles.len() > 8 {
            return;
        }
        let Some(one) = entry(menu, n) else { continue };
        let path = if path.is_empty() { n.to_string() } else { format!("{path}.{n}") };
        let titles: Vec<String> = titles.iter().cloned().chain([one.title]).collect();
        if one.menu.is_invalid() {
            out.push(Item { path, titles, keys: one.keys, on: one.on, checked: one.checked });
        } else {
            ready(window, one.menu, n);
            walk(window, one.menu, &path, &titles, work, out);
        }
    }
}
/// 按位置找回来再点。菜单已经变了、名字对不上就不点。
fn choose(window: HWND, path: &str, title: &str) -> Done {
    let changed = || Trouble("failed:menuChanged".into());
    let path: Vec<usize> = path.split('.').map(str::parse).collect::<Result<_, _>>().map_err(|_| changed())?;
    let (last, above) = path.split_last().ok_or_else(changed)?;
    // SAFETY: 没有菜单就是空的
    let mut menu = unsafe { GetMenu(window) };
    for n in above {
        menu = entry(menu, *n).map(|one| one.menu).filter(|menu| !menu.is_invalid()).ok_or_else(changed)?;
        ready(window, menu, *n);
    }
    let one = entry(menu, *last).filter(|one| one.title == title && one.menu.is_invalid()).ok_or_else(changed)?;
    let mut about = MENUINFO { cbSize: size_of::<MENUINFO>() as u32, fMask: MIM_STYLE, ..Default::default() };
    // SAFETY: 大小照实写了；点只是留一句话，应用弹出问话时不跟着等
    let done = one.on && unsafe {
        // 有的应用要的是第几个，不是编号
        let by_place = GetMenuInfo(menu, &mut about).is_ok() && about.dwStyle.contains(MNS_NOTIFYBYPOS);
        if by_place { PostMessageW(Some(window), WM_MENUCOMMAND, WPARAM(*last), LPARAM(menu.0 as isize)) } else { PostMessageW(Some(window), WM_COMMAND, WPARAM(one.id as usize), LPARAM(0)) }.is_ok()
    };
    if done { Ok(json!(true)) } else { Err(Trouble("failed:cantPress".into())) }
}

// 自己画的菜单

fn name(one: &IUIAutomationElement) -> String {
    // SAFETY: 对方没了就答空的
    unsafe { one.CurrentName() }.map(|name| name.to_string().trim().to_owned()).unwrap_or_default()
}
fn found(ask: &IUIAutomation, within: &IUIAutomationElement, scope: TreeScope, kinds: &[UIA_CONTROLTYPE_ID]) -> Vec<IUIAutomationElement> {
    // SAFETY: 这条线已经说过要用系统组件
    unsafe {
        let Ok(any) = ask.CreateTrueCondition() else { return vec![] };
        let wanted = kinds.iter().filter_map(|kind| ask.CreatePropertyCondition(UIA_ControlTypePropertyId, &kind.0.into()).ok()).reduce(|a, b| ask.CreateOrCondition(&a, &b).unwrap_or(a));
        let Ok(all) = within.FindAll(scope, &wanted.unwrap_or(any)) else { return vec![] };
        (0..all.Length().unwrap_or(0)).filter_map(|n| all.GetElement(n).ok()).collect()
    }
}
/// 窗口里的菜单栏，去掉左上角图标的那个系统菜单。
fn bars(ask: &IUIAutomation, window: HWND) -> Vec<IUIAutomationElement> {
    // SAFETY: 窗口没了就答失败
    let Ok(top) = (unsafe { ask.ElementFromHandle(window) }) else { return vec![] };
    // SAFETY: 同上
    found(ask, &top, TreeScope_Descendants, &[UIA_MenuBarControlTypeId]).into_iter().filter(|bar| unsafe { bar.CurrentAutomationId() }.is_ok_and(|id| !id.to_string().starts_with("SystemMenuBar"))).collect()
}
/// 最上面那一排，编号前面加 `u`，和老式的分开。
fn drawn(ask: &IUIAutomation, window: HWND) -> Vec<(String, IUIAutomationElement)> {
    bars(ask, window).iter().enumerate().flat_map(|(n, bar)| found(ask, bar, TreeScope_Children, &[UIA_MenuItemControlTypeId]).into_iter().enumerate().map(move |(m, one)| (format!("u{n}.{m}"), one))).collect()
}
/// 点一下：能直接点的点，是菜单就打开，都不行照老办法。
fn press_it(one: &IUIAutomationElement) -> Done {
    // SAFETY: 对方没了就答失败
    let done = unsafe {
        one.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId).and_then(|it| it.Invoke()).is_ok()
            || one.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId).and_then(|it| it.Expand()).is_ok()
            || one.GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId).and_then(|it| it.DoDefaultAction()).is_ok()
    };
    if done { Ok(json!(true)) } else { Err(Trouble("failed:cantPress".into())) }
}

fn menus(data: &Value, work: &Work) -> Done {
    let window = target(data)?;
    let app = app_of(window);
    // SAFETY: 只读
    if unsafe { IsHungAppWindow(window) }.as_bool() {
        return Err(quiet(&app));
    }
    // SAFETY: 没有菜单就是空的
    let menu = unsafe { GetMenu(window) };
    let mut all = vec![];
    if count(menu) > 0 {
        walk(window, menu, "", &[], work, &mut all);
    }
    if all.is_empty() && let Some(ask) = front::automation() {
        all.extend(drawn(&ask, window).into_iter().take(MOST).filter_map(|(path, one)| {
            // SAFETY: 对方没了就答失败
            let (keys, on) = unsafe { (one.CurrentAcceleratorKey().map(|keys| keys.to_string()).unwrap_or_default(), one.CurrentIsEnabled().is_ok_and(|on| on.as_bool())) };
            Some(Item { path, titles: vec![Some(name(&one)).filter(|name| !name.is_empty())?], keys, on, checked: false })
        }));
    }
    let only = data["keys"] == true;
    let mut known = std::collections::HashMap::new();
    let items: Vec<Value> = all.into_iter().filter(|one| !only || !one.keys.is_empty()).map(|one| {
        // 父级的名字反复出现，算过就记着
        let find: Vec<String> = one.titles.iter().map(|title| known.entry(title.clone()).or_insert_with(|| findable(title)).clone()).collect();
        json!({ "path": one.path, "titles": one.titles, "find": find, "keys": one.keys, "on": one.on, "checked": one.checked })
    }).collect();
    Ok(json!({ "pid": app.pid, "app": front::name(&app), "id": app.id, "icon": panes::shown_icon(&app), "items": items }))
}

// 任务栏右边的图标

/// 上次列出来的：第几个对应系统给它的编号和名字。点的时候照这个找，图标挪了位置也不会点错。
static SEEN: Mutex<Vec<(Vec<i32>, String)>> = Mutex::new(vec![]);

fn runtime(one: &IUIAutomationElement) -> Vec<i32> {
    // SAFETY: 读完就还给系统
    unsafe {
        let Ok(list) = one.GetRuntimeId() else { return vec![] };
        let (mut data, list): (_, *const SAFEARRAY) = (std::ptr::null_mut(), list);
        let count = SafeArrayGetUBound(list, 1).map_or(0, |last| last + 1).max(0) as usize;
        let mut out = vec![];
        if SafeArrayAccessData(list, &mut data).is_ok() {
            out = std::slice::from_raw_parts(data.cast::<i32>(), count).to_vec();
            _ = SafeArrayUnaccessData(list);
        }
        _ = SafeArrayDestroy(list);
        out
    }
}
/// 10 的图标在 `TrayNotifyWnd` 的工具条里，藏着的在另一个窗口；11 画在任务栏里，图标的编号叫 `NotifyItemIcon`。
fn icons(ask: &IUIAutomation) -> Vec<(Vec<i32>, String, IUIAutomationElement)> {
    let mut all = vec![];
    // SAFETY: 没有这个窗口就答失败
    unsafe {
        let bar = FindWindowW(w!("Shell_TrayWnd"), None).unwrap_or_default();
        let old = FindWindowExW(Some(bar), None, w!("TrayNotifyWnd"), None).and_then(|tray| FindWindowExW(Some(tray), None, w!("SysPager"), None)).and_then(|pager| FindWindowExW(Some(pager), None, w!("ToolbarWindow32"), None));
        let more = FindWindowW(w!("NotifyIconOverflowWindow"), None).and_then(|more| FindWindowExW(Some(more), None, w!("ToolbarWindow32"), None));
        for window in [old, more].into_iter().flatten() {
            all.extend(ask.ElementFromHandle(window).ok().map(|bar| found(ask, &bar, TreeScope_Children, &[UIA_ButtonControlTypeId])).unwrap_or_default());
        }
        let flown = FindWindowW(w!("TopLevelWindowForOverflowXamlIsland"), None);
        for window in [Ok(bar), flown].into_iter().flatten().filter(|_| all.is_empty()).collect::<Vec<_>>() {
            let Ok(top) = ask.ElementFromHandle(window) else { continue };
            all.extend(found(ask, &top, TreeScope_Descendants, &[UIA_ButtonControlTypeId]).into_iter().filter(|one| one.CurrentAutomationId().is_ok_and(|id| id == "NotifyItemIcon")));
        }
    }
    all.into_iter().map(|one| (runtime(&one), name(&one), one)).filter(|one| !one.1.is_empty()).collect()
}
fn explorer() -> u32 {
    // SAFETY: 没有这个窗口就是空的
    front::pid_of(unsafe { FindWindowW(w!("Shell_TrayWnd"), None) }.unwrap_or_default())
}
fn trays(_: &Value, work: &Work) -> Done {
    line::aware();
    let ask = front::automation().ok_or_else(|| Trouble("unsupported:".into()))?;
    let (all, pid) = (icons(&ask), explorer());
    if !all.is_empty() && !work.stopped() {
        work.say(all.iter().enumerate().map(|(n, (_, name, _))| {
            // 名字常常有好几行，第一行才是它叫什么
            let name = name.lines().next().unwrap_or_default();
            json!({ "pid": pid, "n": n, "app": name, "titles": [name], "find": [findable(name)], "icon": "" })
        }).collect());
    }
    *lock(&SEEN) = all.into_iter().map(|(id, name, _)| (id, name)).collect();
    Ok(json!([]))
}
/// `app` 是记住的名字：资源管理器重开、图标多了少了以后，编号就对不上了，按名字找。
fn press_icon(n: usize, app: &str) -> Done {
    let gone = || Trouble("gone:icon".into());
    let id = lock(&SEEN).get(n).map(|one| one.0.clone()).unwrap_or_default();
    let ask = front::automation().ok_or_else(|| Trouble("unsupported:".into()))?;
    let all = icons(&ask);
    let named = |one: &(Vec<i32>, String, IUIAutomationElement)| app.is_empty() || one.1.lines().next() == Some(app);
    let at = all.iter().position(|one| !id.is_empty() && one.0 == id && named(one)).or_else(|| all.iter().position(|one| !app.is_empty() && named(one)));
    let one = &all[at.ok_or_else(gone)?];
    press_it(&one.2)
}

/// 点菜单里的一条（`path` 和 `title`），或者任务栏右边的第 `n` 个图标。
fn press(data: &Value, _: &Work) -> Done {
    if let Some(n) = data["n"].as_u64() {
        line::aware();
        return press_icon(n as usize, data["app"].as_str().unwrap_or_default());
    }
    let text = |name: &str| data[name].as_str().filter(|text| !text.is_empty()).ok_or_else(|| Trouble(format!("failed:{name}")));
    let (path, title) = (text("path")?, text("title")?);
    let window = target(data)?;
    // SAFETY: 只读
    if unsafe { IsHungAppWindow(window) }.as_bool() {
        return Err(quiet(&app_of(window)));
    }
    if !path.starts_with('u') {
        return choose(window, path, title);
    }
    let changed = || Trouble("failed:menuChanged".into());
    let ask = front::automation().ok_or_else(changed)?;
    let (_, one) = drawn(&ask, window).into_iter().find(|one| one.0 == path && name(&one.1) == title).ok_or_else(changed)?;
    press_it(&one)
}

/// Windows 截别的窗口、看别的窗口的小图不用授权。
fn may_see(_: &Value, _: &Work) -> Done {
    Ok(json!(true))
}
pub const JOBS: &[Job] = &[once("elements.menus", menus), once("elements.trays", trays), once("elements.press", press), once("screen.access", may_see), once("screen.allow", may_see)];

#[cfg(test)]
mod tests {
    use super::*;

    /// 自己建一份菜单来读，不碰别人的窗口，也不露面。
    #[test]
    fn reads_a_menu_all_the_way_down() {
        // SAFETY: 自己建的菜单，用完就删；子菜单跟着没
        unsafe {
            let (bar, file, more) = (CreateMenu().unwrap(), CreatePopupMenu().unwrap(), CreatePopupMenu().unwrap());
            AppendMenuW(more, MF_STRING | MF_CHECKED, 7, w!("最近的一份")).unwrap();
            AppendMenuW(file, MF_STRING, 5, w!("保存(&S)\tCtrl+S")).unwrap();
            AppendMenuW(file, MF_SEPARATOR, 0, None).unwrap();
            AppendMenuW(file, MF_STRING | MF_GRAYED, 6, w!("&Undo")).unwrap();
            AppendMenuW(file, MF_POPUP, more.0 as usize, w!("打开最近的(&R)")).unwrap();
            AppendMenuW(bar, MF_POPUP, file.0 as usize, w!("文件(&F)")).unwrap();
            let mut all = vec![];
            walk(HWND::default(), bar, "", &[], &crate::tests::idle(), &mut all);
            let seen: Vec<_> = all.iter().map(|one| (one.path.as_str(), one.titles.join("/"), one.keys.as_str(), one.on, one.checked)).collect();
            assert_eq!(seen, [("0.0", "文件/保存".into(), "Ctrl+S", true, false), ("0.2", "文件/Undo".into(), "", false, false), ("0.3.0", "文件/打开最近的/最近的一份".into(), "", true, true)]);
            DestroyMenu(bar).unwrap();
        }
    }
    #[test]
    fn nothing_is_pressed_when_it_is_not_there() {
        let work = crate::tests::idle();
        let failed = |data: Value| press(&data, &work).unwrap_err().0;
        assert_eq!(failed(json!({ "pid": 4294967295u32, "path": "0.1", "title": "没有" })), "gone:app");
        assert_eq!(failed(json!({ "pid": 0, "path": "", "title": "x" })), "failed:path");
        assert_eq!(failed(json!({ "pid": 0, "n": 9999 })), "gone:icon");
        assert_eq!(choose(HWND::default(), "0.1", "没有"), Err(Trouble("failed:menuChanged".into())));
        assert_eq!(may_see(&Value::Null, &work), Ok(json!(true)));
    }
}
