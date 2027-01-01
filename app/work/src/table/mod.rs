//! 大表格：CSV、TSV、JSON 读成一张表留在这里，工具只问看得见的几行，几十万行也不进它的内存。只读，用户的文件从不改。
//! `table.open` 一直开着，工具不要了就放掉；别的都问 `table.ask`，`of` 是打开时那件活的编号。

mod read;
mod view;
mod write;

use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, BufWriter, Read, Write},
    path::Path,
    sync::{Arc, Condvar, LazyLock, Mutex, MutexGuard},
    thread,
    time::Duration,
};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tool::name_of;

use crate::{Done, Trouble, Work, place::Roots, share::safe_name};
use read::{How, Table};

/// 再大就不读了：原文整份在内存里，格子还要再占一份。
const LIMIT: u64 = 300 << 20;
/// 原文最多给这么多。按层看要在界面里摊开，再大会卡。
const TREE: usize = 2 << 20;
/// 一次最多给工具这么多字节，更多该用导出。
const MOST: usize = 16 << 20;
/// 表里一格最多给这么多字，全文另外要。
const SHORT: usize = 200;

fn limit(most: impl std::fmt::Display) -> Trouble {
    Trouble(format!("limit:{most}"))
}
fn stopped() -> Trouble {
    Trouble("failed:stopped".into())
}
fn part<T: DeserializeOwned>(ask: &Value, name: &str) -> Result<T, Trouble> {
    Ok(serde_json::from_value(ask[name].clone())?)
}
fn short(text: &str) -> String {
    let mut all = text.chars();
    let mut cut: String = all.by_ref().take(SHORT).map(|c| if c.is_control() { ' ' } else { c }).collect();
    if all.next().is_some() {
        cut.push('…');
    }
    cut
}
/// 锁着时出过错也接着用：里面的东西都是整份换上去的。
fn lock<T>(one: &Mutex<T>) -> MutexGuard<'_, T> {
    one.lock().unwrap_or_else(|e| e.into_inner())
}

