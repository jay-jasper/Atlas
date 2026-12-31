//! 上传大文件：边读边传，不进内存。

use std::{
    fs::File,
    io::{self, Read, Take},
    path::Path,
    pin::Pin,
    task::{Context, Poll},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::{Engine, engine::general_purpose::STANDARD};
use bytes::Bytes;
use http_body::{Frame, SizeHint};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::net::reqwest::{Body, Method};

use super::{Ask, told, trouble, wait};
use crate::{Done, Trouble, Work, place::Roots, read::hex};

const PART: usize = 64 << 10;

/// 要传的：前面的字、文件、后面的字。
struct Parts {
    head: Bytes,
    file: Option<Take<File>>,
    tail: Bytes,
    left: u64,
    size: u64,
    work: Work,
    said: Option<Instant>,
}
impl Parts {
    fn next(&mut self) -> io::Result<Bytes> {
        if !self.head.is_empty() {
            return Ok(std::mem::take(&mut self.head));
        }
        if let Some(file) = &mut self.file {
            let mut part = vec![0; PART];
            let count = file.read(&mut part)?;
            if count > 0 {
                part.truncate(count);
                return Ok(part.into());
            }
            self.file = None;
        }
        Ok(std::mem::take(&mut self.tail))
    }
}
impl http_body::Body for Parts {
    type Data = Bytes;
    type Error = io::Error;
    fn poll_frame(mut self: Pin<&mut Self>, _: &mut Context) -> Poll<Option<io::Result<Frame<Bytes>>>> {
        if self.left == 0 {
            return Poll::Ready(None);
        }
        let part = self.next()?;
        if part.is_empty() {
            // 传到一半文件变短了
            return Poll::Ready(Some(Err(io::ErrorKind::UnexpectedEof.into())));
        }
        self.left = self.left.saturating_sub(part.len() as u64);
        if self.said.is_none_or(|at| at.elapsed() > Duration::from_millis(100)) || self.left == 0 {
            self.said = Some(Instant::now());
            self.work.progress(json!((self.size - self.left) as f64 / self.size as f64));
        }
        Poll::Ready(Some(Ok(Frame::data(part))))
    }
    fn is_end_stream(&self) -> bool {
        self.left == 0
    }
    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.left)
    }
}

/// 引号和换行会把表单拆坏。
fn quoted(name: &str) -> String {
    name.replace('"', "%22").replace('\r', "%0D").replace('\n', "%0A")
}
/// 表单里除了文件的几格。一格可以有几个值。
fn fields(data: &Value) -> Vec<(&str, &str)> {
    [&data["form"], &data["private"]["form"]].into_iter().filter_map(Value::as_object).flatten().flat_map(|(name, value)| {
        let all = value.as_array().map_or(std::slice::from_ref(value), Vec::as_slice);
        all.iter().filter_map(|one| Some((name.as_str(), one.as_str()?))).collect::<Vec<_>>()
    }).collect()
}

