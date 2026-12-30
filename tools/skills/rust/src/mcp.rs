//! 各家的设置文件。只写了用得上的那几个字段，别的一律跳过，不留在内存里。
//!
//! 环境变量、请求头、参数、网址里常有密钥：读到时当场算出“有没有写死”，原值马上丢掉。
//! 库自带的报错会引用原文，所以只取第几行。

use std::{collections::BTreeMap, fmt, fs, path::Path};

use serde::{
    Deserialize, Deserializer,
    de::{DeserializeSeed, MapAccess, SeqAccess, Visitor},
};

/// 一样东西读完只留下什么。什么类型的值都收，类型不对也不报错。
trait Keep: Default {
    fn text(&mut self, _name: &str, _value: &str) {}
    fn flag(&mut self, _on: bool) {}
}
struct Seen<K>(K);
impl<K: Default> Default for Seen<K> {
    fn default() -> Self {
        Self(K::default())
    }
}
impl<'de, K: Keep> Deserialize<'de> for Seen<K> {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let mut kept = K::default();
        Look { kept: &mut kept, name: "" }.deserialize(from)?;
        Ok(Self(kept))
    }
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

#[derive(Default)]
struct Switch(Option<bool>);
impl Keep for Switch {
    fn flag(&mut self, on: bool) {
        self.0 = Some(on);
    }
}
/// 有没有这一项，里面有没有写死的密钥。
#[derive(Default)]
struct Hidden {
    literal: bool,
}
impl Keep for Hidden {
    fn text(&mut self, name: &str, value: &str) {
        self.literal |= secret_name(name) && !borrowed(value);
    }
}
#[derive(Default)]
struct Arguments {
    count: usize,
    literal: bool,
    /// 上一个是 `--token` 这样的，这一个就是它的值。
    waiting: bool,
}
impl Keep for Arguments {
    fn text(&mut self, _: &str, value: &str) {
        self.count += 1;
        let waiting = std::mem::take(&mut self.waiting);
        if let Some((name, value)) = value.split_once('=').filter(|(name, _)| !name.contains("://")) {
            self.literal |= secret_name(name) && !borrowed(value);
        } else if value.starts_with('-') {
            self.waiting = secret_name(value);
        } else {
            self.literal |= waiting && !borrowed(value);
        }
        if value.contains("://") {
            self.literal |= address(value).1;
        }
        // `Authorization: Bearer …` 整个写成一个参数
        if let Some((name, value)) = value.split_once(':') {
            self.literal |= !value.starts_with("//") && !name.contains(' ') && secret_name(name) && !borrowed(value.trim());
        }
    }
}
#[derive(Default)]
struct Kind(Option<&'static str>);
impl Keep for Kind {
    fn text(&mut self, _: &str, value: &str) {
        self.0 = Some(["stdio", "http", "sse", "ws", "streamable-http"].into_iter().find(|kind| *kind == value).unwrap_or("other"));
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
}
/// 拿不准就给空的：整条命令写在一起时，后面可能跟着密钥。
fn program(value: &str) -> String {
    let whole = if Path::new(value).is_absolute() && Path::new(value).is_file() { value } else { value.split_whitespace().next().unwrap_or("") };
    let name = whole.rsplit(['/', '\\']).next().unwrap_or("");
    let plain = |c: char| c.is_alphanumeric() || " ._+-".contains(c);
    if whole.contains(['=', '@', ':']) && !cfg!(windows) || name.contains('=') || name.chars().count() > 40 || !name.chars().all(plain) { String::new() } else { name.into() }
}
#[derive(Default)]
struct Address {
    host: Option<String>,
    literal: bool,
}
impl Keep for Address {
    fn text(&mut self, _: &str, value: &str) {
        let (host, literal) = address(value);
        self.host = Some(host);
        self.literal |= literal;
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
#[derive(Default)]
struct Names(Vec<String>);
impl Keep for Names {
    fn text(&mut self, _: &str, value: &str) {
        self.0.push(value.into());
    }
}
#[derive(Default)]
struct Word(Option<String>);
impl Keep for Word {
    fn text(&mut self, _: &str, value: &str) {
        self.0 = Some(value.into());
    }
}

/// 一个服务器。`Seen` 里的都已经不是原值了。
#[derive(Default, Deserialize)]
#[serde(default)]
struct Raw {
    r#type: Seen<Kind>,
    command: Seen<Program>,
    args: Seen<Arguments>,
    url: Seen<Address>,
    env: Seen<Hidden>,
    headers: Seen<Hidden>,
    http_headers: Seen<Hidden>,
    auth: Seen<Hidden>,
    enabled: Seen<Switch>,
}
type Raws = BTreeMap<String, Raw>;

/// 能给界面的全部。
pub struct Server {
    pub name: String,
    pub program: Option<String>,
    pub host: Option<String>,
    pub args: usize,
    /// 写了网址，没写类型。
    pub untyped: bool,
    pub enabled: bool,
    /// 密钥直接写在哪几处：`env`、`headers`、`args`、`url`。只有地方，没有内容。
    pub literal: Vec<&'static str>,
}
fn servers(all: Raws) -> Vec<Server> {
    all.into_iter().map(|(name, raw)| {
        let headers = raw.headers.0.literal || raw.http_headers.0.literal || raw.auth.0.literal;
        let places = [("env", raw.env.0.literal), ("headers", headers), ("args", raw.args.0.literal), ("url", raw.url.0.literal)];
        Server {
            name,
            untyped: raw.url.0.host.is_some() && raw.command.0.0.is_none() && raw.r#type.0.0.is_none(),
            program: raw.command.0.0,
            host: raw.url.0.host,
            args: raw.args.0.count,
            enabled: raw.enabled.0.0 != Some(false),
            literal: places.into_iter().filter(|(_, there)| *there).map(|(place, _)| place).collect(),
        }
    }).collect()
}

/// 读不成的原因。只有第几行，没有那一行的内容。
#[derive(Debug, PartialEq)]
pub enum Trouble {
    Line(usize),
    Unreadable,
}
/// 没有这个文件是 `None`。
fn json<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<Option<T>, Trouble> {
    let Some(data) = bytes(path)? else { return Ok(None) };
    let data = data.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&data);
    if data.trim_ascii().is_empty() {
        return Ok(None);
    }
    serde_json::from_slice(data).map(Some).map_err(|error| Trouble::Line(error.line().max(1)))
}
fn toml<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<Option<T>, Trouble> {
    let Some(data) = bytes(path)? else { return Ok(None) };
    let text = String::from_utf8(data).map_err(|_| Trouble::Unreadable)?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    toml::from_str(text).map(Some).map_err(|error| Trouble::Line(error.span().map_or(1, |at| text.as_bytes()[..at.start.min(text.len())].iter().filter(|byte| **byte == b'\n').count() + 1)))
}
fn bytes(path: &Path) -> Result<Option<Vec<u8>>, Trouble> {
    match fs::metadata(path) {
        Err(error) if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => Ok(None),
        // `~/.claude.json` 用久了会很大，但不会到这么大
        Ok(about) if about.is_file() && about.len() < 256 << 20 => fs::read(path).map(Some).map_err(|_| Trouble::Unreadable),
        _ => Err(Trouble::Unreadable),
    }
}

/// `~/.claude.json`、`.mcp.json`、`~/.cursor/mcp.json`。
#[derive(Default, Deserialize)]
#[serde(default)]
struct JsonFile {
    #[serde(rename = "mcpServers")]
    servers: Raws,
    projects: BTreeMap<String, JsonProject>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct JsonProject {
    #[serde(rename = "mcpServers")]
    servers: Raws,
    #[serde(rename = "disabledMcpServers")]
    disabled: Seen<Names>,
}
#[derive(Default)]
pub struct Json {
    pub servers: Vec<Server>,
    /// 按项目的文件夹：那里私有的，和那里关掉的。
    pub projects: BTreeMap<String, (Vec<Server>, Vec<String>)>,
}
pub fn read_json(path: &Path) -> Result<Option<Json>, Trouble> {
    Ok(json::<JsonFile>(path)?.map(|file| Json {
        servers: servers(file.servers),
        projects: file.projects.into_iter().map(|(path, one)| (path, (servers(one.servers), one.disabled.0.0))).collect(),
    }))
}
/// 插件的：可以没有外面那层 `mcpServers`。
pub fn read_plugin(path: &Path) -> Result<Vec<Server>, Trouble> {
    let wrapped = read_json(path)?.map(|file| file.servers).unwrap_or_default();
    Ok(if wrapped.is_empty() {
        json::<Raws>(path).ok().flatten().map(servers).unwrap_or_default().into_iter().filter(|one| one.program.is_some() || one.host.is_some()).collect()
    } else {
        wrapped
    })
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct TomlFile {
    mcp_servers: Raws,
    skills: TomlSkills,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct TomlSkills {
    config: Vec<TomlRule>,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct TomlRule {
    path: Seen<Word>,
    name: Seen<Word>,
    enabled: Seen<Switch>,
}
pub struct Rule {
    pub path: Option<String>,
    pub name: Option<String>,
    pub on: bool,
}
#[derive(Default)]
pub struct Codex {
    pub servers: Vec<Server>,
    pub rules: Vec<Rule>,
}
pub fn read_codex(path: &Path) -> Result<Option<Codex>, Trouble> {
    Ok(toml::<TomlFile>(path)?.map(|file| Codex {
        servers: servers(file.mcp_servers),
        rules: file.skills.config.into_iter().map(|one| Rule { path: one.path.0.0, name: one.name.0.0, on: one.enabled.0.0 != Some(false) }).collect(),
    }))
}

/// Claude 的 `settings.json`。里面的 `env` 常有密钥，这里没写它，就不会读到。
#[derive(Default, Deserialize)]
#[serde(default)]
struct SettingsFile {
    #[serde(rename = "skillOverrides")]
    skills: BTreeMap<String, Seen<Word>>,
    #[serde(rename = "enabledPlugins")]
    plugins: BTreeMap<String, Seen<Switch>>,
    #[serde(rename = "disabledMcpjsonServers")]
    refused: Seen<Names>,
}
#[derive(Clone, Default)]
pub struct Settings {
    /// `off`、`user-invocable-only`、`name-only`、`on`。
    pub skills: BTreeMap<String, String>,
    pub plugins: BTreeMap<String, bool>,
    pub refused: Vec<String>,
}
impl Settings {
    /// 后读的盖过先读的。
    pub fn over(mut self, next: Self) -> Self {
        self.skills.extend(next.skills);
        self.plugins.extend(next.plugins);
        self.refused.extend(next.refused);
        self
    }
}
pub fn read_settings(path: &Path) -> Result<Option<Settings>, Trouble> {
    Ok(json::<SettingsFile>(path)?.map(|file| Settings {
        skills: file.skills.into_iter().filter_map(|(name, to)| Some((name, to.0.0?))).collect(),
        plugins: file.plugins.into_iter().filter_map(|(name, on)| Some((name, on.0.0?))).collect(),
        refused: file.refused.0.0,
    }))
}

/// `installed_plugins.json`：每个插件一处或几处。
#[derive(Default, Deserialize)]
#[serde(default)]
struct PluginsFile {
    plugins: BTreeMap<String, Seen<Installs>>,
}
#[derive(Default)]
struct Installs(Vec<String>);
impl Keep for Installs {
    fn text(&mut self, name: &str, value: &str) {
        if name == "installPath" && !self.0.iter().any(|one| one == value) {
            self.0.push(value.into());
        }
    }
}
pub fn read_plugins(path: &Path) -> Result<Vec<(String, Vec<String>)>, Trouble> {
    Ok(json::<PluginsFile>(path)?.unwrap_or_default().plugins.into_iter().map(|(name, all)| (name, all.0.0)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let literal = |text: &str| servers(serde_json::from_str(text).unwrap()).remove(0).literal;
        assert!(literal(r#"{"a":{"env":{"PORT":"8080","DEBUG":"true","KEY":"${KEY}"},"args":["--port","80"]}}"#).is_empty());
        assert_eq!(literal(r#"{"a":{"env":{"API_KEY":"x"},"headers":{"Authorization":"Bearer x"},"args":["--token","x"],"url":"https://a.b?token=x"}}"#), ["env", "headers", "args", "url"]);
        assert_eq!(literal(r#"{"a":{"args":["--header","Authorization: Bearer x"]}}"#), ["args"]);
        assert!(literal(r#"{"a":{"args":["--header","Authorization: Bearer ${X}"],"env":"odd","headers":[1,null]}}"#).is_empty());
    }
}
