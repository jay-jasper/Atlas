//! 替工具干重活。一行一个 JSON，写法见 `ext/atlas-native/src/helper.rs`。
//! 能不能做由 Atlas 判断；这里只再核对一次路径没有绕出去，见 `place.rs`。

mod agents;
mod apart;
mod archive;
mod backup;
mod beside;
mod browser;
mod bundles;
mod codes;
mod env;
mod files;
mod held;
mod hosts;
mod net;
mod json;
mod masked;
/// 下载到本机的模型：认字、抠图、翻译。Mac 用系统自带的，所以只给 Windows；测试在哪都跑。
#[cfg(any(windows, test))]
mod models;
mod menus;
#[cfg(target_os = "macos")]
mod messages;
mod place;
mod ports;
mod processes;
mod read;
mod rename;
mod scan;
mod shaped;
mod share;
mod shell;
mod table;
mod taken;
mod watch;
#[cfg(windows)]
mod win;
#[cfg(all(test, not(windows)))]
#[path = "win/sound_tape_rules.rs"]
mod sound_tape_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/sound_rules.rs"]
mod sound_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/switcher_rules.rs"]
mod switcher_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/mouse_rules.rs"]
mod mouse_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/menus_rules.rs"]
mod menus_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/keys_rules.rs"]
mod keys_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/screen_rules/mod.rs"]
#[allow(dead_code)]
mod screen_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/dictate_rules.rs"]
mod dictate_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/links_rules.rs"]
mod links_rules;
#[cfg(test)]
#[path = "win/hook_rules.rs"]
mod hook_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/apps_rules.rs"]
mod apps_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/monitor_rules.rs"]
mod monitor_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/leftovers_rules.rs"]
mod leftovers_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/updates_rules.rs"]
mod updates_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/vision_rules.rs"]
mod vision_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/pdf_rules.rs"]
mod pdf_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/media_rules.rs"]
mod media_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/language_rules.rs"]
mod language_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/image_rules.rs"]
mod image_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/camera_rules.rs"]
mod camera_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/displays_rules.rs"]
mod displays_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/displays_desk_rules.rs"]
#[allow(dead_code)]
mod displays_desk_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/keysounds_rules.rs"]
#[allow(dead_code)]
mod keysounds_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/reading_rules.rs"]
mod reading_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/system_rules.rs"]
mod system_rules;
#[cfg(all(test, not(windows)))]
#[path = "win/system_pages_rules.rs"]
mod system_pages_rules;

