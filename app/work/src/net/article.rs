//! 网页变成 Markdown，在应用里看；找正文、找网页自己写的订阅源。

use std::{collections::HashMap, rc::Rc, sync::LazyLock};

use html5ever::{ParseOpts, parse_document, tendril::TendrilSink};
use markup5ever_rcdom::{Handle, NodeData, RcDom};
use regex::Regex;
use tool::net::reqwest::Url;

const SKIPPED: [&str; 14] = ["script", "style", "noscript", "iframe", "svg", "nav", "form", "button", "footer", "aside", "head", "template", "video", "audio"];
/// 一层套一层最多跟这么深，再深的只留文字：恶意的网页能套几万层，把线程的栈撑破。
const DEEPEST: usize = 200;

fn swap(text: &str, find: &LazyLock<Regex>, to: &str) -> String {
    find.replace_all(text, to).into_owned()
}
fn flat(text: &str) -> String {
    static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\s\u{a0}]+").unwrap());
    static SPECIAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([\\`*_\[\]<>#|])").unwrap());
    swap(&swap(text, &SPACES, " "), &SPECIAL, r"\$1")
}

/// 解析要的时间是层数的平方，几万层能算上几个小时。正常的网页不到一百层，套过一千层的从那里截断。
fn shallow(html: &str) -> &str {
    static TAGS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<(/?)([a-zA-Z][a-zA-Z0-9-]*)[^<>]*").unwrap());
    // 不用写结尾的
    const LOOSE: [&str; 25] = ["p", "li", "dt", "dd", "tr", "td", "th", "thead", "tbody", "tfoot", "option", "br", "img", "hr", "input", "meta", "link", "source", "wbr", "area", "base", "col", "embed", "track", "param"];
    let mut deep = 0usize;
    for tag in TAGS.captures_iter(html).filter(|tag| !tag[0].ends_with('/') && !LOOSE.iter().any(|one| tag[2].eq_ignore_ascii_case(one))) {
        deep = if tag[1].is_empty() { deep + 1 } else { deep.saturating_sub(1) };
        if deep > 1000 {
            return &html[..tag.get(0).map_or(0, |tag| tag.start())];
        }
    }
    html
}
fn open(html: &str) -> RcDom {
    parse_document(RcDom::default(), ParseOpts::default()).one(shallow(html))
}
fn name(node: &Handle) -> &str {
    if let NodeData::Element { name, .. } = &node.data { &name.local } else { "" }
}
fn attribute(node: &Handle, wanted: &str) -> String {
    let NodeData::Element { attrs, .. } = &node.data else { return String::new() };
    attrs.borrow().iter().find(|one| &*one.name.local == wanted).map(|one| one.value.to_string()).unwrap_or_default()
}
/// 从上到下全部，自己也算。
fn all(top: &Handle) -> Vec<Handle> {
    let (mut found, mut left) = (vec![], vec![top.clone()]);
    while let Some(node) = left.pop() {
        left.extend(node.children.borrow().iter().rev().cloned());
        found.push(node);
    }
    found
}
fn text_of(top: &Handle) -> String {
    all(top).iter().filter_map(|node| if let NodeData::Text { contents } = &node.data { Some(contents.borrow().to_string()) } else { None }).collect()
}
fn parent(node: &Handle) -> Option<Handle> {
    let up = node.parent.take();
    let found = up.as_ref().and_then(std::rc::Weak::upgrade);
    node.parent.set(up);
    found
}

/// 图片不下载，只留说明，前面写上 `picture`；想看图就去原网页。
struct Writer<'a> {
    base: Option<&'a Url>,
    picture: &'a str,
}
impl Writer<'_> {
    fn kids(&self, node: &Handle, deep: usize) -> String {
        node.children.borrow().iter().map(|kid| self.write(kid, deep + 1)).collect()
    }
    fn write(&self, node: &Handle, deep: usize) -> String {
        match &node.data {
            NodeData::Text { contents } => return flat(&contents.borrow()),
            NodeData::Element { .. } | NodeData::Document => {}
            _ => return String::new(),
        }
        if deep > DEEPEST {
            return flat(&text_of(node));
        }
        let name = name(node);
        if SKIPPED.contains(&name) || attribute(node, "aria-hidden") == "true" {
            return String::new();
        }
        let kids = || self.kids(node, deep);
        let around = |mark: &str| {
            let text = kids();
            let clean = text.trim();
            if clean.is_empty() { text } else { format!("{}{mark}{clean}{mark}{}", if text.starts_with(' ') { " " } else { "" }, if text.ends_with(' ') { " " } else { "" }) }
        };
        match name {
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => format!("\n\n{} {}\n\n", "#".repeat(usize::from(name.as_bytes()[1] - b'0')), kids().trim()),
            "p" | "figure" | "section" | "article" | "header" => format!("\n\n{}\n\n", kids().trim_matches(' ')),
            "div" => format!("\n{}\n", kids()),
            "br" => "  \n".into(),
            "hr" => "\n\n---\n\n".into(),
            "strong" | "b" => around("**"),
            "em" | "i" | "cite" => around("*"),
            "del" | "s" => around("~~"),
            "code" | "kbd" | "samp" => {
                let text = text_of(node);
                if text.is_empty() { text } else if text.contains('`') { format!("`` {text} ``") } else { format!("`{text}`") }
            }
            "pre" => format!("\n\n```\n{}\n```\n\n", text_of(node).trim_matches(['\r', '\n'])),
            "a" => {
                let (text, href) = (kids(), attribute(node, "href"));
                match self.base.map_or_else(|| Url::parse(&href), |base| base.join(&href)) {
                    Ok(to) if matches!(to.scheme(), "http" | "https") && !text.trim().is_empty() && !text.contains("\n\n") => format!("[{}]({})", text.trim(), to.as_str().replace('(', "%28").replace(')', "%29")),
                    _ => text,
                }
            }
            "img" => match attribute(node, "alt").trim() {
                "" => String::new(),
                alt => format!("*{}{}*", self.picture, alt.replace('*', "")),
            },
            "blockquote" => format!("\n\n{}\n\n", kids().trim().split('\n').map(|line| format!("> {line}")).collect::<Vec<_>>().join("\n")),
            "ul" | "ol" => {
                static GAPS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{2,}").unwrap());
                let children = node.children.borrow();
                let items = children.iter().filter(|kid| self::name(kid) == "li").enumerate().map(|(n, li)| {
                    let mark = if name == "ol" { format!("{}. ", n + 1) } else { "- ".into() };
                    format!("{mark}{}", swap(self.kids(li, deep + 1).trim(), &GAPS, "\n").replace('\n', &format!("\n{}", " ".repeat(mark.len()))))
                });
                format!("\n\n{}\n\n", items.collect::<Vec<_>>().join("\n"))
            }
            "tr" => format!("\n{}  ", node.children.borrow().iter().filter(|kid| matches!(self::name(kid), "td" | "th")).map(|kid| self.write(kid, deep + 1).trim().to_owned()).collect::<Vec<_>>().join("  ")),
            _ => kids(),
        }
    }
}
fn tidy(text: &str) -> String {
    static BLANK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t]+\n[ \t]*\n").unwrap());
    static GAPS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{3,}").unwrap());
    swap(&swap(text, &BLANK, "\n\n"), &GAPS, "\n\n").trim().into()
}

