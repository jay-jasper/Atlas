//! 开着的应用：有哪些、谁在最前、开了和退了，请它退出、藏起来。
//! “开着”是有窗口（最小化的也算）。关到右下角的不算开着，系统不说谁在那里。

use std::{collections::{HashMap, HashSet}, thread::sleep, time::Duration};

use serde_json::{Value, json};
use windows::Win32::UI::WindowsAndMessaging::{SW_MINIMIZE, ShowWindowAsync};

use super::{
    Job, apps_rules, installed, once,
    programs::{self, App, apps, close, guarded, kill, ours, program, title, trouble},
    stays,
    who::{self, One},
};
use crate::{Done, Work};

fn about(app: &App, front: Option<u32>, side: u32) -> Value {
    let mut one = json!({ "pid": app.one.pid, "id": app.program.id, "name": app.name, "path": app.program.path, "hidden": app.hidden, "front": front == Some(app.one.pid) });
    if side > 0 {
        one["icon"] = json!(programs::icon(&programs::face(&app.program), side).unwrap_or_default());
    }
    one
}
/// 最前面的是哪个进程。点了任务栏、正在切换、Atlas 自己在最前时是空的。
fn front() -> Option<u32> {
    let window = who::front()?;
    if ["Shell_TrayWnd", "Shell_SecondaryTrayWnd", "XamlExplorerHostIslandWindow", "ForegroundStaging", "MultitaskingViewFrame", "Windows.UI.Core.CoreWindow"].contains(&&*who::class(window)) {
        return None;
    }
    programs::owner(window).filter(|pid| !ours(*pid))
}
/// Atlas 的面板会盖到最前面，这时算它下面那个。
fn front_of(all: &[App]) -> Option<u32> {
    front().or_else(|| all.iter().find(|app| !app.hidden).map(|app| app.one.pid))
}
/// 能请它退出的：资源管理器管着桌面，不算。
fn quittable() -> Vec<App> {
    apps().into_iter().filter(|app| app.program.id != "explorer.exe").collect()
}
/// 只在右下角的。Windows 11 记着哪些程序放过图标，和正在运行的对一下；Windows 10 没有这份记录，就没有。
fn trays(shown: &HashSet<u32>) -> Vec<App> {
    let Ok(list) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(r"Control Panel\NotifyIconSettings") else { return vec![] };
    // 前面可能是系统文件夹的编号，只留后面那段
    let places: Vec<String> = list.enum_keys().flatten().filter_map(|key| list.open_subkey(key).ok()?.get_value::<String, _>("ExecutablePath").ok()).map(|path| path.rsplit_once('}').map_or(path.clone(), |(_, rest)| rest.to_owned()).to_lowercase()).filter(|path| path.len() > 4).collect();
    let (me, mut seen) = (std::process::id(), HashSet::new());
    let all = who::table();
    let session = all.iter().find(|one| one.pid == me).map_or(0, |one| one.session);
    all.iter().filter(|one| one.session == session && !shown.contains(&one.pid)).filter_map(|one| {
        let program = program(one)?;
        let path = program.path.to_string_lossy().to_lowercase();
        let good = !apps_rules::is_system(&path, &programs::windows_folder()) && places.iter().any(|place| path.ends_with(place.as_str())) && seen.insert(path);
        good.then(|| App { one: one.clone(), name: title(&program), program, hidden: true, windows: vec![] })
    }).collect()
}
/// 有窗口的应用；`all` 连右下角的也算，`mayQuit` 只要能请它退出的，按名字排。
fn running(data: &Value, _: &Work) -> Done {
    let side = data["icons"].as_f64().unwrap_or(0.0).clamp(0.0, 256.0) as u32;
    let mut all = if data["mayQuit"] == true { quittable() } else { apps() };
    let front = front_of(&all);
    if data["mayQuit"] == true {
        all.sort_by_key(|app| app.name.to_lowercase());
    } else if data["all"] == true {
        all.extend(trays(&all.iter().map(|app| app.one.pid).collect()));
    }
    Ok(all.iter().map(|app| about(app, front, side)).collect())
}
/// 说一句 `{what: "front" | "opened" | "quit", app}`，一开始先说最前面的是谁。
/// 每 0.2 秒看一眼谁在最前，几乎不花时间；开了、退了的一秒看一次。
fn listen(_: &Value, work: &Work) -> Done {
    let mut known: HashMap<u32, App> = apps().into_iter().map(|app| (app.one.pid, app)).collect();
    let mut gone: HashSet<u32> = HashSet::new();
    let mut last = None;
    for turn in 1u32.. {
        if work.stopped() {
            break;
        }
        let now = front().filter(|pid| last != Some(*pid));
        if turn % 5 == 0 || now.is_some_and(|pid| !known.contains_key(&pid)) {
            let all: HashMap<u32, App> = apps().into_iter().map(|app| (app.one.pid, app)).collect();
            let alive: HashSet<u32> = who::table().iter().map(|one| one.pid).collect();
            // 关了启动画面、还没开大窗口的那一下不算退：还活着的，连着两次没有窗口才算
            let lost: HashSet<u32> = known.keys().filter(|pid| !all.contains_key(pid)).copied().collect();
            for pid in lost.iter().filter(|pid| gone.contains(pid) || !alive.contains(pid)) {
                if let Some(app) = known.remove(pid) {
                    work.say(json!({ "what": "quit", "app": about(&app, None, 0) }));
                }
            }
            gone = lost;
            for (pid, app) in all {
                if !known.contains_key(&pid) {
                    work.say(json!({ "what": "opened", "app": about(&app, now, 0) }));
                }
                known.insert(pid, app);
            }
        }
        if let Some(pid) = now && let Some(app) = known.get(&pid) {
            last = Some(pid);
            work.say(json!({ "what": "front", "app": about(app, now, 0) }));
        }
        sleep(Duration::from_millis(200));
    }
    Ok(Value::Null)
}

