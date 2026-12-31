//! 搜各个浏览器的书签和历史，每个用户配置都看。数据库先抄一份再读，不碰浏览器正在用的。
//! 全部的留在这里，工具只拿得到搜到的那些。

#[cfg_attr(windows, path = "browser/places_win.rs")]
#[cfg_attr(not(windows), path = "browser/places.rs")]
mod places;

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::ErrorKind::PermissionDenied,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    thread,
    time::{Duration, Instant, SystemTime},
};

use pinyin::ToPinyin;
use rusqlite::{Connection, types::ValueRef};
use serde_json::{Value, json};
use tool::pictures;

use crate::{Done, Trouble, Work};

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    #[cfg_attr(windows, allow(dead_code))]
    Safari,
    Chromium,
    Firefox,
}
struct Browser {
    name: &'static str,
    /// Mac 上是应用的编号，Windows 上是程序装在哪。
    app: &'static str,
    folder: PathBuf,
    kind: Kind,
}
/// 一个浏览器的一份用户配置。
struct Source {
    name: &'static str,
    kind: Kind,
    place: PathBuf,
}
/// 名字、网址、文件夹或最近看的时间（毫秒）。
type Row = [String; 3];
struct Page {
    title: String,
    url: String,
    site: String,
    folder: String,
    /// 历史才有。
    at: i64,
    browser: &'static str,
    /// 全拼和首字母，各占一行。
    pinyin: String,
}

/// 每份历史最多看最近这么多条。
const RECENT: usize = 5000;
/// 一次最多给工具几条。
const MOST: u64 = 300;
/// 这么久没人搜，就不留着了。
const KEPT: Duration = Duration::from_secs(120);

type Stamp = Vec<(PathBuf, Option<SystemTime>, u64)>;
struct Shelf {
    /// 读的时候那几个文件是什么样，变了就重新读。
    stamp: Stamp,
    pages: Vec<Page>,
    failed: Vec<(&'static str, String)>,
    used: Instant,
}
/// 书签和历史各一份，打一个字搜一次，不用每次都读。
static SHELVES: [Mutex<Option<Shelf>>; 2] = [const { Mutex::new(None) }; 2];
fn shelf(history: bool) -> MutexGuard<'static, Option<Shelf>> {
    SHELVES[usize::from(history)].lock().unwrap_or_else(|error| error.into_inner())
}

/// 有书签或历史的用户配置文件夹。
fn profiles(browser: &Browser) -> Vec<PathBuf> {
    let mark: &[&str] = match browser.kind {
        // Safari 的文件夹没有权限时，连里面有什么都看不到
        Kind::Safari => return vec![browser.folder.clone()],
        Kind::Firefox => &["places.sqlite"],
        Kind::Chromium => &["Bookmarks", "History"],
    };
    let inside = fs::read_dir(&browser.folder).into_iter().flatten().flatten().map(|one| one.path());
    [browser.folder.clone()].into_iter().chain(inside).filter(|place| mark.iter().any(|name| place.join(name).exists())).collect()
}
fn sources() -> Vec<Source> {
    let installed = places::browsers().into_iter().filter(|one| places::app(one).is_some());
    installed.flat_map(|one| profiles(&one).into_iter().map(move |place| Source { name: one.name, kind: one.kind, place })).collect()
}
fn file(kind: Kind, history: bool) -> &'static str {
    match (kind, history) {
        (Kind::Safari, false) => "Bookmarks.plist",
        (Kind::Safari, true) => "History.db",
        (Kind::Firefox, _) => "places.sqlite",
        (Kind::Chromium, false) => "Bookmarks",
        (Kind::Chromium, true) => "History",
    }
}
fn stamp(sources: &[Source], history: bool) -> Stamp {
    let files = sources.iter().flat_map(|one| ["", "-wal"].map(|end| one.place.join(format!("{}{end}", file(one.kind, history)))));
    files.map(|path| {
        let about = path.metadata().ok();
        (path, about.as_ref().and_then(|about| about.modified().ok()), about.map_or(0, |about| about.len()))
    }).collect()
}

