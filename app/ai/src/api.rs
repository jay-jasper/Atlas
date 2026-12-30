//! 通过网络接口问：Anthropic 的、OpenAI 样式的（国内几家、OpenRouter、本机的 Ollama 都是）、ChatGPT 套餐用的 Responses。

use std::{path::Path, time::Duration};

use serde_json::{Value, json};
use tool::{base64, net::reqwest::{RequestBuilder, Response, Url}, pictures};

use crate::{Answer, Ask, Done, Link, Trouble, add, blocking, client, command, login, words};

#[derive(Clone, Copy, PartialEq)]
enum Style {
    Anthropic,
    Chat,
    Responses,
}
fn style(kind: &str) -> Style {
    match kind {
        "anthropic" | "console" => Style::Anthropic,
        "chatgpt" => Style::Responses,
        _ => Style::Chat,
    }
}
/// 本机和局域网可以不加密，别的地方一定要，不然密钥在路上谁都看得到。
fn is_near(url: &Url) -> bool {
    use std::net::IpAddr;
    let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']);
    match host.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
        Ok(IpAddr::V6(ip)) => ip.is_loopback() || ip.is_unique_local(),
        Err(_) => host == "localhost" || host.ends_with(".local"),
    }
}
/// 后面的 `/` 写不写都行。
pub fn address(base: &str, path: &str) -> Done<Url> {
    let wrong = || Trouble::new("address", "接口地址写得不对。要以 https:// 开头；这台电脑和局域网里的可以是 http://", "That address isn’t valid. It must start with https://, or http:// for this computer and your local network");
    let clean = base.trim_matches(|c: char| c == '/' || c.is_whitespace());
    let url = Url::parse(&format!("{clean}{path}")).map_err(|_| wrong())?;
    if url.has_host() && (url.scheme() == "https" || url.scheme() == "http" && is_near(&url)) { Ok(url) } else { Err(wrong()) }
}
/// 只有官方地址上的新模型支持“被安全规则拦下时换一个模型回答”。
fn official(link: &Link, model: &str) -> bool {
    link.base.contains("api.anthropic.com") && ["claude-opus-5", "claude-sonnet-5-", "claude-fable-5-"].iter().any(|start| model.starts_with(start))
}
/// 现在能用的密钥或令牌。快过期的先换新的。
async fn key(id: &str, link: &Link) -> Done<String> {
    match link.kind.as_str() {
        "chatgpt" => login::token(id, &link.secret).await,
        "console" => blocking(command::console_token).await,
        _ => Ok(link.secret.clone()),
    }
}
fn sign(request: RequestBuilder, link: &Link, key: &str) -> RequestBuilder {
    let request = request.header("Content-Type", "application/json");
    let request = if style(&link.kind) == Style::Anthropic { request.header("anthropic-version", "2026-10-21") } else { request };
    if key.is_empty() {
        request
    } else if link.kind == "anthropic" {
        request.header("x-api-key", key)
    } else {
        request.header("Authorization", format!("Bearer {key}"))
    }
}

