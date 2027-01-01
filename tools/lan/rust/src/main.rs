//! 用 LocalSend 的协议 2.1，手机、Windows、Mac、Linux 上的 LocalSend 都能互传。

mod identity;
mod receive;
mod send;
mod shout;

use std::{
    collections::HashMap,
    net::Ipv4Addr,
    path::PathBuf,
    process::exit,
    sync::{LazyLock, Mutex, MutexGuard, OnceLock},
    time::{Duration, Instant},
};

use identity::Me;
use receive::Arrival;
use send::Job;
use serde_json::{Value, json};
use shout::Voice;
use tool::{data_folder, files::downloads, listen, on_leave, once, reveal, say, tell};

const USUAL: u16 = 53317;

/// 局域网里的一台。
#[derive(Clone, Debug)]
struct Peer {
    id: String,
    alias: String,
    model: String,
    address: String,
    port: u16,
    tls: bool,
    seen: Instant,
}
struct State {
    alias: String,
    folder: PathBuf,
    port: u16,
    peers: HashMap<String, Peer>,
    /// 别人正在发来的一批，一次只收一批。
    arrival: Option<Arrival>,
    sending: HashMap<String, Job>,
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State { alias: name(), folder: downloads(), port: USUAL, peers: HashMap::new(), arrival: None, sending: HashMap::new() }));
fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap()
}
static ME: LazyLock<Me> = LazyLock::new(|| identity::me(&data_folder()));
static VOICE: OnceLock<Voice> = OnceLock::new();

/// 用户给这台电脑起的名字。
fn name() -> String {
    #[cfg(target_os = "macos")]
    let name = tool::run("/usr/sbin/scutil", &["--get", "ComputerName"]).map_or(String::new(), |done| done.out.trim().to_owned());
    #[cfg(not(target_os = "macos"))]
    let name = std::env::var("COMPUTERNAME").unwrap_or_default();
    if name.is_empty() { MODEL.into() } else { name }
}
const MODEL: &str = if cfg!(windows) { "Windows" } else { "Mac" };
/// 猜不到的一串字，128 位。
fn token() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("系统的随机数");
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}
/// 说自己是谁。
fn info() -> Value {
    let state = state();
    json!({ "alias": state.alias, "version": "2.1", "deviceModel": MODEL, "deviceType": "desktop", "fingerprint": ME.print, "port": state.port, "protocol": if ME.tls.is_some() { "https" } else { "http" }, "download": false })
}
fn short(text: &str) -> String {
    text.chars().take(60).collect()
}
/// 认识了一台；是自己就不算。
fn meet(d: &Value, address: &str, port: Option<u16>, tls: Option<bool>) -> Option<Peer> {
    let id = d["fingerprint"].as_str().or(d["alias"].as_str()).filter(|id| *id != ME.print)?;
    let one = Peer {
        id: id.into(),
        alias: short(d["alias"].as_str().unwrap_or(address)),
        model: d["deviceModel"].as_str().unwrap_or("").into(),
        address: address.into(),
        port: port.or_else(|| d["port"].as_u64()?.try_into().ok()).unwrap_or(USUAL),
        tls: tls.unwrap_or(d["protocol"] != "http"),
        seen: Instant::now(),
    };
    state().peers.insert(id.into(), one.clone());
    show();
    Some(one)
}
fn show() {
    let state = state();
    let mut all: Vec<_> = state.peers.values().collect();
    all.sort_by(|a, b| a.alias.cmp(&b.alias));
    tell(&json!({ "devices": all.iter().map(|one| json!({ "id": one.id, "alias": one.alias, "model": one.model, "address": one.address })).collect::<Vec<_>>() }));
}
/// 能喊到人的地址。
fn addresses() -> Vec<Ipv4Addr> {
    if_addrs::get_if_addrs().unwrap_or_default().iter().filter(|one| one.is_oper_up() && !one.is_loopback() && !one.is_p2p()).filter_map(|one| match one.ip() {
        std::net::IpAddr::V4(ip) => Some(ip),
        std::net::IpAddr::V6(_) => None,
    }).collect()
}

/// 界面说的一句话。
fn hear(d: &Value) {
    if let Some(name) = d["alias"].as_str().filter(|name| !name.trim().is_empty()) {
        state().alias = name.into();
    }
    if let Some(to) = d["folder"].as_str().filter(|to| !to.is_empty()) {
        state().folder = to.into();
    }
    if !d["scan"].is_null() {
        shout::shout(true);
        show();
    }
    if let Some(typed) = d["address"].as_str().map(str::to_owned) {
        tokio::spawn(async move {
            tell(&match send::visit(&typed).await {
                Ok(one) => json!({ "found": one.id }),
                Err(problem) => json!({ "problem": problem.0 }),
            });
        });
    }
    if let Some(id) = d["answer"].as_str() {
        receive::answer(id, d["ok"] == true);
    }
    if let Some(id) = d["cancel"].as_str() {
        send::cancel(id);
        let mut state = state();
        if state.arrival.as_ref().is_some_and(|one| one.id == id) {
            state.arrival = None;
            tell(&json!({ "gone": id }));
        }
    }
    if let Some(id) = d["send"].as_str() {
        send::start(id, d);
    }
}
/// 每半分钟：再喊一声，忘掉走了的，停掉没动静的。
async fn tidy() {
    loop {
        tokio::time::sleep(Duration::from_secs(30)).await;
        shout::shout(true);
        let mut state = state();
        let before = state.peers.len();
        state.peers.retain(|_, one| one.seen.elapsed() <= Duration::from_secs(100));
        let fewer = state.peers.len() < before;
        if let Some(one) = state.arrival.take_if(|one| one.accepted && one.last.elapsed() > Duration::from_secs(120)) {
            tell(&json!({ "failed": one.id, "text": say("对方长时间没有响应，传输已停止", "The other device stopped responding, so the transfer ended") }));
        }
        drop(state);
        if fewer {
            show();
        }
    }
}
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|word| word == "reveal") {
        once(&[("reveal", reveal)])
    }
    // 自检用：`quiet` 不喊人，也只让这台电脑连；`other` 换一个端口
    let has = |word: &str| args.iter().any(|one| one == word);
    let (quiet, port) = (has("quiet"), if has("other") { 0 } else { USUAL });
    let threads = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("线程");
    let _inside = threads.enter();
    // 收了一半的不留下
    on_leave(tool::clean);
    if !quiet && let Some(voice) = Voice::new(USUAL) {
        let _ = VOICE.set(voice);
        tokio::spawn(shout::hear());
    }
    tokio::spawn(async move {
        if let Err(problem) = receive::open(port, quiet).await {
            tell(&json!({ "problem": problem.0 }));
        }
    });
    tokio::spawn(tidy());
    listen(|d| hear(&d));
    tool::clean();
    exit(0)
}
