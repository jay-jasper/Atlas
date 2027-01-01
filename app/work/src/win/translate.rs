//! 离线翻译，翻好一段给一段。模型在 `models/translate.rs`，现在只有中英互译。Mac 的在 `senses/Translating.swift`。没在真机上跑过。

use serde_json::{Value, json};
use windows::{Win32::{Foundation::LPARAM, Globalization::{LCMAP_SIMPLIFIED_CHINESE, LCMapStringEx}}, core::w};

use super::{Job, making::failed, stays};
use crate::{Done, Trouble, Work, models::{self, fetch, packs, translate as model}};

/// 模型学的是简体，繁体的原文先换成简体。
pub fn simple(from: &str, text: &str) -> String {
    let low = from.to_lowercase();
    if !["hant", "tw", "hk", "mo"].iter().any(|one| low.split(['-', '_']).any(|part| part == *one)) {
        return text.into();
    }
    let from: Vec<u16> = text.encode_utf16().collect();
    let mut to = vec![0; from.len()];
    // SAFETY: 这种换法不改长度，给的地方一样大
    let size = unsafe { LCMapStringEx(w!("zh-CN"), LCMAP_SIMPLIFIED_CHINESE, &from, Some(&mut to), None, None, LPARAM(0)) };
    if size as usize == from.len() { String::from_utf16_lossy(&to) } else { text.into() }
}
fn translate(data: &Value, work: &Work) -> Done {
    let mut texts: Vec<String> = data["texts"].as_array().and_then(|all| all.iter().map(|one| one.as_str().map(str::to_owned)).collect()).ok_or_else(|| failed("texts"))?;
    let to = data["to"].as_str().filter(|to| !to.is_empty()).ok_or_else(|| failed("to"))?;
    // 没有字的几段照原样
    let (real, rest): (Vec<usize>, Vec<usize>) = (0..texts.len()).partition(|n| texts[*n].chars().any(char::is_alphabetic));
    rest.iter().for_each(|n| work.say(json!({ "n": n, "text": texts[*n] })));
    if real.is_empty() {
        return Ok(json!(texts));
    }
    let from = data["from"].as_str();
    let (pack, home) = (model::plan(from, to)?, models::home(data)?);
    if !model::ready(&home, pack) {
        // 没点“下载”就不下，和 Mac 一样的代号
        if data["download"] != true {
            return Err(Trouble("failed:translate.download".into()));
        }
        fetch::fetch(&home, &[&packs::RUNTIME, pack], work, &mut |at| work.progress(json!(at)))?;
    }
    for n in real {
        texts[n] = model::translate(&home, pack, &simple(from.unwrap_or_default(), &texts[n]), &|| work.stopped())?;
        work.say(json!({ "n": n, "text": texts[n] }));
    }
    Ok(json!(texts))
}

/// 可能要下载、要翻很久，不占“同时最多做几件”的名额。几处一起来时在模型那里排队。
pub const JOBS: &[Job] = &[stays("language.translate", translate)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    #[test]
    fn says_the_same_as_on_the_mac() {
        let (_kept, base) = scratch("win-translate");
        let ask = |more: Value| {
            let mut data = json!({ "models": base.join("models"), "texts": ["你好", "12"], "to": "en" });
            more.as_object().unwrap().iter().for_each(|(key, value)| data[key] = value.clone());
            translate(&data, &idle()).map_err(|error| error.0)
        };
        assert_eq!(ask(json!({ "from": "zh-Hans" })), Err("failed:translate.download".into()));
        assert_eq!(ask(json!({})), Err("failed:translate.unknown".into()));
        assert_eq!(ask(json!({ "from": "fr" })), Err("unsupported:translate.pair".into()));
        assert_eq!(ask(json!({ "texts": ["12", "…"] })), Ok(json!(["12", "…"])), "没有字的不用下载也行");
        assert!(ask(json!({ "texts": "x" })).is_err());
        assert_eq!((simple("zh-Hant", "這是什麼"), simple("zh-Hans", "這")), ("这是什么".into(), "這".into()));
    }
}
