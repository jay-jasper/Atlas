//! 从“信息”里找验证码。只读地打开它的数据库；没有验证码的短信不离开这个程序。

mod code;

use std::{env, fs, path::{Path, PathBuf}, thread, time::{Duration, SystemTime, UNIX_EPOCH}};

use rusqlite::{Connection, OpenFlags};
use serde_json::{Value, json};
use tool::{Problem, Result, listen, once, run, tell};

/// 它的时间从 2001 年算起，单位是纳秒。
const START: i64 = 978_307_200_000;

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64)
}
fn place() -> PathBuf {
    PathBuf::from(env::var_os("HOME").unwrap_or_default()).join("Library/Messages/chat.db")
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
fn read(place: &Path, after: i64, since: i64) -> Result<(Vec<Found>, i64)> {
    let broken = |error: rusqlite::Error| Problem(error.to_string());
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
fn recent(args: &[String]) -> Result<Value> {
    let place = place();
    if locked(&place) {
        return Ok(json!({ "locked": true, "codes": [] }));
    }
    if !place.exists() {
        return Ok(json!({ "locked": false, "codes": [] }));
    }
    let minutes = args.first().and_then(|text| text.parse::<i64>().ok()).unwrap_or(24 * 60);
    let codes: Vec<_> = read(&place, 0, now() - minutes.clamp(1, 7 * 24 * 60) * 60_000)?.0.iter().map(Found::value).collect();
    Ok(json!({ "locked": false, "codes": codes }))
}
/// 有新短信才查。文件没变就只看一眼时间，几乎不占用。
fn watch() {
    let place = place();
    let mut wal = place.clone().into_os_string();
    wal.push("-wal");
    let changed = || [Path::new(&wal), &place].map(|one| fs::metadata(one).and_then(|about| about.modified()).ok());
    let (mut seen, mut last, mut said) = ([None, None], None, false);
    loop {
        let next = changed();
        if locked(&place) {
            if !said {
                tell(&json!({ "locked": true }));
                said = true;
            }
        } else if next != seen
            && let Ok((found, now_last)) = read(&place, last.unwrap_or(i64::MAX), now() - 3 * 60_000)
        {
            if said || last.is_none() {
                tell(&json!({ "locked": false }));
                said = false;
            }
            // 第一次只记住看到哪了，打开以前来的不算
            if let Some(one) = found.first() {
                tell(&json!({ "found": one.value() }));
            }
            (seen, last) = (next, Some(now_last));
        }
        thread::sleep(Duration::from_millis(if said { 5000 } else { 1200 }));
    }
}
fn main() {
    if env::args().nth(1).as_deref() == Some("stay") {
        thread::spawn(watch);
        return listen(|_| {});
    }
    once(&[
        ("recent", recent),
        ("allow", |_| {
            run("/usr/bin/open", &["x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles"])?;
            Ok(json!(true))
        }),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use tool::Scratch;

    #[test]
    fn reads_only_new_ones_with_codes() {
        const DAY: i64 = 86_400_000;
        let folder = Scratch::new("smscode");
        let place = folder.0.join("chat.db");
        let db = Connection::open(&place).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT); CREATE TABLE message (ROWID INTEGER PRIMARY KEY, text TEXT, attributedBody BLOB, date INTEGER, is_from_me INTEGER, handle_id INTEGER); INSERT INTO handle VALUES (1, '10690000');").unwrap();
        let at = 1_798_000_000_000_i64;
        let add = |text: Option<&str>, body: Option<&[u8]>, at: i64, mine: bool| db.execute("INSERT INTO message (text, attributedBody, date, is_from_me, handle_id) VALUES (?1, ?2, ?3, ?4, 1)", (text, body, (at - START) * 1_000_000, mine)).unwrap();
        add(Some("验证码 111111"), None, at - 2 * DAY, false);
        add(Some("晚上吃什么"), None, at, false);
        add(Some("验证码 222222"), None, at, true);
        add(None, Some(&[&b"NSString\x01\x94\x84\x01+\x10"[..], "验证码 333333".as_bytes()].concat()), at + 1, false);
        let (found, last) = read(&place, 0, at - DAY).unwrap();
        assert_eq!(found.iter().map(|one| (&*one.code, &*one.from, one.at)).collect::<Vec<_>>(), [("333333", "10690000", at + 1)]);
        assert_eq!(last, 4);
        assert!(read(&place, last, 0).unwrap().0.is_empty());
    }
}
