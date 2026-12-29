//! 各个浏览器的书签和历史，每个用户配置都看。数据库先复制一份再读，不碰浏览器正在用的。

#[cfg_attr(windows, path = "places_win.rs")]
mod places;

use std::{collections::BTreeMap, env, fs, path::{Path, PathBuf}};

use rusqlite::{Connection, types::ValueRef};
use serde_json::{Value, json};
use tool::{Problem, Result, once, pictures, temporary};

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
/// 名字、网址、文件夹或最近看的时间（毫秒）。
type Page = [String; 3];
const RECENT: usize = 5000;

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
/// 读数据库。复制到临时文件夹，连同还没并进去的部分。
fn rows(path: &Path, sql: &str) -> Result<Vec<Page>> {
    let copy = temporary(&env::temp_dir().join("bookmarks"));
    fs::create_dir(&copy)?;
    let found = (|| {
        fs::copy(path, copy.join("db"))?;
        let mut more = path.as_os_str().to_owned();
        more.push("-wal");
        let _ = fs::copy(more, copy.join("db-wal"));
        let broken = |error: rusqlite::Error| Problem(error.to_string());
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
    let _ = fs::remove_dir_all(&copy); // 只删自己的，别的线程可能也在读
    found
}
fn chromium(place: &Path) -> Result<Vec<Page>> {
    fn walk(node: &Value, folder: &[&str], found: &mut Vec<Page>) {
        if node["type"] == "url" && let Some(url) = node["url"].as_str() {
            found.push([node["name"].as_str().unwrap_or("").into(), url.into(), folder.join(" / ")]);
        }
        for child in node["children"].as_array().into_iter().flatten() {
            let name = (child["type"] == "folder").then(|| child["name"].as_str().unwrap_or(""));
            walk(child, &folder.iter().copied().chain(name).collect::<Vec<_>>(), found);
        }
    }
    let Ok(data) = fs::read(place.join("Bookmarks")) else { return Ok(vec![]) };
    let (whole, mut found): (Value, _) = (serde_json::from_slice(&data)?, vec![]);
    ["bookmark_bar", "other", "synced"].iter().for_each(|root| walk(&whole["roots"][root], &[], &mut found));
    Ok(found)
}
fn safari(place: &Path) -> Result<Vec<Page>> {
    fn walk(node: &plist::Dictionary, folder: &[&str], found: &mut Vec<Page>) {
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
    let root = plist::Value::from_file(place.join("Bookmarks.plist")).map_err(|error| Problem(error.to_string()))?;
    let mut found = vec![];
    if let Some(root) = root.as_dictionary() {
        walk(root, &[], &mut found);
    }
    Ok(found)
}
fn read(kind: Kind, place: &Path, history: bool) -> Result<Vec<Page>> {
    match (kind, history) {
        (Kind::Safari, false) => safari(place),
        (Kind::Safari, true) => rows(&place.join("History.db"), &format!("SELECT coalesce(v.title,''), i.url, CAST((max(v.visit_time) + 978307200) * 1000 AS INTEGER) FROM history_visits v JOIN history_items i ON i.id = v.history_item GROUP BY i.id ORDER BY 3 DESC LIMIT {RECENT}")),
        (Kind::Firefox, false) => rows(&place.join("places.sqlite"), "SELECT coalesce(b.title, p.title, ''), p.url, coalesce(f.title, '') FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk LEFT JOIN moz_bookmarks f ON f.id = b.parent WHERE b.type = 1 AND p.url NOT LIKE 'place:%'"),
        (Kind::Firefox, true) => rows(&place.join("places.sqlite"), &format!("SELECT coalesce(title, ''), url, last_visit_date / 1000 FROM moz_places WHERE last_visit_date IS NOT NULL ORDER BY last_visit_date DESC LIMIT {RECENT}")),
        (Kind::Chromium, false) => chromium(place),
        (Kind::Chromium, true) if !place.join("History").exists() => Ok(vec![]),
        (Kind::Chromium, true) => rows(&place.join("History"), &format!("SELECT title, url, last_visit_time / 1000 - 11644473600000 FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT {RECENT}")),
    }
}
/// 读不到的浏览器单独列出来，不当成没有书签。
fn everything(history: bool) -> Value {
    let (mut pages, mut failed, mut icons) = (vec![], vec![], BTreeMap::new());
    for browser in places::browsers() {
        let Some(app) = places::app(&browser) else { continue };
        for place in profiles(&browser) {
            match read(browser.kind, &place, history) {
                Ok(found) => {
                    pages.extend(found.into_iter().map(|[title, url, more]| [title, url, more, browser.name.into()]));
                    if !icons.contains_key(browser.name) && let Some(icon) = pictures::icons(&[&app], 32).remove(0) {
                        icons.insert(browser.name, icon);
                    }
                }
                Err(problem) => {
                    let denied = browser.kind == Kind::Safari && fs::File::open(place.join("Bookmarks.plist")).is_err();
                    failed.push([browser.name.into(), if denied { "permission".into() } else { problem.0 }]);
                }
            }
        }
    }
    json!({ "pages": pages, "failed": failed, "icons": icons })
}
/// 用某个浏览器打开；没说用哪个，或者那个没装，就用默认的。
fn open(args: &[String]) -> Result<Value> {
    let url = args.first().map_or("", String::as_str);
    // 没有 `xx:` 开头的会被当成文件或者选项
    if !url.split_once(':').is_some_and(|(start, _)| start.starts_with(|c: char| c.is_ascii_alphabetic()) && start.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))) {
        return Err(Problem::new("这个网址打不开", "This link can’t be opened"));
    }
    let app = places::browsers().into_iter().find(|one| Some(one.name) == args.get(1).map(String::as_str)).and_then(|one| places::app(&one));
    places::open(url, app.as_deref())
}
fn main() {
    once(&[
        ("bookmarks", |_| Ok(everything(false))),
        ("history", |_| Ok(everything(true))),
        ("open", open),
        ("allow", |_| places::allow()),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use tool::Scratch;

    fn page(title: &str, url: &str, more: &str) -> Page {
        [title.into(), url.into(), more.into()]
    }
    #[test]
    fn reads_chromium() {
        let place = Scratch::new("bookmarks-chromium");
        let folder = |name: &str, children: Value| json!({ "type": "folder", "name": name, "children": children });
        let link = json!({ "type": "url", "name": "甲", "url": "https://a.test/" });
        fs::write(place.0.join("Bookmarks"), json!({ "roots": { "bookmark_bar": folder("书签栏", json!([link, folder("外", json!([folder("里", json!([link]))]))])), "sync_transaction_version": "1" } }).to_string()).unwrap();
        assert_eq!(read(Kind::Chromium, &place.0, false).unwrap(), [page("甲", "https://a.test/", ""), page("甲", "https://a.test/", "外 / 里")]);
        assert_eq!(read(Kind::Chromium, &place.0, true).unwrap(), Vec::<Page>::new());
        let browser = Browser { name: "x", app: "", folder: place.0.parent().unwrap().into(), kind: Kind::Chromium };
        assert!(profiles(&browser).contains(&place.0));
        fs::write(place.0.join("Bookmarks"), "{").unwrap();
        assert!(read(Kind::Chromium, &place.0, false).is_err());
    }
    /// 浏览器开着时，新的记录还在 `-wal` 里。
    #[test]
    fn reads_history_not_yet_merged() {
        let place = Scratch::new("bookmarks-history");
        let db = Connection::open(place.0.join("History")).unwrap();
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE urls (title, url, last_visit_time INTEGER, hidden INTEGER); INSERT INTO urls VALUES ('旧', 'https://a.test/', 13300000000000000, 0), (NULL, 'https://b.test/', 13300000001000000, 0), ('藏', 'https://c.test/', 1, 1);").unwrap();
        assert_eq!(read(Kind::Chromium, &place.0, true).unwrap(), [page("", "https://b.test/", "1655526401000"), page("旧", "https://a.test/", "1655526400000")]);
    }
    #[test]
    fn reads_safari_and_firefox() {
        let place = Scratch::new("bookmarks-safari");
        fs::write(place.0.join("Bookmarks.plist"), r#"<plist version="1.0"><dict><key>Children</key><array><dict><key>Title</key><string>BookmarksBar</string><key>Children</key><array><dict><key>Title</key><string>外</string><key>Children</key><array><dict><key>URLString</key><string>https://a.test/</string><key>URIDictionary</key><dict><key>title</key><string>甲</string></dict></dict></array></dict></array></dict></array></dict></plist>"#).unwrap();
        assert_eq!(read(Kind::Safari, &place.0, false).unwrap(), [page("甲", "https://a.test/", "外")]);
        let db = Connection::open(place.0.join("places.sqlite")).unwrap();
        db.execute_batch("CREATE TABLE moz_places (id, title, url, last_visit_date INTEGER); CREATE TABLE moz_bookmarks (id, type, fk, parent, title); INSERT INTO moz_places VALUES (1, '页', 'https://a.test/', 1700000000000000), (2, '', 'place:x', NULL); INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, '夹'), (2, 1, 1, 1, NULL), (3, 1, 2, 1, '不要');").unwrap();
        assert_eq!(read(Kind::Firefox, &place.0, false).unwrap(), [page("页", "https://a.test/", "夹")]);
        assert_eq!(read(Kind::Firefox, &place.0, true).unwrap(), [page("页", "https://a.test/", "1700000000000")]);
    }
    #[test]
    fn refuses_what_is_not_a_link() {
        assert!(["-a", "/etc/hosts", "", "a b:c"].iter().all(|one| open(&[(*one).into()]).is_err()));
    }
}
