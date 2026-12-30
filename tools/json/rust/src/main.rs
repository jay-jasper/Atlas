//! 读 CSV、TSV、JSON 给界面看。一直开着，一行一条地问答，每条带 `id`；只读，用户的文件从不改。

mod read;
mod view;
mod write;

use std::{fs, io::{BufWriter, Write}, path::{Path, PathBuf}};

use read::{How, Table};
use serde_json::{Value, json};
use tool::{Problem, Result, name_of, size_text};

/// 再大就不读了：原文整份在内存里，格子还要再占一份。
const LIMIT: u64 = 300 << 20;
/// 按层看要在界面里摊开，再大会卡。
const TREE: usize = 2 << 20;
/// 一次最多复制这么多字节，更多该用导出。
const COPY: usize = 16 << 20;
/// 表里一格最多给界面这么多字，全文另外要。
const SHORT: usize = 200;

#[derive(Default)]
struct Desk {
    name: String,
    table: Option<Table>,
    order: Vec<u32>,
}
fn part<T: serde::de::DeserializeOwned>(ask: &Value, name: &str) -> Result<T> {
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
impl Desk {
    fn open(&mut self, ask: &Value) -> Result<Value> {
        *self = Self::default();
        let how = How { encoding: ask["encoding"].as_str().unwrap_or_default().into(), delimiter: ask["delimiter"].as_str().unwrap_or_default().into(), headless: ask["headless"] == true };
        let (text, encoding, end) = match ask["path"].as_str() {
            Some(path) => {
                let path = Path::new(path);
                let about = fs::metadata(path)?;
                if about.is_dir() {
                    return Err(Problem::new("这是文件夹，不是文件", "This is a folder, not a file"));
                }
                if about.len() > LIMIT {
                    return Err(Problem::new(format!("这个文件有 {}，最多看 {}", size_text(about.len()), size_text(LIMIT)), format!("This file is {}. The most it can open is {}", size_text(about.len()), size_text(LIMIT))));
                }
                self.name = name_of(path);
                let bytes = fs::read(path)?;
                if bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PAR1") || bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0]) {
                    return Err(Problem::new("看不了这种文件。能看 CSV、TSV 和 JSON，Excel 表格先另存成 CSV", "This kind of file won’t open. Use CSV, TSV or JSON. Save Excel sheets as CSV first"));
                }
                let (text, encoding) = read::decode(bytes, &how.encoding);
                (text, encoding, path.extension().map(|end| end.to_string_lossy().to_lowercase()).unwrap_or_default())
            }
            None => (ask["text"].as_str().unwrap_or_default().to_owned(), "UTF-8", String::new()),
        };
        let starts = text.trim_start();
        let is_json = end == "json" || (!["csv", "tsv", "tab"].contains(&end.as_str()) && starts.starts_with(['{', '[']));
        let table = if is_json {
            // 小的写错了也交给界面，它说得清错在哪
            match read::json(text.clone(), encoding) {
                Ok(Ok(table)) => table,
                Err(problem) if text.len() > TREE => return Err(problem),
                Ok(Err(_)) if text.len() > TREE => return Err(Problem::new("这份 JSON 排不成表格，又太大，按层看不动", "This JSON isn’t a list, and it’s too big to show as a tree")),
                _ => return Ok(json!({ "kind": "tree", "name": self.name, "text": text })),
            }
        } else {
            read::csv(text, encoding, &how, end == "tsv" || end == "tab")?
        };
        self.order = (0..table.rows() as u32).collect();
        let columns: Vec<Value> = table.columns.iter().enumerate().map(|(n, name)| json!({ "name": name, "number": write::is_numeric(&table, n) })).collect();
        let about = json!({
            "kind": "table", "name": self.name, "rows": table.rows(), "columns": columns, "json": table.json, "tree": table.json && table.text().len() <= TREE, "base": table.base,
            "encoding": table.encoding, "delimiter": table.delimiter, "odd": table.odd, "openQuote": table.open_quote,
        });
        self.table = Some(table);
        Ok(about)
    }
    fn answer(&mut self, ask: &Value) -> Result<Value> {
        let what = ask["do"].as_str().unwrap_or_default();
        if what == "open" {
            return self.open(ask);
        }
        let Some(table) = &self.table else { return Err(Problem::new("先打开一个文件", "Open a file first")) };
        let picked = |all: &[u32]| -> Result<Vec<u32>> {
            let (from, to): (usize, usize) = (part(ask, "from")?, part(ask, "to")?);
            Ok(all.get(from..to.min(all.len())).unwrap_or_default().to_vec())
        };
        match what {
            "text" => Ok(json!(table.text())),
            "view" => {
                let filters: Vec<view::Filter> = part(ask, "filters")?;
                let sort: Option<view::Sort> = part(ask, "sort")?;
                self.order = view::order(table, &filters, sort.as_ref());
                Ok(json!(self.order.len()))
            }
            "find" => Ok(json!(view::find(table, &self.order, ask["text"].as_str().unwrap_or_default()))),
            "rows" => Ok(json!(picked(&self.order)?.into_iter().map(|row| {
                std::iter::once((row + 1).to_string()).chain((0..table.columns.len()).map(|column| short(&table.shown(row as usize, column)))).collect::<Vec<_>>()
            }).collect::<Vec<_>>())),
            "cell" => {
                let (at, column): (usize, usize) = (part(ask, "row")?, part(ask, "column")?);
                let Some(&row) = self.order.get(at).filter(|_| column < table.columns.len()) else { return Ok(Value::Null) };
                Ok(json!({ "text": table.shown(row as usize, column), "path": table.path(row as usize, column), "row": row + 1, "missing": table.raw(row as usize, column).is_none() }))
            }
            "copy" => {
                let mut out = vec![];
                let rows = picked(&self.order)?;
                let columns: Vec<usize> = part(ask, "columns")?;
                // 先看大概多大，免得写到一半才发现放不下
                let sample = rows.len().min(1000);
                write::write(&mut out, table, &rows[..sample], &columns, part(ask, "as")?, ask["head"] == true)?;
                if out.len() / sample.max(1) * rows.len() > COPY {
                    return Err(Problem::new("选得太多，剪贴板放不下，用“导出”存成文件", "That’s too much to copy. Use Export to save a file"));
                }
                out.clear();
                write::write(&mut out, table, &rows, &columns, part(ask, "as")?, ask["head"] == true)?;
                Ok(json!(String::from_utf8_lossy(&out)))
            }
            "export" => {
                let format: write::Format = part(ask, "as")?;
                let stem = Path::new(&self.name).file_stem().map_or_else(|| tool::say("表格", "Table"), |name| name.to_string_lossy().into_owned());
                let wanted = PathBuf::from(ask["folder"].as_str().unwrap_or_default()).join(format!("{stem}.{}", format.end()));
                let half = tool::temporary(&wanted);
                let done = (|| {
                    let mut to = BufWriter::new(fs::File::create(&half)?);
                    write::write(&mut to, table, &self.order, &(0..table.columns.len()).collect::<Vec<_>>(), format, true)?;
                    to.write_all(b"\n")?;
                    to.flush()?;
                    tool::keep(&half, &wanted)
                })();
                if done.is_err() {
                    tool::clean();
                }
                let place = done?;
                Ok(json!({ "path": place, "name": name_of(&place) }))
            }
            _ => Err(Problem(format!("unknown: {what}"))),
        }
    }
}

