//! 复制和导出：挑出来的行和列写成别的格式。数字照抄原文，不经过小数。

use std::io::{self, Write};

use serde::Deserialize;
use serde_json::Value;

use crate::read::{From, Table};

#[derive(Clone, Copy, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    /// 逗号隔开；`excel` 开头多一个记号，Excel 才不会把中文读成乱码。
    Csv,
    Excel,
    Tsv,
    Json,
    Markdown,
}
impl Format {
    pub fn end(self) -> &'static str {
        match self {
            Self::Csv | Self::Excel => "csv",
            Self::Tsv => "tsv",
            Self::Json => "json",
            Self::Markdown => "md",
        }
    }
}
/// 表格文件里的一列写成 JSON 时是什么。整列都是才算，免得同一列一会儿是数一会儿是字。
#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Text,
    Number,
    Truth,
}
/// JSON 里能原样写的数。超过 15 位的别的程序读进去会变，当文字；`007` 本来就不是数。
fn is_number(text: &str) -> bool {
    text.starts_with(|c: char| c == '-' || c.is_ascii_digit()) && text.bytes().filter(u8::is_ascii_digit).count() <= 15 && serde_json::from_str::<f64>(text).is_ok()
}
fn kind_of(table: &Table, column: usize) -> Kind {
    let all = |fits: &dyn Fn(&str) -> bool| {
        let mut some = false;
        (0..table.rows()).all(|row| { let text = table.shown(row, column); text.is_empty() || { some = true; fits(&text) } }) && some
    };
    if all(&is_number) { Kind::Number } else if all(&|text| text == "true" || text == "false") { Kind::Truth } else { Kind::Text }
}
/// 整列都是数，界面里靠右。
pub fn is_numeric(table: &Table, column: usize) -> bool {
    let mut some = false;
    (0..table.rows()).all(|row| table.is_empty(row, column) || { some = true; crate::view::number(&table.shown(row, column)).is_some() && !(table.json && table.raw(row, column).is_some_and(|raw| raw.starts_with('"'))) }) && some
}

