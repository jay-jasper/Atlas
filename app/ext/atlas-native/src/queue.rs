//! 粘贴队列：一条一条地粘。排队期间接管 `⌘V`，别的按键一概不看。

use std::{
    collections::VecDeque,
    ffi::c_void,
    path::PathBuf,
    ptr::{NonNull, null_mut},
    sync::{
        Mutex, MutexGuard,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        TryLockError,
    },
    thread::sleep,
    time::{Duration, Instant},
};

use objc2_core_foundation::{CFMachPort, CFRetained, CFRunLoop, kCFRunLoopDefaultMode};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventTapProxy, CGEventType,
};
use serde_json::{Value, json};

use crate::{
    clipboard::{self, board::{self, Snapshot}},
    tools::emit,
    typing,
    windows::ax,
};

/// 这么久没动静就停。
const QUIET: Duration = Duration::from_secs(5 * 60);
const MOST: usize = 1000;
const KEYS: CGEventFlags = CGEventFlags(
    CGEventFlags::MaskCommand.0 | CGEventFlags::MaskControl.0 | CGEventFlags::MaskAlternate.0 | CGEventFlags::MaskShift.0,
);

struct Queue {
    tool: String,
    folder: PathBuf,
    /// 还没粘的，写法和 `text.insert` 的一样，用到时才读内容。
    pieces: VecDeque<Value>,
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

thread_local! {
    static TAP: std::cell::RefCell<Option<CFRetained<CFMachPort>>> = const { std::cell::RefCell::new(None) };
}

fn queue() -> MutexGuard<'static, Option<Queue>> {
    QUEUE.lock().unwrap_or_else(|e| e.into_inner())
}

/// 提示条里写的一小段。
fn brief(content: &Snapshot) -> String {
    let text = content.plain().unwrap_or_default();
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect()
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
        emit(&self.tool, "queue", json!({ "left": self.pieces.len(), "next": self.next, "secure": self.secure }));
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
                tool: tool.into(), folder: folder.into(), pieces, collect, before: board::read().ok().filter(|b| !b.0.is_empty()), loaded: None, touched: Instant::now(),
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
        q.pieces.pop_front();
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
                    CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, 0.1, false);
                    continue;
                }
            };
            let stale = queue.as_ref().is_some_and(|q| q.touched.elapsed() > QUIET);
            if stale {
                finish(&mut queue);
            }
            let Some(q) = queue.as_mut() else {
                _ = TAP.take().map(|tap| tap.invalidate());
                LISTENING.store(false, Ordering::Release);
                return;
            };
            let secure = typing::secure();
            if secure != q.secure {
                q.secure = secure;
                q.tell();
            }
        }
        if TAP.with_borrow(Option::is_none) {
            let tap = unsafe {
                CGEvent::tap_create(
                    CGEventTapLocation::SessionEventTap, CGEventTapPlacement::HeadInsertEventTap, CGEventTapOptions::Default,
                    1u64 << CGEventType::KeyDown.0, Some(event), null_mut(),
                )
            };
            if let Some(tap) = tap {
                let source = CFMachPort::new_run_loop_source(None, Some(&tap), 0);
                _ = CFRunLoop::current().map(|r| r.add_source(source.as_deref(), unsafe { kCFRunLoopDefaultMode }));
                TAP.set(Some(tap));
            } else {
                sleep(Duration::from_secs(1));
                continue;
            }
        }
        CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, 1.0, false);
    }
}

unsafe extern "C-unwind" fn event(_: CGEventTapProxy, kind: CGEventType, event: NonNull<CGEvent>, _: *mut c_void) -> *mut CGEvent {
    if kind == CGEventType::TapDisabledByTimeout || kind == CGEventType::TapDisabledByUserInput {
        TAP.with_borrow(|tap| _ = tap.as_ref().map(|tap| CGEvent::tap_enable(tap, true)));
        return event.as_ptr();
    }
    let e = Some(unsafe { event.as_ref() });
    let field = |f| CGEvent::integer_value_field(e, f);
    let ours = field(CGEventField::EventSourceUserData) == typing::OURS;
    if ours || field(CGEventField::KeyboardEventKeycode) != i64::from(typing::V) || CGEvent::flags(e) & KEYS != CGEventFlags::MaskCommand {
        return event.as_ptr();
    }
    // 按着不放只算一次
    if field(CGEventField::KeyboardEventAutorepeat) != 0 {
        let ours = LEFT.load(Ordering::Acquire) > 0 || BUSY.load(Ordering::Acquire);
        return if ours { null_mut() } else { event.as_ptr() };
    }
    if !claim() {
        return event.as_ptr();
    }
    _ = std::thread::Builder::new().name("queue-key".into()).spawn(|| _ = queue().as_mut().map(Queue::pasted));
    null_mut()
}
