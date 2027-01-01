//! 资源管理器右键菜单的规则：一项写成注册表里的什么、点了做什么。不碰系统，在 Mac 上也测。
//! 项的写法和 `src/menus.rs`（访达）一样，工具不用分开写。
//!
//! 用的是经典菜单，写在 `HKCU\Software\Classes`，不用管理员。Windows 11 上在“显示更多选项”里：
//! 直接露在第一层的要有程序包身份（MSIX 或稀疏包），Atlas 现在没有。
//! 点了以后运行的是 `atlas-menu.exe`，做什么写在命令行里；工具只能从几种里挑，夹带不了别的命令。
// `atlas-work` 和 `atlas-menu` 各用一部分
#![allow(dead_code)]

use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};

/// 一个工具最多放几项。
pub const MOST: usize = 60;

#[derive(Clone, Debug, Deserialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub on: On,
    pub action: Action,
}
#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum On {
    #[default]
    Any,
    Image,
    Movie,
    Pdf,
    Archive,
}
impl On {
    /// 只在这些文件上出现。都是空的就是哪种都行。
    fn ends(self) -> &'static [&'static str] {
        match self {
            Self::Any => &[],
            Self::Image => &["png", "jpg", "jpeg", "gif", "bmp", "webp", "tif", "tiff", "heic", "heif", "avif", "dng"],
            Self::Movie => &["mp4", "mov", "m4v", "avi", "mkv", "wmv", "webm", "mpg", "mpeg", "3gp", "mts", "m2ts"],
            Self::Pdf => &["pdf"],
            Self::Archive => &["zip", "zipx", "7z", "rar", "tar", "gz", "tgz", "bz2", "tbz", "xz", "txz", "zst", "cab", "iso"],
        }
    }
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Action {
    Command { command: String },
    Open { open: String, #[serde(default)] folder: bool },
    Copy { copy: Copied },
    Create { create: String, name: String },
}
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Copied {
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
/// 能当文件名的一段。
fn named(text: &str) -> bool {
    !text.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|']) && !text.ends_with(['.', ' '])
}
impl Item {
    pub fn is_fine(&self) -> bool {
        let action = match &self.action {
            Action::Command { command } => command.split_once('/').is_some_and(|(tool, command)| plain(tool, 100) && plain(command, 100)),
            // 小写的程序名（`notepad++.exe`），或者商店应用的编号
            Action::Open { open, .. } => open.len() <= 200 && !open.trim().is_empty() && !open.chars().any(char::is_control) && named(open),
            Action::Copy { .. } => true,
            Action::Create { create, name } => plain(create, 12) && readable(name) && named(name) && !name.starts_with('.'),
        };
        action && plain(&self.id, 200) && readable(&self.title)
    }
    /// 写在哪几类东西的菜单里。文件夹里空白的地方也能右键，新建和“在这里打开”放进去。
    fn classes(&self) -> Vec<String> {
        let mut all: Vec<String> = self.on.ends().iter().map(|end| format!(r"SystemFileAssociations\.{end}")).collect();
        if all.is_empty() {
            all.extend(["*".to_owned(), "Directory".to_owned()]);
            if matches!(self.action, Action::Create { .. } | Action::Open { folder: true, .. }) {
                all.push(BLANK.to_owned());
            }
        }
        all
    }
}
const BLANK: &str = r"Directory\Background";
/// 可能写过的每一类，去掉时一处处找。
pub fn everywhere() -> Vec<String> {
    let ends = [On::Image, On::Movie, On::Pdf, On::Archive].into_iter().flat_map(On::ends).map(|end| format!(r"SystemFileAssociations\.{end}"));
    ["*", "Directory", BLANK].map(str::to_owned).into_iter().chain(ends).collect()
}

/// 点了做什么，整个放在命令行里：不用再去查，注册表里别的地方被改了也不会做错。
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Does {
    pub action: Action,
    /// 用哪个程序打开，由 Atlas 找到的，不听工具的。商店应用没有。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub program: Option<String>,
    /// 出错时说中文。
    #[serde(default)]
    pub zh: bool,
}
/// 命令行里不会断开、也不用加引号的写法。
fn packed(does: &Does) -> String {
    serde_json::to_vec(does).unwrap_or_default().iter().map(|byte| format!("{byte:02x}")).collect()
}
pub fn unpacked(text: &str) -> Option<Does> {
    let bytes: Option<Vec<u8>> = text.as_bytes().chunks(2).map(|two| u8::from_str_radix(std::str::from_utf8(two).ok()?, 16).ok()).collect();
    let does: Does = serde_json::from_slice(&bytes?).ok()?;
    // 命令行谁都能写，形状不对的不做
    Item { id: "x".into(), title: "x".into(), on: On::Any, action: does.action.clone() }.is_fine().then_some(does)
}

/// 注册表里的一项：在哪个 `…\shell` 下面、叫什么、写哪些值、运行什么。
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub class: String,
    pub key: String,
    pub values: Vec<(&'static str, String)>,
    pub command: String,
}
/// `runner` 是 `atlas-menu.exe` 的位置，`icon` 是图标在哪个程序里。
pub fn entries(tool: &str, item: &Item, does: &Does, runner: &str, icon: &str) -> Vec<Entry> {
    // `&` 是快捷字母，`@` 开头的会被当成去别的文件里找字
    let title = item.title.trim().replace('&', "&&");
    let title = if title.starts_with('@') { format!(" {title}") } else { title };
    item.classes().into_iter().map(|class| Entry {
        key: format!("Atlas.{tool}.{}", item.id),
        // 选了几个就运行几次，由 `gather` 收成一次；`Player` 最多 100 个，不写只有 15 个
        values: vec![("MUIVerb", title.clone()), ("Icon", format!("\"{icon}\",0")), ("MultiSelectModel", "Player".into()), ("NeverDefault", String::new()), ("AtlasTool", tool.into()), ("AtlasItem", item.id.clone())],
        command: format!("\"{runner}\" do {} \"{}\"", packed(does), if class == BLANK { "%V" } else { "%1" }),
        class,
    }).collect()
}

/// 系统把盘的根写成 `"D:\"`，最后的引号被当成了字，收回来。
pub fn given(path: &str) -> String {
    let path = path.trim_end_matches('"');
    if path.len() == 2 && path.ends_with(':') { format!("{path}\\") } else { path.to_owned() }
}
/// 最后一段。盘的根没有，就是它自己。
pub fn name_of(path: &str) -> &str {
    path.rsplit(['\\', '/']).find(|part| !part.is_empty()).unwrap_or(path)
}
pub fn copied(what: Copied, files: &[String]) -> String {
    files.iter().map(|file| if what == Copied::Name { name_of(file) } else { file }).collect::<Vec<_>>().join("\r\n")
}
/// 叫醒 Atlas 的一条命令，路径按字节编码，什么字符都不会断开。
pub fn link(command: &str, files: &[String]) -> String {
    let code = |file: &String| file.bytes().map(|byte| if byte.is_ascii_alphanumeric() || b"/._~-".contains(&byte) { char::from(byte).to_string() } else { format!("%{byte:02X}") }).collect::<String>();
    let query: Vec<String> = files.iter().map(|file| format!("file={}", code(file))).collect();
    format!("atlas://run/{command}{}{}", if query.is_empty() { "" } else { "?" }, query.join("&"))
}
/// 一条命令行最长 32767 个字，留一点给程序的位置。
pub const LONGEST: usize = 30_000;

/// 在这个文件夹里打开：给什么参数。终端不认“打开这个文件夹”，看它从哪儿启动。
pub fn arguments(program: &str, folder: &str) -> Vec<String> {
    match name_of(program).to_lowercase().as_str() {
        "cmd.exe" | "powershell.exe" | "pwsh.exe" | "git-bash.exe" => vec![],
        "wt.exe" => vec!["-d".into(), folder.into()],
        "wezterm-gui.exe" => vec!["start".into(), "--cwd".into(), folder.into()],
        "alacritty.exe" => vec!["--working-directory".into(), folder.into()],
        _ => vec![folder.into()],
    }
}
/// 选中的都在哪几个文件夹里，不重复。
pub fn folders(files: &[String], is_folder: &dyn Fn(&str) -> bool) -> Vec<String> {
    let mut seen = BTreeSet::new();
    files.iter().map(|file| if is_folder(file) { file.clone() } else { Path::new(file).parent().map_or_else(|| file.clone(), |folder| folder.to_string_lossy().into_owned()) }).filter(|folder| seen.insert(folder.to_lowercase())).collect()
}
/// 新建一个空文件，有同名的加编号。
pub fn create(folder: &Path, name: &str, end: &str) -> io::Result<PathBuf> {
    for n in 1..1000 {
        let path = folder.join(if n > 1 { format!("{name} {n}.{end}") } else { format!("{name}.{end}") });
        match File::create_new(&path) {
            Ok(_) => return Ok(path),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// 选了几个文件，系统就把我们运行几次，一次给一个。先来的那个等一会儿，把后来的收在一起；后来的交了就走，拿到空的。
/// `key` 是哪一项，`quiet` 是多久没有新的就算齐了。
pub fn gather(place: &Path, key: &str, mine: &[String], quiet: Duration) -> io::Result<Option<Vec<String>>> {
    /// 收的那个最多等这么久；放了更久的是上次没做完剩下的。
    const LONG: Duration = Duration::from_secs(4);
    fs::create_dir_all(place)?;
    let lock = File::options().create(true).truncate(false).write(true).open(place.join(format!("{key}.lock")))?;
    let list = place.join(format!("{key}.list"));
    lock.lock()?;
    let old = list.metadata().and_then(|about| about.modified()).ok().and_then(|at| at.elapsed().ok());
    let first = !list.exists() || old.is_some_and(|old| old > LONG * 2);
    let mut file = File::options().create(true).append(!first).write(true).truncate(first).open(&list)?;
    for one in mine {
        writeln!(file, "{}", serde_json::to_string(one)?)?;
    }
    drop(file);
    lock.unlock()?;
    if !first {
        return Ok(None);
    }
    let (started, mut seen) = (Instant::now(), 0);
    loop {
        thread::sleep(quiet);
        lock.lock()?;
        let text = fs::read_to_string(&list)?;
        if text.len() == seen || started.elapsed() > LONG {
            fs::remove_file(&list)?;
            lock.unlock()?;
            let mut known = BTreeSet::new();
            return Ok(Some(text.lines().filter_map(|line| serde_json::from_str::<String>(line).ok()).filter(|one| known.insert(one.clone())).collect()));
        }
        seen = text.len();
        lock.unlock()?;
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn item(more: Value) -> Item {
        let mut all = json!({ "id": "a", "title": "一项", "icon": "NSTouchBarTagIconTemplate", "action": { "copy": "name" } });
        all.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        serde_json::from_value(all).unwrap()
    }
    fn written(one: &Item) -> Vec<Entry> {
        entries("atlas.contextmenu", one, &Does { action: one.action.clone(), program: None, zh: true }, r"C:\Atlas\atlas-menu.exe", r"C:\Atlas\Atlas.exe")
    }

    #[test]
    fn an_item_is_written_where_it_belongs() {
        let classes = |more: Value| written(&item(more)).into_iter().map(|one| one.class).collect::<Vec<_>>();
        assert_eq!(classes(json!({})), ["*", "Directory"]);
        assert_eq!(classes(json!({ "action": { "create": "txt", "name": "未命名" } })), ["*", "Directory", BLANK]);
        assert_eq!(classes(json!({ "on": "pdf" })), [r"SystemFileAssociations\.pdf"]);
        let every = everywhere();
        for on in ["any", "image", "movie", "pdf", "archive"] {
            assert!(classes(json!({ "on": on, "action": { "open": "wt.exe", "folder": true } })).iter().all(|class| every.contains(class)), "写得进去就要找得回来");
        }
        let all = written(&item(json!({ "title": "复制 & 粘贴", "action": { "create": "md", "name": "未命名" } })));
        assert_eq!((all[0].key.as_str(), all[0].values[0].1.as_str()), ("Atlas.atlas.contextmenu.a", "复制 && 粘贴"));
        assert!(all[0].command.starts_with("\"C:\\Atlas\\atlas-menu.exe\" do 7b") && all[0].command.ends_with(" \"%1\"") && all[2].command.ends_with(" \"%V\""));
        assert_eq!(written(&item(json!({ "title": "@shell32.dll,-1" })))[0].values[0].1, " @shell32.dll,-1");
    }

    #[test]
    fn what_to_do_survives_the_command_line() {
        for action in [json!({ "create": "txt", "name": "it's `id` %PATH% 未命名" }), json!({ "open": "notepad++.exe" }), json!({ "open": "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App", "folder": true }), json!({ "command": "atlas.images/shrink" }), json!({ "copy": "path" })] {
            let does = Does { action: serde_json::from_value(action).unwrap(), program: Some(r"C:\a b\x.exe".into()), zh: true };
            let text = packed(&does);
            assert!(text.bytes().all(|byte| byte.is_ascii_hexdigit()));
            assert_eq!(unpacked(&text), Some(does));
        }
        assert!(unpacked("").is_none() && unpacked("zz").is_none() && unpacked("7b7d").is_none() && unpacked("中文").is_none());
        let bad = Does { action: Action::Create { create: "txt".into(), name: r"..\x".into() }, program: None, zh: false };
        assert_eq!(unpacked(&packed(&bad)), None);
    }

    #[test]
    fn nothing_else_can_be_slipped_in() {
        for bad in [
            json!({ "action": { "open": "a\\b.exe" } }), json!({ "action": { "open": "a\" b" } }), json!({ "action": { "open": " " } }), json!({ "action": { "command": "x" } }), json!({ "action": { "command": "a/b?file=/x" } }),
            json!({ "action": { "create": "txt; rm", "name": "x" } }), json!({ "action": { "create": "txt", "name": "..\\x" } }), json!({ "action": { "create": "txt", "name": "a:b" } }), json!({ "id": "..\\x" }), json!({ "id": "" }), json!({ "title": "a\nb" }), json!({ "title": " " }),
        ] {
            assert!(!item(bad.clone()).is_fine(), "{bad}");
        }
        for unknown in [json!({ "script": "rm" }), json!({ "open": "a", "program": "C:\\x.exe" }), json!({ "copy": "all" })] {
            assert!(serde_json::from_value::<Action>(unknown).is_err());
        }
        assert!(item(json!({ "id": "open.notepad++.exe".replace('+', "-"), "title": "用“Notepad++”打开", "action": { "open": "notepad++.exe" } })).is_fine());
    }

    #[test]
    fn paths_come_through_whole() {
        assert_eq!((given("D:\""), given(r"D:\图"), given("D:")), (r"D:\".into(), r"D:\图".into(), r"D:\".into()));
        let files = [r"C:\甲 乙\一 1&2.png".to_owned(), r"D:\".to_owned()];
        assert_eq!(copied(Copied::Name, &files), "一 1&2.png\r\nD:");
        assert_eq!(copied(Copied::Path, &files), files.join("\r\n"));
        assert_eq!(link("atlas.images/shrink", &[r"C:\a b\1&2%.png".into(), r"C:\图".into()]), "atlas://run/atlas.images/shrink?file=C%3A%5Ca%20b%5C1%262%25.png&file=C%3A%5C%E5%9B%BE");
        assert_eq!(link("a/b", &[]), "atlas://run/a/b");
        assert_eq!(arguments(r"C:\x\WT.exe", r"D:\a"), ["-d", r"D:\a"]);
        assert!(arguments(r"C:\Windows\System32\cmd.exe", r"D:\a").is_empty());
        assert_eq!(folders(&["/a/1".into(), "/a/2".into(), "/B".into()], &|one| one == "/B"), ["/a", "/B"]);
    }

    #[test]
    fn many_runs_become_one() {
        let place = tool::Scratch::new("menu-gather");
        let quiet = Duration::from_millis(300);
        let all: Vec<_> = (0..12).map(|n| {
            let folder = place.0.clone();
            thread::spawn(move || { thread::sleep(Duration::from_millis(n * 15)); gather(&folder, "k", &[format!("图 {n}")], quiet).unwrap() })
        }).collect();
        let done: Vec<Vec<String>> = all.into_iter().filter_map(|line| line.join().unwrap()).collect();
        assert_eq!(done.len(), 1, "只有先来的那个做");
        assert_eq!(done[0].iter().collect::<BTreeSet<_>>().len(), 12);
        assert_eq!(gather(&place.0, "k", &["又来".into()], Duration::from_millis(5)).unwrap(), Some(vec!["又来".to_owned()]), "下一次从头来");
        assert!(!place.0.join("k.list").exists(), "名单不留在硬盘上");
    }

    #[test]
    fn a_new_file_covers_nothing() {
        let place = tool::Scratch::new("menu-create");
        let names: Vec<_> = (0..3).map(|_| create(&place.0, "未命名", "txt").unwrap().file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["未命名.txt", "未命名 2.txt", "未命名 3.txt"]);
        assert!(create(&place.0.join("没有"), "x", "txt").is_err());
    }
}
