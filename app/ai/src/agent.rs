//! 用 ACP（agentclientprotocol.com）和命令说话：一行一条 JSON-RPC。
//! 只要它回答。它来要任何许可都说不行，一动手就停；另外用系统的沙盒关着，写不了用户的文件。

use std::{env, io::{BufRead, Write}, path::Path};

use serde_json::{Value, json};

use crate::{Answer, Ask, Trouble, add, api::picture, command::told};

pub enum Wrong {
    Known(Trouble),
    /// 它自己说的原因。
    Said(String),
}
impl From<Trouble> for Wrong {
    fn from(trouble: Trouble) -> Self {
        Self::Known(trouble)
    }
}

/// `sandbox-exec` 的参数。只能运行它自己，不能再开别的程序；除了自己放设置的地方和临时文件夹哪里都不能写；
/// 用户文件夹里，除了自己的和登录要用的钥匙串，都读不到。它自己的只读开关不拦读，所以外面再套这一层。
pub fn cage(path: &Path, own: &[&str], folder: &Path) -> Vec<String> {
    // 系统按真实的位置算，不认快捷方式
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_owned());
    let place = real(path);
    let home = real(&env::home_dir().unwrap_or_default());
    let given = [("HOME", home.as_path()), ("TEMP", &real(&env::temp_dir())), ("BIN", place.parent().unwrap_or(Path::new("/"))), ("HERE", &real(folder))].map(|(name, value)| format!("{name}={}", value.to_string_lossy()));
    let under = |all: &[&str]| all.iter().map(|one| format!("(subpath (string-append (param \"HOME\") \"/{one}\"))")).collect::<String>();
    let own = under(own);
    // 装在用户文件夹里的，只放开它自己那一层
    let bin = if place.starts_with(&home) { "(subpath (param \"BIN\"))" } else { "" };
    let rules = format!(
        "(version 1)(allow default)\
         (deny file-write*)(allow file-write* (subpath \"/dev\")(subpath (param \"TEMP\")){own}{caches})\
         (deny file-read-data (subpath (param \"HOME\"))(subpath \"/Volumes\"))(allow file-read-data (subpath (param \"HERE\")){own}{caches}{system}{bin})\
         (deny process-exec*)(allow process-exec* (subpath (param \"BIN\"))(literal \"/usr/bin/env\")(regex #\"/node$\"))",
        caches = under(&["Library/Caches", ".cache"]),
        system = under(&["Library/Keychains", "Library/Preferences"]),
    );
    given.into_iter().flat_map(|one| ["-D".into(), one]).chain(["-p".into(), rules]).collect()
}

struct Line<R, W> {
    from: R,
    to: W,
    next: u64,
    /// 正在答哪一次；开始答以前说的不算。
    id: Option<String>,
    said: bool,
}
impl<R: BufRead, W: Write> Line<R, W> {
    fn write(&mut self, value: &Value) -> Result<(), Wrong> {
        writeln!(self.to, "{value}").and_then(|()| self.to.flush()).map_err(|_| Wrong::Said(String::new()))
    }
    fn call(&mut self, method: &str, params: Value) -> Result<Value, Wrong> {
        self.next += 1;
        let mine = self.next;
        self.write(&json!({ "jsonrpc": "2.0", "id": mine, "method": method, "params": params }))?;
        loop {
            let mut line = vec![];
            if self.from.read_until(b'\n', &mut line).unwrap_or_default() == 0 {
                return Err(Wrong::Said(String::new()));
            }
            let Ok(d) = serde_json::from_slice::<Value>(&line) else { continue };
            match (d["method"].as_str(), &d["id"]) {
                (None, id) if *id == mine => {
                    return if d["error"].is_object() {
                        let said = d["error"]["message"].as_str().unwrap_or_default();
                        // -32000 是要先登录
                        Err(Wrong::Said(if d["error"]["code"] == -32000 { format!("login: {said}") } else { said.into() }))
                    } else {
                        Ok(d["result"].clone())
                    };
                }
                (Some("session/update"), _) => self.update(&d["params"]["update"])?,
                (Some("session/request_permission"), id) if !id.is_null() => {
                    let no = d["params"]["options"].as_array().into_iter().flatten().find(|one| one["kind"].as_str().is_some_and(|kind| kind.starts_with("reject")));
                    let outcome = no.map_or_else(|| json!({ "outcome": "cancelled" }), |one| json!({ "outcome": "selected", "optionId": one["optionId"] }));
                    self.write(&json!({ "jsonrpc": "2.0", "id": id, "result": { "outcome": outcome } }))?;
                }
                (Some(_), id) if !id.is_null() => self.write(&json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Not available" } }))?,
                _ => {}
            }
        }
    }
    fn update(&mut self, d: &Value) -> Result<(), Wrong> {
        let Some(id) = &self.id else { return Ok(()) };
        match d["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                if let Some(text) = d["content"]["text"].as_str().filter(|text| !text.is_empty()) {
                    self.said = true;
                    add(id, text);
                }
            }
            // 想一想、上网查都可以，要动文件或者跑命令就停
            Some("tool_call") if ["edit", "delete", "move", "execute"].iter().any(|kind| d["kind"] == *kind) => {
                return Err(Trouble::new("acted", "AI 尝试更改文件或运行命令，已停止。Atlas 中的 AI 只能回答，不能执行操作", "The AI tried to change files or run a command, so it was stopped. AI in Atlas can only answer").into());
            }
            _ => {}
        }
        Ok(())
    }
}

