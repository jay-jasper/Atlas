//! 自己的图床：把文件放进网页表单传上去，从回答里取链接。兰空、Chevereto、SM.MS 这些都是这一套，差别只在几个名字。
use std::{
    fs::File,
    io::{Cursor, Read},
    path::Path,
    sync::{LazyLock, mpsc::channel},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::Value;
use sha2::{Digest, Sha256};
use tool::{
    Problem, Result,
    net::{body, ready, reqwest::{Url, blocking::{Body, Client}, header::{HeaderMap, HeaderName, HeaderValue}, redirect::Policy}},
    say,
};

use crate::{Counted, Failed, hex, watched};

/// 不跟着跳转：对方让去别的网址时，密钥不能一起送过去。
static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    ready();
    Client::builder().redirect(Policy::none()).connect_timeout(Duration::from_secs(20)).timeout(Duration::from_secs(24 * 3600)).build().expect("网络")
});
/// 没写从哪取链接时，挨个看这些地方。
const USUAL: &str = "data.links.url, data.url, data.link, image.url, url, link, data.0.url, 0.url";

pub fn wanted(d: &Value) -> bool {
    d["kind"] == "web"
}

pub struct Web {
    url: Url,
    /// 放文件的那一格叫什么。
    field: String,
    headers: HeaderMap,
    form: Vec<(String, String)>,
    pick: String,
    /// 不能写给用户看的：密钥，和用户另外填的值。
    hidden: Vec<String>,
}

impl Web {
    pub fn new(d: &Value) -> Result<Self> {
        let text = |name: &str| d[name].as_str().unwrap_or("").trim().to_owned();
        let mut address = text("url");
        if !address.is_empty() && !address.contains("://") {
            address = format!("https://{address}");
        }
        let url = Url::parse(&address).ok().filter(|url| matches!(url.scheme(), "https" | "http")).ok_or_else(|| Problem::new("图床的网址写得不对", "The image host’s address isn’t valid"))?;
        let mut hidden: Vec<String> = url.query_pairs().map(|(_, value)| value.into_owned()).chain(url.password().map(str::to_owned)).collect();
        let mut web = Self { url, field: Some(text("field")).filter(|name| !name.is_empty()).unwrap_or_else(|| "file".into()), headers: HeaderMap::new(), form: vec![], pick: text("pick"), hidden: vec![] };
        for (n, line) in text("more").lines().map(str::trim).enumerate().filter(|(_, line)| !line.is_empty()) {
            // 冒号是请求头，等号是表单里的一格；哪个在前算哪个。报错只说第几行，里面可能有密钥
            let at = line.find([':', '=']).filter(|at| *at > 0).ok_or_else(|| Problem::new(format!("“另外带上”的第 {} 行看不懂。写成“名字: 值”或者“名字=值”", n + 1), format!("Line {} of “Also send” isn’t clear. Write it as “Name: value” or “name=value”", n + 1)))?;
            let (name, value) = (line[..at].trim(), line[at + 1..].trim());
            if line[at..].starts_with(':') { web.header(name, value)? } else { web.form.push((name.into(), value.into())) }
            hidden.push(value.into());
        }
        let (token, name) = (text("token"), text("name"));
        let named = |usual: &str| if name.is_empty() { usual.to_owned() } else { name.clone() };
        if !token.is_empty() {
            // 有人会连 Bearer 一起贴进来
            let bare = token.strip_prefix("Bearer ").unwrap_or(&token).trim().to_owned();
            match text("auth").as_str() {
                "bearer" => web.header("Authorization", &format!("Bearer {bare}"))?,
                "header" => web.header(&named("Authorization"), &token)?,
                "form" => web.form.push((named("key"), token.clone())),
                "query" => _ = web.url.query_pairs_mut().append_pair(&named("key"), &token),
                _ => {}
            }
            hidden.extend([token, bare]);
        }
        // 太短的盖住了，正常的话也没法看，例如 `album=1`
        hidden.retain(|one| one.len() >= 6);
        hidden.sort_by_key(|one| std::cmp::Reverse(one.len()));
        web.hidden = hidden;
        Ok(web)
    }
    fn header(&mut self, name: &str, value: &str) -> Result<()> {
        let bad = || Problem::new("请求头里有不能用的字", "A header has characters that aren’t allowed");
        let name = HeaderName::from_bytes(name.as_bytes()).map_err(|_| bad())?;
        let mut value = HeaderValue::from_str(value).map_err(|_| bad())?;
        value.set_sensitive(true);
        self.headers.insert(name, value);
        Ok(())
    }
    /// 对方的话里可能把密钥原样写回来，盖住再给用户看。
    fn covered(&self, text: &str) -> String {
        self.hidden.iter().fold(text.to_owned(), |text, one| text.replace(one.as_str(), "••••"))
    }