/// 太大的接口不收，也没有必要。以前的图可能已经删了，跳过。
pub fn picture(path: &str) -> Done<Option<String>> {
    let made = pictures::redraw(path, 1568).map(|png| base64(&png));
    if cfg!(windows) && made.is_none() && Path::new(path).exists() {
        return Err(Trouble::new("other", "Windows 上读不了这种图片，先转成 JPG 或 PNG", "This image can’t be read on Windows. Convert it to JPG or PNG first"));
    }
    Ok(made)
}
fn body(ask: &Ask) -> Done<Value> {
    let style = style(&ask.link.kind);
    let mut messages = vec![];
    if style == Style::Chat && !ask.system.is_empty() {
        messages.push(json!({ "role": "system", "content": ask.system }));
    }
    for turn in &ask.turns {
        let mut parts = vec![];
        for path in &turn.images {
            let Some(png) = picture(path)? else { continue };
            parts.push(match style {
                Style::Anthropic => json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": png } }),
                Style::Chat => json!({ "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{png}") } }),
                Style::Responses => json!({ "type": "input_image", "image_url": format!("data:image/png;base64,{png}") }),
            });
        }
        let content = if style == Style::Responses {
            parts.push(json!({ "type": if turn.role == "user" { "input_text" } else { "output_text" }, "text": words(&turn.text) }));
            json!(parts)
        } else if parts.is_empty() {
            json!(turn.text)
        } else {
            parts.push(json!({ "type": "text", "text": words(&turn.text) }));
            json!(parts)
        };
        messages.push(json!({ "role": turn.role, "content": content }));
    }
    let mut out = json!({ "model": ask.model, "stream": true });
    match style {
        Style::Anthropic => {
            out["messages"] = json!(messages);
            out["max_tokens"] = json!(if ask.model.starts_with("claude-haiku-4") || ask.model.starts_with("claude-3") { 8000 } else { 64000 });
            out["cache_control"] = json!({ "type": "ephemeral" });
            if !ask.system.is_empty() {
                out["system"] = json!(ask.system);
            }
            if official(&ask.link, &ask.model) {
                out["fallbacks"] = json!("default");
            }
        }
        Style::Chat => {
            out["messages"] = json!(messages);
            out["stream_options"] = json!({ "include_usage": true });
        }
        Style::Responses => {
            out["input"] = json!(messages);
            // 这条路不许存在对方那里，见 developers.openai.com/siwc
            out["store"] = json!(false);
            out["instructions"] = json!(if ask.system.is_empty() { "You are a helpful assistant." } else { &ask.system });
        }
    }
    Ok(out)
}

pub fn failure(link: &Link, code: u16, data: &[u8]) -> Trouble {
    let body: Value = serde_json::from_slice(data).unwrap_or_default();
    let said = ["message", "code"].iter().find_map(|key| body["error"][key].as_str()).or(body["error"].as_str()).or(body["message"].as_str()).or(body["detail"].as_str())
        .map_or_else(|| String::from_utf8_lossy(&data[..data.len().min(300)]).trim().to_owned(), str::to_owned);
    let kind = format!("{} {} {said}", body["error"]["code"], body["error"]["type"]).to_lowercase();
    let has = |all: &[&str]| all.iter().any(|one| kind.contains(one));
    let name = &link.name;
    let login = link.kind == "chatgpt" || link.kind == "console";
    let (why, zh, en) = if has(&["unsupported_country", "country, region", "not supported in your", "not available in your"]) {
        ("region", format!("{name} 在你所在的地区不提供服务"), format!("{name} isn’t available in your region"))
    } else if has(&["not_eligible"]) {
        ("limit", format!("这个账号的套餐不能在这里用，要 Plus 或 Pro"), "This account’s plan can’t be used here. It needs Plus or Pro".into())
    } else if code == 402 || code == 429 || has(&["credit balance", "insufficient", "usage_limit", "quota", "rate_limit"]) {
        ("limit", format!("{name} 的用量到上限了，或者余额不够"), format!("{name} is out of usage or credit"))
    } else if has(&["context_length", "context window", "too long", "too many tokens"]) || code == 413 {
        ("long", format!("内容太长，{name} 收不下"), format!("That’s too long for {name}"))
    } else if code == 401 && login {
        ("signin", format!("{name} 要重新登录"), format!("Sign in to {name} again"))
    } else if code == 401 || code == 403 {
        ("key", format!("{name} 不认这把密钥，或者它没有权限"), format!("{name} refused this key"))
    } else if code == 404 {
        ("model", format!("{name} 没有这个模型，或者地址不对"), format!("{name} has no such model, or the address is wrong"))
    } else if code >= 500 {
        ("busy", format!("{name} 现在忙不过来，过一会儿再试"), format!("{name} is overloaded. Try again in a moment"))
    } else {
        ("other", format!("{name} 没有答应"), format!("{name} refused the request"))
    };
    let trouble = Trouble::new(why, zh, en);
    // 对方的原话留在后面，查问题用得上
    Trouble { why, text: if said.is_empty() { trouble.text } else { format!("{}\n{said}", trouble.text) } }
}

