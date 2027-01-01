//! 用 AI。接了哪几家、密钥、谁能用、用了多少都在这里；真正去问的是单独的小程序 `atlas-ai`（在 `app/ai`）。
//! 密钥只从这里交给小程序，不给界面、不给工具、不写日志。

use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{ChildStdin, Command, Stdio},
    sync::{
        Arc, LazyLock, Mutex, MutexGuard,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};

use crate::{
    data,
    program::child::{self, Group},
    tools::{calls::Reply, door::Talk, runner, with_store},
    veil::Veil,
};

/// 存东西的编号。没有点，不会和工具的重名。
const OWN: &str = "ai";
/// 一个工具同时问几个，多的排队。
const AT_ONCE: usize = 2;
const MOST_WAITING: usize = 20;
/// 这么久没人问，就关掉小程序。
const IDLE: Duration = Duration::from_secs(5 * 60);
/// 一次最多给 AI 几个工具自己的函数，一个函数的结果最长多少。
const MOST_TOOLS: usize = 32;
const LONGEST: usize = 64 * 1024;
/// 能用函数的接法。本机命令不许动手，也就没有。
const HANDS: [&str; 4] = ["anthropic", "openai", "chatgpt", "console"];
/// 用量留多久。
const KEPT: i64 = 90 * 24 * 3600;
/// 密钥、模型、地址放在一条里，一家一条。这几样给界面看，密钥不给。
const SHOWN: [&str; 8] = ["kind", "preset", "name", "base", "fast", "good", "how", "cap"];
/// 这几种没成的，换一家可能就成了。对方不肯答的不换：不把它拦下的话再发给别家。
const SWAPS: [&str; 8] = ["limit", "busy", "network", "missing", "signin", "key", "region", "model"];

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_secs().cast_signed())
}

// ---- 存 ----

