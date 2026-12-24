//! 用一个用户自己选的文件夹在几台电脑之间同步。每台电脑只写自己的文件，全部加密。
//!
//! 文件夹里：`atlas-sync.json` 是盐和验证密码用的一小段；`工具/电脑/00.atlas` 到 `31.atlas` 是这台电脑改过的条目，
//! `工具/电脑/clips/编号.atlas` 是剪贴板的完整内容。

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use chacha20poly1305::{
    XChaCha20Poly1305, XNonce,
    aead::{Aead, KeyInit, Payload},
};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{data::Data, secrets::Key};

/// 从密码算密钥要用多少 KB 内存，越多越难猜。测试时少用点，不然太慢。
const MEMORY: u32 = if cfg!(test) { 1024 } else { 64 * 1024 };
const MAGIC: &[u8] = b"ATLSYNC1";
const HEADER: &str = "atlas-sync.json";
const SHARDS: u8 = 32;
/// 大于这么多的剪贴板内容不同步。
const CLIP: usize = 10 << 20;
/// 一次最多交给工具几条。
const BATCH: usize = 200;
/// 删除的记录留多久，够所有电脑都看到。
const KEEP_DELETED: i64 = 180 * 86_400_000;

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// 一条内容的一个版本。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    /// 什么时候改的。
    pub at: i64,
    /// 改之前看到的是哪个版本，没有是 0。
    #[serde(default)]
    base: i64,
    /// 什么时候有的这条，重新复制一次也算。
    made: i64,
    #[serde(default)]
    deleted: bool,
    #[serde(default)]
    value: Value,
    /// 完整内容在 `clips` 里。
    #[serde(default)]
    clip: bool,
}

/// 一边删了、另一边同时改了，听谁的。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Wins {
    Delete,
    #[default]
    Edit,
}

/// `b` 该不该换掉 `a`。`b` 不比 `a` 早。
fn replaces(wins: Wins, a: &Entry, b: &Entry) -> bool {
    match (a.deleted, b.deleted) {
        (true, false) => wins == Wins::Edit || b.made > a.at,
        // 改的那边没看到删除，删的那边也没看到这次改动
        (false, true) => wins == Wins::Delete || a.at <= b.base,
        _ => true,
    }
}

/// 几台电脑各有一个版本时，用谁的。每台电脑算出来都一样。
fn winner<'a>(wins: Wins, all: &mut Vec<(&'a str, &'a Entry)>) -> Option<(&'a str, &'a Entry)> {
    all.sort_by_key(|(device, e)| (e.at, *device));
    all.iter().copied().reduce(|a, b| if replaces(wins, a.1, b.1) { b } else { a })
}

#[derive(Serialize, Deserialize)]
struct Header {
    version: u32,
    salt: String,
    check: String,
}

fn seal(key: &Key, place: &str, plain: &[u8]) -> Result<Vec<u8>, String> {
    let mut nonce = [0u8; 24];
    getrandom::fill(&mut nonce).map_err(|e| e.to_string())?;
    let cipher = XChaCha20Poly1305::new(key.into());
    let body = cipher.encrypt(&XNonce::from(nonce), Payload { msg: plain, aad: place.as_bytes() }).map_err(|e| e.to_string())?;
    Ok([MAGIC, &nonce, &body].concat())
}

/// `place` 是放在哪，挪了位置的文件也打不开。
fn open(key: &Key, place: &str, bytes: &[u8]) -> Option<Vec<u8>> {
    let (nonce, body) = bytes.strip_prefix(MAGIC)?.split_at_checked(24)?;
    let nonce: [u8; 24] = nonce.try_into().ok()?;
    XChaCha20Poly1305::new(key.into()).decrypt(&XNonce::from(nonce), Payload { msg: body, aad: place.as_bytes() }).ok()
}

fn derive(password: &str, salt: &[u8]) -> Result<Key, String> {
    let params = argon2::Params::new(MEMORY, 3, 1, Some(32)).map_err(|e| e.to_string())?;
    let mut key = Key::default();
    argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| e.to_string())?;
    Ok(key)
}

/// 先写在旁边再换过去，网盘不会传走半个文件。
fn write(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let folder = file.parent().ok_or("sync:folder")?;
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let part = folder.join(format!(".{}.part", file.file_name().unwrap_or_default().to_string_lossy()));
    fs::write(&part, bytes).and_then(|()| fs::rename(&part, file)).map_err(|e| e.to_string())
}

