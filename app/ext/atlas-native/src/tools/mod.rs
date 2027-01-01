//! 工具：清单、权限、安装记录、运行。

pub mod abilities;
pub mod calls;
mod claims;
pub mod doing;
pub mod door;
pub mod manifest;
mod net;
pub mod market;
pub mod package;
pub mod permissions;
mod runs;
pub mod safe;
mod scopes;
pub mod works;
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
        works::recover(&opened.home());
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
/// `wanted` 是用户的语言，最想看的在前。
pub fn describe(id: &str, tool: &Installed, wanted: &[String]) -> Value {
    let language = tool.manifest.as_ref().map(|m| m.language(wanted)).unwrap_or_default();
    // 一个工具里只用一种语言，不东一句西一句
    let mine = &[language.clone()][..];
    let mut all = json!({
        "id": id, "source": tool.source, "enabled": tool.enabled, "folder": tool.folder,
        "repo": tool.repo, "size": package::size(&tool.folder), "trial": tool.previous.is_some(),
        "problem": match (&tool.blocked, &tool.problem) {
            (Some(reason), _) => json!({ "key": "market.blocked", "detail": reason.pick(wanted) }),
            (None, Some((key, detail))) => json!({ "key": key, "detail": detail }),
            _ => Value::Null,
        },
    });
    let Some(m) = &tool.manifest else { return all };
    let file = |path: &str| tool.folder.join(path);
    let choice = |o: &manifest::Choice| match o {
        manifest::Choice::Plain(text) => json!({ "value": text, "title": text }),
        manifest::Choice::Named { value, title } => json!({ "value": value, "title": title.pick(mine) }),
    };
    let commands = tool.commands().map(|c| {
        let arguments = c.arguments.iter().map(|a| json!({ "id": a.id, "title": a.title.pick(mine), "secret": a.secret, "options": a.options.iter().map(choice).collect::<Vec<_>>() }));
        json!({
            "arguments": arguments.collect::<Vec<_>>(),
            "id": c.id, "title": c.title.pick(mine), "names": c.title.known(wanted), "keywords": c.keywords.known(wanted), "mode": c.mode, "hotkey": tool.hotkey(&c.id), "suggested": tool.suggestion(&c.id),
            "custom": tool.custom.contains(c), "search": c.search, "hidden": c.hidden, "accepts": c.accepts, "icon": c.icon.as_deref().map(file), "preview": c.preview, "window": c.window,
        })
    });
    let values = tool.setting_values();
    let settings = m.settings.iter().map(|s| {
        let options = s.options.iter().map(choice);
        json!({
            "id": s.id, "type": s.kind, "title": s.title.pick(mine), "note": s.note.as_ref().map(|n| n.pick(mine)),
            "options": options.collect::<Vec<_>>(), "value": values[&s.id],
        })
    });
    let permissions = m.permissions.iter().map(|(name, why)| {
        json!({
            "name": name, "why": why.pick(mine), "sensitive": permissions::level(name) == Some(permissions::Level::Sensitive),
            "decision": tool.grants.get(name),
        })
    });
    let rest = json!({
        "language": language, "languages": m.languages(), "name": m.name.pick(mine), "summary": m.summary.pick(mine), "about": m.about.pick(mine), "foreign": introduction(&m.summary, &m.about).foreign(wanted), "version": m.version, "category": m.category,
        "background": m.background, "leave": m.leave, "sync": m.sync.as_ref().map(|what| json!({ "on": tool.sync, "what": what.pick(mine) })), "home": m.home, "widget": m.widget, "color": m.color, "logo": m.logo.as_deref().map(file), "pictures": m.pictures.iter().map(|path| file(path)).collect::<Vec<_>>(), "has": m.has(),
        "platforms": if m.platforms.is_empty() { json!(manifest::SYSTEMS) } else { json!(m.platforms) },
        "menuBar": m.menu_bar.as_ref().map(|b| json!({ "icon": b.icon.as_deref().map(file), "command": b.command, "note": b.note.pick(mine), "suggested": b.suggested, "menu": manifest::menu(&b.menu, mine), "hears": b.hears, "more": b.more.iter().map(|one| one_bar(one, mine, &tool.folder)).collect::<Vec<_>>() })), "commands": commands.collect::<Vec<_>>(),
        "looks": m.looks.iter().map(|l| json!({ "id": l.id, "name": l.name.pick(mine), "font": l.font, "light": l.light, "dark": l.dark })).collect::<Vec<_>>(),
        "settings": settings.collect::<Vec<_>>(), "results": m.results.is_some(), "abilities": m.abilities.iter().chain(&door::more_of(id)).map(|one| ability(id, one, mine)).collect::<Vec<_>>(), "permissions": permissions.collect::<Vec<_>>(),
    });
    if let (Some(all), Value::Object(rest)) = (all.as_object_mut(), rest) {
        all.extend(rest);
    }
    all
}

