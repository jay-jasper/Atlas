//! 问 AI：Anthropic 接口、OpenAI 样式的接口（含 Ollama），或者本机装好的 claude、codex 命令。边答边说。

mod command;

use std::{collections::HashMap, fs, path::{Component, Path}, process::exit, time::Duration};

use command::{have, stop, stop_all};
use serde_json::{Value, json};
use tokio::{runtime::{Builder, Runtime}, task::AbortHandle};
use tool::{
    Problem, Result, base64, data_folder, give_up, given, listen,
    net::{ready, reqwest::{Client, RequestBuilder, Url}},
    on_leave, open_link, pictures, say, tell,
};

/// 一次提问。`kind` 是用什么：`anthropic`、`openai`、`claude`、`codex`。
#[derive(Default)]
struct Ask {
    id: String,
    kind: String,
    base: String,
    key: String,
    model: String,
    system: String,
    session: String,
    turns: Vec<Turn>,
}
struct Turn {
    role: String,
    text: String,
    images: Vec<String>,
}
impl Ask {
    fn new(d: &Value) -> Self {
        let word = |key: &str| d[key].as_str().unwrap_or("").to_owned();
        let turns = d["turns"].as_array().into_iter().flatten().map(|one| Turn {
            role: one["role"].as_str().unwrap_or("user").into(),
            text: one["text"].as_str().unwrap_or("").into(),
            images: one["images"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
        }).collect();
        Self { id: word("id"), kind: word("kind"), base: word("base"), key: word("key"), model: word("model"), system: word("system"), session: word("session"), turns }
    }
    fn anthropic(&self) -> bool {
        self.kind == "anthropic"
    }
    /// 只有官方地址上的新模型支持“被安全规则拦下时换一个模型回答”。
    fn official(&self) -> bool {
        self.base.contains("api.anthropic.com") && ["claude-opus-5", "claude-sonnet-5-", "claude-fable-5-"].iter().any(|start| self.model.starts_with(start))
    }
    fn headers(&self, request: RequestBuilder) -> RequestBuilder {
        let request = request.header("Content-Type", "application/json");
        if self.anthropic() {
            request.header("x-api-key", &self.key).header("anthropic-version", "2026-10-21")
        } else if self.key.is_empty() {
            request
        } else {
            request.header("Authorization", format!("Bearer {}", self.key))
        }
    }
    fn body(&self) -> Result<Value> {
        let mut messages = vec![];
        if !self.anthropic() && !self.system.is_empty() {
            messages.push(json!({ "role": "system", "content": self.system }));
        }
        for turn in &self.turns {
            let mut parts = vec![];
            for path in &turn.images {
                let Some(png) = picture(path)? else { continue };
                parts.push(if self.anthropic() {
                    json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": png } })
                } else {
                    json!({ "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{png}") } })
                });
            }
            messages.push(if parts.is_empty() {
                json!({ "role": turn.role, "content": turn.text })
            } else {
                parts.push(json!({ "type": "text", "text": words(&turn.text) }));
                json!({ "role": turn.role, "content": parts })
            });
        }
        let mut out = json!({ "model": self.model, "stream": true, "messages": messages });
        if self.anthropic() {
            out["max_tokens"] = json!(64000);
            out["cache_control"] = json!({ "type": "ephemeral" });
            if !self.system.is_empty() {
                out["system"] = json!(self.system);
            }
            if self.official() {
                out["fallbacks"] = json!("default");
            }
        }
        Ok(out)
    }
}
fn words(text: &str) -> String {
    if text.is_empty() { say("看这张图", "Look at this image") } else { text.into() }
}
/// 太大的接口不收，也没有必要。以前的图可能已经删了，跳过。
fn picture(path: &str) -> Result<Option<String>> {
    let made = pictures::redraw(path, 1568).map(|png| base64(&png));
    if cfg!(windows) && made.is_none() && Path::new(path).exists() {
        return Err(Problem::new("Windows 上读不了这种图片，先转成 JPG 或 PNG", "This image can’t be read on Windows. Convert it to JPG or PNG first"));
    }
    Ok(made)
}
fn failure(code: u16, data: &[u8]) -> Problem {
    let body: Value = serde_json::from_slice(data).unwrap_or_default();
    let said = body["error"]["message"].as_str().or(body["error"].as_str()).or(body["message"].as_str())
        .map_or_else(|| String::from_utf8_lossy(&data[..data.len().min(300)]).into_owned(), str::to_owned);
    match code {
        401 | 403 => Problem::new(format!("密钥不对，或者没有权限：{said}"), format!("The key was refused: {said}")),
        404 => Problem::new(format!("没有这个模型或地址：{said}"), format!("No such model or address: {said}")),
        429 => Problem::new(format!("太频繁，或者额度用完了：{said}"), format!("Too many requests, or out of credit: {said}")),
        _ => Problem::new(format!("对方回了 {code}：{said}"), format!("The service answered {code}: {said}")),
    }
}
/// `…/v1` 写不写都行。
fn address(base: &str, path: &str) -> Result<Url> {
    let clean = base.trim_matches(['/', ' ', '\n']);
    Url::parse(&format!("{clean}{path}")).ok().filter(|url| url.has_host() && matches!(url.scheme(), "http" | "https")).ok_or_else(|| Problem::new("接口地址写得不对", "That address isn’t valid"))
}
fn client() -> Client {
    ready();
    // 想很久的模型两分钟里总会说点什么；一个回答最长一小时
    Client::builder().cookie_store(true).connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(120)).timeout(Duration::from_secs(3600)).build().expect("网络")
}

