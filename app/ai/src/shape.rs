//! 按格式回答：工具给一份 JSON Schema 的一小部分，AI 照着答。各家自己的格式参数不一定有、也不一定守，所以这里都再核对一遍。

use std::{collections::HashMap, sync::{LazyLock, Mutex}};

use serde_json::{Value, json};

use crate::{Answer, Ask, Done, Trouble, Turn};

/// 认得的写法。别的写了也没用，不如早点说。
const KNOWN: [&str; 7] = ["type", "properties", "required", "items", "enum", "description", "additionalProperties"];
const TYPES: [&str; 6] = ["object", "array", "string", "number", "integer", "boolean"];
/// 最多几层，免得一份写坏的格式没完没了。
const DEEP: usize = 12;

/// 格式本身写得对不对。
pub fn check(shape: &Value) -> Done<()> {
    fn look(shape: &Value, at: &str, deep: usize) -> Result<(), String> {
        let Some(all) = shape.as_object().filter(|_| deep < DEEP) else { return Err(at.into()) };
        if let Some(odd) = all.keys().find(|key| !KNOWN.contains(&key.as_str())) {
            return Err(format!("{at}.{odd}"));
        }
        let kind = shape["type"].as_str().unwrap_or_default();
        if !TYPES.contains(&kind) && !shape["enum"].is_array() {
            return Err(format!("{at}.type"));
        }
        for (name, one) in shape["properties"].as_object().into_iter().flatten() {
            look(one, &format!("{at}.{name}"), deep + 1)?;
        }
        for name in shape["required"].as_array().into_iter().flatten() {
            if name.as_str().is_none_or(|name| shape["properties"][name].is_null()) {
                return Err(format!("{at}.required"));
            }
        }
        if kind == "array" { look(&shape["items"], &format!("{at}[]"), deep + 1) } else { Ok(()) }
    }
    look(shape, "shape", 0).map_err(|at| Trouble::new("shape", format!("工具指定的回答格式无效：{at}"), format!("The tool’s answer format is not valid: {at}")))
}

/// 要格式的回答先收着：没核对过的半截 JSON，给了工具也没用。
static SAID: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);
/// 收下了就是 `true`，不用再往外说。
pub fn catch(id: &str, text: &str) -> bool {
    SAID.lock().unwrap().get_mut(id).map(|said| said.push_str(text)).is_some()
}
/// 去用函数了：前面说的是“我先查一下”这类话，不是回答。
pub fn fresh(id: &str) {
    if let Some(said) = SAID.lock().unwrap().get_mut(id) {
        said.clear();
    }
}
pub fn forget(id: &str) {
    SAID.lock().unwrap().remove(id);
}
/// 开问以前。没要格式的什么都不做。
pub fn begin(ask: &mut Ask) -> Done<()> {
    if ask.shape.is_null() {
        return Ok(());
    }
    check(&ask.shape)?;
    ask.system = told(&ask.system, &ask.shape);
    SAID.lock().unwrap().insert(ask.id.clone(), String::new());
    Ok(())
}
/// 答完了。`Err` 里的是还要再问一次：`ask` 已经改好，里面是到现在用掉的。
pub fn settle(ask: &mut Ask, mut answer: Answer, before: Option<Answer>) -> Done<Result<Answer, Answer>> {
    let Some(said) = SAID.lock().unwrap().remove(&ask.id) else { return Ok(Ok(answer)) };
    let second = before.is_some();
    if let Some(before) = before {
        answer.used = [0, 1].map(|n| answer.used[n] + before.used[n]);
        answer.cost = answer.cost.map(|cost| cost + before.cost.unwrap_or_default()).or(before.cost);
    }
    match read(&said, &ask.shape) {
        Ok(value) => {
            (answer.text, answer.data) = (Some(said), value);
            Ok(Ok(answer))
        }
        // 太长被截断的，再问也一样
        Err(_) if second || answer.cut => Err(failed(&ask.link.name)),
        Err(why) => {
            // 不再给函数：重答只改写法，不能把做过的事再做一遍
            ask.tools.clear();
            ask.session.clone_from(&answer.session);
            for (role, text) in [("assistant", said), ("user", again(&why))] {
                ask.turns.push(Turn { role: role.into(), text, images: vec![] });
            }
            SAID.lock().unwrap().insert(ask.id.clone(), String::new());
            Ok(Err(answer))
        }
    }
}

/// 写进要求里的。
pub fn told(system: &str, shape: &Value) -> String {
    let rule = format!("Answer with one JSON value only, no other words and no code fence. It must match this JSON Schema:\n{shape}");
    if system.is_empty() { rule } else { format!("{system}\n\n{rule}") }
}

