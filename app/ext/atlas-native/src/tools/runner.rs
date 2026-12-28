//! 每个工具一个引擎。引擎都在主线程上建和停。

use std::{
    cell::RefCell,
    collections::HashMap,
    path::Path,
    rc::Rc,
    sync::{LazyLock, Mutex},
};

use nsh_core::JsonValue as Value;
#[cfg(target_os = "macos")]
use nsh_platform_macos::{AppOptions, AppView, AssetBase, Bundle};
#[cfg(windows)]
use nsh_platform_windows::{AppOptions, AppView, AssetBase, Bundle};
use serde_json::{Map, json};

use super::{calls, emit, permissions, with_store};

#[cfg(target_os = "macos")]
#[path = "slot_mac.rs"]
mod slot;
#[cfg(windows)]
#[path = "../win/slot.rs"]
mod slot;
#[cfg(windows)]
pub use slot::inbox;
pub use slot::{Main, aside, later, on_main, register};

const MEMORY: usize = 128 << 20;

thread_local! {
    /// 只在主线程上用。
    static ENGINES: RefCell<HashMap<String, Rc<AppView>>> = RefCell::default();
}

/// 正在运行的引擎，没有就启动。起不来返回 `None`，并告诉界面。
fn engine(mtm: Main, id: &str) -> Option<Rc<AppView>> {
    if let Some(running) = ENGINES.with_borrow(|all| all.get(id).cloned()) {
        return Some(running);
    }
    match start(mtm, id) {
        Ok(view) => {
            ENGINES.with_borrow_mut(|all| all.insert(id.to_owned(), view.clone()));
            remember_running();
            Some(view)
        }
        Err(error) => {
            emit(id, "failed", json!({ "reason": error }));
            None
        }
    }
}

fn start(mtm: Main, id: &str) -> Result<Rc<AppView>, String> {
    let (folder, data, caps) = with_store(|store| {
        let tool = store.get(id).filter(|t| t.enabled && t.blocked.is_none()).ok_or("off")?;
        let manifest = tool.manifest.as_ref().ok_or("manifest")?;
        Ok::<_, String>((tool.folder.clone(), store.data_dir(id), permissions::capabilities(manifest, &tool.grants, &tool.hosts)))
    })??;
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    let code = std::fs::read_to_string(folder.join("bundle.js")).map_err(|e| e.to_string())?;
    let view = slot::make(mtm, options(id, &folder, &data))?;
    let host = view.host();
    host.set_params(PARAMS.lock().unwrap_or_else(|e| e.into_inner()).clone());
    for (call, _) in permissions::CALLS {
        let id = id.to_owned();
        host.handle(*call, move |mut request| {
            let data = request.take_data();
            calls::answer(&id, call, data, Box::new(move |result| request.reply(result)));
        });
    }
    let bundle = Bundle::source(code).with_app_id(Some(id)).with_capabilities_json(Some(&caps.to_string()))?;
    view.load(bundle.into());
    Ok(view)
}

fn options(id: &str, folder: &Path, data: &Path) -> AppOptions {
    let mut options = AppOptions {
        app_id: id.to_owned(),
        data_dir: Some(data.to_owned()),
        asset_base: Some(AssetBase::Directory(folder.to_owned())),
        ..AppOptions::default()
    };
    options.limits.memory_bytes = MEMORY;
    options
}

fn remember_running() {
    let ids = ENGINES.with_borrow(|all| all.keys().cloned().collect());
    if let Ok(Err(error)) = with_store(|store| store.set_running(ids)) {
        eprintln!("记不下正在运行的工具：{error}");
    }
}

/// 每个工具启动时就能读到的东西：语言、主题颜色。
static PARAMS: LazyLock<Mutex<Map<String, Value>>> = LazyLock::new(Mutex::default);

/// 工具里的文字用不用中文。
pub fn chinese() -> bool {
    PARAMS.lock().unwrap_or_else(|e| e.into_inner()).get("chinese") != Some(&json!(false))
}

/// 换了语言或主题，正在运行的也告诉它们。
pub fn set_look(look: Map<String, Value>) {
    *PARAMS.lock().unwrap_or_else(|e| e.into_inner()) = look.clone();
    on_main(move |_| {
        for engine in ENGINES.with_borrow(|all| all.values().cloned().collect::<Vec<_>>()) {
            let _ = engine.host().send("look", Value::Object(look.clone()));
        }
    });
}

/// 给工具发一件事，没在运行就先启动。
pub fn send(id: String, name: String, data: Value) {
    on_main(move |mtm| {
        if let Some(Err(error)) = engine(mtm, &id).map(|engine| engine.host().send(name, data)) {
            eprintln!("发给 {id} 失败：{error}");
        }
    });
}

/// 设置改了。没在运行的，下次启动自己会读。
pub fn settings_changed(id: String) {
    on_main(move |_| {
        let Some(engine) = ENGINES.with_borrow(|all| all.get(&id).cloned()) else { return };
        if let Ok(Some(values)) = with_store(|store| store.get(&id).map(|t| t.setting_values())) {
            let _ = engine.host().send("settings", json!(values));
        }
    });
}

/// 停掉。没在运行就什么都不做。
pub fn stop(id: String) {
    on_main(move |_| {
        if let Some(engine) = ENGINES.with_borrow_mut(|all| all.remove(&id)) {
            engine.stop();
            slot::detach(&engine);
            calls::decided(&id, None);
            crate::windows::forget(&id);
            crate::clipboard::forget(&id);
            crate::expand::forget(&id);
            crate::queue::forget(&id);
            crate::program::forget(&id);
            remember_running();
        }
    });
}
