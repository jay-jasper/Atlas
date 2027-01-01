//! 假的 AI 应用在一头，假的 Atlas 在另一头，中间是真的 `atlas-mcp`。
#![cfg(unix)]

use std::{
    io::{BufRead, BufReader, Write},
    os::unix::net::{UnixListener, UnixStream},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{Receiver, channel},
    thread,
    time::Duration,
};

use serde_json::{Value, json};

const SOON: Duration = Duration::from_secs(8);

fn lines(from: impl std::io::Read + Send + 'static) -> Receiver<Value> {
    let (to, all) = channel();
    thread::spawn(move || {
        for line in BufReader::new(from).lines().map_while(Result::ok) {
            if to.send(serde_json::from_str(&line).expect("每行都是 JSON")).is_err() {
                return;
            }
        }
    });
    all
}

struct App {
    child: Child,
    input: ChildStdin,
    said: Receiver<Value>,
    place: PathBuf,
}
impl App {
    fn open(name: &str) -> App {
        // socket 的路径不能长，所以不用系统给的临时文件夹
        let place = PathBuf::from(format!("/tmp/atlas-mcp-{name}-{}", std::process::id()));
        _ = std::fs::remove_file(&place);
        let mut child = Command::new(env!("CARGO_BIN_EXE_atlas-mcp"))
            .args(["--as", "claude", "--door"]).arg(&place)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let (input, said) = (child.stdin.take().unwrap(), lines(child.stdout.take().unwrap()));
        App { child, input, said, place }
    }
    fn say(&mut self, line: Value) {
        writeln!(self.input, "{line}").unwrap();
    }
    fn hear(&self) -> Value {
        self.said.recv_timeout(SOON).expect("没有回应")
    }
    /// 等到这一种通知或者这个编号的回答，中间别的跳过。
    fn until(&self, fits: impl Fn(&Value) -> bool) -> Value {
        loop {
            let one = self.hear();
            if fits(&one) {
                return one;
            }
        }
    }
    fn old(&mut self, id: u32, method: &str, params: Value) {
        self.say(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
    }
    fn new(&mut self, id: u32, method: &str, mut params: Value) {
        params["_meta"]["io.modelcontextprotocol/protocolVersion"] = json!("2026-07-28");
        params["_meta"]["io.modelcontextprotocol/clientCapabilities"] = json!({});
        self.old(id, method, params);
    }
}
impl Drop for App {
    fn drop(&mut self) {
        _ = self.child.kill();
        _ = self.child.wait();
        _ = std::fs::remove_file(&self.place);
    }
}

/// 假的 Atlas 接上的一条。
struct Atlas {
    out: UnixStream,
    said: Receiver<Value>,
}
impl Atlas {
    fn meet(listener: &UnixListener) -> Atlas {
        let (out, _) = listener.accept().unwrap();
        let atlas = Atlas { said: lines(out.try_clone().unwrap()), out };
        assert_eq!(atlas.hear(), json!({ "hello": "claude" }));
        atlas
    }
    fn hear(&self) -> Value {
        self.said.recv_timeout(SOON).expect("没有收到")
    }
    fn say(&mut self, line: Value) {
        writeln!(self.out, "{line}").unwrap();
    }
}

#[test]
fn an_older_client_lists_and_calls() {
    let mut app = App::open("old");
    let listener = UnixListener::bind(&app.place).unwrap();
    app.old(1, "initialize", json!({ "protocolVersion": "2025-06-18", "capabilities": {} }));
    assert_eq!(app.hear()["result"]["protocolVersion"], "2025-06-18");
    app.say(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
    app.old(2, "tools/list", json!({}));
    let mut atlas = Atlas::meet(&listener);
    let asked = atlas.hear();
    assert_eq!(asked["do"], "list");
    atlas.say(json!({ "id": asked["id"], "done": [{ "name": "clipboard_search" }] }));
    let listed = app.until(|one| one["id"] == 2);
    assert_eq!(listed["result"], json!({ "tools": [{ "name": "clipboard_search" }] }), "旧版不多带东西");

    app.old(3, "tools/call", json!({ "name": "clipboard_search", "arguments": { "text": "a" } }));
    let asked = atlas.hear();
    assert_eq!((&asked["name"], &asked["input"]), (&json!("clipboard_search"), &json!({ "text": "a" })));
    atlas.say(json!({ "id": asked["id"], "done": { "items": [1] } }));
    assert_eq!(app.until(|one| one["id"] == 3)["result"]["structuredContent"], json!({ "items": [1] }));

    app.old(4, "tools/call", json!({ "name": "todo_add" }));
    let asked = atlas.hear();
    atlas.say(json!({ "id": asked["id"], "failed": "The user declined." }));
    let done = app.until(|one| one["id"] == 4);
    assert_eq!((&done["result"]["isError"], &done["result"]["content"][0]["text"]), (&json!(true), &json!("The user declined.")));

    atlas.say(json!({ "changed": true }));
    app.until(|one| one["method"] == "notifications/tools/list_changed");
}

#[test]
fn a_newer_client_needs_no_handshake() {
    let mut app = App::open("new");
    let listener = UnixListener::bind(&app.place).unwrap();
    app.new(1, "server/discover", json!({}));
    let found = app.hear()["result"].clone();
    assert_eq!((&found["supportedVersions"], &found["resultType"], &found["ttlMs"]), (&json!(["2026-07-28"]), &json!("complete"), &json!(0)));
    app.old(2, "tools/list", json!({ "_meta": { "io.modelcontextprotocol/protocolVersion": "2030-01-01" } }));
    assert_eq!(app.hear()["error"]["code"], -32022);
    app.new(3, "subscriptions/listen", json!({ "notifications": { "toolsListChanged": true, "promptsListChanged": true } }));
    let agreed = app.hear();
    assert_eq!((&agreed["method"], &agreed["params"]["notifications"]), (&json!("notifications/subscriptions/acknowledged"), &json!({ "toolsListChanged": true })));
    app.new(4, "tools/list", json!({}));
    let mut atlas = Atlas::meet(&listener);
    let asked = atlas.hear();
    atlas.say(json!({ "id": asked["id"], "done": [] }));
    assert_eq!(app.until(|one| one["id"] == 4)["result"]["cacheScope"], "private");
    atlas.say(json!({ "changed": true }));
    let told = app.until(|one| one["method"] == "notifications/tools/list_changed");
    assert_eq!(told["params"]["_meta"]["io.modelcontextprotocol/subscriptionId"], 3);
}

#[test]
fn without_atlas_it_says_so_and_notices_when_it_opens() {
    let mut app = App::open("closed");
    app.old(1, "initialize", json!({}));
    assert_eq!(app.hear()["result"]["protocolVersion"], "2025-11-25");
    app.old(2, "tools/list", json!({}));
    assert_eq!(app.hear()["result"]["tools"], json!([]));
    app.old(3, "tools/call", json!({ "name": "todo_add" }));
    let done = app.hear();
    assert!(done["result"]["isError"] == true && done["result"]["content"][0]["text"].as_str().unwrap().contains("open the Atlas app"));
    let listener = UnixListener::bind(&app.place).unwrap();
    app.until(|one| one["method"] == "notifications/tools/list_changed");
    drop(Atlas::meet(&listener));
}

#[test]
fn canceling_and_quitting_reach_the_other_side() {
    let mut app = App::open("cancel");
    let listener = UnixListener::bind(&app.place).unwrap();
    app.old(1, "tools/call", json!({ "name": "todo_finish", "_meta": { "progressToken": "p" } }));
    let atlas = Atlas::meet(&listener);
    let asked = atlas.hear();
    let progress = app.until(|one| one["method"] == "notifications/progress");
    assert_eq!(progress["params"]["progressToken"], "p");
    app.say(json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": 1 } }));
    assert_eq!(atlas.hear(), json!({ "cancel": asked["id"] }));

    // Atlas 中途退了，等着的马上有回答
    app.old(2, "tools/call", json!({ "name": "todo_finish" }));
    atlas.hear();
    atlas.out.shutdown(std::net::Shutdown::Both).unwrap();
    assert_eq!(app.until(|one| one["id"] == 2)["result"]["isError"], true);
}
