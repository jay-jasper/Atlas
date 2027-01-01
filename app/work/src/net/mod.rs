//! 上网：带密钥的请求、上传、抓网页。能去哪由 Atlas 定，每一跳都在 `near.rs` 核对。
//! 出错只说代号，不写网址和对方的原话：里面可能有密钥。

mod article;
mod download;
mod feed;
mod near;
mod page;
mod sign;
mod signin;
mod upload;

use std::{sync::LazyLock, time::Duration};

use chrono::Utc;
use serde_json::{Value, json};
use tokio::runtime::{Builder, Runtime};
use tool::net::reqwest::{
    self, Method, Response, Url,
    cookie::{CookieStore, Jar},
    header::{AUTHORIZATION, CONTENT_TYPE, COOKIE, HeaderMap, HeaderName, HeaderValue, LOCATION, SET_COOKIE},
};

pub use download::download;
pub use near::Way;
pub use page::page;
pub use signin::{renew, sign_in};
pub use upload::upload;

use crate::{Done, Trouble, Work};

/// 网页和回答最多收这么多。
const MOST: usize = 8 << 20;
const HOPS: usize = 10;

static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| Builder::new_multi_thread().worker_threads(1).enable_all().build().expect("网络"));
/// 等它做完；工具不要了就马上断开。
pub fn wait<T>(work: &Work, job: impl Future<Output = Result<T, Trouble>>) -> Result<T, Trouble> {
    let stopped = async {
        while !work.stopped() {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    RUNTIME.block_on(async {
        tokio::select! {
            done = job => done,
            () = stopped => Err(Trouble("failed:stopped".into())),
        }
    })
}

pub fn trouble(error: &reqwest::Error) -> Trouble {
    let mut from: Option<&(dyn std::error::Error + 'static)> = Some(error);
    while let Some(one) = from {
        if one.is::<near::Near>() {
            return Trouble("denied:near".into());
        }
        from = one.source();
    }
    Trouble(if error.is_timeout() { "failed:timeout" } else if error.is_connect() { "failed:connect" } else { "failed:cut" }.into())
}

/// 一个要发的请求。
pub struct Ask {
    pub url: Url,
    pub method: Method,
    way: Way,
    headers: HeaderMap,
    /// 有密钥的，只给第一家。
    private: HeaderMap,
    private_query: Vec<(String, String)>,
    /// 不能原样写回去的。
    hidden: Vec<String>,
    sign: Value,
    longest: Duration,
}
fn pairs(data: &Value) -> impl Iterator<Item = (&str, &str)> {
    data.as_object().into_iter().flatten().filter_map(|(name, value)| Some((name.as_str(), value.as_str()?)))
}
fn headers(data: &Value, secret: bool) -> Result<HeaderMap, Trouble> {
    let bad = |_| Trouble("failed:header".into());
    pairs(data).map(|(name, value)| {
        let mut value = HeaderValue::from_str(value).map_err(|_| bad(()))?;
        value.set_sensitive(secret);
        Ok((HeaderName::from_bytes(name.as_bytes()).map_err(|_| bad(()))?, value))
    }).collect()
}
/// 还是同一家：主机和端口一样，也没有从加密变成不加密。
fn same_home(from: &Url, to: &Url) -> bool {
    let upgraded = from.scheme() == "http" && to.scheme() == "https";
    from.host_str() == to.host_str() && (upgraded || from.scheme() == to.scheme() && from.port_or_known_default() == to.port_or_known_default())
}

impl Ask {
    pub fn new(data: &Value, method: Method, longest: Duration) -> Result<Self, Trouble> {
        let mut url = Url::parse(data["url"].as_str().unwrap_or_default()).map_err(|_| Trouble("failed:address".into()))?;
        // Atlas 是按它读出来的主机给的权限和密钥，两边要读成同一个
        if url.host_str() != data["to"]["host"].as_str() {
            return Err(Trouble("failed:address".into()));
        }
        if data["query"].as_object().is_some_and(|all| !all.is_empty()) {
            url.query_pairs_mut().extend_pairs(pairs(&data["query"]));
        }
        let mut hidden: Vec<String> = data["hidden"].as_array().into_iter().flatten().filter_map(Value::as_str).flat_map(|one| {
            let mut coded = Url::parse("a:/").expect("写死的");
            coded.query_pairs_mut().append_key_only(one);
            [one.to_owned(), coded.query().unwrap_or_default().to_owned()]
        }).filter(|one| one.len() >= 6).collect(); // 太短的盖住了，正常的话也没法看
        hidden.sort_by_key(|one| std::cmp::Reverse(one.len()));
        Ok(Self {
            url, method, hidden, longest,
            way: Way::of(data),
            headers: headers(&data["headers"], false)?,
            private: headers(&data["private"]["headers"], true)?,
            private_query: pairs(&data["private"]["query"]).map(|(name, value)| (name.into(), value.into())).collect(),
            sign: data["sign"].clone(),
        })
    }
    /// 对方可能把密钥原样写回来，盖住再给工具。
    pub fn covered(&self, text: String) -> String {
        self.hidden.iter().fold(text, |text, one| if text.contains(one.as_str()) { text.replace(one.as_str(), "••••") } else { text })
    }
    fn signed(&self) -> Vec<(&'static str, String)> {
        let word = |name: &str| self.sign[name].as_str().unwrap_or_default();
        if word("kind") != "s3" {
            return vec![];
        }
        let region = Some(word("region")).filter(|region| !region.is_empty()).unwrap_or("auto");
        let kind = self.headers.get(CONTENT_TYPE).and_then(|kind| kind.to_str().ok()).map(|kind| ("content-type", kind));
        sign::Signer { key: word("key"), secret: word("secret"), region }.sign(self.method.as_str(), &self.url, kind.as_slice(), Utc::now(), sign::UNSIGNED)
    }
    pub fn set_type(&mut self, kind: &str) {
        if let (false, Ok(kind)) = (self.headers.contains_key(CONTENT_TYPE), HeaderValue::from_str(kind)) {
            self.headers.insert(CONTENT_TYPE, kind);
        }
    }
    /// 只发一次，不跟跳转：上传用。
    pub async fn once(&self, body: reqwest::Body) -> Result<Result<Response, reqwest::Error>, Trouble> {
        let client = self.way.go(&self.url)?;
        let mut url = self.url.clone();
        if !self.private_query.is_empty() {
            url.query_pairs_mut().extend_pairs(&self.private_query);
        }
        let mut ask = client.request(self.method.clone(), url).headers(self.headers.clone()).headers(self.private.clone()).timeout(self.longest);
        for (name, value) in self.signed() {
            ask = ask.header(name, value);
        }
        Ok(ask.body(body).send().await)
    }
    /// 发出去，自己跟跳转：每一跳都核对，换了一家就不带密钥和登录。返回真正答的是哪个网址。
    pub async fn send(&self, mut body: Option<String>) -> Result<(Url, Response), Trouble> {
        let (mut url, mut method) = (self.url.clone(), self.method.clone());
        let jar = Jar::default(); // 有的网站先放一个 Cookie 再跳回来；只在这一次里用
        for hop in 0..=HOPS {
            let client = self.way.go(&url)?;
            let home = same_home(&self.url, &url);
            let mut full = url.clone();
            if hop == 0 && !self.private_query.is_empty() {
                full.query_pairs_mut().extend_pairs(&self.private_query);
            }
            let mut heads = self.headers.clone();
            if home {
                heads.extend(self.private.clone());
            } else {
                [AUTHORIZATION, COOKIE].iter().for_each(|name| _ = heads.remove(name));
            }
            if body.is_none() && hop > 0 {
                heads.remove(CONTENT_TYPE);
            }
            if let Some(kept) = jar.cookies(&url) {
                heads.entry(COOKIE).or_insert(kept);
            }
            let mut ask = client.request(method.clone(), full).headers(heads).timeout(self.longest);
            for (name, value) in if hop == 0 { self.signed() } else { vec![] } {
                ask = ask.header(name, value);
            }
            if let Some(body) = &body {
                ask = ask.body(body.clone());
            }
            let answer = ask.send().await.map_err(|error| trouble(&error))?;
            let code = answer.status().as_u16();
            let next = answer.headers().get(LOCATION).and_then(|to| url.join(to.to_str().ok()?).ok()).filter(|_| matches!(code, 301 | 302 | 303 | 307 | 308) && self.sign.is_null());
            let Some(next) = next else { return Ok((url, answer)) };
            jar.set_cookies(&mut answer.headers().get_all(SET_COOKIE).iter(), &url);
            if code == 303 || code < 303 && method == Method::POST {
                (method, body) = (if method == Method::HEAD { method } else { Method::GET }, None);
            }
            // 内容里也可能有密钥，不送去别家
            if body.is_some() && !same_home(&self.url, &next) {
                return Err(Trouble("failed:moved".into()));
            }
            url = next;
        }
        Err(Trouble("failed:redirects".into()))
    }
}

pub async fn body(mut answer: Response) -> Result<Vec<u8>, Trouble> {
    let mut all = vec![];
    while let Some(part) = answer.chunk().await.map_err(|error| trouble(&error))? {
        if all.len() + part.len() > MOST {
            return Err(Trouble("limit:size".into()));
        }
        all.extend_from_slice(&part);
    }
    Ok(all)
}
fn head(answer: &Response, name: HeaderName) -> String {
    answer.headers().get(name).and_then(|value| value.to_str().ok()).unwrap_or_default().to_owned()
}
/// 给工具的回答。
async fn told(ask: &Ask, url: &Url, answer: Response) -> Done {
    let status = answer.status().as_u16();
    let kind = head(&answer, CONTENT_TYPE);
    let heads: serde_json::Map<String, Value> = answer.headers().iter().filter(|(name, _)| *name != SET_COOKIE).filter_map(|(name, value)| Some((name.as_str().into(), json!(ask.covered(value.to_str().ok()?.into()))))).collect();
    let text = page::decode(&body(answer).await?, &kind);
    Ok(json!({ "status": status, "url": ask.covered(url.to_string()), "headers": heads, "text": ask.covered(text) }))
}

/// 发一个请求，收文字。
pub fn send(data: &Value, work: &Work) -> Done {
    let text = data["body"].as_str().map(str::to_owned);
    let method = data["method"].as_str().unwrap_or(if text.is_some() { "POST" } else { "GET" });
    let method = Method::from_bytes(method.to_uppercase().as_bytes()).map_err(|_| Trouble("failed:method".into()))?;
    let longest = Duration::from_secs(data["seconds"].as_u64().unwrap_or(60).clamp(1, 600));
    let ask = Ask::new(data, method, longest)?;
    wait(work, async {
        let (url, answer) = ask.send(text).await?;
        told(&ask, &url, answer).await
    })
}

#[cfg(test)]
mod tests {
    use std::{io::{Read, Write}, net::TcpListener, sync::{Arc, Mutex}, thread};

    use super::*;
    use crate::tests::idle;

    /// 本机的假网站：按顺序答，记下收到的全部内容。
    pub fn site(answers: Vec<Vec<u8>>) -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let (port, got) = (listener.local_addr().unwrap().port(), Arc::new(Mutex::new(vec![])));
        let seen = got.clone();
        thread::spawn(move || for answer in answers {
            let (mut stream, _) = listener.accept().unwrap();
            let (mut all, mut part) = (vec![], [0; 65536]);
            loop {
                let count = stream.read(&mut part).unwrap_or(0);
                all.extend_from_slice(&part[..count]);
                let text = String::from_utf8_lossy(&all);
                let size = |head: &str| head.lines().find_map(|line| line.to_lowercase().strip_prefix("content-length: ")?.parse::<usize>().ok()).unwrap_or(0);
                if count == 0 || text.split_once("\r\n\r\n").is_some_and(|(head, _)| all.len() >= head.len() + 4 + size(head)) {
                    break;
                }
            }
            seen.lock().unwrap().push(String::from_utf8_lossy(&all).into_owned());
            _ = stream.write_all(&answer);
        });
        (port, got)
    }
    pub fn answer(status: &str, heads: &str, body: &[u8]) -> Vec<u8> {
        [format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n{heads}\r\n", body.len()).as_bytes(), body].concat()
    }
    pub fn to(port: u16, more: Value) -> Value {
        let mut data = json!({ "url": format!("http://127.0.0.1:{port}/a"), "to": { "host": "127.0.0.1", "own": ["127.0.0.1"], "named": [], "any": true } });
        data.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        data
    }

    #[test]
    fn fills_in_and_covers_up() {
        let (port, got) = site(vec![answer("401 No", "X-Echo: tok-123456\r\n", b"bad key tok-123456 a%2Fb+cdef")]);
        let data = to(port, json!({ "body": "hi", "query": { "q": "1" }, "private": { "headers": { "Authorization": "Bearer tok-123456" }, "query": { "key": "a/b cdef" } }, "hidden": ["tok-123456", "a/b cdef"] }));
        let done = send(&data, &idle()).unwrap();
        assert_eq!((&done["status"], &done["text"], &done["headers"]["x-echo"]), (&json!(401), &json!("bad key •••• ••••"), &json!("••••")));
        assert_eq!(done["url"], format!("http://127.0.0.1:{port}/a?q=1"));
        let got = got.lock().unwrap()[0].to_lowercase();
        assert!(got.starts_with("post /a?q=1&key=a%2fb+cdef http/1.1") && got.contains("authorization: bearer tok-123456\r\n") && got.ends_with("hi"), "{got}");
    }

    #[test]
    fn a_redirect_elsewhere_goes_without_the_key() {
        let (other, there) = site(vec![answer("200 OK", "", b"ok")]);
        let (port, here) = site(vec![answer("302 Go", "Set-Cookie: seen=1\r\nLocation: /b\r\n", b""), answer("302 Go", &format!("Location: http://127.0.0.1:{other}/c\r\n"), b"")]);
        let secret = json!({ "private": { "headers": { "X-Key": "tok-123456" }, "query": { "key": "tok-123456" } }, "hidden": ["tok-123456"] });
        assert_eq!(send(&to(port, secret.clone()), &idle()).unwrap()["text"], "ok");
        let (here, there) = (here.lock().unwrap(), there.lock().unwrap());
        assert!(here[1].contains("x-key: tok-123456") && here[1].contains("cookie: seen=1") && !here[1].contains("key=tok"), "{}", here[1]);
        assert!(!there[0].contains("tok-123456"), "{}", there[0]);
        // 内容不转送给别家
        let (port, _) = site(vec![answer("307 Go", "Location: http://127.0.0.1:1/x\r\n", b"")]);
        assert_eq!(send(&to(port, json!({ "body": "secret" })), &idle()), Err(Trouble("failed:moved".into())));
    }

    #[test]
    fn a_redirect_cannot_lead_home() {
        for place in ["http://localhost:1/", "http://192.168.0.1/", "http://[::1]/", "http://127.0.0.2/"] {
            let (port, _) = site(vec![answer("302 Go", &format!("Location: {place}\r\n"), b"")]);
            assert_eq!(send(&to(port, json!({})), &idle()), Err(Trouble("denied:near".into())), "{place}");
        }
        let (port, _) = site(vec![answer("302 Go", "Location: https://example.com/\r\n", b"")]);
        let mut data = to(port, json!({}));
        data["to"]["any"] = json!(false);
        assert_eq!(send(&data, &idle()), Err(Trouble("denied:address".into())));
        data["to"]["host"] = json!("example.com");
        assert_eq!(send(&data, &idle()), Err(Trouble("failed:address".into())), "两边读出来的主机不一样");
    }

    #[test]
    fn stops_at_once_and_says_little() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap(); // 收了不答
        let data = to(listener.local_addr().unwrap().port(), json!({}));
        let work = idle();
        let stopper = work.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            stopper.stop();
        });
        let start = std::time::Instant::now();
        assert_eq!(send(&data, &work), Err(Trouble("failed:stopped".into())));
        assert!(start.elapsed() < Duration::from_secs(1));
        drop(listener);
        assert_eq!(send(&data, &idle()), Err(Trouble("failed:connect".into())));
    }
}
