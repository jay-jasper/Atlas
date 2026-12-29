//! 让用户在系统对话框里选一个文件给工具读，或选个位置存。工具只拿到选中的那一个。

use std::{fs, io::{Cursor, Read}, path::{Path, PathBuf}};

use serde_json::{Value, json};

use crate::tools::calls::Reply;

#[cfg_attr(windows, path = "win/panel.rs")]
#[cfg_attr(target_os = "macos", path = "panel_mac.rs")]
mod panel;

/// 只读文字文件，太大多半选错了。
const LIMIT: u64 = 20 << 20;
/// 压缩包里最多读几个。
const MOST: usize = 2000;

/// 读文字。压缩包读里面的文字文件，二进制的属性列表先转成文字的。
fn read(path: &Path) -> Result<(String, Vec<Value>), String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > LIMIT {
        return Err("file:tooBig".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if bytes.starts_with(b"PK\x03\x04") {
        return Ok((String::new(), unpack(&bytes)?));
    }
    #[cfg(target_os = "macos")]
    let bytes = if bytes.starts_with(b"bplist") {
        std::process::Command::new("/usr/bin/plutil").args(["-convert", "xml1", "-o", "-", "--"]).arg(path).output().map_err(|e| e.to_string())?.stdout
    } else {
        bytes
    };
    Ok((String::from_utf8(bytes).map_err(|_| "file:notText")?, vec![]))
}

fn unpack(bytes: &[u8]) -> Result<Vec<Value>, String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let mut found = vec![];
    for i in 0..zip.len() {
        let Ok(file) = zip.by_index(i) else { continue };
        let Ok(name) = file.name().map(|name| name.into_owned()) else { continue };
        if !(name.ends_with(".json") || name.ends_with(".plist")) {
            continue;
        }
        let mut text = String::new();
        // 只读这么多，压缩包里说有多大不可信
        if file.take(1 << 20).read_to_string(&mut text).is_ok() {
            found.push(json!({ "name": name, "text": text }));
        }
        if found.len() == MOST {
            break;
        }
    }
    Ok(found)
}

/// 要对话框做什么。
struct Wanted {
    /// 存的话，建议的名字。
    name: String,
    /// 存什么；没有就是选文件。
    save: Option<Vec<u8>>,
    /// 只要路径，不读内容。
    pick: bool,
    many: bool,
    folders: bool,
    files: bool,
    /// 只能选这些扩展名；空的是都行。
    types: Vec<String>,
    /// 从哪个文件夹开始选；没有就是上次的。
    from: Option<PathBuf>,
}

/// 用户选好了；空的是取消。
fn done(wanted: Wanted, picked: Vec<PathBuf>, reply: Reply) {
    if wanted.pick {
        return reply(Ok(json!(picked)));
    }
    let Some(path) = picked.first() else { return reply(Ok(Value::Null)) };
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    reply(match wanted.save {
        Some(bytes) => fs::write(path, bytes).map(|()| json!({ "name": name })).map_err(|e| e.to_string()),
        None => read(path).map(|(text, inside)| json!({ "name": name, "text": text, "inside": inside })),
    });
}

pub fn call(name: &str, data: Value, reply: Reply) {
    let text = |key: &str| data[key].as_str().unwrap_or_default().to_owned();
    panel::ask(
        Wanted {
            name: text("name"), save: (name == "files.save").then(|| text("text").into_bytes()), pick: name == "files.pick",
            many: data["many"] == json!(true), folders: data["folders"] == json!(true), files: data["files"] != json!(false),
            types: serde_json::from_value(data["types"].clone()).unwrap_or_default(), from: None,
        },
        reply,
    );
}

/// 选几个应用，回答是它们的位置。
pub fn apps(reply: Reply) {
    let (from, end) = if cfg!(windows) { (None, "exe") } else { (Some("/Applications".into()), "app") };
    panel::ask(Wanted { name: String::new(), save: None, pick: true, many: true, folders: false, files: true, types: vec![end.into()], from }, reply);
}

/// 选个位置，把 `bytes` 存进去。
pub fn save(name: String, bytes: Vec<u8>, reply: Reply) {
    panel::ask(Wanted { name, save: Some(bytes), pick: false, many: false, folders: false, files: true, types: vec![], from: None }, reply);
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::process::Command;

    use super::*;

    #[test]
    fn reads_archives_and_binary_lists() {
        let folder = crate::data::tests::temp("dialogs");
        fs::write(folder.join("a [1].json"), r#"{"x":"你好"}"#).unwrap();
        fs::write(folder.join("b.txt"), "no").unwrap();
        let zip = folder.join("all.alfredsnippets");
        assert!(Command::new("/usr/bin/zip").arg("-jq").arg(&zip).args([folder.join("a [1].json"), folder.join("b.txt")]).status().unwrap().success());
        assert_eq!(read(&zip).unwrap().1, vec![json!({ "name": "a [1].json", "text": r#"{"x":"你好"}"# })]);
        let list = folder.join("c.plist");
        assert!(Command::new("/usr/bin/plutil").args(["-convert", "binary1", "-o"]).arg(&list).arg(folder.join("a [1].json")).status().unwrap().success());
        assert!(read(&list).unwrap().0.contains("<string>你好</string>"));
        fs::remove_dir_all(folder).unwrap();
    }
}
