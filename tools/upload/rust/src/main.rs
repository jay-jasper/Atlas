//! 把文件传到用户自己的存储：认 S3 写法的（R2、MinIO、OSS、COS、B2、AWS），和自己的图床（见 `web.rs`）。
mod web;

use std::{
    fs::File,
    io::{self, Read},
    path::Path,
    sync::{atomic::{AtomicU64, Ordering}, mpsc::{Receiver, Sender, channel}},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use chrono::{DateTime, Local, Utc};
use hmac::{Hmac, KeyInit, Mac};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::{
    Made, Problem, Result, each_many, files_tool, given, name_of,
    net::{body, client, reqwest::{Method, Url, blocking::{Body, RequestBuilder}}},
    say, temporary,
};

use web::Web;

struct Store {
    end: Url,
    region: String,
    bucket: String,
    key: String,
    secret: String,
    base: String,
    path: String,
    in_host: bool,
}
fn escape(text: &str) -> String {
    text.bytes().map(|byte| if byte.is_ascii_alphanumeric() || b"-._~/".contains(&byte) { char::from(byte).to_string() } else { format!("%{byte:02X}") }).collect()
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}
fn mac(key: &[u8], text: &str) -> Vec<u8> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("多长的钥匙都行");
    mac.update(text.as_bytes());
    mac.finalize().into_bytes().to_vec()
}
impl Store {
    fn new(d: &Value) -> Result<Self> {
        let text = |name: &str| d[name].as_str().unwrap_or("").trim().to_owned();
        let mut address = text("end");
        if !address.is_empty() && !address.contains("://") {
            address = format!("https://{address}");
        }
        let end = Url::parse(&address).ok().filter(|url| matches!(url.scheme(), "https" | "http")).ok_or_else(|| Problem::new("服务地址写得不对", "The endpoint isn’t valid"))?;
        let region = Some(text("region")).filter(|region| !region.is_empty()).unwrap_or_else(|| "auto".into());
        let store = Self { end, region, bucket: text("bucket"), key: text("key"), secret: text("secret"), base: text("base"), path: text("path"), in_host: d["inHost"] == true };
        if store.bucket.is_empty() || store.key.is_empty() || store.secret.is_empty() {
            return Err(Problem::new("存储桶、访问编号和密钥都要填", "Fill in the bucket, access key and secret"));
        }
        Ok(store)
    }
    /// 网址和签名里写的路径，两边必须一字不差。
    fn address(&self, name: &str) -> Result<(Url, String)> {
        let mut url = self.end.clone();
        if self.in_host {
            let host = format!("{}.{}", self.bucket, url.host_str().unwrap_or(""));
            url.set_host(Some(&host)).map_err(|_| Problem::new("存储桶的名字不能放在网址前面", "This bucket name can’t go in the host"))?;
        }
        let start = url.path().trim_end_matches('/').to_owned();
        let path = format!("{start}{}/{}", if self.in_host { String::new() } else { format!("/{}", escape(&self.bucket)) }, escape(name));
        url.set_path(&path);
        url.set_query(None);
        if url.path() != path {
            return Err(Problem::new("存成的名字里不能有 . 或 .. 这样的一段", "The saved name can’t contain a . or .. part"));
        }
        Ok((url, path))
    }
    /// 传完给别人看的链接。
    fn link(&self, name: &str) -> Result<String> {
        Ok(if self.base.is_empty() { self.address(name)?.0.into() } else { format!("{}/{}", self.base.trim_end_matches('/'), escape(name)) })
    }
    /// AWS 第四版签名。`headers` 按名字排好。
    fn sign(&self, method: &str, name: &str, headers: &[(&str, &str)], now: DateTime<Utc>, hash: &str) -> Result<(Url, Vec<(String, String)>)> {
        let (url, path) = self.address(name)?;
        let time = now.format("%Y%m%dT%H%M%SZ").to_string();
        let day = &time[..8];
        let host = url.host_str().unwrap_or("").to_owned() + &url.port().map_or(String::new(), |port| format!(":{port}"));
        let mut all: Vec<(String, String)> = headers.iter().copied().chain([("host", host.as_str()), ("x-amz-date", &time), ("x-amz-content-sha256", hash)]).map(|(name, value)| (name.into(), value.into())).collect();
        all.sort();
        let names = all.iter().map(|one| one.0.as_str()).collect::<Vec<_>>().join(";");
        let lines: String = all.iter().map(|(name, value)| format!("{name}:{value}\n")).collect();
        let canon = format!("{method}\n{path}\n\n{lines}\n{names}\n{hash}");
        let scope = format!("{day}/{}/s3/aws4_request", self.region);
        let text = format!("AWS4-HMAC-SHA256\n{time}\n{scope}\n{}", hex(&Sha256::digest(canon)));
        let step = [day, &self.region, "s3", "aws4_request"].iter().fold(format!("AWS4{}", self.secret).into_bytes(), |key, part| mac(&key, part));
        let sign = format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={names}, Signature={}", self.key, hex(&mac(&step, &text)));
        all.retain(|one| one.0 != "host");
        all.push(("authorization".into(), sign));
        Ok((url, all))
    }
    fn ask(&self, method: Method, name: &str, headers: &[(&str, &str)]) -> Result<RequestBuilder> {
        let (url, headers) = self.sign(method.as_str(), name, headers, Utc::now(), "UNSIGNED-PAYLOAD")?;
        // 大文件慢慢传，不限总时间
        Ok(headers.into_iter().fold(client().request(method, url).timeout(Duration::from_secs(24 * 3600)), |ask, (name, value)| ask.header(name, value)))
    }
    fn put(&self, name: &str, kind: &str, file: &Path, step: &mut dyn FnMut(f64)) -> std::result::Result<(), Failed> {
        let size = std::fs::metadata(file).map_err(Problem::from)?.len();
        let (said, heard) = channel();
        let body = Body::sized(Counted { from: File::open(file).map_err(Problem::from)?, sent: 0, said }, size);
        let ask = self.ask(Method::PUT, name, &[("content-type", kind)])?.body(body);
        watched(|| send(ask), &heard, size, step)
    }
    /// 网络断了一下，等等再来，最多三次；密钥不对这种不重来。
    fn patient(&self, name: &str, kind: &str, file: &Path, step: &mut dyn FnMut(f64)) -> Result<()> {
        for wait in [1, 3] {
            match self.put(name, kind, file, step) {
                Err(Failed::Lost(_)) => thread::sleep(Duration::from_secs(wait)),
                other => return Ok(other?),
            }
        }
        Ok(self.put(name, kind, file, step)?)
    }
}
enum Failed {
    /// 网络断了，再来一次可能就好。
    Lost(Problem),
    Told(Problem),
}
impl From<Problem> for Failed {
    fn from(problem: Problem) -> Self {
        Self::Told(problem)
    }
}
impl From<Failed> for Problem {
    fn from(failed: Failed) -> Self {
        let (Failed::Lost(problem) | Failed::Told(problem)) = failed;
        problem
    }
}
/// 另开一条线去传，这边说传到哪了。
fn watched<T: Send>(job: impl FnOnce() -> T + Send, heard: &Receiver<u64>, size: u64, step: &mut dyn FnMut(f64)) -> T {
    thread::scope(|scope| {
        let job = scope.spawn(job);
        for sent in heard {
            step(sent as f64 / size.max(1) as f64);
        }
        job.join().expect("上传的线程")
    })
}
/// 边读边说读到哪了。
struct Counted<R> {
    from: R,
    sent: u64,
    said: Sender<u64>,
}
impl<R: Read> Read for Counted<R> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        let count = self.from.read(into)?;
        self.sent += count as u64;
        let _ = self.said.send(self.sent);
        Ok(count)
    }
}
fn send(ask: RequestBuilder) -> std::result::Result<(), Failed> {
    let answer = ask.send().map_err(|error| Failed::Lost(error.into()))?;
    let status = answer.status();
    if status.is_success() { Ok(()) } else { Err(Failed::Told(reason(status.as_u16(), &String::from_utf8_lossy(&body(answer)?)))) }
}
/// 服务器说的错，换成人话，留着原来的代号。
fn reason(code: u16, text: &str) -> Problem {
    let name = text.split_once("<Code>").and_then(|(_, rest)| rest.split_once('<')).map_or_else(|| code.to_string(), |(name, _)| name.to_owned());
    let (zh, en) = match name.as_str() {
        "SignatureDoesNotMatch" => ("密钥不对", "Wrong secret key"),
        "InvalidAccessKeyId" => ("访问编号不对", "Unknown access key"),
        "NoSuchBucket" => ("没有这个存储桶", "No such bucket"),
        "AccessDenied" => ("这个密钥没有权限", "This key isn’t allowed to do that"),
        "RequestTimeTooSkewed" => ("这台电脑的时间不准", "This computer’s clock is off"),
        _ if text.contains("<Region>") || name == "AuthorizationHeaderMalformed" => ("区域填得不对", "Wrong region"),
        _ => return Problem(say(format!("服务器回答：{name}"), format!("The server said: {name}"))),
    };
    Problem(say(format!("{zh}（{name}）"), format!("{en} ({name})")))
}
/// 存成什么名字：`{year}/{month}/{name}-{random}.{ext}`。
fn place(template: &str, file: &Path, now: DateTime<Local>) -> String {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let part = |text: Option<&std::ffi::OsStr>| text.unwrap_or_default().to_string_lossy().into_owned();
    let seed = format!("{:?}{}{}{}", SystemTime::now().duration_since(UNIX_EPOCH), std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed), file.display());
    let mut name = if template.is_empty() { "{year}/{month}/{random}.{ext}" } else { template }.to_owned();
    for (key, value) in [
        ("{year}", now.format("%Y").to_string()), ("{month}", now.format("%m").to_string()), ("{day}", now.format("%d").to_string()),
        ("{random}", hex(&Sha256::digest(seed))[..10].to_owned()), ("{ext}", part(file.extension()).to_lowercase()), ("{name}", part(file.file_stem()).replace(' ', "-")),
    ] {
        name = name.replace(key, &value);
    }
    name.trim_start_matches('/').into()
}
fn main() {
    files_tool(
        // 真的写一个小文件再删掉，读写都通才算通
        &[("test", |_| {
            let input = serde_json::from_str(&given()?)?;
            if web::wanted(&input) {
                let web = Web::new(&input)?;
                let file = temporary(&std::env::temp_dir().join("atlas"));
                std::fs::write(&file, include_bytes!("test.png"))?;
                let link = web.put("atlas-test.png", "image/png", &file, &mut |_| ())?;
                return Ok(json!(say(format!("通了。试着传了一张小图，在 {link}"), format!("It works. A tiny test picture is at {link}"))));
            }
            let store = Store::new(&input)?;
            let name = place(&store.path, Path::new("/atlas-test.txt"), Local::now());
            let file = temporary(&std::env::temp_dir().join("atlas"));
            std::fs::write(&file, "Atlas")?;
            store.put(&name, "text/plain", &file, &mut |_| ())?;
            Ok(json!(match store.ask(Method::DELETE, &name, &[]).map_err(Failed::from).and_then(send) {
                Ok(()) => String::new(),
                Err(_) => say(format!("能上传。删不掉测试文件 {name}，这个密钥没有删除权限"), format!("Uploads work. The test file {name} couldn’t be deleted with this key")),
            }))
        })],
        |files, input| {
            if web::wanted(input) {
                let web = Web::new(input)?;
                return Ok(each_many(files, 2, |file, step| {
                    let kind = mime_guess::from_path(file).first_or_octet_stream();
                    Ok(Made { note: web.patient(&name_of(file), kind.essence_str(), file, step)?, out: None })
                }));
            }
            let store = Store::new(input)?;
            Ok(each_many(files, 2, |file, step| {
                let name = place(&store.path, file, Local::now());
                let kind = mime_guess::from_path(file).first_or_octet_stream();
                store.patient(&name, kind.essence_str(), file, step)?;
                Ok(Made { note: store.link(&name)?, out: None })
            }))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// AWS 文档里的算例。
    #[test]
    fn signs_like_the_docs() {
        let store = Store::new(&json!({ "end": "https://s3.amazonaws.com", "region": "us-east-1", "bucket": "examplebucket", "key": "AKIAIOSFODNN7EXAMPLE", "secret": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "inHost": true })).unwrap();
        let at = DateTime::from_timestamp(1_369_353_600, 0).unwrap();
        let (_, headers) = store.sign("GET", "test.txt", &[("range", "bytes=0-9")], at, &hex(&Sha256::digest(""))).unwrap();
        assert!(headers.last().unwrap().1.ends_with("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"));
        assert_eq!(store.link("a/我 b.png").unwrap(), "https://examplebucket.s3.amazonaws.com/a/%E6%88%91%20b.png");
        assert!(store.address("a/../b").is_err());
        assert_eq!(place("{year}/{name}.{ext}", Path::new("/a/我的 图.PNG"), at.into()), "2013/我的-图.png");
    }
    #[test]
    fn explains_refusals() {
        assert!(reason(403, "<Error><Code>AccessDenied</Code></Error>").0.contains("AccessDenied"));
        assert!(reason(500, "").0.contains("500"));
    }
}