/// 从一行里听出来的。
#[derive(Default)]
struct Heard {
    any: bool,
    stop: String,
    /// Responses 要等到这一句才算真的答完。
    complete: bool,
    used: [u64; 2],
    cost: Option<f64>,
}
impl Heard {
    fn line(&mut self, style: Style, d: &Value) -> Option<String> {
        let count = |value: &Value| value.as_u64().unwrap_or_default();
        let text = match style {
            Style::Anthropic => {
                if d["type"] == "message_start" {
                    let used = &d["message"]["usage"];
                    self.used[0] = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().map(|key| count(&used[key])).sum();
                }
                if d["type"] == "message_delta" {
                    self.used[1] = count(&d["usage"]["output_tokens"]);
                }
                if d["type"] == "message_stop" {
                    self.complete = true;
                }
                if let Some(why) = d["delta"]["stop_reason"].as_str() {
                    self.stop = why.into();
                }
                if d["delta"]["type"] == "text_delta" { d["delta"]["text"].as_str() } else { None }
            }
            Style::Chat => {
                if d["usage"].is_object() {
                    self.used = [count(&d["usage"]["prompt_tokens"]), count(&d["usage"]["completion_tokens"])];
                    self.cost = d["usage"]["cost"].as_f64();
                }
                if let Some(why) = d["choices"][0]["finish_reason"].as_str() {
                    self.stop = why.into();
                    self.complete = true;
                }
                d["choices"][0]["delta"]["content"].as_str()
            }
            Style::Responses => {
                if d["type"] == "response.completed" || d["type"] == "response.incomplete" {
                    let answer = &d["response"];
                    self.used = [count(&answer["usage"]["input_tokens"]), count(&answer["usage"]["output_tokens"])];
                    self.stop = answer["incomplete_details"]["reason"].as_str().unwrap_or_default().into();
                    self.complete = true;
                }
                if d["type"] == "response.output_text.delta" { d["delta"].as_str() } else { None }
            }
        };
        text.filter(|text| !text.is_empty()).map(|text| {
            self.any = true;
            text.to_owned()
        })
    }
}

async fn all(mut answer: Response, most: usize) -> Done<Vec<u8>> {
    let mut data = vec![];
    while data.len() <= most && let Some(part) = answer.chunk().await? {
        data.extend_from_slice(&part);
    }
    Ok(data)
}

/// 边收边说。
pub async fn ask(ask: Ask) -> Done<Answer> {
    if ask.model.is_empty() {
        return Err(Trouble::new("model", "还没选模型", "Pick a model first"));
    }
    let style = style(&ask.link.kind);
    let url = address(&ask.link.base, match style { Style::Anthropic => "/v1/messages", Style::Chat => "/chat/completions", Style::Responses => "/responses" })?;
    let key = key(&ask.id, &ask.link).await?;
    let mut request = sign(client(is_near(&url)).post(url), &ask.link, &key);
    if official(&ask.link, &ask.model) {
        request = request.header("anthropic-beta", "server-side-fallback-2026-07-01");
    }
    // 大图要画一会儿，不占着收字的线程
    let (ask, body) = blocking(move || { let body = body(&ask)?; Ok((ask, body)) }).await?;
    let mut answer = request.body(body.to_string()).send().await?;
    let code = answer.status().as_u16();
    if code != 200 {
        let data = all(answer, 8000).await.unwrap_or_default();
        return Err(failure(&ask.link, code, &data));
    }
    let broken = || Trouble::new("broken", "没答完，连接断了", "The connection dropped before the answer finished");
    let (mut heard, mut rest) = (Heard::default(), vec![]);
    loop {
        let part = answer.chunk().await.map_err(|_| broken())?;
        rest.extend_from_slice(part.as_deref().unwrap_or(b"\n"));
        while let Some(end) = rest.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = rest.drain(..=end).collect();
            let Some(line) = line.strip_prefix(b"data:") else { continue };
            if line.trim_ascii() == b"[DONE]" {
                heard.complete = true;
            }
            let Ok(d) = serde_json::from_slice::<Value>(line) else { continue };
            if d["type"] == "response.failed" {
                return Err(failure(&ask.link, 0, d["response"].to_string().as_bytes()));
            }
            if d["type"] == "error" || d["error"].is_object() {
                return Err(failure(&ask.link, 0, line));
            }
            if let Some(text) = heard.line(style, &d) {
                add(&ask.id, &text);
            }
        }
        if part.is_none() {
            break;
        }
    }
    if heard.stop == "refusal" || heard.stop == "content_filter" {
        return Err(Trouble::new("refused", format!("{} 不肯回答这个", ask.link.name), format!("{} declined to answer this", ask.link.name)));
    }
    if !heard.complete && heard.any {
        return Err(broken());
    }
    if !heard.any {
        return Err(Trouble::new("other", format!("{} 没有回答", ask.link.name), format!("{} sent nothing back", ask.link.name)));
    }
    Ok(Answer { cut: ["max_tokens", "length", "max_output_tokens", "model_context_window_exceeded"].contains(&heard.stop.as_str()), used: heard.used, cost: heard.cost, ..Answer::default() })
}

