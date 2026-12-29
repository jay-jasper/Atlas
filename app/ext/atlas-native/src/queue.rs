//! 粘贴队列：一条一条地粘。排队期间接管 `⌘V`，别的按键一概不看。

use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{
        Mutex, MutexGuard,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        TryLockError,
    },
    thread::sleep,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use crate::{
    clipboard::{self, board::{self, Snapshot}},
    tools::emit,
    typing,
    windows::ax,
};

#[cfg_attr(windows, path = "win/paste.rs")]
#[cfg_attr(target_os = "macos", path = "paste_mac.rs")]
mod paste_key;

/// 这么久没动静就停。
const QUIET: Duration = Duration::from_secs(5 * 60);
const MOST: usize = 1000;
/// 展开的列表里最多列几条。
const LISTED: usize = 30;

struct Queue {
    tool: String,
    folder: PathBuf,
    /// 还没粘的，写法和 `text.insert` 的一样，用到时才读内容。
    pieces: VecDeque<Value>,
    /// 粘过的，最近的在最后，可以退回来再粘。
    done: Vec<Value>,
    /// 列表里写的每条开头，读过的不再读。
    known: HashMap<String, String>,
    /// 新复制的也排进来。
    collect: bool,
    /// 排队前剪贴板里的。
    before: Option<Snapshot>,
    /// 下一条已经放进剪贴板，这是放完以后的计数。
    loaded: Option<isize>,
    touched: Instant,
    pasting: bool,
    /// 上一条还没粘完时又按了几次。
    waiting: usize,
    /// 提示条里写的下一条。
    next: String,
    /// 有应用打开了安全输入，收不到 `⌘V`。
    secure: bool,
}

static QUEUE: Mutex<Option<Queue>> = Mutex::new(None);
static LISTENING: AtomicBool = AtomicBool::new(false);
/// 还能接住几次 `⌘V`。收到按键时只看这两个数，不等锁：等久了系统会停掉监听，键盘也会卡。
static LEFT: AtomicUsize = AtomicUsize::new(0);
static BUSY: AtomicBool = AtomicBool::new(false);

/// 接住一次 `⌘V`。
fn claim() -> bool {
    LEFT.try_update(Ordering::AcqRel, Ordering::Acquire, |n| n.checked_sub(1)).is_ok() || BUSY.load(Ordering::Acquire)
}

fn queue() -> MutexGuard<'static, Option<Queue>> {
    QUEUE.lock().unwrap_or_else(|e| e.into_inner())
}

/// 提示条里写的一小段。留长一点，界面才认得出密钥；放不下的界面自己截。
fn brief(content: &Snapshot) -> String {
    // 图片可能带着自己的文件地址，不写出来
    let text = content.plain().filter(|_| content.kind() != Some("image")).unwrap_or_default();
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect()
}

impl Queue {
    /// 把下一条放进剪贴板，读不出来的跳过。
    fn load(&mut self) {
        while let Some(piece) = self.pieces.front() {
            if let Ok((content, _)) = clipboard::content(&self.tool, &self.folder, piece.clone()) {
                self.loaded = Some(board::write(&content, true));
                self.next = brief(&content);
                return self.tell();
            }
            self.pieces.pop_front();
        }
        self.loaded = None;
        self.next.clear();
        self.tell();
    }

    /// 界面和按键那边都跟着变。
    fn tell(&self) {
        LEFT.store(self.pieces.len().saturating_sub(usize::from(self.pasting) + self.waiting), Ordering::Release);
        BUSY.store(self.pasting, Ordering::Release);
        emit(&self.tool, "queue", json!({ "left": self.pieces.len(), "next": self.next, "secure": self.secure, "back": !self.done.is_empty() }));
    }
}

/// 停下，`⌘V` 恢复正常，剪贴板放回排队前的内容。
fn finish(queue: &mut Option<Queue>) {
    let Some(old) = queue.take() else { return };
    LEFT.store(0, Ordering::Release);
    BUSY.store(false, Ordering::Release);
    // 这期间用户自己又复制了，就留着
    if let Some(before) = old.before.filter(|_| old.loaded == Some(board::count())) {
        board::write(&before, false);
    }
    emit(&old.tool, "queue", Value::Null);
}

pub fn stop() {
    finish(&mut queue());
}

/// 工具停了，或者收回了权限。
pub fn forget(tool: &str) {
    let mut queue = queue();
    if queue.as_ref().is_some_and(|q| q.tool == tool) {
        finish(&mut queue);
    }
}

/// `tool` 刚记下一条新复制的。
pub fn copied(tool: &str, id: &str) {
    let mut queue = queue();
    let Some(q) = queue.as_mut().filter(|q| q.collect && q.tool == tool && q.pieces.len() < MOST) else { return };
    q.pieces.push_back(json!({ "id": id }));
    q.touched = Instant::now();
    if q.pasting { q.tell() } else { q.load() }
}

