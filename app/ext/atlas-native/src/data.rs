//! 每个工具一个加密数据库。工具用 SQL 存取自己的，碰不到别的文件。

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use pinyin::ToPinyin;
use rusqlite::{
    Connection, functions::FunctionFlags, hooks::{AuthAction, Authorization}, limits::Limit, params_from_iter,
    types::{Value as Sql, ValueRef},
};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::secrets::{self, Key};

/// 一次调用最多跑多久。
const TIME: Duration = Duration::from_secs(10);
/// 这个开头的表是 Atlas 存的，工具碰不到。
const OURS: &str = "atlas_";

pub struct Data {
    db: Connection,
    /// Atlas 自己在用，不受工具的限制。
    inside: Arc<AtomicBool>,
    until: Arc<Mutex<Instant>>,
}

#[derive(Debug, Deserialize)]
pub struct Step {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Value>,
}

impl Data {
    pub fn open(file: &Path, key: &Key) -> Result<Data, String> {
        let mut db = Connection::open(file).map_err(text)?;
        let hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
        db.execute_batch(&format!("PRAGMA key = \"x'{hex}'\";")).map_err(text)?;
        // 密钥不对时，第一次读就会报错；不重建，数据还在
        db.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(())).map_err(|_| "data:locked".to_owned())?;
        db.execute_batch(
            "PRAGMA auto_vacuum = INCREMENTAL; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA cache_size = -65536;
             CREATE TABLE IF NOT EXISTS atlas_clips (id TEXT PRIMARY KEY, data BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS atlas_sync_own (key TEXT PRIMARY KEY, entry TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS atlas_sync_seen (key TEXT PRIMARY KEY, at INTEGER NOT NULL, gone INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS atlas_sync_dirty (shard INTEGER PRIMARY KEY, n INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS atlas_sync_place (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL);",
        )
        .map_err(text)?;
        db.create_scalar_function("pinyin", 1, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC, |c| {
            Ok(pinyin(c.get_raw(0).as_str().unwrap_or_default()))
        })
        .map_err(text)?;
        // 不能挂上别的文件，也就读写不了别的文件
        db.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0).map_err(text)?;
        let inside = Arc::new(AtomicBool::new(false));
        let free = inside.clone();
        db.authorizer(Some(move |c: rusqlite::hooks::AuthContext<'_>| {
            if free.load(Ordering::Relaxed) || allowed(&c.action) { Authorization::Allow } else { Authorization::Deny }
        }))
        .map_err(text)?;
        let until = Arc::new(Mutex::new(Instant::now() + TIME));
        let limit = until.clone();
        db.progress_handler(10_000, Some(move || limit.lock().is_ok_and(|t| Instant::now() > *t))).map_err(text)?;
        Ok(Data { db, inside, until })
    }

    /// Atlas 自己用。
    pub fn own<R>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<R>) -> Result<R, String> {
        self.start();
        self.inside.store(true, Ordering::Relaxed);
        let result = f(&self.db);
        self.inside.store(false, Ordering::Relaxed);
        result.map_err(text)
    }

    fn start(&self) {
        *self.until.lock().unwrap_or_else(|e| e.into_inner()) = Instant::now() + TIME;
    }

    /// 几句一起做，要么都成，要么都不做。返回每一句的结果。
    pub fn run(&self, steps: &[Step]) -> Result<Vec<Vec<Value>>, String> {
        self.own(|db| db.execute_batch("BEGIN IMMEDIATE"))?;
        let done = steps.iter().map(|step| self.one(step)).collect::<rusqlite::Result<Vec<_>>>();
        let end = if done.is_ok() { "COMMIT" } else { "ROLLBACK" };
        let ended = self.own(|db| db.execute_batch(end));
        let rows = done.map_err(text)?;
        ended?;
        Ok(rows)
    }

    fn one(&self, step: &Step) -> rusqlite::Result<Vec<Value>> {
        let mut statement = self.db.prepare_cached(&step.sql)?;
        let names: Vec<String> = statement.column_names().into_iter().map(str::to_owned).collect();
        let mut rows = statement.query(params_from_iter(step.params.iter().map(to_sql)))?;
        let mut found = vec![];
        while let Some(row) = rows.next()? {
            let mut one = Map::new();
            for (i, name) in names.iter().enumerate() {
                one.insert(name.clone(), from_sql(row.get_ref(i)?));
            }
            found.push(Value::Object(one));
        }
        Ok(found)
    }
}

