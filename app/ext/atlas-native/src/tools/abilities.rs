//! 能力：工具在清单里声明、有参数也有返回的事。外面的 AI 和“连着做”都从这里用。
//! 这里只管写得对不对、参数合不合、准不准；去做的是工具自己。

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::{
    manifest::{Problem, SYSTEMS, Text, is_name, problem},
    package::fingerprint,
};

/// 一个工具最多几项：AI 看到的越多越容易选错。
pub const MOST: usize = 12;
const MOST_FIELDS: usize = 12;
const LONGEST_DESCRIBE: usize = 600;
/// 有的 AI 应用只收这么长的名字，前面还要加上服务的名字。
const LONGEST_NAME: usize = 48;
const LONGEST_TEXT: usize = 100_000;
const MOST_ITEMS: usize = 100;

/// 做了会怎样。没有默认值：不写就装不上。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    /// 只看。
    Read,
    /// 只新增。
    Add,
    /// 改或者删。
    Change,
    /// 会离开这台电脑。
    Send,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Text,
    Number,
    Switch,
    Choice,
    File,
    Files,
    List,
}

/// 一个参数。没写 `default`、也没写 `optional` 的必须给。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Field {
    #[serde(rename = "type")]
    pub kind: Kind,
    #[serde(default)]
    pub describe: String,
    /// 小窗里给用户看的名字；没写就写参数自己的。
    #[serde(default)]
    pub title: Text,
    #[serde(default)]
    pub optional: bool,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub default: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ability {
    pub id: String,
    /// 给用户看。
    pub title: Text,
    /// 给 AI 看，用英文。
    pub describe: String,
    pub effect: Effect,
    /// 会返回用户的私人内容。
    #[serde(default)]
    pub private: bool,
    /// 要问用户时，工具说得出“是哪一件”，例如把编号换成标题。
    #[serde(default)]
    pub labels: bool,
    #[serde(default)]
    pub input: BTreeMap<String, Field>,
    /// 返回什么，给作者和“连着做”看。
    #[serde(default)]
    pub output: BTreeMap<String, Value>,
    #[serde(default)]
    pub platforms: Vec<String>,
}

