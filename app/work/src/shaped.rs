//! 读成现成的数据：JSON、TOML，和 Markdown 开头用 `---` 夹着的那段 YAML。带密钥的设置文件见 `masked.rs`。

use serde_json::{Value, json};

use crate::{Done, Trouble, masked, read};

fn broken(line: usize) -> Trouble {
    Trouble(format!("failed:line {}", line.max(1)))
}
fn line_at(text: &str, at: usize) -> usize {
    text.as_bytes()[..at.min(text.len())].iter().filter(|byte| **byte == b'\n').count() + 1
}

/// 文件头那一段。没有是 `None`；有开头没结尾是 `Err`。
fn header(text: &str) -> Result<Option<&str>, ()> {
    let mut lines = text.split_inclusive('\n');
    let Some(first) = lines.next().filter(|line| line.trim_end() == "---") else { return Ok(None) };
    let mut end = first.len();
    for line in lines {
        // 只有单独一行才是结尾，值里带的不算
        if line.trim_end() == "---" {
            return Ok(Some(&text[first.len()..end]));
        }
        end += line.len();
    }
    Err(())
}

/// 归不归这里读。
pub fn mine(data: &Value) -> bool {
    data["mask"] == true || ["json", "toml", "header"].iter().any(|kind| data["as"] == *kind)
}
pub fn read(mut data: Value) -> Done {
    if data["mask"] == true {
        return masked::read(&data);
    }
    let kind = data["as"].take();
    let mut found = read::read(data)?;
    let text = found["text"].as_str().unwrap_or_default();
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let value = match kind.as_str() {
        _ if kind != "header" && text.trim().is_empty() => Value::Null,
        Some("json") => serde_json::from_str(text).map_err(|error| broken(error.line()))?,
        Some("toml") => toml::from_str(text).map_err(|error| broken(error.span().map_or(1, |at| line_at(text, at.start))))?,
        // 文件头写坏了，正文照样有用：说是第几行，不当成没读成
        _ => match header(text) {
            Ok(None) => json!({ "fields": null }),
            Err(()) => json!({ "fields": null, "wrong": 1 }),
            Ok(Some(yaml)) => match serde_saphyr::from_str::<Value>(yaml) {
                Ok(fields) if fields.is_object() || fields.is_null() => json!({ "fields": fields }),
                Ok(_) => json!({ "fields": null, "wrong": 2 }),
                Err(error) => json!({ "fields": null, "wrong": error.location().map_or(1, |at| at.line() as usize) + 1 }),
            },
        },
    };
    if kind != "header" {
        return Ok(json!({ "data": value }));
    }
    found["data"] = value;
    Ok(found)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::tests::scratch;

    #[test]
    fn reads_the_header() {
        let (_keep, base) = scratch("work-shaped");
        let get = |kind: &str, text: &str| {
            fs::write(base.join("a"), text).unwrap();
            read(json!({ "roots": [base], "path": base.join("a"), "as": kind }))
        };
        let head = |text: &str| get("header", text).unwrap()["data"].take();
        assert_eq!(head("---\nname: a\ndescription: \"x --- y\"\n---\n正文"), json!({ "fields": { "name": "a", "description": "x --- y" } }));
        // Windows 的换行
        assert_eq!(head("---\r\nname: a\r\ndescription: b\r\n---\r\n正文")["fields"]["description"], "b");
        // 没有结尾、没有文件头、写错了
        assert_eq!(head("---\nname: a\n正文"), json!({ "fields": null, "wrong": 1 }));
        assert_eq!(head("# 标题\n正文"), json!({ "fields": null }));
        assert!(head("---\nname: a\ndescription: [b\n---\n正文")["wrong"].as_u64().unwrap() > 1);
        assert_eq!(get("json", "{\"a\": 1}").unwrap(), json!({ "data": { "a": 1 } }));
        assert_eq!(get("toml", "[a]\nb = 1").unwrap(), json!({ "data": { "a": { "b": 1 } } }));
        assert_eq!(get("json", "{\n\"a\" 1}"), Err(Trouble("failed:line 2".into())));
        assert_eq!(get("toml", "a = 1\nb = ="), Err(Trouble("failed:line 2".into())));
    }
}
