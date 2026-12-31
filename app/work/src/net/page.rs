//! 抓一个网页或者订阅源：认老编码，要哪样给哪样——原文、订阅源里的文章，或者网页正文变成的 Markdown。

use std::{sync::LazyLock, time::Duration};

use encoding_rs::Encoding;
use regex::bytes::Regex;
use serde_json::{Value, json};
use tool::net::reqwest::{Method, header::{CONTENT_TYPE, ETAG, LAST_MODIFIED}};

use super::{Ask, article, body, feed, head, wait};
use crate::{Done, Trouble, Work};

/// 字节变成字：先看服务器怎么说，再看内容自己怎么说，都没说就猜。
pub fn decode(data: &[u8], kind: &str) -> String {
    static NAMED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i-u)(?:charset|encoding)\s*=\s*["']?\s*([A-Za-z0-9_:-]+)"#).unwrap());
    // 说是别的编码、其实是 UTF-8 的不少
    if let Ok(text) = std::str::from_utf8(data) {
        return text.trim_start_matches('\u{feff}').into();
    }
    let named = |from: &[u8]| NAMED.captures(from).and_then(|found| Encoding::for_label(found.get(1)?.as_bytes()));
    // 正好断在一个字中间、坏了一两个字节的，还是 UTF-8，由它自己说
    let guess = || {
        let mut guess = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Allow);
        guess.feed(data, true);
        guess.guess(None, chardetng::Utf8Detection::Allow)
    };
    named(kind.as_bytes()).or_else(|| named(&data[..data.len().min(2048)])).unwrap_or_else(guess).decode(data).0.into_owned()
}

pub fn page(data: &Value, work: &Work) -> Done {
    let word = |name: &str| data[name].as_str().unwrap_or_default();
    let mut asked = data.clone();
    asked["headers"] = json!({
        "User-Agent": "Mozilla/5.0 FeedReader/1.0",
        "Accept": "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/html;q=0.8, */*;q=0.5",
    });
    for (name, value) in [("If-None-Match", word("etag")), ("If-Modified-Since", word("modified"))] {
        if !value.is_empty() {
            asked["headers"][name] = json!(value);
        }
    }
    let ask = Ask::new(&asked, Method::GET, Duration::from_secs(60))?;
    let (url, etag, modified, kind, bytes) = wait(work, async {
        let (url, answer) = ask.send(None).await?;
        let code = answer.status().as_u16();
        if code != 200 && code != 304 {
            return Err(Trouble(format!("failed:status {code}")));
        }
        let (etag, modified, kind) = (head(&answer, ETAG), head(&answer, LAST_MODIFIED), head(&answer, CONTENT_TYPE));
        Ok((url, etag, modified, kind, if code == 304 { None } else { Some(body(answer).await?) }))
    })?;
    let mut done = json!({ "url": url.as_str(), "etag": etag, "modified": modified, "type": kind, "same": bytes.is_none() });
    let Some(bytes) = bytes else { return Ok(done) };
    let text = decode(&bytes, &kind);
    match word("as") {
        "feed" => match feed::parse(&text, &url, word("picture")) {
            Some(feed) => done["feed"] = feed,
            None => done["feeds"] = json!(article::feeds(&text, &url)),
        },
        "article" => done["article"] = json!(article::main(&text, &url, word("picture"))),
        _ => done["text"] = json!(text),
    }
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{net::tests::{answer, site, to}, tests::idle};

    #[test]
    fn knows_old_letters() {
        let gbk = encoding_rs::GBK.encode("<?xml version='1.0' encoding='gb2312'?><a>中文</a>").0;
        assert!(decode(&gbk, "text/xml").contains("中文"));
        assert_eq!(decode(&encoding_rs::GBK.encode("没有说是什么编码的一段中文网页，靠猜").0, "text/html"), "没有说是什么编码的一段中文网页，靠猜");
        assert_eq!(decode(&encoding_rs::SHIFT_JIS.encode("日本語").0, "text/html; charset=\"Shift_JIS\""), "日本語");
        assert_eq!(decode("好".as_bytes(), "text/html; charset=iso-8859-1"), "好");
    }

    #[test]
    fn reads_a_feed_finds_one_and_skips_the_unchanged() {
        let rss = b"<rss><channel><title>T</title><item><title>one</title><link>/1</link></item></channel></rss>";
        let html = br#"<html><head><link rel="alternate stylesheet" href="/no.css"><link rel="Alternate" type="application/rss+xml" href="/feed.xml"></head></html>"#;
        let (port, got) = site(vec![answer("200 OK", "ETag: \"v1\"\r\n", rss), answer("304 Same", "", b""), answer("200 OK", "", html), answer("404 No", "", b"")]);
        let ask = |more: Value| page(&to(port, more), &idle());
        let done = ask(json!({ "as": "feed" })).unwrap();
        assert_eq!((&done["etag"], &done["feed"]["title"], &done["feed"]["posts"][0]["link"]), (&json!("\"v1\""), &json!("T"), &json!(format!("http://127.0.0.1:{port}/1"))));
        assert_eq!(ask(json!({ "as": "feed", "etag": "\"v1\"" })).unwrap()["same"], true);
        assert!(got.lock().unwrap()[1].contains("if-none-match: \"v1\"\r\n"));
        assert_eq!(ask(json!({ "as": "feed" })).unwrap()["feeds"], json!([format!("http://127.0.0.1:{port}/feed.xml")]));
        assert_eq!(ask(json!({})), Err(Trouble("failed:status 404".into())));
    }

    #[test]
    fn too_big_is_refused() {
        let (port, _) = site(vec![answer("200 OK", "", &vec![b'a'; super::super::MOST + 1])]);
        assert_eq!(page(&to(port, json!({})), &idle()), Err(Trouble("limit:size".into())));
    }
}
