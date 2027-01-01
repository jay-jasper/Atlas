//! 下载大文件：边下边写进旁边的 `.part`，下完才换成真名；断了、停了，下次从断的地方接着下。

use std::{
    fs::{self, OpenOptions},
    io::{Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant, SystemTime},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::{fresh, net::reqwest::{Method, Response, header::{CONTENT_LENGTH, CONTENT_RANGE, ETAG, HeaderName, LAST_MODIFIED}}};

use super::{Ask, trouble, wait};
use crate::{Done, Trouble, Work, place::Roots, read::hex};

/// 这么久一个字节也没来，算断了。
const STALL: Duration = Duration::from_secs(60);
/// 整个下载最多这么久。
const LONGEST: Duration = Duration::from_secs(24 * 3600);
/// 连着断几次、中间一点都没下到，就不再试。
const TRIES: u32 = 5;
/// 没下完的留这么久。
const KEEP: Duration = Duration::from_secs(7 * 24 * 3600);

/// 没下完的那一份，记在工具自己的数据文件夹里。网址可能带着密钥，只记指纹。
#[derive(Serialize, Deserialize)]
struct Kept {
    url: String,
    /// 对方给这一份的记号，变了就不能接着下。没有记号是空的。
    tag: String,
    part: PathBuf,
}
fn read(note: &Path) -> Option<Kept> {
    serde_json::from_slice(&fs::read(note).ok()?).ok()
}
fn sum(text: &str) -> String {
    hex(Sha256::digest(text))
}
/// 很久没接着下的收走。
fn tidy(notes: &Path) {
    for note in fs::read_dir(notes).into_iter().flatten().flatten().map(|one| one.path()) {
        let old = note.metadata().and_then(|about| about.modified()).ok().and_then(|at| SystemTime::now().duration_since(at).ok()).is_some_and(|age| age > KEEP);
        if old {
            if let Some(kept) = read(&note) {
                _ = fs::remove_file(kept.part);
            }
            _ = fs::remove_file(note);
        }
    }
}

struct Download<'a> {
    data: &'a Value,
    work: &'a Work,
    note: PathBuf,
    kept: Kept,
    /// 已经在 `.part` 里的。
    got: u64,
    told: Option<Instant>,
}
fn head(answer: &Response, name: HeaderName) -> &str {
    answer.headers().get(name).and_then(|value| value.to_str().ok()).unwrap_or_default()
}
/// `bytes 100-199/1000` 从哪开始、一共多大。`bytes */1000` 没有开头。
fn range(text: &str) -> (Option<u64>, Option<u64>) {
    let (part, all) = text.strip_prefix("bytes ").unwrap_or_default().split_once('/').unwrap_or_default();
    (part.split('-').next().and_then(|from| from.parse().ok()), all.parse().ok())
}
impl Download<'_> {
    fn say(&mut self, all: Option<u64>, now: bool) {
        if now || self.told.is_none_or(|at| at.elapsed() > Duration::from_millis(100)) {
            self.told = Some(Instant::now());
            self.work.say(json!({ "got": self.got, "all": all }));
        }
    }
    /// 从头来。
    fn forget(&mut self) {
        self.kept.tag.clear();
        self.got = 0;
    }
    /// 连一次，下到完或者断。
    async fn once(&mut self) -> Result<(), Trouble> {
        let mut data = self.data.clone();
        if !data["headers"].is_object() {
            data["headers"] = json!({});
        }
        data["headers"]["Accept-Encoding"] = json!("identity"); // 压缩过的没法从中间接
        if self.got > 0 {
            data["headers"]["Range"] = json!(format!("bytes={}-", self.got));
            data["headers"]["If-Range"] = json!(self.kept.tag);
        }
        let (_, mut answer) = tokio::time::timeout(STALL, Ask::new(&data, Method::GET, LONGEST)?.send(None)).await.map_err(|_| Trouble("failed:timeout".into()))??;
        let (from, all) = range(head(&answer, CONTENT_RANGE));
        let all = match answer.status().as_u16() {
            206 if self.got > 0 && from == Some(self.got) => all,
            416 if self.got > 0 && all == Some(self.got) => return Ok(()),
            206 | 416 if self.got > 0 => {
                self.forget();
                return Err(Trouble("failed:cut".into()));
            }
            200 => {
                self.got = 0;
                head(&answer, CONTENT_LENGTH).parse().ok()
            }
            code => return Err(Trouble(format!("failed:status {code}"))),
        };
        let strong = Some(head(&answer, ETAG)).filter(|tag| tag.starts_with('"'));
        self.kept.tag = strong.unwrap_or_else(|| head(&answer, LAST_MODIFIED)).to_owned();
        fs::write(&self.note, serde_json::to_vec(&self.kept)?)?;
        // 不用 `append`：Windows 上那样打开的截不短
        let mut file = OpenOptions::new().create(true).write(true).truncate(false).open(&self.kept.part)?;
        file.set_len(self.got)?;
        file.seek(SeekFrom::Start(self.got))?;
        self.say(all, true);
        while let Some(some) = tokio::time::timeout(STALL, answer.chunk()).await.map_err(|_| Trouble("failed:timeout".into()))?.map_err(|error| trouble(&error))? {
            file.write_all(&some)?;
            self.got += some.len() as u64;
            self.say(all, false);
        }
        if all.is_some_and(|all| all != self.got) {
            return Err(Trouble("failed:cut".into()));
        }
        self.say(Some(self.got), true);
        Ok(())
    }
}

