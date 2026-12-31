//! 从“信息”里找验证码。只读地打开它的数据库；短信原文不离开这里，只给验证码、发件人和时间。

mod code;

use std::{
    fs,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OpenFlags};
use serde_json::{Value, json};

use crate::{Done, Trouble, Work};

/// 它的时间从 2001 年算起，单位是纳秒。
const START: i64 = 978_307_200_000;
/// 刚到的才算新的：电脑睡醒以后一次来一堆旧的，不算。
const FRESH: i64 = 3 * 60_000;
/// 没有权限、还没用过“信息”时，隔多久再看一眼。
const AGAIN: Duration = Duration::from_secs(5);

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64)
}
fn place() -> PathBuf {
    crate::place::home().join("Library/Messages/chat.db")
}
struct Found {
    row: i64,
    code: String,
    from: String,
    at: i64,
}
impl Found {
    fn value(&self) -> Value {
        json!({ "id": self.row.to_string(), "code": self.code, "from": self.from, "at": self.at })
    }
}
/// `after` 以后来的，新的在前；还有看到了第几条。
fn read(place: &Path, after: i64, since: i64) -> Result<(Vec<Found>, i64), Trouble> {
    let broken = |error: rusqlite::Error| Trouble(format!("failed:{error}"));
    let db = Connection::open_with_flags(place, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(broken)?;
    db.busy_timeout(Duration::from_secs(2)).map_err(broken)?;
    let last = db.query_row("SELECT coalesce(max(ROWID), 0) FROM message", [], |row| row.get(0)).map_err(broken)?;
    let mut ask = db
        .prepare("SELECT m.ROWID, m.text, m.attributedBody, m.date, coalesce(h.id, '') FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id WHERE m.is_from_me = 0 AND m.ROWID > ?1 AND m.date > ?2 ORDER BY m.date DESC LIMIT 500")
        .map_err(broken)?;
    let rows = ask
        .query_map([after, (since - START) * 1_000_000], |row| Ok((row.get(0)?, row.get::<_, Option<String>>(1)?, row.get::<_, Option<Vec<u8>>>(2)?, row.get::<_, i64>(3)?, row.get(4)?)))
        .map_err(broken)?;
    let mut found = vec![];
    for row in rows {
        let (row, text, body, date, from) = row.map_err(broken)?;
        let text = text.filter(|text| !text.is_empty()).or_else(|| code::body(&body?));
        if let Some(code) = text.and_then(|text| code::find(&text)) {
            found.push(Found { row, code, from, at: date / 1_000_000 + START });
        }
    }
    Ok((found, last))
}
/// 没有“完全磁盘访问权限”时，连打开都不行。
fn locked(place: &Path) -> bool {
    fs::File::open(place).is_err_and(|error| error.kind() == std::io::ErrorKind::PermissionDenied)
}
/// `{minutes}`：过去这么久里的，新的在前。
pub fn codes(data: &Value) -> Done {
    recent(&place(), data["minutes"].as_i64().unwrap_or(24 * 60))
}
fn recent(place: &Path, minutes: i64) -> Done {
    if locked(place) {
        return Err(Trouble("system:disk".into()));
    }
    if !place.exists() {
        return Ok(json!([]));
    }
    Ok(read(place, 0, now() - minutes.clamp(1, 7 * 24 * 60) * 60_000)?.0.iter().map(Found::value).collect())
}

/// 等文件变。“信息”一直开着数据库，写了也不关，监视文件夹（FSEvents）要到关上才说，所以直接盯着这几个文件。
struct Eyes {
    queue: OwnedFd,
    _files: Vec<fs::File>,
}
impl Eyes {
    fn on(place: &Path) -> std::io::Result<Self> {
        let mut wal = place.as_os_str().to_owned();
        wal.push("-wal");
        // SAFETY: 没有参数；返回的只归这里管
        let queue = unsafe { libc::kqueue() };
        if queue < 0 {
            return Err(std::io::Error::last_os_error());
        }
        // SAFETY: 刚开的，没有别人用
        let queue = unsafe { OwnedFd::from_raw_fd(queue) };
        // `-wal` 可能还没有，有了的时候文件夹会变
        let files: Vec<fs::File> = [place.parent().unwrap_or(place), place, Path::new(&wal)].into_iter().filter_map(|path| fs::File::open(path).ok()).collect();
        for file in &files {
            let what = libc::NOTE_WRITE | libc::NOTE_EXTEND | libc::NOTE_DELETE | libc::NOTE_RENAME;
            let one = libc::kevent { ident: file.as_raw_fd() as usize, filter: libc::EVFILT_VNODE, flags: libc::EV_ADD | libc::EV_CLEAR, fflags: what, data: 0, udata: std::ptr::null_mut() };
            // SAFETY: 给一条，不收
            if unsafe { libc::kevent(queue.as_raw_fd(), &one, 1, std::ptr::null_mut(), 0, std::ptr::null()) } < 0 {
                return Err(std::io::Error::last_os_error());
            }
        }
        Ok(Self { queue, _files: files })
    }
    /// 变了才回来，或者不听了。
    fn wait(&self, stopped: &dyn Fn() -> bool) {
        let second = libc::timespec { tv_sec: 1, tv_nsec: 0 };
        while !stopped() {
            // SAFETY: 全是零的 kevent 没有问题；最多收一条，放得下
            let count = unsafe { libc::kevent(self.queue.as_raw_fd(), std::ptr::null(), 0, &mut std::mem::zeroed(), 1, &second) };
            if count != 0 {
                return;
            }
        }
    }
}
fn rest(long: Duration, stopped: &dyn Fn() -> bool) {
    let start = Instant::now();
    while start.elapsed() < long && !stopped() {
        thread::sleep(Duration::from_millis(500).min(long));
    }
}

/// 来一个说一个；没有权限时说一声，给了以后自己接着听。
pub fn listen(work: &Work) -> Done {
    follow(&place(), &|| work.stopped(), &mut |what| work.say(what));
    Ok(Value::Null)
}
fn follow(place: &Path, stopped: &dyn Fn() -> bool, say: &mut dyn FnMut(Value)) {
    let (mut last, mut said) = (None, None);
    while !stopped() {
        let shut = locked(place);
        if said != Some(shut) {
            say(json!({ "locked": shut }));
            said = Some(shut);
        }
        if shut || !place.exists() {
            // 从来没有过的，等有了以后第一条就是新的
            last = last.or((!shut).then_some(0));
            rest(AGAIN, stopped);
            continue;
        }
        // 先盯着再读，读的时候来的也不会漏
        let eyes = Eyes::on(place);
        // 第一次只记住看到哪了，打开以前来的不算
        let done = read(place, last.unwrap_or(i64::MAX), now() - FRESH);
        if let Ok((found, seen)) = &done {
            found.iter().rev().for_each(|one| say(json!({ "code": one.value() })));
            last = Some(*seen);
        }
        match (eyes, done) {
            (Ok(eyes), Ok(_)) => {
                eyes.wait(stopped);
                // 一条短信会写好几下，合成一次读
                thread::sleep(Duration::from_millis(150));
            }
            _ => rest(AGAIN, stopped),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{atomic::{AtomicBool, Ordering}, mpsc::channel};

    use super::*;
    use crate::tests::scratch;

    fn made(place: &Path) -> Connection {
        let db = Connection::open(place).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT); CREATE TABLE message (ROWID INTEGER PRIMARY KEY, text TEXT, attributedBody BLOB, date INTEGER, is_from_me INTEGER, handle_id INTEGER); INSERT INTO handle VALUES (1, '10690000');").unwrap();
        db
    }
    fn add(db: &Connection, text: Option<&str>, body: Option<&[u8]>, at: i64, mine: bool) {
        db.execute("INSERT INTO message (text, attributedBody, date, is_from_me, handle_id) VALUES (?1, ?2, ?3, ?4, 1)", (text, body, (at - START) * 1_000_000, mine)).unwrap();
    }

    #[test]
    fn reads_only_new_ones_with_codes() {
        const DAY: i64 = 86_400_000;
        let (_keep, base) = scratch("messages");
        let place = base.join("chat.db");
        let db = made(&place);
        let at = 1_798_000_000_000_i64;
        add(&db, Some("验证码 111111"), None, at - 2 * DAY, false);
        add(&db, Some("晚上吃什么"), None, at, false);
        add(&db, Some("验证码 222222"), None, at, true);
        add(&db, None, Some(&[&b"NSString\x01\x94\x84\x01+\x10"[..], "验证码 333333".as_bytes()].concat()), at + 1, false);
        let (found, last) = read(&place, 0, at - DAY).unwrap();
        assert_eq!(found.iter().map(|one| (&*one.code, &*one.from, one.at)).collect::<Vec<_>>(), [("333333", "10690000", at + 1)]);
        assert_eq!(last, 4);
        assert!(read(&place, last, 0).unwrap().0.is_empty());
    }
    /// 写的那边一直不关，和“信息”一样。
    #[test]
    fn hears_a_new_one_at_once_and_never_the_words() {
        let (_keep, base) = scratch("messages-live");
        let place = base.join("chat.db");
        let db = made(&place);
        add(&db, Some("验证码 111111"), None, now(), false);
        let (to, from) = channel();
        let stop = AtomicBool::new(false);
        thread::scope(|scope| {
            scope.spawn(|| follow(&place, &|| stop.load(Ordering::Relaxed), &mut |what| _ = to.send(what)));
            let next = || from.recv_timeout(Duration::from_secs(3));
            assert_eq!(next().unwrap(), json!({ "locked": false }));
            thread::sleep(Duration::from_millis(300));
            let start = Instant::now();
            add(&db, Some("晚上吃什么"), None, now(), false);
            add(&db, Some("悄悄话，验证码 222222，别告诉别人"), None, now(), false);
            let heard = next().unwrap();
            assert!(start.elapsed() < Duration::from_millis(900), "{:?}", start.elapsed());
            assert_eq!((&heard["code"]["code"], &heard["code"]["from"]), (&json!("222222"), &json!("10690000")));
            assert!(!heard.to_string().contains("悄悄话"));
            add(&db, Some("验证码 333333"), None, now(), false);
            assert_eq!(next().unwrap()["code"]["code"], "333333");
            stop.store(true, Ordering::Relaxed);
        });
        assert!(from.try_recv().is_err(), "打开以前来的不算，也不重复说");
    }
    #[test]
    fn says_when_the_system_keeps_it_shut() {
        use std::os::unix::fs::PermissionsExt;
        let (_keep, base) = scratch("messages-locked");
        let place = base.join("chat.db");
        assert_eq!(recent(&place, 10), Ok(json!([])));
        add(&made(&place), Some("验证码 111111"), None, now(), false);
        assert_eq!(recent(&place, 10).unwrap()[0]["code"], "111111");
        fs::set_permissions(&place, fs::Permissions::from_mode(0)).unwrap();
        assert_eq!(recent(&place, 10), Err(Trouble("system:disk".into())));
    }
}