pub fn call(tool: &str, folder: &std::path::Path, name: &str, data: Value) -> Result<Value, String> {
    match name {
        "queue.start" => {
            if ax::allowed() == ax::Allowed::None {
                return Err("system:accessibility".into());
            }
            let pieces: VecDeque<Value> = serde_json::from_value(data["items"].clone()).map_err(|e| e.to_string())?;
            let collect = data["collect"].as_bool().unwrap_or_default();
            if pieces.len() > MOST || pieces.is_empty() && !collect {
                return Err("queue:size".into());
            }
            let mut queue = queue();
            finish(&mut queue);
            let mut next = Queue {
                tool: tool.into(), folder: folder.into(), pieces, done: vec![], known: HashMap::new(), collect, before: board::read().ok().filter(|b| !b.0.is_empty()), loaded: None, touched: Instant::now(),
                pasting: false, waiting: 0, next: String::new(), secure: typing::secure(),
            };
            next.load();
            *queue = Some(next);
            if !LISTENING.swap(true, Ordering::AcqRel) {
                _ = std::thread::Builder::new().name("queue".into()).spawn(listen);
            }
        }
        // 收不到 `⌘V` 时用快捷键粘
        "queue.next" => {
            if !queue().as_mut().ok_or("queue:none")?.pasted() {
                return Err("queue:empty".into());
            }
        }
        "queue.stop" => stop(),
        _ => return Err(format!("unknown:{name}")),
    }
    Ok(Value::Null)
}

impl Queue {
    /// 用户要粘下一条。没有可粘的返回 `false`。
    fn pasted(&mut self) -> bool {
        if self.pieces.is_empty() {
            return false;
        }
        self.touched = Instant::now();
        if self.pasting {
            self.waiting += 1;
        } else {
            self.pasting = true;
            BUSY.store(true, Ordering::Release);
            _ = std::thread::Builder::new().name("queue-paste".into()).spawn(paste);
        }
        true
    }
}

/// 接下来的一些，每条写开头几个字；不是文字的是空的。
pub fn list() -> Vec<String> {
    let mut queue = queue();
    let Some(q) = queue.as_mut() else { return vec![] };
    let Queue { tool, folder, pieces, known, .. } = q;
    pieces.iter().take(LISTED).map(|piece| {
        known.entry(piece.to_string()).or_insert_with(|| clipboard::content(tool, folder, piece.clone()).map(|(content, _)| brief(&content)).unwrap_or_default()).clone()
    }).collect()
}

/// 用户在列表里改：`first` 先粘第 `at` 条，`remove` 去掉它，`back` 把刚粘过的退回来。
pub fn edit(what: &str, at: usize) -> Result<(), String> {
    let mut queue = queue();
    let q = queue.as_mut().ok_or("queue:none")?;
    if q.pasting {
        return Err("queue:busy".into());
    }
    match what {
        "first" => {
            let piece = q.pieces.remove(at).ok_or("queue:none")?;
            q.pieces.push_front(piece);
        }
        "remove" => _ = q.pieces.remove(at).ok_or("queue:none")?,
        "back" => q.pieces.push_front(q.done.pop().ok_or("queue:none")?),
        _ => return Err(format!("unknown:{what}")),
    }
    q.touched = Instant::now();
    if q.pieces.is_empty() && !q.collect {
        finish(&mut queue);
    } else {
        q.load();
    }
    Ok(())
}

fn paste() {
    typing::wait_until_away();
    loop {
        {
            let mut queue = queue();
            let Some(q) = queue.as_mut() else { return };
            // 用户刚又复制了别的，剪贴板里不是下一条了
            if q.loaded != Some(board::count()) {
                q.load();
            }
        }
        typing::paste();
        let mut queue = queue();
        let Some(q) = queue.as_mut() else { return };
        q.done.extend(q.pieces.pop_front());
        if q.pieces.is_empty() {
            return finish(&mut queue);
        }
        q.load();
        if q.waiting == 0 {
            q.pasting = false;
            return;
        }
        q.waiting -= 1;
    }
}

fn listen() {
    loop {
        {
            // 正在换下一条就等下一轮，这条线还要收按键
            let mut queue = match QUEUE.try_lock() {
                Ok(queue) => queue,
                Err(TryLockError::Poisoned(error)) => error.into_inner(),
                Err(TryLockError::WouldBlock) => {
                    paste_key::wait(Duration::from_millis(100));
                    continue;
                }
            };
            let stale = queue.as_ref().is_some_and(|q| q.touched.elapsed() > QUIET);
            if stale {
                finish(&mut queue);
            }
            let Some(q) = queue.as_mut() else {
                paste_key::stop();
                LISTENING.store(false, Ordering::Release);
                return;
            };
            let secure = typing::secure();
            if secure != q.secure {
                q.secure = secure;
                q.tell();
            }
        }
        if paste_key::listen() { paste_key::wait(Duration::from_secs(1)) } else { sleep(Duration::from_secs(1)) }
    }
}

/// 用户按了粘贴；`again` 是按着不放。返回 `true` 就不交给别的应用。
fn caught(again: bool) -> bool {
    // 粘进 Atlas 自己的搜索框不算
    if paste_key::ours() {
        return false;
    }
    // 按着不放只算一次
    if again {
        return LEFT.load(Ordering::Acquire) > 0 || BUSY.load(Ordering::Acquire);
    }
    if !claim() {
        return false;
    }
    _ = std::thread::Builder::new().name("queue-key".into()).spawn(|| _ = queue().as_mut().map(Queue::pasted));
    true
}
