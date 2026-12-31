//! 几个工具都要管同一个键、同一个鼠标键时，先登记的有效。后来的那一条去掉，告诉它是谁占着。
//! 每个工具在自己的能力程序里听键盘，互相看不见，所以由这里记着。

use std::sync::{Mutex, MutexGuard};

use serde_json::{Value, json};

/// 在哪些应用里。
#[derive(Clone, Debug, PartialEq)]
enum Apps {
    Only(Vec<String>),
    Not(Vec<String>),
}
impl Apps {
    fn of(given: &Value) -> Apps {
        let list = |value: &Value| value.as_array().map(|all| all.iter().filter_map(Value::as_str).map(str::to_owned).collect::<Vec<_>>());
        list(&given["only"]).map_or_else(|| Apps::Not(list(&given["not"]).unwrap_or_default()), Apps::Only)
    }
    /// 有没有一个应用是两边都管的。
    fn meets(&self, other: &Apps) -> bool {
        match (self, other) {
            (Apps::Only(a), Apps::Only(b)) => a.iter().any(|app| b.contains(app)),
            (Apps::Only(a), Apps::Not(b)) | (Apps::Not(b), Apps::Only(a)) => a.iter().any(|app| !b.contains(app)),
            _ => true,
        }
    }
}
/// `id` 是工具认得的编号，`what` 是占了什么。
#[derive(Clone, Debug, PartialEq)]
struct Claim {
    id: String,
    what: String,
    apps: Apps,
}
struct Held {
    tool: String,
    own: String,
    call: String,
    all: Vec<Claim>,
}
static HELD: Mutex<Vec<Held>> = Mutex::new(Vec::new());
fn held() -> MutexGuard<'static, Vec<Held>> {
    HELD.lock().unwrap_or_else(|e| e.into_inner())
}
/// 要分先后的函数。
fn counts(call: &str) -> bool {
    ["input.rules", "input.keyboard", "input.mouse"].contains(&call)
}

/// 键码和修饰键，字母在哪个位置按美式键盘算：两边写法不同也比得出来。
fn combo(keys: &Value) -> String {
    format!("key {} {}", keys["key"], keys["flags"].as_u64().unwrap_or_default())
}
fn claims(call: &str, data: &Value) -> Vec<Claim> {
    let everywhere = || Apps::Not(vec![]);
    let one = |id: &str, what: String, apps: Apps| Claim { id: id.to_owned(), what, apps };
    let mut all = vec![];
    match call {
        "input.rules" => for rule in data["rules"].as_array().into_iter().flatten() {
            let (id, when) = (rule["id"].as_str().unwrap_or_default(), &rule["when"]);
            let what = if when["keys"].is_object() {
                combo(&when["keys"])
            } else if let Some(name) = when["tap"].as_str() {
                format!("tap {name}")
            } else if let Some(name) = when["hold"].as_str() {
                format!("hold {name}")
            } else {
                format!("button {}", when["button"])
            };
            all.push(one(id, what, Apps::of(&when["apps"])));
        },
        "input.keyboard" => {
            if data["caps"].is_object() {
                all.push(one("caps", "caps".into(), everywhere()));
            }
            let finder = || Apps::Only(vec!["com.apple.finder".into()]);
            if data["finder"]["cut"] == true {
                all.extend([7, 9].map(|key| one("cut", format!("key {key} {}", 1 << 20), finder())));
            }
            if data["finder"]["rename"] == true {
                all.push(one("rename", "key 120 0".into(), finder()));
            }
        }
        _ => {
            let list = |of: &Value| Apps::of(&json!({ "not": of["skip"] }));
            for (number, _) in data["buttons"].as_object().into_iter().flatten().filter(|(_, does)| *does != "none") {
                all.push(one(number, format!("button {number}"), list(data)));
            }
            if data["wheel"].is_object() {
                all.push(one("wheel", "wheel".into(), list(&data["wheel"])));
            }
            if data["straight"] == true || data["speeds"].as_object().is_some_and(|all| !all.is_empty()) {
                all.push(one("pointer", "pointer".into(), everywhere()));
            }
        }
    }
    all
}
/// 去掉这一条。
fn drop_one(call: &str, data: &mut Value, id: &str) {
    match (call, id) {
        ("input.rules", _) => _ = data["rules"].as_array_mut().map(|all| all.retain(|rule| rule["id"] != id)),
        ("input.keyboard", "caps") => data["caps"] = Value::Null,
        ("input.keyboard", _) => data["finder"][id] = json!(false),
        (_, "wheel") => data["wheel"] = Value::Null,
        (_, "pointer") => (data["straight"], data["speeds"]) = (json!(false), json!({})),
        _ => data["buttons"][id] = json!("none"),
    }
}