/// 读数据库。抄到 `desk` 里，连同还没并进去的部分。
fn rows(path: &Path, sql: &str, desk: &Path) -> Result<Vec<Row>, Trouble> {
    let copy = desk.join("reading");
    // 上次读到一半断了的，先收走
    _ = fs::remove_dir_all(&copy);
    fs::create_dir_all(&copy)?;
    #[cfg(unix)]
    fs::set_permissions(&copy, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    let found = (|| {
        fs::copy(path, copy.join("db"))?;
        let mut more = path.as_os_str().to_owned();
        more.push("-wal");
        _ = fs::copy(more, copy.join("db-wal"));
        let broken = |error: rusqlite::Error| Trouble(format!("failed:{error}"));
        let db = Connection::open(copy.join("db")).map_err(broken)?;
        let mut ask = db.prepare(sql).map_err(broken)?;
        let text = |value: ValueRef| match value {
            ValueRef::Null => String::new(),
            ValueRef::Integer(n) => n.to_string(),
            ValueRef::Real(n) => n.to_string(),
            ValueRef::Text(bytes) | ValueRef::Blob(bytes) => String::from_utf8_lossy(bytes).into_owned(),
        };
        // 读到坏的地方就停，前面的照样给
        let found = ask.query_map([], |row| Ok([text(row.get_ref(0)?), text(row.get_ref(1)?), text(row.get_ref(2)?)])).map_err(broken)?.map_while(rusqlite::Result::ok).collect();
        Ok(found)
    })();
    _ = fs::remove_dir_all(&copy);
    found
}
fn chromium(data: &[u8]) -> Result<Vec<Row>, Trouble> {
    fn walk(node: &Value, folder: &[&str], found: &mut Vec<Row>) {
        if node["type"] == "url" && let Some(url) = node["url"].as_str() {
            found.push([node["name"].as_str().unwrap_or("").into(), url.into(), folder.join(" / ")]);
        }
        for child in node["children"].as_array().into_iter().flatten() {
            let name = (child["type"] == "folder").then(|| child["name"].as_str().unwrap_or(""));
            walk(child, &folder.iter().copied().chain(name).collect::<Vec<_>>(), found);
        }
    }
    let (whole, mut found): (Value, _) = (serde_json::from_slice(data)?, vec![]);
    ["bookmark_bar", "other", "synced"].iter().for_each(|root| walk(&whole["roots"][root], &[], &mut found));
    Ok(found)
}
fn safari(data: &[u8]) -> Result<Vec<Row>, Trouble> {
    fn walk(node: &plist::Dictionary, folder: &[&str], found: &mut Vec<Row>) {
        let text = |node: &plist::Dictionary, key: &str| node.get(key).and_then(plist::Value::as_string).map(str::to_owned);
        if let Some(url) = text(node, "URLString") {
            let title = node.get("URIDictionary").and_then(plist::Value::as_dictionary).and_then(|about| text(about, "title"));
            found.push([title.unwrap_or_default(), url, folder.join(" / ")]);
        }
        for child in node.get("Children").and_then(plist::Value::as_array).into_iter().flatten().filter_map(plist::Value::as_dictionary) {
            let title = child.get("Title").and_then(plist::Value::as_string).filter(|title| !["BookmarksBar", "BookmarksMenu", "com.apple.ReadingList"].contains(title));
            walk(child, &folder.iter().copied().chain(title).collect::<Vec<_>>(), found);
        }
    }
    let root: plist::Value = plist::from_bytes(data).map_err(|error| Trouble(format!("failed:{error}")))?;
    let mut found = vec![];
    if let Some(root) = root.as_dictionary() {
        walk(root, &[], &mut found);
    }
    Ok(found)
}
fn read(kind: Kind, place: &Path, history: bool, desk: &Path) -> Result<Vec<Row>, Trouble> {
    let path = place.join(file(kind, history));
    // 先打开看看：没有就是还没存过，不让看的要说清
    if let Err(error) = fs::File::open(&path) {
        return match error.kind() {
            std::io::ErrorKind::NotFound => Ok(vec![]),
            PermissionDenied => Err(Trouble("system:disk".into())),
            _ => Err(error.into()),
        };
    }
    let sql = match (kind, history) {
        (Kind::Safari, false) => return safari(&fs::read(path)?),
        (Kind::Chromium, false) => return chromium(&fs::read(path)?),
        (Kind::Safari, true) => format!("SELECT coalesce(v.title,''), i.url, CAST((max(v.visit_time) + 978307200) * 1000 AS INTEGER) FROM history_visits v JOIN history_items i ON i.id = v.history_item GROUP BY i.id ORDER BY 3 DESC LIMIT {RECENT}"),
        (Kind::Firefox, false) => "SELECT coalesce(b.title, p.title, ''), p.url, coalesce(f.title, '') FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk LEFT JOIN moz_bookmarks f ON f.id = b.parent WHERE b.type = 1 AND p.url NOT LIKE 'place:%'".into(),
        (Kind::Firefox, true) => format!("SELECT coalesce(title, ''), url, last_visit_date / 1000 FROM moz_places WHERE last_visit_date IS NOT NULL ORDER BY last_visit_date DESC LIMIT {RECENT}"),
        (Kind::Chromium, true) => format!("SELECT title, url, last_visit_time / 1000 - 11644473600000 FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT {RECENT}"),
    };
    rows(&path, &sql, desk)
}

fn site(url: &str) -> String {
    let Some((_, rest)) = url.split_once("://") else { return String::new() };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let host = host.rsplit('@').next().unwrap_or_default().split(':').next().unwrap_or_default();
    host.strip_prefix("www.").unwrap_or(host).to_lowercase()
}
/// 没有中文就是空的，因为原文已经能搜。
fn spell(text: &str) -> String {
    let (mut full, mut first, mut chinese) = (String::new(), String::new(), false);
    for c in text.chars().take(200) {
        if let Some(sound) = c.to_pinyin() {
            chinese = true;
            full.push_str(sound.plain());
            first.push_str(sound.first_letter());
        } else if c.is_alphanumeric() {
            full.extend(c.to_lowercase());
            first.extend(c.to_lowercase());
        }
    }
    if chinese { format!("{full}\n{first}") } else { String::new() }
}
/// 同一个网址只留一条：书签留有名字的，历史留最近的。
fn unique(all: Vec<(&'static str, Row)>, history: bool) -> Vec<Page> {
    let (mut kept, mut places): (Vec<Page>, HashMap<String, usize>) = (vec![], HashMap::new());
    for (browser, [title, url, more]) in all {
        let at = if history { more.parse().unwrap_or(0) } else { 0 };
        let old = places.get(&url).copied();
        if old.is_some_and(|n| at <= kept[n].at && (!kept[n].title.is_empty() || title.is_empty())) {
            continue;
        }
        let page = Page { site: site(&url), pinyin: spell(&title), folder: if history { String::new() } else { more }, title, url, at, browser };
        match old {
            Some(n) => kept[n] = page,
            None => {
                places.insert(page.url.clone(), kept.len());
                kept.push(page);
            }
        }
    }
    kept.sort_by_key(|page| std::cmp::Reverse(page.at));
    kept
}
/// 每个词都要对上；名字开头对上的靠前，其余保持原来的顺序。
fn matching<'a>(all: &'a [Page], words: &str) -> Vec<&'a Page> {
    let words: Vec<String> = words.to_lowercase().split_whitespace().map(str::to_owned).collect();
    let mut hits: Vec<(u32, &Page)> = all.iter().filter_map(|page| {
        let title = page.title.to_lowercase();
        let (url, folder) = (page.url.to_lowercase(), page.folder.to_lowercase());
        let mut sum = 0;
        for word in &words {
            sum += if title.starts_with(word) { 4 } else if title.contains(word) { 3 } else if page.site.contains(word) { 2 } else if url.contains(word) || folder.contains(word) || page.pinyin.contains(word) { 1 } else { return None };
        }
        Some((sum, page))
    }).collect();
    hits.sort_by_key(|hit| std::cmp::Reverse(hit.0));
    hits.into_iter().map(|hit| hit.1).collect()
}

