//! 读订阅源：RSS、Atom、JSON Feed。

use chrono::{DateTime, NaiveDate, NaiveDateTime, TimeZone, Utc};
use roxmltree::{Document, Node, ParsingOptions};
use serde_json::{Value, json};
use tool::net::reqwest::Url;

use super::article::{article, plain};

/// 一次最多给这么多篇。
const MOST: usize = 200;

struct Post {
    id: String,
    title: String,
    link: String,
    body: String,
    at: i64,
}
struct Feed {
    title: String,
    site: String,
    posts: Vec<Post>,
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
fn kids<'a, 'b>(node: Node<'a, 'b>, name: &'static str) -> impl Iterator<Item = Node<'a, 'b>> {
    node.children().filter(move |kid| kid.tag_name().name() == name)
}
fn text_of(node: Node) -> String {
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
fn xml(text: &str) -> Option<Document<'_>> {
    // 外面的实体一律不读；里面的它自己有上限，不会撑爆
    Document::parse_with_options(text.trim_start(), ParsingOptions { allow_dtd: true, ..ParsingOptions::default() }).ok()
}
fn from_json(data: &Value, picture: &str) -> Option<Feed> {
    let get = |from: &Value, names: &[&str]| names.iter().find_map(|name| from[*name].as_str()).unwrap_or("").to_owned();
    let posts = data["items"].as_array()?.iter().take(MOST).map(|one| {
        let link = get(one, &["url", "external_url"]);
        let id = match &one["id"] {
            Value::String(id) => id.clone(),
            Value::Null => link.clone(),
            other => other.to_string(),
        };
        Post { id, title: get(one, &["title"]), body: article(&get(one, &["content_html", "content_text", "summary"]), Url::parse(&link).ok().as_ref(), picture), at: when(&get(one, &["date_published"])), link }
    });
    Some(Feed { posts: posts.collect(), title: get(data, &["title"]), site: get(data, &["home_page_url"]) })
}
fn read(source: &str, base: &Url, picture: &str) -> Option<Feed> {
    if let Ok(data) = serde_json::from_str::<Value>(source) {
        return from_json(&data, picture);
    }
    let doc = xml(source)?;
    let root = doc.root_element();
    if !matches!(root.tag_name().name(), "rss" | "feed" | "RDF") {
        return None;
    }
    let atom = root.tag_name().name() == "feed";
    let channel = if atom { root } else { kids(root, "channel").next().unwrap_or(root) };
    let nodes: Vec<Node> = if atom { kids(root, "entry").collect() } else { kids(channel, "item").chain(kids(root, "item").filter(|_| channel != root)).collect() };
    let posts = nodes.into_iter().take(MOST).map(|node| {
        let to = link(node, base);
        let content = ["encoded", "content", "description", "summary"].iter().find_map(|name| kids(node, name).next());
        // Atom 的 xhtml 正文直接写在里面，不是文字
        let html = content.map_or_else(String::new, |one| if one.attribute("type") == Some("xhtml") { one.children().map(|kid| &doc.input_text()[kid.range()]).collect() } else { text_of(one) });
        let id = text(node, &["guid", "id"]);
        Post { id: if id.is_empty() { to.clone() } else { id }, title: plain(&text(node, &["title"])), body: article(&html, Url::parse(&to).ok().as_ref(), picture), at: when(&text(node, &["pubDate", "published", "updated", "date"])), link: to }
    });
    Some(Feed { posts: posts.collect(), title: plain(&text(channel, &["title"])), site: link(channel, base) })
}

/// 不是订阅源就是 `None`。没有名字的用主机名，没有标题的文章用开头几句。
pub fn parse(source: &str, base: &Url, picture: &str) -> Option<Value> {
    let feed = read(source, base, picture)?;
    let title = if feed.title.is_empty() { base.host_str().unwrap_or("").into() } else { feed.title };
    let posts: Vec<_> = feed.posts.into_iter().map(|one| {
        let title = if one.title.is_empty() { one.body.chars().take(60).collect() } else { one.title };
        json!({ "id": one.id, "title": title, "link": one.link, "body": one.body, "at": one.at })
    }).collect();
    Some(json!({ "title": title, "site": feed.site, "posts": posts }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn show(source: &str, at: &str) -> String {
        read(source, &Url::parse(at).unwrap(), "图：").map_or("-".into(), |feed| {
            format!("{}|{}|", feed.title, feed.site) + &feed.posts.iter().map(|one| format!("{}|{}|{}|{}|{}", one.id, one.title, one.link, one.body, one.at)).collect::<String>()
        })
    }
    /// 答案是换写之前那个 Swift 程序给的。
    #[test]
    fn same_as_before() {
        let html = "<div><p>Hello <b>bold</b> and <a href='/x'>link</a> 1*2</p><ul><li>one</li><li>two <code>a_b</code></li></ul><pre>x\n  y</pre><script>bad()</script><img alt='猫'></div>";
        assert_eq!(article(html, Some(&Url::parse("https://a.com").unwrap()), "图："), "Hello **bold** and [link](https://a.com/x) 1\\*2\n\n- one\n- two `a_b`\n\n```\nx\n  y\n```\n\n*图：猫*");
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
    }
    #[test]
    fn a_nested_or_swelling_feed_does_not_crash() {
        let deep = format!("<rss><channel><title>t</title><item><description>{}</description></item></channel></rss>", "<a>".repeat(50_000));
        let swell = "<!DOCTYPE r [<!ENTITY a 'aaaaaaaaaa'><!ENTITY b '&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;'><!ENTITY c '&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;'><!ENTITY d '&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;'><!ENTITY e '&d;&d;&d;&d;&d;&d;&d;&d;&d;&d;'><!ENTITY f '&e;&e;&e;&e;&e;&e;&e;&e;&e;&e;'>]><rss><channel><title>&f;</title></channel></rss>";
        for bad in [deep, swell.into()] {
            std::thread::spawn(move || _ = parse(&bad, &Url::parse("https://a.com").unwrap(), "")).join().unwrap();
        }
    }
}
