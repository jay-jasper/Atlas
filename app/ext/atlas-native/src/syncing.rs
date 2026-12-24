//! 一直在后台同步：把本机改的写进文件夹，看别的电脑写了什么，有新的就叫工具来拿。规则在 `sync.rs`。

use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{Condvar, Mutex, MutexGuard, Once},
    time::Duration,
};

use serde_json::{Value, json};

use crate::{
    data,
    secrets::{self, Key},
    sync::{self, Cache, Put, Space, Wins},
    tools::{runner, store::SyncPlace, with_store},
};

/// 密钥存成这个名字。
const NAME: &str = "atlas.sync";
/// 多久看一次文件夹。
const EVERY: Duration = Duration::from_secs(20);
/// 本机改了以后等这么久再写，连着改几次只写一次。
const SOON: Duration = Duration::from_secs(3);

/// 界面上写的：上次什么时候同步好的，出了什么问题。
static STATUS: Mutex<(Option<i64>, Option<String>)> = Mutex::new((None, None));
static POKED: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

#[derive(Default)]
struct Work {
    /// 能同步的、正在运行的工具，和一边删一边改时听谁的。
    tools: HashMap<String, Wins>,
    caches: HashMap<String, Cache>,
    key: Option<(String, Key)>,
    /// 已经叫过它把已有的都交来。
    asked: HashSet<String>,
}
static WORK: Mutex<Option<Work>> = Mutex::new(None);

fn lock<T>(of: &Mutex<T>) -> MutexGuard<'_, T> {
    of.lock().unwrap_or_else(|e| e.into_inner())
}

/// 马上看一次。
pub fn poke() {
    *lock(&POKED.0) = true;
    POKED.1.notify_all();
}

pub fn status() -> Result<Value, String> {
    let Some(place) = with_store(|s| s.sync_place().cloned())? else { return Ok(Value::Null) };
    let (last, error) = lock(&STATUS).clone();
    Ok(json!({ "folder": place.folder, "last": last, "error": error }))
}

pub fn start(folder: &Path, password: &str, renew: bool) -> Result<(), String> {
    let (key, salt) = if renew { sync::reset(folder, password) } else { sync::unlock(folder, password) }?;
    let data = with_store(|s| s.data_dir(NAME))?;
    secrets::put(NAME, &data, &key)?;
    with_store(|s| s.set_sync_place(Some(SyncPlace { folder: folder.to_owned(), salt, since: sync::now() })))?.map_err(|e| e.to_string())?;
    *lock(&STATUS) = (None, None);
    poke();
    Ok(())
}

struct Place {
    at: SyncPlace,
    device: String,
}

impl Place {
    /// 换了文件夹或密码、关了又打开，都会变，变了就从头来。
    fn name(&self, tool: &str) -> Result<String, String> {
        let from = with_store(|s| s.get(tool).map_or(0, |t| t.synced_from))?;
        Ok(format!("{} {} {from}", self.at.salt, self.at.since))
    }
}

fn place() -> Result<Option<Place>, String> {
    with_store(|s| {
        let Some(at) = s.sync_place().cloned() else { return Ok(None) };
        let device = s.device().map_err(|e| e.to_string())?;
        Ok(Some(Place { at, device }))
    })?
}

/// 这个工具打开了同步。
fn wanted(tool: &str) -> bool {
    with_store(|s| s.sync_place().is_some() && s.get(tool).is_some_and(|t| t.enabled && t.sync)).unwrap_or_default()
}

impl Work {
    fn key(&mut self, place: &Place) -> Result<Key, String> {
        if let Some((salt, key)) = &self.key
            && *salt == place.at.salt
        {
            return Ok(*key);
        }
        let key = secrets::key(NAME, &with_store(|s| s.data_dir(NAME))?, false).map_err(|_| "sync:password")?;
        self.key = Some((place.at.salt.clone(), key));
        self.caches.clear();
        Ok(key)
    }
}