use std::{
    collections::HashMap,
    io::{self, BufRead, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{
        Arc, Condvar, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

use serde_json::{Value, json};

/// 没做成的代号，由 SDK 按工具的语言写成话：`gone:路径`、`denied:路径`、`limit:…`、`failed:…`。
#[derive(Debug, PartialEq)]
pub struct Trouble(pub String);
pub type Done = Result<Value, Trouble>;

impl From<io::Error> for Trouble {
    fn from(error: io::Error) -> Self {
        use io::ErrorKind::*;
        Self(match error.kind() {
            NotFound => "gone:".into(),
            PermissionDenied => "denied:system".into(),
            StorageFull => "limit:disk".into(),
            ReadOnlyFilesystem => "failed:readOnly".into(),
            _ => format!("failed:{error}"),
        })
    }
}
impl From<tool::Problem> for Trouble {
    fn from(problem: tool::Problem) -> Self {
        Self(format!("failed:{}", problem.0))
    }
}
impl From<serde_json::Error> for Trouble {
    fn from(error: serde_json::Error) -> Self {
        Self(format!("failed:{error}"))
    }
}

/// 一件正在做的活。
#[derive(Clone)]
pub struct Work {
    id: u64,
    stopped: Arc<AtomicBool>,
    /// 开始以后工具又说的，还没看的。
    told: Arc<Mutex<Vec<Value>>>,
}
impl Work {
    pub fn stopped(&self) -> bool {
        self.stopped.load(Ordering::Relaxed)
    }
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Relaxed);
    }
    /// 工具又说了什么，拿走就没了。设置改了、换一样这些，见 `sdk/src/job.ts`。
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn told(&self) -> Vec<Value> {
        std::mem::take(&mut *self.told.lock().unwrap_or_else(|e| e.into_inner()))
    }
    pub fn progress(&self, at: Value) {
        tell(&json!({ "id": self.id, "progress": at }));
    }
    pub fn say(&self, what: Value) {
        tell(&json!({ "id": self.id, "say": what }));
    }
}

pub fn tell(line: &Value) {
    _ = writeln!(io::stdout().lock(), "{line}");
}

/// 同时最多做几件，多的排队，免得一堆扫描把硬盘占满。一直听的和跑别人的命令不算：它们多半在等。
const AT_ONCE: usize = 8;
static ROOM: (Mutex<usize>, Condvar) = (Mutex::new(AT_ONCE), Condvar::new());
static GOING: LazyLock<Mutex<HashMap<u64, Work>>> = LazyLock::new(Mutex::default);

fn run(name: &str, data: Value, work: &Work) -> Done {
    #[cfg(windows)]
    if let Some(job) = win::find(name).filter(|_| !apart::mine(name)) {
        return (job.run)(&data, work);
    }
    match name {
        "files.watch" => watch::watch(data, work),
        "shell.run" => shell::run(&data, work),
        "shell.script" => shell::script(&data, work),
        "shortcuts.list" => shell::shortcuts(work),
        "shortcuts.run" => shell::run_shortcut(&data, work),
        "shell.has" => Ok(json!(shell::find(data["program"].as_str().unwrap_or_default()))),
        "shell.env" => env::read(&data, work),
        "shell.setEnv" => env::set(&data, work),
        "shell.showEnv" | "shell.copyEnv" => env::value(&data, work),
        "browser.bookmarks" => browser::search(&data, false, work),
        "browser.history" => browser::search(&data, true, work),
        "browser.open" => browser::open(&data),
        #[cfg(target_os = "macos")]
        "messages.codes" => messages::codes(&data),
        #[cfg(target_os = "macos")]
        "messages.onCode" => messages::listen(work),
        #[cfg(not(target_os = "macos"))]
        "messages.codes" | "messages.onCode" => Err(Trouble("unsupported:".into())),
        "files.json" => json::look(&data),
        "files.setJson" => json::set(&data, work),
        "net.send" => net::send(&data, work),
        "net.signIn" => net::sign_in(&data, work),
        "net.renew" => net::renew(&data, work),
        "net.page" => net::page(&data, work),
        "net.upload" => net::upload(&data, work),
        "net.download" => net::download(&data, work),
        "agents.look" => agents::look(&data),
        "agents.connect" => agents::connect(&data),
        "agents.disconnect" => agents::disconnect(&data),
        "agents.onSessions" => agents::listen(&data, work),
        "agents.forget" => agents::forget(&data),
        "menus.list" => menus::list(&data),
        "menus.install" => menus::install(&data),
        "menus.clear" => menus::clear(&data),
        "processes.list" => processes::list(&data),
        "processes.ports" => ports::list(),
        "processes.end" => ports::stop(&data),
        "system.hosts" => hosts::look(&data),
        "system.setHosts" => hosts::set(&data),
        "system.restoreHosts" => hosts::restore(&data),
        "share.open" => share::open(&data, work),
        "share.offer" => share::offer(&data),
        "table.open" => table::open(&data, work),
        "table.ask" => table::ask(&data, work),
        "held.release" => held::release(&data),
        "held.keep" => held::keep(&data),
        "held.store" => held::store(&data),
        "files.beside" => beside::write(&data),
        "vision.codes" => codes::read(&data),
        "screen.pick" => codes::screen(&data),
        "vision.makeCode" => codes::draw(&data),
        "files.bundles" => bundles::find(&data, work),
        "files.skim" => bundles::skim(&data, work),
        "files.read" if shaped::mine(&data) => shaped::read(data),
        "files.read" => read::read(data),
        "files.lines" => read::lines(data, work),
        "files.hash" => read::hash(data, work),
        "files.rename" => rename::rename(&data),
        "files.undoRename" => rename::undo(&data),
        _ if apart::mine(name) => apart::run(name, &data, work),
        _ if scan::mine(name) => scan::run(name, &data, work),
        _ => files::run(name, data, work),
    }
}

fn start(mut line: Value) {
    let Some(id) = line["id"].as_u64() else { return };
    let work = Work { id, stopped: Arc::default(), told: Arc::default() };
    GOING.lock().unwrap().insert(id, work.clone());
    let (name, mut data) = (line["do"].as_str().unwrap_or_default().to_owned(), line["data"].take());
    // 给用户看的字按工具的语言写
    if matches!(name.as_str(), "table.open" | "net.signIn") && data.is_object() {
        data["language"] = line["language"].clone();
    }
    #[cfg(windows)]
    let (mine, data) = {
        let (mut data, job) = (data, win::find(&name));
        if job.is_some() && (data.is_object() || data.is_null()) {
            // 要听哪种语言，别被界面的语言盖掉
            data["hears"] = data["language"].take();
            data["language"] = line["language"].take();
            // 看到的东西只认是哪个工具读的
            data["tool"] = line["tool"].take();
        }
        (job.is_some_and(|job| job.stays), data)
    };
    #[cfg(not(windows))]
    let mine = false;
    thread::spawn(move || {
        let waits = mine || name == "files.watch" || name == "agents.onSessions" || name == "messages.onCode" || name == "share.open" || name.starts_with("table.") || name.starts_with("shell.") || name.starts_with("shortcuts.") || name.starts_with("net.") || scan::waits(&name);
        if !waits {
            let mut room = ROOM.1.wait_while(ROOM.0.lock().unwrap(), |room| *room == 0).unwrap();
            *room -= 1;
        }
        let done = if work.stopped() { Err(Trouble("failed:stopped".into())) } else {
            catch_unwind(AssertUnwindSafe(|| run(&name, data, &work))).unwrap_or_else(|_| Err(Trouble("failed:broken".into())))
        };
        if !waits {
            *ROOM.0.lock().unwrap() += 1;
            ROOM.1.notify_one();
        }
        GOING.lock().unwrap().remove(&id);
        tell(&match done {
            Ok(value) => json!({ "id": id, "done": value }),
            Err(trouble) => json!({ "id": id, "failed": trouble.0 }),
        });
    });
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("apart") {
        apart::child();
    }
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(mut line) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(id) = line["cancel"].as_u64() {
            if let Some(work) = GOING.lock().unwrap().get(&id) {
                work.stop();
            }
        } else if let Some(id) = line["tell"].as_u64() {
            if let Some(work) = GOING.lock().unwrap().get(&id) {
                work.told.lock().unwrap_or_else(|e| e.into_inner()).push(line["data"].take());
            }
        } else if line["ping"] == true {
            tell(&json!({ "pong": true }));
        } else {
            start(line);
        }
    }
    // Atlas 不在了：开着的命令停掉，没做完的临时文件收走
    GOING.lock().unwrap().values().for_each(Work::stop);
    for _ in 0..150 {
        if GOING.lock().unwrap().is_empty() {
            break;
        }
        thread::sleep(std::time::Duration::from_millis(20));
    }
    tool::clean();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 不会停的一件活。
    pub fn idle() -> Work {
        Work { id: 0, stopped: Arc::default(), told: Arc::default() }
    }
    /// 空文件夹和它的真实位置；第一个留着，用完自己删。
    pub fn scratch(name: &str) -> (tool::Scratch, std::path::PathBuf) {
        let place = tool::Scratch::new(name);
        let base = place.0.canonicalize().unwrap();
        (place, base)
    }
}