/// 给界面看的一项能力。`describe` 是交给 AI 的原文，用户打开前能看到。
fn ability(tool: &str, one: &abilities::Ability, mine: &[String]) -> Value {
    let input = one.input.iter().map(|(key, field)| {
        let title = field.title.pick(mine);
        json!({ "id": key, "title": if title.is_empty() { key } else { title }, "type": field.kind, "describe": field.describe, "optional": field.optional || !field.default.is_null(), "default": field.default, "options": field.options })
    });
    json!({ "id": one.id, "title": one.title.pick(mine), "name": abilities::name(tool, &one.id), "describe": one.describe, "effect": one.effect, "private": one.private, "input": input.collect::<Vec<_>>(), "output": one.output })
}

/// 详情页上的介绍：有长的看长的。
fn introduction<'a>(summary: &'a manifest::Text, about: &'a manifest::Text) -> &'a manifest::Text {
    if about.is_empty() { summary } else { about }
}

/// 一个工具最多给几条结果。
const MOST_RESULTS: usize = 6;

/// 选中的文字能问哪些工具：开着、允许读选中内容、文字对得上。
pub fn matching(text: &str) -> Result<Vec<String>, String> {
    with_store(|store| {
        let fits = |tool: &Installed| {
            let manifest = tool.manifest.as_ref().filter(|_| tool.enabled && tool.blocked.is_none())?;
            let pattern = manifest.results.as_ref()?;
            let allowed = permissions::check(manifest, &tool.grants, "selection.read") == permissions::Verdict::Allowed;
            (allowed && regex::Regex::new(pattern).ok()?.is_match(text)).then_some(())
        };
        store.all().iter().filter(|(_, tool)| fits(tool).is_some()).map(|(id, _)| id.clone()).collect()
    })
}

/// 工具算出的结果。只留认识的字段，太长的截断。
fn results(data: &Value) -> Result<Value, String> {
    let short = |value: &Value| value.as_str().map(|text| text.chars().take(300).collect::<String>());
    let rows = data["rows"].as_array().map(Vec::as_slice).unwrap_or_default();
    let rows = rows.iter().take(MOST_RESULTS).filter_map(|row| Some(json!({ "title": short(&row["title"])?, "note": short(&row["note"]), "color": short(&row["color"]) })));
    Ok(json!({ "n": data["n"].as_u64().ok_or("n")?, "rows": rows.collect::<Vec<_>>() }))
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
pub fn inspect(folder: &Path, wanted: &[String]) -> Value {
    let mut tool = Installed::unknown(folder);
    tool.reload();
    if let Ok(Some((source, repo))) = with_store(|store| store.source_of(folder)) {
        (tool.source, tool.repo) = (source, repo);
    } else if is_official(folder) {
        tool.source = store::Source::Official;
    }
    let id = tool.manifest.as_ref().map(|m| m.id.clone()).unwrap_or_default();
    let mut all = describe(&id, &tool, wanted);
    // 装不了的也说清楚是哪一个，不要只剩一句原因
    if tool.manifest.is_none()
        && let Some(rough) = std::fs::read_to_string(folder.join("atlas.json")).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok())
    {
        for name in ["name", "summary"] {
            if let Ok(text) = serde_json::from_value::<manifest::Text>(rough[name].clone()) {
                all[name] = json!(text.pick(wanted));
            }
        }
        for name in ["id", "version"] {
            if let Some(text) = rough[name].as_str() {
                all[name] = json!(text);
            }
        }
    }
    all
}

/// 工具运行时加的图标，换成界面要的样子。编号不对、没名字的不要。
pub fn more_bars(tool: &store::Installed, all: &[manifest::MoreBar]) -> Vec<Value> {
    all.iter().filter(|one| one.fits()).map(|one| one_bar(one, &[], &tool.folder)).collect()
}
fn one_bar(one: &manifest::MoreBar, mine: &[String], folder: &Path) -> Value {
    json!({ "id": one.id, "title": one.title.pick(mine), "icon": one.icon.as_deref().map(|path| folder.join(path)), "command": one.command, "note": one.note.pick(mine), "menu": manifest::menu(&one.menu, mine), "hears": one.hears })
}

