//! 本机的大模型：Ollama 和 LM Studio 现在加载了哪些，一键卸载。
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::PathBuf,
    time::Duration,
};

use serde_json::{Value, json};
use tool::{Problem, once, run};

const OLLAMA: u16 = 11434;
const STUDIO: u16 = 1234;

/// 只跟本机说话，不用走代理也不用加密，所以自己写。HTTP/1.0 的回答不分块，读到头就是全部。
fn ask(port: u16, path: &str, body: Option<&Value>) -> Option<Value> {
    let wait = Some(Duration::from_secs(3));
    let mut line = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), Duration::from_secs(1)).ok()?;
    line.set_read_timeout(wait).ok()?;
    line.set_write_timeout(wait).ok()?;
    let (way, body) = body.map_or(("GET", String::new()), |body| ("POST", body.to_string()));
    write!(line, "{way} {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).ok()?;
    let mut answer = vec![];
    line.take(16 << 20).read_to_end(&mut answer).ok()?;
    read(&answer)
}
fn read(answer: &[u8]) -> Option<Value> {
    let end = answer.windows(4).position(|four| four == b"\r\n\r\n")?;
    let code = std::str::from_utf8(&answer[..end]).ok()?.split(' ').nth(1)?;
    if code == "200" { serde_json::from_slice(&answer[end + 4..]).ok() } else { None }
}
fn lms() -> PathBuf {
    std::env::home_dir().unwrap_or_default().join(".lmstudio/bin").join(if cfg!(windows) { "lms.exe" } else { "lms" })
}
fn main() {
    once(&[
        ("models", |_| {
            let (mut models, mut open) = (vec![], vec![]);
            let or = |value: &Value, other: Value| if value.is_null() { other } else { value.clone() };
            if let Some(all) = ask(OLLAMA, "/api/ps", None).as_ref().and_then(|all| all["models"].as_array()) {
                open.push("Ollama");
                models.extend(all.iter().map(|one| json!({ "from": "Ollama", "id": or(&one["name"], json!("")), "size": or(&one["size"], json!(0)), "gpu": or(&one["size_vram"], json!(0)), "until": or(&one["expires_at"], json!("")), "can": true })));
            }
            if let Some(all) = ask(STUDIO, "/api/v0/models", None).as_ref().and_then(|all| all["data"].as_array()) {
                open.push("LM Studio");
                // 它不说占多少内存，就不写
                models.extend(all.iter().filter(|one| one["state"] == "loaded").map(|one| json!({ "from": "LM Studio", "id": or(&one["id"], json!("")), "size": 0, "gpu": 0, "until": "", "can": lms().exists() })));
            }
            Ok(json!({ "models": models, "open": open }))
        }),
        ("unload", |args| {
            let [from, model] = args else { return Err(Problem::new("没有这个模型", "No such model")) };
            if from == "Ollama" {
                ask(OLLAMA, "/api/generate", Some(&json!({ "model": model, "keep_alive": 0 }))).ok_or_else(|| Problem::new("Ollama 没有答应卸载", "Ollama refused to unload it"))?;
            } else {
                let done = run(&lms().to_string_lossy(), &["unload", model])?;
                if !done.ok {
                    return Err(Problem(if done.err.is_empty() { done.out } else { done.err }.trim().into()));
                }
            }
            Ok(json!(true))
        }),
    ])
}

#[test]
fn reads_only_good_answers() {
    assert_eq!(read(b"HTTP/1.0 200 OK\r\nA: b\r\n\r\n{\"a\":1}"), Some(json!({ "a": 1 })));
    assert_eq!(read(b"HTTP/1.1 404 Not Found\r\n\r\n{}"), None);
    assert_eq!(read(b"HTTP/1.1 200"), None);
}
