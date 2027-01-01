//! 通过网络接口问：Anthropic 的、OpenAI 样式的（国内几家、OpenRouter、本机的 Ollama 都是）、ChatGPT 套餐用的 Responses。

use std::{collections::BTreeMap, path::Path, time::Duration};

use serde_json::{Value, json};
use tool::{base64, net::reqwest::{RequestBuilder, Response, Url}, pictures};

use crate::{Answer, Ask, Done, Link, Trouble, add, blocking, client, command, login, use_tool, words};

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
    let wrong = || Trouble::new("address", "接口地址无效。地址应以 https:// 开头；本机和局域网地址可以使用 http://", "That address isn’t valid. It must start with https://, or http:// for this computer and your local network");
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
        return Err(Trouble::new("other", "Windows 无法读取此图片格式，请先转换为 JPG 或 PNG", "This image can’t be read on Windows. Convert it to JPG or PNG first"));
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
    if !ask.tools.is_empty() {
        let schema = |one: &Value| one["inputSchema"].clone();
        out["tools"] = ask.tools.iter().map(|one| match style {
            Style::Anthropic => json!({ "name": one["name"], "description": one["description"], "input_schema": schema(one) }),
            Style::Chat => json!({ "type": "function", "function": { "name": one["name"], "description": one["description"], "parameters": schema(one) } }),
            Style::Responses => json!({ "type": "function", "name": one["name"], "description": one["description"], "parameters": schema(one), "strict": false }),
        }).collect();
        if style == Style::Responses {
            // 那边不存，想过的要自己带回去
            out["include"] = json!(["reasoning.encrypted_content"]);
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
        ("limit", format!("此账号的套餐不支持在这里使用，需要 Plus 或 Pro"), "This account’s plan can’t be used here. It needs Plus or Pro".into())
    } else if code == 402 || code == 429 || has(&["credit balance", "insufficient", "usage_limit", "quota", "rate_limit"]) {
        ("limit", format!("{name} 的用量已达上限或余额不足"), format!("{name} is out of usage or credit"))
    } else if has(&["context_length", "context window", "too long", "too many tokens"]) || code == 413 {
        ("long", format!("内容过长，超出 {name} 的限制"), format!("That’s too long for {name}"))
    } else if code == 401 && login {
        ("signin", format!("需要重新登录 {name}"), format!("Sign in to {name} again"))
    } else if code == 401 || code == 403 {
        ("key", format!("{name} 拒绝了此密钥，密钥可能无效或没有权限"), format!("{name} rejected this key. It may be invalid or lack permission"))
    } else if code == 404 {
        ("model", format!("{name} 没有此模型，或接口地址有误"), format!("{name} has no such model, or the address is wrong"))
    } else if code >= 500 {
        ("busy", format!("{name} 当前繁忙，请稍后再试"), format!("{name} is overloaded. Try again in a moment"))
    } else {
        ("other", format!("{name} 拒绝了请求"), format!("{name} refused the request"))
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
    /// 它说的几块，原样留着：用了能力以后要连同结果一起还给它，想的那些也不能丢。
    blocks: BTreeMap<u64, Value>,
}
/// 它要用的一项能力。
struct Call {
    id: String,
    name: String,
    /// 写得不对的是空的。
    input: Option<Value>,
}
/// 把陆续到的一截接在后面。
fn grow(to: &mut Value, more: &Value) {
    if let Some(more) = more.as_str() {
        *to = json!(format!("{}{more}", to.as_str().unwrap_or_default()));
    }
}
impl Heard {
    /// 不是给用户看的字：要用哪项能力，和要带回去的。
    fn keep(&mut self, style: Style, d: &Value) {
        let at = |key: &str| d[key].as_u64().unwrap_or_default();
        match style {
            Style::Anthropic if d["type"] == "content_block_start" => _ = self.blocks.insert(at("index"), d["content_block"].clone()),
            Style::Anthropic if d["type"] == "content_block_delta" => {
                let Some(block) = self.blocks.get_mut(&at("index")) else { return };
                for key in ["text", "thinking", "signature", "partial_json"] {
                    if d["delta"][key].is_string() {
                        grow(&mut block[key], &d["delta"][key]);
                    }
                }
            }
            Style::Chat => {
                for one in d["choices"][0]["delta"]["tool_calls"].as_array().into_iter().flatten() {
                    // 有的只来一次，不写第几个
                    let at = one["index"].as_u64().unwrap_or(self.blocks.len() as u64);
                    let block = self.blocks.entry(at).or_insert_with(|| json!({ "type": "function", "function": { "name": "", "arguments": "" } }));
                    for key in ["name", "arguments"] {
                        grow(&mut block["function"][key], &one["function"][key]);
                    }
                    for (key, value) in one.as_object().into_iter().flatten().filter(|(key, value)| !["index", "function", "type"].contains(&key.as_str()) && !value.is_null() && **value != "") {
                        block[key] = value.clone();
                    }
                }
            }
            Style::Responses if d["type"] == "response.output_item.done" => _ = self.blocks.insert(at("output_index"), d["item"].clone()),
            _ => {}
        }
    }
    fn calls(&self, style: Style) -> Vec<Call> {
        let read = |text: &Value| match text.as_str().unwrap_or_default().trim() {
            "" => Some(json!({})),
            text => serde_json::from_str(text).ok(),
        };
        self.blocks.values().filter_map(|one| {
            let (id, name, input) = match style {
                Style::Anthropic if one["type"] == "tool_use" => (&one["id"], &one["name"], read(&one["partial_json"])),
                Style::Chat => (&one["id"], &one["function"]["name"], read(&one["function"]["arguments"])),
                Style::Responses if one["type"] == "function_call" => (&one["call_id"], &one["name"], read(&one["arguments"])),
                _ => return None,
            };
            Some(Call { id: id.as_str().unwrap_or_default().into(), name: name.as_str()?.into(), input })
        }).collect()
    }
    /// 接在对话后面的：它刚说的，和每一项的结果。
    fn replies(mut self, style: Style, said: &str, thought: &str, results: &[(String, String)]) -> Vec<Value> {
        match style {
            Style::Anthropic => {
                let own: Vec<Value> = std::mem::take(&mut self.blocks).into_values().filter_map(|mut one| {
                    if one["type"] == "tool_use" {
                        let input = one["partial_json"].as_str().and_then(|text| serde_json::from_str(text).ok()).unwrap_or(json!({}));
                        one["input"] = input;
                        one.as_object_mut()?.remove("partial_json");
                    }
                    (one["type"] != "text" || one["text"] != "").then_some(one)
                }).collect();
                let made: Vec<Value> = results.iter().map(|(id, text)| json!({ "type": "tool_result", "tool_use_id": id, "content": text })).collect();
                vec![json!({ "role": "assistant", "content": own }), json!({ "role": "user", "content": made })]
            }
            Style::Chat => {
                let mut own = json!({ "role": "assistant", "content": if said.is_empty() { Value::Null } else { json!(said) }, "tool_calls": self.blocks.values().collect::<Vec<_>>() });
                // DeepSeek、Kimi 想过的要带回去，不然不接着答
                if !thought.is_empty() {
                    own["reasoning_content"] = json!(thought);
                }
                std::iter::once(own).chain(results.iter().map(|(id, text)| json!({ "role": "tool", "tool_call_id": id, "content": text }))).collect()
            }
            Style::Responses => {
                let own = std::mem::take(&mut self.blocks).into_values().filter(|one| one["type"] != "reasoning" || one["encrypted_content"].is_string()).map(|mut one| {
                    if let Some(one) = one.as_object_mut() {
                        one.remove("id"); // 那边没存，按编号找不到
                    }
                    one
                });
                own.chain(results.iter().map(|(id, text)| json!({ "type": "function_call_output", "call_id": id, "output": text }))).collect()
            }
        }
    }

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

/// 一次提问里最多来回几次。
const MOST_ROUNDS: usize = 12;
const CUT: [&str; 4] = ["max_tokens", "length", "max_output_tokens", "model_context_window_exceeded"];

/// 边收边说。它要用能力的，请 Atlas 做完，把结果交回去接着答。
pub async fn ask(ask: Ask) -> Done<Answer> {
    if ask.model.is_empty() {
        return Err(Trouble::new("model", "尚未选择模型", "Choose a model first"));
    }
    let style = style(&ask.link.kind);
    // 大图要画一会儿，不占着收字的线程
    let (ask, mut body) = blocking(move || { let body = body(&ask)?; Ok((ask, body)) }).await?;
    let mut total = Answer::default();
    let mut spoke = false;
    for round in 0..MOST_ROUNDS {
        let (heard, said, thought) = hear(&ask, style, &body, spoke).await?;
        total.used = [total.used[0] + heard.used[0], total.used[1] + heard.used[1]];
        total.cost = heard.cost.map(|cost| cost + total.cost.unwrap_or_default()).or(total.cost);
        spoke |= heard.any;
        total.cut = CUT.contains(&heard.stop.as_str());
        let calls = if ask.tools.is_empty() || total.cut { vec![] } else { heard.calls(style) };
        if calls.is_empty() {
            // 用过能力以后，有的不再多说一句
            if !spoke && round == 0 {
                return Err(Trouble::new("other", format!("{} 没有返回内容", ask.link.name), format!("{} didn’t return anything", ask.link.name)));
            }
            return Ok(total);
        }
        let mut results = vec![];
        for call in calls {
            let text = match &call.input {
                Some(input) => use_tool(&ask.id, &call.name, input).await,
                None => "The input was not valid JSON.".into(),
            };
            results.push((call.id, text));
        }
        let place = if style == Style::Responses { "input" } else { "messages" };
        if let Some(all) = body[place].as_array_mut() {
            all.extend(heard.replies(style, &said, &thought, &results));
        }
    }
    total.cut = true;
    Ok(total)
}

/// 问一次，听完。返回听到的、说给用户的和它想的。`again` 是前面已经说过话了。
async fn hear(ask: &Ask, style: Style, body: &Value, again: bool) -> Done<(Heard, String, String)> {
    let url = address(&ask.link.base, match style { Style::Anthropic => "/v1/messages", Style::Chat => "/chat/completions", Style::Responses => "/responses" })?;
    let key = key(&ask.id, &ask.link).await?;
    let mut request = sign(client(is_near(&url)).post(url), &ask.link, &key);
    if official(&ask.link, &ask.model) {
        request = request.header("anthropic-beta", "server-side-fallback-2026-07-01");
    }
    let mut answer = request.body(body.to_string()).send().await?;
    let code = answer.status().as_u16();
    if code != 200 {
        let data = all(answer, 8000).await.unwrap_or_default();
        return Err(failure(&ask.link, code, &data));
    }
    let broken = || Trouble::new("broken", "回答未完成，连接已中断", "The connection dropped before the answer finished");
    let (mut heard, mut rest, mut said, mut thought) = (Heard::default(), vec![], String::new(), String::new());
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
            if !ask.tools.is_empty() {
                heard.keep(style, &d);
                thought.push_str(d["choices"][0]["delta"]["reasoning_content"].as_str().unwrap_or_default());
            }
            if let Some(text) = heard.line(style, &d) {
                // 做完一项接着说的，另起一段
                if again && said.is_empty() {
                    add(&ask.id, "\n\n");
                }
                said.push_str(&text);
                add(&ask.id, &text);
            }
        }
        if part.is_none() {
            break;
        }
    }
    if heard.stop == "refusal" || heard.stop == "content_filter" {
        return Err(Trouble::new("refused", format!("{} 拒绝回答此问题", ask.link.name), format!("{} declined to answer this", ask.link.name)));
    }
    // 没说完的能力不能做：参数可能只到了一半
    if !heard.complete && (heard.any || !heard.blocks.is_empty()) {
        return Err(broken());
    }
    Ok((heard, said, thought))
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
    fn hands_back_what_it_said_with_the_results() {
        let results = [("c1".to_owned(), "好了".to_owned())];
        let hear = |style, all: &[Value]| {
            let mut heard = Heard::default();
            all.iter().for_each(|d| heard.keep(style, d));
            let call = heard.calls(style).pop().unwrap();
            assert_eq!((call.id.as_str(), call.name.as_str(), call.input), ("c1", "todo_add", Some(json!({ "title": "菜" }))));
            json!(heard.replies(style, "我来", "想", &results))
        };
        let made = hear(Style::Anthropic, &[
            json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "", "signature": "" } }), json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "signature_delta", "signature": "S" } }),
            json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } }),
            json!({ "type": "content_block_start", "index": 2, "content_block": { "type": "tool_use", "id": "c1", "name": "todo_add", "input": {} } }),
            json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "{\"title\":" } }), json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "\"菜\"}" } }),
        ]);
        assert_eq!(made[0]["content"], json!([{ "type": "thinking", "thinking": "", "signature": "S" }, { "type": "tool_use", "id": "c1", "name": "todo_add", "input": { "title": "菜" } }]));
        assert_eq!(made[1]["content"][0]["tool_use_id"], "c1");
        let part = |one: Value| json!({ "choices": [{ "delta": { "tool_calls": [one] } }] });
        let made = hear(Style::Chat, &[part(json!({ "index": 0, "id": "c1", "type": "function", "function": { "name": "todo_add", "arguments": "" }, "extra_content": { "google": 1 } })), part(json!({ "index": 0, "function": { "arguments": "{\"title\":\"菜\"}" } }))]);
        assert!(made[0]["tool_calls"][0]["extra_content"]["google"] == 1 && made[0]["reasoning_content"] == "想" && made[1]["tool_call_id"] == "c1", "{made}");
        let made = hear(Style::Responses, &[
            json!({ "type": "response.output_item.done", "output_index": 0, "item": { "type": "reasoning", "id": "r" } }),
            json!({ "type": "response.output_item.done", "output_index": 1, "item": { "type": "function_call", "id": "f", "call_id": "c1", "name": "todo_add", "arguments": "{\"title\":\"菜\"}" } }),
        ]);
        assert_eq!(made, json!([{ "type": "function_call", "call_id": "c1", "name": "todo_add", "arguments": "{\"title\":\"菜\"}" }, { "type": "function_call_output", "call_id": "c1", "output": "好了" }]));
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
    #[test]
    fn uses_a_tool_then_goes_on() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let (done, second) = crate::runtime().block_on(async {
            let door = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", door.local_addr().unwrap());
            let server = tokio::spawn(async move {
                let mut last = String::new();
                for said in [
                    r#"{"choices":[{"delta":{"content":"我记一下","tool_calls":[{"index":0,"id":"c1","function":{"name":"todo_add","arguments":"{}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":2}}"#,
                    r#"{"choices":[{"delta":{"content":"记好了"},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":3}}"#,
                ] {
                    let (mut line, _) = door.accept().await.unwrap();
                    let mut all = vec![];
                    // 头和正文可能分几次到
                    while !all.ends_with(b"}") {
                        if line.read_buf(&mut all).await.unwrap() == 0 {
                            break;
                        }
                    }
                    last = String::from_utf8(all).unwrap();
                    line.write_all(format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\ndata: {said}\n\ndata: [DONE]\n\n").as_bytes()).await.unwrap();
                }
                last
            });
            let mut ask = asked("openai", &base, "m");
            ask.id = "tools".into();
            ask.tools = vec![json!({ "name": "todo_add", "description": "Add", "inputSchema": { "type": "object" } })];
            let atlas = tokio::spawn(async {
                loop {
                    let n = crate::CALLS.lock().unwrap().keys().find(|(id, _)| id == "tools").map(|(_, n)| *n);
                    if let Some(n) = n {
                        return crate::answer("tools", n, "added".into());
                    }
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            });
            let done = super::ask(ask).await;
            atlas.await.unwrap();
            (done.unwrap(), server.await.unwrap())
        });
        assert_eq!((done.used, done.cut), ([30, 5], false), "两次的用量加在一起");
        assert!(second.contains(r#""role":"tool""#) && second.contains("added") && second.contains("我记一下"), "{second}");
    }
}
