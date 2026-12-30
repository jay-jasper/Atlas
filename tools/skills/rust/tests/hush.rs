//! 密钥一个字都不能漏，用户的文件一个字节都不能动。真的把程序跑起来，看它写出来的全部。
//! 用户文件夹换成临时的，里面全是假的。
use std::{collections::BTreeMap, fs, io::Write, path::{Path, PathBuf}, process::{Command, Stdio}, time::SystemTime};

use serde_json::{Value, json};

/// 放在每一处可能漏出来的地方。
const HUSH: &str = "hush-3f9c1b7e";

struct Home(tool::Scratch);
impl Home {
    fn new(name: &str) -> Self {
        Self(tool::Scratch::new(&format!("skills-{name}")))
    }
    fn path(&self) -> &Path {
        &self.0.0
    }
    fn put(&self, inside: &str, text: &str) -> PathBuf {
        let path = inside.split('/').fold(self.path().to_owned(), |path, part| path.join(part));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }
}

fn run(home: &Path, data: &Path, args: &[&str], input: &str) -> String {
    let mut child = Command::new(env!("CARGO_BIN_EXE_skills")).args(args).env_clear().envs(std::env::vars_os().filter(|(name, _)| name == "SystemRoot")).env("HOME", home).env("USERPROFILE", home).env("ATLAS_DATA", data).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
    let done = child.wait_with_output().unwrap();
    format!("{}{}", String::from_utf8_lossy(&done.stdout), String::from_utf8_lossy(&done.stderr))
}
fn stamps(folder: &Path) -> BTreeMap<PathBuf, (SystemTime, Vec<u8>)> {
    let mut all = BTreeMap::new();
    for path in fs::read_dir(folder).unwrap().flatten().map(|one| one.path()) {
        if path.is_dir() { all.extend(stamps(&path)) } else { all.insert(path.clone(), (fs::metadata(&path).unwrap().modified().unwrap(), fs::read(&path).unwrap())); }
    }
    all
}
#[test]
fn secrets_never_leave_and_nothing_changes() {
    let home = Home::new("hush");
    let data = Home::new("hush-data");
    let server = json!({ "command": format!("/bin/sh -c TOKEN={HUSH}"), "args": ["--token", HUSH, format!("--key={HUSH}"), HUSH], "env": { "API_KEY": HUSH, "PLAIN": HUSH, "deep": { "x": [HUSH] } }, "headers": { "Authorization": format!("Bearer {HUSH}") }, "auth": { "CLIENT_SECRET": HUSH }, "type": HUSH });
    let link = json!({ "url": format!("https://me:{HUSH}@example.com/{HUSH}?key={HUSH}#{HUSH}"), "env": HUSH, "args": HUSH });
    let odd = json!({ "url": format!("https://me:{HUSH}/x@example.com"), "command": format!("X={HUSH}") });
    let file = json!({ "mcpServers": { "a": server, "b": link, "c": odd }, "oauthAccount": { "token": HUSH }, "projects": { home.path().join("work").to_str().unwrap(): { "mcpServers": { "d": server }, "history": [HUSH] } } }).to_string();
    home.put(".claude.json", &file);
    home.put(".cursor/mcp.json", &file);
    home.put(".codex/config.toml", &format!("[mcp_servers.e]\nurl = \"https://example.com/?token={HUSH}\"\nbearer_token_env_var = \"{HUSH}\"\nhttp_headers = {{ \"X-Api-Key\" = \"{HUSH}\" }}\nenv = {{ TOKEN = \"{HUSH}\" }}\n"));
    home.put(".claude/settings.json", &format!("{{\"env\":{{\"KEY\":\"{HUSH}\"}},\"skillOverrides\":{{}}}}"));
    // 写坏了的：报错会不会把原文带出来
    home.put("work/.mcp.json", &format!("{{\"mcpServers\":{{\"f\":{{\"env\":{{\"KEY\":\"{HUSH}\" {HUSH}"));
    home.put("work/.cursor/mcp.json", &format!("{{\"mcpServers\":\"{HUSH}\"}}"));
    home.put("work/.codex/config.toml", &format!("[mcp_servers.g]\nenv = {{ KEY = \"{HUSH}\n{HUSH} = = {HUSH}"));
    home.put("work/.claude/settings.json", &format!("{{\"skillOverrides\":\"{HUSH}\"}}"));
    home.put("alt/config.toml", &format!("mcp_servers = \"{HUSH}\""));
    home.put(".grok/config.toml", &format!("[mcp_servers.h]\nheaders = {{ Authorization = \"Bearer {HUSH}\" }}\n"));
    home.put(".codex/auth.json", HUSH);
    home.put(".claude/.credentials.json", HUSH);
    let page = home.put(".claude/skills/a/SKILL.md", "---\nname: a\ndescription: x\n---\n正文");
    let before = stamps(home.path());

    let ask = json!({ "folders": [home.path().join("work")], "extra": [{ "agent": "codex", "path": home.path().join("alt") }] }).to_string();
    let out = run(home.path(), data.path(), &["scan"], &ask);
    assert!(!out.contains(HUSH), "漏了密钥");
    let all: Value = serde_json::from_str(&out).unwrap();
    let one = |name: &str| all["servers"].as_array().unwrap().iter().find(|one| one["name"] == name).unwrap();
    assert_eq!(all["servers"].as_array().unwrap().len(), 3 + 1 + 3 + 1 + 1);
    assert_eq!(one("a")["literal"], json!(["env", "headers", "args"]));
    assert_eq!(one("e")["literal"], json!(["env", "headers", "url"]));
    let lines: Vec<_> = all["problems"].as_array().unwrap().iter().map(|one| one["line"].as_u64()).collect();
    assert_eq!(lines.len(), 5);
    assert!(lines.iter().all(Option::is_some));
    assert!(!String::from_utf8(fs::read(data.path().join("pages.json")).unwrap()).unwrap().contains(HUSH));

    // 只能看给过的
    assert!(run(home.path(), data.path(), &["read", &page.to_string_lossy()], "").contains("正文"));
    for path in [".codex/auth.json", ".claude.json", ".claude/skills/a/../../../.claude.json"] {
        assert!(!run(home.path(), data.path(), &["read", &home.path().join(path).to_string_lossy()], "").contains(HUSH));
    }
    assert!(!run(home.path(), data.path(), &["scan"], &format!("{{{HUSH}")).contains(HUSH));
    assert!(before == stamps(home.path()), "动了用户的文件");
}