/// 接口：边收边说。
async fn stream(net: Client, ask: Ask) -> Result<()> {
    if ask.model.is_empty() {
        return Err(Problem::new("还没选模型", "Pick a model first"));
    }
    let mut request = ask.headers(net.post(address(&ask.base, if ask.anthropic() { "/v1/messages" } else { "/chat/completions" })?));
    if ask.official() {
        request = request.header("anthropic-beta", "server-side-fallback-2026-07-01");
    }
    // 大图要画一会儿，不占着收字的线程
    let (ask, body) = tokio::task::spawn_blocking(move || { let body = ask.body(); (ask, body) }).await.map_err(|error| Problem(error.to_string()))?;
    let mut answer = request.body(body?.to_string()).send().await?;
    let code = answer.status().as_u16();
    let broken = |error: tool::net::reqwest::Error| if error.is_timeout() { error.into() } else { Problem::new("回答到一半断了", "The connection dropped partway") };
    let mut rest = vec![];
    if code != 200 {
        while rest.len() <= 8000 && let Some(part) = answer.chunk().await.map_err(broken)? {
            rest.extend_from_slice(&part);
        }
        return Err(failure(code, &rest));
    }
    let (mut stop, mut any) = (String::new(), false);
    loop {
        let part = answer.chunk().await.map_err(broken)?;
        rest.extend_from_slice(part.as_deref().unwrap_or(b"\n"));
        while let Some(end) = rest.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = rest.drain(..=end).collect();
            let Some(line) = line.strip_prefix(b"data:") else { continue };
            let Ok(d) = serde_json::from_slice::<Value>(line) else { continue };
            if d["type"] == "error" || d["error"].is_object() {
                return Err(failure(0, line));
            }
            let (text, why) = if ask.anthropic() {
                let delta = &d["delta"];
                (if delta["type"] == "text_delta" { &delta["text"] } else { &Value::Null }, &delta["stop_reason"])
            } else {
                let choice = &d["choices"][0];
                (&choice["delta"]["content"], &choice["finish_reason"])
            };
            if let Some(why) = why.as_str() {
                stop = why.into();
            }
            if let Some(text) = text.as_str().filter(|text| !text.is_empty()) {
                any = true;
                tell(&json!({ "id": ask.id, "add": text }));
            }
        }
        if part.is_none() {
            break;
        }
    }
    if stop == "refusal" || stop == "content_filter" {
        return Err(Problem::new("模型不肯回答这个", "The model declined to answer this"));
    }
    if !any {
        return Err(Problem::new("模型没有回答", "The model sent nothing back"));
    }
    tell(&json!({ "id": ask.id, "done": true, "cut": stop == "max_tokens" || stop == "length" }));
    Ok(())
}
async fn models(d: Value) -> Result<Value> {
    let ask = Ask::new(&d);
    let url = address(&ask.base, if ask.anthropic() { "/v1/models?limit=1000" } else { "/models" })?;
    let answer = ask.headers(client().get(url)).timeout(Duration::from_secs(15)).send().await?;
    let code = answer.status().as_u16();
    let data = answer.bytes().await?;
    if code != 200 {
        return Err(failure(code, &data));
    }
    let body: Value = serde_json::from_slice(&data)?;
    Ok(body["data"].as_array().into_iter().flatten().filter_map(|one| one["id"].as_str()).collect())
}

