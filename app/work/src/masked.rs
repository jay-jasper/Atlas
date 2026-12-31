//! 读带密钥的设置文件：各家编程助手的 `settings.json`、`.claude.json`、`config.toml`、`mcp.json`。
//!
//! 认得的几处才给，别的一律只给一个 `…`。环境变量、请求头、参数、网址里常有密钥：读到时当场看有没有写死，
//! 写死的给圆点，原值马上丢掉，不进内存里的结果。库自带的报错会引用原文，所以只取第几行。

use std::{fmt, fs, path::Path};

use serde::{
    Deserializer,
    de::{DeserializeSeed, Error, IgnoredAny, MapAccess, SeqAccess, Visitor},
};
use serde_json::{Map, Value, json};

use crate::{Done, Trouble, place::Roots};

/// 这里写着密钥。
pub const DOTS: &str = "••••••";
/// 有东西，但不给看。
pub const MORE: &str = "…";
/// `~/.claude.json` 用久了会很大，但不会到这么大。
const MOST: u64 = 256 << 20;

/// 一样东西读完只留下什么。什么类型的值都收，类型不对也不报错。
trait Keep: Default {
    fn text(&mut self, _name: &str, _value: &str) {}
    fn flag(&mut self, _on: bool) {}
    fn done(self) -> Value;
}
fn keep<'de, K: Keep, D: Deserializer<'de>>(from: D) -> Result<Value, D::Error> {
    let mut kept = K::default();
    Look { kept: &mut kept, name: "" }.deserialize(from)?;
    Ok(kept.done())
}
struct Look<'a, K> {
    kept: &'a mut K,
    name: &'a str,
}
impl<'de, K: Keep> DeserializeSeed<'de> for Look<'_, K> {
    type Value = ();
    fn deserialize<D: Deserializer<'de>>(self, from: D) -> Result<(), D::Error> {
        from.deserialize_any(self)
    }
}
impl<'de, K: Keep> Visitor<'de> for Look<'_, K> {
    type Value = ();
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("anything")
    }
    fn visit_str<E>(self, value: &str) -> Result<(), E> {
        self.kept.text(self.name, value);
        Ok(())
    }
    fn visit_bool<E>(self, on: bool) -> Result<(), E> {
        self.kept.flag(on);
        Ok(())
    }
    fn visit_i64<E>(self, _: i64) -> Result<(), E> {
        Ok(())
    }
    fn visit_u64<E>(self, _: u64) -> Result<(), E> {
        Ok(())
    }
    fn visit_f64<E>(self, _: f64) -> Result<(), E> {
        Ok(())
    }
    fn visit_unit<E>(self) -> Result<(), E> {
        Ok(())
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut all: A) -> Result<(), A::Error> {
        while all.next_element_seed(Look { kept: &mut *self.kept, name: self.name })?.is_some() {}
        Ok(())
    }
    fn visit_map<A: MapAccess<'de>>(self, mut all: A) -> Result<(), A::Error> {
        while let Some(name) = all.next_key::<String>()? {
            all.next_value_seed(Look { kept: &mut *self.kept, name: &name })?;
        }
        Ok(())
    }
}

/// 名字像不像密钥。端口、`true` 这类普通的值不算。
fn secret_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["key", "token", "secret", "passw", "pwd", "auth", "credential", "cookie", "bearer", "signature"].iter().any(|word| name.contains(word)) || name.split(['_', '-', '.']).any(|part| matches!(part, "pat" | "pass" | "sig"))
}
/// `${NAME}`、`$NAME`、`%NAME%` 是从别处取，不是写死在这里。
fn borrowed(value: &str) -> bool {
    value.trim().is_empty() || value.contains("${") || value.starts_with('$') || (value.len() > 2 && value.starts_with('%') && value.ends_with('%'))
}
fn cover(literal: bool) -> &'static str {
    if literal { DOTS } else { MORE }
}

