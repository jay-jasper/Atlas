//! RSS 阅读器：找源、读源、取全文。

mod feed;
mod page;

use std::{
    sync::{LazyLock, Mutex},
    thread,
};

use feed::{Feed, decode, parse, xml};
use regex::Regex;
use scraper::{Html, Selector};
use serde_json::{Value, json};
use tool::{
    Problem, Result, given, given_line,
    net::{body, client, reqwest::{Url, header}, send},
    once, open_link, tell,
};

struct Page {
    data: Vec<u8>,
    said: Option<String>,
    url: Url,
    etag: String,
    modified: String,
    /// 没变，内容是空的。
    same: bool,
}
impl Page {
    fn text(&self) -> String {
        decode(&self.data, self.said.as_deref())
    }
}
fn address(text: &str) -> Result<Url> {
    let url = Url::parse(text).map_err(|_| Problem::new("网址不对", "Bad address"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(Problem::new("网址要以 https:// 开头", "The address must start with https://"));
    }
    Ok(url)
}
fn fetch(url: &Url, etag: &str, modified: &str) -> Result<Page> {
    let mut ask = client().get(url.clone()).header(header::USER_AGENT, "Mozilla/5.0 FeedReader/1.0").header(header::ACCEPT, "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/html;q=0.8, */*;q=0.5");
    for (name, value) in [(header::IF_NONE_MATCH, etag), (header::IF_MODIFIED_SINCE, modified)] {
        if !value.is_empty() {
            ask = ask.header(name, value);
        }
    }
    let answer = send(ask)?;
    let code = answer.status().as_u16();
    if code != 200 && code != 304 {
        return Err(Problem::new(format!("网站回了 {code}"), format!("The site answered {code}")));
    }
    let head = |name| answer.headers().get(name).and_then(|value| value.to_str().ok()).unwrap_or("").to_owned();
    let (kind, etag, modified) = (head(header::CONTENT_TYPE), head(header::ETAG), head(header::LAST_MODIFIED));
    let said = kind.to_lowercase().split(';').find_map(|part| part.trim().strip_prefix("charset=").map(str::to_owned));
    Ok(Page { said, url: answer.url().clone(), etag, modified, same: code == 304, data: body(answer)? })
}
fn pack(feed: Feed, page: &Page, url: &Url) -> Value {
    let title = if feed.title.is_empty() { url.host_str().unwrap_or("").into() } else { feed.title };
    json!({
        "url": url.as_str(), "title": title, "site": feed.site, "etag": page.etag, "modified": page.modified,
        "entries": feed.posts.into_iter().take(200).map(|one| {
            let title = if one.title.is_empty() { one.body.chars().take(60).collect() } else { one.title };
            json!({ "id": one.id, "title": title, "link": one.link, "body": one.body, "at": one.at })
        }).collect::<Vec<_>>(),
    })
}
/// 贴的是网页就找它写的源，再试几个常见的地方。
fn find(typed: &str) -> Result<Value> {
    static KIND: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"rss|atom|feed\+json").unwrap());
    let text = typed.trim();
    let text = text.strip_prefix("feed:").map_or(text, |rest| rest.strip_prefix("//").unwrap_or(rest));
    let url = Url::parse(&if text.contains("://") { text.into() } else { format!("https://{text}") }).ok().filter(Url::has_host).ok_or_else(|| Problem::new("这不像网址", "That doesn’t look like an address"))?;
    let page = fetch(&address(url.as_str())?, "", "")?;
    let source = page.text();
    if let Some(feed) = parse(&source, &page.url) {
        return Ok(pack(feed, &page, &page.url));
    }
    let html = Html::parse_document(&source);
    let mut tries: Vec<&str> = html.select(&Selector::parse("link[rel~=alternate]").expect("写死的")).filter(|one| KIND.is_match(one.attr("type").unwrap_or(""))).filter_map(|one| one.attr("href")).collect();
    tries.extend(["/feed", "/rss", "/feed.xml", "/rss.xml", "/atom.xml", "/index.xml"]);
    for one in tries {
        let Some(got) = page.url.join(one).ok().and_then(|to| fetch(&address(to.as_str()).ok()?, "", "").ok()) else { continue };
        if let Some(feed) = parse(&got.text(), &got.url) {
            return Ok(pack(feed, &got, &got.url));
        }
    }
    Err(Problem::new("这个网站没有提供订阅源", "This site doesn’t offer a feed"))
}
fn load(one: &Value) -> Result<Value> {
    let of = one["url"].as_str().unwrap_or("");
    let page = fetch(&address(of)?, one["etag"].as_str().unwrap_or(""), one["modified"].as_str().unwrap_or(""))?;
    if page.same {
        return Ok(json!({ "of": of, "same": true }));
    }
    let Some(feed) = parse(&page.text(), &page.url) else { return Err(Problem::new("内容不是订阅源了", "This is no longer a feed")) };
    let mut all = pack(feed, &page, &page.url);
    all["of"] = json!(of);
    Ok(all)
}
fn full(link: &str) -> Result<Value> {
    let page = fetch(&address(link)?, "", "")?;
    let html = Html::parse_document(&page.text());
    let part = page::main_part(&html).ok_or_else(|| Problem::new("没找到正文", "Couldn’t find the article"))?;
    let text = page::tidy(&page::markdown(part, Some(&page.url)));
    if text.chars().count() <= 80 {
        return Err(Problem::new("没找到正文，可能要登录或者靠脚本才显示", "Couldn’t find the article. It may need a sign-in or scripts"));
    }
    Ok(json!(text))
}
fn first(args: &[String]) -> &str {
    args.first().map_or("", String::as_str)
}
fn main() {
    once(&[
        ("find", |args| find(first(args))),
        // [{url, etag, modified}]：没变的不重下，一个失败不影响别的
        ("load", |_| {
            let list: Vec<Value> = serde_json::from_str(&given_line()?)?;
            let rest = Mutex::new(list.into_iter());
            thread::scope(|all| {
                for _ in 0..8 {
                    all.spawn(|| {
                        while let Some(one) = { rest.lock().unwrap().next() } {
                            tell(&load(&one).unwrap_or_else(|problem| json!({ "of": one["url"], "failed": problem.0 })));
                        }
                    });
                }
            });
            Ok(json!({ "over": true }))
        }),
        ("full", |args| full(first(args))),
        ("opml", |_| {
            let text = given()?;
            let doc = xml(&text).ok_or_else(|| Problem::new("这不是 OPML 文件", "This isn’t an OPML file"))?;
            let feeds = doc.descendants().filter(|one| one.tag_name().name() == "outline").filter_map(|one| {
                let title = one.attribute("title").filter(|title| !title.is_empty()).or(one.attribute("text")).unwrap_or("");
                Some(json!({ "url": one.attribute("xmlUrl")?, "title": title }))
            });
            Ok(json!(feeds.collect::<Vec<_>>()))
        }),
        ("open", |args| open_link(first(args))),
    ])
}
