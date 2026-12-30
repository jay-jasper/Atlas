//! 问 AI。Atlas 从标准输入一行一条 JSON 地给它活，密钥也在里面，它不写盘。
//!
//! 每条都有 `id` 和 `do`。做完回 `{id, done, …}`，没做成回 `{id, failed, why}`；中间边答边回 `{id, add}`。
//! 令牌换了新的回 `{id, secret}`，由 Atlas 存。`{cancel: id}` 是不要了。

mod agent;
mod api;
mod command;
mod login;

use std::{collections::HashMap, fmt, process::exit, sync::{Arc, LazyLock, Mutex}, time::Duration};

use serde_json::{Value, json};
use tokio::{runtime::{Builder, Runtime}, task::AbortHandle};
use tool::{Problem, listen, net::{ready, reqwest::{self, Client}}, on_leave, say, tell};

/// 没做成。`why` 给界面决定放什么按钮，见 `sdk/src/ai.ts`。
#[derive(Debug)]
pub struct Trouble {
    pub why: &'static str,
    pub text: String,
}
impl Trouble {
    pub fn new(why: &'static str, zh: impl Into<String>, en: impl Into<String>) -> Self {
        Self { why, text: say(zh, en) }
    }
}
impl fmt::Display for Trouble {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.why, self.text)
    }
}
impl From<Problem> for Trouble {
    fn from(problem: Problem) -> Self {
        Self { why: "other", text: problem.0 }
    }
}
impl From<std::io::Error> for Trouble {
    fn from(error: std::io::Error) -> Self {
        Problem::from(error).into()
    }
}
impl From<reqwest::Error> for Trouble {
    fn from(error: reqwest::Error) -> Self {
        Self { why: "network", text: Problem::from(error).0 }
    }
}
pub type Done<T> = Result<T, Trouble>;

/// 一处接入。`secret` 是密钥；授权登录的是一段 JSON，见 `login.rs`。
#[derive(Clone, Default)]
pub struct Link {
    pub kind: String,
    pub name: String,
    pub base: String,
    pub secret: String,
}
pub struct Turn {
    pub role: String,
    pub text: String,
    pub images: Vec<String>,
}
/// 一次提问。`keep` 是还要接着聊；`session` 是上次那边给的编号。
#[derive(Default)]
pub struct Ask {
    pub id: String,
    pub link: Link,
    pub model: String,
    pub system: String,
    pub session: String,
    pub keep: bool,
    pub turns: Vec<Turn>,
}
/// 答完了。`used` 是用掉的 token，收进去的和说出来的。
#[derive(Default)]
pub struct Answer {
    pub session: String,
    pub cut: bool,
    pub used: [u64; 2],
    pub cost: Option<f64>,
}

pub fn word(d: &Value, key: &str) -> String {
    d[key].as_str().unwrap_or_default().to_owned()
}
impl Link {
    fn new(d: &Value) -> Self {
        Self { kind: word(d, "kind"), name: word(d, "name"), base: word(d, "base"), secret: word(d, "secret") }
    }
}
impl Ask {
    pub fn new(d: &Value) -> Self {
        let turns = d["turns"].as_array().into_iter().flatten().map(|one| Turn {
            role: if one["role"] == "assistant" { "assistant" } else { "user" }.into(),
            text: word(one, "text"),
            images: one["images"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
        });
        Self { id: word(d, "id"), link: Link::new(&d["link"]), model: word(d, "model"), system: word(d, "system"), session: word(d, "session"), keep: d["keep"] == true, turns: turns.collect() }
    }
}
/// 只带图、没写字的。
pub fn words(text: &str) -> String {
    if text.is_empty() { say("看这张图", "Look at this image") } else { text.into() }
}
pub fn add(id: &str, text: &str) {
    tell(&json!({ "id": id, "add": text }));
}
fn failed(id: &str, trouble: &Trouble) {
    tell(&json!({ "id": id, "failed": trouble.text, "why": trouble.why }));
}
fn finish(id: &str, done: Done<Value>) {
    match done {
        Ok(value) => tell(&json!({ "id": id, "done": true, "value": value })),
        Err(trouble) => failed(id, &trouble),
    }
}
fn answered(id: &str, done: Done<Answer>) {
    finish(id, done.map(|one| json!({ "session": one.session, "cut": one.cut, "used": one.used, "cost": one.cost })));
}

/// 上网的。`near` 是这台电脑上的服务，不走代理。
pub fn client(near: bool) -> Client {
    static BOTH: LazyLock<[Client; 2]> = LazyLock::new(|| {
        ready();
        // 想很久的模型两分钟里总会说点什么；一个回答最长一小时
        let make = || Client::builder().connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(120)).timeout(Duration::from_secs(3600));
        [make().build().expect("网络"), make().no_proxy().build().expect("网络")]
    });
    BOTH[usize::from(near)].clone()
}
pub fn runtime() -> &'static Runtime {
    static ONE: LazyLock<Runtime> = LazyLock::new(|| Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("线程"));
    &ONE
}

async fn work(what: String, d: Value) -> Done<Value> {
    let link = Link::new(&d["link"]);
    match what.as_str() {
        "models" => match link.kind.as_str() {
            "anthropic" | "openai" | "chatgpt" | "console" => api::models(&word(&d, "id"), &link).await,
            _ => Ok(json!([])),
        },
        "login" => login::start(&link.kind, &word(&d, "host"), &link.secret).await,
        "logout" => login::end(&link).await,
        "near" => Ok(api::near().await),
        // 找命令可能要问一遍终端，不挡着别的
        "find" => blocking(|| Ok(command::found())).await,
        "status" => blocking(move || Ok(command::status(&link.kind))).await,
        "terminal" => blocking(move || command::sign_in(&link.kind)).await,
        _ => Err(Trouble { why: "other", text: format!("unknown: {what}") }),
    }
}
async fn blocking<T: Send + 'static>(job: impl FnOnce() -> Done<T> + Send + 'static) -> Done<T> {
    tokio::task::spawn_blocking(job).await.unwrap_or_else(|error| Err(Trouble { why: "other", text: error.to_string() }))
}

fn main() {
    let asking: Arc<Mutex<HashMap<String, AbortHandle>>> = Arc::default();
    on_leave(command::stop_all);
    listen(|d| {
        let mut all = asking.lock().unwrap();
        if let Some(id) = d["cancel"].as_str() {
            if let Some(one) = all.remove(id) {
                one.abort();
            }
            return command::stop(id);
        }
        all.retain(|_, one| !one.is_finished());
        let (id, what) = (word(&d, "id"), word(&d, "do"));
        let job = if what == "ask" {
            let ask = Ask::new(&d);
            if command::known(&ask.link.kind).is_some() {
                return command::start(ask);
            }
            let id = id.clone();
            runtime().spawn(async move { answered(&id, api::ask(ask).await) })
        } else {
            let id = id.clone();
            runtime().spawn(async move { finish(&id, work(what, d).await) })
        };
        all.insert(id, job.abort_handle());
    });
    command::stop_all();
    exit(0)
}