    /// 传一个，返回链接。
    pub fn put(&self, name: &str, kind: &str, file: &Path, step: &mut dyn FnMut(f64)) -> std::result::Result<String, Failed> {
        let edge = format!("atlas-{}", &hex(&Sha256::digest(format!("{:?}{}", SystemTime::now().duration_since(UNIX_EPOCH), file.display())))[..32]);
        let mut head: String = self.form.iter().map(|(name, value)| format!("--{edge}\r\nContent-Disposition: form-data; name=\"{}\"\r\n\r\n{value}\r\n", quoted(name))).collect();
        head += &format!("--{edge}\r\nContent-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\nContent-Type: {kind}\r\n\r\n", quoted(&self.field), quoted(name));
        let tail = format!("\r\n--{edge}--\r\n");
        let size = head.len() as u64 + std::fs::metadata(file).map_err(Problem::from)?.len() + tail.len() as u64;
        let (said, heard) = channel();
        let from = Cursor::new(head).chain(File::open(file).map_err(Problem::from)?).chain(Cursor::new(tail));
        let ask = CLIENT.post(self.url.clone()).headers(self.headers.clone()).header("content-type", format!("multipart/form-data; boundary={edge}")).body(Body::sized(Counted { from, sent: 0, said }, size));
        // 已经连上又断了的不重来：对方可能收到了，再传就有两份
        let answer = watched(|| ask.send(), &heard, size, step).map_err(|error| if error.is_connect() { Failed::Lost(error.into()) } else { Failed::Told(error.into()) })?;
        let code = answer.status().as_u16();
        Ok(self.link(code, &String::from_utf8_lossy(&body(answer)?))?)
    }
    /// 连不上就等等再来，最多三次。
    pub fn patient(&self, name: &str, kind: &str, file: &Path, step: &mut dyn FnMut(f64)) -> Result<String> {
        for wait in [1, 3] {
            match self.put(name, kind, file, step) {
                Err(Failed::Lost(_)) => thread::sleep(Duration::from_secs(wait)),
                other => return Ok(other?),
            }
        }
        Ok(self.put(name, kind, file, step)?)
    }

