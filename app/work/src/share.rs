//! 在局域网里开一个临时网页，手机扫码就能收发，什么都不用装。
//! 工具要着才开端口；网址里有一段猜不到的字，每次都不一样，不对的一律当没有这个网页。

use std::{
    collections::BTreeMap,
    fs,
    io::{self, Read},
    net::IpAddr,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex, atomic::{AtomicU64, AtomicUsize, Ordering}},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, Server};
use tool::{keep, name_of, temporary};

use crate::{Done, Trouble, Work, place::Roots};

const PAGE: &str = include_str!("share/page.html");
/// 同时最多传几样，多的让手机等一下再试。
const MOST: usize = 12;
const LONGEST_TEXT: u64 = 1_000_000;

struct Item {
    path: PathBuf,
    size: u64,
}
struct Share {
    /// 网址里的那段字。
    key: String,
    folder: PathBuf,
    items: Mutex<BTreeMap<u64, Item>>,
    text: Mutex<String>,
    next: AtomicU64,
    busy: AtomicUsize,
    work: Work,
}
/// 开着的，按哪个工具、它起的编号找。
static OPEN: LazyLock<Mutex<BTreeMap<(String, String), Arc<Share>>>> = LazyLock::new(Mutex::default);
fn key(data: &Value, name: &str) -> (String, String) {
    (data["home"].as_str().unwrap_or_default().into(), data[name].as_str().unwrap_or_default().into())
}

/// 96 位随机数。
fn secret() -> Result<String, Trouble> {
    let mut bytes = [0u8; 12];
    getrandom::fill(&mut bytes).map_err(|error| Trouble(format!("failed:{error}")))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// 手机多半够得着的地址，最像的排前面。虚拟网卡和 VPN 不算。
fn addresses() -> Vec<(String, IpAddr)> {
    const NOT: [&str; 9] = ["utun", "bridge", "vmnet", "vEthernet", "awdl", "llw", "docker", "veth", "tailscale"];
    let mut all: Vec<_> = if_addrs::get_if_addrs().unwrap_or_default().into_iter()
        .filter(|one| !one.is_loopback() && !NOT.iter().any(|no| one.name.starts_with(no)))
        .filter_map(|one| match one.ip() {
            IpAddr::V4(ip) if ip.is_private() => Some((one.name.clone(), one.ip())),
            _ => None,
        })
        .collect();
    all.sort_by_key(|(name, ip)| (name != "en0", name.clone(), *ip));
    all.dedup_by_key(|(_, ip)| *ip);
    all
}

/// 手机给的文件名只留最后一段，去掉不能用的字。
pub fn safe_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let clean: String = last.chars().filter(|c| !c.is_control() && !r#"<>:"|?*"#.contains(*c)).collect();
    let clean = clean.trim().trim_start_matches('.').trim_end_matches(['.', ' ']);
    // 文件名最长 255 个字节，留一点给同名时加的编号
    let (base, end) = clean.rsplit_once('.').filter(|(base, end)| !base.is_empty() && end.len() <= 16).map_or((clean, String::new()), |(base, end)| (base, format!(".{end}")));
    let mut base = base.to_owned();
    while base.len() + end.len() > 200 {
        base.pop();
    }
    if base.is_empty() { format!("file{end}") } else { base + &end }
}
fn decoded(text: &str) -> String {
    let (bytes, mut out, mut at) = (text.as_bytes(), vec![], 0);
    while at < bytes.len() {
        let hex = (bytes[at] == b'%').then(|| text.get(at + 1..at + 3)).flatten().and_then(|two| u8::from_str_radix(two, 16).ok());
        out.push(hex.unwrap_or(bytes[at]));
        at += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn encoded(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { char::from(b).to_string() } else { format!("%{b:02X}") }).collect()
}
fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name, value).expect("自己写的，都是英文字母")
}