/// 返回还没退的，最多等五秒。没有窗口了就算退了，和 `running` 说的一样：很多应用关了窗口还留在右下角。
fn leave(all: Vec<App>, force: bool, work: &Work) -> Result<Vec<App>, crate::Trouble> {
    // 先都看过再动手，免得动了一半才说不行
    if force && all.iter().any(|app| guarded(&app.one)) {
        return Err(trouble("denied:process.guarded"));
    }
    for app in &all {
        if force {
            // 没结束成的，下面会算在还没退的里
            _ = kill(&app.one);
        } else {
            app.windows.iter().for_each(|window| _ = close(*window));
        }
    }
    let mut left = all;
    for _ in 0..25 {
        let now: HashSet<(u32, u64)> = apps().iter().map(|app| (app.one.pid, app.one.born)).collect();
        left.retain(|app| now.contains(&(app.one.pid, app.one.born)));
        if left.is_empty() || work.stopped() {
            break;
        }
        sleep(Duration::from_millis(200));
    }
    Ok(left)
}
/// 请它退出；`force` 是强制。退了没有。`apps` 是一次请几个，返回还没退的。
fn quit(data: &Value, work: &Work) -> Done {
    let force = data["force"] == true;
    if let Some(wanted) = data["apps"].as_array() {
        // 进程号会给别的程序重用，加上应用的编号才认得准
        let keys: HashSet<(u64, &str)> = wanted.iter().map(|one| (one["pid"].as_u64().unwrap_or(0), one["id"].as_str().unwrap_or_default())).collect();
        let all = quittable().into_iter().filter(|app| keys.contains(&(app.one.pid.into(), app.program.id.as_str()))).collect();
        let left = leave(all, force, work)?;
        let front = front();
        return Ok(left.iter().map(|app| about(app, front, 0)).collect());
    }
    let id = id_of(data)?;
    if id == "explorer.exe" {
        return Err(trouble("denied:process.guarded"));
    }
    Ok(json!(leave(quittable().into_iter().filter(|app| app.program.id == id).collect(), force, work)?.is_empty()))
}
fn id_of(data: &Value) -> Result<&str, crate::Trouble> {
    data["id"].as_str().filter(|id| !id.is_empty()).ok_or_else(|| trouble("failed:id"))
}
/// Windows 没有“藏起来”，用最小化代替。
fn shrink(app: &App) {
    // SAFETY: 只是请窗口自己最小化，不等它
    app.windows.iter().for_each(|window| _ = unsafe { ShowWindowAsync(*window, SW_MINIMIZE) });
}
/// 没开着是 `false`。
fn hide(data: &Value, _: &Work) -> Done {
    let id = id_of(data)?;
    let all: Vec<App> = apps().into_iter().filter(|app| app.program.id == id).collect();
    all.iter().for_each(shrink);
    Ok(json!(!all.is_empty()))
}
/// 除了最前面的，都最小化。
fn hide_others(_: &Value, _: &Work) -> Done {
    let all = apps();
    let front = front_of(&all);
    let id = all.iter().find(|app| Some(app.one.pid) == front).map(|app| app.program.id.clone());
    all.iter().filter(|app| Some(&app.program.id) != id.as_ref()).for_each(shrink);
    Ok(Value::Null)
}
/// 给用户挑应用用的：开始菜单里的全部，正在运行的排前面。
fn all(_: &Value, work: &Work) -> Done {
    let mut found: Vec<(String, String, String)> = apps().into_iter().map(|app| (app.program.id.clone(), app.name, programs::face(&app.program))).collect();
    let mut menu = installed::menu();
    menu.sort_by_key(|one| one.name.to_lowercase());
    // 开始菜单里的名字更准，开着的也用它
    for one in &mut found {
        if let Some(known) = menu.iter().find(|known| known.id == one.0) {
            one.1.clone_from(&known.name);
        }
    }
    found.extend(menu.into_iter().map(|one| (one.id, one.name, one.place)));
    let mut seen = HashSet::new();
    Ok(found.into_iter().filter(|(id, ..)| seen.insert(id.clone())).map_while(|(id, name, place)| (!work.stopped()).then(|| json!({ "id": id, "name": name, "icon": programs::icon(&place, 32).unwrap_or_default() }))).collect())
}
/// 正在运行的程序都在哪、都是哪些应用，小写。
pub fn open_now() -> (HashSet<String>, HashSet<String>) {
    let all: Vec<_> = who::table().iter().filter_map(|one: &One| program(one)).collect();
    (all.iter().map(|one| one.path.to_string_lossy().to_lowercase()).collect(), all.into_iter().filter(|one| one.store).map(|one| one.id).collect())
}