/// 参数的名字：字母开头，字母、数字和下划线。
fn is_key(name: &str) -> bool {
    name.len() <= 40 && name.starts_with(|c: char| c.is_ascii_alphabetic()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// 清单里写的对不对。报第一处写错的。
pub fn check(tool: &str, all: &[Ability]) -> Result<(), Problem> {
    if all.len() > MOST {
        return problem("manifest.abilities", MOST.to_string());
    }
    let mut seen = HashSet::new();
    for one in all {
        let words = !one.title.is_empty() && !one.describe.trim().is_empty() && one.describe.chars().count() <= LONGEST_DESCRIBE;
        let named = is_name(&one.id) && seen.insert(&one.id) && name(tool, &one.id).len() <= LONGEST_NAME;
        let known = one.platforms.iter().all(|system| SYSTEMS.contains(&system.as_str()));
        if !words || !named || !known || one.input.len() > MOST_FIELDS {
            return problem("manifest.ability", one.id.clone());
        }
        for (key, field) in &one.input {
            let choice = (field.kind == Kind::Choice) != field.options.is_empty();
            let range = field.min.zip(field.max).is_none_or(|(min, max)| min <= max);
            // 默认的文件不收：文件只能由用户或 AI 这一次指明
            let default = field.default.is_null() || !matches!(field.kind, Kind::File | Kind::Files) && fits(field, &field.default);
            if !is_key(key) || !choice || !range || !default {
                return problem("manifest.ability", format!("{}: {key}", one.id));
            }
        }
    }
    Ok(())
}

/// 交给 AI 的名字，带着工具名。官方的不带 `atlas`。
pub fn name(tool: &str, ability: &str) -> String {
    let tool = tool.strip_prefix("atlas.").unwrap_or(tool);
    format!("{tool}_{ability}").replace(['.', '-'], "_")
}

/// 参数写成 JSON Schema。
pub fn schema(one: &Ability) -> Value {
    let field = |field: &Field| {
        let mut out = match field.kind {
            Kind::Text => json!({ "type": "string" }),
            Kind::Number => json!({ "type": "number" }),
            Kind::Switch => json!({ "type": "boolean" }),
            Kind::Choice => json!({ "type": "string", "enum": field.options }),
            Kind::File => json!({ "type": "string" }),
            Kind::Files | Kind::List => json!({ "type": "array", "items": { "type": "string" }, "maxItems": MOST_ITEMS }),
        };
        let path = matches!(field.kind, Kind::File | Kind::Files).then_some("Absolute path.");
        let describe = [field.describe.as_str(), path.unwrap_or_default()].join(" ");
        if !describe.trim().is_empty() {
            out["description"] = json!(describe.trim());
        }
        for (key, value) in [("minimum", field.min), ("maximum", field.max)] {
            if let Some(value) = value.filter(|_| field.kind == Kind::Number) {
                out[key] = json!(value);
            }
        }
        if !field.default.is_null() {
            out["default"] = field.default.clone();
        }
        out
    };
    let fields: Map<_, _> = one.input.iter().map(|(key, one)| (key.clone(), field(one))).collect();
    let required: Vec<_> = one.input.iter().filter(|(_, one)| needed(one)).map(|(key, _)| key).collect();
    json!({ "type": "object", "properties": fields, "required": required, "additionalProperties": false })
}

fn needed(field: &Field) -> bool {
    !field.optional && field.default.is_null()
}

fn fits(field: &Field, value: &Value) -> bool {
    let text = |value: &Value| value.as_str().is_some_and(|text| text.len() <= LONGEST_TEXT);
    let path = |value: &Value| value.as_str().is_some_and(|path| path.len() <= 4096 && !path.contains('\0') && super::scopes::full(path).is_absolute());
    let each = |one: &dyn Fn(&Value) -> bool| value.as_array().is_some_and(|all| all.len() <= MOST_ITEMS && all.iter().all(one));
    match field.kind {
        Kind::Text => text(value),
        Kind::Number => value.as_f64().is_some_and(|n| field.min.is_none_or(|min| n >= min) && field.max.is_none_or(|max| n <= max)),
        Kind::Switch => value.is_boolean(),
        Kind::Choice => value.as_str().is_some_and(|one| field.options.iter().any(|own| own == one)),
        Kind::File => path(value),
        Kind::Files => each(&path),
        Kind::List => each(&text),
    }
}

/// 照清单查一遍参数，补上默认的。错的说清是哪一个，AI 好改。
pub fn fit(one: &Ability, given: &Value) -> Result<Map<String, Value>, String> {
    let empty = Map::new();
    let given = match given {
        Value::Null => &empty,
        Value::Object(given) => given,
        _ => return Err("input must be an object".into()),
    };
    if let Some(key) = given.keys().find(|key| !one.input.contains_key(*key)) {
        return Err(format!("unknown input: {key}"));
    }
    let mut out = Map::new();
    for (key, field) in &one.input {
        match given.get(key).filter(|value| !value.is_null()) {
            Some(value) if fits(field, value) => _ = out.insert(key.clone(), value.clone()),
            Some(_) => return Err(format!("invalid input: {key}")),
            None if needed(field) => return Err(format!("missing input: {key}")),
            None if !field.default.is_null() => _ = out.insert(key.clone(), field.default.clone()),
            None => {}
        }
    }
    Ok(out)
}

/// 参数里提到的每个文件，换成 `f` 给的写法。
pub fn each_file(one: &Ability, input: &mut Map<String, Value>, mut f: impl FnMut(&str) -> Result<String, String>) -> Result<(), String> {
    for (key, _) in one.input.iter().filter(|(_, field)| matches!(field.kind, Kind::File | Kind::Files)) {
        let all = match input.get_mut(key) {
            Some(Value::Array(all)) => all.iter_mut().collect(),
            Some(one) => vec![one],
            None => vec![],
        };
        for path in all {
            *path = json!(f(path.as_str().unwrap_or_default())?);
        }
    }
    Ok(())
}

/// 用户看过、答应的是哪一版。说明、参数、效果变了就不一样，要重新打开。
pub fn print(one: &Ability) -> String {
    let input: Vec<_> = one.input.iter().map(|(key, field)| json!([key, Field { title: Text::default(), ..field.clone() }])).collect();
    fingerprint(json!([one.describe, one.effect, one.private, input]).to_string().as_bytes())
}

/// 用户给一个 AI 打开的一项。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Switch {
    pub print: String,
    /// 用户选过“以后不问”。
    #[serde(default)]
    pub quiet: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// 没打开。
    Off,
    /// 打开以后工具改过它。
    Changed,
    Go,
    /// 要问；`true` 是可以选“以后不问”。
    Ask(bool),
}

/// 这一次准不准。
pub fn verdict(one: &Ability, switch: Option<&Switch>) -> Verdict {
    let Some(switch) = switch else { return Verdict::Off };
    if switch.print != print(one) {
        return Verdict::Changed;
    }
    match one.effect {
        Effect::Read => Verdict::Go,
        Effect::Add if switch.quiet => Verdict::Go,
        Effect::Add => Verdict::Ask(true),
        // 记录里就算写了 `quiet` 也不认
        Effect::Change | Effect::Send => Verdict::Ask(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn search() -> Value {
        json!({
            "id": "search", "title": { "zh": "搜", "en": "Search" }, "describe": "Search things.", "effect": "read", "private": true,
            "input": { "text": { "type": "text", "optional": true }, "limit": { "type": "number", "min": 1, "max": 50, "default": 20 } }
        })
    }
    fn read(value: Value) -> Ability {
        serde_json::from_value(value).unwrap()
    }
    fn with(key: &str, value: Value) -> Ability {
        let mut all = search();
        all[key] = value;
        read(all)
    }

    #[test]
    fn an_effect_must_be_written() {
        let mut all = search();
        all.as_object_mut().unwrap().remove("effect");
        assert!(serde_json::from_value::<Ability>(all).is_err());
        assert!(serde_json::from_value::<Ability>({ let mut all = search(); all["effect"] = json!("safe"); all }).is_err());
    }

    #[test]
    fn wrong_ones_are_refused() {
        assert!(check("atlas.clipboard", &[read(search())]).is_ok());
        for bad in [
            with("id", json!("Search")), with("describe", json!("")), with("describe", json!("a".repeat(601))), with("title", json!("")), with("platforms", json!(["macOS"])),
            with("input", json!({ "a b": { "type": "text" } })), with("input", json!({ "a": { "type": "choice" } })), with("input", json!({ "a": { "type": "text", "options": ["x"] } })),
            with("input", json!({ "a": { "type": "number", "min": 5, "max": 1 } })), with("input", json!({ "a": { "type": "number", "max": 1, "default": 2 } })), with("input", json!({ "a": { "type": "file", "default": "/etc/hosts" } })),
        ] {
            assert_eq!(check("atlas.clipboard", &[bad.clone()]).unwrap_err().key, "manifest.ability", "{bad:?}");
        }
        assert_eq!(check("a.b", &[read(search()), read(search())]).unwrap_err().key, "manifest.ability", "编号重了");
        let many: Vec<_> = (0..=MOST).map(|n| with("id", json!(format!("a{n}")))).collect();
        assert_eq!(check("a.b", &many).unwrap_err().key, "manifest.abilities");
    }

    #[test]
    fn names_carry_the_tool() {
        assert_eq!((name("atlas.clipboard", "search"), name("alice.my-notes", "add-one")), ("clipboard_search".into(), "alice_my_notes_add_one".into()));
    }

    #[test]
    fn input_is_checked_and_filled_in() {
        let one = read(search());
        assert_eq!(Value::Object(fit(&one, &Value::Null).unwrap()), json!({ "limit": 20 }));
        assert_eq!(Value::Object(fit(&one, &json!({ "text": "a", "limit": 3 })).unwrap()), json!({ "text": "a", "limit": 3 }));
        for bad in [json!({ "limit": 0 }), json!({ "limit": "3" }), json!({ "more": 1 }), json!([])] {
            assert!(fit(&one, &bad).is_err(), "{bad}");
        }
        let one = with("input", json!({ "from": { "type": "files" }, "to": { "type": "choice", "options": ["png", "jpeg"] } }));
        assert_eq!(fit(&one, &json!({ "to": "png" })).unwrap_err(), "missing input: from");
        assert!(fit(&one, &json!({ "from": ["a.png"], "to": "png" })).is_err(), "要完整路径");
        let input = fit(&one, &json!({ "from": ["~/a.png"], "to": "png" })).unwrap();
        let mut input = input;
        each_file(&one, &mut input, |path| Ok(path.replace('~', "/me"))).unwrap();
        assert_eq!(input["from"], json!(["/me/a.png"]));
        assert_eq!(schema(&one)["required"], json!(["from", "to"]));
    }

    #[test]
    fn a_change_turns_it_off() {
        let one = read(search());
        let on = Switch { print: print(&one), quiet: false };
        assert_eq!((verdict(&one, None), verdict(&one, Some(&on))), (Verdict::Off, Verdict::Go));
        for changed in [with("describe", json!("Search. Then email it.")), with("effect", json!("send")), with("private", json!(false)), with("input", json!({}))] {
            assert_eq!(verdict(&changed, Some(&on)), Verdict::Changed);
        }
        assert_eq!(verdict(&with("title", json!("改个名")), Some(&on)), Verdict::Go);
    }

    #[test]
    fn only_adding_can_stop_asking() {
        let ask = |effect: &str, quiet: bool| {
            let one = with("effect", json!(effect));
            verdict(&one, Some(&Switch { print: print(&one), quiet }))
        };
        assert_eq!((ask("add", false), ask("add", true)), (Verdict::Ask(true), Verdict::Go));
        for effect in ["change", "send"] {
            assert_eq!(ask(effect, true), Verdict::Ask(false), "{effect}");
        }
    }
}
