//! 剪贴板：`clipboard.*` 和 `text.insert`。

pub mod board;
#[cfg_attr(windows, path = "../win/see.rs")]
mod see;

use std::{
    path::Path,
    sync::{Mutex, Once, atomic::{AtomicBool, Ordering}},
    thread::sleep,
    time::Duration,
};

use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::OptionalExtension;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{data::Data, tools::{emit, runner}, typing, windows::ax};
use board::Snapshot;

/// [实测] 每 0.1 到 0.2 秒查一次，快速复制 100 次都没漏，几乎不占处理器。
const POLL: Duration = Duration::from_millis(150);
/// 读到空的就再读，最多几次。
const TRIES: u32 = 10;
/// 这么多秒没人碰键盘和鼠标，才去认图片里的字。
const IDLE: f64 = 5.0;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Rules {
    /// 从 iPhone 或另一台 Mac 传来的也记。
    remote: bool,
    /// 不记这些应用的。
    ignore: Vec<String>,
    /// 暂停。
    paused: bool,
}

struct Watch {
    tool: String,
    folder: std::path::PathBuf,
    rules: Rules,
    skip: bool,
}

/// Atlas 正借用剪贴板读选中的内容，这时变的不记。
pub static BORROWING: AtomicBool = AtomicBool::new(false);
/// 这次启动里有没有带用户去开过权限。
static GUIDED: AtomicBool = AtomicBool::new(false);

/// 在记录剪贴板的工具，可以不止一个。
static WATCHING: Mutex<Vec<Watch>> = Mutex::new(Vec::new());

fn watching() -> std::sync::MutexGuard<'static, Vec<Watch>> {
    WATCHING.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Deserialize)]
#[serde(default)]
#[derive(Default)]
struct Content {
    /// 存过的一条。
    id: Option<String>,
    /// 存过的几条，合成一条。
    ids: Vec<String>,
    text: Option<String>,
    html: Option<String>,
    plain: bool,
    /// 放进这些应用时只要纯文字。
    #[serde(rename = "plainIn")]
    plain_in: Vec<String>,
    /// 图片换成 PNG。
    png: bool,
    /// 标成敏感内容，剪贴板软件都不记。
    secret: bool,
    /// 用完还原剪贴板。
    restore: bool,
}