#[derive(Default)]
struct Switch(Option<bool>);
impl Keep for Switch {
    fn flag(&mut self, on: bool) {
        self.0 = Some(on);
    }
    fn done(self) -> Value {
        self.0.map_or(json!(MORE), Value::Bool)
    }
}
/// 环境变量、请求头：整个换成一个记号，连有哪几项都不说。
#[derive(Default)]
struct Hidden(bool);
impl Keep for Hidden {
    fn text(&mut self, name: &str, value: &str) {
        self.0 |= secret_name(name) && !borrowed(value);
    }
    fn done(self) -> Value {
        json!(cover(self.0))
    }
}
/// 每个参数一个记号，看得出有几个。
#[derive(Default)]
struct Arguments {
    all: Vec<&'static str>,
    /// 上一个是 `--token` 这样的，这一个就是它的值。
    waiting: bool,
}
impl Keep for Arguments {
    fn text(&mut self, _: &str, value: &str) {
        let waiting = std::mem::take(&mut self.waiting);
        let mut literal = false;
        if let Some((name, value)) = value.split_once('=').filter(|(name, _)| !name.contains("://")) {
            literal |= secret_name(name) && !borrowed(value);
        } else if value.starts_with('-') {
            self.waiting = secret_name(value);
        } else {
            literal |= waiting && !borrowed(value);
        }
        if value.contains("://") {
            literal |= address(value).1;
        }
        // `Authorization: Bearer …` 整个写成一个参数
        if let Some((name, value)) = value.split_once(':') {
            literal |= !value.starts_with("//") && !name.contains(' ') && secret_name(name) && !borrowed(value.trim());
        }
        self.all.push(cover(literal));
    }
    fn done(self) -> Value {
        json!(self.all)
    }
}
/// 只认得这几个词，别的不照抄。
fn known(value: &str, words: &[&'static str]) -> &'static str {
    words.iter().find(|word| **word == value).unwrap_or(&MORE)
}
#[derive(Default)]
struct Kind(Option<&'static str>);
impl Keep for Kind {
    fn text(&mut self, _: &str, value: &str) {
        self.0 = Some(known(value, &["stdio", "http", "sse", "ws", "streamable-http"]));
    }
    fn done(self) -> Value {
        json!(self.0)
    }
}
#[derive(Default)]
struct Override(Option<&'static str>);
impl Keep for Override {
    fn text(&mut self, _: &str, value: &str) {
        self.0 = Some(known(value, &["off", "on", "user-invocable-only", "name-only"]));
    }
    fn done(self) -> Value {
        json!(self.0)
    }
}
/// 命令的文件名，不带路径和后面的参数。
#[derive(Default)]
struct Program(Option<String>);
impl Keep for Program {
    fn text(&mut self, _: &str, value: &str) {
        if self.0.is_none() {
            self.0 = Some(program(value));
        }
    }
    fn done(self) -> Value {
        json!(self.0.map(|name| if name.is_empty() { MORE.into() } else { name }))
    }
}
/// 拿不准就给空的：整条命令写在一起时，后面可能跟着密钥。
fn program(value: &str) -> String {
    let whole = if Path::new(value).is_absolute() && Path::new(value).is_file() { value } else { value.split_whitespace().next().unwrap_or("") };
    let name = whole.rsplit(['/', '\\']).next().unwrap_or("");
    let plain = |c: char| c.is_alphanumeric() || " ._+-".contains(c);
    if whole.contains(['=', '@', ':']) && !cfg!(windows) || name.contains('=') || name.chars().count() > 40 || !name.chars().all(plain) { String::new() } else { name.into() }
}
/// `https://主机名`，里面写着密钥的后面跟圆点；认不出主机名的只给记号。
#[derive(Default)]
struct Address(Option<(String, bool)>);
impl Keep for Address {
    fn text(&mut self, _: &str, value: &str) {
        let (host, literal) = address(value);
        self.0 = Some((host, literal || self.0.take().is_some_and(|old| old.1)));
    }
    fn done(self) -> Value {
        json!(self.0.map(|(host, literal)| match (host.as_str(), literal) {
            ("", _) => cover(literal).into(),
            (_, true) => format!("https://{host}/{DOTS}"),
            _ => format!("https://{host}"),
        }))
    }
}
/// 网址的主机名，和里面有没有写死的密钥。不带路径、查询、用户名密码。
fn address(value: &str) -> (String, bool) {
    let Some((_, rest)) = value.split_once("://") else { return (String::new(), false) };
    let front = rest.split(['/', '?', '#']).next().unwrap_or("");
    let (user, host) = front.rsplit_once('@').map_or((None, front), |(user, host)| (Some(user), host));
    let query = rest.split_once('?').map_or("", |(_, query)| query);
    let literal = user.is_some_and(|user| !borrowed(user)) || query.split(['&', '#']).filter_map(|pair| pair.split_once('=')).any(|(name, value)| secret_name(name) && !borrowed(value));
    let (name, port) = host.rsplit_once(':').unwrap_or((host, ""));
    // 写得不规矩时，用户名密码可能落在这里：不像主机名就不显示
    let fine = port.chars().all(|c| c.is_ascii_digit()) && !name.is_empty() && name.len() <= 100 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    (if fine { name.into() } else { String::new() }, literal)
}
/// 服务器、技能的名字，不是密钥。
#[derive(Default)]
struct Names(Vec<String>);
impl Keep for Names {
    fn text(&mut self, _: &str, value: &str) {
        self.0.push(value.into());
    }
    fn done(self) -> Value {
        json!(self.0)
    }
}
#[derive(Default)]
struct Word(Option<String>);
impl Keep for Word {
    fn text(&mut self, _: &str, value: &str) {
        self.0 = Some(value.into());
    }
    fn done(self) -> Value {
        json!(self.0)
    }
}
/// 一个插件装在哪几处。
#[derive(Default)]
struct Installs(Vec<String>);
impl Keep for Installs {
    fn text(&mut self, name: &str, value: &str) {
        if name == "installPath" && !self.0.iter().any(|one| one == value) {
            self.0.push(value.into());
        }
    }
    fn done(self) -> Value {
        self.0.into_iter().map(|path| json!({ "installPath": path })).collect()
    }
}

/// 读到哪一处了。认得的每一处都写在这里和 `inside`。
#[derive(Clone, Copy, PartialEq)]
enum At { Root, Loose, Servers, Server, Projects, Project, Overrides, Switches, Plugins, Skills, Rules, Rule, Hidden, Arguments, Address, Program, Kind, Names, Override, Installs, Word, Switch, Skip }
impl At {
    fn inside(self, name: &str) -> At {
        match (self, name) {
            (At::Root, "mcpServers" | "mcp_servers") | (At::Project, "mcpServers") => At::Servers,
            (At::Root, "projects") => At::Projects,
            (At::Root, "skillOverrides") => At::Overrides,
            (At::Root, "enabledPlugins") => At::Switches,
            (At::Root, "disabledMcpjsonServers") | (At::Project, "disabledMcpServers") => At::Names,
            (At::Root, "plugins") => At::Plugins,
            (At::Root, "skills") => At::Skills,
            (At::Root, _) => At::Loose,
            (At::Servers, _) => At::Server,
            (At::Server | At::Loose, "type") => At::Kind,
            (At::Server | At::Loose, "command") => At::Program,
            (At::Server | At::Loose, "args") => At::Arguments,
            (At::Server | At::Loose, "url") => At::Address,
            (At::Server | At::Loose, "env" | "headers" | "http_headers" | "auth") => At::Hidden,
            (At::Server | At::Loose | At::Rule, "enabled") | (At::Switches, _) => At::Switch,
            (At::Projects, _) => At::Project,
            (At::Overrides, _) => At::Override,
            (At::Plugins, _) => At::Installs,
            (At::Skills, "config") => At::Rules,
            (At::Rule, "path" | "name") => At::Word,
            _ => At::Skip,
        }
    }
}
impl<'de> DeserializeSeed<'de> for At {
    type Value = Value;
    fn deserialize<D: Deserializer<'de>>(self, from: D) -> Result<Value, D::Error> {
        match self {
            At::Hidden => keep::<Hidden, _>(from),
            At::Arguments => keep::<Arguments, _>(from),
            At::Address => keep::<Address, _>(from),
            At::Program => keep::<Program, _>(from),
            At::Kind => keep::<Kind, _>(from),
            At::Names => keep::<Names, _>(from),
            At::Override => keep::<Override, _>(from),
            At::Installs => keep::<Installs, _>(from),
            At::Word => keep::<Word, _>(from),
            At::Switch => keep::<Switch, _>(from),
            At::Skip => from.deserialize_ignored_any(IgnoredAny).map(|_| json!(MORE)),
            _ => from.deserialize_any(Shape(self)),
        }
    }
}
/// 该是一组东西的地方。写成别的就是设置写错了，报第几行；`Loose` 是外面没认出来的，什么都收。
struct Shape(At);
impl Shape {
    fn other<E: Error>(self) -> Result<Value, E> {
        if self.0 == At::Loose { Ok(json!(MORE)) } else { Err(E::custom("shape")) }
    }
}
impl<'de> Visitor<'de> for Shape {
    type Value = Value;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a group")
    }
    fn visit_str<E: Error>(self, _: &str) -> Result<Value, E> {
        self.other()
    }
    fn visit_bool<E: Error>(self, _: bool) -> Result<Value, E> {
        self.other()
    }
    fn visit_i64<E: Error>(self, _: i64) -> Result<Value, E> {
        self.other()
    }
    fn visit_u64<E: Error>(self, _: u64) -> Result<Value, E> {
        self.other()
    }
    fn visit_f64<E: Error>(self, _: f64) -> Result<Value, E> {
        self.other()
    }
    fn visit_unit<E: Error>(self) -> Result<Value, E> {
        self.other()
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut all: A) -> Result<Value, A::Error> {
        if self.0 != At::Rules {
            while all.next_element::<IgnoredAny>()?.is_some() {}
            return self.other();
        }
        let mut rules = vec![];
        while let Some(rule) = all.next_element_seed(At::Rule)? {
            rules.push(rule);
        }
        Ok(json!(rules))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut all: A) -> Result<Value, A::Error> {
        if self.0 == At::Rules {
            return Err(A::Error::custom("shape"));
        }
        let mut found = Map::new();
        while let Some(name) = all.next_key::<String>()? {
            let value = all.next_value_seed(self.0.inside(&name))?;
            found.insert(name, value);
        }
        // 插件的 `.mcp.json` 可以没有外面那层 `mcpServers`：有命令或网址的才算一个服务器
        if self.0 == At::Loose && !found.contains_key("command") && !found.contains_key("url") {
            return Ok(json!(MORE));
        }
        Ok(found.into())
    }
}

/// 第几行读不懂。不带那一行的内容。
fn line(at: usize) -> Trouble {
    Trouble(format!("failed:line {}", at.max(1)))
}
fn parse(bytes: &[u8], toml: bool) -> Done {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    if bytes.trim_ascii().is_empty() {
        return Ok(Value::Null);
    }
    if toml {
        let text = std::str::from_utf8(bytes).map_err(|_| Trouble("failed:notText".into()))?;
        let wrong = |error: toml::de::Error| line(error.span().map_or(1, |at| text.as_bytes()[..at.start.min(text.len())].iter().filter(|byte| **byte == b'\n').count() + 1));
        return At::Root.deserialize(toml::Deserializer::parse(text).map_err(wrong)?).map_err(wrong);
    }
    let mut from = serde_json::Deserializer::from_slice(bytes);
    let found = At::Root.deserialize(&mut from).map_err(|error| line(error.line()))?;
    from.end().map_err(|error| line(error.line()))?;
    Ok(found)
}

/// `files.read` 写了 `mask: true` 的。
pub fn read(data: &Value) -> Done {
    let path = Roots::of(data).whole(data["path"].as_str().unwrap_or_default())?;
    let about = fs::metadata(&path)?;
    if !about.is_file() || about.len() >= MOST {
        return Err(Trouble(format!("limit:{MOST}")));
    }
    Ok(json!({ "data": parse(&fs::read(path)?, data["as"] == "toml")? }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 放在每一处可能漏出来的地方。
    const HUSH: &str = "hush-3f9c1b7e";
    fn json_of(value: &Value) -> Done {
        parse(value.to_string().as_bytes(), false)
    }

    #[test]
    fn keeps_only_the_harmless_part() {
        assert_eq!(program("/usr/local/bin/npx"), "npx");
        assert_eq!(program("npx -y thing --token=hush"), "npx");
        assert_eq!(program("/bin/sh -c TOKEN=/a/hush"), "sh");
        assert_eq!(program("TOKEN=hush run"), "");
        assert_eq!(program("${HOME}/bin/run"), "run");
        assert_eq!(address("https://mcp.example.com:8080/a?b=1"), ("mcp.example.com".into(), false));
        assert_eq!(address("https://me:hush@example.com/x"), ("example.com".into(), true));
        // 密码里有斜杠，切开以后前半截不能当成主机名
        assert_eq!(address("https://me:hu/sh@example.com"), (String::new(), false));
        assert_eq!(address("https://example.com/?api_key=hush"), ("example.com".into(), true));
        assert_eq!(address("https://example.com/?api_key=${KEY}"), ("example.com".into(), false));
        assert_eq!(address("hush"), (String::new(), false));
    }

    #[test]
    fn tells_a_written_secret_from_a_plain_value() {
        let one = |server: Value| json_of(&json!({ "mcpServers": { "a": server } })).unwrap()["mcpServers"]["a"].take();
        assert_eq!(one(json!({ "env": { "PORT": "8080", "DEBUG": "true", "KEY": "${KEY}" }, "args": ["--port", "80"] })), json!({ "env": MORE, "args": [MORE, MORE] }));
        assert_eq!(
            one(json!({ "env": { "API_KEY": "x" }, "headers": { "Authorization": "Bearer x" }, "args": ["--token", "x"], "url": "https://a.b?token=x" })),
            json!({ "env": DOTS, "headers": DOTS, "args": [MORE, DOTS], "url": format!("https://a.b/{DOTS}") })
        );
        assert_eq!(one(json!({ "args": ["--header", "Authorization: Bearer x"] })), json!({ "args": [MORE, DOTS] }));
        assert_eq!(one(json!({ "args": ["--header", "Authorization: Bearer ${X}"], "env": "odd", "headers": [1, null] })), json!({ "args": [MORE, MORE], "env": MORE, "headers": MORE }));
    }

    #[test]
    fn secrets_never_come_out() {
        let server = json!({ "command": format!("/bin/sh -c TOKEN={HUSH}"), "args": ["--token", HUSH, format!("--key={HUSH}"), HUSH], "env": { "API_KEY": HUSH, "PLAIN": HUSH, "deep": { "x": [HUSH] } }, "headers": { "Authorization": format!("Bearer {HUSH}") }, "auth": { "CLIENT_SECRET": HUSH }, "type": HUSH, "cwd": HUSH, "enabled": HUSH });
        let link = json!({ "url": format!("https://me:{HUSH}@example.com/{HUSH}?key={HUSH}#{HUSH}"), "env": HUSH, "args": HUSH });
        let odd = json!({ "url": format!("https://me:{HUSH}/x@example.com"), "command": format!("X={HUSH}") });
        let file = json!({
            "mcpServers": { "a": server, "b": link, "c": odd }, "loose": server, "oauthAccount": { "token": HUSH }, "history": [HUSH], "apiKey": HUSH, "pin": 1234, "env": { "KEY": HUSH }, "hooks": { "Stop": [{ "command": HUSH }] },
            "skillOverrides": { "s": HUSH, "t": "off" }, "enabledPlugins": { "p": HUSH }, "plugins": { "p": [{ "token": HUSH, "installPath": "/p" }] },
            "skills": { "config": [{ "token": HUSH, "name": "n" }], "x": HUSH },
            "projects": { "/w": { "mcpServers": { "d": server }, "history": [HUSH], "disabledMcpServers": ["a"] } },
        });
        let found = json_of(&file).unwrap();
        assert!(!found.to_string().contains(HUSH), "漏了密钥：{found}");
        assert_eq!((&found["pin"], &found["oauthAccount"], &found["env"], &found["apiKey"], &found["hooks"]), (&json!(MORE), &json!(MORE), &json!(MORE), &json!(MORE), &json!(MORE)));
        assert_eq!((&found["mcpServers"]["a"]["command"], &found["loose"]["command"], &found["mcpServers"]["c"]["command"]), (&json!("sh"), &json!("sh"), &json!(MORE)));
        assert_eq!((&found["skillOverrides"], &found["projects"]["/w"]["disabledMcpServers"], &found["plugins"]["p"]), (&json!({ "s": MORE, "t": "off" }), &json!(["a"]), &json!([{ "installPath": "/p" }])));

        let text = format!("model = \"{HUSH}\"\n[mcp_servers.e]\nurl = \"https://example.com/?token={HUSH}\"\nbearer_token_env_var = \"{HUSH}\"\nhttp_headers = {{ \"X-Api-Key\" = \"{HUSH}\" }}\nenv = {{ TOKEN = \"{HUSH}\" }}\nsince = 2026-01-01\n[[skills.config]]\npath = \"/a/SKILL.md\"\nenabled = false\n");
        let found = parse(text.as_bytes(), true).unwrap();
        assert!(!found.to_string().contains(HUSH), "漏了密钥：{found}");
        assert_eq!((&found["mcp_servers"]["e"]["url"], &found["skills"]["config"]), (&json!(format!("https://example.com/{DOTS}")), &json!([{ "path": "/a/SKILL.md", "enabled": false }])));
    }

    /// 写坏了的：报错会不会把原文带出来。
    #[test]
    fn a_broken_file_only_tells_the_line() {
        for (text, toml, at) in [
            (format!("{{\"mcpServers\":{{\n\"f\":{{\"env\":{{\"KEY\":\"{HUSH}\" {HUSH}"), false, 2),
            (format!("{{\"mcpServers\":\"{HUSH}\"}}"), false, 1),
            (format!("{{\n\"skillOverrides\":\"{HUSH}\"}}"), false, 2),
            (format!("{{}}\n{HUSH}"), false, 2),
            (format!("[mcp_servers.g]\nenv = {{ KEY = \"{HUSH}\n{HUSH} = = {HUSH}"), true, 3),
            (format!("a = 1\nmcp_servers = \"{HUSH}\""), true, 2),
        ] {
            assert_eq!(parse(text.as_bytes(), toml), Err(Trouble(format!("failed:line {at}"))), "{at}");
        }
        assert_eq!(parse(b"\xEF\xBB\xBF \n", false), Ok(Value::Null));
    }
}
