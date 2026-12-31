//! 访达右键菜单里的几项。每一项是一个系统“服务”，放在 `~/Library/Services`，用户在系统设置里看得到、也能关。
//!
//! 点了做什么由这里写成脚本，工具只能从几种里挑，给的字都查过、都加引号，夹带不了别的命令。
//! 每一项里写着是哪个工具放的，换和去掉时只认自己的。

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tool::quoted;

use crate::{Done, Trouble, place, read::hex};

/// 一个工具最多放几项。
const MOST: usize = 60;

#[derive(Deserialize)]
struct Item {
    id: String,
    title: String,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    on: On,
    action: Action,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum On {
    #[default]
    Any,
    Image,
    Movie,
    Pdf,
    Archive,
}
impl On {
    fn kinds(&self) -> &'static [&'static str] {
        match self {
            Self::Any => &["public.item", "public.folder"],
            Self::Image => &["public.image"],
            Self::Movie => &["public.movie"],
            Self::Pdf => &["com.adobe.pdf"],
            Self::Archive => &["public.archive"],
        }
    }
}
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum Action {
    Command { command: String },
    Open { open: String, #[serde(default)] folder: bool },
    Copy { copy: Copied },
    Create { create: String, name: String },
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Copied {
    Path,
    Name,
}

fn plain(text: &str, most: usize) -> bool {
    !text.is_empty() && text.len() <= most && text.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) && !text.starts_with(['.', '-'])
}
/// 给人看的字：不空、不长、没有换行这类。
fn readable(text: &str) -> bool {
    !text.trim().is_empty() && text.chars().count() <= 60 && !text.chars().any(char::is_control)
}
impl Item {
    fn is_fine(&self) -> bool {
        let action = match &self.action {
            Action::Command { command } => command.split_once('/').is_some_and(|(tool, command)| plain(tool, 100) && plain(command, 100)),
            Action::Open { open, .. } => plain(open, 200),
            Action::Copy { .. } => true,
            Action::Create { create, name } => plain(create, 12) && readable(name) && !name.contains(['/', ':']) && !name.starts_with('.'),
        };
        action && plain(&self.id, 200) && readable(&self.title) && self.icon.as_ref().is_none_or(|icon| icon.starts_with("NS") && icon.len() <= 80 && icon.bytes().all(|c| c.is_ascii_alphanumeric()))
    }
    fn script(&self) -> String {
        match &self.action {
            // 路径按字节编码，什么字符都不会断开
            Action::Command { command } => format!(r#"encode() {{ local LC_ALL=C text=$1 out= c; for ((i = 1; i <= ${{#text}}; i++)); do c=$text[i]; [[ $c == [a-zA-Z0-9/._~-] ]] && out+=$c || out+=$(printf '%%%02X' "'$c"); done; print -rn -- $out }}
query=
for file in "$@"; do query+="&file=$(encode "$file")"; done
open "atlas://run/{command}?${{query#&}}""#),
            Action::Open { open, folder: false } => format!(r#"open -b {open} "$@""#),
            Action::Open { open, folder: true } => format!(r#"for one in "$@"; do [[ -d $one ]] || one=${{one:h}}; open -b {open} "$one"; done"#),
            Action::Copy { copy } => format!(r#"print -rn -- "{}" | LC_ALL=en_US.UTF-8 pbcopy"#, match copy { Copied::Path => "${(F)@}", Copied::Name => "${(F)${(@)@:t}}" }),
            Action::Create { create, name } => format!(r#"name={}
for one in "$@"; do
  [[ -d $one ]] && place=$one || place=${{one:h}}
  file="$place/$name.{create}"; n=2
  while [[ -e $file ]]; do file="$place/$name $n.{create}"; ((n++)); done
  : > "$file" && open -R "$file"
  break
done"#, quoted(name)),
        }
    }
    /// `Info.plist` 和 `document.wflow`。同一项每次写出来都一样，对一下就知道变没变。
    fn files(&self, tool: &str) -> Result<[(&'static str, Vec<u8>); 2], Trouble> {
        let icon = self.icon.as_deref().unwrap_or("NSTouchBarComposeTemplate");
        let id = |what: &str| {
            let sum = hex(Sha256::digest(format!("{tool} {} {what}", self.id))).to_uppercase();
            format!("{}-{}-{}-{}-{}", &sum[..8], &sum[8..12], &sum[12..16], &sum[16..20], &sum[20..32])
        };
        let info = json!({
            "CFBundleIdentifier": format!("dev.atlas.menu.{tool}.{}", self.id), "CFBundleName": self.title, "CFBundleShortVersionString": "1.0", "AtlasTool": tool, "AtlasItem": self.id,
            "NSServices": [{ "NSIconName": icon, "NSBackgroundColorName": "background", "NSMenuItem": { "default": self.title }, "NSMessage": "runWorkflowAsService", "NSRequiredContext": { "NSApplicationIdentifier": "com.apple.finder" }, "NSSendFileTypes": self.on.kinds() }],
        });
        let action = json!({
            "AMAccepts": { "Container": "List", "Optional": true, "Types": ["com.apple.cocoa.path"] }, "AMActionVersion": "2.0.3", "AMApplication": ["Automator"],
            "AMProvides": { "Container": "List", "Types": ["com.apple.cocoa.path"] },
            "ActionBundlePath": "/System/Library/Automator/Run Shell Script.action", "ActionName": "Run Shell Script",
            "ActionParameters": { "COMMAND_STRING": self.script(), "CheckedForUserDefaultShell": true, "inputMethod": 1, "shell": "/bin/zsh", "source": "" },
            "BundleIdentifier": "com.apple.RunShellScript", "CFBundleVersion": "2.0.3", "CanShowSelectedItemsWhenRun": false, "CanShowWhenRun": true, "Category": ["AMCategoryUtilities"],
            "Class Name": "RunShellScriptAction", "InputUUID": id("in"), "OutputUUID": id("out"), "UUID": id("self"), "isViewVisible": 1,
        });
        let flow = json!({
            "AMApplicationBuild": "528", "AMApplicationVersion": "2.10", "AMDocumentVersion": "2", "actions": [{ "action": action, "isViewVisible": 1 }], "connectors": {},
            "workflowMetaData": {
                "serviceApplicationBundleID": "com.apple.finder", "serviceInputTypeIdentifier": "com.apple.Automator.fileSystemObject", "serviceOutputTypeIdentifier": "com.apple.Automator.nothing",
                "serviceProcessesInput": 0, "workflowTypeIdentifier": "com.apple.Automator.servicesMenu", "systemImageName": icon,
            },
        });
        let xml = |value: &Value| {
            let mut out = vec![];
            plist::to_writer_xml(&mut out, value).map(|()| out).map_err(|error| Trouble(format!("failed:{error}")))
        };
        Ok([("Info.plist", xml(&info)?), ("document.wflow", xml(&flow)?)])
    }
}

/// 这个工具放着的，按编号找，不看文件名。
fn installed(folder: &Path, tool: &str) -> BTreeMap<String, PathBuf> {
    fs::read_dir(folder).into_iter().flatten().flatten().filter_map(|one| {
        let path = one.path();
        if path.extension().is_none_or(|end| end != "workflow") || path.is_symlink() {
            return None;
        }
        let info: Value = plist::from_file(path.join("Contents/Info.plist")).ok()?;
        (info["AtlasTool"] == tool).then(|| Some((info["AtlasItem"].as_str()?.to_owned(), path.clone())))?
    }).collect()
}
/// 先在旁边写好整个再换上去，系统不会读到写了一半的。
fn put(folder: &Path, old: Option<&PathBuf>, item: &Item, tool: &str) -> Result<bool, Trouble> {
    let files = item.files(tool)?;
    if let Some(old) = old && files.iter().all(|(name, data)| fs::read(old.join("Contents").join(name)).is_ok_and(|now| now == *data)) {
        return Ok(false);
    }
    let place = old.cloned().unwrap_or_else(|| tool::fresh(&folder.join(format!("{}.workflow", item.title.trim().replace(['/', ':'], "-").trim_start_matches('.')))));
    let draft = tool::temporary(&place);
    let done = (|| {
        fs::create_dir_all(draft.join("Contents"))?;
        for (name, data) in &files {
            fs::write(draft.join("Contents").join(name), data)?;
        }
        if old.is_some() {
            fs::remove_dir_all(&place)?;
        }
        fs::rename(&draft, &place)
    })();
    if done.is_err() {
        _ = fs::remove_dir_all(&draft);
    }
    done?;
    Ok(true)
}
/// 换成这几项，返回有没有变。
fn apply(folder: &Path, tool: &str, items: &[Item]) -> Result<bool, Trouble> {
    let old = installed(folder, tool);
    let mut changed = false;
    if !items.is_empty() {
        fs::create_dir_all(folder)?;
    }
    for item in items {
        changed |= put(folder, old.get(&item.id), item, tool)?;
    }
    for path in old.iter().filter(|(id, _)| !items.iter().any(|item| item.id == **id)).map(|(_, path)| path) {
        fs::remove_dir_all(path)?;
        changed = true;
    }
    Ok(changed)
}

/// 告诉系统“服务”变了。
fn refresh() {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "AppKit", kind = "framework")]
        unsafe extern "C" {
            fn NSUpdateDynamicServices();
        }
        // SAFETY: 没有参数，哪个线程都能用
        unsafe { NSUpdateDynamicServices() }
    }
}
/// 谁的、放在哪。`tool` 由 Atlas 写进来，不是工具自己说的。
fn owner(data: &Value) -> Result<(&str, PathBuf), Trouble> {
    let tool = data["tool"].as_str().filter(|tool| cfg!(target_os = "macos") && !tool.is_empty()).ok_or_else(|| Trouble("unsupported:".into()))?;
    Ok((tool, place::home().join("Library/Services")))
}
pub fn list(data: &Value) -> Done {
    let (tool, folder) = owner(data)?;
    Ok(json!(installed(&folder, tool).keys().collect::<Vec<_>>()))
}
pub fn install(data: &Value) -> Done {
    let (tool, folder) = owner(data)?;
    let items: Vec<Item> = serde_json::from_value(data["items"].clone()).map_err(|_| Trouble("failed:menuItem".into()))?;
    if items.len() > MOST {
        return Err(Trouble(format!("limit:{MOST}")));
    }
    if let Some(bad) = items.iter().find(|item| !item.is_fine()) {
        return Err(Trouble(format!("failed:menuItem {}", bad.id)));
    }
    if items.iter().map(|item| &item.id).collect::<BTreeSet<_>>().len() < items.len() {
        return Err(Trouble("failed:menuItem".into()));
    }
    if apply(&folder, tool, &items)? {
        refresh();
    }
    list(data)
}
pub fn clear(data: &Value) -> Done {
    let (tool, folder) = owner(data)?;
    if apply(&folder, tool, &[])? {
        refresh();
    }
    Ok(Value::Null)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::process::Command;

    use super::*;
    use crate::tests::scratch;

    fn item(more: Value) -> Item {
        let mut all = json!({ "id": "a", "title": "一项", "action": { "copy": "name" } });
        all.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        serde_json::from_value(all).unwrap()
    }
    fn zsh(args: &[&str]) -> String {
        let done = Command::new("/bin/zsh").args(args).output().unwrap();
        assert!(done.stderr.is_empty(), "{}", String::from_utf8_lossy(&done.stderr));
        String::from_utf8(done.stdout).unwrap()
    }

    #[test]
    fn scripts_do_what_they_say() {
        // 抄下来的换成直接写出来，不碰剪贴板
        let copied = |what: &str, files: &[&str]| zsh(&[&["-c", item(json!({ "action": { "copy": what } })).script().split(" | ").next().unwrap(), "x"], files].concat());
        let files = ["/甲 乙/一 1.txt", "/c/d'e\"f", "/最后"];
        assert_eq!(copied("name", &files), "一 1.txt\nd'e\"f\n最后");
        assert_eq!(copied("path", &files), files.join("\n"));
        assert_eq!(copied("name", &["/a b/只有 一个.txt"]), "只有 一个.txt");
        let link = item(json!({ "action": { "command": "atlas.scanshare/share" } })).script().replace("open \"", "print -r -- \"");
        assert_eq!(zsh(&["-c", &link, "x", "/a b/1&2.png", "/图.png"]), "atlas://run/atlas.scanshare/share?file=/a%20b/1%262.png&file=/%E5%9B%BE.png\n");
        // 名字里有引号、反引号也只是名字
        let (_keep, base) = scratch("work-menus-new");
        let make = item(json!({ "action": { "create": "txt", "name": "it's `id` $HOME \"x\"" } })).script().replace("open -R", "print -r --");
        let place = base.to_string_lossy();
        assert_eq!(zsh(&["-c", &make, "x", &place]), format!("{place}/it's `id` $HOME \"x\".txt\n"));
        assert_eq!(zsh(&["-c", &make, "x", &format!("{place}/没有")]), format!("{place}/it's `id` $HOME \"x\" 2.txt\n"));
        for action in [json!({ "open": "com.apple.TextEdit" }), json!({ "open": "com.apple.Terminal", "folder": true })] {
            zsh(&["-n", "-c", &item(json!({ "action": action })).script()]);
        }
    }

    #[test]
    fn nothing_else_can_be_slipped_in() {
        for bad in [
            json!({ "action": { "open": "坏的; rm" } }), json!({ "action": { "open": "a b" } }), json!({ "action": { "command": "x" } }), json!({ "action": { "command": "a/b\"; rm" } }), json!({ "action": { "command": "a/b?file=/x" } }),
            json!({ "action": { "create": "txt; rm", "name": "x" } }), json!({ "action": { "create": "txt", "name": "../x" } }), json!({ "id": "../x" }), json!({ "id": "" }), json!({ "title": "a\nb" }), json!({ "title": " " }), json!({ "icon": "/etc/x" }),
        ] {
            assert!(!item(bad.clone()).is_fine(), "{bad}");
        }
        for unknown in [json!({ "script": "rm" }), json!({ "open": "a", "script": "rm" }), json!({ "copy": "all" })] {
            assert!(serde_json::from_value::<Action>(unknown).is_err());
        }
        assert!(item(json!({ "id": "open.com.apple.TextEdit", "title": "用“文本编辑”打开", "icon": "NSTouchBarTagIconTemplate" })).is_fine());
    }

    #[test]
    fn puts_changes_and_takes_away_only_its_own() {
        let (_keep, base) = scratch("work-menus");
        let folder = base.join("Services");
        let names = |tool: &str| installed(&folder, tool).into_keys().collect::<Vec<_>>();
        // 用户自己的，和别的工具的
        fs::create_dir_all(folder.join("我的.workflow/Contents")).unwrap();
        fs::write(folder.join("我的.workflow/Contents/Info.plist"), "不是清单").unwrap();
        assert!(apply(&folder, "x.other", &[item(json!({}))]).unwrap());
        let first = [item(json!({ "id": "terminal", "title": "在终端打开", "action": { "open": "com.apple.Terminal", "folder": true } })), item(json!({ "id": "a/b".replace('/', "."), "title": "一/项" }))];
        assert!(apply(&folder, "atlas.menu", &first).unwrap());
        assert_eq!(names("atlas.menu"), ["a.b", "terminal"]);
        assert!(!apply(&folder, "atlas.menu", &first).unwrap(), "没变就不动");
        let second = [item(json!({ "id": "terminal", "title": "在终端打开", "action": { "open": "com.googlecode.iterm2", "folder": true } }))];
        assert!(apply(&folder, "atlas.menu", &second).unwrap());
        assert_eq!(names("atlas.menu"), ["terminal"]);
        let flow = folder.join("在终端打开.workflow/Contents/document.wflow");
        assert!(fs::read_to_string(&flow).unwrap().contains("open -b com.googlecode.iterm2"));
        let done = Command::new("/usr/bin/plutil").arg("-lint").arg(&flow).arg(flow.with_file_name("Info.plist")).output().unwrap();
        assert!(done.status.success());
        assert!(apply(&folder, "atlas.menu", &[]).unwrap());
        assert_eq!((names("atlas.menu").len(), names("x.other")), (0, vec!["a".to_owned()]));
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2, "用户的和别人的都还在，没留下临时的");
    }
}
