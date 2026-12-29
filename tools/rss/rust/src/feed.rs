//! 读订阅源：RSS、Atom、JSON Feed。

use std::sync::LazyLock;

use chrono::{DateTime, NaiveDate, NaiveDateTime, TimeZone, Utc};
use encoding_rs::Encoding;
use regex::bytes::Regex;
use roxmltree::{Document, Node, ParsingOptions};
use serde_json::Value;
use tool::net::reqwest::Url;

use crate::page::{article, plain};

#[derive(Debug, PartialEq)]
pub struct Post {
    pub id: String,
    pub title: String,
    pub link: String,
    pub body: String,
    pub at: i64,
}
#[derive(Debug, PartialEq)]
pub struct Feed {
    pub title: String,
    pub site: String,
    pub posts: Vec<Post>,
}

/// 日期变成毫秒，看不懂就是 0。
fn when(text: &str) -> i64 {
    let text = text.trim();
    // 有的写 `GMT`、`EST`，有的不写星期
    let full = DateTime::parse_from_rfc2822(text).or_else(|_| DateTime::parse_from_rfc3339(text)).map(|at| at.to_utc()).ok();
    let loose = || {
        let whole = ["%a, %d %b %Y %H:%M:%S %z", "%d %b %Y %H:%M:%S %z", "%Y-%m-%dT%H:%M:%S%.f%z", "%Y-%m-%d %H:%M:%S %z"].iter().find_map(|form| DateTime::parse_from_str(text, form).ok()).map(|at| at.to_utc());
        // 没写时区的，当作本地时间
        let local = |at: NaiveDateTime| chrono::Local.from_local_datetime(&at).earliest().map(|at| at.to_utc());
        whole.or_else(|| ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%d %H:%M:%S"].iter().find_map(|form| NaiveDateTime::parse_from_str(text, form).ok()).or_else(|| NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()?.and_hms_opt(0, 0, 0)).and_then(local))
    };
    full.or_else(loose).map_or(0, |at: DateTime<Utc>| at.timestamp_millis())
}
/// 字节变成字：先看服务器怎么说，再看内容自己怎么说。
pub fn decode(data: &[u8], said: Option<&str>) -> String {
    static NAMED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i-u)(?:charset|encoding)\s*=\s*["']?\s*([A-Za-z0-9_:-]+)"#).unwrap());
    let own = || NAMED.captures(&data[..data.len().min(2048)]).and_then(|found| Encoding::for_label(found.get(1)?.as_bytes()));
    let kind = said.and_then(|name| Encoding::for_label(name.trim_matches('"').as_bytes())).or_else(own).unwrap_or(encoding_rs::UTF_8);
    // 说是别的编码、其实是 UTF-8 的不少
    std::str::from_utf8(data).map_or_else(|_| kind.decode(data).0.into_owned(), |text| text.trim_start_matches('\u{feff}').into())
}
fn kids<'a, 'b>(node: Node<'a, 'b>, name: &'static str) -> impl Iterator<Item = Node<'a, 'b>> {
    node.children().filter(move |kid| kid.tag_name().name() == name)
}
pub fn text_of(node: Node) -> String {
    node.descendants().filter(Node::is_text).filter_map(|one| one.text()).collect()
}
fn text(node: Node, names: &[&'static str]) -> String {
    names.iter().find_map(|name| kids(node, name).map(text_of).find(|text| !text.is_empty())).map_or_else(String::new, |text| text.trim().into())
}
fn link(node: Node, base: &Url) -> String {
    let good = |one: &Node| matches!(one.attribute("rel").unwrap_or(""), "" | "alternate") && one.attribute("href").is_some_and(|to| !to.is_empty());
    let to = kids(node, "link").find(good).and_then(|one| one.attribute("href")).map(str::to_owned).or_else(|| kids(node, "link").map(text_of).find(|text| !text.is_empty()));
    to.and_then(|to| base.join(to.trim()).ok()).map_or_else(String::new, String::from)
}
pub fn xml(text: &str) -> Option<Document<'_>> {
    // 外面的实体一律不读；里面的它自己有上限，不会撑爆
    Document::parse_with_options(text.trim_start(), ParsingOptions { allow_dtd: true, ..ParsingOptions::default() }).ok()
}
fn from_json(data: &Value) -> Option<Feed> {
    let get = |from: &Value, names: &[&str]| names.iter().find_map(|name| from[*name].as_str()).unwrap_or("").to_owned();
    let posts = data["items"].as_array()?.iter().map(|one| {
        let link = get(one, &["url", "external_url"]);
        let id = match &one["id"] {
            Value::String(id) => id.clone(),
            Value::Null => link.clone(),
            other => other.to_string(),
        };
        Post { id, title: get(one, &["title"]), body: article(&get(one, &["content_html", "content_text", "summary"]), Url::parse(&link).ok().as_ref()), at: when(&get(one, &["date_published"])), link }
    });
    Some(Feed { posts: posts.collect(), title: get(data, &["title"]), site: get(data, &["home_page_url"]) })
}
pub fn parse(source: &str, base: &Url) -> Option<Feed> {
    if let Ok(data) = serde_json::from_str::<Value>(source) {
        return from_json(&data);
    }
    let doc = xml(source)?;
    let root = doc.root_element();
    if !matches!(root.tag_name().name(), "rss" | "feed" | "RDF") {
        return None;
    }
    let atom = root.tag_name().name() == "feed";
    let channel = if atom { root } else { kids(root, "channel").next().unwrap_or(root) };
    let nodes: Vec<Node> = if atom { kids(root, "entry").collect() } else { kids(channel, "item").chain(kids(root, "item").filter(|_| channel != root)).collect() };
    let posts = nodes.into_iter().map(|node| {
        let to = link(node, base);
        let content = ["encoded", "content", "description", "summary"].iter().find_map(|name| kids(node, name).next());
        // Atom 的 xhtml 正文直接写在里面，不是文字
        let html = content.map_or_else(String::new, |one| if one.attribute("type") == Some("xhtml") { one.children().map(|kid| &doc.input_text()[kid.range()]).collect() } else { text_of(one) });
        let id = text(node, &["guid", "id"]);
        Post { id: if id.is_empty() { to.clone() } else { id }, title: plain(&text(node, &["title"])), body: article(&html, Url::parse(&to).ok().as_ref()), at: when(&text(node, &["pubDate", "published", "updated", "date"])), link: to }
    });
    Some(Feed { posts: posts.collect(), title: plain(&text(channel, &["title"])), site: link(channel, base) })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn show(source: &str, at: &str) -> String {
        parse(source, &Url::parse(at).unwrap()).map_or("-".into(), |feed| {
            format!("{}|{}|", feed.title, feed.site) + &feed.posts.iter().map(|one| format!("{}|{}|{}|{}|{}", one.id, one.title, one.link, one.body, one.at)).collect::<String>()
        })
    }
    /// 答案是换写之前那个 Swift 程序给的。
    #[test]
    fn same_as_before() {
        let html = "<div><p>Hello <b>bold</b> and <a href='/x'>link</a> 1*2</p><ul><li>one</li><li>two <code>a_b</code></li></ul><pre>x\n  y</pre><script>bad()</script><img alt='猫'></div>";
        assert_eq!(article(html, Some(&Url::parse("https://a.com").unwrap())), "Hello **bold** and [link](https://a.com/x) 1\\*2\n\n- one\n- two `a_b`\n\n```\nx\n  y\n```\n\n*图：猫*");
        let rss = "<rss version='2.0' xmlns:content='http://purl.org/rss/1.0/modules/content/'><channel><title>T &amp; U</title><link>https://a.com</link><item><title>一</title><link>https://a.com/1</link><guid>g1</guid><pubDate>Fri, 25 Dec 2026 10:00:00 +0800</pubDate><description>short</description><content:encoded><![CDATA[<p>正文</p>]]></content:encoded></item></channel></rss>";
        assert_eq!(show(rss, "https://a.com/f"), "T & U|https://a.com/|g1|一|https://a.com/1|正文|1798164000000");
        let atom = "<feed xmlns='http://www.w3.org/2005/Atom'><title>A</title><link rel='self' href='https://b.com/f'/><link href='https://b.com/'/><entry><title>e</title><id>i</id><link href='/2'/><updated>2026-12-25T10:00:00Z</updated><content type='xhtml'><div xmlns='http://www.w3.org/1999/xhtml'><p>x<em>y</em></p></div></content></entry></feed>";
        assert_eq!(show(atom, "https://b.com/f"), "A|https://b.com/|i|e|https://b.com/2|x*y*|1798192800000");
        assert_eq!(show("<html></html>", "https://b.com"), "-");
        assert_eq!(show(r#"{"title":"J","home_page_url":"https://j.com","items":[{"id":7,"url":"https://j.com/7","title":"t","content_html":"<p>hi</p>","date_published":"2026-12-25T10:00:00+08:00"}]}"#, "https://j.com"), "J|https://j.com|7|t|https://j.com/7|hi|1798164000000");
    }
    #[test]
    fn dates_and_letters() {
        assert_eq!(when("Fri, 25 Dec 2026 02:00:00 GMT"), when("2026-12-25T10:00:00+08:00"));
        assert_eq!(when("25 Dec 2026 02:00:00 +0000"), when("2026-12-25T02:00:00.000Z"));
        assert!(when("2026-12-25") > 0 && when("2026-12-25 10:00:00") > 0 && when("昨天") == 0);
        let gbk = encoding_rs::GBK.encode("<?xml version='1.0' encoding='gb2312'?><rss><channel><title>中文</title></channel></rss>").0;
        assert_eq!(show(&decode(&gbk, None), "https://a.com"), "中文||");
        assert_eq!(decode("好".as_bytes(), Some("iso-8859-1")), "好");
    }
}