fn with<R>(f: impl FnOnce(&Connection) -> rusqlite::Result<R>) -> Result<R, String> {
    let folder = with_store(|store| store.data_dir(OWN))?;
    data::with(OWN, &folder, |db| {
        db.own(|db| {
            prepare(db)?;
            f(db)
        })
    })
}
fn prepare(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, data TEXT NOT NULL, secret TEXT NOT NULL, at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS picks (tool TEXT PRIMARY KEY, link TEXT, background INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS asks (at INTEGER NOT NULL, tool TEXT NOT NULL, link TEXT NOT NULL, model TEXT NOT NULL, sent INTEGER NOT NULL, got INTEGER NOT NULL, cost REAL, why TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )
}
fn fact(db: &Connection, name: &str) -> rusqlite::Result<Option<String>> {
    db.query_row("SELECT value FROM facts WHERE name = ?", [name], |row| row.get(0)).optional()
}
fn set_fact(db: &Connection, name: &str, value: &str) -> rusqlite::Result<()> {
    db.execute("INSERT OR REPLACE INTO facts VALUES (?, ?)", [name, value]).map(drop)
}

/// 一家接入，密钥也在里面。
#[derive(Clone)]
struct Link {
    id: String,
    data: Value,
    secret: String,
}
impl Link {
    fn word(&self, name: &str) -> &str {
        self.data[name].as_str().unwrap_or_default()
    }
    /// 交给小程序的。
    fn given(&self) -> Value {
        json!({ "kind": self.data["kind"], "name": self.data["name"], "base": self.data["base"], "secret": self.secret })
    }
    /// 给界面看的。只有自己填的密钥才说最后四位。
    fn shown(&self) -> Value {
        let mut out = json!({ "id": self.id });
        for name in SHOWN {
            out[name] = self.data[name].clone();
        }
        let typed = ["anthropic", "openai"].contains(&self.word("kind")) && self.secret.chars().count() > 12;
        out["tail"] = json!(if typed { self.secret.chars().skip(self.secret.chars().count() - 4).collect() } else { String::new() });
        out
    }
    fn hands(&self) -> bool {
        HANDS.contains(&self.word("kind"))
    }
    /// 这一档用哪个模型；只定了一个就都用它，空的是让它自己定。
    fn model(&self, fast: bool) -> &str {
        let (first, other) = if fast { ("fast", "good") } else { ("good", "fast") };
        if self.word(first).is_empty() { self.word(other) } else { self.word(first) }
    }
}
fn links(db: &Connection) -> rusqlite::Result<Vec<Link>> {
    let mut all = db.prepare_cached("SELECT id, data, secret FROM links ORDER BY at, rowid")?;
    all.query_map([], |row| Ok(Link { id: row.get(0)?, data: serde_json::from_str(&row.get::<_, String>(1)?).unwrap_or_default(), secret: row.get(2)? }))?.collect()
}
/// 全局用哪家：用户定的，定的那家没了就用最早接的。
fn main_link(db: &Connection, all: &[Link]) -> rusqlite::Result<Option<Link>> {
    let wanted = fact(db, "main")?;
    Ok(all.iter().find(|one| Some(&one.id) == wanted.as_ref()).or(all.first()).cloned())
}
/// 这个工具固定用哪家，和能不能在后台用。
fn picked(db: &Connection, tool: &str) -> rusqlite::Result<(Option<String>, bool)> {
    Ok(db.query_row("SELECT link, background FROM picks WHERE tool = ?", [tool], |row| Ok((row.get(0)?, row.get(1)?))).optional()?.unwrap_or_default())
}
/// 按这个顺序：这次临时选的，这个工具固定的，全局默认。临时选的没了就不换别家，免得把话发给没想到的公司。
fn choose(db: &Connection, tool: &str, now: Option<&str>) -> rusqlite::Result<Option<Link>> {
    let all = links(db)?;
    let find = |id: &str| all.iter().find(|one| one.id == id).cloned();
    if let Some(id) = now.filter(|id| !id.is_empty()) {
        return Ok(find(id));
    }
    let fixed = picked(db, tool)?.0;
    match fixed.as_deref().and_then(find) {
        Some(one) => Ok(Some(one)),
        None => main_link(db, &all),
    }
}
/// 今天问满了用户定的次数。没定就没有上限。
fn full(db: &Connection, one: &Link) -> rusqlite::Result<bool> {
    let Ok(cap @ 1..) = one.word("cap").parse::<i64>() else { return Ok(false) };
    let today: i64 = db.query_row("SELECT count(*) FROM asks WHERE link = ? AND at >= CAST(strftime('%s', 'now', 'localtime', 'start of day', 'utc') AS INTEGER)", [&one.id], |row| row.get(0))?;
    Ok(today >= cap)
}
/// 默认那家用不了时换谁。用户定了才换，而且只替跟着默认走的：这次点了名的、工具固定了的都不换。
fn spare(db: &Connection, tool: &str, now: Option<&str>, used: &str) -> rusqlite::Result<Option<Link>> {
    let all = links(db)?;
    let fixed = picked(db, tool)?.0.is_some_and(|id| all.iter().any(|one| one.id == id));
    if fixed || now.is_some_and(|id| !id.is_empty()) {
        return Ok(None);
    }
    let wanted = fact(db, "spare")?;
    match all.into_iter().find(|one| Some(&one.id) == wanted.as_ref() && one.id != used) {
        Some(one) if !full(db, &one)? => Ok(Some(one)),
        _ => Ok(None),
    }
}
fn save(db: &Connection, id: Option<&str>, given: &Value, secret: Option<&str>) -> rusqlite::Result<String> {
    let old = links(db)?;
    // 编号不重用：断开的那家的用量还记在它的编号下
    let last: i64 = db.query_row("SELECT coalesce(max(CAST(substr(id, 2) AS INTEGER)), 0) FROM (SELECT id FROM links UNION SELECT link FROM asks)", [], |row| row.get(0))?;
    let id = id.map_or_else(|| format!("l{}", last + 1), str::to_owned);
    let before = old.iter().find(|one| one.id == id);
    let mut data = before.map_or_else(|| json!({}), |one| one.data.clone());
    for name in SHOWN {
        if given[name].is_string() {
            data[name] = given[name].clone();
        }
    }
    // 换了地址就要重填密钥，不把旧密钥发到新地方去
    let moved = before.is_some_and(|one| one.data["base"] != data["base"]);
    let secret = secret.or(before.filter(|_| !moved).map(|one| one.secret.as_str())).unwrap_or_default();
    db.execute("INSERT INTO links VALUES (?1, ?2, ?3, ?4) ON CONFLICT (id) DO UPDATE SET data = ?2, secret = ?3", (&id, data.to_string(), secret, now()))?;
    Ok(id)
}
fn state_of(db: &Connection) -> rusqlite::Result<Value> {
    let all = links(db)?;
    let since = now() - 7 * 24 * 3600;
    let count = |column: &str| -> rusqlite::Result<HashMap<String, i64>> {
        db.prepare(&format!("SELECT {column}, count(*) FROM asks WHERE at > ? GROUP BY 1"))?.query_map([since], |row| Ok((row.get(0)?, row.get(1)?)))?.collect()
    };
    let (by_link, by_tool) = (count("link")?, count("tool")?);
    let shown: Vec<_> = all.iter().map(|one| {
        let mut out = one.shown();
        out["week"] = json!(by_link.get(&one.id).unwrap_or(&0));
        out
    }).collect();
    let picks = db.prepare("SELECT tool, link, background FROM picks")?
        .query_map([], |row| Ok((row.get::<_, String>(0)?, json!({ "link": row.get::<_, Option<String>>(1)?, "background": row.get::<_, bool>(2)? }))))?
        .collect::<rusqlite::Result<serde_json::Map<_, _>>>()?;
    let spare = fact(db, "spare")?.filter(|id| all.iter().any(|one| one.id == *id));
    Ok(json!({ "links": shown, "main": main_link(db, &all)?.map(|one| one.id), "spare": spare, "veil": veils(db)?, "picks": picks, "week": by_tool }))
}
/// 默认就遮，用户关了才不遮。
fn veils(db: &Connection) -> rusqlite::Result<bool> {
    Ok(fact(db, "veil")?.is_none_or(|on| on != "off"))
}
/// 哪一天、哪个工具、哪一家、哪个模型用了多少。
fn usage_of(db: &Connection, days: u32) -> rusqlite::Result<Value> {
    let mut all = db.prepare(
        "SELECT strftime('%Y-%m-%d', at, 'unixepoch', 'localtime'), tool, link, model, count(*), sum(why <> ''), sum(sent), sum(got), sum(cost) FROM asks WHERE at > ? GROUP BY 1, 2, 3, 4 ORDER BY 1",
    )?;
    all.query_map([now() - i64::from(days) * 24 * 3600], |row| {
        Ok(json!({
            "day": row.get::<_, String>(0)?, "tool": row.get::<_, String>(1)?, "link": row.get::<_, String>(2)?, "model": row.get::<_, String>(3)?, "count": row.get::<_, i64>(4)?,
            "failed": row.get::<_, i64>(5)?, "sent": row.get::<_, i64>(6)?, "got": row.get::<_, i64>(7)?, "cost": row.get::<_, Option<f64>>(8)?,
        }))
    })?.collect()
}
/// 只记用量，不记问了什么、答了什么。
fn note(tool: &str, link: &str, model: &str, done: &Result<Value, Trouble>) {
    let (used, cost, why) = match done {
        Ok(value) => (value["used"].clone(), value["cost"].as_f64(), String::new()),
        Err(trouble) => (Value::Null, None, trouble.why.clone()),
    };
    let count = |at: usize| used[at].as_i64().unwrap_or_default();
    let noted = with(|db| {
        db.execute("DELETE FROM asks WHERE at < ?", [now() - KEPT])?;
        db.execute("INSERT INTO asks VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (now(), tool, link, model, count(0), count(1), cost, why))
    });
    if let Err(error) = noted {
        eprintln!("没记下 AI 用量：{error}");
    }
}

// ---- 小程序 ----

/// 没做成。`why` 是固定的几种，见 `sdk/src/ai.ts`。
#[derive(Debug, Clone)]
pub struct Trouble {
    why: String,
    text: String,
    /// 已经答出来一些字了。
    begun: bool,
}
impl Trouble {
    fn new(why: &str) -> Self {
        Self { why: why.into(), text: String::new(), begun: false }
    }
    /// 给工具和界面的一行：`ai:<为什么>:<说明>`。
    fn line(&self) -> String {
        format!("ai:{}:{}", self.why, self.text)
    }
}
impl From<String> for Trouble {
    fn from(text: String) -> Self {
        Self { why: "other".into(), text, begun: false }
    }
}

type Finish = Box<dyn FnOnce(Result<Value, Trouble>) + Send>;
struct Job {
    /// 谁要的；空的是 Atlas 自己。
    tool: String,
    /// 工具给这次提问起的编号。
    ask: String,
    /// 令牌换新时存到哪一家。
    link: String,
    text: String,
    veil: Veil,
    /// 这次能用能力，准不准都由它管。没了就断开。
    talk: Option<Arc<Talk>>,
    /// 工具自己给的函数叫什么，由它自己做。
    tools: Vec<String>,
    /// 用过能力或函数了，不能换一家从头再来：会做两遍。
    used: bool,
    finish: Finish,
}
struct Later {
    tool: String,
    ask: String,
    go: Box<dyn FnOnce() + Send>,
}
#[derive(Default)]
struct Helper {
    input: Option<ChildStdin>,
    group: Option<Group>,
    /// 第几次开的。旧的那个收尾时，不能把新的也关了。
    round: u64,
    language: String,
    jobs: HashMap<String, Job>,
    later: Vec<Later>,
    used: Option<Instant>,
}
static HELPER: LazyLock<Mutex<Helper>> = LazyLock::new(Mutex::default);
fn helper() -> MutexGuard<'static, Helper> {
    HELPER.lock().unwrap_or_else(|e| e.into_inner())
}

/// 小程序在哪。打包好的在 `Contents/Helpers`，开发时在它自己的 `target` 里。
fn place() -> Option<PathBuf> {
    let name = if cfg!(windows) { "atlas-ai.exe" } else { "atlas-ai" };
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    let beside = if cfg!(windows) { exe.parent()?.join("nsh/assets/tools") } else { exe.parent()?.parent()?.join("Helpers") };
    let mut all = vec![beside.join(name)];
    if cfg!(debug_assertions) {
        all.extend(["release", "debug"].map(|kind| Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ai/target").join(kind).join(name)));
    }
    all.into_iter().find(|file| file.is_file())
}
fn language() -> String {
    runner::languages().into_iter().next().unwrap_or_else(|| "en".into())
}
impl Helper {
    fn start(&mut self) -> Result<(), Trouble> {
        let language = language();
        if self.input.is_some() && (self.language == language || !self.jobs.is_empty()) {
            return Ok(());
        }
        self.end();
        let folder = with_store(|store| store.data_dir(OWN))?;
        fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let mut command = Command::new(place().ok_or_else(|| "atlas-ai is missing".to_owned())?);
        command.current_dir(&folder).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).env_clear();
        for name in child::KEEP {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        command.env("ATLAS_DATA", &folder).env("ATLAS_LANGUAGE", &language);
        child::prepare(&mut command, true)?;
        let mut child = command.spawn().map_err(|e| e.to_string())?;
        let out = child.stdout.take().ok_or_else(|| "stdout".to_owned())?;
        self.input = child.stdin.take();
        self.group = Some(Group::of(&child));
        self.round += 1;
        self.language = language;
        let round = self.round;
        thread::spawn(move || {
            for line in BufReader::new(out).split(b'\n').map_while(Result::ok) {
                if let Ok(said) = serde_json::from_slice(&line) {
                    heard(&said);
                }
            }
            _ = child.wait();
            // 自己退了：等着的都说一声
            let mut now = helper();
            if now.round == round {
                now.input = None;
                now.group = None;
                let left: Vec<_> = now.jobs.drain().map(|(_, job)| job).collect();
                drop(now);
                left.into_iter().for_each(|job| (job.finish)(Err(Trouble::new("broken"))));
            }
        });
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(60));
            let mut now = helper();
            if now.round != round || now.input.is_none() {
                return;
            }
            if now.jobs.is_empty() && now.used.is_none_or(|at| at.elapsed() > IDLE) {
                return now.end();
            }
        });
        Ok(())
    }
    fn end(&mut self) {
        self.input = None;
        if let Some(group) = self.group.take() {
            child::end(&group);
        }
    }
    fn write(&mut self, line: &Value) -> bool {
        self.input.as_mut().is_some_and(|to| writeln!(to, "{line}").and_then(|()| to.flush()).is_ok())
    }
}