/// 市场：能装的工具，和装着的哪些有新版。
pub fn market(wanted: &[String]) -> Result<Value, String> {
    with_store(|store| {
        let index = &store.index;
        let tools = index.tools.iter().filter_map(|tool| {
            let best = index.shown(&tool.id)?;
            let lacks = best.lacks();
            let asset = best.asset().or_else(|| best.files.values().next())?;
            // 只列这个系统有的；整个装不了的，照原样给人看
            let commands: Vec<_> = tool.commands.iter().filter(|c| lacks == Some("system") || manifest::runs_here(&c.platforms)).collect();
            let has = tool.has.iter().filter(|name| match name.as_str() {
                "window" => commands.iter().any(|c| c.mode == manifest::Mode::Window),
                _ => true,
            });
            let past = tool.versions.iter().filter(|v| lacks.is_some() || v.lacks() != Some("system"));
            let mine = store.get(&tool.id);
            let next = mine.and_then(|m| index.update(&tool.id, m));
            Some(json!({
                "id": tool.id, "name": tool.name.pick(wanted), "summary": tool.summary.pick(wanted), "about": tool.about.pick(wanted), "foreign": introduction(&tool.summary, &tool.about).foreign(wanted),
                "names": tool.name.known(wanted).into_iter().chain(commands.iter().flat_map(|c| c.title.known(wanted))).collect::<Vec<_>>(),
                "icon": tool.icon, "logo": tool.logo, "pictures": tool.pictures, "has": has.collect::<Vec<_>>(), "platforms": best.systems(), "lacks": lacks,
                "looks": tool.looks.iter().map(|l| json!({ "id": l.id, "name": l.name.pick(wanted), "font": l.font, "light": l.light, "dark": l.dark })).collect::<Vec<_>>(),
                "notes": best.notes, "history": past.map(|v| json!({ "version": v.version, "published": v.published, "notes": v.notes })).collect::<Vec<_>>(),
                "languages": tool.name.tags(), "background": best.background,
                "actions": commands.iter().map(|c| json!({ "title": c.title.pick(wanted), "keys": c.hotkey })).collect::<Vec<_>>(),
                "permissions": best.wants().map(|(name, why)| json!({ "name": name, "why": why.pick(wanted), "sensitive": permissions::level(name) == Some(permissions::Level::Sensitive) })).collect::<Vec<_>>(),
                "category": tool.category, "color": tool.color, "repo": tool.repo, "official": tool.official,
                "version": best.version, "url": asset.url, "sha256": asset.sha256, "size": asset.size,
                "installed": mine.is_some(), "update": next.is_some(), "published": best.published, "added": tool.added,
                "extra": mine.zip(next).map(|(m, n)| market::extra(m, n)).unwrap_or_default(),
            }))
        });
        let picks = index.picks.iter().map(|p| json!({ "title": p.title.pick(wanted), "note": p.note.pick(wanted), "symbol": p.symbol, "tools": p.tools }));
        json!({ "time": index.time, "tools": tools.collect::<Vec<_>>(), "picks": picks.collect::<Vec<_>>() })
    })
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
    runner::stop(id.to_owned());
}

/// 随 Atlas 一起来的工具都在哪个文件夹里，和每个工具里面还有一层什么。
/// 打包好的在 `Contents/Resources/tools/` 里，开发时在仓库的 `tools/*/dist` 里。
fn official_place() -> Option<(PathBuf, &'static str)> {
    let beside = |exe: PathBuf| {
        let folder = exe.canonicalize().ok()?.parent()?.to_owned();
        Some(if cfg!(windows) { folder.join("nsh/assets/tools") } else { folder.parent()?.join("Resources/tools") })
    };
    let packaged = std::env::current_exe().ok().and_then(beside);
    let (root, inner) = match packaged.filter(|p| p.is_dir()) {
        Some(root) => (root, ""),
        None if cfg!(debug_assertions) => (Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools"), "dist"),
        None => return None,
    };
    Some((root.canonicalize().ok()?, inner))
}

/// 这个文件夹是不是随 Atlas 一起来的工具。只看位置，不读清单：每查一个工具都要问一次，读全部清单的话，工具一多启动就要好几秒。
pub fn is_official(folder: &Path) -> bool {
    let Some(((root, inner), folder)) = official_place().zip(folder.canonicalize().ok()) else { return false };
    let own = if inner.is_empty() { Some(folder.as_path()) } else { folder.parent().filter(|_| folder.ends_with(inner)) };
    own.and_then(Path::parent) == Some(&root)
}

/// 随 Atlas 一起来的工具所在的文件夹。要读每个工具的清单，别在循环里调。
pub fn official() -> Vec<PathBuf> {
    let Some((root, inner)) = official_place() else { return vec![] };
    let Ok(entries) = std::fs::read_dir(root) else { return vec![] };
    // 别的系统的工具不列
    let runs_here = |p: &PathBuf| std::fs::read_to_string(p.join("atlas.json")).is_ok_and(|text| !matches!(manifest::parse(&text), Err(e) if e.key == "manifest.platform"));
    let mut found: Vec<_> = entries.flatten().map(|e| e.path().join(inner)).filter(runs_here).collect();
    found.sort();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn official_tools_are_known_by_place() {
        let tools = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools");
        let dist = tools.join("clipboard/dist");
        if dist.is_dir() {
            assert!(is_official(&dist));
        }
        for other in [tools.join("clipboard"), tools.clone(), tools.join("clipboard/没有/dist"), std::env::temp_dir()] {
            assert!(!is_official(&other), "{other:?}");
        }
    }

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
        let icon = Path::new("/tools/a").join("assets/b.svg");
        assert_eq!((&all["rows"][1]["icon"], &all["rows"][1]["image"]), (&json!(icon), &json!("data:image/png;base64,AA")));
    }
}