pub fn call(tool: &str, folder: &Path, name: &str, data: Value) -> Result<Value, String> {
    if name == "sync.follow" {
        let wins = if data["deletes"] == true { Wins::Delete } else { Wins::Edit };
        let mut work = lock(&WORK);
        let work = work.get_or_insert_default();
        work.tools.insert(tool.into(), wins);
        // 上次交到一半就停了的，重新来
        work.asked.retain(|asked| !asked.starts_with(&format!("{tool} ")));
        static STARTED: Once = Once::new();
        STARTED.call_once(|| _ = std::thread::Builder::new().name("sync".into()).spawn(run));
        poke();
        return Ok(Value::Null);
    }
    if !wanted(tool) {
        // 关着的时候也记下删了哪些，再打开时不会被别的电脑带回来
        if name == "sync.put" && with_store(|s| s.get(tool).is_some_and(|t| t.synced_from > 0))? {
            let mut items: Vec<Put> = serde_json::from_value(data["items"].clone()).map_err(|e| e.to_string())?;
            items.retain(Put::is_deletion);
            data::with(tool, folder, |db| sync::put(db, &items, sync::now()))?;
        }
        return Ok(if name == "sync.pull" { json!([]) } else { Value::Null });
    }
    let list = |key: &str| data[key].clone();
    let text = |e: serde_json::Error| e.to_string();
    match name {
        "sync.put" => {
            let items: Vec<Put> = serde_json::from_value(list("items")).map_err(text)?;
            // 刚打开同步时分几次交，交完了才算开始
            let settled = if data["done"] == true { place()?.map(|p| p.name(tool)).transpose()? } else { None };
            data::with(tool, folder, |db| {
                sync::put(db, &items, sync::now())?;
                settled.as_ref().map_or(Ok(()), |name| sync::settle(db, name))
            })?;
            poke();
        }
        "sync.forget" => {
            let keys: Vec<String> = serde_json::from_value(list("keys")).map_err(text)?;
            data::with(tool, folder, |db| sync::forget(db, &keys))?;
            poke();
        }
        "sync.pull" => {
            let Some(place) = place()? else { return Ok(json!([])) };
            let mut work = lock(&WORK);
            let work = work.get_or_insert_default();
            let key = work.key(&place)?;
            let wins = work.tools.get(tool).copied().unwrap_or_default();
            let cache = work.caches.entry(tool.into()).or_default();
            return Ok(Space { root: &place.at.folder, device: &place.device, key: &key, tool, db: (tool, folder) }.pull(cache, wins)?.into());
        }
        "sync.applied" => {
            let done: Vec<(String, i64)> = serde_json::from_value(list("done")).map_err(text)?;
            let mut work = lock(&WORK);
            let cache = work.get_or_insert_default().caches.entry(tool.into()).or_default();
            sync::applied(&(tool, folder), cache, &done)?;
            poke();
        }
        _ => return Err(format!("unknown:{name}")),
    }
    Ok(Value::Null)
}

fn run() {
    loop {
        {
            let guard = lock(&POKED.0);
            let (mut poked, _) = POKED.1.wait_timeout_while(guard, EVERY, |poked| !*poked).unwrap_or_else(|e| e.into_inner());
            if std::mem::take(&mut *poked) {
                drop(poked);
                std::thread::sleep(SOON);
                *lock(&POKED.0) = false;
            }
        }
        match once() {
            Ok(true) => *lock(&STATUS) = (Some(sync::now()), None),
            Ok(false) => {}
            Err(error) => lock(&STATUS).1 = Some(error),
        }
    }
}

/// 所有工具都看一遍。没开同步返回 `false`。
fn once() -> Result<bool, String> {
    let Some(place) = place()? else { return Ok(false) };
    if !place.at.folder.is_dir() {
        return Err("sync:folder".into());
    }
    if sync::salt(&place.at.folder).is_some_and(|salt| salt != place.at.salt) {
        return Err("sync:password".into());
    }
    let mut work = lock(&WORK);
    let work = work.get_or_insert_default();
    let key = work.key(&place)?;
    for (tool, wins) in work.tools.clone() {
        if with_store(|s| s.get(&tool).is_none())? {
            work.tools.remove(&tool);
            continue;
        }
        if !wanted(&tool) {
            continue;
        }
        let folder = with_store(|s| s.data_dir(&tool))?;
        let cache = work.caches.entry(tool.clone()).or_default();
        let name = place.name(&tool)?;
        if data::with(&tool, &folder, sync::place)?.as_deref() != Some(&*name) {
            if work.asked.insert(format!("{tool} {name}")) {
                data::with(&tool, &folder, sync::begin)?;
                sync::wipe(&place.at.folder, &tool, &place.device)?;
                *cache = Cache::default();
                runner::send(tool, "sync.begin".into(), Value::Null);
            }
            continue;
        }
        let space = Space { root: &place.at.folder, device: &place.device, key: &key, tool: &tool, db: (&*tool, &*folder) };
        space.push(sync::now())?;
        if !space.pull(cache, wins)?.is_empty() {
            runner::send(tool, "sync.changed".into(), Value::Null);
        }
    }
    Ok(true)
}