pub fn call(tool: &str, folder: &Path, name: &str, data: Value) -> Result<Value, String> {
    let ids = |key: &str| -> Vec<String> { serde_json::from_value(data[key].clone()).unwrap_or_default() };
    let db = |f: &dyn Fn(&Data) -> Result<Value, String>| crate::data::with(tool, folder, f);
    match name {
        "clipboard.watch" => {
            let background = crate::tools::with_store(|s| s.get(tool).and_then(|t| t.manifest.as_ref()).is_some_and(|m| m.background))?;
            if !background {
                return Err("clipboard:background".into());
            }
            let rules: Rules = serde_json::from_value(data).map_err(|e| e.to_string())?;
            emit(tool, "paused", json!(rules.paused));
            let mut all = watching();
            all.retain(|w| w.tool != tool);
            all.push(Watch { tool: tool.into(), folder: folder.into(), rules, skip: false });
            static STARTED: Once = Once::new();
            STARTED.call_once(|| _ = std::thread::Builder::new().name("clipboard".into()).spawn(watch));
            Ok(json!({ "access": board::access() }))
        }
        "clipboard.skipNext" => {
            watching().iter_mut().filter(|w| w.tool == tool).for_each(|w| w.skip = true);
            Ok(Value::Null)
        }
        "clipboard.status" => Ok(json!({ "access": board::access() })),
        "clipboard.forget" => {
            let ids = ids("ids");
            db(&|db| {
                db.own(|db| {
                    for id in &ids {
                        db.prepare_cached("DELETE FROM atlas_clips WHERE id = ?")?.execute([id])?;
                    }
                    db.execute_batch("PRAGMA incremental_vacuum")
                })?;
                Ok(Value::Null)
            })
        }
        // 工具没记住的内容，留着也没人能看到
        "clipboard.keepOnly" => {
            let keep = serde_json::to_string(&ids("ids")).unwrap_or_default();
            db(&|db| {
                db.own(|db| db.execute("DELETE FROM atlas_clips WHERE id NOT IN (SELECT value FROM json_each(?))", [&keep]))?;
                Ok(Value::Null)
            })
        }
        "clipboard.image" => {
            let side = data["size"].as_f64().unwrap_or(800.0).clamp(16.0, 2000.0);
            let clip = clip(tool, folder, data["id"].as_str().unwrap_or_default())?;
            let png = clip.image().and_then(|image| board::thumbnail(image, side));
            Ok(png.map(|png| format!("data:image/png;base64,{}", STANDARD.encode(png))).into())
        }
        // 只在没人用电脑的时候认；有人在用就返回空的，工具过会儿再试
        "clipboard.recognize" => {
            if see::idle() < IDLE {
                return Ok(Value::Null);
            }
            let clip = clip(tool, folder, data["id"].as_str().unwrap_or_default())?;
            let (text, codes) = clip.image().map(see::recognize).transpose()?.unwrap_or_default();
            Ok(json!({ "text": text, "codes": codes }))
        }
        "clipboard.html" => Ok(clip(tool, folder, data["id"].as_str().unwrap_or_default())?.html().into()),
        "clipboard.files" => {
            let clip = clip(tool, folder, data["id"].as_str().unwrap_or_default())?;
            Ok(clip.files().iter().map(|p| json!({ "path": p, "exists": Path::new(p).exists() })).collect())
        }
        // 记录是从哪些应用来的，工具本来就知道，这里只给图标
        "clipboard.icons" => {
            let cache = folder.join("icons");
            let apps = data["apps"].as_array().into_iter().flatten().filter_map(serde_json::Value::as_str).take(100);
            Ok(apps.filter_map(|app| Some((app.to_owned(), json!(crate::tools::calls::icon_of(app, &cache)?)))).collect::<serde_json::Map<_, _>>().into())
        }
        "clipboard.text" => Ok(clip(tool, folder, data["id"].as_str().unwrap_or_default())?.plain().into()),
        // 现在剪贴板里的文字，不是文字就是空的
        "clipboard.current" => Ok(board::read().ok().and_then(|c| c.plain()).into()),
        "clipboard.write" => {
            board::write(&content(tool, folder, data)?.0, false);
            Ok(Value::Null)
        }
        "text.insert" => {
            let cursor = data["cursor"].as_u64().map(|n| n as usize);
            let (content, restore) = content(tool, folder, data)?;
            let back = crate::expand::after_cursor(&content.plain().unwrap_or_default(), cursor);
            emit(tool, "close", Value::Null);
            if ax::allowed() == ax::Allowed::None {
                board::write(&content, false);
                // 带用户去允许，每次启动只带一回，不每次粘贴都弹
                if !GUIDED.swap(true, Ordering::SeqCst) {
                    emit(tool, "system", Value::Null);
                }
                return Ok(json!({ "copied": true }));
            }
            typing::insert(&content, restore, back);
            Ok(json!({ "copied": false }))
        }
        _ => Err(format!("unknown:{name}")),
    }
}

/// 存过的一条。
pub fn clip(tool: &str, folder: &Path, id: &str) -> Result<Snapshot, String> {
    let bytes: Option<Vec<u8>> = crate::data::with(tool, folder, |db| {
        db.own(|db| db.query_row("SELECT data FROM atlas_clips WHERE id = ?", [id], |row| row.get(0)).optional())
    })?;
    bytes.and_then(|b| Snapshot::from_bytes(&b)).ok_or_else(|| "clipboard:gone".into())
}

