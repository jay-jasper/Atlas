//! 工具：清单、权限、安装记录、运行。

pub mod calls;
pub mod manifest;
pub mod permissions;
#[cfg(target_os = "macos")]
pub mod runner;
pub mod store;

use std::{
    collections::VecDeque,
    future::poll_fn,
    path::{Path, PathBuf},
    sync::Mutex,
    task::{Poll, Waker},
};

use serde_json::{Value, json};

use store::{Installed, Store};

static STORE: Mutex<Option<Store>> = Mutex::new(None);

/// 用安装记录做一件事。第一次用时打开。
pub fn with_store<R>(f: impl FnOnce(&mut Store) -> R) -> Result<R, String> {
    let mut store = STORE.lock().unwrap_or_else(|e| e.into_inner());
    if store.is_none() {
        let root = nsh_core::data_dir().ok_or("没有放数据的文件夹")?.join("tools");
        let mut opened = Store::open(&root).map_err(|e| e.to_string())?;
        opened.follow_official(&official()).map_err(|e| e.to_string())?;
        *store = Some(opened);
    }
    Ok(f(store.as_mut().expect("刚打开")))
}

/// 给界面的一条消息：哪个工具、什么事、内容。
type Event = (String, &'static str, Value);

static EVENTS: Mutex<(VecDeque<Event>, Option<Waker>)> = Mutex::new((VecDeque::new(), None));

/// 告诉界面一件事。哪个线程都能用。
pub fn emit(tool: &str, name: &'static str, data: Value) {
    let mut events = EVENTS.lock().unwrap_or_else(|e| e.into_inner());
    events.0.push_back((tool.to_owned(), name, data));
    if let Some(waker) = events.1.take() {
        waker.wake();
    }
}

/// 等下一条消息。只有界面一处在等。
pub async fn next_event() -> Event {
    poll_fn(|cx| {
        let mut events = EVENTS.lock().unwrap_or_else(|e| e.into_inner());
        match events.0.pop_front() {
            Some(event) => Poll::Ready(event),
            None => {
                events.1 = Some(cx.waker().clone());
                Poll::Pending
            }
        }
    })
    .await
}

/// 给界面看的一个工具。
pub fn describe(id: &str, tool: &Installed, chinese: bool) -> Value {
    let mut all = json!({
        "id": id, "source": tool.source, "enabled": tool.enabled, "folder": tool.folder,
        "problem": tool.problem.as_ref().map(|(key, detail)| json!({ "key": key, "detail": detail })),
    });
    let Some(m) = &tool.manifest else { return all };
    let file = |path: &str| tool.folder.join(path);
    let commands = tool.commands().map(|c| {
        let mut keywords: Vec<&str> = c.title.all();
        keywords.extend(c.keywords.iter().map(String::as_str));
        json!({
            "id": c.id, "title": c.title.pick(chinese), "keywords": keywords, "mode": c.mode, "hotkey": tool.hotkey(&c.id),
            "custom": tool.custom.contains(c), "search": c.search, "accepts": c.accepts, "icon": c.icon.as_deref().map(file), "preview": c.preview, "window": c.window,
        })
    });
    let values = tool.setting_values();
    let settings = m.settings.iter().map(|s| {
        let options = s.options.iter().map(|o| match o {
            manifest::Choice::Plain(text) => json!({ "value": text, "title": text }),
            manifest::Choice::Named { value, title } => json!({ "value": value, "title": title.pick(chinese) }),
        });
        json!({
            "id": s.id, "type": s.kind, "title": s.title.pick(chinese), "note": s.note.as_ref().map(|n| n.pick(chinese)),
            "options": options.collect::<Vec<_>>(), "value": values[&s.id],
        })
    });
    let permissions = m.permissions.iter().map(|(name, why)| {
        json!({
            "name": name, "why": why.pick(chinese), "sensitive": permissions::level(name) == Some(permissions::Level::Sensitive),
            "decision": tool.grants.get(name),
        })
    });
    let rest = json!({
        "name": m.name.pick(chinese), "summary": m.summary.pick(chinese), "version": m.version, "category": m.category,
        "background": m.background, "sync": m.sync.as_ref().map(|what| json!({ "on": tool.sync, "what": what.pick(chinese) })), "home": m.home, "widget": m.widget, "color": m.color, "commands": commands.collect::<Vec<_>>(),
        "settings": settings.collect::<Vec<_>>(), "permissions": permissions.collect::<Vec<_>>(),
    });
    if let (Some(all), Value::Object(rest)) = (all.as_object_mut(), rest) {
        all.extend(rest);
    }
    all
}

/// 工具给首页卡片的内容。只留认识的字段，太长的截断，图标只能是包里的。
pub fn widget(tool: &Installed, data: &Value) -> Result<Value, String> {
    if !tool.manifest.as_ref().is_some_and(|m| matches!(m.widget, Some(manifest::Widget::Given(_)))) {
        return Err("widget".into());
    }
    let short = |value: &Value| value.as_str().map(|text| text.chars().take(120).collect::<String>());
    let rows = data["rows"].as_array().map(Vec::as_slice).unwrap_or_default();
    let rows = rows.iter().take(manifest::WIDGET_ROWS).filter_map(|row| {
        let icon = row["icon"].as_str().filter(|path| manifest::is_inside(path)).map(|path| tool.folder.join(path));
        let image = row["image"].as_str().filter(|src| src.starts_with("data:image/") && src.len() < 200_000);
        let id = row["id"].as_str().filter(|id| id.len() <= 200)?;
        Some(json!({ "id": id, "title": short(&row["title"])?, "note": short(&row["note"]), "color": short(&row["color"]), "icon": icon, "image": image }))
    });
    Ok(json!({ "rows": rows.collect::<Vec<_>>(), "note": short(&data["note"]), "empty": short(&data["empty"]) }))
}

/// 文件夹里的工具，还没装。
pub fn inspect(folder: &Path, chinese: bool) -> Value {
    let mut tool = Installed::unknown(folder);
    tool.reload();
    let id = tool.manifest.as_ref().map(|m| m.id.clone()).unwrap_or_default();
    describe(&id, &tool, chinese)
}

/// 改一个工具的记录。
pub fn change(id: &str, f: impl FnOnce(&mut Installed)) -> Result<(), String> {
    match with_store(|store| store.change(id, f))? {
        Ok(true) => Ok(()),
        Ok(false) => Err(format!("no such tool: {id}")),
        Err(error) => Err(error.to_string()),
    }
}

/// 停掉一个工具的引擎。
pub fn stop(id: &str) {
    #[cfg(target_os = "macos")]
    runner::stop(id.to_owned());
    #[cfg(not(target_os = "macos"))]
    let _ = id;
}

/// 随 Atlas 一起来的工具所在的文件夹。
/// 打包好的在 `Contents/Resources/tools/` 里，开发时在仓库的 `tools/*/dist` 里。
pub fn official() -> Vec<PathBuf> {
    let packaged = std::env::current_exe().ok().and_then(|exe| Some(exe.canonicalize().ok()?.parent()?.parent()?.join("Resources/tools")));
    let (root, inner) = match packaged.filter(|p| p.is_dir()) {
        Some(root) => (root, ""),
        None if cfg!(debug_assertions) => (Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools"), "dist"),
        None => return vec![],
    };
    let Ok(entries) = root.canonicalize().and_then(std::fs::read_dir) else { return vec![] };
    let mut found: Vec<_> = entries.flatten().map(|e| e.path().join(inner)).filter(|p| p.join("atlas.json").exists()).collect();
    found.sort();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widget_content_is_checked() {
        let mut tool = Installed::unknown(Path::new("/tools/a"));
        let mut sample = manifest::tests::sample();
        tool.manifest = manifest::parse(&sample.to_string()).ok();
        assert!(widget(&tool, &json!({ "rows": [] })).is_err()); // 清单没写 `list`
        sample["background"] = json!(true);
        sample["widget"] = json!("list");
        tool.manifest = manifest::parse(&sample.to_string()).ok();
        let row = json!({ "id": "1", "title": "字".repeat(500), "icon": "../../etc/x.svg", "image": "https://example.com/a.png", "more": 1 });
        let good = json!({ "id": "2", "title": "b", "icon": "assets/b.svg", "image": "data:image/png;base64,AA" });
        let all = widget(&tool, &json!({ "rows": [row, good, { "title": "没有编号" }, {}, {}, { "id": "6", "title": "太多了" }] })).unwrap();
        assert_eq!(all["rows"].as_array().unwrap().len(), 2);
        assert_eq!(all["rows"][0]["title"].as_str().unwrap().chars().count(), 120);
        assert!(all["rows"][0]["icon"].is_null() && all["rows"][0]["image"].is_null() && all["rows"][0].get("more").is_none());
        assert_eq!((&all["rows"][1]["icon"], &all["rows"][1]["image"]), (&json!("/tools/a/assets/b.svg"), &json!("data:image/png;base64,AA")));
    }
}
