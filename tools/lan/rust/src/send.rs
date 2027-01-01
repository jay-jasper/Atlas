//! 当客户：找到对方、问它收不收、一个个发过去。

use std::{
    fs, io::{Cursor, Read},
    path::{Path, PathBuf},
    pin::Pin,
    sync::{Arc, Mutex},
    task::{Context, Poll},
    time::{Duration, Instant},
};

use bytes::Bytes;
use http_body::{Body, Frame, SizeHint};
use serde_json::{Map, Value, json};
use tokio::task::AbortHandle;
use tool::{Problem, Result, name_of, net::{ready, reqwest::{self, Client, redirect::Policy, tls::TlsInfo}}, say, tell};

use crate::{Peer, USUAL, identity, info, meet, state, token};

pub struct Job {
    task: AbortHandle,
    /// 对方答应了以后才有：是谁、这一批的编号。
    remote: Option<(Peer, String)>,
}

fn client(print: Option<String>) -> Result<Client> {
    ready();
    // 局域网里直接连，不走代理，也不跟着跳到别处
    Ok(Client::builder().no_proxy().redirect(Policy::none()).http1_only().tls_info(true).connect_timeout(Duration::from_secs(5)).tls_backend_preconfigured(identity::client(print)?).build()?)
}
/// 只连这一台：证书的指纹要对得上。
fn client_for(peer: &Peer) -> Result<Client> {
    client(Some(peer.id.clone()).filter(|id| peer.tls && id.len() == 64))
}
fn place(tls: bool, host: &str, port: u16, path: &str) -> String {
    let host = if host.contains(':') { format!("[{host}]") } else { host.into() };
    format!("{}://{host}:{port}/api/localsend/v2/{path}", if tls { "https" } else { "http" })
}
async fn ask(net: &Client, peer: &Peer, path: &str, query: &[(&str, &str)], body: Option<&Value>, wait: u64) -> Result<(u16, Value)> {
    let to = reqwest::Url::parse_with_params(&place(peer.tls, &peer.address, peer.port, path), query).map_err(|_| Problem::new("地址无效", "That address isn’t valid"))?;
    let request = match body {
        Some(body) => net.post(to).header("Content-Type", "application/json").body(body.to_string()),
        None => net.get(to),
    };
    let answer = request.timeout(Duration::from_secs(wait)).send().await?;
    Ok((answer.status().as_u16(), serde_json::from_slice(&answer.bytes().await?).unwrap_or_default()))
}
pub async fn call(peer: &Peer, path: &str, query: &[(&str, &str)], body: Option<&Value>, wait: u64) -> Result<(u16, Value)> {
    ask(&client_for(peer)?, peer, path, query, body, wait).await
}
/// 手输的地址：加密的、不加密的都试。
pub async fn visit(typed: &str) -> Result<Peer> {
    let clean = typed.trim();
    let clean = clean.strip_prefix("https://").or(clean.strip_prefix("http://")).unwrap_or(clean).trim_end_matches('/');
    let (host, port) = clean.split_once(':').unwrap_or((clean, ""));
    let port = port.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap_or(USUAL);
    if host.is_empty() {
        return Err(Problem::new("地址无效", "That address isn’t valid"));
    }
    let net = client(None)?;
    for tls in [true, false] {
        let Ok(answer) = net.get(place(tls, host, port, "info")).timeout(Duration::from_secs(4)).send().await else { continue };
        let print = answer.extensions().get::<TlsInfo>().and_then(|about| about.peer_certificate()).map(identity::print_of);
        if answer.status() != 200 {
            continue;
        }
        let Some(mut d) = answer.bytes().await.ok().and_then(|data| serde_json::from_slice::<Value>(&data).ok()).filter(Value::is_object) else { continue };
        if let Some(print) = print {
            d["fingerprint"] = json!(print);
        }
        return meet(&d, host, Some(port), Some(tls)).ok_or_else(|| Problem::new("这是你正在使用的电脑", if cfg!(windows) { "That’s this PC" } else { "That’s this Mac" }));
    }
    Err(Problem::new(format!("无法连接 {host}。请确认两台设备在同一网络中，且对方已打开接收"), format!("Couldn’t reach {host}. Check that both devices are on the same network and the other one is ready to receive")))
}

