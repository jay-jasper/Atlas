//! 替工具登录网站：在用户自己的浏览器里登录、同意，再把令牌换回来。令牌交给 Atlas 存，不给工具，见 `tools/safe.rs`。
//! 两种走法：跳回这台电脑上临时开的端口（带 PKCE），或者给用户看一串码、等他在网页上填（`device`）。

use std::{
    collections::HashMap,
    io::{Read, Write},
    net::TcpListener,
    thread,
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::net::reqwest::{Method, Url};

use super::{Ask, body, wait};
use crate::{Done, Trouble, Work};

const WAIT: Duration = Duration::from_secs(5 * 60);
/// 这几样由这里写，工具不能换成别的。
const OURS: [&str; 8] = ["response_type", "client_id", "redirect_uri", "scope", "state", "code_challenge", "code_challenge_method", "response_mode"];

fn word<'a>(data: &'a Value, name: &str) -> &'a str {
    data[name].as_str().unwrap_or_default()
}
fn random() -> String {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).expect("随机数");
    URL_SAFE_NO_PAD.encode(bytes)
}
fn form(all: &[(&str, &str)]) -> String {
    let mut url = Url::parse("a:/").expect("写死的");
    url.query_pairs_mut().extend_pairs(all.iter().filter(|(_, value)| !value.is_empty()));
    url.query().unwrap_or_default().to_owned()
}
/// 向网站要一样。对方说不行的在 `error` 里，不算没连上。
fn post(data: &Value, url: &str, all: &[(&str, &str)], work: &Work) -> Done {
    let mut data = json!({ "url": url, "to": data["to"], "headers": { "Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded" } });
    // `to.host` 是拿换令牌的网址核对过的；要码的网址可能在另一台，能不能去由 `Way` 看
    data["to"]["host"] = json!(Url::parse(url).ok().and_then(|url| url.host_str().map(str::to_owned)));
    let ask = Ask::new(&data, Method::POST, Duration::from_secs(40))?;
    wait(work, async {
        let (_, answer) = ask.send(Some(form(all))).await?;
        let status = answer.status();
        let all = body(answer).await?;
        // 有的网站只会按表单的写法回答
        let told = serde_json::from_slice::<Value>(&all).ok().filter(Value::is_object).unwrap_or_else(|| {
            let text = String::from_utf8_lossy(&all);
            Url::parse(&format!("a:/?{}", text.trim())).map(|url| url.query_pairs().map(|(name, value)| (name.into_owned(), json!(value))).collect::<serde_json::Map<_, _>>().into()).unwrap_or_default()
        });
        match told["error"].is_string() || status.is_success() {
            true => Ok(told),
            false => Err(Trouble(format!("failed:status {}", status.as_u16()))),
        }
    })
}
/// 给 Atlas 存的。没有令牌就是没成。
fn kept(told: &Value) -> Done {
    if told["access_token"].as_str().is_none_or(str::is_empty) {
        return Err(Trouble(if word(told, "error") == "access_denied" { "failed:signIn.refused" } else { "failed:signIn.lost" }.into()));
    }
    let seconds = told["expires_in"].as_u64().or_else(|| told["expires_in"].as_str()?.parse().ok());
    Ok(json!({ "access": told["access_token"], "refresh": told["refresh_token"], "seconds": seconds, "scope": told["scope"] }))
}

