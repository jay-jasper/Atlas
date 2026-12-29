//! 网页变成 Markdown，在应用里看。

use std::{collections::HashMap, sync::LazyLock};

use regex::Regex;
use scraper::{ElementRef, Html, Node, Selector};
use tool::{net::reqwest::Url, say};

const SKIPPED: [&str; 14] = ["script", "style", "noscript", "iframe", "svg", "nav", "form", "button", "footer", "aside", "head", "template", "video", "audio"];

fn swap(text: &str, find: &LazyLock<Regex>, to: &str) -> String {
    find.replace_all(text, to).into_owned()
}
fn flat(text: &str) -> String {
    static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\s\u{a0}]+").unwrap());
    static SPECIAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([\\`*_\[\]<>#|])").unwrap());
    swap(&swap(text, &SPACES, " "), &SPECIAL, r"\$1")
}
pub fn text_of(node: ElementRef) -> String {
    node.text().collect()
}
type Tree<'a> = ego_tree::NodeRef<'a, Node>;
pub fn markdown(node: Tree, base: Option<&Url>) -> String {
    let Some(element) = ElementRef::wrap(node) else {
        return node.value().as_text().map_or_else(String::new, |text| flat(text));
    };
    let (name, attribute) = (element.value().name(), |name: &str| element.attr(name).unwrap_or(""));
    if SKIPPED.contains(&name) || attribute("aria-hidden") == "true" {
        return String::new();
    }
    let kids = || node.children().map(|kid| markdown(kid, base)).collect::<String>();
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
            let text = text_of(element);
            if text.is_empty() { text } else if text.contains('`') { format!("`` {text} ``") } else { format!("`{text}`") }
        }
        "pre" => format!("\n\n```\n{}\n```\n\n", text_of(element).trim_matches(['\r', '\n'])),
        "a" => {
            let (text, href) = (kids(), attribute("href"));
            let to = base.map_or_else(|| Url::parse(href), |base| base.join(href));
            match to {
                Ok(to) if matches!(to.scheme(), "http" | "https") && !text.trim().is_empty() && !text.contains("\n\n") => format!("[{}]({})", text.trim(), to.as_str().replace('(', "%28").replace(')', "%29")),
                _ => text,
            }
        }
        // 图片不下载，只留说明；想看图就去原网页
        "img" => match attribute("alt").trim() {
            "" => String::new(),
            alt => format!("*{}{}*", say("图：", "Image: "), alt.replace('*', "")),
        },
        "blockquote" => format!("\n\n{}\n\n", kids().trim().split('\n').map(|line| format!("> {line}")).collect::<Vec<_>>().join("\n")),
        "ul" | "ol" => {
            static GAPS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{2,}").unwrap());
            let items = node.children().filter(|kid| ElementRef::wrap(*kid).is_some_and(|kid| kid.value().name() == "li")).enumerate().map(|(n, li)| {
                let mark = if name == "ol" { format!("{}. ", n + 1) } else { "- ".into() };
                let text = li.children().map(|kid| markdown(kid, base)).collect::<String>();
                format!("{mark}{}", swap(text.trim(), &GAPS, "\n").replace('\n', &format!("\n{}", " ".repeat(mark.len()))))
            });
            format!("\n\n{}\n\n", items.collect::<Vec<_>>().join("\n"))
        }
        "tr" => format!("\n{}  ", node.children().filter_map(ElementRef::wrap).filter(|kid| matches!(kid.value().name(), "td" | "th")).map(|kid| markdown(*kid, base).trim().to_owned()).collect::<Vec<_>>().join("  ")),
        _ => kids(),
    }
}
pub fn tidy(text: &str) -> String {
    static BLANK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t]+\n[ \t]*\n").unwrap());
    static GAPS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{3,}").unwrap());
    swap(&swap(text, &BLANK, "\n\n"), &GAPS, "\n\n").trim().into()
}
pub fn article(html: &str, base: Option<&Url>) -> String {
    if !html.contains('<') {
        return html.trim().into();
    }
    tidy(&markdown(*Html::parse_document(html).root_element(), base))
}
/// 标题里的 `&amp;` 变成字，加粗这类标签拿掉。不认识的尖括号是标题自己的内容，例如 `Vec<T>`，留着。
pub fn plain(html: &str) -> String {
    static KNOWN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"</?(?:a|abbr|b|bdi|br|cite|code|del|em|font|i|img|ins|kbd|mark|p|q|s|small|span|strong|sub|sup|tt|u|var|wbr)(?:\s[^<>]*)?/?>").unwrap());
    if !html.contains(['<', '&']) {
        return html.into();
    }
    let bare = KNOWN.replace_all(html, "").replace('<', "&lt;");
    text_of(Html::parse_document(&bare).root_element()).trim().into()
}
#[test]
fn titles_keep_their_words() {
    assert_eq!(plain("<b>粗</b> &amp; Vec<T>"), "粗 & Vec<T>");
    assert_eq!(plain("a < b"), "a < b");
}
/// 网页里哪块是正文：直接装着最多段落文字的那个。
pub fn main_part(page: &Html) -> Option<Tree<'_>> {
    let all = |what: &str| Selector::parse(what).map(|what| page.select(&what).collect::<Vec<_>>()).unwrap_or_default();
    if let [one] = all("article")[..] && text_of(one).chars().count() > 400 {
        return Some(*one);
    }
    let mut score = HashMap::new();
    for p in all("p") {
        let count = text_of(p).trim().chars().count();
        if count > 25 {
            // 段落有时外面多包一层，上一层也算一半
            for (up, share) in p.ancestors().filter(|up| up.value().is_element()).zip([2, 1]) {
                score.entry(up.id()).or_insert((up, 0)).1 += count * share;
            }
        }
    }
    score.into_values().max_by_key(|one| one.1).map(|one| one.0).or_else(|| all("main, body").first().map(|one| **one))
}