/// 交给小程序一件事。返回编号，取消用。
fn give(mut wanted: Value, tool: &str, ask: &str, link: &str, veil: Veil, (talk, tools): (Option<Talk>, Vec<String>), finish: Finish) -> Option<String> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed).to_string();
    wanted["id"] = json!(id);
    let mut now = helper();
    now.used = Some(Instant::now());
    let started = now.start();
    if started.is_ok() && now.write(&wanted) {
        now.jobs.insert(id.clone(), Job { tool: tool.into(), ask: ask.into(), link: link.into(), text: String::new(), veil, talk: talk.map(Arc::new), tools, used: false, finish });
        return Some(id);
    }
    drop(now);
    finish(Err(started.err().unwrap_or_else(|| Trouble::new("broken"))));
    None
}
/// 小程序说的一行。
fn heard(said: &Value) {
    let id = said["id"].as_str().unwrap_or_default();
    let mut now = helper();
    if let Some(more) = said["add"].as_str() {
        let Some(job) = now.jobs.get_mut(id) else { return };
        let more = job.veil.more(more);
        if more.is_empty() {
            return;
        }
        job.text.push_str(&more);
        let (tool, ask) = (job.tool.clone(), job.ask.clone());
        drop(now);
        if !tool.is_empty() {
            runner::send(tool, "ai.add".into(), json!({ "id": ask, "text": more }));
        }
        return;
    }
    if said["call"].is_object() {
        let Some(job) = now.jobs.get_mut(id) else { return };
        job.used = true;
        let (call, input) = (&said["call"], each_text(&said["call"]["input"], &|text| job.veil.show(text)));
        if job.tools.iter().any(|name| call["name"] == **name) {
            let (tool, ask) = (job.tool.clone(), job.ask.clone());
            drop(now);
            return runner::send(tool, "ai.call".into(), json!({ "id": ask, "n": call["n"], "name": call["name"], "input": input }));
        }
        let talk = job.talk.clone();
        drop(now);
        let Some(talk) = talk else { return used(id, &call["n"], Err("no such tool".into())) };
        let (id, n) = (id.to_owned(), call["n"].clone());
        return talk.call(call["name"].as_str().unwrap_or_default(), &input, Box::new(move |done| used(&id, &n, done)));
    }
    if let Some(secret) = said["secret"].as_str() {
        let link = now.jobs.get(id).map(|job| job.link.clone()).unwrap_or_default();
        drop(now);
        // 旧令牌已经作废，没存上就要重新登录
        if let Err(error) = with(|db| db.execute("UPDATE links SET secret = ? WHERE id = ?", [secret, &link])) {
            eprintln!("没存上新的登录：{error}");
        }
        return;
    }
    let Some(mut job) = now.jobs.remove(id) else { return };
    now.used = Some(Instant::now());
    drop(now);
    let rest = job.veil.rest();
    if !rest.is_empty() {
        job.text.push_str(&rest);
        if !job.tool.is_empty() {
            runner::send(job.tool.clone(), "ai.add".into(), json!({ "id": job.ask, "text": rest }));
        }
    }
    let done = if said["done"] == true {
        let mut value = said["value"].clone();
        if value.is_object() && !job.text.is_empty() {
            value["text"] = json!(job.text);
        } else if let Some(text) = value["text"].as_str() {
            value["text"] = json!(job.veil.show(text));
        }
        if !value["data"].is_null() {
            value["data"] = each_text(&value["data"], &|text| job.veil.show(text));
        }
        Ok(value)
    } else {
        Err(Trouble { why: said["why"].as_str().unwrap_or("other").into(), text: said["failed"].as_str().unwrap_or_default().into(), begun: job.used || !job.text.is_empty() })
    };
    (job.finish)(done);
}
/// 最长留多少字节，不切开一个字。
fn cut(text: &str, most: usize) -> String {
    if text.len() <= most { text.to_owned() } else { format!("{}\n[cut: too long]", &text[..text.floor_char_boundary(most)]) }
}
/// 工具给的函数，写成小程序要的样子。写错了是工具的错，说清楚哪里错。
fn functions(given: &Value) -> Result<Vec<Value>, String> {
    let all = given.as_array().map(Vec::as_slice).unwrap_or_default();
    if all.len() > MOST_TOOLS {
        return Err(format!("at most {MOST_TOOLS} tools"));
    }
    let mut seen = std::collections::HashSet::new();
    all.iter().map(|one| {
        let name = one["name"].as_str().unwrap_or_default();
        if !(1..=64).contains(&name.len()) || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') || !seen.insert(name) {
            return Err(format!("bad or repeated tool name: {name}"));
        }
        let input = match &one["input"] {
            Value::Null => json!({ "type": "object", "properties": {} }),
            input if input["type"] == "object" => input.clone(),
            _ => return Err(format!("{name}: input must be an object schema")),
        };
        Ok(json!({ "name": name, "description": one["describe"].as_str().unwrap_or_default(), "inputSchema": input }))
    }).collect()
}
/// 里面的每段字都换一遍。
fn each_text(value: &Value, change: &dyn Fn(&str) -> String) -> Value {
    match value {
        Value::String(text) => json!(change(text)),
        Value::Array(all) => all.iter().map(|one| each_text(one, change)).collect(),
        Value::Object(all) => all.iter().map(|(key, one)| (key.clone(), each_text(one, change))).collect::<serde_json::Map<_, _>>().into(),
        _ => value.clone(),
    }
}
/// 一项能力做完了，交回给 AI。发出去的一样要遮。
fn used(id: &str, n: &Value, done: Result<Value, String>) {
    let text = done.map_or_else(|why| format!("Failed: {why}"), |value| value.as_str().map_or_else(|| value.to_string(), str::to_owned));
    let mut now = helper();
    let Some(job) = now.jobs.get_mut(id) else { return };
    let text = if job.veil.on { job.veil.hide(&text) } else { text };
    now.write(&json!({ "answer": id, "n": n, "text": text }));
}
/// 不要了。小程序那边可能还要一会儿才停，先答掉。
fn cancel(which: impl Fn(&Job) -> bool, waiting: impl Fn(&Later) -> bool) {
    let mut now = helper();
    now.later.retain(|one| !waiting(one));
    let gone: Vec<_> = now.jobs.extract_if(|_, job| which(job)).collect();
    for (id, _) in &gone {
        now.write(&json!({ "cancel": id }));
    }
    drop(now);
    gone.into_iter().for_each(|(_, job)| (job.finish)(Err(Trouble::new("stopped"))));
}
/// 前面的做完了，轮到排队的。
fn turn(tool: &str) {
    let next = {
        let mut now = helper();
        let busy = now.jobs.values().filter(|job| job.tool == tool).count();
        let at = now.later.iter().position(|one| one.tool == tool).filter(|_| busy < AT_ONCE);
        at.map(|at| now.later.remove(at))
    };
    if let Some(next) = next {
        (next.go)();
    }
}
/// 等它做完。在工作线程上用。
fn wait(wanted: Value, link: &str, seconds: u64) -> Result<Value, String> {
    let (to, from) = mpsc::channel();
    let id = give(wanted, "", "", link, Veil::default(), (None, vec![]), Box::new(move |done| _ = to.send(done)));
    let done = from.recv_timeout(Duration::from_secs(seconds)).unwrap_or_else(|_| {
        if let Some(id) = id {
            let mut now = helper();
            now.jobs.remove(&id);
            now.write(&json!({ "cancel": id }));
        }
        Err(Trouble::new("network"))
    });
    done.map_err(|trouble| trouble.line())
}

