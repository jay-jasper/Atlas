//! 工具找 Atlas 做事。每一次都查现在的授权。

use std::{
    collections::HashMap,
    sync::{
        LazyLock, Mutex,
        atomic::{AtomicU32, Ordering},
    },
};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

use super::{
    emit,
    permissions::{Decision, Verdict, check, needs},
    with_store,
};

/// 一次还没回答的调用。回答就是调用它。
pub type Reply = Box<dyn FnOnce(Result<Value, String>) + Send>;

struct Waiting {
    tool: String,
    permission: &'static str,
    call: String,
    data: Value,
    reply: Reply,
}

/// 等用户决定的调用。
static WAITING: Mutex<Vec<Waiting>> = Mutex::new(Vec::new());

/// 工具 `tool` 调用了 `call`。
pub fn answer(tool: &str, call: &str, data: Value, reply: Reply) {
    let Some(permission) = needs(call) else { return reply(Err(format!("unknown:{call}"))) };
    let verdict = with_store(|store| {
        let tool = store.get(tool).filter(|t| t.enabled)?;
        Some(check(tool.manifest.as_ref()?, &tool.grants, permission))
    });
    match verdict {
        Ok(Some(Verdict::Allowed)) => run(tool, call, data, reply),
        Ok(Some(Verdict::Ask)) => {
            let mut waiting = WAITING.lock().unwrap_or_else(|e| e.into_inner());
            let asked = waiting.iter().any(|w| w.tool == tool && w.permission == permission);
            waiting.push(Waiting { tool: tool.to_owned(), permission, call: call.to_owned(), data, reply });
            if !asked {
                emit(tool, "ask", json!({ "permission": permission }));
            }
        }
        Ok(_) => {
            emit(tool, "refused", json!({ "permission": permission }));
            reply(Err(format!("denied:{permission}")));
        }
        Err(error) => reply(Err(error)),
    }
}

/// 用户决定了，或者工具停了：把等着的都答掉。
pub fn decided(tool: &str, permission: Option<&str>) {
    if permission.is_none() {
        // 工具停了，没选的问题也不用选了
        QUESTIONS.lock().unwrap_or_else(|e| e.into_inner()).retain(|(t, ..)| t != tool);
    }
    let ready: Vec<Waiting> = {
        let mut waiting = WAITING.lock().unwrap_or_else(|e| e.into_inner());
        waiting.extract_if(.., |w| w.tool == tool && permission.is_none_or(|p| p == w.permission)).collect()
    };
    for w in ready {
        let allowed = with_store(|store| {
            store.get(tool).is_some_and(|t| t.enabled && t.grants.get(w.permission) == Some(&Decision::Allowed))
        });
        if allowed == Ok(true) && permission.is_some() {
            run(tool, &w.call, w.data, w.reply);
        } else {
            (w.reply)(Err(format!("denied:{}", w.permission)));
        }
    }
}

/// 在工作线程上做。每个工具一条线，自己的几件事按顺序做，不耽误别的工具。
pub fn work(tool: &str, f: impl FnOnce() + Send + 'static) {
    #[cfg(target_os = "macos")]
    {
        use dispatch2::{DispatchQueue, DispatchRetained};
        static LINES: LazyLock<Mutex<HashMap<String, DispatchRetained<DispatchQueue>>>> = LazyLock::new(Mutex::default);
        let mut lines = LINES.lock().unwrap_or_else(|e| e.into_inner());
        lines.entry(tool.to_owned()).or_insert_with(|| DispatchQueue::new("dev.atlas.tool", None)).exec_async(f);
    }
    #[cfg(windows)]
    {
        use std::sync::mpsc::{Sender, channel};
        type Job = Box<dyn FnOnce() + Send>;
        static LINES: LazyLock<Mutex<HashMap<String, Sender<Job>>>> = LazyLock::new(Mutex::default);
        let mut lines = LINES.lock().unwrap_or_else(|e| e.into_inner());
        let line = lines.entry(tool.to_owned()).or_insert_with(|| {
            let (line, jobs) = channel::<Job>();
            std::thread::spawn(move || jobs.into_iter().for_each(|job| _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(job))));
            line
        });
        _ = line.send(Box::new(f));
    }
}

