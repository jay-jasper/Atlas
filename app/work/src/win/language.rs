//! 认是哪种语言、切成一句一句。规则在 `language_rules.rs`；繁体简体照系统的对照表分。

use serde_json::{Value, json};
use windows::{Win32::{Foundation::LPARAM, Globalization::{LCMAP_SIMPLIFIED_CHINESE, LCMAP_TRADITIONAL_CHINESE, LCMapStringEx}}, core::w};

use super::{Job, language_rules as rules, making::failed, once};
use crate::{Done, Trouble, Work};

/// 换成简体变的字比换成繁体变的多，就是繁体。
fn traditional(text: &str) -> bool {
    let from: Vec<u16> = text.encode_utf16().collect();
    let changed = |how: u32| {
        let mut to = vec![0; from.len()];
        // SAFETY: 这两种换法不改长度，给的地方一样大
        let size = unsafe { LCMapStringEx(w!("zh-CN"), how, &from, Some(&mut to), None, None, LPARAM(0)) };
        if size as usize == from.len() { from.iter().zip(&to).filter(|(a, b)| a != b).count() } else { 0 }
    };
    changed(LCMAP_SIMPLIFIED_CHINESE) > changed(LCMAP_TRADITIONAL_CHINESE)
}
fn text(data: &Value) -> Result<&str, Trouble> {
    data["text"].as_str().filter(|text| !text.is_empty()).ok_or_else(|| failed("text"))
}
fn detect(data: &Value, _: &Work) -> Done {
    Ok(json!(rules::detect(text(data)?, traditional)))
}
fn sentences(data: &Value, _: &Work) -> Done {
    let text = text(data)?;
    let chinese = data["language"].as_str().is_some_and(|language| language.starts_with("zh"));
    let main = rules::detect(text, traditional).unwrap_or(if chinese { "zh-Hans" } else { "en" });
    let link = if chinese { "链接" } else { "link" };
    Ok(rules::sentences(text, link).iter().map(|one| json!({ "text": one, "language": rules::tongue(one, main) })).collect())
}

pub const JOBS: &[Job] = &[once("language.detect", detect), once("language.sentences", sentences)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn tells_the_two_chinese_apart() {
        let ask = |text: &str| detect(&json!({ "text": text }), &idle()).unwrap();
        assert_eq!((ask("这是什么？我们去学校。"), ask("這是什麼？我們去學校。"), ask("Hello world"), ask("12")), (json!("zh-Hans"), json!("zh-Hant"), json!("en"), Value::Null));
        assert_eq!(sentences(&json!({ "language": "zh", "text": "看 https://a.com。This is a test sentence." }), &idle()).unwrap(), json!([{ "text": "看 链接。", "language": "zh-Hans" }, { "text": "This is a test sentence.", "language": "en" }]));
        assert!(detect(&json!({}), &idle()).is_err());
    }
}