/// 文件夹拆成一个个文件，名字里带着在哪。
fn unfold(paths: &[&str]) -> Vec<(PathBuf, String)> {
    fn walk(folder: &Path, name: &str, all: &mut Vec<(PathBuf, String)>) {
        for one in fs::read_dir(folder).into_iter().flatten().flatten() {
            let (path, name) = (one.path(), format!("{name}/{}", one.file_name().to_string_lossy()));
            // 里面的链接不跟，免得转圈，也免得发出文件夹外面的东西
            match one.file_type() {
                Ok(kind) if kind.is_dir() => walk(&path, &name, all),
                Ok(kind) if kind.is_file() && one.file_name() != ".DS_Store" => all.push((path, name)),
                _ => {}
            }
        }
    }
    let mut all = vec![];
    for path in paths.iter().map(Path::new) {
        if path.is_dir() { walk(path, &name_of(path), &mut all) } else { all.push((path.into(), name_of(path))) }
    }
    all
}
/// 正在发的一份，边读边说发到哪了。
struct Feed {
    from: Box<dyn Read + Send + Sync>,
    left: u64,
    step: Arc<Step>,
}
struct Step {
    id: String,
    text: String,
    /// 发完这一份一共发了多少、全部多少。
    after: u64,
    total: u64,
    said: Mutex<Option<Instant>>,
    /// 上一次对方收走一段是什么时候。
    moved: Mutex<Instant>,
}
impl Step {
    fn tell(&self, left: u64) {
        let now = Instant::now();
        *self.moved.lock().unwrap() = now;
        let mut said = self.said.lock().unwrap();
        if said.is_none_or(|at| now - at > Duration::from_millis(150)) {
            *said = Some(now);
            tell(&json!({ "progress": self.id, "at": (self.after - left) as f64 / self.total as f64, "text": self.text }));
        }
    }
    /// 两分钟一点都没动，才回来。
    async fn stuck(&self) {
        while self.moved.lock().unwrap().elapsed() < Duration::from_secs(120) {
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    }
}
impl Body for Feed {
    type Data = Bytes;
    type Error = std::io::Error;
    fn poll_frame(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Option<std::io::Result<Frame<Bytes>>>> {
        if self.left == 0 {
            return Poll::Ready(None);
        }
        let mut part = vec![0; self.left.min(256 << 10) as usize];
        // 文件比刚才看的短了，读不满就会出错，不会发半截还当成发完
        if let Err(error) = self.from.read_exact(&mut part) {
            return Poll::Ready(Some(Err(error)));
        }
        self.left -= part.len() as u64;
        self.step.tell(self.left);
        Poll::Ready(Some(Ok(Frame::data(part.into()))))
    }
    fn is_end_stream(&self) -> bool {
        self.left == 0
    }
    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.left)
    }
}
enum What {
    File(PathBuf),
    Words(String),
}
async fn work(id: &str, peer: &Peer, paths: &[&str], words: Option<&str>) -> Result<()> {
    let (mut files, mut listed) = (vec![], Map::new());
    let mut list = |name: Option<String>, size: u64, kind: String, preview: Option<&str>, what: What| {
        let id = token();
        let mut about = json!({ "id": id, "fileName": name.unwrap_or_else(|| format!("{id}.txt")), "size": size, "fileType": kind });
        if let Some(preview) = preview {
            about["preview"] = json!(preview);
        }
        listed.insert(id.clone(), about);
        files.push((id, what, size));
    };
    if let Some(words) = words {
        list(None, words.len() as u64, "text/plain".into(), Some(words), What::Words(words.into()));
    }
    for (path, name) in unfold(paths) {
        let size = fs::metadata(&path).map_err(|_| Problem::new(format!("无法读取 {name}"), format!("Can’t read {name}")))?.len();
        let kind = mime_guess::from_path(&path).first_or_octet_stream().essence_str().to_owned();
        list(Some(name), size, kind, None, What::File(path));
    }
    if files.is_empty() {
        return Err(Problem::new("没有可发送的文件", "There are no files to send"));
    }
    tell(&json!({ "progress": id, "at": 0, "text": say(format!("等待 {} 接受", peer.alias), format!("Waiting for {} to accept", peer.alias)) }));
    let net = client_for(peer)?;
    let (code, d) = ask(&net, peer, "prepare-upload", &[], Some(&json!({ "info": info(), "files": listed })), 300).await?;
    match code {
        200 => {}
        204 => return Ok(()),
        401 => return Err(Problem::new("对方设置了 PIN 码，请先在对方设备上关闭", "The other device requires a PIN. Turn it off there first")),
        403 => return Err(Problem::new(format!("{} 已拒绝接收", peer.alias), format!("{} declined", peer.alias))),
        409 => return Err(Problem::new(format!("{} 正在接收其他文件", peer.alias), format!("{} is busy with another transfer", peer.alias))),
        _ => return Err(Problem::new(format!("对方设备返回错误 {code}"), format!("The other device returned error {code}"))),
    }
    let (Some(session), Some(tokens)) = (d["sessionId"].as_str(), d["files"].as_object()) else { return Err(Problem::new("无法识别对方设备的响应", "Couldn’t read the other device’s response")) };
    if let Some(job) = state().sending.get_mut(id) {
        job.remote = Some((peer.clone(), session.into()));
    }
    // 对方可能只要其中几个
    files.retain(|one| tokens.contains_key(&one.0));
    let (total, mut before) = (files.iter().map(|one| one.2).sum::<u64>().max(1), 0);
    for (file, what, size) in files {
        let (from, text): (Box<dyn Read + Send + Sync>, _) = match what {
            What::File(path) => (Box::new(fs::File::open(&path)?), name_of(&path)),
            What::Words(words) => (Box::new(Cursor::new(words)), String::new()),
        };
        let step = Arc::new(Step { id: id.into(), text: text.clone(), after: before + size, total, said: Mutex::default(), moved: Mutex::new(Instant::now()) });
        let to = reqwest::Url::parse_with_params(&place(peer.tls, &peer.address, peer.port, "upload"), [("sessionId", session), ("fileId", &file), ("token", tokens[&file].as_str().unwrap_or(""))]).map_err(|_| Problem::new("地址无效", "That address isn’t valid"))?;
        let request = net.post(to).header("Content-Type", "application/octet-stream").body(reqwest::Body::wrap(Feed { from, left: size, step: step.clone() })).send();
        let answer = tokio::select! {
            answer = request => answer?,
            () = step.stuck() => return Err(Problem::new("等待时间过长，对方没有响应", "The other device took too long to answer")),
        };
        let code = answer.status().as_u16();
        if code != 200 {
            return Err(Problem::new(format!("发送 {text} 时，对方设备返回错误 {code}"), format!("The other device returned error {code} while sending {text}")));
        }
        before += size;
    }
    Ok(())
}
/// `{send: 编号, to: 给谁, files, text}`
pub fn start(id: &str, d: &Value) {
    let mut state = state();
    let Some(peer) = state.peers.get(d["to"].as_str().unwrap_or("")).cloned() else { return };
    let (own, d) = (id.to_owned(), d.clone());
    let task = tokio::spawn(async move {
        let paths: Vec<&str> = d["files"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let done = work(&own, &peer, &paths, d["text"].as_str().filter(|text| !text.is_empty())).await;
        // 刚好被取消了，那边已经说过了
        if crate::state().sending.remove(&own).is_some() {
            tell(&match done {
                Ok(()) => json!({ "sent": own, "to": peer.alias }),
                Err(problem) => json!({ "failed": own, "text": problem.0 }),
            });
        }
    }).abort_handle();
    // 上面的要等这里放开才能往下走，不会还没记上就做完了
    state.sending.insert(id.into(), Job { task, remote: None });
}
pub fn cancel(id: &str) {
    let Some(job) = state().sending.remove(id) else { return };
    job.task.abort();
    tell(&json!({ "failed": id, "text": say("已取消", "Canceled") }));
    if let Some((peer, session)) = job.remote {
        tokio::spawn(async move { call(&peer, "cancel", &[("sessionId", &session)], Some(&json!({})), 5).await });
    }
}