/// 要界面做的事：叫什么，界面收到的事件是什么。界面用 `Tools.choose` 回答。
const ON_SCREEN: &[(&str, &'static str)] = &[
    ("ui.ask", "question"), ("commands.save", "command"), ("commands.delete", "uncommand"), ("commands.hotkeys", "hotkeys"), ("commands.hotkeyList", "hotkeyList"), ("commands.setHotkey", "hotkey"), ("windows.grid", "grid"), ("network.add", "address"), ("notify.show", "notice"), ("tools.can", "can"), ("tools.open", "hand"),
    ("tools.list", "commandList"), ("tools.run", "commandRun"), ("rates.now", "rates"),
];

fn on_screen(tool: &str, event: &'static str, data: Value, reply: Reply) {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let Value::Object(mut data) = data else { return reply(Err("data".into())) };
    data.insert("request".into(), json!(id));
    QUESTIONS.lock().unwrap_or_else(|e| e.into_inner()).push((tool.to_owned(), id, reply));
    emit(tool, event, Value::Object(data));
}

/// 会弹到用户面前的事：只有用户刚用过这个工具才做，由界面判断。
fn if_welcome(tool: &str, reply: Reply, f: impl FnOnce(Reply) + Send + 'static) {
    let go = move |welcome| if welcome == Ok(json!(true)) { f(reply) } else { reply(Err("denied:files".into())) };
    on_screen(tool, "welcome", json!({}), Box::new(go));
}

/// 等用户在小窗里选的问题：工具、编号、回答。
static QUESTIONS: Mutex<Vec<(String, u32, Reply)>> = Mutex::new(Vec::new());

/// 用户选好了；空的是关掉了。
pub fn chosen(tool: &str, id: u32, choice: Value) {
    let reply = {
        let mut questions = QUESTIONS.lock().unwrap_or_else(|e| e.into_inner());
        questions.iter().position(|(t, i, _)| t == tool && *i == id).map(|at| questions.swap_remove(at).2)
    };
    if let Some(reply) = reply {
        reply(Ok(choice));
    }
}

/// 已经允许了，去做。慢的放到工作线程上。
fn run(tool: &str, call: &str, data: Value, reply: Reply) {
    if let Some((_, event)) = ON_SCREEN.iter().find(|(name, _)| *name == call) {
        return on_screen(tool, event, data, reply);
    }
    if call == "files.reveal" || call == "links.open" {
        let (call, data) = (call.to_owned(), data);
        return if_welcome(tool, reply, move |reply| {
            let done = match (call.as_str(), data["path"].as_str(), data["url"].as_str()) {
                ("files.reveal", Some(path), _) => crate::apps::reveal(std::path::Path::new(path)),
                ("links.open", _, Some(url)) => super::permissions::is_link(url) && crate::apps::open_link(url),
                _ => false,
            };
            reply(Ok(json!(done)));
        });
    }
    if call.starts_with("files.") {
        let (tool, call) = (tool.to_owned(), call.to_owned());
        return if_welcome(&tool, reply, move |reply| crate::dialogs::call(&call, data, reply));
    }
    if call == "settings.apps" {
        let (tool, id) = (tool.to_owned(), data["id"].as_str().unwrap_or_default().to_owned());
        return work(&tool.clone(), move || reply(chosen_apps(&tool, &id)));
    }
    if call == "settings.addApps" {
        let (tool, id) = (tool.to_owned(), data["id"].as_str().unwrap_or_default().to_owned());
        return if_welcome(&tool.clone(), reply, move |reply| {
            crate::dialogs::apps(Box::new(move |picked| reply(picked.and_then(|picked| add_apps(&tool, &id, &picked)))));
        });
    }
    if call.starts_with("ai.") && call != "ai.connect" {
        let (tool, call) = (tool.to_owned(), call.to_owned());
        return work(&format!("{tool} ai"), move || {
            let folder = match with_store(|store| store.data_dir(&tool)) {
                Ok(folder) => folder,
                Err(error) => return reply(Err(error)),
            };
            // 用户没在用它，就不能悄悄花用户的额度；用户单独给它开了后台的可以
            let (mine, name) = (tool.clone(), call.clone());
            let go = move |reply| crate::ai::call(&mine, &folder, &name, data, reply);
            match call.as_str() {
                "ai.ask" if !crate::ai::may_work_alone(&tool) => on_screen(&tool, "using", json!({}), Box::new(move |yes| if yes == Ok(json!(true)) { go(reply) } else { reply(Err("ai:background:".into())) })),
                "ai.choose" => if_welcome(&tool, reply, go),
                _ => go(reply),
            }
        });
    }
    if call.starts_with("program.") {
        let found = with_store(|store| Some((store.get(tool)?.folder.clone(), store.data_dir(tool))));
        let Ok(Some((folder, home))) = found else { return reply(Err("off".into())) };
        return crate::program::call(tool, &folder, &home, call, data, reply);
    }
    if let Some(area @ ("windows" | "clipboard" | "text" | "queue" | "sync" | "db" | "selection")) = call.split('.').next() {
        let (tool, call, area) = (tool.to_owned(), call.to_owned(), area.to_owned());
        // 认字、画文件的小图、读同步文件夹都可能很慢，另走一条线
        let line = if call == "clipboard.recognize" { format!("{tool} see") } else if call == "clipboard.image" { format!("{tool} look") } else if call.starts_with("sync.") { format!("{tool} sync") } else { tool.clone() };
        return work(&line, move || {
            let folder = with_store(|store| store.data_dir(&tool));
            if call == "windows.assist" {
                // 没有别的窗口就不问
                let icons = folder.map(|f| f.join("icons")).unwrap_or_default();
                let others = crate::windows::others(data["id"].as_u64().unwrap_or_default() as u32, &icons);
                let ask = json!({ "area": data["area"], "windows": others });
                return if others.is_empty() { reply(Ok(Value::Null)) } else { on_screen(&tool, "assist", ask, reply) };
            }
            if call == "clipboard.save" {
                let found = folder.and_then(|folder| crate::clipboard::clip(&tool, &folder, data["id"].as_str().unwrap_or_default()));
                return match found.as_ref().map(|clip| clip.picture()) {
                    Ok(Some((bytes, end))) => {
                        let (name, bytes) = (format!("{}.{end}", data["name"].as_str().unwrap_or("Image")), bytes.to_vec());
                        if_welcome(&tool, reply, move |reply| crate::dialogs::save(name, bytes, reply));
                    }
                    Ok(None) => reply(Err("clipboard:noImage".into())),
                    Err(error) => reply(Err(error.clone())),
                };
            }
            let result = folder.and_then(|folder| match area.as_str() {
                "selection" => crate::selection::read(),
                "windows" => crate::windows::call(&tool, &folder, &call, data),
                "text" if call != "text.insert" => crate::expand::call(&tool, &call, data),
                "sync" => crate::syncing::call(&tool, &folder, &call, data),
                "queue" => crate::queue::call(&tool, &folder, &call, data),
                "db" => {
                    let steps: Vec<crate::data::Step> = serde_json::from_value(data).map_err(|e| e.to_string())?;
                    crate::data::with(&tool, &folder, |db| db.run(&steps)).map(|rows| json!(rows))
                }
                _ => crate::clipboard::call(&tool, &folder, &call, data),
            });
            if let Err(error) = &result
                && let Some(missing) = error.strip_prefix("system:")
            {
                emit(&tool, "system", json!({ "missing": missing }));
            }
            reply(result);
        });
    }
    reply(quick(tool, call, data));
}

/// 一项选应用的设置现在有哪些，按编号。
fn apps_in(tool: &str, id: &str) -> Result<Vec<String>, String> {
    let found = with_store(|store| {
        let tool = store.get(tool)?;
        let is_apps = tool.manifest.as_ref()?.settings.iter().any(|s| s.id == id && s.takes(&json!([])));
        is_apps.then(|| tool.setting_values().remove(id))?
    })?;
    serde_json::from_value(found.ok_or_else(|| format!("setting:{id}"))?).map_err(|e| e.to_string())
}

fn picture(file: &str) -> Option<String> {
    std::fs::read(file).ok().map(|png| format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

/// 一个应用的图标，能直接当图片地址。
pub fn icon_of(app: &str, cache: &std::path::Path) -> Option<String> {
    picture(crate::apps::by_id(app, cache).get(1)?)
}

/// 用户在这项设置里选过的应用叫什么、什么图标。没选过的不告诉工具。
fn chosen_apps(tool: &str, id: &str) -> Result<Value, String> {
    let ids = apps_in(tool, id)?;
    let cache = with_store(|store| store.data_dir(tool))?.join("icons");
    Ok(ids.iter().map(|id| {
        let found = crate::apps::by_id(id, &cache);
        let icon = found.get(1).and_then(|icon| picture(icon));
        json!({ "id": id, "name": found.first().unwrap_or(id), "icon": icon })
    }).collect())
}

/// 加上用户刚在系统对话框里选的。
fn add_apps(tool: &str, id: &str, picked: &Value) -> Result<Value, String> {
    let mut ids = apps_in(tool, id)?;
    for path in picked.as_array().into_iter().flatten().filter_map(Value::as_str) {
        if let Some(app) = crate::apps::id_of(std::path::Path::new(path)).filter(|app| !ids.contains(app)) {
            ids.push(app);
        }
    }
    set(tool, id.to_owned(), json!(ids))
}

fn set(tool: &str, id: String, value: Value) -> Result<Value, String> {
    let fits = with_store(|store| store.get(tool).and_then(|t| t.manifest.as_ref()).is_some_and(|m| m.settings.iter().any(|s| s.id == id && s.takes(&value))))?;
    if !fits {
        return Err(format!("setting:{id}"));
    }
    super::change(tool, |t| _ = t.settings.insert(id, value))?;
    super::runner::settings_changed(tool.to_owned());
    Ok(emit(tool, "settings", Value::Null).into())
}

fn quick(tool: &str, call: &str, data: Value) -> Result<Value, String> {
    match call {
        "settings.all" => with_store(|store| json!(store.get(tool).map(|t| t.setting_values()).unwrap_or_default())),
        "settings.list" => {
            let wanted = super::runner::languages();
            with_store(|store| store.get(tool).map(|t| super::describe(tool, t, &wanted)["settings"].take()).unwrap_or_default())
        }
        "settings.set" => set(tool, data["id"].as_str().unwrap_or_default().to_owned(), data["value"].clone()),
        "widget.set" => {
            let content = with_store(|store| store.get(tool).map(|t| super::widget(t, &data)))?.ok_or("off")??;
            Ok(emit(tool, "widget", content).into())
        }
        "menuBar.set" => {
            #[cfg(target_os = "macos")]
            {
                let (tool, shown) = (tool.to_owned(), crate::bar::tidy(serde_json::from_value(data).map_err(|e| e.to_string())?));
                super::runner::on_main(move |mtm| crate::bar::set(mtm, &tool, Some(shown)));
            }
            Ok(Value::Null)
        }
        "menuBar.menu" => {
            let all: Vec<super::manifest::Entry> = serde_json::from_value(data["items"].clone()).map_err(|e| e.to_string())?;
            Ok(emit(tool, "barMenu", super::manifest::menu(&all, &[], true).into()).into())
        }
        "results.set" => Ok(emit(tool, "results", super::results(&data)?).into()),
        "tool.ready" => Ok(emit(tool, "ready", Value::Null).into()),
        "tool.problem" => {
            if let Some(text) = data["text"].as_str() {
                eprintln!("{tool}：{text}");
            }
            Ok(emit(tool, "problem", data).into())
        }
        "tool.alive" => Ok(emit(tool, "alive", Value::Null).into()),
        "tool.left" => Ok(emit(tool, "left", Value::Null).into()),
        // 面板里的事由界面处理
        "ui.set" => Ok(emit(tool, "set", data).into()),
        "ui.key" => Ok(emit(tool, "key", data).into()),
        "ui.close" => Ok(emit(tool, "close", data).into()),
        "ui.open" => Ok(emit(tool, "open", data).into()),
        "ui.progress" => Ok(emit(tool, "progress", data).into()),
        "activity.set" => Ok(emit(tool, "activity", data).into()),
        "activity.outcomes" => Ok(emit(tool, "outcomes", Value::Null).into()),
        "activity.watch" => Ok(emit(tool, "activities", Value::Null).into()),
        "activity.press" => Ok(emit(tool, "activityPress", data).into()),
        "activity.button" => Ok(emit(tool, "activityButton", data).into()),
        "ui.guide" => Ok(emit(tool, "system", Value::Null).into()),
        "notify.close" => Ok(emit(tool, "unnotice", data).into()),
        "ui.toast" => Ok(emit(tool, "toast", data).into()),
        "ui.window" => Ok(emit(tool, "window", data).into()),
        "ui.look" => Ok(emit(tool, "look", data).into()),
        "ui.card" => Ok(emit(tool, "card", Value::Null).into()),
        "ai.connect" => Ok(emit(tool, "aiPage", data).into()),
        _ => Err(format!("unknown:{call}")),
    }
}
