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

use crate::guard::guard;

use super::{
    doing, emit,
    permissions::{Decision, Verdict, check, needs},
    with_store,
    works::{self, May},
};

/// 一次还没回答的调用。回答就是调用它。
pub type Reply = Box<dyn FnOnce(Result<Value, String>) + Send>;

struct Waiting {
    tool: String,
    /// 还没定的几项。都定了才接着做。
    permissions: Vec<String>,
    call: String,
    data: Value,
    reply: Reply,
}

/// 等用户决定的调用。
static WAITING: Mutex<Vec<Waiting>> = Mutex::new(Vec::new());

/// 工具 `tool` 调用了 `call`。
pub fn answer(tool: &str, call: &str, data: Value, reply: Reply) {
    let Some(permission) = needs(call) else { return reply(Err(format!("unknown:{call}"))) };
    // 这个系统没有的先说清楚，不要先问权限
    if cfg!(windows) && works::only_mac(call) {
        return reply(Err("unsupported:".into()));
    }
    if works::mine(call) {
        let (tool, call) = (tool.to_owned(), call.to_owned());
        // 看路径可能碰到很慢的网络盘，不在界面线程上看
        return work(&format!("{tool} files"), move || on_files(&tool, &call, data, reply));
    }
    let verdict = with_store(|store| {
        let tool = store.get(tool).filter(|t| t.enabled)?;
        Some(check(tool.manifest.as_ref()?, &tool.grants, permission))
    });
    match verdict {
        Ok(Some(Verdict::Allowed)) => run(tool, call, data, reply),
        Ok(Some(Verdict::Ask)) => wait(tool, vec![permission.to_owned()], call, data, reply),
        Ok(_) => {
            doing::lacks(tool, permission);
            emit(tool, "refused", json!({ "permission": permission }));
            reply(Err(format!("denied:{permission}")));
        }
        Err(error) => reply(Err(error)),
    }
}

/// 等用户决定，已经在问的不再问。一次要好几项的一起问，界面列在一页里。
fn wait(tool: &str, permissions: Vec<String>, call: &str, data: Value, reply: Reply) {
    // 在替 AI 做事：不为它弹窗问，除非用户自己也正用着这个工具
    if doing::serving(tool) {
        let (own, call) = (tool.to_owned(), call.to_owned());
        return on_screen(tool, "welcome", json!({}), Box::new(move |welcome| {
            if welcome == Ok(json!(true)) {
                return wait_for(&own, permissions, &call, data, reply);
            }
            doing::lacks(&own, &permissions[0]);
            reply(Err(format!("denied:{}", permissions[0])));
        }));
    }
    wait_for(tool, permissions, call, data, reply);
}
fn wait_for(tool: &str, permissions: Vec<String>, call: &str, data: Value, reply: Reply) {
    let mut waiting = WAITING.lock().unwrap_or_else(|e| e.into_inner());
    let new: Vec<_> = permissions.iter().filter(|one| !waiting.iter().any(|w| w.tool == tool && w.permissions.contains(one))).cloned().collect();
    waiting.push(Waiting { tool: tool.to_owned(), permissions, call: call.to_owned(), data, reply });
    for permission in new {
        emit(tool, "ask", json!({ "permission": permission }));
    }
}

/// 等着同一个令牌换新的。旧的换过一次就作废，所以一次只许一个去换。
static RENEWING: Mutex<Vec<(String, String, Vec<Reply>)>> = Mutex::new(Vec::new());
fn renew(tool: &str, name: String, login: super::safe::Login, then: Reply) {
    {
        let mut all = RENEWING.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, _, waiting)) = all.iter_mut().find(|(own, which, _)| own == tool && *which == name) {
            return waiting.push(then);
        }
        all.push((tool.to_owned(), name.clone(), vec![then]));
    }
    let (own, mut data) = (tool.to_owned(), login.asks());
    let end: Reply = Box::new(move |done| {
        let line = format!("{own} files");
        work(&line, move || {
            let done = done.and_then(|made| with_store(|store| store.data_dir(&own)).and_then(|folder| super::safe::renewed(&own, &folder, &name, &login, &made)));
            let waiting = {
                let mut all = RENEWING.lock().unwrap_or_else(|e| e.into_inner());
                all.iter().position(|(tool, which, _)| *tool == own && *which == name).map(|at| all.swap_remove(at).2)
            };
            waiting.into_iter().flatten().for_each(|one| one(done.clone().map(|()| Value::Null)));
        });
    });
    match works::verdict(tool, "net.renew", &mut data) {
        Ok(May::Yes(_)) => works::call(tool, "net.renew", data, end),
        Ok(_) => end(Err("denied:signIn".into())),
        Err(error) => end(Err(error)),
    }
}

