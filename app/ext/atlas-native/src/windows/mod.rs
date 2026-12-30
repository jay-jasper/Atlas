//! 移动别的应用的窗口：`windows.*` 这几个函数。

#[cfg_attr(windows, path = "../win/ax.rs")]
pub mod ax;
pub mod geometry;
mod gesture;
mod hold;
#[cfg_attr(windows, path = "../win/mouse.rs")]
mod mouse;
#[cfg_attr(windows, path = "../win/overlay.rs")]
mod overlay;
pub mod pick;
mod screens;
pub mod snap;
mod stash;

use std::{
    collections::BTreeMap,
    path::Path,
    rc::Rc,
    sync::Mutex,
};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::tools::{emit, runner};
use ax::Allowed;
use geometry::{Rect, place, screen_of};

/// 登记了拖到边缘的工具。
static SNAPPING: Mutex<Option<String>> = Mutex::new(None);

#[derive(Deserialize)]
struct Move {
    id: u32,
    /// 屏幕的比例。
    frame: Option<Rect>,
    /// 确切的位置。
    bounds: Option<Rect>,
    #[serde(default)]
    gap: f64,
    #[serde(default)]
    margin: f64,
    /// 第几块屏；没写就是窗口现在在的那块。
    screen: Option<usize>,
}

/// Atlas 用比例放好的窗口和当时的位置，拖中间那条边时一起变。
static PLACED: Mutex<BTreeMap<u32, Rect>> = Mutex::new(BTreeMap::new());

fn placed(id: u32, at: Option<Rect>) {
    let mut all = PLACED.lock().unwrap_or_else(|e| e.into_inner());
    match at {
        Some(at) => _ = all.insert(id, at),
        None => _ = all.remove(&id),
    }
    // 窗口编号一直变大，最小的是最旧的
    while all.len() > 200 {
        all.pop_first();
    }
}

fn is_placed(id: u32, now: Rect) -> bool {
    PLACED.lock().unwrap_or_else(|e| e.into_inner()).get(&id).is_some_and(|at| at.near(&now, 2.0))
}

/// 一个窗口给工具看的样子。`folder` 有的话带上图标。
fn describe(w: &ax::Listed, screens: &[geometry::Screen], icons: Option<&Path>) -> Option<Value> {
    let app = ax::program(w.pid).filter(|_| ax::regular(w.pid))?;
    let window = ax::handle(w.id).ok()?;
    let icon = icons.and_then(|folder| crate::apps::icon(app.path.as_ref()?, folder)).map(|p| p.to_string_lossy().into_owned());
    Some(json!({
        "id": w.id, "app": app.id, "name": app.name,
        "title": window.title(), "bounds": w.bounds, "screen": screen_of(screens, w.bounds), "icon": icon,
    }))
}

/// 在工作线程上调用。`folder` 是工具存数据的文件夹。
pub fn call(tool: &str, folder: &Path, name: &str, data: Value) -> Result<Value, String> {
    if ax::allowed() == Allowed::None && !matches!(name, "windows.snap" | "windows.status" | "windows.openTiling" | "windows.screens" | "windows.icons" | "windows.open") {
        return Err("system:accessibility".into());
    }
    let id = data["id"].as_u64().unwrap_or_default() as u32;
    match name {
        "windows.front" => {
            let window = ax::front_window()?;
            let screens = ax::screens();
            Ok(json!({
                "id": window.id, "app": window.app, "name": window.name, "bounds": window.bounds,
                "screen": screen_of(&screens, window.bounds), "screens": screens,
            }))
        }
        "windows.move" => {
            gesture::cancel();
            let order: Move = serde_json::from_value(data).map_err(|e| e.to_string())?;
            let target = match (order.bounds, order.frame) {
                (Some(bounds), _) => bounds,
                (None, Some(frame)) => {
                    let screens = ax::screens();
                    let now = || ax::listed_one(order.id).map_or(0, |w| screen_of(&screens, w.bounds));
                    let area = screens.get(order.screen.unwrap_or_else(now)).ok_or("window:gone")?.area;
                    place(area, frame, order.gap, order.margin)
                }
                (None, None) => return Err("windows.move: frame or bounds".into()),
            };
            if !target.is_finite() {
                return Err("windows.move: not a number".into());
            }
            stash::restore(Some(order.id));
            let (before, bounds) = ax::move_window(order.id, target)?;
            placed(order.id, order.frame.map(|_| bounds));
            Ok(json!({ "before": before, "bounds": bounds, "target": target }))
        }
        "windows.list" => {
            let screens = ax::screens();
            Ok(ax::listed().iter().filter_map(|w| describe(w, &screens, None)).collect())
        }
        "windows.screens" => {
            screens::follow(tool);
            Ok(ax::screens().iter().zip(ax::screen_ids()).map(|(s, id)| json!({ "id": id, "frame": s.frame, "area": s.area })).collect())
        }
        "windows.open" => Ok(json!(crate::apps::open_quietly(data["app"].as_str().unwrap_or_default()))),
        "windows.icons" => {
            let cache = folder.join("icons");
            let apps = data["apps"].as_array().into_iter().flatten().filter_map(Value::as_str).take(100);
            Ok(apps.filter_map(|app| Some((app.to_owned(), json!(crate::tools::calls::icon_of(app, &cache)?)))).collect::<serde_json::Map<_, _>>().into())
        }
        "windows.fullScreen" => ax::handle(id).map(|w| w.toggle_full_screen()).map(Value::from),
        // 只有 Windows 有：别人的窗口浮在最上面
        #[cfg(windows)]
        "windows.onTop" => ax::on_top(id, data["on"].as_bool()).map(|on| json!({ "on": on })),
        "windows.minimize" => ax::handle(id).map(|w| w.minimize()).map(Value::from),
        "windows.raise" => ax::handle(id).map(|w| w.raise()).map(Value::from),
        "windows.stash" => {
            stash::recover(folder);
            // 再按一次就放回来
            if stash::is_stashed(id) {
                stash::restore(Some(id));
                return Ok(json!({ "stashed": false }));
            }
            stash::stash(id, data["left"].as_bool())?;
            Ok(json!({ "stashed": true }))
        }
        "windows.unstash" => Ok(json!(stash::restore(None))),
        "windows.snap" => {
            let rules: snap::Rules = serde_json::from_value(data).map_err(|e| e.to_string())?;
            stash::recover(folder);
            set_snap(tool, Some(rules));
            Ok(Value::Null)
        }
        "windows.status" => {
            Ok(json!({ "allowed": ax::allowed().name(), "systemSnap": ax::system_snap() }))
        }
        "windows.openTiling" => {
            ax::open_tiling();
            Ok(Value::Null)
        }
        _ => Err(format!("unknown:{name}")),
    }
}

