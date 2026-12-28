//! 打完缩写就换成片段。只看光标前面的字，不记按键，读到的字也不交给工具。

use std::{
    sync::{
        Mutex,
        atomic::{AtomicI64, AtomicU64, Ordering},
    },
    thread::sleep,
    time::{Duration, Instant},
};

use unicode_segmentation::UnicodeSegmentation;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{clipboard::board::Snapshot, tools::{emit, runner}, typing, windows::ax};

#[cfg_attr(windows, path = "win/keys.rs")]
#[cfg_attr(target_os = "macos", path = "keys_mac.rs")]
mod keys;

/// [实测] 停手这么久以后看一次，再过一会儿复查；输入法的候选框这时已经收起来了。
const FIRST_LOOK: Duration = Duration::from_millis(60);
const SECOND_LOOK: Duration = Duration::from_millis(80);
/// 工具最晚多久给出内容，超过就算了。
const ANSWER: Duration = Duration::from_secs(3);
/// 多久看一次安全输入和授权。
const CHECK: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Deserialize)]
pub struct Trigger {
    id: String,
    text: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Rules {
    triggers: Vec<Trigger>,
    /// 打完空格或标点再展开。
    wait: bool,
    /// 等来的那个空格或标点留不留。
    keep: bool,
    /// 在单词中间也展开。
    inside: bool,
    /// 不展开的应用。
    ignore: Vec<String>,
}

struct Active {
    tool: String,
    rules: Rules,
}

/// 等工具给出内容的一次展开。
struct Pending {
    id: String,
    /// 在哪个应用里打的。
    app: i32,
    keys: u64,
    at: Instant,
    /// 在等用户填表：不看时间，也不管这期间按过什么键。
    held: bool,
}

static ACTIVE: Mutex<Option<Active>> = Mutex::new(None);
static WATCHING: Mutex<bool> = Mutex::new(false);
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
/// 每有一次按键或点击就加一。
static KEYS: AtomicU64 = AtomicU64::new(0);
/// 从点鼠标、按方向键或快捷键以后，打了几个键。不够缩写那么长，说明有一截是以前就在的。
static TYPED: AtomicI64 = AtomicI64::new(0);

fn lock<T>(of: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    of.lock().unwrap_or_else(|e| e.into_inner())
}

/// 全角和半角、大写和小写当作相同。一个字对一个字，长度不变。
fn plain(c: char) -> char {
    let c = match c {
        '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
        '’' | '‘' => '\'',
        '。' => '.',
        '“' | '”' => '"',
        _ => c,
    };
    c.to_lowercase().next().unwrap_or(c)
}

/// 英文这类用空格分词的字母和数字。中文词之间没有空格，不算。
fn wordy(c: char) -> bool {
    c.is_alphanumeric() && c < '\u{2e80}'
}

#[derive(Debug, PartialEq)]
struct Hit {
    id: String,
    /// 删掉光标前面几个字。
    delete: usize,
    /// 删掉以后要补回来的字。
    tail: Option<char>,
}

/// 光标前面的字 `before` 对上了哪个缩写。都能对上时取长的。
fn hit(before: &str, rules: &Rules) -> Option<Hit> {
    let text: Vec<char> = before.chars().collect();
    let same: Vec<char> = text.iter().copied().map(plain).collect();
    let mut found: Option<Hit> = None;
    for trigger in &rules.triggers {
        let wanted: Vec<char> = trigger.text.chars().map(plain).collect();
        let Some(&first) = wanted.first() else { continue };
        // 字母开头的不能马上展开，不然 `js` 会在打 `json` 时触发
        let wait = rules.wait || (wordy(first) && !rules.inside);
        let end = same.len() - usize::from(wait && !same.is_empty());
        if wait && !same.last().is_some_and(|c| !c.is_alphanumeric()) || !same[..end].ends_with(&wanted) {
            continue;
        }
        let start = end - wanted.len();
        if !rules.inside && start > 0 && wordy(same[start - 1]) {
            continue;
        }
        let delete = same.len() - start;
        if found.as_ref().is_none_or(|f| f.delete < delete) {
            let tail = wait.then(|| text[end]).filter(|_| rules.keep || !rules.wait);
            found = Some(Hit { id: trigger.id.clone(), delete, tail });
        }
    }
    found
}

/// 现在光标前面有没有打完的缩写。有一点不确定就当没有。
fn look() -> Option<(i32, Hit)> {
    look_at().filter(|(_, hit)| TYPED.load(Ordering::Relaxed) >= hit.delete as i64)
}

/// 不管这些字是不是刚打的。
fn look_at() -> Option<(i32, Hit)> {
    let rules = lock(&ACTIVE).as_ref()?.rules.clone();
    if typing::secure() {
        return None;
    }
    let keyboard = typing::keyboard();
    let app = ax::front()?;
    if keyboard.ours || rules.ignore.contains(&app.id) {
        return None;
    }
    let longest = rules.triggers.iter().map(|t| t.text.encode_utf16().count()).max()?;
    let caret = ax::caret(app.pid, longest + 2)?;
    let hit = hit(&caret.text, &rules)?;
    let composing = caret.composing || (!keyboard.layout && ax::choosing(app.pid, &keyboard.input_method));
    (!composing).then_some((app.pid, hit))
}

/// 按了一个键。停手以后看两次，两次都对上才算。
fn pressed(keys: u64) {
    let still = move || KEYS.load(Ordering::Relaxed) == keys;
    keys::later(FIRST_LOOK, move || {
        if !still() || look().is_none() {
            return;
        }
        keys::later(SECOND_LOOK, move || {
            let Some((app, hit)) = still().then(look).flatten() else { return };
            let Some(tool) = lock(&ACTIVE).as_ref().map(|a| a.tool.clone()) else { return };
            *lock(&PENDING) = Some(Pending { id: hit.id.clone(), app, keys, at: Instant::now(), held: false });
            emit(&tool, "invited", Value::Null);
            runner::send(tool, "text.triggered".into(), json!({ "id": hit.id }));
        });
    });
}

/// 按了什么。
enum Key {
    /// 打了一个字。
    Letter,
    Back,
    /// 光标跑到别处去了：点鼠标、方向键、快捷键。
    Away,
}

fn heard(key: Key) {
    let keys = KEYS.fetch_add(1, Ordering::Relaxed) + 1;
    match key {
        Key::Away => TYPED.store(0, Ordering::Relaxed),
        Key::Back => _ = TYPED.try_update(Ordering::Relaxed, Ordering::Relaxed, |n| Some((n - 1).max(0))),
        Key::Letter => {
            TYPED.fetch_add(1, Ordering::Relaxed);
            pressed(keys);
        }
    }
}

/// 一个线程专门听按键，顺便每隔几秒看看授权和安全输入。没有工具要用就结束。
fn watch() {
    let mut told = None;
    let mut blocker = None;
    loop {
        let tool = {
            // 和 `call` 里先后一样，不然会互相等
            let mut watching = lock(&WATCHING);
            let active = lock(&ACTIVE);
            let Some(active) = active.as_ref() else {
                keys::stop();
                *watching = false;
                return;
            };
            active.tool.clone()
        };
        let listening = keys::listen();
        // 点一下密码框也会打开安全输入，连着两次都是同一个应用才算占着
        let now = typing::secure_holder();
        let secure = now.clone().filter(|_| now == blocker);
        blocker = now;
        let state = Some((tool.clone(), listening, secure));
        if state != told {
            let secure = state.as_ref().and_then(|s| s.2.clone());
            emit(&tool, "paused", json!(secure.is_some()));
            runner::send(tool, "text.state".into(), json!({ "listening": listening, "secure": secure }));
            told = state;
        }
        if listening { keys::wait(CHECK) } else { sleep(CHECK) }
    }
}

pub fn call(tool: &str, name: &str, data: Value) -> Result<Value, String> {
    match name {
        "text.triggers" => {
            let rules: Rules = serde_json::from_value(data).map_err(|e| e.to_string())?;
            let mut watching = lock(&WATCHING);
            *lock(&ACTIVE) = Some(Active { tool: tool.into(), rules });
            if !std::mem::replace(&mut *watching, true) {
                _ = std::thread::Builder::new().name("expand".into()).spawn(watch);
            }
            Ok(Value::Null)
        }
        "text.hold" => {
            let mut pending = lock(&PENDING);
            let pending = pending.as_mut().filter(|p| data["id"] == json!(p.id)).ok_or("text:late")?;
            pending.held = true;
            Ok(Value::Null)
        }
        "text.expand" => {
            #[derive(Deserialize)]
            struct Order {
                id: String,
                text: String,
                #[serde(default)]
                html: Option<String>,
                cursor: Option<usize>,
            }
            let order: Order = serde_json::from_value(data).map_err(|e| e.to_string())?;
            let pending = lock(&PENDING).take().filter(|p| p.id == order.id && (p.held || p.at.elapsed() < ANSWER)).ok_or("text:late")?;
            if pending.held {
                emit(tool, "close", Value::Null);
                typing::wait_until_away();
            }
            // 这段时间用户又打了字，或者光标前面已经不是那个缩写，就不动
            let quiet = pending.held || KEYS.load(Ordering::Relaxed) == pending.keys;
            let (_, hit) = keys::now(look_at).filter(|(app, h)| quiet && *app == pending.app && h.id == order.id).ok_or("text:moved")?;
            TYPED.store(0, Ordering::Relaxed);
            let back = after_cursor(&order.text, order.cursor);
            let (text, back) = match hit.tail {
                Some(tail) => (order.text + &tail.to_string(), if order.cursor.is_some() { back + 1 } else { 0 }),
                None => (order.text, back),
            };
            typing::delete(hit.delete);
            let mut content = Snapshot::text(&text);
            if let Some(html) = order.html {
                content.0[0].push(("public.html".into(), html.into_bytes()));
            }
            typing::insert(&content, true, back);
            Ok(Value::Null)
        }
        _ => Err(format!("unknown:{name}")),
    }
}

/// 光标后面有几个字，也就是要往回退几步。`cursor` 是 JavaScript 里的位置。
pub fn after_cursor(text: &str, cursor: Option<usize>) -> usize {
    let Some(cursor) = cursor else { return 0 };
    let units: Vec<u16> = text.encode_utf16().skip(cursor).collect();
    String::from_utf16_lossy(&units).graphemes(true).count()
}

/// 工具停了，或者收回了权限。
pub fn forget(tool: &str) {
    let mut active = lock(&ACTIVE);
    if active.as_ref().is_some_and(|a| a.tool == tool) {
        *active = None;
        emit(tool, "paused", json!(false));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(texts: &[&str]) -> Rules {
        Rules { triggers: texts.iter().map(|t| Trigger { id: t.to_string(), text: t.to_string() }).collect(), ..Rules::default() }
    }
    fn found(before: &str, rules: &Rules) -> Option<(String, usize, Option<char>)> {
        hit(before, rules).map(|h| (h.id, h.delete, h.tail))
    }

    #[test]
    fn punctuation_first_expands_at_once() {
        let r = rules(&[";dz", ";地址", "/dz2"]);
        assert_eq!(found("请寄到;dz", &r), Some((";dz".into(), 3, None)));
        assert_eq!(found("请寄到；ＤＺ", &r), Some((";dz".into(), 3, None)));
        assert_eq!(found("；地址", &r), Some((";地址".into(), 3, None)));
        assert_eq!(found(";d", &r), None);
        assert_eq!(found(";dz ", &r), None);
        // 前面紧挨着英文字母
        assert_eq!(found("abc;dz", &r), None);
        assert_eq!(found("", &r), None);
    }

    #[test]
    fn letters_wait_for_the_end_of_the_word() {
        let r = rules(&["js"]);
        assert_eq!(found("js", &r), None);
        assert_eq!(found("json", &r), None);
        assert_eq!(found("xjs ", &r), None);
        assert_eq!(found("用 js。", &r), Some(("js".into(), 3, Some('。'))));
        assert_eq!(found("用js ", &r), Some(("js".into(), 3, Some(' '))));
        // 后面是汉字，还没打完
        assert_eq!(found("js的", &r), None);
    }

    #[test]
    fn can_wait_and_drop_the_separator() {
        let mut r = Rules { wait: true, ..rules(&[";dz"]) };
        assert_eq!(found(";dz", &r), None);
        assert_eq!(found(";dz ", &r), Some((";dz".into(), 4, None)));
        r.keep = true;
        assert_eq!(found(";dz,", &r), Some((";dz".into(), 4, Some(','))));
        let r = Rules { inside: true, ..rules(&["js"]) };
        assert_eq!(found("xjs", &r), Some(("js".into(), 2, None)));
    }

    #[test]
    fn counts_what_is_after_the_cursor() {
        assert_eq!(after_cursor("你好👨‍👩‍👧ab", Some(2)), 3);
        assert_eq!(after_cursor("你好", Some(9)), 0);
        assert_eq!(after_cursor("你好", None), 0);
    }

    #[test]
    fn the_longer_one_wins() {
        let r = rules(&[";a", "b;a"]);
        assert_eq!(found("b;a", &Rules { inside: true, ..r }).unwrap().0, "b;a");
    }
}
