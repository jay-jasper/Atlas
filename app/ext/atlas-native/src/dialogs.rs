//! 让用户在系统对话框里选一个文件给工具读，或选个位置存。工具只拿到选中的那一个。

use std::{
    cell::Cell,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use block2::RcBlock;
use objc2::{msg_send, rc::Retained};
use objc2_app_kit::{NSApplication, NSModalResponse, NSModalResponseOK, NSOpenPanel, NSSavePanel};
use objc2_foundation::{NSArray, NSString};
use serde_json::{Value, json};

use crate::tools::{calls::Reply, runner::on_main};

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
        return Ok((String::new(), unpack(path)?));
    }
    let bytes = if bytes.starts_with(b"bplist") {
        Command::new("/usr/bin/plutil").args(["-convert", "xml1", "-o", "-", "--"]).arg(path).output().map_err(|e| e.to_string())?.stdout
    } else {
        bytes
    };
    Ok((String::from_utf8(bytes).map_err(|_| "file:notText")?, vec![]))
}

fn unpack(path: &Path) -> Result<Vec<Value>, String> {
    let names = Command::new("/usr/bin/unzip").args(["-Z1"]).arg(path).output().map_err(|e| e.to_string())?;
    let mut found = vec![];
    for name in String::from_utf8_lossy(&names.stdout).lines().filter(|n| n.ends_with(".json") || n.ends_with(".plist")).take(MOST) {
        // unzip 把方括号和星号当通配符
        let exact: String = name.chars().flat_map(|c| "[]*?\\".contains(c).then_some('\\').into_iter().chain([c])).collect();
        let mut child = Command::new("/usr/bin/unzip").arg("-p").arg(path).arg(exact).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let mut text = String::new();
        // 只读这么多，压缩包里说有多大不可信
        let whole = child.stdout.take().is_some_and(|out| out.take(1 << 20).read_to_string(&mut text).is_ok());
        _ = child.kill();
        _ = child.wait();
        if whole {
            found.push(json!({ "name": name, "text": text }));
        }
    }
    Ok(found)
}

pub fn call(name: &str, data: Value, reply: Reply) {
    if name == "files.save" {
        let bytes = data["text"].as_str().unwrap_or_default().as_bytes().to_vec();
        return ask(data["name"].as_str().unwrap_or_default().to_owned(), Some(bytes), data, reply);
    }
    ask(String::new(), None, data, reply);
}

/// 选个位置，把 `bytes` 存进去。
pub fn save(name: String, bytes: Vec<u8>, reply: Reply) {
    ask(name, Some(bytes), Value::Null, reply);
}

fn ask(name: String, save: Option<Vec<u8>>, data: Value, reply: Reply) {
    on_main(move |mtm| {
        let panel: Retained<NSSavePanel> = if save.is_some() { NSSavePanel::savePanel(mtm) } else { NSOpenPanel::openPanel(mtm).into_super() };
        if save.is_some() {
            panel.setNameFieldStringValue(&NSString::from_str(&name));
        } else if let Ok(types) = serde_json::from_value::<Vec<String>>(data["types"].clone()) {
            let types: Vec<_> = types.iter().map(|t| NSString::from_str(t)).collect();
            // 换成新的写法要多一个库，这个写法系统仍然支持
            let _: () = unsafe { msg_send![&panel, setAllowedFileTypes: &*NSArray::from_retained_slice(&types)] };
        }
        // Atlas 平时不在最前面，不先激活，对话框会被别的窗口盖住
        #[allow(deprecated)]
        NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
        let reply = Cell::new(Some((reply, save)));
        let shown = panel.clone();
        let done = RcBlock::new(move |response: NSModalResponse| {
            let Some((reply, bytes)) = reply.take() else { return };
            let path = (response == NSModalResponseOK).then(|| shown.URL()).flatten().and_then(|u| u.path());
            let Some(path) = path.map(|p| PathBuf::from(p.to_string())) else { return reply(Ok(Value::Null)) };
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            reply(match bytes {
                Some(bytes) => fs::write(&path, bytes).map(|()| json!({ "name": name })).map_err(|e| e.to_string()),
                None => read(&path).map(|(text, inside)| json!({ "name": name, "text": text, "inside": inside })),
            });
        });
        panel.beginWithCompletionHandler(&done);
    });
}

#[cfg(test)]
mod tests {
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