pub fn content(tool: &str, folder: &Path, data: Value) -> Result<(Snapshot, bool), String> {
    let wanted: Content = serde_json::from_value(data).map_err(|e| e.to_string())?;
    let mut content = match (&wanted.id, &wanted.text) {
        (Some(id), _) => clip(tool, folder, id)?,
        (None, Some(text)) => Snapshot::text(text),
        (None, None) if !wanted.ids.is_empty() => {
            Snapshot::merge(wanted.ids.iter().map(|id| clip(tool, folder, id)).collect::<Result<_, _>>()?)
        }
        (None, None) => return Err("text or id".into()),
    };
    // 图片和文件没有纯文字可用，按规则变纯文字时不动它们
    let by_rule = !wanted.plain_in.is_empty() && content.kind() == Some("text") && ax::front().is_some_and(|app| wanted.plain_in.contains(&app.id));
    if wanted.png {
        let png = content.image().and_then(board::png).ok_or("clipboard:noImage")?;
        content = Snapshot(vec![vec![("public.png".into(), png)]]);
    } else if wanted.plain || by_rule {
        content = Snapshot::text(&content.plain().ok_or("clipboard:noText")?);
    } else if let (Some(html), Some(first)) = (wanted.html, content.0.first_mut()) {
        first.push(("public.html".into(), html.into_bytes()));
    }
    if let Some(first) = content.0.first_mut().filter(|_| wanted.secret) {
        first.push((board::CONCEALED.into(), vec![]));
    }
    Ok((content, wanted.restore))
}

/// 一直在后台看剪贴板变没变。
fn watch() {
    let (mut seen, mut empty) = (board::count(), 0);
    loop {
        sleep(POLL);
        let now = board::count();
        if now == seen {
            continue;
        }
        if watching().is_empty() {
            seen = now;
            continue;
        }
        match changed(now, empty >= TRIES) {
            true => (seen, empty) = (now, 0),
            // 来源还没把内容放好，下次再读
            false => empty += 1,
        }
    }
}

/// 剪贴板变了。读到空的返回 `false`。
fn changed(count: isize, last_try: bool) -> bool {
    if BORROWING.load(Ordering::SeqCst) {
        return true;
    }
    let marks = board::marks();
    if marks.ours || marks.private {
        return true;
    }
    let ax::Program { id: source, name, .. } = ax::front().unwrap_or_default();
    // 先定下给谁，都不要就不读
    let wanted: Vec<(String, std::path::PathBuf)> = watching()
        .iter_mut()
        .filter(|w| !w.rules.paused && !w.rules.ignore.contains(&source) && (w.rules.remote || !marks.remote))
        .filter_map(|w| (!std::mem::take(&mut w.skip)).then(|| (w.tool.clone(), w.folder.clone())))
        .collect();
    if wanted.is_empty() {
        return true;
    }
    let content = match board::read() {
        Ok(content) => content,
        Err(size) => {
            for (tool, _) in wanted {
                runner::send(tool, "clipboard.tooBig".into(), json!({ "size": size }));
            }
            return true;
        }
    };
    // 读的时候又换了内容，刚才看的标记就不算数，可能换成了密码
    if board::count() != count {
        return false;
    }
    let Some(kind) = content.kind() else { return last_try };
    let id = content.id();
    let (bytes, text) = (content.to_bytes(), content.plain().filter(|_| kind != "image"));
    let pixels = (kind == "image").then(|| content.image().and_then(board::pixels)).flatten();
    let event = json!({
        "id": id, "kind": kind, "text": text, "files": content.files(), "rich": content.is_rich(), "size": bytes.len(),
        "width": pixels.map(|p| p.0), "height": pixels.map(|p| p.1), "source": source, "sourceName": name,
    });
    for (tool, folder) in wanted {
        let kept = crate::data::with(&tool, &folder, |db| {
            db.own(|db| db.execute("INSERT OR REPLACE INTO atlas_clips (id, data) VALUES (?, ?)", (&id, &bytes)))
        });
        match kept {
            Ok(_) => {
                crate::queue::copied(&tool, &id);
                runner::send(tool, "clipboard.changed".into(), event.clone());
            }
            Err(error) => runner::send(tool, "clipboard.failed".into(), json!({ "error": error })),
        }
    }
    true
}

/// 工具停了，或者收回了权限。
pub fn forget(tool: &str) {
    let mut all = watching();
    if all.iter().any(|w| w.tool == tool) {
        all.retain(|w| w.tool != tool);
        emit(tool, "paused", json!(false));
    }
}
