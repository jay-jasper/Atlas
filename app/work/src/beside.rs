//! 把文字存在用户交来的文件旁边：转写的稿子、改好的字幕。不用另要那个文件夹的权限，所以绝不盖掉别的，也只收文字的扩展名。

use std::fs;

use serde_json::{Value, json};

use crate::{Done, Trouble, place::Roots};

const ENDS: [&str; 7] = ["txt", "md", "srt", "ass", "vtt", "csv", "json"];

pub fn write(data: &Value) -> Done {
    let beside = Roots::of(data).whole(data["beside"].as_str().unwrap_or_default())?;
    let end = data["end"].as_str().filter(|end| ENDS.contains(end)).ok_or_else(|| Trouble("failed:end".into()))?;
    // 只能是名字的一部分，不能绕到别的文件夹
    let add: String = data["add"].as_str().unwrap_or_default().chars().filter(|c| !matches!(c, '/' | '\\' | ':') && !c.is_control()).take(60).collect();
    let wanted = beside.with_file_name(format!("{}{add}.{end}", beside.file_stem().unwrap_or_default().to_string_lossy()));
    let draft = tool::temporary(&wanted);
    let done = fs::write(&draft, data["text"].as_str().unwrap_or_default()).map_err(Trouble::from).and_then(|()| Ok(tool::keep(&draft, &wanted)?));
    if done.is_err() {
        _ = fs::remove_file(&draft);
    }
    Ok(json!(done?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_goes_beside_and_covers_nothing() {
        let (_kept, base) = crate::tests::scratch("beside");
        let sound = base.join("访谈.m4a");
        fs::write(&sound, "声音").unwrap();
        let ask = |end: &str, add: &str| write(&json!({ "beside": sound, "end": end, "add": add, "text": "字", "roots": [sound] }));
        assert_eq!(ask("srt", ""), Ok(json!(base.join("访谈.srt"))));
        assert_eq!(ask("srt", ""), Ok(json!(base.join("访谈 2.srt"))));
        assert_eq!(ask("srt", "/../改过"), Ok(json!(base.join("访谈..改过.srt"))));
        assert_eq!(fs::read_to_string(base.join("访谈.srt")).unwrap(), "字");
        assert!(ask("command", "").is_err() && ask("", "").is_err());
        assert_eq!(fs::read_to_string(&sound).unwrap(), "声音");
        assert!(write(&json!({ "beside": sound, "end": "txt", "roots": [base.join("别处")] })).is_err());
    }
}