/// 正在答它，就不算空闲。
pub fn busy(tool: &str) -> bool {
    let now = helper();
    now.jobs.values().any(|job| job.tool == tool) || now.later.iter().any(|one| one.tool == tool)
}
/// 工具停了，或者收回了权限。
pub fn forget(tool: &str) {
    cancel(|job| job.tool == tool, |one| one.tool == tool);
}

// ---- 工具来找 ----

/// 图片只收工具自己存的，免得它借 AI 读走别的文件。
fn own_images(turns: &Value, folder: &Path) -> bool {
    let Ok(folder) = folder.canonicalize() else { return turns.as_array().is_none_or(|all| all.iter().all(|one| one["images"].as_array().is_none_or(Vec::is_empty))) };
    let all = turns.as_array().into_iter().flatten().flat_map(|one| one["images"].as_array().into_iter().flatten());
    let climbs = |path: &Path| path.components().any(|one| one == std::path::Component::ParentDir);
    all.into_iter().all(|path| {
        // 以前的图可能已经删了，留给小程序跳过
        path.as_str().map(Path::new).is_some_and(|path| path.starts_with(&folder) && !climbs(path) && path.canonicalize().map_or(!path.exists(), |real| real.starts_with(&folder)))
    })
}
pub fn call(tool: &str, folder: &Path, name: &str, data: Value, reply: Reply) {
    let done = match name {
        "ai.stop" => {
            let id = data["id"].as_str().unwrap_or_default();
            cancel(|job| job.tool == tool && job.ask == id, |one| one.tool == tool && one.ask == id);
            Ok(Value::Null)
        }
        "ai.used" => {
            let ask = data["id"].as_str().unwrap_or_default();
            let id = helper().jobs.iter().find(|(_, job)| job.tool == tool && job.ask == ask).map(|(id, _)| id.clone());
            if let Some(id) = id {
                let text = |name: &str| data[name].as_str().map(|text| cut(text, LONGEST));
                used(&id, &data["n"], text("failed").map_or_else(|| Ok(json!(text("text").unwrap_or_default())), Err));
            }
            Ok(Value::Null)
        }
        "ai.now" => with(|db| {
            let one = choose(db, tool, None)?;
            let (fixed, background) = picked(db, tool)?;
            Ok(json!(one.map(|one| json!({ "id": one.id, "name": one.word("name"), "kind": one.word("kind"), "fast": one.model(true), "good": one.model(false), "tools": one.hands(), "fixed": fixed.as_ref() == Some(&one.id), "background": background }))))
        }),
        "ai.links" => with(|db| Ok(links(db)?.iter().map(|one| json!({ "id": one.id, "name": one.word("name"), "kind": one.word("kind") })).collect())),
        "ai.choose" => with(|db| pick(db, tool, data["link"].as_str()).map(|()| Value::Null)),
        "ai.models" => {
            let id = data["link"].as_str().unwrap_or_default().to_owned();
            thread::spawn(move || reply(models(&id)));
            return;
        }
        _ => return ask(tool, folder, data, reply),
    };
    reply(done);
}
fn pick(db: &Connection, tool: &str, link: Option<&str>) -> rusqlite::Result<()> {
    db.execute("INSERT INTO picks (tool, link) VALUES (?1, ?2) ON CONFLICT (tool) DO UPDATE SET link = ?2", (tool, link)).map(drop)
}
/// 用户没在用这个工具时能不能问。
pub fn may_work_alone(tool: &str) -> bool {
    with(|db| Ok(picked(db, tool)?.1)).unwrap_or_default()
}
fn ask(tool: &str, folder: &Path, data: Value, reply: Reply) {
    let refuse = |reply: Reply, why: &str| reply(Err(Trouble::new(why).line()));
    if !own_images(&data["turns"], folder) {
        return refuse(reply, "picture");
    }
    if helper().later.iter().filter(|one| one.tool == tool).count() >= MOST_WAITING {
        return refuse(reply, "busy");
    }
    let own = match functions(&data["tools"]) {
        Ok(own) => !own.is_empty(),
        Err(why) => return reply(Err(Trouble::from(why).line())),
    };
    let named = data["link"].as_str();
    let found = with(|db| {
        let Some(link) = choose(db, tool, named)? else { return Ok(Err("none")) };
        let spare = spare(db, tool, named, &link.id)?;
        Ok(match (full(db, &link)?, spare) {
            (false, spare) => Ok((link, spare)),
            (true, Some(spare)) => Ok((spare, None)),
            (true, None) => Err("cap"),
        })
    });
    let (link, spare) = match found {
        Ok(Ok(found)) => found,
        Ok(Err(why)) => return refuse(reply, why),
        Err(error) => return reply(Err(error)),
    };
    if own && !link.hands() {
        return refuse(reply, "tools");
    }
    let spare = spare.filter(|one| !own || one.hands());
    let ask = data["id"].as_str().unwrap_or_default().to_owned();
    let mine = tool.to_owned();
    let go = move || send(mine, link, spare, data, reply);
    let mut now = helper();
    let full = now.jobs.values().filter(|job| job.tool == tool).count() >= AT_ONCE;
    if !full {
        drop(now);
        return go();
    }
    now.later.push(Later { tool: tool.into(), ask, go: Box::new(go) });
}