pub const JOBS: &[Job] = &[once("apps.running", running), stays("apps.onChange", listen), once("apps.quit", quit), once("apps.hide", hide), once("apps.hideOthers", hide_others), once("apps.all", all)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    /// 不关、不藏任何真的应用。
    #[test]
    fn only_touches_what_was_asked_for() {
        let id = json!({ "id": "没有这个应用.exe" });
        assert_eq!((quit(&id, &idle()).unwrap(), hide(&id, &idle()).unwrap()), (json!(true), json!(false)));
        assert_eq!(quit(&json!({ "apps": [{ "pid": 1, "id": "a.exe" }] }), &idle()).unwrap(), json!([]));
        assert_eq!(quit(&json!({ "id": "explorer.exe", "force": true }), &idle()).unwrap_err().0, "denied:process.guarded");
        assert!(quit(&json!({}), &idle()).is_err());
    }

    #[test]
    fn never_lists_itself() {
        for data in [json!({}), json!({ "all": true }), json!({ "mayQuit": true })] {
            let found = running(&data, &idle()).unwrap();
            assert!(found.as_array().unwrap().iter().all(|one| one["pid"] != std::process::id() && !one["id"].as_str().unwrap().is_empty()));
        }
    }

    #[test]
    fn stops_listening_at_once() {
        let work = idle();
        work.stop();
        assert_eq!(listen(&Value::Null, &work).unwrap(), Value::Null);
    }
}