    /// 从回答里取链接；取不到就说为什么。
    fn link(&self, code: u16, text: &str) -> Result<String> {
        let answer: Option<Value> = serde_json::from_str(text).ok();
        if (200..300).contains(&code) {
            let whole = text.trim();
            let found = match &answer {
                Some(answer) => (if self.pick.is_empty() { USUAL } else { &self.pick }).split([',', '，']).find_map(|path| at(answer, path)),
                // 有的只回一行网址
                None => Some(whole).filter(|_| !whole.is_empty() && !whole.contains(['\n', ' ', '<'])),
            };
            // 有的只给后半截，接在图床的网址后面。网址里的用户名、密码和密钥先去掉，链接是要发给别人的
            let mut base = self.url.clone();
            let _ = (base.set_username(""), base.set_password(None));
            base.set_query(None);
            if let Some(link) = found.and_then(|link| base.join(link).ok()).filter(|link| matches!(link.scheme(), "https" | "http")) {
                return Ok(link.into());
            }
        }
        let said = answer.as_ref().and_then(|answer| ["error.message", "message", "msg", "error"].iter().find_map(|path| at(answer, path))).map(|said| self.covered(said).chars().take(160).collect::<String>());
        let why = match code {
            200..=299 => say("没有拿到链接", "No link came back"),
            300..=399 => say("图床换了网址，填新的那个", "The host has moved. Enter its new address"),
            401 | 403 => say("密钥不对，或者没有权限", "Wrong key, or it isn’t allowed to upload"),
            404 | 405 => say("网址不对，这里不能上传", "Wrong address. Uploads don’t go here"),
            413 => say("文件太大，图床不收", "The file is too large for this host"),
            429 => say("传得太勤了，过一会儿再试", "Too many uploads. Try again later"),
            _ => say("图床出错了", "The host had a problem"),
        };
        Err(Problem(match said {
            Some(said) => say(format!("{why}。它说：{said}（{code}）"), format!("{why}. It said: {said} ({code})")),
            None => say(format!("{why}（{code}）"), format!("{why} ({code})")),
        }))
    }
}
/// 引号和换行会把表单拆坏。
fn quoted(name: &str) -> String {
    name.replace('"', "%22").replace('\r', "%0D").replace('\n', "%0A")
}
/// `data.links.url`、`data.0.url`、`data[0].url`。
fn at<'a>(answer: &'a Value, path: &str) -> Option<&'a str> {
    let path = path.trim().replace('[', ".").replace(']', "");
    path.split('.').filter(|part| !part.is_empty()).try_fold(answer, |now, part| match now {
        Value::Array(all) => all.get(part.parse::<usize>().ok()?),
        _ => now.get(part),
    })?.as_str().filter(|text| !text.is_empty())
}

#[cfg(test)]
mod tests {
    use std::{io::Write, net::TcpListener};

    use serde_json::json;

    use super::*;

