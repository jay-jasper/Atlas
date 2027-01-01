//! 当主人：一个只认这几条路的小服务器。收下以前要用户同意。

use std::{
    collections::{BTreeMap, HashMap},
    fs, io::{self, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use tokio::{io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt}, net::TcpListener, sync::oneshot, time::timeout};
use tokio_rustls::TlsAcceptor;
use tool::{Problem, Result, fresh, keep, net::reqwest::Url, say, tell, temporary};

use crate::{ME, State, addresses, info, meet, short, shout, state, token};

struct Piece {
    name: String,
    size: u64,
    kind: String,
    preview: Option<String>,
    token: String,
    got: u64,
    /// 正在收，或者收好了。
    taken: bool,
    done: bool,
}
/// 别人发来的一批。
pub struct Arrival {
    pub id: String,
    alias: String,
    address: String,
    pieces: BTreeMap<String, Piece>,
    answer: Option<oneshot::Sender<(u16, Value)>>,
    pub accepted: bool,
    pub last: Instant,
    saved: Vec<PathBuf>,
    /// 对方说的文件夹名，和真正存成的名字。
    folders: HashMap<String, String>,
}
impl Arrival {
    fn size(&self) -> u64 {
        self.pieces.values().fold(0, |sum, one| sum.saturating_add(one.size))
    }
    /// 只是一段文字，内容已经在预告里了。
    fn words(&self) -> Option<&str> {
        let only = self.pieces.values().next().filter(|one| self.pieces.len() == 1 && one.kind.starts_with("text/plain"))?;
        only.preview.as_deref()
    }
}
/// 用户说收还是不收。
pub fn answer(id: &str, yes: bool) {
    let mut state = state();
    let Some(one) = state.arrival.as_mut().filter(|one| one.id == id && !one.accepted) else { return };
    let Some(answer) = one.answer.take() else { return };
    if !yes {
        let _ = answer.send((403, json!({ "message": "declined" })));
        state.arrival = None;
    } else if one.words().is_some() {
        let _ = answer.send((204, Value::Null));
        state.arrival = None;
    } else {
        (one.accepted, one.last) = (true, Instant::now());
        let tokens: BTreeMap<_, _> = one.pieces.iter().map(|(id, piece)| (id, &piece.token)).collect();
        let _ = answer.send((200, json!({ "sessionId": one.id, "files": tokens })));
    }
}

pub async fn open(port: u16, quiet: bool) -> Result<()> {
    let place = if quiet { Ipv4Addr::LOCALHOST } else { Ipv4Addr::UNSPECIFIED };
    let main = match TcpListener::bind((place, port)).await {
        // 端口被占了，多半是 LocalSend 开着，换一个
        Err(_) if port != 0 => TcpListener::bind((place, 0)).await?,
        other => other?,
    };
    let port = main.local_addr()?.port();
    state().port = port;
    tell(&json!({ "me": state().alias.clone(), "addresses": addresses(), "port": port }));
    shout::shout(true);
    // 有的网络只有 IPv6；没有也不要紧
    if !quiet && let Ok(more) = only_v6(port) {
        tokio::spawn(accept(more));
    }
    accept(main).await;
    Ok(())
}
fn only_v6(port: u16) -> io::Result<TcpListener> {
    let socket = socket2::Socket::new(socket2::Domain::IPV6, socket2::Type::STREAM, None)?;
    socket.set_only_v6(true)?;
    #[cfg(unix)]
    socket.set_reuse_address(true)?;
    socket.set_nonblocking(true)?;
    socket.bind(&SocketAddr::from((Ipv6Addr::UNSPECIFIED, port)).into())?;
    socket.listen(128)?;
    TcpListener::from_std(socket.into())
}
async fn accept(from: TcpListener) {
    loop {
        let Ok((socket, who)) = from.accept().await else {
            // 打开的文件太多之类的，缓一缓
            tokio::time::sleep(Duration::from_millis(200)).await;
            continue;
        };
        tokio::spawn(async move {
            let address = match who.ip() {
                IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or(IpAddr::V6(ip), IpAddr::V4),
                ip => ip,
            }.to_string();
            match &ME.tls {
                Some(config) => if let Ok(Ok(socket)) = timeout(Duration::from_secs(15), TlsAcceptor::from(config.clone()).accept(socket)).await {
                    Link { socket, address, buffer: vec![] }.serve().await;
                },
                None => Link { socket, address, buffer: vec![] }.serve().await,
            }
        });
    }
}

struct Head {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
}
/// 正文还剩多少。不整个放进内存，一段一段给。
#[derive(Debug, PartialEq)]
enum Left {
    Plain(u64),
    /// 这一块还剩多少，连末尾的换行。
    Chunk(u64),
}
impl Head {
    /// 开头那几行。看不懂就是 `None`。
    fn new(text: &str) -> Option<Self> {
        let mut lines = text.split("\r\n");
        let mut first = lines.next()?.split(' ').filter(|one| !one.is_empty());
        let (method, to) = (first.next()?.to_owned(), first.next().filter(|to| to.starts_with('/'))?);
        let to = Url::parse(&format!("http://atlas{to}")).ok()?;
        let headers = lines.filter_map(|line| line.split_once(':')).map(|(name, value)| (name.to_lowercase(), value.trim().to_owned())).collect();
        Some(Self { method, path: to.path().into(), query: to.query_pairs().into_owned().collect(), headers })
    }
    fn header(&self, name: &str) -> &str {
        self.headers.get(name).map_or("", String::as_str)
    }
    fn body(&self) -> Left {
        if self.header("transfer-encoding").to_lowercase().contains("chunked") { Left::Chunk(0) } else { Left::Plain(self.header("content-length").parse().unwrap_or(0)) }
    }
}
struct Link<S> {
    socket: S,
    address: String,
    buffer: Vec<u8>,
}
impl<S: AsyncRead + AsyncWrite + Unpin> Link<S> {
    /// 再收一段。对方关了就是错。
    async fn more(&mut self) -> io::Result<()> {
        self.buffer.reserve(64 << 10);
        if self.socket.read_buf(&mut self.buffer).await? == 0 { Err(io::ErrorKind::UnexpectedEof.into()) } else { Ok(()) }
    }
    /// 收到 `mark` 为止，不含 `mark`。太长就不要了。
    async fn until(&mut self, mark: &[u8], most: usize) -> io::Result<String> {
        loop {
            if let Some(at) = self.buffer.windows(mark.len()).position(|part| part == mark) {
                let text = String::from_utf8_lossy(&self.buffer[..at]).into_owned();
                self.buffer.drain(..at + mark.len());
                return Ok(text);
            }
            if self.buffer.len() >= most {
                return Err(io::ErrorKind::InvalidData.into());
            }
            self.more().await?;
        }
    }
    /// 正文的下一段，完了是 `None`。等到一半放弃也不会丢东西。
    async fn part(&mut self, left: &mut Left) -> io::Result<Option<Vec<u8>>> {
        loop {
            let now = match left {
                Left::Plain(0) => return Ok(None),
                Left::Plain(left) => *left,
                Left::Chunk(0) => {
                    let line = self.until(b"\r\n", 4096).await?;
                    let size = u64::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16).map_err(|_| io::ErrorKind::InvalidData)?;
                    *left = if size == 0 { Left::Plain(0) } else { Left::Chunk(size.checked_add(2).ok_or(io::ErrorKind::InvalidData)?) };
                    continue;
                }
                Left::Chunk(left) if *left <= 2 => {
                    if self.buffer.is_empty() {
                        self.more().await?;
                    }
                    let skip = self.buffer.len().min(*left as usize);
                    self.buffer.drain(..skip);
                    *left -= skip as u64;
                    continue;
                }
                Left::Chunk(left) => *left - 2,
            };
            if self.buffer.is_empty() {
                self.more().await?;
            }
            let rest = self.buffer.split_off(self.buffer.len().min(usize::try_from(now).unwrap_or(usize::MAX)));
            let part = std::mem::replace(&mut self.buffer, rest);
            let (Left::Plain(left) | Left::Chunk(left)) = left;
            *left -= part.len() as u64;
            return Ok(Some(part));
        }
    }
    async fn reply(&mut self, code: u16, value: &Value) {
        let data = if value.is_null() { String::new() } else { value.to_string() };
        let words = format!("HTTP/1.1 {code} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{data}", if code < 300 { "OK" } else { "Error" }, data.len());
        if self.socket.write_all(words.as_bytes()).await.is_ok() {
            let _ = self.socket.shutdown().await;
            // 对方可能还在发，马上关掉它就看不到回答了
            let _ = timeout(Duration::from_secs(1), async { while self.more().await.is_ok() { self.buffer.clear() } }).await;
        }
    }
    async fn serve(mut self) {
        let Ok(Ok(text)) = timeout(Duration::from_secs(30), self.until(b"\r\n\r\n", 65536)).await else { return };
        let Some(head) = Head::new(&text) else { return self.reply(400, &Value::Null).await };
        if head.header("expect").eq_ignore_ascii_case("100-continue") && self.socket.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await.is_err() {
            return;
        }
        let (code, value) = match (head.method.as_str(), head.path.as_str()) {
            ("GET", "/api/localsend/v2/info" | "/api/localsend/v1/info") => (200, info()),
            ("POST", "/api/localsend/v2/register") => match self.whole(&head).await {
                Some(d) => {
                    meet(&d, &self.address, None, None);
                    (200, info())
                }
                None => (400, Value::Null),
            },
            ("POST", "/api/localsend/v2/prepare-upload") => match self.whole(&head).await {
                Some(d) => match self.prepare(&d).await {
                    Some(answer) => answer,
                    None => return,
                },
                None => (400, Value::Null),
            },
            ("POST", "/api/localsend/v2/upload") => self.upload(&head).await,
            ("POST", "/api/localsend/v2/cancel") => {
                if let Some(one) = state().arrival.take_if(|one| Some(&one.id) == head.query.get("sessionId") && one.address == self.address) {
                    tell(&json!({ "gone": one.id, "text": say(format!("{} 已取消", one.alias), format!("{} canceled", one.alias)) }));
                }
                (200, Value::Null)
            }
            _ => (404, Value::Null),
        };
        self.reply(code, &value).await;
    }
    /// 整个正文，是一个 JSON 对象才算。
    async fn whole(&mut self, head: &Head) -> Option<Value> {
        let (mut left, mut all) = (head.body(), vec![]);
        while let Some(part) = timeout(Duration::from_secs(30), self.part(&mut left)).await.ok()?.ok()? {
            all.extend(part);
            if all.len() >= 8 << 20 {
                return None;
            }
        }
        serde_json::from_slice(&all).ok().filter(Value::is_object)
    }
    /// 对方问收不收：等用户说。对方等不及走了就是 `None`。
    async fn prepare(&mut self, d: &Value) -> Option<(u16, Value)> {
        let (say_it, answer) = oneshot::channel();
        let id = token();
        {
            let mut state = state();
            if state.arrival.as_ref().is_some_and(|old| old.last.elapsed() < Duration::from_secs(if old.accepted { 60 } else { 300 })) {
                return Some((409, json!({ "message": "busy" })));
            }
            let pieces: BTreeMap<String, Piece> = d["files"].as_object().into_iter().flatten().map(|(id, one)| {
                let text = |key: &str| one[key].as_str().map(str::to_owned);
                (id.clone(), Piece { name: text("fileName").unwrap_or_else(|| "file".into()), size: one["size"].as_u64().unwrap_or(0), kind: text("fileType").unwrap_or_default(), preview: text("preview"), token: token(), got: 0, taken: false, done: false })
            }).collect();
            if pieces.is_empty() {
                return Some((400, Value::Null));
            }
            let one = Arrival { id: id.clone(), alias: short(d["info"]["alias"].as_str().unwrap_or(&self.address)), address: self.address.clone(), pieces, answer: Some(say_it), accepted: false, last: Instant::now(), saved: vec![], folders: HashMap::new() };
            let mut names: Vec<_> = one.pieces.values().take(5).map(|one| &one.name).collect();
            names.sort();
            tell(&json!({ "incoming": id, "from": one.alias, "count": one.pieces.len(), "size": one.size(), "names": names, "words": one.words() }));
            state.arrival = Some(one);
        }
        tokio::select! {
            answer = answer => Some(answer.unwrap_or((403, json!({ "message": "declined" })))),
            () = async { while self.more().await.is_ok() { self.buffer.clear() } } => {
                if state().arrival.take_if(|one| one.id == id && !one.accepted).is_some() {
                    tell(&json!({ "gone": id }));
                }
                None
            }
        }
    }
    async fn upload(&mut self, head: &Head) -> (u16, Value) {
        let word = |key: &str| head.query.get(key).map_or("", String::as_str);
        let (session, id) = (word("sessionId"), word("fileId"));
        // 是用户答应过的那一批、同一台发来的、记号对、还没收过，才收
        let (name, size, place) = {
            let mut state = state();
            let State { arrival, folder, .. } = &mut *state;
            let Some(one) = arrival.as_mut().filter(|one| one.accepted && one.id == session && one.address == self.address) else { return (403, Value::Null) };
            let Some(piece) = one.pieces.get_mut(id).filter(|piece| piece.token == word("token") && !piece.taken) else { return (403, Value::Null) };
            match spot(&piece.name, folder, &mut one.folders) {
                Ok(place) => {
                    piece.taken = true;
                    (piece.name.clone(), piece.size, place)
                }
                Err(problem) => return (500, json!({ "message": problem.0 })),
            }
        };
        let half = temporary(&place);
        let done = match fs::OpenOptions::new().write(true).create_new(true).open(&half) {
            Ok(file) => self.pour(head, file, session, id, &name, size).await,
            Err(_) => false,
        };
        let mut state = state();
        // 没人要了就不留；说的大小和收到的一样，才算收好
        let mut one = state.arrival.as_mut().filter(|one| one.id == session);
        let kept = if done && one.is_some() { keep(&half, &place).ok() } else { None };
        let Some(real) = kept else {
            let _ = fs::remove_file(&half);
            if let Some(one) = &mut one && let Some(piece) = one.pieces.get_mut(id) {
                (piece.taken, piece.got) = (false, 0);
                tell(&json!({ "failed": session, "text": say(format!("{name} 未接收完整"), format!("{name} didn’t arrive in full")) }));
            }
            return (500, Value::Null);
        };
        mark(&real);
        if let Some(one) = one {
            one.saved.push(real);
            if let Some(piece) = one.pieces.get_mut(id) {
                piece.done = true;
            }
            if one.pieces.values().all(|piece| piece.done) {
                tell(&json!({ "received": session, "from": one.alias, "files": one.saved }));
                state.arrival = None;
            }
        }
        (200, Value::Null)
    }
    /// 边收边写。收到的正好是说好的大小才是 `true`。
    async fn pour(&mut self, head: &Head, mut file: fs::File, session: &str, id: &str, name: &str, size: u64) -> bool {
        let (mut left, mut got, mut said) = (head.body(), 0, None::<Instant>);
        loop {
            let part = match timeout(Duration::from_secs(5), self.part(&mut left)).await {
                Ok(Ok(Some(part))) => part,
                Ok(Ok(None)) => return got == size,
                Ok(Err(_)) => return false,
                // 没动静的时候也看看是不是取消了
                Err(_) => vec![],
            };
            got += part.len() as u64;
            // 发得比说好的多，不收
            if got > size || tokio::task::block_in_place(|| file.write_all(&part)).is_err() {
                return false;
            }
            let mut state = state();
            let Some(one) = state.arrival.as_mut().filter(|one| one.id == session) else { return false };
            if part.is_empty() {
                continue;
            }
            one.last = Instant::now();
            if let Some(piece) = one.pieces.get_mut(id) {
                piece.got = got;
            }
            if said.is_none_or(|at| at.elapsed() > Duration::from_millis(150)) {
                said = Some(Instant::now());
                let all: u64 = one.pieces.values().map(|one| one.got).sum();
                tell(&json!({ "progress": session, "at": (all as f64 / one.size().max(1) as f64).min(1.0), "text": name }));
            }
        }
    }
}
/// 存到哪。名字是对方给的，不让它跑出下载文件夹。
fn spot(name: &str, folder: &Path, folders: &mut HashMap<String, String>) -> Result<PathBuf> {
    let name = name.replace('\\', "/");
    let mut parts: Vec<String> = name.split('/').map(safe).filter(|part| !part.is_empty()).collect();
    let file = parts.pop().ok_or_else(|| Problem::new("文件名无效", "Invalid file name"))?;
    let mut place = folder.to_owned();
    if let Some((top, rest)) = parts.split_first() {
        // 同一批里的同一个文件夹放一起，和以前的不混
        let real = folders.entry(top.clone()).or_insert_with(|| tool::name_of(&fresh(&folder.join(top))));
        place.push(real);
        place.extend(rest);
    }
    fs::create_dir_all(&place)?;
    Ok(place.join(file.chars().take(200).collect::<String>()))
}
/// 一段名字，去掉会出事的字。`.` 和 `..` 变成空的，藏起来的变成看得见的。
fn safe(part: &str) -> String {
    let mut part = part.replace(':', "-").trim_matches(char::is_control).to_owned();
    if cfg!(windows) {
        part = part.replace(['<', '>', '"', '|', '?', '*'], "-").replace(char::is_control, "").trim_end_matches(['.', ' ']).to_owned();
        let base = part.split('.').next().unwrap_or("").trim_end().to_uppercase();
        let port = |start: &str| base.strip_prefix(start).is_some_and(|rest| rest.chars().count() == 1 && rest != "0");
        // 这些名字是设备，不是文件
        if ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&base.as_str()) || port("COM") || port("LPT") {
            part.insert(0, '_');
        }
    }
    if part == "." || part == ".." {
        return String::new();
    }
    if part.starts_with('.') { format!("_{}", &part[1..]) } else { part }
}
/// 和浏览器下载的一样，打开程序时系统会先问。
#[cfg(target_os = "macos")]
fn mark(path: &Path) {
    use objc2_foundation::{NSDictionary, NSString, NSURL, NSURLQuarantinePropertiesKey};
    let words = |text: &str| NSString::from_str(text);
    let about = NSDictionary::from_retained_objects(&[&*words("LSQuarantineType"), &*words("LSQuarantineAgentName")], &[words("LSQuarantineTypeOtherDownload"), words("Atlas")]);
    // SAFETY: 这一项要的就是这样的字典
    let _ = unsafe { NSURL::fileURLWithPath(&words(&path.to_string_lossy())).setResourceValue_forKey_error(Some(&about), NSURLQuarantinePropertiesKey) };
}
#[cfg(windows)]
fn mark(path: &Path) {
    let mut place = path.as_os_str().to_owned();
    place.push(":Zone.Identifier");
    let _ = fs::write(place, "[ZoneTransfer]\r\nZoneId=3\r\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tool::Scratch;

    #[test]
    fn names_stay_in_the_folder() {
        let place = Scratch::new("lan-names");
        let mut folders = HashMap::new();
        let mut at = |name: &str| spot(name, &place.0, &mut folders).map(|path| path.strip_prefix(&place.0).unwrap().to_string_lossy().replace('\\', "/"));
        assert_eq!(at("../../etc/passwd").unwrap(), "etc/passwd");
        assert_eq!(at("/a.txt").unwrap(), "a.txt");
        assert_eq!(at("..\\..\\b:c.txt").unwrap(), "b-c.txt");
        assert_eq!(at(".zshrc").unwrap(), "_zshrc");
        assert!(at("..").is_err() && at("").is_err() && at("a/../..").unwrap() == "a");
        assert_eq!(at(&"长".repeat(300)).unwrap().chars().count(), 200);
        fs::create_dir(place.0.join("照片")).unwrap();
        // 以前就有的文件夹不混进去；同一批的放一起
        assert_eq!(at("照片/1.jpg").unwrap(), "照片 2/1.jpg");
        assert_eq!(at("照片/里/2.jpg").unwrap(), "照片 2/里/2.jpg");
        #[cfg(windows)]
        assert_eq!((at("nul.txt").unwrap(), at("a?. ").unwrap()), ("_nul.txt".into(), "a-".into()));
    }
    #[tokio::test]
    async fn reads_chunks_split_anywhere() {
        let text = b"POST /x?a=%2F1&b HTTP/1.1\r\nTransfer-Encoding: Chunked\r\n\r\n5;x=1\r\nhello\r\n1\r\n!\r\n0\r\n\r\n";
        for cut in 1..text.len() {
            let (mut far, socket) = tokio::io::duplex(1 << 16);
            tokio::spawn(async move {
                for part in [&text[..cut], &text[cut..]] {
                    far.write_all(part).await.unwrap();
                    tokio::task::yield_now().await;
                }
                far
            });
            let mut link = Link { socket, address: String::new(), buffer: vec![] };
            let head = Head::new(&link.until(b"\r\n\r\n", 65536).await.unwrap()).unwrap();
            assert_eq!((head.path.as_str(), head.query["a"].as_str()), ("/x", "/1"));
            let (mut left, mut all) = (head.body(), vec![]);
            while let Some(part) = link.part(&mut left).await.unwrap() {
                all.extend(part);
            }
            assert_eq!(all, b"hello!");
        }
        assert!(Head::new("GET").is_none() && Head::new("GET http://x/ HTTP/1.1").is_none());
    }
}