/// 用密码打开一个文件夹；第一次用就设成这个密码。返回密钥和盐。
pub fn unlock(root: &Path, password: &str) -> Result<(Key, String), String> {
    if password.is_empty() {
        return Err("sync:password".into());
    }
    if !root.is_dir() {
        return Err("sync:folder".into());
    }
    match fs::read(root.join(HEADER)) {
        Ok(bytes) => {
            let header: Header = serde_json::from_slice(&bytes).map_err(|_| "sync:header")?;
            if header.version != 1 {
                return Err("sync:newer".into());
            }
            let salt = STANDARD.decode(&header.salt).map_err(|_| "sync:header")?;
            let key = derive(password, &salt)?;
            let check = STANDARD.decode(&header.check).map_err(|_| "sync:header")?;
            open(&key, HEADER, &check).ok_or("sync:password")?;
            Ok((key, header.salt))
        }
        // 已经有别的电脑写的东西，只是网盘还没把这个文件下载下来，不能当成新的
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && used(root) => Err("sync:notReady".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => reset(root, password),
        Err(error) => Err(error.to_string()),
    }
}

/// 换一个密码。别的电脑要用新密码重新打开，再把自己的内容写一遍。
pub fn reset(root: &Path, password: &str) -> Result<(Key, String), String> {
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt).map_err(|e| e.to_string())?;
    let key = derive(password, &salt)?;
    let header = Header { version: 1, salt: STANDARD.encode(salt), check: STANDARD.encode(seal(&key, HEADER, b"atlas")?) };
    write(&root.join(HEADER), &serde_json::to_vec_pretty(&header).map_err(|e| e.to_string())?)?;
    Ok((key, header.salt))
}

/// 有没有电脑往这里写过。iCloud 没下载的文件叫 `.名字.icloud`。
fn used(root: &Path) -> bool {
    let inside = |folder: &Path| fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path()).collect::<Vec<_>>();
    root.join(format!(".{HEADER}.icloud")).exists()
        || inside(root).iter().flat_map(|tool| inside(tool)).flat_map(|device| inside(&device)).any(|file| file.to_string_lossy().contains(".atlas"))
}

/// 文件夹现在的盐。和记下的不一样，就是别的电脑换了密码。
pub fn salt(root: &Path) -> Option<String> {
    Some(serde_json::from_slice::<Header>(&fs::read(root.join(HEADER)).ok()?).ok()?.salt)
}