/// 怎么筛、怎么排。每次问都带着，所以能力程序重启以后不用再说一遍。
#[derive(Default, Deserialize)]
#[serde(default)]
struct Look {
    filters: Vec<view::Filter>,
    sort: Option<view::Sort>,
}
struct Desk {
    name: String,
    table: Table,
    /// 排得成表。排不成的 JSON 只有原文。
    flat: bool,
    chinese: bool,
    /// 上次怎么看的，和算出来是哪些行。问的一样就不重算。
    seen: Mutex<(Value, Arc<Vec<u32>>)>,
}
impl Desk {
    fn read(data: &Value, work: &Work) -> Result<(Self, Value), Trouble> {
        let text = |name: &str| data[name].as_str().unwrap_or_default();
        let how = How { encoding: text("encoding").into(), delimiter: text("delimiter").into(), headless: data["headless"] == true, chinese: text("language").starts_with("zh") };
        if !read::knows(&how.encoding) {
            return Err(Trouble(format!("failed:encoding {}", how.encoding)));
        }
        // 按字节切，所以只能是一个英文符号
        if !matches!(how.delimiter.as_bytes(), [] | [b'\t' | b' '..=b'~']) || how.delimiter == "\"" {
            return Err(Trouble("failed:delimiter".into()));
        }
        let (name, end, (text, encoding)) = match data["path"].as_str() {
            Some(path) => {
                let bytes = whole(data, path)?;
                if work.stopped() {
                    return Err(stopped());
                }
                let path = Path::new(path);
                (name_of(path), path.extension().unwrap_or_default().to_string_lossy().to_lowercase(), read::decode(bytes, &how.encoding))
            }
            None if text("text").len() as u64 > LIMIT => return Err(limit(LIMIT)),
            None => (text("name").to_owned(), String::new(), (text("text").trim_start_matches('\u{feff}').to_owned(), "UTF-8")),
        };
        let is_json = end == "json" || (!["csv", "tsv", "tab"].contains(&end.as_str()) && text.trim_start().starts_with(['{', '[']));
        let (table, flat, wrong) = if is_json {
            match read::json(text, encoding, how.chinese) {
                Ok(table) => (table, true, None),
                // 小的写错了也交给界面，它说得清错在哪
                Err((text, wrong)) if text.len() <= TREE => (read::bare(text, encoding), false, wrong),
                Err((_, wrong)) => return Err(Trouble(wrong.map_or("failed:table.shape".into(), |line| format!("failed:line {line}")))),
            }
        } else {
            (read::csv(text, encoding, &how, end == "tsv" || end == "tab")?, true, None)
        };
        let columns: Vec<Value> = table.columns.iter().enumerate().map(|(n, name)| json!({ "name": name, "number": write::is_numeric(&table, n) })).collect();
        let about = json!({
            "kind": if flat { "table" } else { "tree" }, "name": name, "rows": table.rows(), "columns": columns, "json": table.json, "tree": table.json && table.text().len() <= TREE, "base": table.base,
            "encoding": table.encoding, "delimiter": table.delimiter, "odd": table.odd, "openQuote": table.open_quote, "wrong": wrong,
        });
        let seen = Mutex::new((Value::Null, Arc::new((0..table.rows() as u32).collect())));
        Ok((Self { name, table, flat, chinese: how.chinese, seen }, about))
    }
    fn order(&self, look: &Value) -> Result<Arc<Vec<u32>>, Trouble> {
        let mut seen = lock(&self.seen);
        if seen.0 != *look {
            let Look { filters, sort } = part::<Option<Look>>(&json!({ "look": look }), "look")?.unwrap_or_default();
            *seen = (look.clone(), Arc::new(view::order(&self.table, &filters, sort.as_ref())));
        }
        Ok(seen.1.clone())
    }
    fn answer(&self, ask: &Value, work: &Work) -> Done {
        let (table, what) = (&self.table, ask["do"].as_str().unwrap_or_default());
        if what == "text" {
            return if table.text().len() > TREE { Err(limit(TREE)) } else { Ok(json!(table.text())) };
        }
        if !self.flat && (what == "copy" || what == "export") {
            return Err(Trouble("failed:table.shape".into()));
        }
        let order = self.order(&ask["view"])?;
        if work.stopped() {
            return Err(stopped());
        }
        let picked = || -> Result<&[u32], Trouble> {
            let (from, to): (usize, usize) = (part(ask, "from")?, part(ask, "to")?);
            Ok(order.get(from..to.min(order.len())).unwrap_or_default())
        };
        match what {
            "view" => Ok(json!(order.len())),
            "find" => Ok(json!(view::find(table, &order, ask["text"].as_str().unwrap_or_default()))),
            "rows" => {
                let (mut all, mut size) = (vec![], 0);
                for &row in picked()? {
                    let line: Vec<String> = std::iter::once((row + 1).to_string()).chain((0..table.columns.len()).map(|column| short(&table.shown(row as usize, column)))).collect();
                    size += line.iter().map(|text| text.len() + 3).sum::<usize>();
                    if size > MOST {
                        return Err(limit(MOST));
                    }
                    all.push(line);
                }
                Ok(json!(all))
            }
            "cell" => {
                let (at, column): (usize, usize) = (part(ask, "row")?, part(ask, "column")?);
                let Some(&row) = order.get(at).filter(|_| column < table.columns.len()) else { return Ok(Value::Null) };
                let text = table.shown(row as usize, column);
                if text.len() > MOST {
                    return Err(limit(MOST));
                }
                Ok(json!({ "text": text, "path": table.path(row as usize, column), "row": row + 1, "missing": table.raw(row as usize, column).is_none() }))
            }
            "copy" => {
                let columns: Vec<usize> = if ask["columns"].is_null() { (0..table.columns.len()).collect() } else { part(ask, "columns")? };
                if let Some(bad) = columns.iter().find(|column| **column >= table.columns.len()) {
                    return Err(Trouble(format!("failed:column {bad}")));
                }
                let (rows, format) = (picked()?, part(ask, "as")?);
                let mut out = Few(vec![]);
                // 写进内存，只会因为太多才不成
                write::write(&mut out, table, rows.iter().copied(), &columns, format, ask["head"] == true).map_err(|_| limit(MOST))?;
                Ok(json!(String::from_utf8_lossy(&out.0)))
            }
            "export" => self.export(ask, &order, work),
            _ => Err(Trouble(format!("unknown:table.{what}"))),
        }
    }
    /// 看着的这些行存成一个新文件，同名的加编号。先写到旁边的临时文件，写好了才换上名字。
    fn export(&self, ask: &Value, order: &[u32], work: &Work) -> Done {
        let format: write::Format = part(ask, "as")?;
        let folder = Roots::of(ask).whole(ask["folder"].as_str().unwrap_or_default())?;
        if !folder.metadata()?.is_dir() {
            return Err(Trouble("failed:notFolder".into()));
        }
        // 名字可能是工具起的，只能是名字，不能绕到别的文件夹
        let stem = Path::new(&self.name).file_stem().map_or_else(|| if self.chinese { "表格" } else { "Table" }.into(), |name| name.to_string_lossy());
        let wanted = folder.join(format!("{}.{}", safe_name(&stem), format.end()));
        let draft = tool::temporary(&wanted);
        let rows = order.iter().enumerate().take_while(|(n, _)| {
            if n % 20_000 == 19_999 {
                work.progress(json!(*n as f64 / order.len() as f64));
            }
            !work.stopped()
        });
        let done = (|| -> Result<_, Trouble> {
            let mut to = BufWriter::new(File::create_new(&draft)?);
            write::write(&mut to, &self.table, rows.map(|(_, row)| *row), &(0..self.table.columns.len()).collect::<Vec<_>>(), format, true)?;
            to.write_all(b"\n")?;
            to.into_inner().map_err(io::IntoInnerError::into_error)?.sync_all()?;
            // 中途不要了的，写出来的只有半份
            if work.stopped() { Err(stopped()) } else { Ok(tool::keep(&draft, &wanted)?) }
        })();
        if done.is_err() {
            _ = fs::remove_file(&draft);
        }
        let place = done?;
        Ok(json!({ "path": place, "name": name_of(&place) }))
    }
}
/// 整个文件的内容。
fn whole(data: &Value, path: &str) -> Result<Vec<u8>, Trouble> {
    let place = Roots::of(data).whole(path)?;
    let about = place.metadata().map_err(|error| if error.kind() == io::ErrorKind::NotFound { Trouble(format!("gone:{path}")) } else { error.into() })?;
    if about.is_dir() {
        return Err(Trouble("failed:isFolder".into()));
    }
    if about.len() > LIMIT {
        return Err(limit(LIMIT));
    }
    // 管道、设备没有头，打开就卡住了
    if !about.is_file() {
        return Err(Trouble("failed:notText".into()));
    }
    let mut bytes = Vec::with_capacity(about.len() as usize + 1);
    // 边读边变长的文件，也只读这么多
    File::open(place)?.take(LIMIT + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > LIMIT {
        return Err(limit(LIMIT));
    }
    // Excel（新的、旧的）和 Parquet
    if [&b"PK\x03\x04"[..], b"\xd0\xcf\x11\xe0"].iter().any(|head| bytes.starts_with(head)) {
        return Err(Trouble("failed:table.excel".into()));
    }
    if bytes.starts_with(b"PAR1") {
        return Err(Trouble("failed:notText".into()));
    }
    Ok(bytes)
}
/// 装到 `MOST` 就不收了。
struct Few(Vec<u8>);
impl Write for Few {
    fn write(&mut self, part: &[u8]) -> io::Result<usize> {
        if self.0.len() + part.len() > MOST {
            return Err(io::ErrorKind::OutOfMemory.into());
        }
        self.0.write(part)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

enum Now {
    Reading,
    Ready(Arc<Desk>),
    Gone,
}
struct Open {
    now: Mutex<Now>,
    ready: Condvar,
}
impl Open {
    fn turn(&self, now: Now) {
        *lock(&self.now) = now;
        self.ready.notify_all();
    }
}
/// 工具的数据文件夹（Atlas 写的，工具改不了）和打开时那件活的编号。别的工具问不到。
type Key = (String, String);
static OPEN: LazyLock<(Mutex<HashMap<Key, Arc<Open>>>, Condvar)> = LazyLock::new(Default::default);
fn key(data: &Value, name: &str) -> Key {
    let text = |name: &str| data[name].as_str().unwrap_or_default().to_owned();
    (text("home"), text(name))
}
/// 不要了、没读成、出错了，都放掉。
struct Holding(Key, Arc<Open>);
impl Drop for Holding {
    fn drop(&mut self) {
        lock(&OPEN.0).remove(&self.0);
        self.1.turn(Now::Gone);
    }
}

/// 读成一张表留着，直到工具不要。读好了说一次 `about`；能力程序重启以后会重新读，再说一次。
pub fn open(data: &Value, work: &Work) -> Done {
    let open = Arc::new(Open { now: Mutex::new(Now::Reading), ready: Condvar::new() });
    // 先登记再读：重启以后问的比读好的先到，让它等着
    lock(&OPEN.0).insert(key(data, "job"), open.clone());
    OPEN.1.notify_all();
    let holding = Holding(key(data, "job"), open);
    let (desk, about) = Desk::read(data, work)?;
    holding.1.turn(Now::Ready(Arc::new(desk)));
    work.say(json!({ "about": about }));
    while !work.stopped() {
        thread::sleep(Duration::from_millis(100));
    }
    Ok(Value::Null)
}
/// 问开着的那张。`do` 是 `view`、`rows`、`find`、`cell`、`text`、`copy`、`export`。
pub fn ask(data: &Value, work: &Work) -> Done {
    let (key, gone) = (key(data, "of"), || Trouble("gone:".into()));
    // 程序刚重启时，问的可能比重新登记的先到，等它一下
    let open = OPEN.1.wait_timeout_while(lock(&OPEN.0), Duration::from_secs(1), |all| !all.contains_key(&key)).unwrap_or_else(|e| e.into_inner()).0.get(&key).cloned().ok_or_else(gone)?;
    let mut now = lock(&open.now);
    let desk = loop {
        match &*now {
            Now::Ready(desk) => break desk.clone(),
            Now::Gone => return Err(gone()),
            Now::Reading if work.stopped() => return Err(stopped()),
            Now::Reading => now = open.ready.wait_timeout(now, Duration::from_millis(200)).unwrap_or_else(|e| e.into_inner()).0,
        }
    };
    drop(now);
    desk.answer(data, work)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::tests::{idle, scratch};

    fn desk(mut data: Value) -> Result<(Desk, Value), Trouble> {
        data["language"] = json!("zh-Hans");
        Desk::read(&data, &idle())
    }
    fn why<T>(done: Result<T, Trouble>) -> String {
        done.err().expect("应该做不成").0
    }
    fn names(folder: &Path) -> Vec<String> {
        let mut all: Vec<String> = fs::read_dir(folder).unwrap().flatten().map(|one| one.file_name().to_string_lossy().into_owned()).collect();
        all.sort();
        all
    }

    #[test]
    fn opens_sorts_and_exports_without_touching_the_file() {
        let (_keep, base) = scratch("table");
        let file = base.join("订单.csv");
        fs::write(&file, "id,名\n2,乙\n1,甲\n3,\n").unwrap();
        let (desk, about) = desk(json!({ "path": file, "roots": [base] })).unwrap();
        assert_eq!((&about["kind"], &about["rows"], &about["columns"][0]["number"], &about["delimiter"], &about["name"]), (&json!("table"), &json!(3), &json!(true), &json!(","), &json!("订单.csv")));
        let view = json!({ "filters": [{ "column": 1, "how": "filled" }], "sort": { "column": 0 } });
        let ask = |mut body: Value| {
            (body["view"], body["roots"]) = (view.clone(), json!([base]));
            desk.answer(&body, &idle()).unwrap()
        };
        assert_eq!(ask(json!({ "do": "view" })), 2);
        assert_eq!(ask(json!({ "do": "rows", "from": 0, "to": 50 })), json!([["2", "1", "甲"], ["1", "2", "乙"]]));
        assert_eq!(ask(json!({ "do": "rows", "from": 9, "to": 5 })), json!([]));
        assert_eq!(ask(json!({ "do": "find", "text": "乙" })), json!([[1, 1]]));
        assert_eq!(ask(json!({ "do": "copy", "from": 0, "to": 1, "columns": [1, 0], "as": "tsv" })), "甲\t1");
        assert_eq!(ask(json!({ "do": "copy", "from": 0, "to": 1, "as": "csv", "head": true })), "id,名\n1,甲");
        assert_eq!(ask(json!({ "do": "cell", "row": 0, "column": 1 })), json!({ "text": "甲", "path": "", "row": 2, "missing": false }));
        assert_eq!(ask(json!({ "do": "cell", "row": 2, "column": 1 })), Value::Null);
        // 不带怎么看的就是原来的顺序，两种问法不互相影响
        assert_eq!(desk.answer(&json!({ "do": "view" }), &idle()).unwrap(), 3);
        // 同名的不盖掉
        for name in ["订单 2.csv", "订单 3.csv"] {
            assert_eq!(ask(json!({ "do": "export", "as": "csv", "folder": base })), json!({ "path": base.join(name), "name": name }));
            assert_eq!(fs::read_to_string(base.join(name)).unwrap(), "id,名\n1,甲\n2,乙\n");
        }
        assert_eq!(fs::read_to_string(&file).unwrap(), "id,名\n2,乙\n1,甲\n3,\n");
        assert_eq!(names(&base), ["订单 2.csv", "订单 3.csv", "订单.csv"], "没留下临时文件");
    }
    #[test]
    fn json_that_is_not_a_list_is_kept_whole() {
        let (one, about) = desk(json!({ "text": "{\"a\":1}" })).unwrap();
        assert_eq!((&about["kind"], &about["rows"], &about["wrong"]), (&json!("tree"), &json!(0), &Value::Null));
        let ask = |what: &str| one.answer(&json!({ "do": what, "from": 0, "to": 9, "row": 0, "column": 0, "text": "a", "as": "csv" }), &idle());
        assert_eq!((ask("text"), ask("rows"), ask("find"), ask("cell")), (Ok(json!("{\"a\":1}")), Ok(json!([])), Ok(json!([])), Ok(Value::Null)));
        assert_eq!((why(ask("copy")), why(ask("export"))), ("failed:table.shape".into(), "failed:table.shape".into()));
        assert_eq!(desk(json!({ "text": "[{\"a\":1},\n{\"a\":}]" })).unwrap().1["wrong"], 2);
        let (list, about) = desk(json!({ "text": "{\"n\":1,\"data\":[{\"a\":[1]}]}", "name": "x.json" })).unwrap();
        assert_eq!((&about["kind"], &about["tree"], &about["base"]), (&json!("table"), &json!(true), &json!("data")));
        assert_eq!(list.answer(&json!({ "do": "cell", "row": 0, "column": 0 }), &idle()).unwrap()["path"], "data[0].a");
        // 太大，按层看不动的
        let big = "x".repeat(TREE);
        assert_eq!(why(desk(json!({ "text": format!("{{\"a\":\"{big}\"}}") }))), "failed:table.shape");
        assert_eq!(why(desk(json!({ "text": format!("[\n\"{big}\",]") }))), "failed:line 2");
    }
    #[test]
    fn refuses_what_it_cannot_read() {
        let (_keep, base) = scratch("table-not");
        let open = |name: &str, bytes: &[u8]| {
            fs::write(base.join(name), bytes).unwrap();
            why(desk(json!({ "path": base.join(name), "roots": [base] })))
        };
        assert_eq!([open("a.xlsx", b"PK\x03\x04"), open("a.xls", b"\xd0\xcf\x11\xe0"), open("a.parquet", b"PAR1"), open("a.csv", b"")], ["failed:table.excel", "failed:table.excel", "failed:notText", "failed:table.empty"]);
        File::create(base.join("big.csv")).unwrap().set_len(LIMIT + 1).unwrap();
        let ask = |path: PathBuf| why(desk(json!({ "path": path, "roots": [base] })));
        assert_eq!(ask(base.join("big.csv")), format!("limit:{LIMIT}"));
        assert_eq!(ask(base.clone()), "failed:isFolder");
        assert!(ask(base.join("没有.csv")).starts_with("gone:/") || cfg!(windows));
        // 读法写错了的直接说，不当成自动
        let how = |name: &str, value: &str| why(desk(json!({ "text": "a,b", name: value })));
        assert_eq!([how("encoding", "GBK2"), how("delimiter", "，"), how("delimiter", "\""), how("delimiter", "\n"), how("delimiter", ";;")], ["failed:encoding GBK2", "failed:delimiter", "failed:delimiter", "failed:delimiter", "failed:delimiter"]);
        assert_eq!(desk(json!({ "text": "a,b;c\n1", "delimiter": ";", "headless": true })).unwrap().1["columns"][1]["name"], "第 2 列");
    }
    #[test]
    fn gives_only_so_much_at_once() {
        let long = "长".repeat(1000);
        let text = format!("a,b\n{}", format!("{long},{long}\n").repeat(3000));
        let (desk, _) = desk(json!({ "text": text })).unwrap();
        let ask = |mut body: Value, to: usize| {
            (body["from"], body["to"]) = (json!(0), json!(to));
            desk.answer(&body, &idle())
        };
        assert_eq!(ask(json!({ "do": "rows" }), 1).unwrap()[0][1].as_str().unwrap().chars().count(), SHORT + 1);
        assert_eq!(ask(json!({ "do": "copy", "as": "csv" }), 2000).unwrap().as_str().unwrap().len(), 2000 * 6002 - 1);
        assert_eq!(why(ask(json!({ "do": "copy", "as": "csv" }), 3000)), format!("limit:{MOST}"));
        assert_eq!(why(ask(json!({ "do": "text" }), 0)), format!("limit:{TREE}"));
        assert_eq!(why(ask(json!({ "do": "copy", "as": "csv", "columns": [0, 2] }), 1)), "failed:column 2");
    }
    #[test]
    fn a_given_name_stays_in_the_folder() {
        let (_keep, base) = scratch("table-name");
        fs::create_dir(base.join("out")).unwrap();
        for (name, kept) in [("../../外面.csv", "外面.md"), ("a:b.x", "ab.md"), ("", "表格.md"), ("..", "表格 2.md"), (".csv", "csv.md")] {
            let (desk, _) = desk(json!({ "text": "a,b\n1,2", "name": name })).unwrap();
            assert_eq!(desk.answer(&json!({ "do": "export", "as": "markdown", "folder": base.join("out"), "roots": [base.join("out")] }), &idle()).unwrap()["name"], kept, "{name}");
        }
        assert_eq!((names(&base), names(&base.join("out")).len()), (vec!["out".to_owned()], 5));
    }
    #[test]
    #[cfg_attr(windows, allow(unused_mut))]
    fn nothing_outside_the_folder_is_read_or_written() {
        let (_keep, base) = scratch("table-out");
        let mine = base.join("mine");
        fs::create_dir(&mine).unwrap();
        fs::create_dir(base.join("other")).unwrap();
        fs::write(base.join("other/secret.csv"), "a,b\n1,2").unwrap();
        let mut reads = vec![base.join("other/secret.csv"), mine.join("../other/secret.csv")];
        let mut writes = vec![base.join("other"), mine.join("../other")];
        #[cfg(unix)]
        for (link, to) in [("up", base.join("other")), ("one.csv", base.join("other/secret.csv"))] {
            std::os::unix::fs::symlink(to, mine.join(link)).unwrap();
            reads.push(mine.join(if link == "up" { "up/secret.csv" } else { link }));
            writes.push(mine.join("up"));
        }
        for path in reads {
            assert!(why(desk(json!({ "path": path, "roots": [mine] }))).starts_with("denied:"), "{}", path.display());
        }
        let (desk, _) = desk(json!({ "text": "a,b\n1,2", "name": "new.csv" })).unwrap();
        let export = |folder: &Path| desk.answer(&json!({ "do": "export", "as": "csv", "folder": folder, "roots": [mine] }), &idle());
        for folder in writes {
            assert!(why(export(&folder)).starts_with("denied:"), "{}", folder.display());
        }
        assert_eq!(names(&base.join("other")), ["secret.csv"]);
        fs::write(mine.join("file"), "").unwrap();
        assert_eq!(why(export(&mine.join("file"))), "failed:notFolder");
        // 那里有个同名的替身，也算有同名的，不写到它指着的地方
        #[cfg(unix)]
        std::os::unix::fs::symlink(base.join("other/new.csv"), mine.join("new.csv")).unwrap();
        #[cfg(unix)]
        assert_eq!(export(&mine).unwrap()["name"], "new 2.csv");
        assert_eq!(names(&base.join("other")), ["secret.csv"]);
    }
    #[test]
    fn a_stopped_export_leaves_nothing() {
        let (_keep, base) = scratch("table-stop");
        let (desk, _) = desk(json!({ "text": "a,b\n1,2" })).unwrap();
        let work = idle();
        work.stop();
        assert_eq!(why(desk.export(&json!({ "as": "csv", "folder": base, "roots": [base] }), &[0], &work)), "failed:stopped");
        assert!(names(&base).is_empty());
    }
    #[test]
    fn kept_until_closed_and_only_for_its_tool() {
        let work = idle();
        let data = json!({ "home": "/甲", "job": "1", "text": "a,b\n1,2" });
        let (going, mine) = (work.clone(), data.clone());
        let line = thread::spawn(move || open(&mine, &going));
        // 问得比登记、读好都早也行
        let question = |home: &str| ask(&json!({ "home": home, "of": "1", "do": "view" }), &idle());
        assert_eq!(question("/甲"), Ok(json!(1)));
        assert_eq!(question("/乙"), Err(Trouble("gone:".into())), "别的工具的问不到");
        let kept = Arc::downgrade(&lock(&OPEN.0)[&key(&data, "job")]);
        work.stop();
        assert_eq!(line.join().unwrap(), Ok(Value::Null));
        assert!(kept.upgrade().is_none(), "关了就放掉");
        assert_eq!(question("/甲"), Err(Trouble("gone:".into())));
    }
    #[test]
    fn one_that_fails_to_open_lets_go_of_those_asking() {
        let open_it = || open(&json!({ "home": "/丙", "job": "1", "text": "" }), &idle());
        let asking = thread::spawn(|| ask(&json!({ "home": "/丙", "of": "1", "do": "view" }), &idle()));
        assert_eq!(open_it(), Err(Trouble("failed:table.empty".into())));
        assert_eq!(asking.join().unwrap(), Err(Trouble("gone:".into())));
        assert!(!lock(&OPEN.0).contains_key(&("/丙".into(), "1".into())));
    }
}
