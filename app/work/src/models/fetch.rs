//! 把 `packs.rs` 里写的下载下来：断了接着下，慢了换一家，对上 SHA-256 才算数。用户点了才叫这里。
//! 都放在 Atlas 的共用文件夹里，几个工具用的是同一份；两个程序同时要，后来的等前面的下完。

use std::{
    fs::{self, File as Disk, OpenOptions, TryLockError},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::LazyLock,
    thread,
    time::{Duration, Instant, SystemTime},
};

use serde_json::json;
use sha2::{Digest, Sha256};
use tool::net::reqwest::{Client, header::{CONTENT_RANGE, RANGE}};

use super::packs::{File, Pack, Source};
use crate::{Trouble, Work, net, read::hex};

/// 这么久一个字节也没来，算断了。
const STALL: Duration = Duration::from_secs(30);
/// 头一遍试的时候，看这么久；每秒连这么多都没有，就换一家试试。
const LOOK: Duration = Duration::from_secs(15);
const SLOW: u64 = 64 << 10;
/// 没下完的留这么久。
const KEEP: Duration = Duration::from_secs(14 * 24 * 3600);

static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    tool::net::ready();
    Client::builder().https_only(!cfg!(test)).connect_timeout(Duration::from_secs(15)).read_timeout(STALL).build().expect("网络")
});

/// 这一包在哪；没下好是空的。改了名字就是每个文件都核对过，这里只再看大小。
pub fn place(home: &Path, pack: &Pack) -> Option<PathBuf> {
    let folder = home.join(pack.folder());
    pack.files.iter().all(|file| folder.join(file.name()).metadata().is_ok_and(|about| about.len() == file.size)).then_some(folder)
}
/// 还要下多少。都有了是 0。
pub fn left(home: &Path, packs: &[&Pack]) -> u64 {
    packs.iter().filter(|pack| place(home, pack).is_none()).map(|pack| pack.size()).sum()
}

pub fn sum(path: &Path) -> Result<String, Trouble> {
    let (mut file, mut sha, mut part) = (Disk::open(path)?, Sha256::new(), vec![0; 1 << 20]);
    loop {
        match file.read(&mut part)? {
            0 => return Ok(hex(sha.finalize())),
            count => sha.update(&part[..count]),
        }
    }
}
fn right(path: &Path, size: u64, sha: &str) -> bool {
    path.metadata().is_ok_and(|about| about.len() == size) && sum(path).is_ok_and(|found| found == sha)
}

/// 几包一起下，缺哪包下哪包。`step` 是 0 到 1。
pub fn fetch(home: &Path, packs: &[&Pack], work: &Work, step: &mut dyn FnMut(f64)) -> Result<(), Trouble> {
    if left(home, packs) == 0 {
        return Ok(());
    }
    fs::create_dir_all(home)?;
    let _turn = alone(home, work)?;
    // 等的时候别人可能已经下好了
    let all = left(home, packs).max(1);
    tidy(home);
    let mut done = 0;
    for pack in packs.iter().filter(|pack| place(home, pack).is_none()) {
        get(home, pack, work, &mut |got| step(((done + got) as f64 / all as f64).min(0.99)))?;
        done += pack.size();
    }
    step(1.0);
    Ok(())
}
/// 一次只让一个程序下。放掉就让给别人；程序没了，系统也会放。
fn alone(home: &Path, work: &Work) -> Result<Disk, Trouble> {
    let file = OpenOptions::new().create(true).write(true).truncate(false).open(home.join("lock"))?;
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(TryLockError::WouldBlock) if !work.stopped() => thread::sleep(Duration::from_millis(200)),
            Err(TryLockError::WouldBlock) => return Err(stopped()),
            Err(TryLockError::Error(error)) => return Err(error.into()),
        }
    }
}
fn stopped() -> Trouble {
    Trouble("failed:stopped".into())
}
/// 很久没接着下的收走。
fn tidy(home: &Path) {
    for one in fs::read_dir(home).into_iter().flatten().flatten().filter(|one| one.file_name().to_string_lossy().ends_with(".part")) {
        if one.metadata().and_then(|about| about.modified()).ok().and_then(|at| SystemTime::now().duration_since(at).ok()).is_some_and(|age| age > KEEP) {
            _ = fs::remove_file(one.path());
        }
    }
}

