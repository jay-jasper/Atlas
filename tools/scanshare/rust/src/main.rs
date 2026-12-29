//! 扫码快传：在局域网里开一个临时网页，手机扫码就能收发，什么都不用装。
//! 窗口开着才开端口；网址里有一段猜不到的字，每次都不一样，不对的一律当没有这个网页。

use std::{
    collections::BTreeMap,
    fs,
    io::{self, BufRead, Read},
    net::IpAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, atomic::{AtomicU64, AtomicUsize, Ordering}},
    thread,
    time::{Duration, Instant},
};

use qrcode::{EcLevel, QrCode, types::Color};
use serde_json::{Value, json};
use tiny_http::{Header, Method, Request, Response, Server};
use tool::{Problem, Result, base64, clean, give_up, keep, name_of, reveal, tell, temporary};

const PAGE: &str = include_str!("page.html");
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
}

/// 96 位随机数。
fn secret() -> Result<String> {
    let mut bytes = [0u8; 12];
    getrandom::fill(&mut bytes).map_err(|error| Problem(error.to_string()))?;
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

/// 二维码画成一张图，黑底白字的主题里也是白底黑字，不然扫不出来。
fn picture(link: &str) -> Result<String> {
    let code = QrCode::with_error_correction_level(link, EcLevel::M).map_err(|error| Problem(error.to_string()))?;
    let (width, dots) = (code.width(), code.to_colors());
    let path: String = dots.iter().enumerate().filter(|(_, dot)| **dot == Color::Dark).map(|(n, _)| format!("M{} {}h1v1h-1z", n % width + 2, n / width + 2)).collect();
    let side = width + 4;
    let svg = format!(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side} {side}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h{side}v{side}H0z"/><path d="{path}"/></svg>"##);
    Ok(format!("data:image/svg+xml;base64,{}", base64(svg.as_bytes())))
}

/// 手机给的文件名只留最后一段，去掉不能用的字。
fn safe_name(name: &str) -> String {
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
}
impl<R: Read> Read for Watched<R> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        let n = self.from.read(into)?;
        self.got += n as u64;
        if self.said.elapsed() > Duration::from_millis(150) || self.got == self.all {
            self.said = Instant::now();
            tell(&json!({ "moving": self.id, "name": self.name, "at": self.got as f64 / self.all.max(1) as f64, "sending": self.sending }));
        }
        Ok(n)
    }
}
impl<R> Drop for Watched<R> {
    fn drop(&mut self) {
        tell(&json!({ "moved": self.id, "name": self.name, "sending": self.sending, "whole": self.got == self.all }));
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
        let Ok(about) = fs::metadata(path) else { return };
        if about.is_dir() {
            // 文件夹里的一个个列出来；隐藏的不要
            let mut inside: Vec<_> = fs::read_dir(path).into_iter().flatten().flatten().map(|one| one.path()).filter(|one| !name_of(one).starts_with('.')).collect();
            inside.sort();
            return inside.iter().filter(|_| deep < 8).for_each(|one| self.add(one, deep + 1));
        }
        let mut items = self.items.lock().unwrap();
        if items.len() < 500 && !items.values().any(|one| one.path == path) {
            items.insert(self.next.fetch_add(1, Ordering::Relaxed), Item { path: path.into(), size: about.len() });
        }
    }
    /// 界面说的一句话。
    fn told(&self, message: &Value) {
        for path in message["add"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            self.add(Path::new(path), 0);
        }
        if let Some(id) = message["remove"].as_u64() {
            self.items.lock().unwrap().remove(&id);
        }
        if let Some(text) = message["text"].as_str() {
            *self.text.lock().unwrap() = text.into();
        }
        tell(&json!({ "offered": self.list()["files"] }));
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
                tell(&json!({ "visit": device(&request) }));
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
                let body = Watched { from: file.take(size), id, name, got: 0, all: size, sending: true, said: Instant::now() };
                // 总是写清楚多大，手机才有进度条
                request.respond(Response::new(200.into(), head, body, usize::try_from(size).ok(), None).with_chunked_threshold(usize::MAX))
            }
            (Method::Put, "up") => {
                let name = safe_name(&decoded(query.strip_prefix("name=").unwrap_or_default()));
                let Some(size) = request.body_length() else { return request.respond(Response::empty(411)) };
                match self.save(&mut request, &name, size as u64) {
                    Ok(place) => {
                        tell(&json!({ "file": place, "size": size, "from": device(&request) }));
                        request.respond(Response::from_string("true").with_header(json_header()))
                    }
                    Err(Problem(why)) => {
                        tell(&json!({ "problem": why }));
                        request.respond(Response::from_string(why).with_status_code(500))
                    }
                }
            }
            (Method::Post, "text") => {
                let mut text = String::new();
                if request.body_length().is_none_or(|size| size as u64 > LONGEST_TEXT) || request.as_reader().take(LONGEST_TEXT).read_to_string(&mut text).is_err() {
                    return request.respond(Response::empty(413));
                }
                if !text.trim().is_empty() {
                    tell(&json!({ "words": text, "from": device(&request) }));
                }
                request.respond(Response::from_string("true").with_header(json_header()))
            }
            _ => request.respond(Response::empty(404)),
        }
    }
    fn save(&self, request: &mut Request, name: &str, size: u64) -> Result<PathBuf> {
        let wanted = self.folder.join(name);
        let half = temporary(&wanted);
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut body = Watched { from: request.as_reader().take(size), id, name: name.into(), got: 0, all: size, sending: false, said: Instant::now() };
        let done = fs::File::create(&half).and_then(|mut file| io::copy(&mut body, &mut file));
        match done {
            Ok(got) if got == size => keep(&half, &wanted),
            other => {
                let _ = fs::remove_file(&half);
                Err(other.err().map_or_else(|| Problem::new(format!("“{name}”传到一半断了"), format!("“{name}” was cut off")), Problem::from))
            }
        }
    }
}