/// 框选截一张图；按 Esc 就没有文件，回空的。
#[cfg(target_os = "macos")]
fn shot() -> Result<Value> {
    let folder = data_folder().join("images");
    fs::create_dir_all(&folder)?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |at| at.as_nanos());
    let file = folder.join(format!("{stamp}.png"));
    tool::run("/usr/sbin/screencapture", &["-i", "-x", &file.to_string_lossy()])?;
    Ok(if file.exists() { json!(file) } else { json!("") })
}
#[cfg(not(target_os = "macos"))]
fn shot() -> Result<Value> {
    Err(Problem::new("Windows 上还不能从这里截图。先用 Win+Shift+S 截好存成文件，再把文件放进来", "Taking a screenshot from here isn’t available on Windows yet. Capture with Win+Shift+S, save it, then add the file"))
}
/// 删掉对话里带的截图。只删自己截的，用户自己的图片不动。
fn drop_shots(paths: &[String]) {
    let folder = data_folder().join("images");
    for path in paths.iter().map(Path::new).filter(|path| path.starts_with(&folder) && !path.components().any(|part| part == Component::ParentDir)) {
        let _ = fs::remove_file(path);
    }
}

fn failed(id: &str, problem: &Problem) {
    tell(&json!({ "id": id, "failed": problem.0 }));
}
fn runtime() -> Runtime {
    Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("线程")
}
fn stay() {
    let (threads, net) = (runtime(), client());
    let mut asking: HashMap<String, AbortHandle> = HashMap::new();
    on_leave(stop_all);
    listen(|d| {
        if let Some(id) = d["cancel"].as_str() {
            if let Some(one) = asking.remove(id) {
                one.abort();
            }
            return stop(id);
        }
        let ask = Ask::new(&d);
        let id = ask.id.clone();
        if ask.kind == "claude" || ask.kind == "codex" {
            return command::start(ask);
        }
        asking.retain(|_, one| !one.is_finished());
        let job = stream(net.clone(), ask);
        asking.insert(id.clone(), threads.spawn(async move { if let Err(problem) = job.await { failed(&id, &problem) } }).abort_handle());
    });
    stop_all();
}
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let answer = match args.first().map(String::as_str) {
        Some("models") => given().and_then(|text| runtime().block_on(models(serde_json::from_str(&text).unwrap_or_default()))),
        Some("have") => Ok(have()),
        Some("shot") => shot(),
        Some("drop") => { drop_shots(&args[1..]); Ok(json!(true)) }
        Some("open") => {
            let _ = open_link(args.last().map_or("", String::as_str));
            exit(0)
        }
        _ => { stay(); exit(0) }
    };
    match answer {
        Ok(value) => tell(&value),
        Err(problem) => give_up(&problem),
    }
}