fn get(home: &Path, pack: &Pack, work: &Work, step: &mut dyn FnMut(u64)) -> Result<(), Trouble> {
    // 核对过的先放这里，齐了才改成正式的名字
    let making = home.join(format!("{}.new", pack.folder()));
    fs::create_dir_all(&making)?;
    let mut last = Trouble("failed:connect".into());
    // 头一遍挑快的，都慢就不挑了
    for patient in [false, true] {
        for source in pack.from {
            match take(home, &making, pack, source, patient, work, step) {
                Ok(()) => {
                    let folder = home.join(pack.folder());
                    _ = fs::remove_dir_all(&folder); // 缺了文件的旧的
                    rename(&making, &folder)?;
                    forget_old(home, pack);
                    return Ok(());
                }
                Err(Trouble(code)) if code == "failed:stopped" || code.starts_with("limit:") || code.starts_with("denied:") => return Err(Trouble(code)),
                Err(error) => last = error,
            }
        }
    }
    Err(if last.0 == "failed:slow" { Trouble("failed:timeout".into()) } else { last })
}
/// 换了版本，旧的那份不留。正开着的删不掉，下次再说。
fn forget_old(home: &Path, pack: &Pack) {
    let (own, now) = (format!("{}-", pack.id), pack.folder());
    for one in fs::read_dir(home).into_iter().flatten().flatten() {
        let name = one.file_name().to_string_lossy().into_owned();
        // 后面直接是版本（数字开头）才是同一包的
        if name != now && name.strip_prefix(&own).is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit())) {
            _ = fs::remove_dir_all(one.path());
        }
    }
}

fn take(home: &Path, making: &Path, pack: &Pack, source: &Source, patient: bool, work: &Work, step: &mut dyn FnMut(u64)) -> Result<(), Trouble> {
    let missing = |file: &&File| !right(&making.join(file.name()), file.size, file.sha);
    match source {
        Source::Each(base) => {
            let mut done = pack.files.iter().filter(|file| !missing(file)).map(|file| file.size).sum::<u64>();
            for file in pack.files.iter().filter(missing) {
                let part = download(home, &format!("{base}{}", file.path), file.size, file.sha, patient, work, &mut |got| step(done + got))?;
                rename(&part, &making.join(file.name()))?;
                done += file.size;
            }
        }
        Source::Whole { url, size, sha } => {
            let part = download(home, url, *size, sha, patient, work, step)?;
            // 压缩包用系统的 libarchive 解，和“解压”是同一段
            let room = tool::temporary(&home.join("x"));
            fs::create_dir(&room)?;
            // 早一点的 Windows，系统的那份 libarchive 不认 bzip2，先解成 `.tar`
            let part = if url.ends_with(".bz2") { unzipped(&part, &room.join("all.tar"), work)? } else { part };
            // 它自己说的进度不算数，换一个没人听的编号；要停照样停得下来
            let quiet = Work { id: 0, ..work.clone() };
            let done = crate::archive::run("archive.unpack", &json!({ "path": part, "into": room, "roots": [home.canonicalize()?] }), &quiet).and_then(|_| {
                let mut found = vec![];
                walk(&room, &mut found);
                for file in pack.files {
                    let one = found.iter().find(|path| path.ends_with(file.path)).filter(|path| right(path, file.size, file.sha)).ok_or_else(|| Trouble("failed:sum".into()))?;
                    rename(one, &making.join(file.name()))?;
                }
                Ok(())
            });
            _ = fs::remove_dir_all(&room);
            _ = fs::remove_file(home.join(format!("{sha}.part")));
            done?;
        }
    }
    Ok(())
}
fn unzipped(from: &Path, to: &Path, work: &Work) -> Result<PathBuf, Trouble> {
    let (mut all, mut file, mut part) = (bzip2::read::MultiBzDecoder::new(Disk::open(from)?), Disk::create(to)?, vec![0; 1 << 20]);
    loop {
        match all.read(&mut part)? {
            0 => return Ok(to.into()),
            _ if work.stopped() => return Err(stopped()),
            count => file.write_all(&part[..count])?,
        }
    }
}
/// 杀毒软件常常刚好在看新文件，等它一下。
fn rename(from: &Path, to: &Path) -> Result<(), Trouble> {
    for _ in 0..20 {
        match fs::rename(from, to) {
            Err(error) if cfg!(windows) && error.kind() == std::io::ErrorKind::PermissionDenied => thread::sleep(Duration::from_millis(100)),
            done => return Ok(done?),
        }
    }
    Ok(fs::rename(from, to)?)
}
fn walk(folder: &Path, found: &mut Vec<PathBuf>) {
    for one in fs::read_dir(folder).into_iter().flatten().flatten().map(|one| one.path()) {
        if one.is_dir() { walk(&one, found) } else { found.push(one) }
    }
}