fn main() {
    tool::on_leave(tool::clean);
    let mut desk = Desk::default();
    tool::listen(|ask| {
        let mut said = match desk.answer(&ask) {
            Ok(value) => json!({ "value": value }),
            Err(problem) => json!({ "error": problem.0 }),
        };
        said["id"] = ask["id"].clone();
        tool::tell(&said);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_sorts_and_exports_without_touching_the_file() {
        let place = tool::Scratch::new("json");
        let file = place.0.join("订单.csv");
        fs::write(&file, "id,名\n2,乙\n1,甲\n3,\n").unwrap();
        let mut desk = Desk::default();
        let mut ask = |body: Value| desk.answer(&body);
        let about = ask(json!({ "do": "open", "path": file })).unwrap();
        assert_eq!((&about["rows"], &about["columns"][0]["number"], &about["delimiter"]), (&json!(3), &json!(true), &json!(",")));
        assert_eq!(ask(json!({ "do": "view", "filters": [{ "column": 1, "how": "filled" }], "sort": { "column": 0 } })).unwrap(), 2);
        assert_eq!(ask(json!({ "do": "rows", "from": 0, "to": 50 })).unwrap(), json!([["2", "1", "甲"], ["1", "2", "乙"]]));
        assert_eq!(ask(json!({ "do": "copy", "from": 0, "to": 1, "columns": [1, 0], "as": "tsv", "head": false })).unwrap(), "甲\t1");
        assert_eq!(ask(json!({ "do": "cell", "row": 0, "column": 1 })).unwrap()["text"], "甲");
        // 同名的不盖掉
        assert_eq!(ask(json!({ "do": "export", "as": "csv", "folder": place.0 })).unwrap()["name"], "订单 2.csv");
        assert_eq!(fs::read_to_string(place.0.join("订单 2.csv")).unwrap(), "id,名\n1,甲\n2,乙\n");
        assert_eq!(fs::read_to_string(&file).unwrap(), "id,名\n2,乙\n1,甲\n3,\n");
        assert_eq!(fs::read_dir(&place.0).unwrap().count(), 2);
        assert_eq!(ask(json!({ "do": "open", "text": "{\"a\":1}" })).unwrap()["kind"], "tree");
        assert_eq!(ask(json!({ "do": "open", "text": "[{\"a\":}]" })).unwrap()["kind"], "tree");
        fs::write(place.0.join("a.xlsx"), b"PK\x03\x04").unwrap();
        assert!(ask(json!({ "do": "open", "path": place.0.join("a.xlsx") })).is_err());
        assert!(ask(json!({ "do": "open", "path": place.0 })).is_err());
    }
}