/// Atlas 要退出了：收起的窗口都放回来。
pub fn leave() {
    stash::restore(None);
}

/// 只补一半时，另一半能放哪些窗口：同一块屏上的，不算 `id` 自己。
pub fn others(id: u32, icons: &Path) -> Vec<Value> {
    let screens = ax::screens();
    let all = ax::listed();
    let Some(screen) = all.iter().find(|w| w.id == id).map(|w| screen_of(&screens, w.bounds)) else { return vec![] };
    all.iter().filter(|w| w.id != id && screen_of(&screens, w.bounds) == screen).filter_map(|w| describe(w, &screens, Some(icons))).collect()
}

fn set_snap(tool: &str, rules: Option<snap::Rules>) {
    let tool = tool.to_owned();
    *SNAPPING.lock().unwrap_or_else(|e| e.into_inner()) = rules.is_some().then(|| tool.clone());
    let (keys, ignore) = rules.as_ref().map(|r| (r.drag.clone(), r.ignore.clone())).unwrap_or_default();
    hold::set(&keys, ignore);
    runner::on_main(move |main| {
        let Some(rules) = rules else {
            snap::set(main, None);
            return gesture::set(None);
        };
        let owner = tool.clone();
        let dropped: snap::Dropped = Rc::new(move |id, target: Option<Rect>, by| {
            let tool = tool.clone();
            crate::tools::calls::work(&tool.clone(), move || {
                let Some(target) = target else {
                    _ = ax::handle(id).map(|w| w.minimize());
                    return;
                };
                let result = match ax::move_window(id, target) {
                    Ok((before, bounds)) => {
                        placed(id, Some(bounds));
                        json!({ "id": id, "before": before, "bounds": bounds, "target": target, "by": by })
                    }
                    Err(error) => json!({ "id": id, "error": error }),
                };
                emit(&tool, "invited", Value::Null);
                runner::send(tool, "windows.snapped".into(), result);
            });
        });
        // `⌃⌥` 也是旁白的默认修饰键，旁白开着就不用这个手势
        let reader = crate::apps::screen_reader();
        let throw = if reader { BTreeMap::new() } else { rules.throw.clone() };
        let hold = (rules.hold && !reader).then(|| Rc::new(move |on| runner::send(owner.clone(), "windows.hold".into(), json!({ "on": on }))) as Rc<dyn Fn(bool)>);
        let gestures = gesture::Rules { throw, swipe: rules.swipe, gap: rules.gap, margin: rules.margin, ignore: rules.ignore.clone(), hold };
        gesture::set(Some((gestures, dropped.clone())));
        let wanted = !rules.zones.is_empty() || rules.link || rules.center || !rules.areas.is_empty();
        snap::set(main, wanted.then_some((rules, dropped)));
    });
}

/// 工具停了，它登记的也停，收起的窗口放回来。
pub fn forget(tool: &str) {
    screens::forget(tool);
    if SNAPPING.lock().unwrap_or_else(|e| e.into_inner()).as_deref() == Some(tool) {
        set_snap(tool, None);
        // 可能在主线程上，移动窗口又要问主线程屏幕多大，所以另开一条线
        std::thread::spawn(|| stash::restore(None));
    }
}