/// 下一个文件，返回核对过的那份放在哪。名字就是它的 SHA-256，所以换一家、下次再来都能接着下。
fn download(home: &Path, url: &str, size: u64, sha: &str, patient: bool, work: &Work, step: &mut dyn FnMut(u64)) -> Result<PathBuf, Trouble> {
    let part = home.join(format!("{sha}.part"));
    let mut tries = 0;
    loop {
        let before = part.metadata().map_or(0, |about| about.len());
        if before == size {
            if sum(&part)? == sha {
                return Ok(part);
            }
            fs::remove_file(&part)?;
            return Err(Trouble("failed:sum".into()));
        }
        match net::wait(work, once(&part, url, before, size, patient, step)) {
            Ok(()) => {}
            Err(error) => {
                tries = if part.metadata().map_or(0, |about| about.len()) > before { 1 } else { tries + 1 };
                // 连不上的马上换一家，传到一半断了的先接着试
                if !matches!(error.0.as_str(), "failed:cut" | "failed:timeout") || tries > 3 {
                    return Err(error);
                }
                thread::sleep(Duration::from_millis(300 << tries));
            }
        }
    }
}
async fn once(part: &Path, url: &str, from: u64, size: u64, patient: bool, step: &mut dyn FnMut(u64)) -> Result<(), Trouble> {
    let cut = || Trouble("failed:cut".into());
    let from = if from > size { 0 } else { from };
    let mut ask = CLIENT.get(url);
    if from > 0 {
        ask = ask.header(RANGE, format!("bytes={from}-"));
    }
    let mut answer = ask.send().await.map_err(|error| net::trouble(&error))?;
    let starts = answer.headers().get(CONTENT_RANGE).and_then(|range| range.to_str().ok()?.strip_prefix("bytes ")?.split('-').next()?.parse::<u64>().ok());
    let mut got = match answer.status().as_u16() {
        206 if starts == Some(from) => from,
        200 => 0,
        206 | 416 => {
            // 对不上就从头来
            _ = fs::remove_file(part);
            return Err(cut());
        }
        code => return Err(Trouble(format!("failed:status {code}"))),
    };
    // 不用 `append`：Windows 上那样打开的截不短
    let mut file = OpenOptions::new().create(true).write(true).truncate(false).open(part)?;
    file.set_len(got)?;
    file.seek(SeekFrom::Start(got))?;
    let (began, first) = (Instant::now(), got);
    let mut told = Instant::now();
    while let Some(some) = answer.chunk().await.map_err(|error| net::trouble(&error))? {
        got += some.len() as u64;
        if got > size {
            drop(file);
            _ = fs::remove_file(part);
            return Err(Trouble("failed:sum".into()));
        }
        file.write_all(&some)?;
        if told.elapsed() > Duration::from_millis(200) {
            told = Instant::now();
            step(got);
        }
        if !patient && began.elapsed() > LOOK && (got - first) / began.elapsed().as_secs().max(1) < SLOW {
            return Err(Trouble("failed:slow".into()));
        }
    }
    file.sync_all()?;
    if got == size { Ok(()) } else { Err(cut()) }
}

#[cfg(test)]
mod tests {
    use std::{net::TcpListener, sync::{Arc, Mutex}};

    use super::*;
    use crate::tests::{idle, scratch};