/// 有哪些模型。`id` 是接口认的，`name` 是给人看的。
pub async fn models(id: &str, link: &Link) -> Done<Value> {
    let url = address(&link.base, if style(&link.kind) == Style::Anthropic { "/v1/models?limit=1000" } else { "/models" })?;
    let key = key(id, link).await?;
    let answer = sign(client(is_near(&url)).get(url), link, &key).timeout(Duration::from_secs(20)).send().await?;
    let code = answer.status().as_u16();
    let data = all(answer, 16 << 20).await?;
    if code != 200 {
        return Err(failure(link, code, &data));
    }
    Ok(listed(&serde_json::from_slice(&data).unwrap_or_default()))
}
fn listed(body: &Value) -> Value {
    let all = body["data"].as_array().or(body["models"].as_array()).into_iter().flatten().filter(|one| one["visibility"].as_str().is_none_or(|how| how == "list"));
    all.filter_map(|one| {
        let id = one["id"].as_str().or(one["slug"].as_str())?.trim_start_matches("models/");
        Some(json!({ "id": id, "name": one["display_name"].as_str().or(one["name"].as_str()).unwrap_or(id) }))
    }).collect()
}

/// 这台电脑上开着的 Ollama 和 LM Studio。
pub async fn near() -> Value {
    let mut found = vec![];
    for (preset, base) in [("ollama", "http://127.0.0.1:11434/v1"), ("lmstudio", "http://127.0.0.1:1234/v1")] {
        let answer = client(true).get(format!("{base}/models")).timeout(Duration::from_secs(1)).send().await;
        if let Ok(answer) = answer && answer.status().is_success() && let Ok(data) = all(answer, 1 << 20).await && let Ok(body) = serde_json::from_slice::<Value>(&data) && body["data"].is_array() {
            found.push(json!({ "preset": preset, "models": listed(&body) }));
        }
    }
    json!(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asked(kind: &str, base: &str, model: &str) -> Ask {
        Ask::new(&json!({ "id": "1", "model": model, "system": "S", "link": { "kind": kind, "base": base, "name": "X" }, "turns": [{ "role": "user", "text": "a" }, { "role": "assistant", "text": "b" }, { "role": "user", "text": "c" }] }))
    }
    #[test]
    fn keys_never_travel_in_the_open() {
        for good in ["https://api.example.com/v1/", "http://127.0.0.1:11434/v1", "http://localhost:1234", "http://192.168.1.8:8000", "http://[::1]:80", "http://box.local"] {
            assert!(address(good, "/models").is_ok(), "{good}");
        }
        for bad in ["http://api.example.com", "http://127.0.0.1.example.com", "http://localhost.example.com", "ftp://x", "file:///etc/passwd", "", "api.example.com"] {
            assert!(address(bad, "/models").is_err(), "{bad}");
        }
        assert_eq!(address(" https://a.b/v1/ ", "/models").unwrap().as_str(), "https://a.b/v1/models");
    }
    #[test]
    fn writes_what_each_kind_expects() {
        let one = body(&asked("anthropic", "https://api.anthropic.com", "claude-opus-5-6")).unwrap();
        assert!(one["fallbacks"] == "default" && one["system"] == "S" && one["messages"].as_array().unwrap().len() == 3 && one.get("temperature").is_none());
        assert!(body(&asked("anthropic", "https://relay.example.com", "claude-opus-5-6")).unwrap().get("fallbacks").is_none());
        assert_eq!(body(&asked("openai", "", "m")).unwrap()["messages"][0], json!({ "role": "system", "content": "S" }));
        let plan = body(&asked("chatgpt", "", "m")).unwrap();
        assert!(plan["store"] == false && plan["stream"] == true && plan["instructions"] == "S" && plan.get("max_output_tokens").is_none());
        assert_eq!((&plan["input"][0]["content"][0]["type"], &plan["input"][1]["content"][0]["type"]), (&json!("input_text"), &json!("output_text")));
    }
    #[test]
    fn hears_each_kind_and_what_it_cost() {
        let mut hear = Heard::default();
        hear.line(Style::Anthropic, &json!({ "type": "message_start", "message": { "usage": { "input_tokens": 3, "cache_read_input_tokens": 4 } } }));
        assert_eq!(hear.line(Style::Anthropic, &json!({ "delta": { "type": "text_delta", "text": "你" } })).as_deref(), Some("你"));
        assert_eq!(hear.line(Style::Anthropic, &json!({ "delta": { "type": "thinking_delta", "thinking": "嗯" } })), None);
        hear.line(Style::Anthropic, &json!({ "type": "message_delta", "delta": { "stop_reason": "max_tokens" }, "usage": { "output_tokens": 9 } }));
        assert_eq!((hear.used, hear.stop.as_str()), ([7, 9], "max_tokens"));
        let mut hear = Heard::default();
        assert_eq!(hear.line(Style::Chat, &json!({ "choices": [{ "delta": { "content": "a" } }] })).as_deref(), Some("a"));
        hear.line(Style::Chat, &json!({ "choices": [], "usage": { "prompt_tokens": 1, "completion_tokens": 2, "cost": 0.5 } }));
        assert_eq!((hear.used, hear.cost), ([1, 2], Some(0.5)));
        let mut hear = Heard::default();
        assert_eq!(hear.line(Style::Responses, &json!({ "type": "response.output_text.delta", "delta": "b" })).as_deref(), Some("b"));
        assert!(!hear.complete);
        hear.line(Style::Responses, &json!({ "type": "response.completed", "response": { "usage": { "input_tokens": 5, "output_tokens": 6 } } }));
        assert!(hear.complete && hear.used == [5, 6]);
    }
    #[test]
    fn says_what_went_wrong() {
        let why = |kind: &str, code, said: &str| failure(&Link { kind: kind.into(), name: "X".into(), ..Link::default() }, code, said.as_bytes()).why;
        assert_eq!(why("openai", 401, r#"{"error":{"message":"Incorrect API key"}}"#), "key");
        assert_eq!(why("chatgpt", 401, "{}"), "signin");
        assert_eq!(why("openai", 403, r#"{"error":{"code":"unsupported_country_region_territory","message":"no"}}"#), "region");
        assert_eq!(why("anthropic", 400, r#"{"error":{"message":"Your credit balance is too low"}}"#), "limit");
        assert_eq!(why("chatgpt", 0, r#"{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"x"}}"#), "limit");
        assert_eq!(why("openai", 400, r#"{"error":{"code":"context_length_exceeded","message":"x"}}"#), "long");
        assert_eq!((why("openai", 404, ""), why("openai", 529, "")), ("model", "busy"));
    }
    #[test]
    fn lists_models_from_every_shape() {
        assert_eq!(listed(&json!({ "data": [{ "id": "models/a" }, { "id": "b", "display_name": "B" }] })), json!([{ "id": "a", "name": "a" }, { "id": "b", "name": "B" }]));
        assert_eq!(listed(&json!({ "models": [{ "slug": "x", "display_name": "X", "visibility": "list" }, { "slug": "y", "visibility": "hide" }] })), json!([{ "id": "x", "name": "X" }]));
    }
    /// 开一个假的服务，回一次 `answer`，返回它的地址。
    async fn fake(answer: &'static str) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let door = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", door.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut line, _) = door.accept().await.unwrap();
            let mut all = vec![0; 1 << 16];
            _ = line.read(&mut all).await;
            _ = line.write_all(answer.as_bytes()).await;
        });
        base
    }
    #[test]
    fn asks_a_server_and_notices_when_it_hangs_up() {
        const HEAD: &str = "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n";
        let ask = |answer: String| crate::runtime().block_on(async { super::ask(asked("openai", &fake(answer.leak()).await, "m")).await });
        let word = "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n";
        let done = ask(format!("{HEAD}{word}data: {{\"choices\":[{{\"finish_reason\":\"length\"}}]}}\n\ndata: [DONE]\n\n")).unwrap();
        assert!(done.cut);
        assert_eq!(ask(format!("{HEAD}{word}")).err().unwrap().why, "broken");
        assert_eq!(ask("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n{}".into()).err().unwrap().why, "limit");
    }
}