/// 订阅源里的一段正文。
pub fn article(html: &str, base: Option<&Url>, picture: &str) -> String {
    if !html.contains('<') {
        return html.trim().into();
    }
    tidy(&Writer { base, picture }.write(&open(html).document, 0))
}
/// 标题里的 `&amp;` 变成字，加粗这类标签拿掉。不认识的尖括号是标题自己的内容，例如 `Vec<T>`，留着。
pub fn plain(html: &str) -> String {
    static KNOWN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"</?(?:a|abbr|b|bdi|br|cite|code|del|em|font|i|img|ins|kbd|mark|p|q|s|small|span|strong|sub|sup|tt|u|var|wbr)(?:\s[^<>]*)?/?>").unwrap());
    if !html.contains(['<', '&']) {
        return html.into();
    }
    text_of(&open(&KNOWN.replace_all(html, "").replace('<', "&lt;")).document).trim().into()
}

/// 整个网页的正文；太短就是没找到，多半要登录或者靠脚本才显示。
pub fn main(html: &str, base: &Url, picture: &str) -> Option<String> {
    let page = open(html);
    let part = main_part(&page.document)?;
    Some(tidy(&Writer { base: Some(base), picture }.write(&part, 0))).filter(|text| text.chars().count() > 80)
}
/// 哪块是正文：直接装着最多段落文字的那个。
fn main_part(top: &Handle) -> Option<Handle> {
    let nodes = all(top);
    let mut articles = nodes.iter().filter(|node| name(node) == "article");
    if let (Some(one), None) = (articles.next(), articles.next()) && text_of(one).chars().count() > 400 {
        return Some(one.clone());
    }
    let mut score: HashMap<*const _, (usize, usize, Handle)> = HashMap::new();
    for (n, p) in nodes.iter().enumerate().filter(|(_, node)| name(node) == "p") {
        let count = text_of(p).trim().chars().count();
        if count > 25 {
            // 段落有时外面多包一层，上一层也算一半
            let up = parent(p);
            for (up, share) in [(up.clone(), 2), (up.as_ref().and_then(parent), 1)] {
                if let Some(up) = up.filter(|up| !name(up).is_empty()) {
                    score.entry(Rc::as_ptr(&up)).or_insert((0, n, up)).0 += count * share;
                }
            }
        }
    }
    // 一样多就要先出现的
    let best = score.into_values().max_by_key(|one| (one.0, std::cmp::Reverse(one.1))).map(|one| one.2);
    best.or_else(|| nodes.iter().find(|node| matches!(name(node), "main" | "body")).cloned())
}
/// 网页自己写的订阅源在哪。
pub fn feeds(html: &str, base: &Url) -> Vec<String> {
    static KIND: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"rss|atom|feed\+json").unwrap());
    let page = open(html);
    let links = all(&page.document).into_iter().filter(|node| name(node) == "link" && attribute(node, "rel").split_whitespace().any(|one| one.eq_ignore_ascii_case("alternate")) && KIND.is_match(&attribute(node, "type")));
    links.filter_map(|node| Some(attribute(&node, "href")).filter(|to| !to.is_empty()).and_then(|to| base.join(&to).ok())).map(String::from).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_keep_their_words() {
        assert_eq!(plain("<b>粗</b> &amp; Vec<T>"), "粗 & Vec<T>");
        assert_eq!(plain("a < b"), "a < b");
    }

    #[test]
    fn finds_the_story() {
        let base = Url::parse("https://a.com/x/").unwrap();
        let long = "一段很长的正文，".repeat(8);
        let html = format!("<body><nav><p>{long}</p></nav><div id=side><p>{}</p></div><div id=main><p>{long}</p><p>{long}<a href='../y'>链接</a></p><table><tr><td>一</td><td>二</td></tr></table></div></body>", "短的边栏，也算一段话，不过比正文少一些，凑够字数。");
        let text = main(&html, &base, "图：").unwrap();
        assert!(text.starts_with("一段很长") && text.contains("[链接](https://a.com/y)") && text.ends_with("一  二") && !text.contains("边栏"), "{text}");
        assert_eq!(main("<p>要登录</p>", &base, ""), None);
    }

    /// 能力程序是大家共用的，一个坏网页不能弄崩它。活都在 2 MB 栈的线程上做。
    #[test]
    fn a_very_deep_page_does_not_crash() {
        let html = format!("<p>开头</p>{}<p>底</p>", "<div>".repeat(500_000));
        assert_eq!(std::thread::spawn(move || article(&html, None, "")).join().unwrap(), "开头");
        let html = format!("{}<p>底</p>", "<div>".repeat(900));
        assert_eq!(std::thread::spawn(move || article(&html, None, "")).join().unwrap(), "底");
    }
}