fn load(sources: &[Source], history: bool, desk: &Path) -> Shelf {
    let stamp = stamp(sources, history);
    let (mut all, mut failed) = (vec![], vec![]);
    for one in sources {
        match read(one.kind, &one.place, history, desk) {
            Ok(found) => all.extend(found.into_iter().map(|row| (one.name, row))),
            // 读不到的单独列出来，不当成没有
            Err(trouble) => failed.push((one.name, trouble.0)),
        }
    }
    Shelf { stamp, pages: unique(all, history), failed, used: Instant::now() }
}
/// 一阵子没人搜就扔掉。
fn forget_later(history: bool) {
    thread::spawn(move || loop {
        thread::sleep(KEPT / 4);
        let mut now = shelf(history);
        if now.as_ref().is_none_or(|one| one.used.elapsed() > KEPT) {
            *now = None;
            return;
        }
    });
}
/// `{words, limit?, icons?}`。没写要搜什么，就给最前面的一些。
pub fn search(data: &Value, history: bool, work: &Work) -> Done {
    let desk = PathBuf::from(data["home"].as_str().unwrap_or_default());
    let sources = sources();
    let mut now = shelf(history);
    // 等前一次读完的时候，用户又打了字
    if work.stopped() {
        return Err(Trouble("failed:stopped".into()));
    }
    if now.as_ref().is_none_or(|one| one.stamp != stamp(&sources, history)) {
        if now.is_none() {
            forget_later(history);
        }
        *now = Some(load(&sources, history, &desk));
    }
    let Some(shelf) = now.as_mut() else { return Err(Trouble("failed:broken".into())) };
    shelf.used = Instant::now();
    let mut out = answer(shelf, data);
    drop(now);
    if data["icons"] == true {
        out["icons"] = json!(icons(&sources));
    }
    Ok(out)
}
fn answer(shelf: &Shelf, data: &Value) -> Value {
    let limit = data["limit"].as_u64().unwrap_or(MOST).min(MOST) as usize;
    let pages: Vec<Value> = matching(&shelf.pages, data["words"].as_str().unwrap_or_default()).into_iter().take(limit)
        .map(|page| json!({ "title": page.title, "url": page.url, "site": page.site, "folder": page.folder, "at": page.at, "browser": page.browser })).collect();
    json!({ "pages": pages, "total": shelf.pages.len(), "failed": shelf.failed.iter().map(|(browser, why)| json!({ "browser": browser, "why": why })).collect::<Vec<_>>() })
}
fn icons(sources: &[Source]) -> BTreeMap<&'static str, String> {
    let shown = places::browsers().into_iter().filter(|one| sources.iter().any(|source| source.name == one.name));
    shown.filter_map(|one| Some((one.name, pictures::icons(&[&places::app(&one)?], 32).remove(0)?))).collect()
}