/// 边读边告诉界面传到哪了。
struct Watched<R> {
    from: R,
    id: u64,
    name: String,
    got: u64,
    all: u64,
    sending: bool,
    said: Instant,
    work: Work,
}
impl<R: Read> Read for Watched<R> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        if self.work.stopped() {
            return Err(io::ErrorKind::ConnectionAborted.into());
        }
        let n = self.from.read(into)?;
        self.got += n as u64;
        if self.said.elapsed() > Duration::from_millis(150) || self.got == self.all {
            self.said = Instant::now();
            self.work.say(json!({ "moving": self.id, "name": self.name, "at": self.got as f64 / self.all.max(1) as f64, "sending": self.sending }));
        }
        Ok(n)
    }
}
impl<R> Drop for Watched<R> {
    fn drop(&mut self) {
        self.work.say(json!({ "moved": self.id, "name": self.name, "sending": self.sending, "whole": self.got == self.all }));
    }
}

impl Share {
    fn list(&self) -> Value {
        json!({
            "text": *self.text.lock().unwrap(),
            "files": self.items.lock().unwrap().iter().map(|(id, one)| json!({ "id": id, "name": name_of(&one.path), "size": one.size })).collect::<Vec<_>>(),
        })
    }
    fn add(&self, path: &Path, deep: usize) {
        // 文件夹里的替身可能指到别处，不跟
        let Ok(about) = (if deep > 0 { fs::symlink_metadata(path) } else { fs::metadata(path) }) else { return };
        if about.is_dir() {
            // 文件夹里的一个个列出来；隐藏的不要
            let mut inside: Vec<_> = fs::read_dir(path).into_iter().flatten().flatten().map(|one| one.path()).filter(|one| !name_of(one).starts_with('.')).collect();
            inside.sort();
            return inside.iter().filter(|_| deep < 8).for_each(|one| self.add(one, deep + 1));
        }
        if !about.is_file() {
            return;
        }
        let mut items = self.items.lock().unwrap();
        if items.len() < 500 && !items.values().any(|one| one.path == path) {
            items.insert(self.next.fetch_add(1, Ordering::Relaxed), Item { path: path.into(), size: about.len() });
        }
    }
    fn answer(&self, mut request: Request) -> io::Result<()> {
        let url = request.url().to_owned();
        let (path, query) = url.split_once('?').unwrap_or((&url, ""));
        let Some(rest) = path.strip_prefix('/').and_then(|path| path.strip_prefix(self.key.as_str())).and_then(|path| path.strip_prefix('/')) else {
            return request.respond(Response::empty(404));
        };
        let json_header = || header("Content-Type", "application/json");
        match (request.method().clone(), rest) {
            (Method::Get, "") => {
                self.work.say(json!({ "visit": device(&request) }));
                let page = Response::from_string(PAGE)
                    .with_header(header("Content-Type", "text/html; charset=utf-8"))
                    .with_header(header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"))
                    .with_header(header("Referrer-Policy", "no-referrer"))
                    .with_header(header("X-Content-Type-Options", "nosniff"))
                    .with_header(header("Cache-Control", "no-store"));
                request.respond(page)
            }
            (Method::Get, "list") => request.respond(Response::from_string(self.list().to_string()).with_header(json_header()).with_header(header("Cache-Control", "no-store"))),
            (Method::Get, file) if file.starts_with("file/") => {
                let id = file[5..].parse::<u64>().ok();
                let found = id.and_then(|id| self.items.lock().unwrap().get(&id).map(|one| (id, one.path.clone())));
                let Some((id, path)) = found else { return request.respond(Response::empty(404)) };
                // 列出来以后可能又改过，按现在的大小传
                let Some((file, size)) = fs::File::open(&path).ok().and_then(|file| file.metadata().ok().map(|about| (file, about.len()))) else {
                    return request.respond(Response::empty(410));
                };
                let name = name_of(&path);
                let head = vec![
                    header("Content-Type", "application/octet-stream"),
                    header("Content-Disposition", &format!("attachment; filename*=UTF-8''{}", encoded(&name))),
                    header("X-Content-Type-Options", "nosniff"),
                ];
                let body = Watched { from: file.take(size), id, name, got: 0, all: size, sending: true, said: Instant::now(), work: self.work.clone() };
                // 总是写清楚多大，手机才有进度条
                request.respond(Response::new(200.into(), head, body, usize::try_from(size).ok(), None).with_chunked_threshold(usize::MAX))
            }
            (Method::Put, "up") => {
                let name = safe_name(&decoded(query.strip_prefix("name=").unwrap_or_default()));
                let Some(size) = request.body_length() else { return request.respond(Response::empty(411)) };
                match self.save(&mut request, &name, size as u64) {
                    Ok(place) => {
                        self.work.say(json!({ "file": place, "size": size, "from": device(&request) }));
                        request.respond(Response::from_string("true").with_header(json_header()))
                    }
                    Err(Trouble(why)) => {
                        self.work.say(json!({ "problem": why, "name": name }));
                        request.respond(Response::empty(500))
                    }
                }
            }
            (Method::Post, "text") => {
                let mut text = String::new();
                if request.body_length().is_none_or(|size| size as u64 > LONGEST_TEXT) || request.as_reader().take(LONGEST_TEXT).read_to_string(&mut text).is_err() {
                    return request.respond(Response::empty(413));
                }
                if !text.trim().is_empty() {
                    self.work.say(json!({ "words": text, "from": device(&request) }));
                }
                request.respond(Response::from_string("true").with_header(json_header()))
            }
            _ => request.respond(Response::empty(404)),
        }
    }
    fn save(&self, request: &mut Request, name: &str, size: u64) -> Result<PathBuf, Trouble> {
        let wanted = self.folder.join(name);
        let half = temporary(&wanted);
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut body = Watched { from: request.as_reader().take(size), id, name: name.into(), got: 0, all: size, sending: false, said: Instant::now(), work: self.work.clone() };
        let done = fs::File::create(&half).and_then(|mut file| io::copy(&mut body, &mut file));
        match done {
            Ok(got) if got == size => Ok(keep(&half, &wanted)?),
            other => {
                let _ = fs::remove_file(&half);
                Err(other.err().map_or_else(|| Trouble("failed:cut".into()), Trouble::from))
            }
        }
    }
}

/// 从浏览器说的话里猜是什么设备。
fn device(request: &Request) -> &'static str {
    let agent = request.headers().iter().find(|one| one.field.equiv("User-Agent")).map_or("", |one| one.value.as_str());
    ["iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux"].into_iter().find(|name| agent.contains(name)).map_or("", |name| if name == "Macintosh" { "Mac" } else { name })
}