/// 登记。占着的从 `data` 里去掉，返回去掉了哪几条、各是哪个工具占着：`(编号, 工具)`。
/// 同一件事再来一次是换设置，照新的算。
pub fn take(tool: &str, own: &str, call: &str, data: &mut Value) -> Vec<(String, String)> {
    if !counts(call) {
        return vec![];
    }
    let mut now = held();
    let mut mine = claims(call, data);
    let mut lost: Vec<(String, String)> = vec![];
    for claim in &mine {
        let taken = now.iter().filter(|one| !(one.tool == tool && one.own == own)).find(|one| one.all.iter().any(|other| other.what == claim.what && other.apps.meets(&claim.apps)));
        if let Some(by) = taken && !lost.iter().any(|(id, _)| *id == claim.id) {
            lost.push((claim.id.clone(), by.tool.clone()));
        }
    }
    for (id, _) in &lost {
        drop_one(call, data, id);
        mine.retain(|claim| claim.id != *id);
    }
    match now.iter_mut().find(|one| one.tool == tool && one.own == own) {
        Some(one) => one.all = mine,
        None => now.push(Held { tool: tool.into(), own: own.into(), call: call.into(), all: mine }),
    }
    lost
}
/// 正开着的那件换设置时，再比一次。
pub fn again(tool: &str, own: &str, data: &mut Value) -> Vec<(String, String)> {
    let call = held().iter().find(|one| one.tool == tool && one.own == own).map(|one| one.call.clone());
    call.map(|call| take(tool, own, &call, data)).unwrap_or_default()
}
/// 这一件不做了。返回它是不是登记过。
pub fn drop(tool: &str, own: &str) -> bool {
    let mut now = held();
    let before = now.len();
    now.retain(|one| one.tool != tool || one.own != own);
    now.len() < before
}
pub fn forget(tool: &str) {
    held().retain(|one| one.tool != tool);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(id: &str, key: u32, apps: Value) -> Value {
        json!({ "id": id, "when": { "keys": { "key": key, "flags": 1 << 20 }, "apps": apps }, "then": { "tell": true } })
    }
    fn left(data: &Value) -> Vec<&str> {
        data["rules"].as_array().unwrap().iter().filter_map(|rule| rule["id"].as_str()).collect()
    }

    #[test]
    fn the_first_one_keeps_the_key() {
        let mut first = json!({ "rules": [rule("a", 200, json!(null)), rule("b", 201, json!({ "only": ["x"] }))] });
        assert!(take("one.keys", "1", "input.rules", &mut first).is_empty());
        let mut second = json!({ "rules": [rule("p", 200, json!({ "only": ["y"] })), rule("q", 201, json!({ "only": ["y"] })), rule("r", 201, json!({ "not": ["y"] })), rule("s", 202, json!(null))] });
        let by = |id: &str| (id.to_owned(), "one.keys".to_owned());
        assert_eq!(take("two.keys", "1", "input.rules", &mut second), [by("p"), by("r")], "不在同一个应用里的不算");
        assert_eq!(left(&second), ["q", "s"]);
        // 先来的走了，再登记就有了
        assert!(drop("one.keys", "1") && !drop("one.keys", "1"));
        let mut third = json!({ "rules": [rule("p", 200, json!(null))] });
        assert!(take("two.keys", "2", "input.rules", &mut third).is_empty());
        forget("two.keys");
        assert!(held().iter().all(|one| one.tool != "two.keys"));
    }

    #[test]
    fn changing_settings_is_compared_again() {
        let mut mouse = json!({ "buttons": { "31": "none", "30": "back" }, "wheel": { "skip": ["x"] }, "speeds": { "1:2": 2.0 } });
        assert!(take("one.mouse", "1", "input.mouse", &mut mouse).is_empty());
        let mut other = json!({ "buttons": { "30": "tell", "31": "tell" }, "wheel": {}, "straight": true, "speeds": {} });
        assert_eq!(take("two.mouse", "1", "input.mouse", &mut other).into_iter().map(|(id, _)| id).collect::<Vec<_>>(), ["30", "wheel", "pointer"]);
        assert_eq!(other, json!({ "buttons": { "30": "none", "31": "tell" }, "wheel": null, "straight": false, "speeds": {} }));
        // 自己的不跟自己抢；换设置时后要的也分先后
        let mut next = json!({ "buttons": { "30": "back", "31": "forward" }, "wheel": null });
        assert_eq!(again("one.mouse", "1", &mut next), [("31".to_owned(), "two.mouse".to_owned())]);
        assert_eq!(next["buttons"], json!({ "30": "back", "31": "none" }));
        assert!(again("one.mouse", "没有", &mut json!({})).is_empty());
        forget("one.mouse");
        forget("two.mouse");
    }

    #[test]
    fn finder_keys_only_count_in_finder() {
        let mut board = json!({ "caps": { "tap": "esc" }, "finder": { "cut": true, "rename": true } });
        assert!(take("one.board", "1", "input.keyboard", &mut board).is_empty());
        let mut rules = json!({ "rules": [{ "id": "x", "when": { "keys": { "key": 7, "flags": 1 << 20 }, "apps": { "not": ["com.apple.finder"] } } }, { "id": "f2", "when": { "keys": { "key": 120, "flags": 0 } } }] });
        assert_eq!(take("two.board", "1", "input.rules", &mut rules), [("f2".to_owned(), "one.board".to_owned())]);
        let mut second = json!({ "caps": {}, "finder": { "cut": true } });
        assert_eq!(take("two.board", "2", "input.keyboard", &mut second).len(), 2);
        assert_eq!(second, json!({ "caps": null, "finder": { "cut": false } }));
        forget("one.board");
        forget("two.board");
    }
}
