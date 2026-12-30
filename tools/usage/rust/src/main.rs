//! Claude Code 和 Codex 每天用了多少。只读它们自己写在本机的记录，只数个数，不看聊了什么。
mod line;
mod status;

use std::{
    collections::{BTreeMap, HashMap},
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Mutex, atomic::{AtomicUsize, Ordering}},
    thread,
    time::{Duration, SystemTime},
};

use chrono::{DateTime, Days, Local};
use memchr::memmem::Finder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tool::{
    data_folder,
    net::{body, client},
    temporary, tell,
};

/// 每天每个模型用了多少。`write` 是写缓存（5 分钟的），`long` 是写一小时的缓存，`read` 是读缓存。
#[derive(Clone, Copy, Default, Serialize, Deserialize)]
struct Used {
    fresh: i64,
    write: i64,
    long: i64,
    read: i64,
    out: i64,
}
impl Used {
    fn add(&mut self, other: Used, times: i64) {
        self.fresh += other.fresh * times;
        self.write += other.write * times;
        self.long += other.long * times;
        self.read += other.read * times;
        self.out += other.out * times;
    }
}
#[derive(Serialize, Deserialize)]
struct Limits {
    at: String,
    plan: Option<String>,
    rows: Vec<Limit>,
}
#[derive(Serialize, Deserialize)]
struct Limit {
    used: f64,
    minutes: i64,
    resets: Option<f64>,
}
/// 读到哪了。文件只会变长，下次从那里接着读。
#[derive(Clone, Default, Serialize, Deserialize)]
struct Place {
    size: u64,
    model: String,
    total: i64,
}
#[derive(Default, Serialize, Deserialize)]
struct Store {
    files: HashMap<PathBuf, Place>,
    days: BTreeMap<String, BTreeMap<String, Used>>,
    seen: HashMap<String, Used>,
    limits: Option<Limits>,
}
impl Store {
    fn add(&mut self, day: String, model: &str, used: Used, times: i64) {
        self.days.entry(day).or_default().entry(model.into()).or_default().add(used, times);
    }
}
/// 按用户这里的日期算哪天。
fn day(line: &Value) -> Option<String> {
    let at = DateTime::parse_from_rfc3339(line["timestamp"].as_str()?).ok()?;
    Some(at.with_timezone(&Local).format("%Y-%m-%d").to_string())
}
fn int(value: &Value) -> i64 {
    value.as_i64().or_else(|| value.as_f64().map(|number| number as i64)).unwrap_or(0)
}
/// 每一行；最后一行没写完就留着下次读。返回读到了哪。
fn lines(path: &Path, from: u64, marks: &[&str], mut each: impl FnMut(&Value)) -> u64 {
    let Ok(mut file) = File::open(path) else { return from };
    if file.seek(SeekFrom::Start(from)).is_err() {
        return from;
    }
    let marks: Vec<Finder> = marks.iter().map(Finder::new).collect();
    let (mut at, mut rest) = (from, vec![]);
    while let Ok(1..) = (&mut file).take(4 << 20).read_to_end(&mut rest) {
        let mut start = 0;
        while let Some(end) = memchr::memchr(b'\n', &rest[start..]) {
            let line = &rest[start..start + end];
            // 先看有没有那几个字，绝大多数行不用解
            if marks.iter().any(|mark| mark.find(line).is_some()) && let Ok(line) = serde_json::from_slice(line) {
                each(&line);
            }
            start += end + 1;
        }
        rest.drain(..start);
        at += start as u64;
    }
    at
}
fn claude(path: &Path, mut place: Place, store: &Mutex<Store>) -> Place {
    place.size = lines(path, place.size, &["\"usage\""], |d| {
        let (m, u) = (&d["message"], &d["message"]["usage"]);
        let (Some(model), Some(day)) = (m["model"].as_str().filter(|model| *model != "<synthetic>"), day(d)) else { return };
        if d["type"] != "assistant" || !u.is_object() {
            return;
        }
        let long = int(&u["cache_creation"]["ephemeral_1h_input_tokens"]);
        let used = Used { fresh: int(&u["input_tokens"]), write: int(&u["cache_creation_input_tokens"]) - long, long, read: int(&u["cache_read_input_tokens"]), out: int(&u["output_tokens"]) };
        // 同一条回答会写好几行，接着聊时还会抄到新文件里：只算一次，取最后的数
        let id = format!("{} {}", m["id"].as_str().unwrap_or(""), d["requestId"].as_str().unwrap_or(""));
        let mut store = store.lock().unwrap();
        if id.len() > 1 {
            match store.seen.get(&id).copied() {
                Some(old) if used.out <= old.out => return,
                Some(old) => store.add(day.clone(), model, old, -1),
                None => {}
            }
            store.seen.insert(id, used);
        }
        store.add(day, model, used, 1);
    });
    place
}
fn codex(path: &Path, mut place: Place, store: &Mutex<Store>) -> Place {
    let Place { size, mut model, mut total } = place;
    place.size = lines(path, size, &["\"token_count\"", "\"turn_context\""], |d| {
        let p = &d["payload"];
        if d["type"] == "turn_context" {
            if let Some(name) = p["model"].as_str() {
                model = name.into();
            }
            return;
        }
        let Some(day) = day(d).filter(|_| p["type"] == "token_count") else { return };
        let (limits, stamp) = (&p["rate_limits"], d["timestamp"].as_str().unwrap_or(""));
        let rows: Vec<Limit> = ["primary", "secondary"].iter().map(|key| &limits[key]).filter(|one| one.is_object()).map(|one| Limit { used: one["used_percent"].as_f64().unwrap_or(0.0), minutes: int(&one["window_minutes"]), resets: one["resets_at"].as_f64() }).collect();
        let mut store = store.lock().unwrap();
        if !rows.is_empty() && store.limits.as_ref().is_none_or(|old| stamp > old.at.as_str()) {
            store.limits = Some(Limits { at: stamp.into(), plan: limits["plan_type"].as_str().map(str::to_owned), rows });
        }
        // 同一个数会报好几遍，总数没变就不算
        let (last, now) = (&p["info"]["last_token_usage"], int(&p["info"]["total_token_usage"]["total_tokens"]));
        if !last.is_object() || now == total {
            return;
        }
        total = now;
        let (read, write) = (int(&last["cached_input_tokens"]), int(&last["cache_write_input_tokens"]));
        let used = Used { fresh: (int(&last["input_tokens"]) - read - write).max(0), write, long: 0, read, out: int(&last["output_tokens"]) };
        store.add(day, if model.is_empty() { "codex" } else { &model }, used, 1);
    });
    Place { model, total, ..place }
}
fn walk(folder: &Path, found: &mut impl FnMut(PathBuf, &fs::Metadata)) {
    for one in fs::read_dir(folder).into_iter().flatten().flatten() {
        // 快捷方式不跟过去，免得绕圈
        let Ok(about) = one.metadata() else { continue };
        if about.is_dir() { walk(&one.path(), found) } else if about.is_file() && one.path().extension().is_some_and(|end| end == "jsonl") { found(one.path(), &about) }
    }
}
fn scan(store: Store) -> Store {
    let since = SystemTime::now() - Duration::from_secs(92 * 86400);
    let home = std::env::home_dir().unwrap_or_default();
    let mut todo = vec![];
    for (root, is_claude) in [(".claude/projects", true), (".config/claude/projects", true), (".codex/sessions", false), (".codex/archived_sessions", false)] {
        walk(&home.join(root), &mut |path, about| {
            let place = store.files.get(&path).cloned().unwrap_or_default();
            if about.modified().is_ok_and(|at| at > since) && about.len() > place.size {
                todo.push((path, is_claude, about.len(), place));
            }
        });
    }
    let all: u64 = todo.iter().map(|one| one.2 - one.3.size).sum();
    // 大的先读，几个线程一起
    todo.sort_by_key(|one| std::cmp::Reverse(one.2));
    let (store, next, done) = (Mutex::new(store), AtomicUsize::new(0), Mutex::new((0, std::time::Instant::now())));
    let work = || while let Some((path, is_claude, size, place)) = todo.get(next.fetch_add(1, Ordering::Relaxed)) {
        let now = if *is_claude { claude } else { codex }(path, place.clone(), &store);
        store.lock().unwrap().files.insert(path.clone(), now);
        let mut done = done.lock().unwrap();
        done.0 += size - place.size;
        if all > 50_000_000 && done.1.elapsed() > Duration::from_millis(400) {
            done.1 = std::time::Instant::now();
            tell(&json!({ "at": done.0 as f64 / all as f64 }));
        }
    };
    thread::scope(|scope| for _ in 0..todo.len().min(6) { scope.spawn(work); });
    let mut store = store.into_inner().unwrap();
    let first = Local::now().checked_sub_days(Days::new(92)).unwrap_or_default().format("%Y-%m-%d").to_string();
    store.days.retain(|day, _| *day >= first);
    store.files.retain(|path, _| path.exists());
    store
}
/// 整个写好再换上去，写到一半断电也不会坏。
fn save(name: &str, data: &[u8]) {
    let place = data_folder().join(name);
    let half = temporary(&place);
    if fs::create_dir_all(data_folder()).and_then(|()| fs::write(&half, data)).and_then(|()| fs::rename(&half, &place)).is_err() {
        tool::clean();
    }
}
/// 公开的价格表，一天下一次。查不到的模型价格就是空的，不写 0。
fn prices() -> Value {
    let keep = data_folder().join("prices.json");
    let fresh = fs::metadata(&keep).and_then(|about| about.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|age| age < Duration::from_secs(86400)));
    if !fresh {
        let got = client().get("https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json").timeout(Duration::from_secs(15)).send();
        if let Some(data) = got.ok().filter(|answer| answer.status() == 200).and_then(|answer| body(answer).ok()).filter(|data| serde_json::from_slice::<Value>(data).is_ok()) {
            save("prices.json", &data);
        }
    }
    fs::read(keep).ok().and_then(|data| serde_json::from_slice(&data).ok()).unwrap_or_default()
}
/// 去掉最后的 `[1m]` 和 `-20260101` 这样的日期。
fn names(model: &str) -> [String; 4] {
    let plain = if model.ends_with(']') { model.split('[').next().unwrap_or(model) } else { model };
    let short = plain.rsplit_once('-').filter(|(_, day)| day.len() == 8 && day.starts_with("20") && day.bytes().all(|byte| byte.is_ascii_digit())).map_or(plain, |(name, _)| name);
    [plain.into(), short.into(), format!("anthropic/{short}"), format!("openai/{short}")]
}
fn cost(model: &str, used: Used, table: &Value) -> Option<f64> {
    let row = names(model).iter().find_map(|name| table.get(name))?;
    let price = |key: &str| row[key].as_f64();
    let (input, output) = (price("input_cost_per_token")?, price("output_cost_per_token")?);
    let write = price("cache_creation_input_token_cost").unwrap_or(input);
    Some(used.fresh as f64 * input + used.out as f64 * output + used.read as f64 * price("cache_read_input_token_cost").unwrap_or(input) + used.write as f64 * write + used.long as f64 * price("cache_creation_input_token_cost_above_1hr").unwrap_or(write))
}
fn main() {
    if std::env::args().len() > 1 {
        tool::once(&[("read", line::read), ("write", line::write), ("trouble", status::trouble)]);
    }
    line::refresh();
    let store = scan(fs::read(data_folder().join("usage.json")).ok().and_then(|data| serde_json::from_slice(&data).ok()).unwrap_or_default());
    save("usage.json", &serde_json::to_vec(&store).unwrap_or_default());
    let table = &prices();
    let rows: Vec<Value> = store.days.iter().flat_map(|(day, models)| models.iter().map(move |(model, used)| {
        let mut one = json!({ "day": day, "model": model, "fresh": used.fresh, "write": used.write + used.long, "read": used.read, "out": used.out });
        if let Some(cost) = cost(model, *used, table) {
            one["cost"] = json!(cost);
        }
        one
    })).collect();
    let mut out = json!({ "priced": table.as_object().is_some_and(|table| !table.is_empty()), "rows": rows });
    out["claude"] = json!(line::limits(&data_folder()));
    out["linked"] = json!(line::script().exists());
    if let Some(limits) = store.limits {
        out["limits"] = json!({ "at": limits.at, "plan": limits.plan.unwrap_or_default(), "rows": limits.rows.iter().map(|one| json!({ "used": one.used, "minutes": one.minutes, "resets": one.resets.unwrap_or(0.0) * 1000.0 })).collect::<Vec<_>>() });
    }
    tell(&json!({ "done": out }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_each_answer_once() {
        let place = tool::Scratch::new("usage");
        let file = place.0.join("a.jsonl");
        let line = |out: i64| json!({ "type": "assistant", "timestamp": "2026-12-20T04:00:00.000Z", "requestId": "r", "message": { "id": "m", "model": "x", "usage": { "input_tokens": 3, "output_tokens": out, "cache_creation_input_tokens": 9, "cache_creation": { "ephemeral_1h_input_tokens": 4 } } } }).to_string();
        fs::write(&file, format!("{}\n别的\n{}\n{}", line(1), line(7), line(9))).unwrap();
        let store = Mutex::new(Store::default());
        let at = claude(&file, Place::default(), &store);
        let used = |store: &Mutex<Store>| *store.lock().unwrap().days.values().next().unwrap().get("x").unwrap();
        assert_eq!((used(&store).out, used(&store).write, used(&store).long, used(&store).fresh), (7, 5, 4, 3));
        // 最后一行写完了，从那里接着读
        fs::write(&file, format!("{}\n别的\n{}\n{}\n", line(1), line(7), line(9))).unwrap();
        claude(&file, at, &store);
        assert_eq!(used(&store).out, 9);
    }
    #[test]
    fn finds_the_price() {
        assert_eq!(names("claude-x-20260101")[1], "claude-x");
        assert_eq!(names("claude-x[1m]")[0], "claude-x");
        let table = json!({ "anthropic/claude-x": { "input_cost_per_token": 1.0, "output_cost_per_token": 2.0 } });
        assert_eq!(cost("claude-x-20260101", Used { fresh: 1, out: 1, read: 1, ..Used::default() }, &table), Some(4.0));
        assert_eq!(cost("别的", Used::default(), &table), None);
    }
}