    /// 本机的假图床：答一次，返回收到的全部内容。
    fn host(answer: &'static str) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/api/v1/upload", listener.local_addr().unwrap());
        (address, thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let (mut got, mut part) = (vec![], [0; 4096]);
            loop {
                let count = stream.read(&mut part).unwrap();
                got.extend_from_slice(&part[..count]);
                let text = String::from_utf8_lossy(&got).into_owned();
                let whole = text.split_once("\r\n\r\n").is_some_and(|(head, rest)| {
                    let size = head.lines().find_map(|line| line.to_lowercase().strip_prefix("content-length: ").and_then(|n| n.parse::<usize>().ok())).unwrap();
                    rest.len() >= size
                });
                if whole || count == 0 {
                    stream.write_all(answer.as_bytes()).unwrap();
                    return text;
                }
            }
        }))
    }
    fn put(settings: Value, answer: &'static str) -> (std::result::Result<String, String>, String) {
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let folder = tool::Scratch::new(&format!("upload-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        let file = folder.0.join("a.png");
        std::fs::write(&file, "PICTURE").unwrap();
        let (url, job) = host(answer);
        let mut all = settings;
        all["url"] = url.into();
        let result = Web::new(&all).unwrap().put("我的 \"图\".png", "image/png", &file, &mut |_| ()).map_err(|failed| Problem::from(failed).0);
        (result, job.join().unwrap())
    }

    #[test]
    fn sends_a_form_and_finds_the_link() {
        let (link, got) = put(
            json!({ "field": "source", "auth": "bearer", "token": "secret-token", "more": "Accept: application/json\nalbum_id=3", "pick": "data.links.url" }),
            "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"data\":{\"links\":{\"url\":\"https:\\/\\/i.test\\/a.png\"}}}",
        );
        assert_eq!(link.unwrap(), "https://i.test/a.png");
        assert!(got.to_lowercase().contains("authorization: bearer secret-token\r\n") && got.to_lowercase().contains("accept: application/json\r\n"), "{got}");
        assert!(got.contains("name=\"album_id\"\r\n\r\n3\r\n") && got.contains("name=\"source\"; filename=\"我的 %22图%22.png\"\r\nContent-Type: image/png\r\n\r\nPICTURE\r\n--atlas-"), "{got}");
        let (link, got) = put(json!({ "auth": "query", "name": "key", "token": "abc def" }), "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"data\":{\"url\":\"/i/a.png\"}}");
        assert!(got.starts_with("POST /api/v1/upload?key=abc+def HTTP/1.1"), "{got}");
        assert!(link.unwrap().ends_with("/i/a.png"));
    }
    #[test]
    fn never_shows_the_key() {
        let settings = json!({ "auth": "header", "name": "X-API-Key", "token": "chv_0123456789", "more": "X-Other: another-secret" });
        let (told, _) = put(settings.clone(), "HTTP/1.1 401 No\r\nConnection: close\r\n\r\n{\"error\":{\"message\":\"bad key chv_0123456789 another-secret\"}}");
        let told = told.unwrap_err();
        assert!(told.contains("bad key •••• ••••") && told.contains("401"), "{told}");
        // 让去别处就停下，不把密钥送过去
        let (told, _) = put(settings, "HTTP/1.1 307 Go\r\nLocation: http://127.0.0.1:1/x\r\nConnection: close\r\n\r\n");
        assert!(told.unwrap_err().contains("307"));
        let web = |more: &str| Web::new(&json!({ "url": "https://a.test/up", "more": more })).err().unwrap().0;
        assert!(!web("justasecret").contains("justasecret"));
        assert!(!web("X: 密\u{1}钥").contains('钥'));
        // 连不上时，网址里的密钥也不写出来
        let lost = Web::new(&json!({ "url": "http://127.0.0.1:1/up", "auth": "query", "token": "in-the-address" })).unwrap();
        let told = Problem::from(lost.put("a", "text/plain", Path::new("Cargo.toml"), &mut |_| ()).unwrap_err()).0;
        assert!(!told.contains("in-the-address") && !told.contains("127.0.0.1"), "{told}");
    }
    #[test]
    fn reads_every_kind_of_answer() {
        let link = |pick: &str, text: &str| Web::new(&json!({ "url": "https://a.test/up", "pick": pick })).unwrap().link(200, text).map_err(|problem| problem.0);
        assert_eq!(link("", "https://a.test/1.png\n").unwrap(), "https://a.test/1.png");
        assert_eq!(link("", r#"[{"url":"//b.test/2.png"}]"#).unwrap(), "https://b.test/2.png");
        assert_eq!(link("files[0].src", r#"{"files":[{"src":"3.png"}]}"#).unwrap(), "https://a.test/3.png");
        // SM.MS 传过同一张时，链接在另一个地方
        assert_eq!(link("data.url, images", r#"{"success":false,"message":"repeated","images":"https://s.test/4.png"}"#).unwrap(), "https://s.test/4.png");
        // 只给后半截时，网址里的密码和密钥不跟着出去
        let web = Web::new(&json!({ "url": "https://me:password@a.test/up", "auth": "query", "token": "tok-123456" })).unwrap();
        for (given, whole) in [("/5.png", "https://a.test/5.png"), ("#5", "https://a.test/up#5")] {
            assert_eq!(web.link(200, &json!({ "url": given }).to_string()).map_err(|problem| problem.0).unwrap(), whole);
        }
        assert!(link("data.url", r#"{"status":false,"message":"相册满了"}"#).unwrap_err().contains("相册满了"));
        for bad in ["<html>hi</html>", "", r#"{"url":"javascript:alert(1)"}"#] {
            assert!(link("", bad).is_err(), "{bad}");
        }
    }
}