pub fn ask(ask: &Ask, to: impl Write, from: impl BufRead, folder: &Path) -> Result<Answer, Wrong> {
    let mut line = Line { from, to, next: 0, id: None, said: false };
    let hello = line.call("initialize", json!({ "protocolVersion": 1, "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false }, "clientInfo": { "name": "atlas", "title": "Atlas", "version": env!("CARGO_PKG_VERSION") } }))?;
    let opened = line.call("session/new", json!({ "cwd": folder, "mcpServers": [] }))?;
    let session = &opened["sessionId"];
    // 有只读、只问的档就用那个
    let modes: Vec<&str> = opened["modes"]["availableModes"].as_array().into_iter().flatten().filter_map(|one| one["id"].as_str()).collect();
    if let Some(mode) = ["ask", "plan", "read-only"].iter().find_map(|want| modes.iter().find(|mode| mode.to_lowercase().ends_with(want))) {
        line.call("session/set_mode", json!({ "sessionId": session, "modeId": mode }))?;
    }
    let mut parts = vec![];
    for path in ask.turns.last().map(|turn| &turn.images[..]).unwrap_or_default() {
        if hello["agentCapabilities"]["promptCapabilities"]["image"] != true {
            return Err(Trouble::new("picture", "此 AI 不支持图片，请换一个 AI 再试", "This AI can’t read images. Try a different one").into());
        }
        if let Some(png) = picture(path)? {
            parts.push(json!({ "type": "image", "mimeType": "image/png", "data": png }));
        }
    }
    let text = told(ask);
    parts.push(json!({ "type": "text", "text": if ask.system.is_empty() { text } else { format!("{}\n\n{text}", ask.system) } }));
    line.id = Some(ask.id.clone());
    let done = line.call("session/prompt", json!({ "sessionId": session, "prompt": parts }))?;
    if done["stopReason"] == "refusal" {
        return Err(Trouble::new("refused", "AI 拒绝回答此问题", "The AI declined to answer this").into());
    }
    if !line.said {
        return Err(Wrong::Said(String::new()));
    }
    Ok(Answer { cut: done["stopReason"] == "max_tokens", ..Answer::default() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn given(lines: &[Value]) -> (Result<Answer, Wrong>, Vec<Value>) {
        let from = lines.iter().map(|one| format!("{one}\n")).collect::<String>();
        let mut to = vec![];
        let one = Ask::new(&json!({ "id": "1", "system": "S", "turns": [{ "role": "user", "text": "a" }] }));
        let done = ask(&one, &mut to, from.as_bytes(), Path::new("/x"));
        (done, String::from_utf8(to).unwrap().lines().map(|line| serde_json::from_str(line).unwrap()).collect())
    }
    fn begin() -> Vec<Value> {
        vec![json!({ "id": 1, "result": {} }), json!({ "id": 2, "result": { "sessionId": "s", "modes": { "availableModes": [{ "id": "code" }, { "id": "plan" }] } } }), json!({ "id": 3, "result": {} })]
    }
    fn update(kind: &str, more: Value) -> Value {
        let mut one = json!({ "sessionUpdate": kind });
        one.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        json!({ "method": "session/update", "params": { "update": one } })
    }
    #[test]
    fn talks_it_through_and_refuses_every_request() {
        let mut lines = begin();
        lines.extend([
            json!({ "id": 9, "method": "session/request_permission", "params": { "options": [{ "optionId": "y", "kind": "allow_once" }, { "optionId": "n", "kind": "reject_once" }] } }),
            json!({ "id": 10, "method": "fs/read_text_file", "params": { "path": "/etc/passwd" } }),
            update("agent_message_chunk", json!({ "content": { "type": "text", "text": "好" } })),
            json!({ "id": 4, "result": { "stopReason": "end_turn" } }),
        ]);
        let (done, sent) = given(&lines);
        assert!(done.is_ok_and(|one| !one.cut));
        assert_eq!(sent[2]["params"]["modeId"], "plan");
        assert_eq!(sent[3]["params"]["prompt"][0]["text"], "S\n\na");
        assert_eq!(sent[4]["result"]["outcome"]["optionId"], "n");
        assert_eq!(sent[5]["error"]["code"], -32601);
    }
    #[test]
    fn stops_the_moment_it_acts() {
        let mut lines = begin();
        lines.push(update("tool_call", json!({ "kind": "execute" })));
        assert!(matches!(given(&lines).0, Err(Wrong::Known(one)) if one.why == "acted"));
    }
    /// 真的用系统的沙盒试：写不了、读不到，也开不了终端。
    #[cfg(target_os = "macos")]
    #[test]
    fn the_cage_holds() {
        use std::{fs, process::Command};
        let home = env::home_dir().unwrap();
        let here = env::temp_dir().join(format!("atlas-cage-{}", std::process::id()));
        fs::create_dir_all(&here).unwrap();
        // 能不能做，用系统自带的小程序试；`/usr/bin` 当成它自己那一层
        let run = |args: &[&str]| Command::new("/usr/bin/sandbox-exec").args(cage(Path::new("/usr/bin/true"), &[], &here)).args(args).output().unwrap().status.success();
        let bad = home.join(format!(".atlas-cage-{}", std::process::id()));
        assert!(run(&["/usr/bin/true"]));
        assert!(!run(&["/usr/bin/touch", bad.to_str().unwrap()]) && !bad.exists());
        assert!(!run(&["/usr/bin/head", "-c1", concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml")]));
        assert!(!run(&["/bin/cat", "/etc/hosts"]) && !run(&["/bin/sh", "-c", "true"]));
        assert!(run(&["/usr/bin/touch", here.join("a").to_str().unwrap()]));
        fs::remove_dir_all(here).unwrap();
    }
}