/// 用默认的浏览器只开网页；`chrome://` 这些别的开头，只交给用户说的那个浏览器，免得打开了别的应用。
fn openable(url: &str, named: bool) -> bool {
    let Some((start, rest)) = url.split_once(':') else { return false };
    let plain = start.starts_with(|c: char| c.is_ascii_alphabetic()) && start.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c));
    plain && (named || matches!(start.to_ascii_lowercase().as_str(), "http" | "https") && rest.starts_with("//"))
}
/// `{url, browser?}`。说的浏览器没装，就用默认的。
pub fn open(data: &Value) -> Done {
    let url = data["url"].as_str().unwrap_or_default();
    let app = places::browsers().into_iter().find(|one| data["browser"] == one.name).and_then(|one| places::app(&one));
    if !openable(url, app.is_some()) {
        return Err(Trouble("failed:link".into()));
    }
    places::open(url, app.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::scratch;

    fn row(title: &str, url: &str, more: &str) -> Row {
        [title.into(), url.into(), more.into()]
    }
    #[test]
    fn reads_chromium() {
        let (_keep, base) = scratch("browser-chromium");
        let folder = |name: &str, children: Value| json!({ "type": "folder", "name": name, "children": children });
        let link = json!({ "type": "url", "name": "甲", "url": "https://a.test/" });
        fs::write(base.join("Bookmarks"), json!({ "roots": { "bookmark_bar": folder("书签栏", json!([link, folder("外", json!([folder("里", json!([link]))]))])), "sync_transaction_version": "1" } }).to_string()).unwrap();
        assert_eq!(read(Kind::Chromium, &base, false, &base).unwrap(), [row("甲", "https://a.test/", ""), row("甲", "https://a.test/", "外 / 里")]);
        assert_eq!(read(Kind::Chromium, &base, true, &base).unwrap(), Vec::<Row>::new());
        let browser = Browser { name: "x", app: "", folder: base.parent().unwrap().into(), kind: Kind::Chromium };
        assert!(profiles(&browser).contains(&base));
        fs::write(base.join("Bookmarks"), "{").unwrap();
        assert!(read(Kind::Chromium, &base, false, &base).is_err());
    }
    /// 浏览器开着时，新的记录还在 `-wal` 里。
    #[test]
    fn reads_history_not_yet_merged_and_leaves_no_copy() {
        let (_keep, base) = scratch("browser-history");
        let db = Connection::open(base.join("History")).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE urls (title, url, last_visit_time INTEGER, hidden INTEGER); INSERT INTO urls VALUES ('旧', 'https://a.test/', 13300000000000000, 0), (NULL, 'https://b.test/', 13300000001000000, 0), ('藏', 'https://c.test/', 1, 1);").unwrap();
        assert_eq!(read(Kind::Chromium, &base, true, &base).unwrap(), [row("", "https://b.test/", "1655526401000"), row("旧", "https://a.test/", "1655526400000")]);
        assert!(!base.join("reading").exists());
        // 又看了一页，就要重新读
        let source = [Source { name: "x", kind: Kind::Chromium, place: base.clone() }];
        let before = stamp(&source, true);
        assert!(before == stamp(&source, true));
        db.execute("INSERT INTO urls VALUES ('新', 'https://d.test/', 13300000002000000, 0)", []).unwrap();
        assert!(before != stamp(&source, true));
    }
    #[test]
    fn reads_safari_and_firefox() {
        let (_keep, base) = scratch("browser-safari");
        fs::write(base.join("Bookmarks.plist"), r#"<plist version="1.0"><dict><key>Children</key><array><dict><key>Title</key><string>BookmarksBar</string><key>Children</key><array><dict><key>Title</key><string>外</string><key>Children</key><array><dict><key>URLString</key><string>https://a.test/</string><key>URIDictionary</key><dict><key>title</key><string>甲</string></dict></dict></array></dict></array></dict></array></dict></plist>"#).unwrap();
        assert_eq!(read(Kind::Safari, &base, false, &base).unwrap(), [row("甲", "https://a.test/", "外")]);
        let db = Connection::open(base.join("History.db")).unwrap();
        db.execute_batch("CREATE TABLE history_items (id, url); CREATE TABLE history_visits (history_item, title, visit_time REAL); INSERT INTO history_items VALUES (1, 'https://a.test/'); INSERT INTO history_visits VALUES (1, '旧', 1.0), (1, '新', 2.0);").unwrap();
        assert_eq!(read(Kind::Safari, &base, true, &base).unwrap(), [row("新", "https://a.test/", "978307202000")]);
        let db = Connection::open(base.join("places.sqlite")).unwrap();
        db.execute_batch("CREATE TABLE moz_places (id, title, url, last_visit_date INTEGER); CREATE TABLE moz_bookmarks (id, type, fk, parent, title); INSERT INTO moz_places VALUES (1, '页', 'https://a.test/', 1700000000000000), (2, '', 'place:x', NULL); INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, '夹'), (2, 1, 1, 1, NULL), (3, 1, 2, 1, '不要');").unwrap();
        assert_eq!(read(Kind::Firefox, &base, false, &base).unwrap(), [row("页", "https://a.test/", "夹")]);
        assert_eq!(read(Kind::Firefox, &base, true, &base).unwrap(), [row("页", "https://a.test/", "1700000000000")]);
    }
    #[cfg(unix)]
    #[test]
    fn one_locked_browser_does_not_hide_the_others() {
        use std::os::unix::fs::PermissionsExt;
        let (_keep, base) = scratch("browser-locked");
        fs::create_dir_all(base.join("s")).unwrap();
        fs::create_dir_all(base.join("c")).unwrap();
        fs::write(base.join("s/Bookmarks.plist"), "x").unwrap();
        fs::set_permissions(base.join("s/Bookmarks.plist"), fs::Permissions::from_mode(0)).unwrap();
        fs::write(base.join("c/Bookmarks"), r#"{"roots":{"other":{"type":"url","name":"甲","url":"https://a.test/"}}}"#).unwrap();
        let shelf = load(&[Source { name: "Safari", kind: Kind::Safari, place: base.join("s") }, Source { name: "Chrome", kind: Kind::Chromium, place: base.join("c") }], false, &base);
        let said = answer(&shelf, &json!({ "words": "jia" }));
        assert_eq!(said["failed"], json!([{ "browser": "Safari", "why": "system:disk" }]));
        assert_eq!((&said["pages"][0]["url"], &said["pages"][0]["browser"], &said["total"]), (&json!("https://a.test/"), &json!("Chrome"), &json!(1)));
    }
    #[test]
    fn one_page_per_link() {
        let pages = unique(vec![("Chrome", row("", "https://a.com/", "1")), ("Safari", row("甲", "https://a.com/", "5")), ("Edge", row("乙", "https://u:p@www.B.com:80/x", "9"))], true);
        assert_eq!(pages.iter().map(|page| (&*page.title, page.at, &*page.site, page.browser)).collect::<Vec<_>>(), [("乙", 9, "b.com", "Edge"), ("甲", 5, "a.com", "Safari")]);
    }
    #[test]
    fn every_word_counts_and_names_come_first() {
        let all = unique(vec![("a", row("网址大全", "https://x.com/github", "")), ("a", row("GitHub", "https://github.com", "开发")), ("a", row("文档 GitHub", "https://docs.x.com", ""))], false);
        let names = |words: &str| matching(&all, words).iter().map(|page| page.title.clone()).collect::<Vec<_>>();
        assert_eq!(names("github"), ["GitHub", "文档 GitHub", "网址大全"]);
        assert_eq!(names("github 开发"), ["GitHub"]);
        assert_eq!(names("wzdq"), ["网址大全"]);
        assert_eq!(names("wangzhi"), ["网址大全"]);
        assert_eq!(names("").len(), 3);
        assert!(names("没有").is_empty());
        let shelf = Shelf { stamp: vec![], pages: all, failed: vec![], used: Instant::now() };
        assert_eq!(answer(&shelf, &json!({ "words": "", "limit": 2 }))["pages"].as_array().unwrap().len(), 2);
    }
    #[test]
    fn refuses_what_is_not_a_link() {
        for bad in ["-a", "/etc/hosts", "", "a b:c"] {
            assert!(!openable(bad, true) && !openable(bad, false), "{bad}");
        }
        assert!(openable("https://a.test", false) && openable("chrome://settings", true));
        for other in ["chrome://settings", "file:///Applications/x.app", "ssh://a", "http:x"] {
            assert!(!openable(other, false), "{other}");
        }
    }
}