/// 动文件的：看路径归哪项权限。一次可能要好几项，都定了再走一遍这里。
fn on_files(tool: &str, call: &str, mut data: Value, reply: Reply) {
    // 令牌快过期了，先换好再发
    if call.starts_with("net.") {
        match with_store(|store| store.data_dir(tool)).and_then(|folder| super::safe::stale(tool, &folder, &data)) {
            Ok(None) => {}
            Ok(Some((name, login))) => {
                let (own, call) = (tool.to_owned(), call.to_owned());
                return renew(tool, name, login, Box::new(move |done| match done {
                    Ok(_) => on_files(&own, &call, data, reply),
                    Err(error) => reply(Err(error)),
                }));
            }
            Err(error) => return reply(Err(error)),
        }
    }
    match works::verdict(tool, call, &mut data) {
        Ok(May::Yes(_)) if call == "files.launch" => if_welcome(tool, reply, move |reply| reply(works::launch(&data))),
        Ok(May::Yes(_)) if call == "files.find" => reply(works::find(&data)),
        Ok(May::Yes(_)) if call == "net.signIn" => {
            let own = tool.to_owned();
            if_welcome(tool, reply, move |reply| {
                let (mine, asked) = (own.clone(), data.clone());
                works::call(&own, "net.signIn", data, Box::new(move |done| match done {
                    // 令牌到这里为止，工具只知道成了
                    Ok(made) => work(&format!("{mine} secrets"), {
                        let mine = mine.clone();
                        move || reply(with_store(|store| store.data_dir(&mine)).and_then(|folder| super::safe::sign_in(&mine, &folder, &asked, &made)))
                    }),
                    Err(error) => reply(Err(error)),
                }));
            });
        }
        Ok(May::Yes(_)) if works::LOUD.contains(&call) => {
            let (own, call) = (tool.to_owned(), call.to_owned());
            if_welcome(tool, reply, move |reply| works::call(&own, &call, data, reply));
        }
        Ok(May::Yes(_)) if works::SEES.contains(&call) => if_watched(tool, call, data, reply),
        Ok(May::Yes(_)) => works::call(tool, call, data, reply),
        Ok(May::Ask(permissions)) => wait(tool, permissions, call, data, reply),
        Ok(May::No(permission)) if permission.is_empty() => reply(Err("denied:files".into())),
        Ok(May::No(permission)) => {
            doing::lacks(tool, &permission);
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
    let allowed = permission.is_some_and(|name| with_store(|store| store.get(tool).is_some_and(|t| t.enabled && t.grants.get(name) == Some(&Decision::Allowed))) == Ok(true));
    let ready: Vec<Waiting> = {
        let mut waiting = WAITING.lock().unwrap_or_else(|e| e.into_inner());
        settled(&mut waiting, tool, permission, allowed)
    };
    for w in ready {
        match permission {
            Some(_) if allowed => answer(tool, &w.call, w.data, w.reply),
            Some(permission) => (w.reply)(Err(format!("denied:{permission}"))),
            None => (w.reply)(Err(format!("denied:{}", w.permissions[0]))),
        }
    }
}

/// 定了一项以后，哪些不用再等：要的都答应了，或者有一项没答应。
fn settled(waiting: &mut Vec<Waiting>, tool: &str, permission: Option<&str>, allowed: bool) -> Vec<Waiting> {
    waiting.extract_if(.., |w| {
        let Some(permission) = permission else { return w.tool == tool };
        if w.tool != tool || !w.permissions.iter().any(|one| one == permission) {
            return false;
        }
        if allowed {
            w.permissions.retain(|one| one != permission);
        }
        !allowed || w.permissions.is_empty()
    }).collect()
}

/// 在工作线程上做。每个工具一条线，自己的几件事按顺序做，不耽误别的工具。
pub fn work(tool: &str, f: impl FnOnce() + Send + 'static) {
    #[cfg(target_os = "macos")]
    {
        use dispatch2::{DispatchQueue, DispatchRetained};
        static LINES: LazyLock<Mutex<HashMap<String, DispatchRetained<DispatchQueue>>>> = LazyLock::new(Mutex::default);
        let mut lines = LINES.lock().unwrap_or_else(|e| e.into_inner());
        lines.entry(tool.to_owned()).or_insert_with(|| DispatchQueue::new("dev.atlas.tool", None)).exec_async(|| _ = guard("替工具做的一件事", f));
    }
    #[cfg(windows)]
    {
        use std::sync::mpsc::{Sender, channel};
        type Job = Box<dyn FnOnce() + Send>;
        static LINES: LazyLock<Mutex<HashMap<String, Sender<Job>>>> = LazyLock::new(Mutex::default);
        let mut lines = LINES.lock().unwrap_or_else(|e| e.into_inner());
        let line = lines.entry(tool.to_owned()).or_insert_with(|| {
            let (line, jobs) = channel::<Job>();
            std::thread::spawn(move || jobs.into_iter().for_each(|job| _ = guard("替工具做的一件事", job)));
            line
        });
        _ = line.send(Box::new(f));
    }
}

/// 要界面做的事：叫什么，界面收到的事件是什么。界面用 `Tools.choose` 回答。
const ON_SCREEN: &[(&str, &'static str)] = &[
    ("ui.ask", "question"), ("commands.save", "command"), ("commands.delete", "uncommand"), ("commands.hotkeys", "hotkeys"), ("commands.hotkeyList", "hotkeyList"), ("commands.setHotkey", "hotkey"), ("windows.grid", "grid"), ("network.add", "address"), ("notify.show", "notice"), ("tools.can", "can"), ("tools.open", "hand"),
    ("tools.list", "commandList"), ("tools.run", "commandRun"), ("rates.now", "rates"), ("abilities.set", "abilitySet"),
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
    let go = move |welcome| if welcome == Ok(json!(true)) { f(reply) } else { reply(Err("denied:now".into())) };
    on_screen(tool, "welcome", json!({}), Box::new(go));
}

/// 截屏、录屏：用户正在用、刚用过这个工具就做，不然还要他答应过“不用的时候也能截”。
fn if_watched(tool: &str, call: &str, data: Value, reply: Reply) {
    const ALONE: &str = "screen.background";
    if doing::serving(tool) {
        return works::call(tool, call, data, reply);
    }
    let (own, call) = (tool.to_owned(), call.to_owned());
    on_screen(tool, "using", json!({}), Box::new(move |using| {
        if using == Ok(json!(true)) {
            return works::call(&own, &call, data, reply);
        }
        match with_store(|store| store.get(&own).filter(|t| t.enabled).and_then(|t| Some(check(t.manifest.as_ref()?, &t.grants, ALONE)))) {
            Ok(Some(Verdict::Allowed)) => works::call(&own, &call, data, reply),
            Ok(Some(Verdict::Ask)) => wait(&own, vec![ALONE.to_owned()], &call, data, reply),
            Ok(_) => {
                emit(&own, "refused", json!({ "permission": ALONE }));
                reply(Err(format!("denied:{ALONE}")));
            }
            Err(error) => reply(Err(error)),
        }
    }));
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
    // 转交文件，对方就能读它们：自己读不到的不能借别人的手。有自带程序的官方工具除外，看不出它能读什么
    if call == "tools.open" && data["input"]["files"].is_array() && with_store(|store| store.get(tool).is_some_and(|tool| tool.source != super::store::Source::Official || tool.manifest.as_ref().is_some_and(|all| !all.permissions.contains_key("program")))) != Ok(false) {
        let may = works::verdict(tool, "files.info", &mut json!({ "paths": data["input"]["files"] }));
        if !matches!(may, Ok(May::Yes(_))) {
            return reply(Err("denied:files".into()));
        }
    }
    // 加过的地址不再问
    if call == "network.add" && let Some(host) = super::permissions::host_of(data["url"].as_str().unwrap_or_default()) && with_store(|store| store.get(tool).is_some_and(|tool| tool.hosts.contains(&host))) == Ok(true) {
        return reply(Ok(json!(true)));
    }
    if let Some((_, event)) = ON_SCREEN.iter().find(|(name, _)| *name == call) {
        return on_screen(tool, event, data, reply);
    }
    if ["files.reveal", "files.showTrash", "files.askAccess", "links.open"].contains(&call) {
        let (call, data) = (call.to_owned(), data);
        return if_welcome(tool, reply, move |reply| {
            let paths: Vec<_> = data["paths"].as_array().into_iter().flatten().chain([&data["path"]]).filter_map(Value::as_str).map(super::scopes::full).collect();
            let done = match (call.as_str(), data["url"].as_str()) {
                ("files.reveal", _) => crate::apps::reveal(&paths),
                #[cfg(windows)]
                ("files.showTrash", _) => std::process::Command::new("explorer").arg("shell:RecycleBinFolder").spawn().is_ok(),
                #[cfg(not(windows))]
                ("files.showTrash", _) => crate::apps::open(&super::scopes::full("~/.Trash")),
                #[cfg(not(windows))]
                ("files.askAccess", _) => crate::apps::open_link("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"),
                ("links.open", Some(url)) => super::permissions::is_link(url) && crate::apps::open_link(url),
                _ => false,
            };
            reply(Ok(json!(done)));
        });
    }
    if call == "files.remember" {
        works::keep(tool, &data["paths"]);
        return reply(Ok(Value::Null));
    }
    if call.starts_with("files.") && !works::does(call) {
        let (tool, call) = (tool.to_owned(), call.to_owned());
        return if_welcome(&tool.clone(), reply, move |reply| {
            // 亲手选的，以后就能读写它，不再问
            let reply: Reply = if call == "files.pick" { Box::new(move |picked| {
                if let Ok(all) = &picked {
                    works::remember(&tool, all);
                }
                reply(picked);
            }) } else { reply };
            crate::dialogs::call(&call, data, reply);
        });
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
                "ai.ask" if doing::serving(&tool) || !crate::ai::may_work_alone(&tool) => on_screen(&tool, "using", json!({}), Box::new(move |yes| if yes == Ok(json!(true)) { go(reply) } else { reply(Err("ai:background:".into())) })),
                "ai.choose" => if_welcome(&tool, reply, go),
                _ => go(reply),
            }
        });
    }
    if call == "overlay.spot" {
        return crate::float::spot(data["what"].as_str().unwrap_or_default(), reply);
    }
    if call == "overlay.place" {
        return match serde_json::from_value(data) {
            Ok(wanted) => crate::float::place(wanted, reply),
            Err(error) => reply(Err(error.to_string())),
        };
    }
    if call == "browser.open" {
        let own = tool.to_owned();
        return if_welcome(tool, reply, move |reply| works::call(&own, "browser.open", data, reply));
    }
    if call == "system.guide" {
        let page = match data["what"].as_str() {
            Some("disk") => "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles",
            Some("calendar") => "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Calendars",
            Some("reminders") => "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Reminders",
            Some("microphone") => "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
            // 建一个快捷指令：系统只让它开关勿扰
            Some("shortcut") => "shortcuts://create-shortcut",
            _ => "",
        };
        return if_welcome(tool, reply, move |reply| reply(Ok(json!(!page.is_empty() && cfg!(target_os = "macos") && crate::apps::open_link(page)))));
    }
    if call == "shell.showEnv" || call == "shell.copyEnv" {
        let (own, call) = (tool.to_owned(), call.to_owned());
        return if_welcome(tool, reply, move |reply| secret_env(own, &call, data, reply));
    }
    if call == "language.look" {
        // “词典”按每个字节的编号认，字母和符号也这么写
        let word: String = data["word"].as_str().unwrap_or_default().bytes().take(600).map(|byte| format!("%{byte:02X}")).collect();
        return if_welcome(tool, reply, move |reply| reply(Ok(json!(cfg!(target_os = "macos") && !word.is_empty() && crate::apps::open_link(&format!("dict://{word}"))))));
    }
    // 下载翻译的语言包，系统会弹窗问
    if works::LOUD.contains(&call) || (call == "language.translate" || call == "image.cutout") && data["download"] == true {
        let (own, call) = (tool.to_owned(), call.to_owned());
        return if_welcome(tool, reply, move |reply| works::call(&own, &call, data, reply));
    }
    if works::SEES.contains(&call) {
        return if_watched(tool, call, data, reply);
    }
    if works::HANDS.contains(&call) && !doing::serving(tool) {
        let (own, call) = (tool.to_owned(), call.to_owned());
        return on_screen(tool, "using", json!({}), Box::new(move |yes| if yes == Ok(json!(true)) { works::call(&own, &call, data, reply) } else { reply(Err("denied:now".into())) }));
    }
    if works::does(call) {
        return works::call(tool, call, data, reply);
    }
    if call.starts_with("secrets.") {
        // 钥匙串可能很慢
        let (tool, call) = (tool.to_owned(), call.to_owned());
        return work(&format!("{tool} secrets"), move || reply(with_store(|store| store.data_dir(&tool)).and_then(|folder| super::safe::call(&tool, &folder, &call, &data))));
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
            // 工具只给路径，能不能读要先看
            let mut data = data;
            if call == "clipboard.write" && let Some(path) = data["image"].as_str() {
                match works::readable_file(&tool, path) {
                    Ok(path) => data["image"] = json!(path),
                    Err(error) => return reply(Err(error)),
                }
            }
            let result = folder.and_then(|folder| match area.as_str() {
                "selection" => crate::selection::read().inspect(|found| works::hand(&tool, &found["files"])),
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

/// 一个环境变量的原文：Atlas 自己的小窗里给用户看，或者放进剪贴板。工具只知道做了没有。
fn secret_env(tool: String, call: &str, data: Value, reply: Reply) {
    let (show, name) = (call == "shell.showEnv", data["name"].as_str().unwrap_or_default().to_owned());
    let copy = |tool: String, text: Value, reply: Reply| work(&tool.clone(), move || {
        let folder = with_store(|store| store.data_dir(&tool));
        reply(folder.and_then(|folder| crate::clipboard::call(&tool, &folder, "clipboard.write", json!({ "text": text, "secret": true }))).map(|_| json!("copied")));
    });
    let chinese = super::runner::language(&tool).starts_with("zh");
    works::call(&tool.clone(), call, data, Box::new(move |found| match found {
        Err(error) => reply(Err(error)),
        Ok(text) if !show => copy(tool, text, reply),
        Ok(text) => {
            let shown = format!("{name}\n{}", text.as_str().unwrap_or_default());
            let ask = json!({ "text": shown, "options": if chinese { ["复制", "关闭"] } else { ["Copy", "Close"] } });
            on_screen(&tool.clone(), "question", ask, Box::new(move |choice| if choice == Ok(json!(0)) { copy(tool, text, reply) } else { reply(Ok(json!("shown"))) }));
        }
    }));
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
            // 没写哪个的是主图标
            let key = (tool.to_owned(), data["which"].as_str().unwrap_or_default().to_owned());
            let shown = crate::bar::tidy(serde_json::from_value(data).map_err(|e| e.to_string())?);
            super::runner::on_main(move |main| crate::bar::set(main, key, shown));
            Ok(Value::Null)
        }
        "menuBar.menu" => {
            let all: Vec<super::manifest::Entry> = serde_json::from_value(data["items"].clone()).map_err(|e| e.to_string())?;
            Ok(emit(tool, "barMenu", json!({ "which": data["which"].as_str().unwrap_or_default(), "items": super::manifest::menu(&all, &[]) })).into())
        }
        // 运行时加的图标，写法和清单的 `more` 一样；换掉的是这个工具加过的全部
        "menuBar.more" => {
            let all: Vec<super::manifest::MoreBar> = serde_json::from_value(data["icons"].clone()).map_err(|e| e.to_string())?;
            let more = with_store(|store| store.get(tool).map(|t| super::more_bars(t, &all)))?.ok_or("off")?;
            Ok(emit(tool, "barMore", more.into()).into())
        }
        // 放不放由界面看：用户刚用过这个工具才行
        "menuBar.place" => Ok(emit(tool, "barPlace", json!({ "which": data["which"].as_str().unwrap_or_default(), "on": data["on"] == true })).into()),
        "apps.open" => {
            let id = data["id"].as_str().unwrap_or_default();
            // 装了两份的，编号分不清是哪一份，所以也收位置
            let app = super::scopes::full(id);
            let there = app.is_absolute() && app.extension().is_some_and(|end| end == "app") && app.is_dir();
            let place = if there { app } else { crate::apps::place_of(id).ok_or_else(|| format!("gone:{id}"))? };
            // 不抢用户正在用的窗口
            if data["quiet"] == true && !there {
                return Ok(crate::apps::open_quietly(id).into());
            }
            Ok(crate::apps::open(&place).into())
        }
        "links.visit" => works::visit(&data),
        "system.idle" => Ok(crate::clipboard::see::idle().into()),
        "system.about" => Ok(crate::apps::about()),
        "results.set" => Ok(emit(tool, "results", super::results(&data)?).into()),
        "job.stop" => Ok(works::cancel(tool, data["id"].as_str().unwrap_or_default()).into()),
        "job.tell" => Ok(works::say(tool, data["id"].as_str().unwrap_or_default(), &data["data"], data["keep"] == true).into()),
        "tool.ready" => Ok(emit(tool, "ready", Value::Null).into()),
        "tool.problem" => {
            if let Some(text) = data["text"].as_str() {
                eprintln!("{tool}：{text}");
            }
            Ok(emit(tool, "problem", data).into())
        }
        "tool.alive" => Ok(emit(tool, "alive", Value::Null).into()),
        "abilities.done" => doing::done(tool, &data),
        "tool.left" => Ok(emit(tool, "left", Value::Null).into()),
        // 面板里的事由界面处理
        "ui.set" => Ok(emit(tool, "set", data).into()),
        "ui.key" => Ok(emit(tool, "key", data).into()),
        "ui.close" => Ok(emit(tool, "close", data).into()),
        "ui.open" => Ok(emit(tool, "open", data).into()),
        "ui.progress" => Ok(emit(tool, "progress", data).into()),
        "schedule.set" => Ok(emit(tool, "plan", data).into()),
        "schedule.done" => Ok(emit(tool, "planDone", Value::Null).into()),
        "activity.set" => Ok(emit(tool, "activity", data).into()),
        "activity.outcomes" => Ok(emit(tool, "outcomes", Value::Null).into()),
        "activity.watch" => Ok(emit(tool, "activities", Value::Null).into()),
        "activity.press" => Ok(emit(tool, "activityPress", data).into()),
        "activity.button" => Ok(emit(tool, "activityButton", data).into()),
        "ui.guide" => Ok(emit(tool, "system", Value::Null).into()),
        "notify.close" => Ok(emit(tool, "unnotice", data).into()),
        "ui.toast" => Ok(emit(tool, "toast", data).into()),
        "overlay.count" => Ok(emit(tool, "floats", data).into()),
        "ui.window" => Ok(emit(tool, "window", data).into()),
        "ui.look" => Ok(emit(tool, "look", data).into()),
        "ui.card" => Ok(emit(tool, "card", Value::Null).into()),
        "ai.connect" => Ok(emit(tool, "aiPage", data).into()),
        _ => Err(format!("unknown:{call}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_waits_for_everything_it_needs() {
        let one = |tool: &str, names: &[&str]| Waiting { tool: tool.into(), permissions: names.iter().map(|name| (*name).into()).collect(), call: "x".into(), data: Value::Null, reply: Box::new(|_| {}) };
        let mut all = vec![one("a", &["mic", "sound"]), one("a", &["mic"]), one("b", &["mic"])];
        assert_eq!(settled(&mut all, "a", Some("mic"), true).len(), 1, "只要麦克风的先做");
        assert_eq!(all[0].permissions, ["sound"]);
        assert_eq!(settled(&mut all, "a", Some("sound"), true).len(), 1);
        all.push(one("a", &["mic", "sound"]));
        assert_eq!(settled(&mut all, "a", Some("sound"), false).len(), 1, "有一项不给，不用等别的");
        assert_eq!(settled(&mut all, "b", None, false).len(), 1);
        assert!(all.is_empty());
    }
}