/// 回答里的 JSON，和它哪里不对。有的会包一层代码框，或者前后多说一句。
pub fn read(said: &str, shape: &Value) -> Result<Value, String> {
    let said = said.trim();
    let inner = said.strip_prefix("```").and_then(|rest| rest.strip_suffix("```")).map_or(said, |rest| rest.strip_prefix("json").unwrap_or(rest).trim());
    let value = serde_json::from_str::<Value>(inner).or_else(|error| {
        let open = inner.find(['{', '[']).ok_or_else(|| error.to_string())?;
        // 只取第一个完整的值，后面说的不管
        serde_json::Deserializer::from_str(&inner[open..]).into_iter::<Value>().next().and_then(Result::ok).ok_or_else(|| error.to_string())
    })?;
    wrong(&value, shape, "$").map_or(Ok(value), Err)
}
fn wrong(value: &Value, shape: &Value, at: &str) -> Option<String> {
    if let Some(all) = shape["enum"].as_array()
        && !all.contains(value)
    {
        return Some(format!("{at} must be one of {}", json!(all)));
    }
    let kind = shape["type"].as_str()?;
    let fits = match kind {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "number" => value.is_number(),
        // 有的把整数写成 3.0
        "integer" => value.is_i64() || value.is_u64() || value.as_f64().is_some_and(|n| n.fract() == 0.0),
        "boolean" => value.is_boolean(),
        _ => true,
    };
    if !fits {
        return Some(format!("{at} must be {kind}"));
    }
    if let Some(name) = shape["required"].as_array().into_iter().flatten().filter_map(Value::as_str).find(|name| value.get(name).is_none()) {
        return Some(format!("{at}.{name} is missing"));
    }
    if let Some(all) = value.as_object() {
        for (name, one) in all {
            match shape["properties"].get(name) {
                Some(inner) => {
                    if let Some(why) = wrong(one, inner, &format!("{at}.{name}")) {
                        return Some(why);
                    }
                }
                None if shape["additionalProperties"] == false => return Some(format!("{at}.{name} is not allowed")),
                None => {}
            }
        }
    }
    value.as_array().into_iter().flatten().enumerate().find_map(|(n, one)| wrong(one, &shape["items"], &format!("{at}[{n}]")))
}
/// 不对时请它重答一次说的话。
pub fn again(why: &str) -> String {
    format!("That did not match the schema: {why}. Answer again with the corrected JSON only.")
}
/// 重答了还是不对。
pub fn failed(name: &str) -> Trouble {
    Trouble::new("shape", format!("{name} 没有按要求的格式回答"), format!("{name} didn’t answer in the format asked for"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn todo() -> Value {
        json!({ "type": "object", "required": ["title"], "additionalProperties": false, "properties": {
            "title": { "type": "string" }, "n": { "type": "integer" }, "how": { "enum": ["a", "b"] }, "tags": { "type": "array", "items": { "type": "string" } },
        } })
    }
    #[test]
    fn refuses_a_shape_it_does_not_know() {
        assert!(check(&todo()).is_ok());
        for (bad, at) in [
            (json!({ "type": "object", "oneOf": [] }), "shape.oneOf"),
            (json!({ "type": "date" }), "shape.type"),
            (json!({ "type": "array" }), "shape[]"),
            (json!({ "type": "object", "required": ["x"] }), "shape.required"),
            (json!("text"), "shape"),
        ] {
            let trouble = check(&bad).unwrap_err();
            assert!(trouble.why == "shape" && trouble.text.ends_with(at), "{trouble}");
        }
        let deep = (0..20).fold(json!({ "type": "string" }), |inner, _| json!({ "type": "array", "items": inner }));
        assert!(check(&deep).is_err());
    }
    #[test]
    fn finds_the_json_in_what_was_said() {
        let good = json!({ "title": "菜", "n": 2 });
        for said in [r#"{"title":"菜","n":2}"#, "```json\n{\"title\":\"菜\",\"n\":2}\n```", "好的：{\"title\":\"菜\",\"n\":2} 就这些"] {
            assert_eq!(read(said, &todo()).unwrap(), good, "{said}");
        }
        assert!(read("没有", &todo()).is_err() && read("{\"title\":", &todo()).is_err());
    }
    #[test]
    fn asks_once_more_then_gives_up() {
        let start = |id: &str| {
            let mut ask = Ask::new(&json!({ "id": id, "shape": todo(), "tools": [{ "name": "x" }], "turns": [{ "role": "user", "text": "a" }] }));
            begin(&mut ask).unwrap();
            ask
        };
        let used = |n| Answer { used: [n, n], ..Answer::default() };
        let mut ask = start("shape-1");
        assert!(catch("shape-1", "{\"title\"") && catch("shape-1", ":1}") && !catch("别的", "x"));
        let Err(first) = settle(&mut ask, used(3), None).unwrap() else { panic!("该再问一次") };
        assert!(ask.tools.is_empty() && ask.turns.len() == 3 && ask.turns[2].text.contains("$.title must be string"));
        catch("shape-1", r#"{"title":"菜"}"#);
        let Ok(done) = settle(&mut ask, used(4), Some(first)).unwrap() else { panic!("该成了") };
        assert_eq!((done.data, done.used), (json!({ "title": "菜" }), [7, 7]));
        let mut ask = start("shape-2");
        let Err(first) = settle(&mut ask, used(1), None).unwrap() else { panic!("该再问一次") };
        assert_eq!(settle(&mut ask, used(1), Some(first)).err().unwrap().why, "shape");
        // 截断的不再问
        let mut ask = start("shape-3");
        assert!(settle(&mut ask, Answer { cut: true, ..Answer::default() }, None).is_err());
        // 没要格式的照旧
        let mut plain = Ask::new(&json!({ "id": "plain" }));
        begin(&mut plain).unwrap();
        assert!(!catch("plain", "x") && settle(&mut plain, used(1), None).unwrap().is_ok());
    }
    #[test]
    fn says_where_it_is_wrong() {
        for (said, why) in [
            (json!({}), "$.title is missing"),
            (json!({ "title": 1 }), "$.title must be string"),
            (json!({ "title": "a", "n": 1.5 }), "$.n must be integer"),
            (json!({ "title": "a", "how": "c" }), "$.how must be one of [\"a\",\"b\"]"),
            (json!({ "title": "a", "tags": ["x", 1] }), "$.tags[1] must be string"),
            (json!({ "title": "a", "more": 1 }), "$.more is not allowed"),
            (json!([]), "$ must be object"),
        ] {
            assert_eq!(read(&said.to_string(), &todo()).unwrap_err(), why);
        }
        assert!(read(r#"{"title":"a","n":3.0}"#, &todo()).is_ok());
    }
}