/// `{url, path}`。同名的不盖掉，加编号；返回真正放在哪、多大。
pub fn download(data: &Value, work: &Work) -> Done {
    let to = Roots::of(data).whole(data["path"].as_str().unwrap_or_default())?;
    let notes = Path::new(data["home"].as_str().unwrap_or_default()).join("downloads");
    fs::create_dir_all(&notes)?;
    fs::create_dir_all(to.parent().ok_or_else(|| Trouble("failed:to".into()))?)?;
    tidy(&notes);
    let (url, note) = (sum(data["url"].as_str().unwrap_or_default()), notes.join(sum(&to.to_string_lossy())));
    let mut part = to.clone().into_os_string();
    part.push(".part");
    let old = read(&note).filter(|kept| kept.url == url && !kept.tag.is_empty() && kept.part.is_file());
    let got = old.as_ref().and_then(|kept| kept.part.metadata().ok()).map_or(0, |about| about.len());
    let kept = old.unwrap_or_else(|| Kept { url, tag: String::new(), part: fresh(Path::new(&part)) });
    let mut one = Download { data, work, note, kept, got, told: None };
    let mut tries = 0;
    loop {
        let before = one.got;
        let Err(error) = wait(work, one.once()) else { break };
        tries = if one.got > before { 1 } else { tries + 1 };
        // 一开始就连不上的马上说，不让人等
        let again = matches!(error.0.as_str(), "failed:cut" | "failed:timeout" | "failed:connect") && (before > 0 || one.got > 0) && tries < TRIES;
        if one.kept.tag.is_empty() {
            one.got = 0; // 没有记号，接不上，只能从头来
        }
        if !again {
            if one.got == 0 {
                _ = fs::remove_file(&one.kept.part);
                _ = fs::remove_file(&one.note);
            }
            return Err(error);
        }
        let until = Instant::now() + Duration::from_millis(500 << tries);
        while Instant::now() < until && !work.stopped() {
            thread::sleep(Duration::from_millis(50));
        }
    }
    let part = &one.kept.part;
    // 只读打开的，Windows 不让落盘
    OpenOptions::new().write(true).open(part)?.sync_all()?;
    from_the_web(part);
    let place = fresh(&to);
    fs::rename(part, &place)?;
    _ = fs::remove_file(&one.note);
    Ok(json!({ "path": place, "size": one.got }))
}

