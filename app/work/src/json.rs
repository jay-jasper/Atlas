//! 看和改别的软件的 JSON 设置里的一项。别的几项可能有密钥，不给工具看；改的时候别的一个字符都不动。

use std::{fs, path::{Path, PathBuf}};

use serde::Serialize;
use serde_json::{Map, Value, json, ser::PrettyFormatter};
use sha2::{Digest, Sha256};

use crate::{Done, Trouble, Work, backup, files, place::Roots, read::hex};

type Result<T> = std::result::Result<T, Trouble>;

/// 设置文件不会比这大。
const MOST: u64 = 4 << 20;

/// 没有这个文件是空的；连放它的文件夹都没有，就是没装那个软件。
fn text(path: &Path) -> Result<Option<String>> {
    if !path.exists() {
        return if path.parent().is_some_and(Path::exists) { Ok(None) } else { Err(Trouble("gone:".into())) };
    }
    if path.metadata()?.len() > MOST {
        return Err(Trouble(format!("limit:{MOST}")));
    }
    String::from_utf8(fs::read(path)?).map(Some).map_err(|_| Trouble("failed:notText".into()))
}
fn object(text: &str) -> Result<Map<String, Value>> {
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    // 出错的话里不带内容
    serde_json::from_str(text).map_err(|_| Trouble("failed:notJson".into()))
}
fn seen(text: Option<&String>) -> Value {
    text.map_or(Value::Null, |text| json!(hex(Sha256::digest(text))))
}
fn place(data: &Value) -> Result<PathBuf> {
    Roots::of(data).whole(data["path"].as_str().unwrap_or_default())
}