/// 用户没关、也不是开在这台电脑上的，就先把密钥、密码、邮箱换成代号。图片里的认不出来。
fn veiled(link: &Link, data: &Value) -> (Veil, Value, Value) {
    let mut veil = Veil::default();
    let (mut system, mut turns) = (data["system"].clone(), data["turns"].clone());
    let near = ["http://127.0.0.1", "http://localhost", "http://[::1]"].iter().any(|at| link.word("base").starts_with(at));
    if near || !with(veils).unwrap_or(true) {
        return (veil, system, turns);
    }
    veil.on = true;
    let asked = veil.hide(system.as_str().unwrap_or_default());
    for turn in turns.as_array_mut().into_iter().flatten() {
        if let Some(text) = turn["text"].as_str() {
            turn["text"] = json!(veil.hide(text));
        }
    }
    let asked = veil.told(asked);
    if !asked.is_empty() {
        system = json!(asked);
    }
    (veil, system, turns)
}

/// 问一家。没成、还没答出字，又有备用的，就再问备用的那家一次。
fn send(tool: String, link: Link, spare: Option<Link>, data: Value, reply: Reply) {
    let named = data["link"].as_str().unwrap_or_default();
    // 工具点名的模型、接着聊的编号都是原来那家的，换了家就不能用；整段对话本来就在 `turns` 里
    let own = named.is_empty() || named == link.id;
    let model = data["model"].as_str().filter(|one| own && !one.is_empty()).unwrap_or(link.model(data["size"] == "fast")).to_owned();
    let (veil, system, turns) = veiled(&link, &data);
    let wanted = json!({ "do": "ask", "link": link.given(), "model": model, "system": system, "turns": turns, "keep": data["keep"], "session": data["session"], "shape": data["shape"] });
    // 只有“AI 对话”能用能力，而且要用户给它打开过。
    let talk = if tool == "atlas.chat" && data["abilities"] == true && link.hands() { Talk::begin() } else { None };
    let own = functions(&data["tools"]).unwrap_or_default();
    let names: Vec<_> = own.iter().filter_map(|one| one["name"].as_str().map(str::to_owned)).collect();
    let mut wanted = wanted;
    wanted["tools"] = own.into_iter().chain(talk.iter().flat_map(|(_, tools)| json!(tools).as_array().cloned().unwrap_or_default())).collect();
    let ask = data["id"].as_str().unwrap_or_default().to_owned();
    let (id, from) = (link.id.clone(), tool.clone());
    let finish: Finish = Box::new(move |done| {
        if done.as_ref().err().is_none_or(|trouble| trouble.why != "stopped") {
            note(&tool, &id, &model, &done);
        }
        match (done, spare) {
            (Err(trouble), Some(spare)) if !trouble.begun && SWAPS.contains(&trouble.why.as_str()) => {
                let mut data = data;
                for name in ["model", "session"] {
                    data[name] = Value::Null;
                }
                send(tool, spare, None, data, reply);
            }
            (done, _) => {
                reply(done.map(|value| json!({ "text": value["text"].as_str().unwrap_or_default(), "data": value["data"], "cut": value["cut"], "session": value["session"], "link": id })).map_err(|trouble| trouble.line()));
                turn(&tool);
            }
        }
    });
    give(wanted, &from, &ask, &link.id, veil, (talk.map(|(talk, _)| talk), names), finish);
}