fn serve(folder: PathBuf, ip: IpAddr, work: &Work) -> Result<(Arc<Share>, Arc<Server>, String), Trouble> {
    let server = Arc::new(Server::http((ip, 0)).map_err(|_| Trouble("failed:share.address".into()))?);
    let port = server.server_addr().to_ip().map_or(0, |at| at.port());
    let share = Arc::new(Share { key: secret()?, folder, items: Mutex::default(), text: Mutex::default(), next: AtomicU64::new(1), busy: AtomicUsize::new(0), work: work.clone() });
    let link = format!("http://{ip}:{port}/{}/", share.key);
    let (ours, server_too) = (share.clone(), server.clone());
    thread::spawn(move || {
        for request in server_too.incoming_requests() {
            let share = ours.clone();
            if share.work.stopped() || share.busy.fetch_add(1, Ordering::Relaxed) >= MOST {
                share.busy.fetch_sub(1, Ordering::Relaxed);
                let _ = request.respond(Response::empty(503));
                continue;
            }
            thread::spawn(move || {
                let _ = share.answer(request); // 对方走了，回答就送不到
                share.busy.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });
    Ok((share, server, link))
}

/// 开着，直到工具不要了。手机传来的放进“下载”。`{address}` 是用哪个地址，不写挑最像的。
pub fn open(data: &Value, work: &Work) -> Done {
    let all = addresses();
    let wanted = data["address"].as_str().unwrap_or_default();
    let ip = all.iter().map(|one| one.1).find(|ip| ip.to_string() == wanted).or(all.first().map(|one| one.1)).ok_or_else(|| Trouble("failed:share.offline".into()))?;
    let (share, server, link) = serve(crate::place::home().join("Downloads"), ip, work)?;
    OPEN.lock().unwrap().insert(key(data, "job"), share);
    work.say(json!({ "link": link, "address": ip, "others": all.iter().map(|(name, ip)| json!({ "name": name, "address": ip })).collect::<Vec<_>>() }));
    while !work.stopped() {
        thread::sleep(Duration::from_millis(100));
    }
    OPEN.lock().unwrap().remove(&key(data, "job"));
    server.unblock();
    Ok(Value::Null)
}
/// 给手机的有哪些：加 `paths`，去掉 `remove`，换 `text`。返回现在的全部。
pub fn offer(data: &Value) -> Done {
    let share = OPEN.lock().unwrap().get(&key(data, "share")).cloned().ok_or_else(|| Trouble("gone:".into()))?;
    let roots = Roots::of(data);
    for path in data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        share.add(&roots.whole(path)?, 0);
    }
    if let Some(id) = data["remove"].as_u64() {
        share.items.lock().unwrap().remove(&id);
    }
    if let Some(text) = data["text"].as_str() {
        *share.text.lock().unwrap() = text.into();
    }
    Ok(share.list()["files"].take())
}

#[cfg(test)]
mod tests {
    use std::{io::Write, net::TcpStream};

    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn names_from_a_phone_stay_in_the_folder() {
        for (given, kept) in [("../../a.txt", "a.txt"), ("..\\b.txt", "b.txt"), (".zshrc", "zshrc"), ("a:b?.png", "ab.png"), ("", "file"), ("..", "file"), ("照片.jpg", "照片.jpg")] {
            assert_eq!(safe_name(given), kept, "{given}");
        }
        assert!(safe_name(&("长".repeat(300) + ".pdf")).len() <= 200);
        assert_eq!(decoded(&encoded("a b/照片%.jpg")), "a b/照片%.jpg");
        assert_eq!(decoded("%zz%"), "%zz%");
    }

    /// 真的开一个只在本机的，走一遍。
    #[test]
    fn a_phone_can_take_and_give() {
        let (_kept, place) = scratch("share");
        let given = place.join("给手机.txt");
        fs::write(&given, "hello").unwrap();
        fs::create_dir(place.join("in")).unwrap();
        let work = idle();
        let (share, server, link) = serve(place.join("in"), "127.0.0.1".parse().unwrap(), &work).unwrap();
        OPEN.lock().unwrap().insert(("a".into(), "1".into()), share);
        let more = json!({ "home": "a", "share": "1", "paths": [given], "text": "一段字", "roots": [place] });
        assert_eq!(offer(&more).unwrap()[0]["name"], "给手机.txt");
        assert!(offer(&json!({ "home": "b", "share": "1" })).is_err(), "别的工具的碰不到");
        assert!(offer(&json!({ "home": "a", "share": "1", "paths": ["/etc/hosts"], "roots": [place] })).is_err());
        let (host, path) = link.strip_prefix("http://").unwrap().split_once('/').unwrap();
        let ask = |method: &str, path: &str, body: &str| {
            let mut to = TcpStream::connect(host).unwrap();
            write!(to, "{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            to.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let mut back = String::new();
            to.read_to_string(&mut back).unwrap();
            back
        };
        assert!(ask("GET", "/", "").starts_with("HTTP/1.1 404"), "没有那段字就进不来");
        assert!(ask("GET", "/000000000000000000000000/list", "").starts_with("HTTP/1.1 404"));
        assert!(ask("GET", &format!("/{path}"), "").contains("<!doctype html>"));
        let list = ask("GET", &format!("/{path}list"), "");
        assert!(list.contains("给手机.txt") && list.contains("一段字"), "{list}");
        let file = ask("GET", &format!("/{path}file/1"), "");
        assert!(file.ends_with("\r\n\r\nhello") && file.contains("Content-Length: 5"), "{file}");
        assert!(ask("GET", &format!("/{path}file/9"), "").starts_with("HTTP/1.1 404"));
        for _ in 0..2 {
            assert!(ask("PUT", &format!("/{path}up?name=..%2Fup.txt"), "from phone").starts_with("HTTP/1.1 200"));
        }
        assert_eq!(fs::read_to_string(place.join("in/up.txt")).unwrap(), "from phone");
        assert!(place.join("in/up 2.txt").exists(), "同名的不盖掉");
        assert_eq!(fs::read_dir(place.join("in")).unwrap().count(), 2, "没有留下临时文件");
        work.stop();
        server.unblock();
        drop(server);
        let closed = (0..100).any(|_| {
            thread::sleep(Duration::from_millis(50));
            TcpStream::connect(host).is_err()
        });
        assert!(closed, "停了端口就关");
    }
}