fn text(error: rusqlite::Error) -> String {
    format!("data:{error}")
}

fn allowed(action: &AuthAction<'_>) -> bool {
    use AuthAction::*;
    let ours = |name: &str| name.starts_with(OURS);
    match action {
        Attach { .. } | Detach { .. } | Transaction { .. } | Savepoint { .. } | CreateVtable { .. } | DropVtable { .. } | Unknown { .. } => false,
        Pragma { pragma_name, .. } => ["user_version", "table_info", "incremental_vacuum"].contains(pragma_name),
        Read { table_name, .. } | Insert { table_name } | Delete { table_name } | Update { table_name, .. } | DropTable { table_name }
        | AlterTable { table_name, .. } | CreateTable { table_name } | CreateIndex { table_name, .. } | CreateTrigger { table_name, .. }
        | DropIndex { table_name, .. } | DropTrigger { table_name, .. } | Analyze { table_name } => !ours(table_name),
        Function { function_name } => *function_name != "load_extension",
        _ => true,
    }
}

fn to_sql(value: &Value) -> Sql {
    match value {
        Value::Null => Sql::Null,
        Value::Bool(on) => Sql::Integer(i64::from(*on)),
        Value::Number(n) => n.as_i64().map_or_else(|| Sql::Real(n.as_f64().unwrap_or_default()), Sql::Integer),
        Value::String(s) => Sql::Text(s.clone()),
        other => Sql::Text(other.to_string()),
    }
}

fn from_sql(value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Null | ValueRef::Blob(_) => Value::Null,
        ValueRef::Integer(n) => json!(n),
        ValueRef::Real(n) => json!(n),
        ValueRef::Text(s) => String::from_utf8_lossy(s).into(),
    }
}

/// 找中文用的：全拼和首字母，各占一行。没有中文就是空的，因为原文已经能搜。
fn pinyin(text: &str) -> String {
    let (mut full, mut first, mut chinese) = (String::new(), String::new(), false);
    for c in text.chars().take(2000) {
        if let Some(p) = c.to_pinyin() {
            chinese = true;
            full.push_str(p.plain());
            first.push_str(p.first_letter());
        } else if c.is_alphanumeric() {
            let lower = c.to_lowercase();
            full.extend(lower.clone());
            first.extend(lower);
        }
    }
    if chinese { format!("{full}\n{first}") } else { String::new() }
}

static OPEN: LazyLock<Mutex<HashMap<String, Arc<Mutex<Data>>>>> = LazyLock::new(Mutex::default);

fn file(folder: &Path) -> PathBuf {
    folder.join("data.db")
}

/// 用一个工具的数据库做一件事，第一次用时打开。`folder` 是它存数据的文件夹。
pub fn with<R>(tool: &str, folder: &Path, f: impl FnOnce(&Data) -> Result<R, String>) -> Result<R, String> {
    let data = {
        let mut open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
        match open.get(tool) {
            Some(data) => data.clone(),
            None => {
                fs::create_dir_all(folder).map_err(|e| e.to_string())?;
                let file = file(folder);
                let key = secrets::key(tool, folder, !file.exists())?;
                let data = Arc::new(Mutex::new(Data::open(&file, &key)?));
                open.insert(tool.to_owned(), data.clone());
                data
            }
        }
    };
    let data = data.lock().unwrap_or_else(|e| e.into_inner());
    f(&data)
}

/// 给能力程序替这个工具存的东西上锁用的，从数据库的密钥另算一把，那一把不交出去。`what` 不同，锁就不同。
pub fn lock(tool: &str, folder: &Path, what: &str) -> Result<Key, String> {
    use sha2::{Digest, Sha256};
    // 数据库也在这时建密钥，两边同时建会各建一把
    let _open = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    let key = secrets::key(tool, folder, !file(folder).exists())?;
    Ok(Sha256::new().chain_update(key).chain_update("atlas-lock:").chain_update(what).finalize().into())
}