/// 和浏览器一样记下“从网上下载的”：第一次打开时系统会查。
#[cfg(target_os = "macos")]
fn from_the_web(path: &Path) {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let at = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |at| at.as_secs());
    let value = format!("0083;{at:x};Atlas;");
    if let Ok(path) = CString::new(path.as_os_str().as_bytes()) {
        // SAFETY: 两个字符串都以零结尾，长度照实传
        unsafe { libc::setxattr(path.as_ptr(), c"com.apple.quarantine".as_ptr(), value.as_ptr().cast(), value.len(), 0, 0) };
    }
}
#[cfg(windows)]
fn from_the_web(path: &Path) {
    let mut mark = path.as_os_str().to_owned();
    mark.push(":Zone.Identifier");
    _ = fs::write(mark, "[ZoneTransfer]\r\nZoneId=3\r\n");
}
#[cfg(not(any(target_os = "macos", windows)))]
fn from_the_web(_: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{net::tests::{answer, site, to}, tests::{idle, scratch}};

    fn ask(base: &Path, port: u16, name: &str) -> Value {
        to(port, json!({ "path": base.join(name), "roots": [base], "home": base.join("home") }))
    }
    /// 说好 `all` 个字节，只给这么些就断。
    fn cut(all: usize, body: &[u8]) -> Vec<u8> {
        [format!("HTTP/1.1 200 OK\r\nETag: \"v1\"\r\nContent-Length: {all}\r\n\r\n").as_bytes(), body].concat()
    }

    #[test]
    fn goes_on_from_where_it_was_cut() {
        let (_keep, base) = scratch("work-download");
        let (port, got) = site(vec![cut(10, b"01234"), answer("206 Partial Content", "ETag: \"v1\"\r\nContent-Range: bytes 5-9/10\r\n", b"56789")]);
        let done = download(&ask(&base, port, "a.bin"), &idle()).unwrap();
        assert_eq!(done, json!({ "path": base.join("a.bin"), "size": 10 }));
        assert_eq!(fs::read(base.join("a.bin")).unwrap(), b"0123456789");
        let got = got.lock().unwrap()[1].to_lowercase();
        assert!(got.contains("range: bytes=5-\r\n") && got.contains("if-range: \"v1\"\r\n"), "{got}");
        assert!(!base.join("a.bin.part").exists() && fs::read_dir(base.join("home/downloads")).unwrap().count() == 0);
        #[cfg(target_os = "macos")]
        assert!(tool::run("/usr/bin/xattr", &[&base.join("a.bin").to_string_lossy()]).unwrap().out.contains("com.apple.quarantine"));
    }

    #[test]
    fn a_stopped_one_goes_on_next_time_unless_it_changed() {
        let (_keep, base) = scratch("work-download-stop");
        let work = idle();
        let (port, _) = site(vec![cut(10, b"01234")]);
        let stop = work.clone();
        thread::spawn(move || { thread::sleep(Duration::from_millis(400)); stop.stop(); });
        assert_eq!(download(&ask(&base, port, "a.bin"), &work), Err(Trouble("failed:stopped".into())));
        assert_eq!(fs::read(base.join("a.bin.part")).unwrap(), b"01234");
        let note = fs::read_dir(base.join("home/downloads")).unwrap().next().unwrap().unwrap().path();
        assert!(!fs::read_to_string(&note).unwrap().contains("127.0.0.1"), "网址里可能有密钥");
        // 对方换了一份：从头来，不会接出一个坏的
        let mut kept = super::read(&note).unwrap();
        let (port, _) = site(vec![answer("200 OK", "ETag: \"v2\"\r\n", b"new")]);
        let data = ask(&base, port, "a.bin");
        kept.url = sum(data["url"].as_str().unwrap());
        fs::write(&note, serde_json::to_vec(&kept).unwrap()).unwrap();
        assert_eq!(download(&data, &idle()).unwrap()["size"], 3);
        assert_eq!(fs::read(base.join("a.bin")).unwrap(), b"new");
    }

    #[test]
    fn covers_nothing_and_leaves_nothing_behind() {
        let (_keep, base) = scratch("work-download-same");
        fs::write(base.join("a.bin"), "mine").unwrap();
        fs::write(base.join("a.bin.part"), "mine too").unwrap();
        let (port, _) = site(vec![answer("200 OK", "", b"new")]);
        assert_eq!(download(&ask(&base, port, "a.bin"), &idle()).unwrap()["path"], json!(base.join("a 2.bin")));
        assert_eq!((fs::read(base.join("a.bin")).unwrap(), fs::read(base.join("a.bin.part")).unwrap()), (b"mine".into(), b"mine too".into()));
        let (port, _) = site(vec![answer("404 No", "", b"x")]);
        assert_eq!(download(&ask(&base, port, "b.bin"), &idle()), Err(Trouble("failed:status 404".into())));
        assert_eq!(fs::read_dir(&base).unwrap().count(), 4);
        let mut out = ask(&base, port, "b.bin");
        out["path"] = json!("/private/tmp/atlas-no.bin");
        assert!(download(&out, &idle()).unwrap_err().0.starts_with("denied:"));
    }

    #[test]
    fn a_redirect_is_checked_too() {
        let (_keep, base) = scratch("work-download-away");
        let (port, _) = site(vec![answer("302 Go", "Location: https://example.com/x\r\n", b"")]);
        let mut data = ask(&base, port, "a.bin");
        data["to"]["any"] = json!(false);
        assert_eq!(download(&data, &idle()), Err(Trouble("denied:address".into())));
    }

    #[test]
    fn reads_ranges() {
        assert_eq!(range("bytes 5-9/10"), (Some(5), Some(10)));
        assert_eq!((range("bytes */10"), range("bytes 5-9/*"), range("")), ((None, Some(10)), (Some(5), None), (None, None)));
    }
}
