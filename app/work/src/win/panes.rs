//! 列窗口、切过去、关掉。对应 `app/senses/SwitcherPanes.swift` 和 `Switcher.swift` 的 `PaneJobs`。
//!
//! 别的虚拟桌面上的窗口，系统说是“盖住了”的；商店应用在后台也是。两样要再问一次它在不在现在的桌面才分得开。
//! Windows 的应用没有窗口就等于没开着，所以没有 `empty`，`bare` 不起作用。

use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex},
    thread::sleep,
    time::Duration,
};

use base64::Engine;
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, SIZE, WPARAM},
        Graphics::{Dwm::*, Gdi::DeleteObject},
        System::{
            Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
            Threading::{AttachThreadInput, GetCurrentThreadId},
        },
        UI::{Shell::*, WindowsAndMessaging::*},
    },
    core::{BOOL, GUID, HSTRING},
};

use super::{
    Job,
    front::{self, App, app_of, attribute, bounds, id_of, lock, ours, window},
    line::{self, com},
    menus_rules::searchable,
    once,
    paint::Pixels,
    switcher_rules::{Pane, Spot, ordered},
};
use crate::{Done, Trouble, Work};

fn all() -> Vec<HWND> {
    unsafe extern "system" fn add(window: HWND, all: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumWindows` 期间叫，`all` 一直在
        unsafe { &mut *(all.0 as *mut Vec<HWND>) }.push(window);
        true.into()
    }
    let mut all: Vec<HWND> = vec![];
    // SAFETY: 同上
    _ = unsafe { EnumWindows(Some(add), LPARAM(&raw mut all as isize)) };
    all
}
/// 是不是在别的桌面。商店应用的空壳不在任何桌面上。
fn elsewhere(desktops: Option<&IVirtualDesktopManager>, window: HWND) -> bool {
    // SAFETY: 窗口没了只是答失败
    desktops.is_some_and(|all| unsafe { all.IsWindowOnCurrentVirtualDesktop(window).is_ok_and(|here| !here.as_bool()) && all.GetWindowDesktopId(window).is_ok_and(|id| id != GUID::zeroed()) })
}
/// 用户能切过去的窗口，和系统自己的 Alt+Tab 列的差不多。
fn look(window: HWND, desktops: Option<&IVirtualDesktopManager>) -> Option<Pane> {
    // SAFETY: 都是只读；窗口半路没了就答空的
    let (small, style, extra, owned) = unsafe {
        if !IsWindowVisible(window).as_bool() {
            return None;
        }
        let owned = GetWindow(window, GW_OWNER).is_ok_and(|owner| IsWindowVisible(owner).as_bool());
        (IsIconic(window).as_bool(), WINDOW_STYLE(GetWindowLongPtrW(window, GWL_STYLE) as u32), WINDOW_EX_STYLE(GetWindowLongPtrW(window, GWL_EXSTYLE) as u32), owned)
    };
    if !extra.contains(WS_EX_APPWINDOW) && (owned || extra.contains(WS_EX_TOOLWINDOW) || extra.contains(WS_EX_NOACTIVATE)) {
        return None;
    }
    let cloaked = attribute::<u32>(window, DWMWA_CLOAKED).unwrap_or(0);
    let away = cloaked & DWM_CLOAKED_SHELL != 0 && elsewhere(desktops, window);
    if cloaked != 0 && !away || ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow"].contains(&&*front::class(window)) {
        return None;
    }
    let (app, frame) = (app_of(window), bounds(window));
    // Atlas 的面板、提示不算，它的大窗口算
    if app.id.is_empty() || app.pid == std::process::id() || ours(app.pid) && !style.contains(WS_MINIMIZEBOX) || !small && (frame.w < 80.0 || frame.h < 60.0) {
        return None;
    }
    let spot = if away { Spot::Away } else if small { Spot::Minimized } else { Spot::Here };
    Some(Pane { id: id_of(window), pid: app.pid, app: app.id.clone(), name: front::name(&app), title: front::title(window), spot, frame })
}
/// 最近用过的在前。
pub fn listed(ignore: &Value, away: bool) -> Vec<Pane> {
    com();
    // SAFETY: 这条线已经说过要用系统组件
    let desktops: Option<IVirtualDesktopManager> = unsafe { CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_INPROC_SERVER) }.ok();
    let found = all().into_iter().filter_map(|one| look(one, desktops.as_ref()));
    ordered(found.filter(|one| (away || one.spot != Spot::Away) && !ignore.as_array().is_some_and(|all| all.iter().any(|app| *app == one.app))).collect())
}

// 图标

/// 应用的图标，同一个应用只取一次。取不到的也记着。
pub fn icon(app: &str, path: &std::path::Path, side: i32) -> Option<Arc<Pixels>> {
    static KNOWN: LazyLock<Mutex<HashMap<(String, i32), Option<Arc<Pixels>>>>> = LazyLock::new(Mutex::default);
    let key = (app.to_owned(), side);
    if let Some(known) = lock(&KNOWN).get(&key) {
        return known.clone();
    }
    let place = if app.contains('!') { HSTRING::from(format!("shell:AppsFolder\\{app}")) } else { HSTRING::from(path) };
    com();
    // SAFETY: 位图读完就删
    let found = unsafe {
        SHCreateItemFromParsingName::<_, _, IShellItemImageFactory>(&place, None).and_then(|item| item.GetImage(SIZE { cx: side, cy: side }, SIIGBF_RESIZETOFIT | SIIGBF_ICONONLY)).ok().and_then(|bitmap| {
            let image = Pixels::of_bitmap(bitmap);
            _ = DeleteObject(bitmap.into());
            image
        })
    };
    let found = found.map(Arc::new);
    lock(&KNOWN).insert(key, found.clone());
    found
}
/// 给界面显示的，32 见方。
pub fn shown_icon(app: &App) -> String {
    let png = icon(&app.id, &app.path, 32).and_then(|image| image.png());
    png.map_or(String::new(), |png| format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
}

// 切过去

/// 叫到最前面。系统只让刚收到按键的程序换最前面的窗口，所以不行就先给自己按一个没用的键，再不行就借最前面那条线的。
pub fn raise(window: HWND) {
    // SAFETY: 窗口没了只是答失败；借来的用完就还
    unsafe {
        if IsIconic(window).as_bool() {
            _ = ShowWindowAsync(window, SW_RESTORE);
        }
        if SetForegroundWindow(window).as_bool() && GetForegroundWindow() == window {
            return;
        }
        line::blank();
        if SetForegroundWindow(window).as_bool() && GetForegroundWindow() == window {
            return;
        }
        let (mine, theirs) = (GetCurrentThreadId(), GetWindowThreadProcessId(GetForegroundWindow(), None));
        // 那个应用卡着时不借，不然我们也跟着卡住
        if theirs != 0 && theirs != mine && !IsHungAppWindow(GetForegroundWindow()).as_bool() && AttachThreadInput(mine, theirs, true).as_bool() {
            _ = BringWindowToTop(window);
            _ = SetForegroundWindow(window);
            _ = AttachThreadInput(mine, theirs, false);
        }
    }
}
/// 切到这个窗口，返回切成了没有。在别的桌面的，系统会自己换过去。
pub fn go(id: u32) -> bool {
    let window = window(id);
    let pid = app_of(window).pid;
    raise(window);
    for n in 0..15 {
        // 它可能正开着一个问话的小窗，那也算到了
        // SAFETY: 没有参数
        let front = unsafe { GetForegroundWindow() };
        if front == window || pid != 0 && app_of(front).pid == pid {
            return true;
        }
        sleep(Duration::from_millis(100));
        if n == 4 {
            raise(window);
        }
    }
    false
}
/// 请它关掉，没存的它自己会问。管理员身份的窗口不收，返回 `false`。
pub fn close(id: u32) -> bool {
    // SAFETY: 只是留一句话，不等
    unsafe { PostMessageW(Some(window(id)), WM_CLOSE, WPARAM(0), LPARAM(0)) }.is_ok()
}
pub fn minimize(id: u32) {
    // SAFETY: 只是留一句话，不等
    _ = unsafe { ShowWindowAsync(window(id), SW_MINIMIZE) };
}

fn find(data: &Value) -> Result<Pane, Trouble> {
    let id = data["id"].as_u64();
    listed(&Value::Null, true).into_iter().find(|one| Some(one.id.into()) == id).ok_or_else(|| Trouble("gone:window".into()))
}
fn list(data: &Value, _: &Work) -> Done {
    line::aware();
    Ok(listed(&data["ignore"], data["away"] != false).into_iter().map(|one| {
        let find = format!("{}\n{}", searchable(&format!("{} {}", one.title, one.name)), searchable(&one.name));
        json!({ "id": one.id, "title": one.title, "name": one.name, "app": one.app, "icon": shown_icon(&app_of(window(one.id))), "spot": one.spot.name(), "find": find })
    }).collect())
}
fn go_to(data: &Value, _: &Work) -> Done {
    line::aware();
    let one = find(data)?;
    if go(one.id) { Ok(json!(true)) } else { Err(Trouble(format!("failed:cantSwitch {}", one.name))) }
}
fn close_one(data: &Value, _: &Work) -> Done {
    line::aware();
    let one = find(data)?;
    if one.spot == Spot::Away {
        return Err(Trouble("failed:elsewhere".into()));
    }
    if close(one.id) { Ok(json!(true)) } else { Err(Trouble("failed:refused".into())) }
}
pub const JOBS: &[Job] = &[once("windows.all", list), once("windows.go", go_to), once("windows.close", close_one)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_windows_without_moving_any() {
        let work = crate::tests::idle();
        // CI 上可能一个窗口都没有
        for one in list(&json!({}), &work).unwrap().as_array().unwrap() {
            assert!(one["id"].is_u64() && one["app"].is_string() && ["here", "minimized", "away"].contains(&one["spot"].as_str().unwrap()));
            assert!(one["find"].as_str().unwrap().lines().count() >= 4);
        }
        // 没有这个窗口的，什么都不做
        for f in [go_to, close_one] {
            assert_eq!(f(&json!({ "id": 0 }), &work), Err(Trouble("gone:window".into())));
        }
    }
}