/// 从浏览器说的话里猜是什么设备。
fn device(request: &Request) -> &'static str {
    let agent = request.headers().iter().find(|one| one.field.equiv("User-Agent")).map_or("", |one| one.value.as_str());
    ["iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux"].into_iter().find(|name| agent.contains(name)).map_or("", |name| if name == "Macintosh" { "Mac" } else { name })
}

fn open(folder: PathBuf, ip: IpAddr) -> Result<(Arc<Share>, String)> {
    let server = Server::http((ip, 0)).map_err(|_| Problem::new("这个地址开不了，换一个试试", "Couldn’t open that address. Try another one"))?;
    let port = server.server_addr().to_ip().map_or(0, |at| at.port());
    let share = Arc::new(Share { key: secret()?, folder, items: Mutex::default(), text: Mutex::default(), next: AtomicU64::new(1), busy: AtomicUsize::new(0) });
    let link = format!("http://{ip}:{port}/{}/", share.key);
    let ours = share.clone();
    thread::spawn(move || {
        for request in server.incoming_requests() {
            let share = ours.clone();
            if share.busy.fetch_add(1, Ordering::Relaxed) >= MOST {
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
    Ok((share, link))
}

fn stay(folder: &str, wanted: &str) -> Result<()> {
    let all = addresses();
    let ip = all.iter().map(|one| one.1).find(|ip| ip.to_string() == wanted).or(all.first().map(|one| one.1))
        .ok_or_else(|| Problem::new("这台电脑现在没连网络。连上和手机一样的 Wi-Fi 再试", "This computer isn’t on a network. Join the same Wi-Fi as your phone and try again"))?;
    let folder = if folder.is_empty() { downloads() } else { folder.into() };
    let (share, link) = open(folder, ip)?;
    tell(&json!({ "link": link, "picture": picture(&link)?, "address": ip, "others": all.iter().map(|(name, ip)| json!({ "name": name, "address": ip })).collect::<Vec<_>>() }));
    for line in io::stdin().lock().lines() {
        if let Ok(message) = serde_json::from_str(&line?) {
            share.told(&message);
        }
    }
    Ok(())
}
fn downloads() -> PathBuf {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map_or_else(std::env::temp_dir, PathBuf::from);
    home.join("Downloads")
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let done = match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["stay", folder, ip] => stay(folder, ip),
        ["reveal", ..] => reveal(&args[1..]).map(|ok| tell(&ok)),
        _ => Err(Problem("unknown".into())),
    };
    clean(); // 传到一半的不留下
    if let Err(problem) = done {
        give_up(&problem);
    }
}

#[cfg(test)]
mod tests {
    use std::{io::Write, net::TcpStream};

    use tool::Scratch;

    use super::*;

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
        let place = Scratch::new("scanshare");
        let given = place.0.join("给手机.txt");
        fs::write(&given, "hello").unwrap();
        fs::create_dir(place.0.join("in")).unwrap();
        let (share, link) = open(place.0.join("in"), "127.0.0.1".parse().unwrap()).unwrap();
        share.told(&json!({ "add": [given], "text": "一段字" }));
        let (host, path) = link.strip_prefix("http://").unwrap().split_once('/').unwrap();
        let ask = |method: &str, path: &str, body: &str| {
            let mut to = TcpStream::connect(host).unwrap();
            write!(to, "{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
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
        assert_eq!(fs::read_to_string(place.0.join("in/up.txt")).unwrap(), "from phone");
        assert!(place.0.join("in/up 2.txt").exists(), "同名的不盖掉");
        assert_eq!(fs::read_dir(place.0.join("in")).unwrap().count(), 2, "没有留下临时文件");
    }
}
