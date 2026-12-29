//! OBS 自带的 WebSocket 接口，第 5 版。
use std::{
    io::{self, BufRead},
    net::{TcpStream, ToSocketAddrs},
    process::exit,
    sync::mpsc::{Receiver, RecvTimeoutError, channel},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::{base64, say, tell};
use tungstenite::{Error, Message, WebSocket, client::IntoClientRequest, protocol::frame::coding::CloseCode};

/// 等 OBS 说话时，隔这么久看一眼界面有没有要做的。
const GLANCE: Duration = Duration::from_millis(40);

#[derive(Default)]
struct Link {
    socket: Option<WebSocket<TcpStream>>,
    host: String,
    port: u16,
    password: String,
    scenes: Vec<Value>,
    current: Value,
    record: Value,
    stream: Value,
    ready: bool,
    /// 什么时候再连。密码不对就不再试，等用户改。
    again: Option<Instant>,
    asked: Option<Instant>,
}
fn hash(text: String) -> String {
    base64(&Sha256::digest(text.as_bytes()))
}
fn answer(password: &str, salt: &str, challenge: &str) -> String {
    hash(hash(format!("{password}{salt}")) + challenge)
}
impl Link {
    fn connect(&mut self) {
        (self.ready, self.socket, self.again) = (false, None, None);
        // IPv6 地址要加方括号
        let host = if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() };
        let Ok(request) = format!("ws://{host}:{}", self.port).into_client_request() else { return tell(&json!({ "state": "address" })) };
        tell(&json!({ "state": "connecting" }));
        let line = (self.host.as_str(), self.port).to_socket_addrs().ok().and_then(|mut all| all.find_map(|place| TcpStream::connect_timeout(&place, Duration::from_secs(5)).ok()));
        let opened = line.and_then(|line| {
            line.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
            line.set_write_timeout(Some(Duration::from_secs(5))).ok()?;
            let (socket, _) = tungstenite::client(request, line).ok()?;
            socket.get_ref().set_read_timeout(Some(GLANCE)).ok()?;
            Some(socket)
        });
        match opened {
            Some(socket) => self.socket = Some(socket),
            None => self.lost(false),
        }
    }
    /// 断了就隔三秒再连。
    fn lost(&mut self, refused: bool) {
        (self.ready, self.socket) = (false, None);
        self.again = (!refused).then(|| Instant::now() + Duration::from_secs(3));
        tell(&json!({ "state": if refused { "password" } else { "none" } }));
    }
    fn send(&mut self, op: u8, d: &Value) {
        // 发不出去就是断了，读的时候会知道
        if let Some(socket) = &mut self.socket {
            let _ = socket.send(Message::text(json!({ "op": op, "d": d }).to_string()));
        }
    }
    fn ask(&mut self, kind: &str, data: Value) {
        self.send(6, &json!({ "requestType": kind, "requestId": kind, "requestData": data }));
    }
    fn poll(&mut self) {
        if self.ready {
            self.asked = Some(Instant::now());
            self.ask("GetRecordStatus", json!({}));
            self.ask("GetStreamStatus", json!({}));
        }
    }
    fn hear(&mut self) {
        let Some(socket) = &mut self.socket else { return };
        let text = match socket.read() {
            Ok(Message::Text(text)) => text,
            Ok(Message::Close(why)) => return self.lost(why.is_some_and(|why| why.code == CloseCode::Library(4009))),
            Err(Error::Io(error)) if matches!(error.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => return,
            Err(_) => return self.lost(false),
            Ok(_) => return,
        };
        if let Ok(said) = serde_json::from_str::<Value>(&text) {
            self.take(said["op"].as_i64().unwrap_or(-1), &said["d"]);
        }
    }
    fn take(&mut self, op: i64, d: &Value) {
        match op {
            0 => {
                // 场景、录制和直播的变化
                let mut hello = json!({ "rpcVersion": 1, "eventSubscriptions": 1 | 4 | 64 });
                if let (Some(salt), Some(challenge)) = (d["authentication"]["salt"].as_str(), d["authentication"]["challenge"].as_str()) {
                    if self.password.is_empty() {
                        return self.lost(true);
                    }
                    hello["authentication"] = json!(answer(&self.password, salt, challenge));
                }
                self.send(1, &hello);
            }
            2 => {
                self.ready = true;
                self.poll();
                self.ask("GetSceneList", json!({}));
            }
            5 if d["eventType"].as_str().is_some_and(|kind| kind.contains("Scene")) => self.ask("GetSceneList", json!({})),
            5 => self.poll(),
            7 => {
                let (status, back) = (&d["requestStatus"], &d["responseData"]);
                if status["result"] != true {
                    let why = status["comment"].as_str().map_or_else(|| status["code"].to_string(), str::to_owned);
                    return tell(&json!({ "problem": say("OBS 没有照做：", "OBS refused: ") + &why }));
                }
                match d["requestType"].as_str() {
                    Some("GetSceneList") => {
                        // OBS 给的顺序是倒的
                        self.scenes = back["scenes"].as_array().into_iter().flatten().rev().map(|one| one["sceneName"].clone()).filter(Value::is_string).collect();
                        self.current = json!(back["currentProgramSceneName"].as_str().unwrap_or(""));
                    }
                    Some("GetRecordStatus") => self.record = back.clone(),
                    Some("GetStreamStatus") => self.stream = back.clone(),
                    _ => return self.poll(),
                }
                self.show();
            }
            _ => {}
        }
    }
    fn show(&self) {
        let part = |d: &Value, paused: &str| json!({ "on": d["outputActive"] == true, "paused": d[paused] == true, "seconds": d["outputDuration"].as_f64().unwrap_or(0.0) / 1000.0 });
        tell(&json!({ "state": "connected", "scenes": self.scenes, "current": self.current.as_str().unwrap_or(""), "record": part(&self.record, "outputPaused"), "stream": part(&self.stream, "outputReconnecting") }));
    }
    fn told(&mut self, message: &Value) {
        match message["do"].as_str().unwrap_or("") {
            "open" => {
                self.host = message["host"].as_str().unwrap_or("127.0.0.1").into();
                self.port = message["port"].as_u64().and_then(|port| port.try_into().ok()).unwrap_or(4455);
                self.password = message["password"].as_str().unwrap_or("").into();
                self.connect();
            }
            "scene" => self.ask("SetCurrentProgramScene", json!({ "sceneName": message["name"] })),
            "record" => self.ask("ToggleRecord", json!({})),
            "pause" => self.ask("ToggleRecordPause", json!({})),
            "stream" => self.ask("ToggleStream", json!({})),
            _ => {}
        }
    }
    fn run(&mut self, messages: &Receiver<Value>) {
        loop {
            // 连着的时候读网络会等一小会儿，没连着就在这里等
            match messages.recv_timeout(if self.socket.is_some() { Duration::ZERO } else { Duration::from_millis(200) }) {
                Ok(message) => self.told(&message),
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => {}
            }
            if self.again.is_some_and(|at| at <= Instant::now()) {
                self.connect();
            }
            if self.asked.is_none_or(|at| at.elapsed() >= Duration::from_secs(1)) {
                self.poll();
            }
            self.hear();
        }
    }
}
fn main() {
    let (send, messages) = channel();
    thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if let Ok(message) = serde_json::from_str(&line) {
                let _ = send.send(message);
            }
        }
        exit(0) // Atlas 关了就走，不等网络
    });
    Link::default().run(&messages);
}

/// OBS 说明文档里的算法，拿它文档里的例子对。
#[test]
fn signs_in() {
    assert_eq!(answer("supersecretpassword", "lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=", "+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY="), "1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=");
}