/// 本机以前写在这里的都不要了：换了密码以后，旧密码不该还能打开。
pub fn wipe(root: &Path, tool: &str, device: &str) -> Result<(), String> {
    match fs::remove_dir_all(root.join(tool).join(device)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

/// 完整内容的文件名。不直接用编号，它是工具给的，可能带着 `..`。
fn clip_name(key: &str) -> String {
    let hash: String = Sha256::digest(key)[..16].iter().map(|b| format!("{b:02x}")).collect();
    format!("clips/{hash}")
}

fn shard(key: &str) -> u8 {
    Sha256::digest(key)[0] % SHARDS
}

type Stamp = (u64, Option<SystemTime>);

/// 读过的别的电脑的文件，没变就不再读。
#[derive(Default)]
pub struct Cache {
    files: HashMap<PathBuf, (Stamp, BTreeMap<String, Entry>)>,
    /// 换回了更早的版本：工具记下以后，用新的时间再写一遍，让已经看到较晚那个的电脑也换回来。
    again: HashMap<String, Entry>,
}

/// 用一下数据库。读写同步文件夹可能很慢，那时不能占着它。
pub trait Lock {
    fn with<R>(&self, f: impl FnOnce(&Data) -> Result<R, String>) -> Result<R, String>;
}

impl Lock for (&str, &Path) {
    fn with<R>(&self, f: impl FnOnce(&Data) -> Result<R, String>) -> Result<R, String> {
        crate::data::with(self.0, self.1, f)
    }
}

/// 别的电脑写的：电脑、编号、版本。
type Others = BTreeMap<String, BTreeMap<String, Entry>>;

/// 一个工具的同步。
pub struct Space<'a, D> {
    pub root: &'a Path,
    pub device: &'a str,
    pub key: &'a Key,
    pub tool: &'a str,
    pub db: D,
}

/// 工具交来的一条。
#[derive(Debug, Clone, Deserialize)]
pub struct Put {
    key: String,
    #[serde(default)]
    value: Value,
    #[serde(default)]
    deleted: bool,
    made: Option<i64>,
    /// 刚打开同步时交来的，写它原来是什么时候改的。
    at: Option<i64>,
    /// 完整内容在剪贴板那张表里，编号就是 `key`。
    #[serde(default)]
    clip: bool,
}

impl Put {
    pub fn is_deletion(&self) -> bool {
        self.deleted
    }
}

fn own_of(db: &Connection, key: &str) -> rusqlite::Result<Option<Entry>> {
    let text: Option<String> = db.prepare_cached("SELECT entry FROM atlas_sync_own WHERE key = ?")?.query_row([key], |r| r.get(0)).optional()?;
    Ok(text.and_then(|t| serde_json::from_str(&t).ok()))
}

/// 本机现在是哪个版本，和是不是只在本机清掉了。
fn seen_of(db: &Connection, key: &str) -> rusqlite::Result<Option<(i64, bool)>> {
    db.prepare_cached("SELECT at, gone FROM atlas_sync_seen WHERE key = ?")?.query_row([key], |r| Ok((r.get(0)?, r.get(1)?))).optional()
}

fn see(db: &Connection, key: &str, at: i64, gone: bool) -> rusqlite::Result<()> {
    db.prepare_cached("INSERT OR REPLACE INTO atlas_sync_seen (key, at, gone) VALUES (?, ?, ?)")?.execute((key, at, gone)).map(|_| ())
}

fn dirty(db: &Connection, key: &str) -> rusqlite::Result<()> {
    db.prepare_cached("INSERT INTO atlas_sync_dirty (shard, n) VALUES (?, 1) ON CONFLICT (shard) DO UPDATE SET n = n + 1")?.execute([shard(key)]).map(|_| ())
}

/// 用户在本机改了这些。
pub fn put(db: &Data, items: &[Put], now: i64) -> Result<(), String> {
    db.own(|db| {
        for item in items {
            let (own, seen) = (own_of(db, &item.key)?, seen_of(db, &item.key)?);
            let base = own.as_ref().map_or(0, |e| e.at).max(seen.map_or(0, |s| s.0));
            let at = item.at.unwrap_or(now).max(base + 1);
            let entry = Entry { at, base, made: item.made.unwrap_or(at), deleted: item.deleted, value: item.value.clone(), clip: item.clip && !item.deleted };
            if own.is_some_and(|o| (o.made, o.deleted, &o.value) == (entry.made, entry.deleted, &entry.value)) {
                continue;
            }
            let text = serde_json::to_string(&entry).unwrap_or_default();
            db.prepare_cached("INSERT OR REPLACE INTO atlas_sync_own (key, entry) VALUES (?, ?)")?.execute((&item.key, text))?;
            see(db, &item.key, at, false)?;
            dirty(db, &item.key)?;
        }
        Ok(())
    })
}

/// 只在本机清掉的：到期、超过大小。不告诉别的电脑，以后也不再拿回来。
pub fn forget(db: &Data, keys: &[String]) -> Result<(), String> {
    db.own(|db| {
        for key in keys {
            let at = seen_of(db, key)?.map_or(0, |s| s.0);
            see(db, key, at, true)?;
            if db.prepare_cached("DELETE FROM atlas_sync_own WHERE key = ?")?.execute([key])? > 0 {
                dirty(db, key)?;
            }
        }
        Ok(())
    })
}

/// 这个工具现在和哪个文件夹同步，换了密码也算换了。
pub fn place(db: &Data) -> Result<Option<String>, String> {
    db.own(|db| db.query_row("SELECT name FROM atlas_sync_place", [], |r| r.get(0)).optional())
}

/// 工具已经把有的都交来了，从现在起和 `place` 同步。
pub fn settle(db: &Data, place: &str) -> Result<(), String> {
    db.own(|db| db.execute("INSERT OR REPLACE INTO atlas_sync_place (id, name) VALUES (1, ?)", [place]).map(|_| ()))
}

/// 从头开始：打开同步、换了文件夹或密码。接下来工具要把已有的都交来。
pub fn begin(db: &Data) -> Result<(), String> {
    db.own(|db| {
        // 删掉过的要留着，不然没见过这次删除的电脑会把它带回来
        db.execute_batch(
            "DELETE FROM atlas_sync_own WHERE NOT json_extract(entry, '$.deleted');
             DELETE FROM atlas_sync_seen WHERE key NOT IN (SELECT key FROM atlas_sync_own);
             DELETE FROM atlas_sync_place;",
        )?;
        for n in 0..SHARDS {
            db.execute("INSERT OR IGNORE INTO atlas_sync_dirty (shard) VALUES (?)", [n])?;
        }
        Ok(())
    })
}

impl<D: Lock> Space<'_, D> {
    fn place(&self, device: &str, name: &str) -> String {
        format!("{}/{device}/{name}.atlas", self.tool)
    }

    fn put_file(&self, name: &str, plain: &[u8]) -> Result<(), String> {
        let place = self.place(self.device, name);
        write(&self.root.join(&place), &seal(self.key, &place, plain)?)
    }

    /// 把本机改过的写进文件夹。
    pub fn push(&self, now: i64) -> Result<(), String> {
        type Rows<A, B> = Vec<(A, B)>;
        let (shards, all): (Rows<u8, i64>, Rows<String, String>) = self.db.with(|db| {
            db.own(|db| {
                let shards: Rows<u8, i64> = db.prepare("SELECT shard, n FROM atlas_sync_dirty")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
                let sql = if shards.is_empty() { "SELECT key, entry FROM atlas_sync_own LIMIT 0" } else { "SELECT key, entry FROM atlas_sync_own" };
                let all = db.prepare(sql)?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
                Ok((shards, all))
            })
        })?;
        if shards.is_empty() {
            return Ok(());
        }
        let mut parts: BTreeMap<u8, BTreeMap<String, Entry>> = shards.iter().map(|(n, _)| (*n, BTreeMap::new())).collect();
        let mut clips = std::collections::HashSet::new();
        for (key, text) in all {
            let Ok(entry) = serde_json::from_str::<Entry>(&text) else { continue };
            if entry.deleted && now - entry.at > KEEP_DELETED {
                continue;
            }
            if entry.clip {
                let name = clip_name(&key);
                clips.insert(format!("{}.atlas", &name["clips/".len()..]));
                if !self.root.join(self.place(self.device, &name)).exists()
                    && let Some(bytes) = self.clip(&key)?.filter(|b| b.len() <= CLIP)
                {
                    self.put_file(&name, &bytes)?;
                }
            }
            if let Some(part) = parts.get_mut(&shard(&key)) {
                part.insert(key, entry);
            }
        }
        for (n, count) in shards {
            let part = &parts[&n];
            let name = format!("{n:02}");
            if part.is_empty() {
                _ = fs::remove_file(self.root.join(self.place(self.device, &name)));
            } else {
                self.put_file(&name, &serde_json::to_vec(part).map_err(|e| e.to_string())?)?;
            }
            // 写成一份清一份，中途断了下次接着写；写的时候又改了，数就对不上，也留到下次
            self.db.with(|db| db.own(|db| db.execute("DELETE FROM atlas_sync_dirty WHERE shard = ? AND n = ?", (n, count))))?;
        }
        // 自己的、已经没有条目用的完整内容
        for file in fs::read_dir(self.root.join(self.tool).join(self.device).join("clips")).into_iter().flatten().flatten() {
            if !clips.contains(&*file.file_name().to_string_lossy()) {
                _ = fs::remove_file(file.path());
            }
        }
        Ok(())
    }

    fn clip(&self, id: &str) -> Result<Option<Vec<u8>>, String> {
        self.db.with(|db| db.own(|db| db.query_row("SELECT data FROM atlas_clips WHERE id = ?", [id], |r| r.get(0)).optional()))
    }

    /// 别的电脑都写了什么。
    fn others(&self, cache: &mut Cache) -> Others {
        let mut found = Others::new();
        for device in fs::read_dir(self.root.join(self.tool)).into_iter().flatten().flatten() {
            let device = device.file_name().to_string_lossy().into_owned();
            if device == self.device || device.starts_with('.') {
                continue;
            }
            for n in 0..SHARDS {
                let place = self.place(&device, &format!("{n:02}"));
                let file = self.root.join(&place);
                let Ok(about) = fs::metadata(&file) else {
                    cache.files.remove(&file);
                    continue;
                };
                let stamp = (about.len(), about.modified().ok());
                if cache.files.get(&file).is_none_or(|(old, _)| *old != stamp) {
                    // 还没传完或者是旧密码写的，打不开就先当没有
                    let read = fs::read(&file).ok().and_then(|b| open(self.key, &place, &b)).and_then(|b| serde_json::from_slice(&b).ok());
                    let Some(entries) = read else { continue };
                    cache.files.insert(file.clone(), (stamp, entries));
                }
                found.entry(device.clone()).or_default().extend(cache.files[&file].1.clone());
            }
        }
        found
    }

    /// 别的电脑上的、本机还没有的改动。做完要调 `applied`。
    pub fn pull(&self, cache: &mut Cache, wins: Wins) -> Result<Vec<Value>, String> {
        let others = self.others(cache);
        let picks = self.db.with(|db| self.pick(db, &others, cache, wins))?;
        let mut changes = vec![];
        for (change, clip) in picks {
            if let Some(device) = clip {
                let key = change["key"].as_str().unwrap_or_default();
                let place = self.place(&device, &clip_name(key));
                // 网盘还没下载完，下次再说
                let Some(bytes) = fs::read(self.root.join(&place)).ok().and_then(|b| open(self.key, &place, &b)) else { continue };
                self.db.with(|db| db.own(|db| db.execute("INSERT OR REPLACE INTO atlas_clips (id, data) VALUES (?, ?)", (key, bytes))))?;
            }
            changes.push(change);
        }
        Ok(changes)
    }

    /// 挑出要换成别人那一版的。后一项是完整内容在哪台电脑那里。
    fn pick(&self, db: &Data, others: &Others, cache: &mut Cache, wins: Wins) -> Result<Vec<(Value, Option<String>)>, String> {
        let mut keys: Vec<&String> = others.values().flat_map(BTreeMap::keys).collect();
        keys.sort_unstable();
        keys.dedup();
        let mut picks = vec![];
        for key in keys {
            let (own, seen) = db.own(|db| Ok((own_of(db, key)?, seen_of(db, key)?)))?;
            let mut all: Vec<(&str, &Entry)> = others.iter().filter_map(|(d, entries)| Some((d.as_str(), entries.get(key)?))).collect();
            all.extend(own.as_ref().map(|e| (self.device, e)));
            let Some((device, best)) = winner(wins, &mut all) else { continue };
            let (at, gone) = seen.unwrap_or((0, false));
            // 更早的版本只有在本机这个版本也在场、确实输了的时候才换回去
            let better = best.at > at || !gone && best.at < at && all.iter().any(|(_, e)| e.at == at);
            if device == self.device || !better {
                continue;
            }
            if seen.is_none() && best.deleted {
                // 本来就没有的，删了也不用告诉工具
                db.own(|db| see(db, key, best.at, false))?;
                continue;
            }
            // 对方改的时候没看到本机这次改动
            let lost = own.as_ref().filter(|o| !o.deleted && !best.deleted && o.at > best.base && o.value != best.value).map(|o| &o.value);
            let mut new = best.at;
            if new < at {
                new = at + 1;
                cache.again.insert(key.clone(), Entry { at: new, base: at, ..best.clone() });
            }
            let change = json!({ "key": key, "value": best.value, "deleted": best.deleted, "at": new, "made": best.made, "lost": lost });
            picks.push((change, best.clip.then(|| device.to_owned())));
            if picks.len() == BATCH {
                break;
            }
        }
        Ok(picks)
    }
}