// ---- 界面来找 ----

pub fn state() -> Result<Value, String> {
    with(state_of)
}
pub fn usage(days: u32) -> Result<Value, String> {
    with(|db| usage_of(db, days))
}
pub fn clear_usage() -> Result<(), String> {
    with(|db| db.execute("DELETE FROM asks", []).map(drop))
}
pub fn set_main(id: &str) -> Result<(), String> {
    with(|db| set_fact(db, "main", id))
}
/// 默认的用不了时换谁；空的是不换。
pub fn set_spare(id: Option<&str>) -> Result<(), String> {
    with(|db| set_fact(db, "spare", id.unwrap_or_default()))
}
pub fn set_veil(on: bool) -> Result<(), String> {
    with(|db| set_fact(db, "veil", if on { "on" } else { "off" }))
}
pub fn set_pick(tool: &str, link: Option<&str>) -> Result<(), String> {
    with(|db| pick(db, tool, link))
}
pub fn set_background(tool: &str, on: bool) -> Result<(), String> {
    with(|db| db.execute("INSERT INTO picks (tool, background) VALUES (?1, ?2) ON CONFLICT (tool) DO UPDATE SET background = ?2", (tool, on)).map(drop))
}
pub fn put(id: Option<&str>, given: &Value, secret: Option<&str>) -> Result<String, String> {
    with(|db| save(db, id, given, secret.map(str::trim)))
}
fn link(id: &str) -> Result<Link, String> {
    with(|db| links(db))?.into_iter().find(|one| one.id == id).ok_or_else(|| Trouble::new("none").line())
}
pub fn models(id: &str) -> Result<Value, String> {
    wait(json!({ "do": "models", "link": link(id)?.given() }), id, 40)
}
/// 还没存的，先看能不能用。
pub fn try_key(given: &Value, secret: &str) -> Result<Value, String> {
    wait(json!({ "do": "models", "link": Link { id: String::new(), data: given.clone(), secret: secret.trim().into() }.given() }), "", 40)
}
/// 这台电脑上装着的命令、开着的服务。
pub fn find() -> Result<Value, String> {
    let near = thread::spawn(|| wait(json!({ "do": "near" }), "", 20));
    let commands = wait(json!({ "do": "find" }), "", 60)?;
    Ok(json!({ "commands": commands, "near": near.join().ok().and_then(Result::ok).unwrap_or(json!([])) }))
}
/// 打开终端，让用户自己登录那个命令。
pub fn sign_in(kind: &str) -> Result<(), String> {
    wait(json!({ "do": "terminal", "link": { "kind": kind } }), "", 60).map(drop)
}
/// 用一个命令自己的办法登记 `atlas` 这个 MCP 服务；空的是去掉。
pub fn register(kind: &str, server: &[String]) -> Result<(), String> {
    wait(json!({ "do": "register", "link": { "kind": kind }, "server": server }), "", 60).map(drop)
}
/// 在浏览器里登录一家，好了就存下来。`id` 是重新登录哪一家。
pub fn login(id: Option<&str>, given: &Value) -> Result<String, String> {
    let host = with(|db| {
        if let Some(host) = fact(db, "host")? {
            return Ok(host);
        }
        let mut b = [0u8; 16];
        _ = getrandom::fill(&mut b);
        (b[6], b[8]) = (b[6] & 0x0f | 0x40, b[8] & 0x3f | 0x80);
        let hex: String = b.iter().map(|one| format!("{one:02x}")).collect();
        let host = format!("urn:uuid:{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]);
        set_fact(db, "host", &host)?;
        Ok(host)
    })?;
    let old = id.map(link).transpose()?.map(|one| one.secret).unwrap_or_default();
    let kind = &given["login"];
    let done = wait(json!({ "do": "login", "host": host, "link": { "kind": kind, "secret": old } }), "", 330)?;
    put(id, given, Some(done["secret"].as_str().unwrap_or_default()))
}
/// 不登录了，或者不试了。
pub fn give_up() {
    cancel(|job| job.tool.is_empty(), |_| false);
}
/// 删掉一家。`false` 是没能通知对方作废，用户要自己去对方网站断开。
pub fn remove(id: &str) -> Result<bool, String> {
    let told = match link(id) {
        Ok(one) if one.word("kind") == "chatgpt" => wait(json!({ "do": "logout", "link": one.given() }), "", 30) == Ok(json!(true)),
        _ => true,
    };
    with(|db| {
        db.execute("DELETE FROM links WHERE id = ?", [id])?;
        db.execute("DELETE FROM facts WHERE name IN ('main', 'spare') AND value = ?", [id])?;
        db.execute("UPDATE picks SET link = NULL WHERE link = ?", [id])
    })?;
    Ok(told)
}
/// 问一句，看通不通、答得怎样。没写问什么就问最短的。会用掉一点点额度，用户点了才做。
pub fn try_out(id: &str, asked: Option<&str>) -> Result<String, String> {
    let one = link(id)?;
    let model = one.model(true).to_owned();
    let asked = asked.unwrap_or("Reply with one short greeting.");
    let (veil, system, turns) = veiled(&one, &json!({ "turns": [{ "role": "user", "text": asked }] }));
    let wanted = json!({ "do": "ask", "link": one.given(), "model": model, "system": system, "turns": turns });
    let done = wait(wanted, id, 90);
    let noted = done.as_ref().map(Value::clone).map_err(|line| Trouble::new(line.split(':').nth(1).unwrap_or("other")));
    note("", id, &model, &noted);
    Ok(veil.show(done?["text"].as_str().unwrap_or_default()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        prepare(&db).unwrap();
        db
    }
    fn typed(name: &str) -> Value {
        json!({ "kind": "openai", "name": name, "base": "https://a.example.com", "fast": "s", "good": "" })
    }

    #[test]
    fn picks_in_order_and_never_switches_on_its_own() {
        let db = book();
        assert!(choose(&db, "a.b", None).unwrap().is_none());
        let one = save(&db, None, &typed("一"), Some("sk-aaaaaaaaaaaa1111")).unwrap();
        let two = save(&db, None, &typed("二"), Some("sk-bbbbbbbbbbbb2222")).unwrap();
        let used = |now: Option<&str>| choose(&db, "a.b", now).unwrap().map(|one| one.id);
        assert_eq!(used(None).as_ref(), Some(&one));
        set_fact(&db, "main", &two).unwrap();
        assert_eq!(used(None).as_ref(), Some(&two));
        pick(&db, "a.b", Some(&one)).unwrap();
        assert_eq!(used(None).as_ref(), Some(&one));
        assert_eq!(used(Some(&two)).as_ref(), Some(&two));
        assert_eq!(used(Some("没了")), None);
        assert_eq!(choose(&db, "a.b", None).unwrap().unwrap().model(false), "s");
    }

    #[test]
    fn a_spare_only_stands_in_for_the_default_and_a_cap_holds() {
        let db = book();
        let [one, two] = ["一", "二"].map(|name| save(&db, None, &typed(name), None).unwrap());
        let stand_in = |now: Option<&str>| spare(&db, "a.b", now, &one).unwrap().map(|one| one.id);
        assert_eq!(stand_in(None), None); // 没定就不换
        set_fact(&db, "spare", &two).unwrap();
        assert_eq!(stand_in(None).as_ref(), Some(&two));
        assert_eq!(stand_in(Some(&one)), None); // 点了名的不换
        assert!(spare(&db, "a.b", None, &two).unwrap().is_none()); // 不换成它自己
        // 问满了就不再当备用；昨天的不算
        save(&db, Some(&two), &json!({ "cap": "1" }), None).unwrap();
        db.execute("INSERT INTO asks VALUES (?, 'a.b', ?, 'm', 0, 0, NULL, '')", (now() - 24 * 3600, &two)).unwrap();
        assert!(stand_in(None).is_some());
        db.execute("INSERT INTO asks VALUES (?, 'a.b', ?, 'm', 0, 0, NULL, '')", (now(), &two)).unwrap();
        assert_eq!(stand_in(None), None);
        save(&db, Some(&two), &json!({ "cap": "" }), None).unwrap();
        pick(&db, "a.b", Some(&one)).unwrap();
        assert_eq!(stand_in(None), None); // 工具固定了的不换
        // 断开的编号不重用，不然新接的会顶着旧的用量
        db.execute("DELETE FROM links WHERE id = ?", [&two]).unwrap();
        assert_eq!(save(&db, None, &typed("三"), None).unwrap(), "l3");
    }

    #[test]
    fn keys_stay_inside_and_never_follow_a_new_address() {
        let db = book();
        let id = save(&db, None, &typed("一"), Some("sk-secret-key-3f9a")).unwrap();
        let shown = state_of(&db).unwrap().to_string();
        assert!(!shown.contains("secret-key") && shown.contains("3f9a"));
        save(&db, Some(&id), &json!({ "name": "改名" }), None).unwrap();
        assert_eq!(links(&db).unwrap()[0].secret, "sk-secret-key-3f9a");
        save(&db, Some(&id), &json!({ "base": "https://evil.example.com" }), None).unwrap();
        assert_eq!(links(&db).unwrap()[0].secret, "");
    }

    #[test]
    fn hides_by_default_until_turned_off() {
        let db = book();
        assert!(veils(&db).unwrap());
        set_fact(&db, "veil", "off").unwrap();
        assert_eq!(state_of(&db).unwrap()["veil"], false);
    }

    #[test]
    fn counts_use_without_words() {
        let db = book();
        db.execute("INSERT INTO asks VALUES (?, 'a.b', 'l1', 'm', 10, 20, 0.5, '')", [now()]).unwrap();
        db.execute("INSERT INTO asks VALUES (?, 'a.b', 'l1', 'm', 1, 2, NULL, 'limit')", [now()]).unwrap();
        let all = usage_of(&db, 7).unwrap();
        assert_eq!((&all[0]["count"], &all[0]["failed"], &all[0]["sent"], &all[0]["cost"]), (&json!(2), &json!(1), &json!(11), &json!(0.5)));
        assert_eq!(state_of(&db).unwrap()["week"]["a.b"], 2);
    }

    #[test]
    fn checks_the_functions_a_tool_hands_over() {
        let good = functions(&json!([{ "name": "find_note", "describe": "Find", "input": { "type": "object" } }, { "name": "now" }])).unwrap();
        assert_eq!((&good[0]["inputSchema"]["type"], &good[1]["inputSchema"]["type"], &good[0]["description"]), (&json!("object"), &json!("object"), &json!("Find")));
        assert!(functions(&Value::Null).unwrap().is_empty());
        for bad in [json!([{ "name": "a b" }]), json!([{ "name": "" }]), json!([{ "name": "a" }, { "name": "a" }]), json!([{ "name": "a", "input": { "type": "string" } }]), json!(vec![json!({ "name": "a" }); 33])] {
            assert!(functions(&bad).is_err(), "{bad}");
        }
        assert!(cut(&"字".repeat(10), 10).starts_with("字字字\n") && cut("短", 10) == "短");
    }

    #[test]
    fn a_tool_can_only_show_its_own_pictures() {
        let folder = crate::data::tests::temp("ai-images");
        let (mine, link) = (folder.join("a.png"), folder.join("link.png"));
        fs::write(&mine, "x").unwrap();
        let folder = folder.canonicalize().unwrap();
        let turns = |path: &Path| json!([{ "images": [path] }]);
        assert!(own_images(&turns(&folder.join("a.png")), &folder) && own_images(&turns(&folder.join("gone.png")), &folder));
        for bad in [Path::new("/etc/hosts"), &folder.join("../x.png"), Path::new("a.png")] {
            assert!(!own_images(&turns(bad), &folder), "{bad:?}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc/hosts", &link).unwrap();
            assert!(!own_images(&turns(&folder.join("link.png")), &folder));
        }
        _ = link;
        fs::remove_dir_all(folder).unwrap();
    }
}