/// `path` 是文件，或者用 `text`、`bytes`（base64）直接给内容。写了 `file` 就放进表单里传，没写就整个请求都是它。
pub fn upload(data: &Value, work: &Work) -> Done {
    let word = |name: &str| data[name].as_str();
    let (path, given) = match word("path") {
        Some(path) => (Some(Roots::of(data).whole(path)?), Bytes::new()),
        None => (None, match word("bytes") {
            Some(coded) => STANDARD.decode(coded).map_err(|_| Trouble("failed:bytes".into()))?.into(),
            None => word("text").unwrap_or_default().to_owned().into(),
        }),
    };
    if path.as_ref().is_some_and(|path| !path.is_file()) {
        return Err(Trouble(format!("gone:{}", word("path").unwrap_or_default())));
    }
    let form = data["file"].is_object();
    let method = word("method").unwrap_or(if form { "POST" } else { "PUT" }).to_uppercase();
    let method = Method::from_bytes(method.as_bytes()).map_err(|_| Trouble("failed:method".into()))?;
    // 大文件慢慢传，不限总时间
    let mut ask = Ask::new(data, method, Duration::from_secs(24 * 3600))?;
    let named = path.as_deref().or(data["file"]["name"].as_str().map(Path::new));
    let kind = word("type").map_or_else(|| named.map_or("application/octet-stream".into(), |path| mime_guess::from_path(path).first_or_octet_stream().to_string()), str::to_owned);
    let (mut head, mut tail) = (String::new(), String::new());
    if form {
        let seed = format!("{:?}{}", SystemTime::now().duration_since(UNIX_EPOCH), data["url"]);
        let edge = format!("atlas-{}", hex(&Sha256::digest(seed)[..16]));
        for (name, value) in fields(data) {
            head += &format!("--{edge}\r\nContent-Disposition: form-data; name=\"{}\"\r\n\r\n{value}\r\n", quoted(name));
        }
        let name = data["file"]["name"].as_str().map_or_else(|| path.as_deref().map_or("file".into(), tool::name_of), str::to_owned);
        head += &format!("--{edge}\r\nContent-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n", quoted(data["file"]["field"].as_str().unwrap_or("file")), quoted(&name), quoted(&kind));
        tail = format!("\r\n--{edge}--\r\n");
        ask.set_type(&format!("multipart/form-data; boundary={edge}"));
    } else {
        ask.set_type(&kind);
    }
    let parts = || -> io::Result<Parts> {
        let (file, length) = match &path {
            Some(path) => {
                let file = File::open(path)?;
                let length = file.metadata()?.len();
                (Some(file.take(length)), length)
            }
            None => (None, 0),
        };
        let head = [head.as_bytes(), &given].concat();
        let size = (head.len() + tail.len()) as u64 + length;
        Ok(Parts { head: head.into(), file, tail: tail.clone().into(), left: size, size, work: work.clone(), said: None })
    };
    wait(work, async {
        let mut tries = [1, 3].into_iter();
        loop {
            match ask.once(Body::wrap(parts()?)).await? {
                Ok(answer) => return told(&ask, &ask.url, answer).await,
                Err(error) => {
                    let why = trouble(&error);
                    // 断了等等再来。整个放上去的再放一次也还是一份；表单的只在没连上时重来：对方可能收到了，再传就有两份
                    let again = why.0 != "denied:near" && (error.is_connect() || ask.method == Method::PUT);
                    let Some(rest) = tries.next().filter(|_| again) else { return Err(why) };
                    tokio::time::sleep(Duration::from_secs(rest)).await;
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{net::tests::{answer, site, to}, tests::{idle, scratch}};

    #[test]
    fn a_form_carries_the_file_and_the_fields() {
        let (_keep, base) = scratch("net-form");
        std::fs::write(base.join("图.png"), vec![b'P'; 200_000]).unwrap();
        let (port, got) = site(vec![answer("200 OK", "", br#"{"url":"https://i.test/a.png","token":"tok-123456"}"#)]);
        let data = to(port, json!({
            "path": base.join("图.png"), "roots": [base], "file": { "field": "source", "name": "我的 \"图\".png" }, "headers": { "Accept": "application/json" },
            "form": { "album": "3", "tag": ["a", "b"] }, "private": { "form": { "key": "tok-123456" } }, "hidden": ["tok-123456"],
        }));
        let done = upload(&data, &idle()).unwrap();
        assert_eq!((&done["status"], done["text"].as_str().unwrap()), (&json!(200), r#"{"url":"https://i.test/a.png","token":"••••"}"#));
        let got = &got.lock().unwrap()[0];
        assert!(got.starts_with("POST /a HTTP/1.1") && got.contains("name=\"key\"\r\n\r\ntok-123456\r\n") && got.contains("name=\"tag\"\r\n\r\nb\r\n"));
        assert!(got.contains(&format!("name=\"source\"; filename=\"我的 %22图%22.png\"\r\nContent-Type: image/png\r\n\r\n{}\r\n--atlas-", "P".repeat(200_000))));
    }

    #[test]
    fn puts_a_signed_file_and_tries_again_when_cut() {
        let (_keep, base) = scratch("net-put");
        std::fs::write(base.join("a.txt"), "hello").unwrap();
        let (port, got) = site(vec![vec![], answer("200 OK", "", b"")]); // 头一次收完就断
        let data = to(port, json!({ "path": base.join("a.txt"), "roots": [base], "sign": { "kind": "s3", "key": "AK", "secret": "very-secret" }, "hidden": ["very-secret"] }));
        assert_eq!(upload(&data, &idle()).unwrap()["status"], 200);
        let got = got.lock().unwrap();
        assert!(got.len() == 2 && got[1].starts_with("PUT /a ") && got[1].contains("content-type: text/plain\r\n") && got[1].contains("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date") && got[1].ends_with("hello") && !got[1].contains("very-secret"), "{got:?}");
    }

    #[test]
    fn a_form_is_never_sent_twice_and_never_follows() {
        let (port, got) = site(vec![vec![], answer("200 OK", "", b"")]);
        assert_eq!(upload(&to(port, json!({ "text": "x", "file": {} })), &idle()), Err(Trouble("failed:cut".into())));
        assert_eq!(got.lock().unwrap().len(), 1);
        let (port, _) = site(vec![answer("307 Go", "Location: http://127.0.0.1:1/x\r\n", b"")]);
        assert_eq!(upload(&to(port, json!({ "text": "x", "file": {} })), &idle()).unwrap()["status"], 307);
        let (_keep, base) = scratch("net-out");
        assert!(upload(&to(1, json!({ "path": "/etc/hosts", "roots": [base] })), &idle()).unwrap_err().0.starts_with("denied:"));
    }
}