pub fn sign_in(data: &Value, work: &Work) -> Done {
    with(data, work, &|url| _ = tool::open_link(url))
}
fn with(data: &Value, work: &Work, open: &dyn Fn(&str)) -> Done {
    if data["device"].is_string() { by_code(data, work) } else { by_browser(data, work, open) }
}
fn scopes(data: &Value) -> String {
    data["scopes"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")
}

// ---- 跳回来 ----

fn by_browser(data: &Value, work: &Work, open: &dyn Fn(&str)) -> Done {
    let bad = || Trouble("failed:address".into());
    let mut page = Url::parse(word(data, "authorize")).ok().filter(|url| url.scheme() == "https" || cfg!(test)).ok_or_else(bad)?;
    let mut back = Url::parse(data["redirect"].as_str().unwrap_or("http://127.0.0.1/callback")).map_err(|_| bad())?;
    if back.scheme() != "http" || !matches!(back.host_str(), Some("127.0.0.1" | "localhost")) {
        return Err(bad());
    }
    let door = TcpListener::bind(("127.0.0.1", back.port().unwrap_or(0))).map_err(|_| Trouble("failed:signIn.port".into()))?;
    door.set_nonblocking(true)?;
    _ = back.set_port(Some(door.local_addr()?.port()));
    let (state, verifier) = (random(), random());
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
    {
        let scope = scopes(data);
        let mut all = page.query_pairs_mut();
        all.extend_pairs([("response_type", "code"), ("client_id", word(data, "client")), ("redirect_uri", back.as_str()), ("state", &state), ("code_challenge", &challenge), ("code_challenge_method", "S256")]);
        if !scope.is_empty() {
            all.append_pair("scope", &scope);
        }
        all.extend_pairs(super::pairs(&data["params"]).filter(|(name, _)| !OURS.contains(name)));
    }
    open(page.as_str());
    let came = come_back(&door, back.path(), &state, word(data, "language").starts_with("zh"), work)?;
    let Some(code) = came.get("code") else { return Err(Trouble("failed:signIn.refused".into())) };
    kept(&post(data, word(data, "url"), &[("grant_type", "authorization_code"), ("code", code), ("redirect_uri", back.as_str()), ("client_id", word(data, "client")), ("client_secret", word(data, "clientSecret")), ("code_verifier", &verifier)], work)?)
}
/// 等浏览器回来。别的网页、别的程序也能连这个端口，所以要对得上 `state`。
fn come_back(door: &TcpListener, path: &str, state: &str, chinese: bool, work: &Work) -> Result<HashMap<String, String>, Trouble> {
    let until = Instant::now() + WAIT;
    while !work.stopped() {
        if Instant::now() > until {
            return Err(Trouble("failed:signIn.late".into()));
        }
        let Ok((mut line, _)) = door.accept() else {
            thread::sleep(Duration::from_millis(60));
            continue;
        };
        // 只连不说话的不能一直占着
        _ = line.set_nonblocking(false);
        _ = line.set_read_timeout(Some(Duration::from_secs(3)));
        let mut asked = vec![0; 16 << 10];
        let mut size = 0;
        while !asked[..size].windows(2).any(|two| two == b"\r\n") {
            match line.read(&mut asked[size..]) {
                Ok(more @ 1..) => size += more,
                _ => break,
            }
        }
        let found = heard(&asked[..size], path, state);
        let (zh, en) = match &found {
            Some(found) if found.contains_key("code") => ("登录好了，可以关掉这一页。", "You’re signed in. You can close this page."),
            Some(_) => ("没有登录。可以关掉这一页。", "Not signed in. You can close this page."),
            None => ("这里什么都没有。", "Nothing here."),
        };
        let page = format!("<!doctype html><meta charset=utf-8><title>Atlas</title><body style='font:17px -apple-system,sans-serif;display:grid;place-items:center;height:90vh'>{}", if chinese { zh } else { en });
        let head = if found.is_some() { "200 OK" } else { "404 Not Found" };
        _ = line.write_all(format!("HTTP/1.1 {head}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{page}", page.len()).as_bytes());
        if let Some(found) = found {
            return Ok(found);
        }
    }
    Err(Trouble("failed:stopped".into()))
}
fn heard(asked: &[u8], path: &str, state: &str) -> Option<HashMap<String, String>> {
    let target = std::str::from_utf8(asked).ok()?.lines().next()?.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse(&format!("http://127.0.0.1{target}")).ok().filter(|url| url.path() == path)?;
    let all: HashMap<String, String> = url.query_pairs().into_owned().collect();
    (all.get("state").is_some_and(|got| got == state) && (all.contains_key("code") || all.contains_key("error"))).then_some(all)
}

// ---- 一串码 ----

fn by_code(data: &Value, work: &Work) -> Done {
    let client = word(data, "client");
    let told = post(data, word(data, "device"), &[("client_id", client), ("scope", &scopes(data))], work)?;
    let page = told["verification_uri"].as_str().or(told["verification_url"].as_str()).filter(|url| url.starts_with("https://") || cfg!(test));
    let (Some(code), Some(page), Some(device)) = (told["user_code"].as_str(), page, told["device_code"].as_str()) else { return Err(Trouble("failed:signIn.lost".into())) };
    work.say(json!({ "code": code, "page": page }));
    let mut every = Duration::from_secs(told["interval"].as_u64().unwrap_or(5).clamp(u64::from(!cfg!(test)), 60));
    let until = Instant::now() + Duration::from_secs(told["expires_in"].as_u64().unwrap_or(900).min(1800));
    loop {
        let next = Instant::now() + every;
        while Instant::now() < next {
            if work.stopped() {
                return Err(Trouble("failed:stopped".into()));
            }
            thread::sleep(Duration::from_millis(50));
        }
        if Instant::now() > until {
            return Err(Trouble("failed:signIn.late".into()));
        }
        let asked = post(data, word(data, "url"), &[("grant_type", "urn:ietf:params:oauth:grant-type:device_code"), ("device_code", device), ("client_id", client), ("client_secret", word(data, "clientSecret"))], work);
        match asked {
            Ok(told) => match word(&told, "error") {
                "authorization_pending" => {}
                "slow_down" => every += Duration::from_secs(5),
                "expired_token" => return Err(Trouble("failed:signIn.late".into())),
                _ => return kept(&told),
            },
            // 中途断一下网不算，用户还在填
            Err(Trouble(why)) if why == "failed:connect" || why == "failed:timeout" || why == "failed:cut" => {}
            Err(other) => return Err(other),
        }
    }
}

// ---- 换新的 ----

/// 令牌快过期了。对方不认旧的了是 `denied:signIn`，要用户重新登录。
pub fn renew(data: &Value, work: &Work) -> Done {
    let told = post(data, word(data, "url"), &[("grant_type", "refresh_token"), ("refresh_token", word(data, "refresh")), ("client_id", word(data, "client")), ("client_secret", word(data, "clientSecret"))], work)?;
    if told["error"].is_string() {
        return Err(Trouble(if matches!(word(&told, "error"), "temporarily_unavailable" | "server_error") { "failed:status 503" } else { "denied:signIn" }.into()));
    }
    kept(&told)
}

#[cfg(test)]
mod tests {
    use std::net::TcpStream;

    use super::{super::tests::{answer, site, to}, *};
    use crate::tests::idle;

    fn visit(back: &str, more: &str) {
        let url = Url::parse(back).unwrap();
        let mut line = TcpStream::connect(("127.0.0.1", url.port().unwrap())).unwrap();
        line.write_all(format!("GET {}?{more} HTTP/1.1\r\n\r\n", url.path()).as_bytes()).unwrap();
        _ = line.read_to_end(&mut vec![]);
    }
    fn asks(port: u16, more: Value) -> Value {
        let mut data = to(port, json!({ "client": "c1", "authorize": "https://site.test/auth?x=1", "scopes": ["读", "b"], "params": { "access_type": "offline", "state": "工具写的" } }));
        data.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        data
    }

    #[test]
    fn comes_back_with_a_code_and_trades_it() {
        let (port, got) = site(vec![answer("200 OK", "", br#"{"access_token":"tok","refresh_token":"re","expires_in":3600,"scope":"b"}"#)]);
        let challenge = std::sync::Mutex::new(String::new());
        let done = with(&asks(port, json!({})), &idle(), &|url| {
            let all: HashMap<String, String> = Url::parse(url).unwrap().query_pairs().into_owned().collect();
            assert_eq!((&*all["x"], &*all["client_id"], &*all["scope"], &*all["access_type"], &*all["code_challenge_method"]), ("1", "c1", "读 b", "offline", "S256"));
            assert_ne!(all["state"], "工具写的");
            *challenge.lock().unwrap() = all["code_challenge"].clone();
            let (back, state) = (all["redirect_uri"].clone(), all["state"].clone());
            thread::spawn(move || {
                visit(&back, "code=坏的&state=猜的"); // 对不上的不理
                visit(&back, &format!("code=c%2B1&state={state}"));
            });
        }).unwrap();
        assert_eq!(done, json!({ "access": "tok", "refresh": "re", "seconds": 3600, "scope": "b" }));
        let sent = got.lock().unwrap()[0].clone();
        let sent: HashMap<String, String> = Url::parse(&format!("a:/?{}", sent.split_once("\r\n\r\n").unwrap().1)).unwrap().query_pairs().into_owned().collect();
        assert_eq!((&*sent["code"], &*sent["grant_type"]), ("c+1", "authorization_code"));
        assert_eq!(URL_SAFE_NO_PAD.encode(Sha256::digest(&sent["code_verifier"])), *challenge.lock().unwrap());
        assert!(!sent.contains_key("client_secret"));
    }

    #[test]
    fn refusing_and_odd_addresses_are_told_apart() {
        let refuse = |url: &str| {
            let all: HashMap<String, String> = Url::parse(url).unwrap().query_pairs().into_owned().collect();
            thread::spawn(move || visit(&all["redirect_uri"], &format!("error=access_denied&state={}", all["state"])));
        };
        assert_eq!(with(&asks(1, json!({})), &idle(), &refuse).unwrap_err().0, "failed:signIn.refused");
        for bad in ["https://evil.test/cb", "http://evil.test/cb", "不是网址"] {
            assert_eq!(with(&asks(1, json!({ "redirect": bad })), &idle(), &|_| panic!("不该打开")).unwrap_err().0, "failed:address", "{bad}");
        }
        let stopped = idle();
        stopped.stop();
        assert_eq!(with(&asks(1, json!({})), &stopped, &|_| ()).unwrap_err().0, "failed:stopped");
    }

    #[test]
    fn a_code_is_shown_and_waited_for() {
        let (port, got) = site(vec![
            answer("200 OK", "", br#"{"device_code":"d","user_code":"AB-12","verification_uri":"https://site.test/device","interval":0}"#),
            answer("200 OK", "", b"error=authorization_pending"),
            answer("200 OK", "", b"access_token=tok&scope=b&token_type=bearer"), // 按表单回答的网站
        ]);
        let done = with(&asks(port, json!({ "device": format!("http://127.0.0.1:{port}/device") })), &idle(), &|_| panic!("不该打开")).unwrap();
        assert_eq!(done, json!({ "access": "tok", "refresh": null, "seconds": null, "scope": "b" }));
        assert!(got.lock().unwrap()[1].contains("device_code=d"));
        // 没写在清单里的主机去不了
        let mut far = asks(port, json!({ "device": "https://other.test/device" }));
        far["to"]["any"] = json!(false);
        assert_eq!(with(&far, &idle(), &|_| ()).unwrap_err().0, "denied:address");
    }

    #[test]
    fn renews_or_asks_to_sign_in_again() {
        let (port, got) = site(vec![answer("200 OK", "", br#"{"access_token":"new","expires_in":"60"}"#), answer("400 Bad", "", br#"{"error":"invalid_grant"}"#), answer("500 Bad", "", b"oops")]);
        let data = asks(port, json!({ "refresh": "re", "clientSecret": "s" }));
        assert_eq!(renew(&data, &idle()).unwrap(), json!({ "access": "new", "refresh": null, "seconds": 60, "scope": null }));
        assert!(got.lock().unwrap()[0].contains("client_secret=s"));
        assert_eq!(renew(&data, &idle()).unwrap_err().0, "denied:signIn");
        assert_eq!(renew(&data, &idle()).unwrap_err().0, "failed:status 500");
    }
}