    /// 本机的假网站：按顺序答，记下问了什么。
    fn site(answers: Vec<Vec<u8>>) -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let (port, got) = (listener.local_addr().unwrap().port(), Arc::new(Mutex::new(vec![])));
        let seen = got.clone();
        thread::spawn(move || for answer in answers {
            let (mut stream, _) = listener.accept().unwrap();
            let (mut all, mut part) = (vec![], [0; 4096]);
            while !all.ends_with(b"\r\n\r\n") {
                match stream.read(&mut part) {
                    Ok(count) if count > 0 => all.extend_from_slice(&part[..count]),
                    _ => break,
                }
            }
            seen.lock().unwrap().push(String::from_utf8_lossy(&all).into_owned());
            _ = stream.write_all(&answer);
        });
        (port, got)
    }
    fn answer(status: &str, heads: &str, body: &[u8]) -> Vec<u8> {
        [format!("HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n{heads}\r\n", body.len()).as_bytes(), body].concat()
    }

    const TEXT: &[u8] = b"0123456789";
    const SHA: &str = "84d89877f0d4041efb6bf91a16f0248f2fd573e6af05c19f96bedb9f882f7882";

    /// 测试里的地址是临时的，留着不还。
    fn pack(from: Vec<Source>) -> Pack {
        Pack { id: "try", version: "2", files: Box::leak(Box::new([File { path: "a/one.bin", size: 10, sha: SHA }])), from: Box::leak(from.into_boxed_slice()) }
    }
    fn at(port: u16) -> &'static str {
        Box::leak(format!("http://127.0.0.1:{port}/").into_boxed_str())
    }
    fn cut(body: &[u8]) -> Vec<u8> {
        [b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n", body].concat()
    }

    #[test]
    fn goes_on_where_it_was_cut_and_from_another_place() {
        let (_keep, home) = scratch("models-fetch");
        fs::create_dir(home.join("try-1")).unwrap();
        fs::create_dir(home.join("try-it-1")).unwrap();
        // 第一家给了一半就断，后来干脆没有了；第二家接着给
        let (one, _) = site(vec![cut(b"0123"), answer("404 No", "", b"")]);
        let (two, asked) = site(vec![answer("206 Partial Content", "Content-Range: bytes 4-9/10\r\n", b"456789")]);
        let pack = pack(vec![Source::Each(at(one)), Source::Each(at(two))]);
        assert_eq!((left(&home, &[&pack]), place(&home, &pack)), (10, None));
        let mut steps = vec![];
        fetch(&home, &[&pack], &idle(), &mut |at| steps.push(at)).unwrap();
        assert!(asked.lock().unwrap()[0].to_lowercase().contains("range: bytes=4-\r\n"));
        assert_eq!(fs::read(place(&home, &pack).unwrap().join("one.bin")).unwrap(), TEXT);
        assert_eq!((left(&home, &[&pack]), steps.last()), (0, Some(&1.0)));
        let mut names: Vec<_> = fs::read_dir(&home).unwrap().flatten().map(|one| one.file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, ["lock", "try-2", "try-it-1"], "旧版本清掉，别的包不动，临时的不留");
    }

    #[test]
    fn a_wrong_one_is_never_used() {
        let (_keep, home) = scratch("models-wrong");
        let wrong = || answer("200 OK", "", b"012345678X");
        let (one, _) = site(vec![wrong(), wrong()]);
        let bad = pack(vec![Source::Each(at(one))]);
        assert_eq!(fetch(&home, &[&bad], &idle(), &mut |_| ()), Err(Trouble("failed:sum".into())));
        assert_eq!(place(&home, &bad), None);
        assert!(!home.join(format!("{SHA}.part")).exists(), "坏的不留着接着下");
        // 比说好的还长，也不收
        let (one, _) = site(vec![answer("200 OK", "", b"0123456789more"), answer("200 OK", "", TEXT)]);
        let good = pack(vec![Source::Each(at(one))]);
        fetch(&home, &[&good], &idle(), &mut |_| ()).unwrap();
        assert!(place(&home, &good).is_some());
    }

    #[test]
    fn takes_what_it_needs_out_of_an_archive() {
        let (_keep, home) = scratch("models-whole");
        let (_kept, from) = scratch("models-whole-from");
        fs::create_dir_all(from.join("top/a")).unwrap();
        fs::write(from.join("top/a/one.bin"), TEXT).unwrap();
        fs::write(from.join("top/readme"), "x").unwrap();
        let made = crate::archive::run("archive.pack", &json!({ "paths": [from.join("top")], "beside": from.join("top"), "kind": "zip", "roots": [from] }), &idle()).unwrap();
        let bytes = fs::read(made["path"].as_str().unwrap()).unwrap();
        let (port, _) = site(vec![answer("200 OK", "", &bytes)]);
        let sha: &str = Box::leak(hex(Sha256::digest(&bytes)).into_boxed_str());
        let pack = pack(vec![Source::Whole { url: at(port), size: bytes.len() as u64, sha }]);
        fetch(&home, &[&pack], &idle(), &mut |_| ()).unwrap();
        assert_eq!(fs::read(home.join("try-2/one.bin")).unwrap(), TEXT);
        assert_eq!(fs::read_dir(&home).unwrap().count(), 2, "只留锁和这一包");
    }

    #[test]
    fn stops_while_waiting_for_another() {
        let (_keep, home) = scratch("models-turn");
        let _first = alone(&home, &idle()).unwrap();
        let work = idle();
        work.stop();
        assert!(alone(&home, &work).is_err());
    }
}