/// `{path, pick}`：最外层的几项，和这一份的指纹。
pub fn look(data: &Value) -> Done {
    let text = text(&place(data)?)?;
    let mut all = object(text.as_deref().unwrap_or_default())?;
    let values: Map<String, Value> = data["pick"].as_array().into_iter().flatten().filter_map(Value::as_str).filter_map(|name| all.remove_entry(name)).collect();
    Ok(json!({ "values": values, "sha256": seen(text.as_ref()) }))
}
/// `{path, at, value?, sha256, try?}`：改 `at` 那一项，没写 `value` 是去掉。`try` 只说会改哪几行。
pub fn set(data: &Value, work: &Work) -> Done {
    let path = place(data)?;
    let old = text(&path)?;
    if data["sha256"] != seen(old.as_ref()) {
        return Err(Trouble("failed:changedFile".into()));
    }
    let at: Vec<&str> = data["at"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let edit = edit(old.as_deref().unwrap_or_default(), &at, data.get("value"))?;
    let mut done = json!({ "minus": edit.minus, "plus": edit.plus });
    if old.as_ref() == Some(&edit.text) {
        return Ok(done);
    }
    let home = Path::new(data["home"].as_str().unwrap_or_default());
    if data["try"] == true {
        if old.is_some() {
            done["backup"] = json!(home.join("backups"));
        }
        return Ok(done);
    }
    if let Some(old) = &old {
        done["backup"] = json!(backup::keep(old, &path.file_name().unwrap_or_default().to_string_lossy(), home)?);
    }
    files::run("files.write", json!({ "path": path, "text": edit.text, "roots": data["roots"] }), work)?;
    Ok(done)
}

/// 一项在哪：`from` 是名字开头，`value` 到 `to` 是值。
struct Member {
    key: String,
    from: usize,
    value: usize,
    to: usize,
}
/// 一个对象里的每一项，和它的 `}` 后面。`at` 是 `{` 的位置，文字要已经能读懂。
fn members(text: &str, at: usize) -> Result<(Vec<Member>, usize)> {
    let bytes = text.as_bytes();
    let blank = |mut i: usize| { while bytes.get(i).is_some_and(u8::is_ascii_whitespace) { i += 1; } i };
    let mut all = vec![];
    let mut i = blank(at + 1);
    while bytes.get(i) == Some(&b'"') {
        let from = i;
        // 名字和值都交给 serde 走一遍，不自己数引号和括号
        let mut words = serde_json::Deserializer::from_str(&text[i..]).into_iter::<Value>();
        let Some(Ok(Value::String(key))) = words.next() else { return Err(Trouble("failed:notJson".into())) };
        let value = blank(blank(i + words.byte_offset()) + 1);
        let mut words = serde_json::Deserializer::from_str(&text[value..]).into_iter::<serde::de::IgnoredAny>();
        let Some(Ok(_)) = words.next() else { return Err(Trouble("failed:notJson".into())) };
        let to = value + words.byte_offset();
        all.push(Member { key, from, value, to });
        i = blank(to);
        if bytes.get(i) == Some(&b',') {
            i = blank(i + 1);
        }
    }
    Ok((all, i + 1))
}

struct Edit {
    text: String,
    /// 给用户看会改哪几行。
    minus: Vec<String>,
    plus: Vec<String>,
}
fn lines(text: &str) -> Vec<String> {
    text.split('\n').map(str::to_owned).collect()
}
/// 写成几行，跟旁边的缩进一样。`None` 是原来全写在一行的。
fn written(value: &Value, indent: Option<&str>) -> Result<String> {
    let Some(indent) = indent else { return Ok(serde_json::to_string(value)?) };
    let mut out = vec![];
    value.serialize(&mut serde_json::Serializer::with_formatter(&mut out, PrettyFormatter::with_indent(if indent.is_empty() { b"  " } else { indent.as_bytes() })))?;
    Ok(String::from_utf8_lossy(&out).replace('\n', &format!("\n{indent}")))
}
fn edit(text: &str, at: &[&str], value: Option<&Value>) -> Result<Edit> {
    object(text)?;
    let same = || Edit { text: text.into(), minus: vec![], plus: vec![] };
    let Some((last, above)) = at.split_last() else { return Err(Trouble("failed:at".into())) };
    let text = if text.trim().is_empty() { "{}\n" } else { text };
    let mut open = text.find('{').unwrap_or_default();
    for name in above {
        let found = members(text, open)?.0.into_iter().find(|one| one.key == *name).filter(|one| text[one.value..].starts_with('{'));
        open = found.ok_or_else(|| Trouble("failed:at".into()))?.value;
    }
    let (all, end) = members(text, open)?;
    let n = all.iter().position(|one| one.key == *last);
    let put = |from: usize, to: usize, new: &str| format!("{}{new}{}", &text[..from], &text[to..]);
    // 这一项前面的空白：换行就是一项一行
    let gap = |from: usize| text[..from].rsplit_once('\n').map(|(_, gap)| gap).filter(|gap| gap.trim().is_empty());
    Ok(match (n, value) {
        (None, None) => same(),
        (Some(n), Some(value)) => {
            let one = &all[n];
            let new = written(value, gap(one.from))?;
            Edit { text: put(one.value, one.to, &new), minus: lines(&text[one.from..one.to]), plus: lines(&format!("{}: {new}", json!(last))) }
        }
        (None, Some(value)) => {
            let first = all.first();
            let space = first.map_or("\n  ", |one| &text[open + 1..one.from]);
            let indent = space.rsplit_once('\n').map(|(_, indent)| indent);
            let added = format!("{}: {}", json!(last), written(value, indent)?);
            let rest = &text[open + 1..];
            let own_line = rest[..rest.len() - rest.trim_start().len()].contains('\n');
            let after = if first.is_some() { "," } else if space.contains('\n') && !own_line { "\n" } else { "" };
            let new = format!("{space}{added}{after}");
            Edit { text: put(open + 1, open + 1, &new), minus: vec![], plus: lines(&format!("{}{added}{}", indent.unwrap_or_default(), if first.is_some() { "," } else { "" })) }
        }
        (Some(n), None) => {
            let one = &all[n];
            let left = if let Some(after) = all.get(n + 1) { put(one.from, after.from, "") } else if n > 0 { put(all[n - 1].to, one.to, "") } else { put(open, end, "{}") };
            Edit { text: left, minus: lines(&text[one.from..one.to]), plus: vec![] }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    fn on(text: &str) -> Edit {
        edit(text, &["statusLine"], Some(&json!({ "type": "command", "command": "x '$HOME'" }))).unwrap()
    }
    fn off(text: &str) -> String {
        edit(text, &["statusLine"], None).unwrap().text
    }
    #[test]
    fn added_then_removed_leaves_every_letter_as_it_was() {
        for text in [
            "{\n  \"model\": \"x\",\n  \"env\": { \"A\": \"}, \\\"statusLine\\\": {\" },\n  \"list\": [1, [2], {\"a\": \"]\"}],\n  \"n\": -1.5e3,\n  \"ok\": true\n}\n",
            "{\n\t\"model\": \"中文\"\n}", "{\"model\":\"x\",\"a\":[1,2]}", "{ \"a\": null }\n", "{}", "{}\n",
        ] {
            let made = on(text);
            assert_eq!(object(&made.text).unwrap()["statusLine"]["type"], "command", "{}", made.text);
            assert_eq!(off(&made.text), text);
            // 只多出来几行，别的一个字符都不动
            assert!(made.minus.is_empty() && !made.plus.is_empty());
        }
        assert_eq!(off(&on("").text), "{}\n");
        let text = "{\n  \"model\": \"x\",\n  \"list\": [1,   2]\n}\n";
        let made = on(text);
        let left: Vec<&str> = made.text.split('\n').filter(|line| !made.plus.iter().any(|one| one == line)).collect();
        assert_eq!(left.join("\n"), text);
        assert_eq!(made.plus[0], "  \"statusLine\": {");
    }
    #[test]
    fn changes_one_value_deep_inside() {
        let text = "{\n  \"statusLine\": {\n    \"type\": \"command\",\n    \"padding\":   2,\n    \"command\":  \"a \\\"b\\\"\",\n    \"refreshInterval\": 5\n  },\n  \"z\": 1\n}\n";
        let made = edit(text, &["statusLine", "command"], Some(&json!("新的"))).unwrap();
        assert_eq!(made.text, text.replace("\"a \\\"b\\\"\"", "\"新的\""));
        assert_eq!((made.minus, made.plus), (vec!["\"command\":  \"a \\\"b\\\"\"".to_owned()], vec!["\"command\": \"新的\"".to_owned()]));
        assert_eq!(edit(&made.text, &["statusLine", "command"], Some(&json!("a \"b\""))).unwrap().text, text);
        assert!(edit(text, &["z", "a"], Some(&json!(1))).is_err() && edit(text, &["no", "a"], None).is_err());
    }
    #[test]
    fn removing_takes_only_that_one() {
        assert_eq!(off(r#"{"a":1,"statusLine":{},"b":2}"#), r#"{"a":1,"b":2}"#);
        assert_eq!(off("{\n  \"a\": 1,\n  \"statusLine\": {}\n}"), "{\n  \"a\": 1\n}");
        assert_eq!(off(r#"{"a":1}"#), r#"{"a":1}"#);
        for bad in ["{ bad", "[]", "{\"a\":1} // 说明"] {
            assert_eq!(edit(bad, &["a"], None).err(), Some(Trouble("failed:notJson".into())), "{bad}");
        }
    }
    #[test]
    fn a_file_is_backed_up_and_other_values_stay_private() {
        let (_keep, base) = scratch("work-json");
        let path = base.join("settings.json");
        let ask = |more: Value| {
            let mut data = json!({ "path": path, "roots": [base], "home": base.join("home"), "pick": ["statusLine"], "at": ["statusLine"] });
            data.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            data
        };
        // 还没有这个文件
        let none = look(&ask(json!({}))).unwrap();
        assert_eq!(none, json!({ "values": {}, "sha256": null }));
        set(&ask(json!({ "value": 1, "sha256": null })), &idle()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\n  \"statusLine\": 1\n}\n");
        let own = "{\n  \"env\": { \"KEY\": \"not-a-real-one\" }\n}\n";
        fs::write(&path, own).unwrap();
        let now = look(&ask(json!({}))).unwrap();
        assert!(!now.to_string().contains("not-a-real-one"));
        // 只是看看，不写
        let tried = set(&ask(json!({ "value": "x", "sha256": now["sha256"], "try": true })), &idle()).unwrap();
        assert_eq!((&tried["plus"], fs::read_to_string(&path).unwrap()), (&json!(["  \"statusLine\": \"x\","]), own.to_owned()));
        let done = set(&ask(json!({ "value": "x", "sha256": now["sha256"] })), &idle()).unwrap();
        assert_eq!(fs::read_to_string(done["backup"].as_str().unwrap()).unwrap(), own);
        // 看过以后别人改过，就不写
        assert_eq!(set(&ask(json!({ "sha256": now["sha256"] })), &idle()), Err(Trouble("failed:changedFile".into())));
        let again = look(&ask(json!({}))).unwrap();
        set(&ask(json!({ "sha256": again["sha256"] })), &idle()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), own);
        assert_eq!(look(&json!({ "path": base.join("no/a.json"), "roots": [base] })), Err(Trouble("gone:".into())));
    }
}
