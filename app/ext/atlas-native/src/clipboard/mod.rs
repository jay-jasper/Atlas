//! 剪贴板：`clipboard.*` 和 `text.insert`。

pub mod board;
#[cfg_attr(windows, path = "../win/see.rs")]
pub mod see;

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
    /// 只要文字，看一眼就算，什么都不存。
    words: bool,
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
    /// 几个文件，和在访达里复制一样。
    files: Vec<String>,
    /// 一张图片在哪。
    image: Option<String>,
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
            tidy(folder);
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
        // 用户正按着这几条，指针出了窗口就能放进别的应用。Windows 上还没有
        "clipboard.drag" => {
            #[cfg(target_os = "macos")]
            {
                let (tool, folder, ids) = (tool.to_owned(), folder.to_owned(), ids("ids"));
                runner::on_main(move |mtm| crate::carry::out(mtm, move || {
                    let all = ids.iter().map(|id| clip(&tool, &folder, id)).collect::<Result<Vec<_>, _>>().ok()?;
                    let place = folder.join("dragged");
                    // 上次拖出去的图，对方早就拿走了
                    _ = std::fs::remove_dir_all(&place);
                    Some(if all.len() == 1 { all.into_iter().next()? } else { Snapshot::merge(all) }.with_files(&place))
                }));
            }
            Ok(Value::Null)
        }
        // 工具没记住的内容，留着也没人能看到
        "clipboard.keepOnly" => {
            tidy(folder);
            let keep = serde_json::to_string(&ids("ids")).unwrap_or_default();
            db(&|db| {
                db.own(|db| db.execute("DELETE FROM atlas_clips WHERE id NOT IN (SELECT value FROM json_each(?))", [&keep]))?;
                Ok(Value::Null)
            })
        }
        "clipboard.image" => {
            let side = data["size"].as_f64().unwrap_or(800.0).clamp(16.0, 2000.0);
            let clip = clip(tool, folder, data["id"].as_str().unwrap_or_default())?;
            // 文件给第一页的样子；画不出来就用访达复制时带的图标。图片自己就是，不用找文件
            let page = (clip.kind() == Some("file")).then(|| clip.files().iter().find_map(|path| std::fs::read(crate::files::thumbnail(Path::new(path), &folder.join("looks"))?).ok())).flatten();
            let png = page.as_deref().or_else(|| clip.image()).and_then(|image| board::thumbnail(image, side));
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
        // 现在剪贴板里的图片，或者复制的图片文件；没有就是空的。放成 `Held`，不进脚本
        "clipboard.currentImage" => {
            let Ok(now) = board::read() else { return Ok(Value::Null) };
            let file = now.files().first().and_then(|path| std::fs::read(path).ok());
            let Some(png) = file.as_deref().or(now.image()).and_then(board::png) else { return Ok(Value::Null) };
            let place = folder.join("held");
            std::fs::create_dir_all(&place).map_err(|e| e.to_string())?;
            let path = place.join(format!("{}.png", uuid()?));
            std::fs::write(&path, &png).map_err(|e| e.to_string())?;
            let (width, height) = board::pixels(&png).unwrap_or_default();
            Ok(json!({ "path": path, "kind": "image", "size": png.len(), "width": width, "height": height }))
        }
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
            // 等的时候用户换了应用就没放进去，内容留在剪贴板里
            let done = typing::insert(&content, restore, back);
            Ok(json!({ "copied": !done }))
        }
        _ => Err(format!("unknown:{name}")),
    }
}

/// 记录是加密存的，拖出去的图和文件的小图不是：删记录、重新打开时一起清掉，小图要用再画。
fn tidy(folder: &Path) {
    _ = std::fs::remove_dir_all(folder.join("looks"));
    let dragged = folder.join("dragged");
    // 刚拖出去的，对方可能还在拿
    let old = dragged.metadata().and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age.as_secs() > 60));
    if old {
        _ = std::fs::remove_dir_all(dragged);
    }
}

/// 存过的一条。
pub fn clip(tool: &str, folder: &Path, id: &str) -> Result<Snapshot, String> {
    let bytes: Option<Vec<u8>> = crate::data::with(tool, folder, |db| {
        db.own(|db| db.query_row("SELECT data FROM atlas_clips WHERE id = ?", [id], |row| row.get(0)).optional())
    })?;
    bytes.and_then(|b| Snapshot::from_bytes(&b)).ok_or_else(|| "clipboard:gone".into())
}

fn uuid() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
/// 一张图片：聊天软件要图，访达要文件，两样都放。
fn picture(folder: &Path, path: &Path) -> Result<Snapshot, String> {
    let bytes = std::fs::read(path).map_err(|_| format!("gone:{}", path.display()))?;
    let bytes = if bytes.starts_with(b"\x89PNG") { bytes } else { board::png(&bytes).ok_or("clipboard:noImage")? };
    let made = Snapshot(vec![vec![("public.png".into(), bytes)]]);
    #[cfg(target_os = "macos")]
    let made = {
        let place = folder.join("dragged");
        _ = std::fs::remove_dir_all(&place);
        made.with_files(&place)
    };
    #[cfg(windows)]
    let _ = folder;
    Ok(made)
}

pub fn content(tool: &str, folder: &Path, data: Value) -> Result<(Snapshot, bool), String> {
    let wanted: Content = serde_json::from_value(data).map_err(|e| e.to_string())?;
    let mut content = match (&wanted.id, &wanted.text) {
        (Some(id), _) => clip(tool, folder, id)?,
        (None, Some(text)) => Snapshot::text(text),
        (None, None) if !wanted.ids.is_empty() => {
            Snapshot::merge(wanted.ids.iter().map(|id| clip(tool, folder, id)).collect::<Result<_, _>>()?)
        }
        (None, None) if wanted.image.is_some() => picture(folder, Path::new(&wanted.image.unwrap_or_default()))?,
        (None, None) if !wanted.files.is_empty() => Snapshot::of_files(&wanted.files),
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
        match board::pooled(|| changed(now, empty >= TRIES)) {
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
    let wanted: Vec<(String, std::path::PathBuf, bool)> = watching()
        .iter_mut()
        .filter(|w| !w.rules.paused && !w.rules.ignore.contains(&source) && (w.rules.remote || !marks.remote))
        .filter_map(|w| (!std::mem::take(&mut w.skip)).then(|| (w.tool.clone(), w.folder.clone(), w.rules.words)))
        .collect();
    if wanted.is_empty() {
        return true;
    }
    let content = match board::read() {
        Ok(content) => content,
        Err(size) => {
            for (tool, ..) in wanted {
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
    drop(content); // 大图别同时留两份
    for (tool, folder, words) in wanted {
        if words {
            // 一大篇的多半是在搬资料，不为它把工具叫醒
            if kind == "text" && event["text"].as_str().is_some_and(|text| text.len() < 100_000) {
                runner::send(tool, "clipboard.changed".into(), event.clone());
            }
            continue;
        }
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