/// 工具已经记下这些版本。
pub fn applied(db: &impl Lock, cache: &mut Cache, done: &[(String, i64)]) -> Result<(), String> {
    db.with(|db| db.own(|db| {
        for (key, at) in done {
            see(db, key, *at, false)?;
            if let Some(entry) = cache.again.remove(key).filter(|e| e.at == *at) {
                let text = serde_json::to_string(&entry).unwrap_or_default();
                db.prepare_cached("INSERT OR REPLACE INTO atlas_sync_own (key, entry) VALUES (?, ?)")?.execute((key, text))?;
                dirty(db, key)?;
            } else if db.prepare_cached("DELETE FROM atlas_sync_own WHERE key = ?")?.execute([key])? > 0 {
                dirty(db, key)?;
            }
        }
        Ok(())
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Mac {
        db: Data,
        name: &'static str,
        cache: Cache,
        have: BTreeMap<String, Value>,
    }

    struct World {
        folder: PathBuf,
        key: Key,
        wins: Wins,
    }

    impl Lock for &Data {
        fn with<R>(&self, f: impl FnOnce(&Data) -> Result<R, String>) -> Result<R, String> {
            f(self)
        }
    }

    impl World {
        fn new(name: &str, wins: Wins) -> World {
            let folder = crate::data::tests::temp(&format!("sync-{name}"));
            fs::create_dir(folder.join("cloud")).unwrap();
            World { key: unlock(&folder.join("cloud"), "密码").unwrap().0, folder, wins }
        }
        fn mac(&self, name: &'static str) -> Mac {
            Mac { db: Data::open(&self.folder.join(format!("{name}.db")), &[1; 32]).unwrap(), name, cache: Cache::default(), have: BTreeMap::new() }
        }
        /// 写出去，再把别人的拿进来。返回输掉的内容。
        fn sync(&self, mac: &mut Mac) -> Vec<Value> {
            let root = self.folder.join("cloud");
            let space = Space { root: &root, device: mac.name, key: &self.key, tool: "a.b", db: &mac.db };
            space.push(1_000).unwrap();
            let changes = space.pull(&mut mac.cache, self.wins).unwrap();
            let done: Vec<(String, i64)> = changes.iter().map(|c| (c["key"].as_str().unwrap().to_owned(), c["at"].as_i64().unwrap())).collect();
            for c in &changes {
                let key = c["key"].as_str().unwrap().to_owned();
                if c["deleted"] == true { mac.have.remove(&key) } else { mac.have.insert(key, c["value"].clone()) };
            }
            applied(&&mac.db, &mut mac.cache, &done).unwrap();
            space.push(1_000).unwrap();
            changes.iter().filter(|c| !c["lost"].is_null()).map(|c| c["lost"].clone()).collect()
        }
    }

    impl Mac {
        fn edit(&mut self, key: &str, value: &str, now: i64) {
            put(&self.db, &[serde_json::from_value(json!({ "key": key, "value": value, "made": 1 })).unwrap()], now).unwrap();
            self.have.insert(key.into(), json!(value));
        }
        fn delete(&mut self, key: &str, now: i64) {
            put(&self.db, &[serde_json::from_value(json!({ "key": key, "deleted": true })).unwrap()], now).unwrap();
            self.have.remove(key);
        }
    }

    impl Drop for World {
        fn drop(&mut self) {
            _ = fs::remove_dir_all(&self.folder);
        }
    }

    #[test]
    fn everyone_ends_up_with_the_same() {
        let world = World::new("same", Wins::Edit);
        let (mut a, mut b, mut c) = (world.mac("a"), world.mac("b"), world.mac("c"));
        a.edit("1", "甲", 10);
        b.edit("2", "乙", 11);
        for turn in 0..2 {
            world.sync(&mut a);
            world.sync(&mut b);
            _ = turn == 0 && world.sync(&mut c).is_empty();
        }
        assert_eq!(a.have.len(), 2);
        assert_eq!(a.have, b.have);
        // 两边同时改同一条：较晚的留下，另一份交给输掉的那台处理
        a.edit("1", "甲在 A 改", 20);
        b.edit("1", "甲在 B 改", 21);
        assert!(world.sync(&mut b).is_empty());
        assert_eq!(world.sync(&mut a), [json!("甲在 A 改")]);
        assert!(world.sync(&mut b).is_empty());
        world.sync(&mut c);
        assert_eq!([&a.have["1"], &b.have["1"], &c.have["1"]], [&json!("甲在 B 改"); 3]);
        // 看到以后再改，不算冲突
        a.edit("1", "再改", 30);
        world.sync(&mut a);
        assert!(world.sync(&mut b).is_empty());
        assert_eq!(b.have["1"], "再改");
    }

    #[test]
    fn deleting_against_editing() {
        for (wins, left) in [(Wins::Edit, true), (Wins::Delete, false)] {
            let world = World::new(if left { "edit" } else { "delete" }, wins);
            let (mut a, mut b, mut c) = (world.mac("a"), world.mac("b"), world.mac("c"));
            a.edit("1", "原来", 10);
            for mac in [&mut a, &mut b, &mut c] {
                world.sync(mac);
            }
            // A 改了，B 没看到就删了，删得更晚；C 先看到删除
            a.edit("1", "改过", 20);
            b.delete("1", 25);
            world.sync(&mut b);
            world.sync(&mut c);
            assert!(c.have.is_empty());
            for _ in 0..2 {
                for mac in [&mut a, &mut b, &mut c] {
                    world.sync(mac);
                }
            }
            for mac in [&a, &b, &c] {
                assert_eq!(mac.have.contains_key("1"), left, "{} {wins:?}", mac.name);
            }
            // 看到改动以后再删，就真的删了
            if left {
                b.delete("1", 40);
                for mac in [&mut b, &mut a, &mut c] {
                    world.sync(mac);
                }
                assert!(a.have.is_empty() && c.have.is_empty());
            }
        }
    }

    #[test]
    fn local_cleaning_stays_local() {
        let world = World::new("clean", Wins::Delete);
        let (mut a, mut b) = (world.mac("a"), world.mac("b"));
        a.edit("1", "甲", 10);
        world.sync(&mut a);
        world.sync(&mut b);
        forget(&b.db, &["1".into()]).unwrap();
        b.have.clear();
        world.sync(&mut b);
        world.sync(&mut a);
        assert!(b.have.is_empty() && a.have.len() == 1);
        // 自己清掉自己写的，别人也还留着
        a.edit("2", "乙", 20);
        world.sync(&mut a);
        world.sync(&mut b);
        forget(&a.db, &["2".into()]).unwrap();
        world.sync(&mut a);
        world.sync(&mut b);
        assert_eq!(b.have.len(), 1);
    }

    #[test]
    fn starting_over_keeps_deletions_but_not_old_files() {
        let world = World::new("over", Wins::Delete);
        let (mut a, mut b) = (world.mac("a"), world.mac("b"));
        a.edit("1", "甲", 10);
        a.edit("2", "乙", 10);
        world.sync(&mut a);
        world.sync(&mut b);
        // B 没开着的时候，A 删了一条，又从头开始同步
        a.delete("1", 20);
        begin(&a.db).unwrap();
        wipe(&world.folder.join("cloud"), "a.b", "a").unwrap();
        put(&a.db, &[serde_json::from_value(json!({ "key": "2", "value": "乙", "made": 1, "at": 10 })).unwrap()], 30).unwrap();
        world.sync(&mut a);
        world.sync(&mut b);
        world.sync(&mut a);
        assert_eq!((a.have.len(), b.have.len()), (1, 1));
        assert!(b.have.contains_key("2"));
        // 只剩数据、没有密码文件时，不当成新文件夹
        fs::remove_file(world.folder.join("cloud").join(HEADER)).unwrap();
        assert_eq!(unlock(&world.folder.join("cloud"), "密码").err().as_deref(), Some("sync:notReady"));
    }

    #[test]
    fn needs_the_password_and_hides_everything() {
        let world = World::new("secret", Wins::Edit);
        let root = world.folder.join("cloud");
        let mut a = world.mac("a");
        a.db.own(|db| db.execute("INSERT INTO atlas_clips VALUES ('秘密编号', ?)", ["秘密内容".as_bytes()])).unwrap();
        put(&a.db, &[serde_json::from_value(json!({ "key": "秘密编号", "value": "秘密内容", "clip": true })).unwrap()], 10).unwrap();
        world.sync(&mut a);
        assert_eq!(unlock(&root, "别的").err().as_deref(), Some("sync:password"));
        assert_eq!(unlock(&root, "密码").unwrap().0, world.key);
        let mut files = 0;
        for file in walk(&root) {
            files += 1;
            let bytes = fs::read(&file).unwrap();
            assert!(!bytes.windows(6).any(|w| w == "秘密".as_bytes()), "{file:?}");
        }
        assert_eq!(files, 3);
        // 完整内容也过来了
        let mut b = world.mac("b");
        world.sync(&mut b);
        let bytes: Vec<u8> = b.db.own(|db| db.query_row("SELECT data FROM atlas_clips", [], |r| r.get(0))).unwrap();
        assert_eq!(bytes, "秘密内容".as_bytes());
        // 换了密码，旧密钥写的就打不开了
        let (key, _) = reset(&root, "新密码").unwrap();
        let place = format!("a.b/a/{}.atlas", clip_name("秘密编号"));
        let bytes = fs::read(root.join(&place)).unwrap();
        assert!(open(&world.key, &place, &bytes).is_some() && open(&key, &place, &bytes).is_none());
        // 挪了位置也打不开
        assert!(open(&world.key, "a.b/x/00.atlas", &bytes).is_none());
    }

    fn walk(folder: &Path) -> Vec<PathBuf> {
        fs::read_dir(folder).unwrap().flatten().flat_map(|e| if e.path().is_dir() { walk(&e.path()) } else { vec![e.path()] }).collect()
    }
}