fn cell(to: &mut impl Write, text: &str, by: char) -> io::Result<()> {
    if text.contains([by, '"', '\n', '\r']) || text.starts_with(' ') || text.ends_with(' ') { write!(to, "\"{}\"", text.replace('"', "\"\"")) } else { to.write_all(text.as_bytes()) }
}
fn quoted(text: &str) -> String {
    Value::from(text).to_string()
}
/// `head` 是第一行写不写标题，只对表格格式有用。
pub fn write(to: &mut impl Write, table: &Table, rows: &[u32], columns: &[usize], format: Format, head: bool) -> io::Result<()> {
    match format {
        Format::Csv | Format::Excel | Format::Tsv => {
            let by = if format == Format::Tsv { '\t' } else { ',' };
            if format == Format::Excel {
                to.write_all("\u{feff}".as_bytes())?;
            }
            let line = |to: &mut dyn Write, all: &mut dyn Iterator<Item = std::borrow::Cow<str>>, first: bool| -> io::Result<()> {
                let mut to = to;
                if !first {
                    to.write_all(b"\n")?;
                }
                for (n, text) in all.enumerate() {
                    if n > 0 {
                        write!(to, "{by}")?;
                    }
                    cell(&mut to, &text, by)?;
                }
                Ok(())
            };
            if head {
                line(to, &mut columns.iter().map(|&column| table.columns[column].as_str().into()), true)?;
            }
            for (n, &row) in rows.iter().enumerate() {
                line(to, &mut columns.iter().map(|&column| if table.is_empty(row as usize, column) && table.raw(row as usize, column) == Some("null") && table.json { "".into() } else { table.shown(row as usize, column) }), n == 0 && !head)?;
            }
        }
        Format::Markdown => {
            let safe = |text: &str| text.replace('\\', "\\\\").replace('|', "\\|").replace("\r\n", "<br>").replace('\n', "<br>");
            let line = |all: Vec<String>| format!("| {} |", all.join(" | "));
            writeln!(to, "{}", line(columns.iter().map(|&column| safe(&table.columns[column])).collect()))?;
            write!(to, "{}", line(vec!["---".into(); columns.len()]))?;
            for &row in rows {
                write!(to, "\n{}", line(columns.iter().map(|&column| safe(&table.shown(row as usize, column))).collect()))?;
            }
        }
        Format::Json => {
            let whole = table.json && (columns.len() == table.columns.len() || columns.iter().all(|&column| *table.from(column) == From::Whole));
            let list = !whole && columns.iter().all(|&column| matches!(table.from(column), From::Index(_)));
            let kinds: Vec<Kind> = columns.iter().map(|&column| if table.json { Kind::Text } else { kind_of(table, column) }).collect();
            to.write_all(b"[")?;
            for (n, &row) in rows.iter().enumerate() {
                let row = row as usize;
                to.write_all(if n > 0 { b",\n  " } else { b"\n  " })?;
                if whole {
                    to.write_all(table.line(row).as_bytes())?;
                    continue;
                }
                to.write_all(if list { b"[" } else { b"{" })?;
                let mut first = true;
                for (&column, kind) in columns.iter().zip(&kinds) {
                    let raw = table.raw(row, column);
                    if table.json && raw.is_none() && !list {
                        continue;
                    }
                    if !std::mem::take(&mut first) {
                        to.write_all(b", ")?;
                    }
                    if !list {
                        write!(to, "{}: ", quoted(&table.columns[column]))?;
                    }
                    let text = table.shown(row, column);
                    match (raw, kind) {
                        (Some(raw), _) if table.json => to.write_all(raw.as_bytes())?,
                        (None, _) if table.json => to.write_all(b"null")?,
                        (_, Kind::Text) => to.write_all(quoted(&text).as_bytes())?,
                        _ if text.is_empty() => to.write_all(b"null")?,
                        _ => to.write_all(text.as_bytes())?,
                    }
                }
                to.write_all(if list { b"]" } else { b"}" })?;
            }
            to.write_all(b"\n]")?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read::{How, csv, json};

    fn made(table: &Table, columns: &[usize], format: Format) -> String {
        let mut out = vec![];
        write(&mut out, table, &(0..table.rows() as u32).collect::<Vec<_>>(), columns, format, true).unwrap();
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn csv_to_json_keeps_ids() {
        let table = csv("id,卡号,编号,好\n1,6222021234567890123,007,true\n2.50,6222021234567890124,010,\n".into(), "UTF-8", &How::default(), false).unwrap();
        let out = made(&table, &[0, 1, 2, 3], Format::Json);
        assert_eq!(out, "[\n  {\"id\": 1, \"卡号\": \"6222021234567890123\", \"编号\": \"007\", \"好\": true},\n  {\"id\": 2.50, \"卡号\": \"6222021234567890124\", \"编号\": \"010\", \"好\": null}\n]");
        assert!(serde_json::from_str::<Value>(&out).is_ok());
        assert_eq!([is_numeric(&table, 0), is_numeric(&table, 3)], [true, false]);
    }
    #[test]
    fn json_to_csv_and_back() {
        let text = r#"[{"id":12345678901234567890,"s":"a,\"b\"\nc","o":{"x":1}},{"id":2,"s":null}]"#;
        let table = json(text.into(), "UTF-8").unwrap().ok().unwrap();
        assert_eq!(made(&table, &[0, 1, 2], Format::Csv), "id,s,o\n12345678901234567890,\"a,\"\"b\"\"\nc\",\"{\"\"x\"\":1}\"\n2,,");
        assert!(made(&table, &[0], Format::Excel).starts_with("\u{feff}id\n"));
        assert_eq!(made(&table, &[0, 1, 2], Format::Json), "[\n  {\"id\":12345678901234567890,\"s\":\"a,\\\"b\\\"\\nc\",\"o\":{\"x\":1}},\n  {\"id\":2,\"s\":null}\n]");
        assert_eq!(made(&table, &[0, 2], Format::Json), "[\n  {\"id\": 12345678901234567890, \"o\": {\"x\":1}},\n  {\"id\": 2}\n]");
        assert_eq!(made(&table, &[1], Format::Markdown), "| s |\n| --- |\n| a,\"b\"<br>c |\n| null |");
        let lists = json("[[1,2],[3]]".into(), "UTF-8").unwrap().ok().unwrap();
        assert_eq!(made(&lists, &[1], Format::Json), "[\n  [2],\n  [null]\n]");
    }
}