/// 关掉。删数据以前要先关。
pub fn close(tool: &str) {
    OPEN.lock().unwrap_or_else(|e| e.into_inner()).remove(tool);
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn temp(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("atlas-data-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn step(sql: &str, params: Value) -> Step {
        Step { sql: sql.into(), params: params.as_array().unwrap().clone() }
    }

    #[test]
    fn locks_stay_the_same_and_differ() {
        let folder = temp("lock").join("tools/data/a.b");
        fs::create_dir_all(&folder).unwrap();
        let habits = lock("a.b", &folder, "habits").unwrap();
        with("a.b", &folder, |_| Ok(())).unwrap();
        assert_eq!(lock("a.b", &folder, "habits").unwrap(), habits, "数据库建好以后还是那一把");
        assert_ne!(lock("a.b", &folder, "other").unwrap(), habits);
        assert_ne!(secrets::key("a.b", &folder, false).unwrap(), habits, "不是数据库那一把");
        close("a.b");
    }

    #[test]
    fn keeps_rows_and_hides_them_on_disk() {
        let folder = temp("rows");
        let db = Data::open(&file(&folder), &[7; 32]).unwrap();
        db.run(&[step("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT, pinned INTEGER)", json!([]))]).unwrap();
        db.run(&[step("INSERT INTO notes (text, pinned) VALUES (?, ?)", json!(["上海市徐汇区秘密", true]))]).unwrap();
        let rows = db.run(&[step("SELECT text, pinned FROM notes WHERE instr(pinyin(text), ?)", json!(["shsxhq"]))]).unwrap();
        assert_eq!(rows, vec![vec![json!({ "text": "上海市徐汇区秘密", "pinned": 1 })]]);
        drop(db);
        for entry in fs::read_dir(&folder).unwrap() {
            let bytes = fs::read(entry.unwrap().path()).unwrap();
            assert!(!bytes.windows(6).any(|w| w == "秘密".as_bytes()) && !bytes.starts_with(b"SQLite"));
        }
        // 密钥不对：报错，不清空
        assert_eq!(Data::open(&file(&folder), &[8; 32]).err().as_deref(), Some("data:locked"));
        let again = Data::open(&file(&folder), &[7; 32]).unwrap();
        assert_eq!(again.run(&[step("SELECT count(*) AS n FROM notes", json!([]))]).unwrap()[0][0]["n"], 1);
        drop(again); // Windows 上开着的文件删不掉
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn steps_all_happen_or_none() {
        let folder = temp("steps");
        let db = Data::open(&file(&folder), &[1; 32]).unwrap();
        db.run(&[step("CREATE TABLE t (n INTEGER UNIQUE)", json!([]))]).unwrap();
        let twice = [step("INSERT INTO t VALUES (?)", json!([1])), step("INSERT INTO t VALUES (?)", json!([1]))];
        assert!(db.run(&twice).is_err());
        assert_eq!(db.run(&[step("SELECT count(*) AS n FROM t", json!([]))]).unwrap()[0][0]["n"], 0);
        drop(db);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_tool_cannot_leave_its_database() {
        let folder = temp("escape");
        let db = Data::open(&file(&folder), &[1; 32]).unwrap();
        let out = folder.join("out.db");
        for sql in [
            format!("ATTACH DATABASE '{}' AS other", out.display()),
            format!("VACUUM INTO '{}'", out.display()),
            "SELECT * FROM atlas_clips".into(),
            "DROP TABLE atlas_clips".into(),
            "PRAGMA key = 'x'".into(),
            "PRAGMA writable_schema = 1".into(),
            "SELECT load_extension('/tmp/x')".into(),
            "COMMIT".into(),
        ] {
            assert!(db.run(&[step(&sql, json!([]))]).is_err(), "{sql}");
        }
        assert!(!out.exists());
        drop(db);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn finds_among_ten_thousand_quickly() {
        let folder = temp("many");
        let db = Data::open(&file(&folder), &[1; 32]).unwrap();
        db.run(&[step("CREATE TABLE t (text TEXT, pinyin TEXT)", json!([]))]).unwrap();
        let long = "一段普通长度的中文加 some English words 用来测试 ".repeat(8);
        let steps: Vec<Step> =
            (0..10_000).map(|i| step("INSERT INTO t SELECT ?1, pinyin(?1)", json!([format!("{i} {long}")]))).collect();
        db.run(&steps).unwrap();
        let find = [step("SELECT text FROM t WHERE instr(text, ?1) OR instr(pinyin, ?1) LIMIT 200", json!(["9999yiduan"]))];
        assert_eq!(db.run(&find).unwrap()[0].len(), 1);
        let start = Instant::now();
        db.run(&find).unwrap();
        // 没优化的编译慢好几倍，只在正式编译里算
        assert!(cfg!(debug_assertions) || start.elapsed() < Duration::from_millis(50), "{:?}", start.elapsed());
        eprintln!("一万条里找一次：{:?}", start.elapsed());
        drop(db);
        fs::remove_dir_all(folder).unwrap();
    }
}
