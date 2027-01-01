//! 一个文件夹、一个注册表项是不是某个应用留下的，只算不碰系统。
//!
//! Windows 的应用没有统一的编号，多半只能看名字，所以比 Mac 更小心：只有名字对得上的都算“多半”，不替用户勾；
//! 名字太短、太常见的不列；公司的文件夹不整个列，只看里面同名的那个；别的应用也用得上的归“共用”；系统和微软的一律不列。

use std::{fs, path::{Path, PathBuf}};

use serde_json::{Value, json};

use super::apps_rules::{bare, own_folder};

/// 系统的、微软的、显卡驱动的、安装器公用的。不管哪个应用叫这个名字都不碰。
const NEVER: &[&str] = &[
    "microsoft", "microsoftcorporation", "microsoftshared", "microsoftnet", "microsoftsdks", "microsoftedge", "windows", "windowsnt", "windowsapps", "windowsdefender", "windowspowershell", "windowssecurity", "packages", "packagecache",
    "programs", "commonfiles", "common", "shared", "temp", "tmp", "cache", "caches", "history", "virtualstore", "crashdumps", "connecteddevicesplatform", "comms", "d3dscache", "publishers", "peerdistrepub", "placeholdertilelogofolder",
    "squirreltemp", "installshield", "installshieldinstallationinformation", "uninstallinformation", "applicationdata", "startmenu", "desktop", "documents", "templates", "ssh", "regid199112commicrosoft", "softwaredistribution", "usoshared", "usoprivate",
    "modifiablewindowsapps", "referenceassemblies", "msbuild", "dotnet", "intel", "nvidia", "nvidiacorporation", "amd", "ati", "realtek", "khronos", "classes", "clients", "policies", "registeredapplications", "wow6432node", "odbc", "partner", "setup",
    "appdatalow", "javasoft", "openssh", "syncintegrationclients", "netscape", "defaultuserenvironment", "internetexplorer", "systemcertificates", "atlas",
];
/// 单看说明不了是谁的。只在公司的文件夹里、公司也对得上时才认其中一部分，见 `judge`。
const COMMON: &[&str] = &[
    "account", "admin", "agent", "app", "application", "applications", "apps", "assistant", "audio", "backup", "base", "beta", "bin", "browser", "calculator", "calendar", "camera", "chat", "client", "clock", "cloud", "code", "color", "config", "connect", "console",
    "control", "controller", "core", "crashpad", "data", "database", "demo", "designer", "dev", "display", "docs", "download", "downloader", "downloads", "draw", "drive", "driver", "drivers", "editor", "engine", "explorer", "file", "files", "fonts", "game", "games",
    "graphics", "help", "helper", "home", "host", "image", "images", "input", "install", "installer", "java", "keyboard", "launcher", "library", "link", "local", "lock", "logs", "mail", "main", "manager", "maps", "media", "meet", "meeting", "messenger", "mobile",
    "monitor", "mouse", "movies", "music", "network", "news", "node", "note", "notepad", "notes", "office", "online", "paint", "password", "passwords", "photo", "photos", "player", "plugins", "portable", "power", "preferences", "print", "printer", "profile", "profiles",
    "program", "project", "projects", "python", "reader", "recorder", "remote", "resources", "roaming", "run", "runtime", "scan", "screen", "screenshot", "sdk", "search", "security", "server", "service", "services", "settings", "share", "shell", "software", "sound",
    "start", "startup", "storage", "store", "studio", "support", "sync", "system", "team", "teams", "terminal", "test", "text", "tool", "toolbox", "toolkit", "tools", "translate", "translator", "tray", "uninstall", "uninstaller", "update", "updater", "updates", "user", "users",
    "utilities", "utility", "video", "videos", "view", "viewer", "vpn", "wallpaper", "weather", "web", "widget", "widgets", "work", "workspace", "应用", "工具", "工具箱", "游戏", "数据", "设置", "下载", "音乐", "视频", "图片", "文件", "备份", "日志", "助手", "浏览器", "播放器", "输入法",
];

/// 比名字用的：不分大小写，空格、点、横线都不算。加号和井号留着，`Notepad++` 不是 `Notepad`。
pub fn plain(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric() || "+#".contains(*c)).flat_map(char::to_lowercase).collect()
}
fn han(text: &str) -> bool {
    text.chars().any(|c| !c.is_ascii())
}
/// 名字够不够特别，单看就能认。
fn distinct(name: &str) -> bool {
    let long = name.chars().count();
    (long >= 4 || long >= 2 && han(name)) && !name.chars().all(|c| c.is_ascii_digit()) && ![NEVER, COMMON].iter().any(|all| all.contains(&name))
}
/// 公司的名字，去掉后面的“有限公司”。太短、太常见的当作没写。
fn maker(publisher: &str) -> String {
    const ENDS: &[&str] = &["inc", "incorporated", "llc", "ltd", "limited", "gmbh", "corp", "corporation", "co", "company", "ab", "ag", "sa", "sas", "sarl", "srl", "spa", "bv", "oy", "as", "aps", "pty", "plc", "kg", "sro", "pte", "ohg", "ug"];
    let mut words: Vec<String> = publisher.split(|c: char| c.is_whitespace() || ",()（）".contains(c)).map(plain).filter(|word| !word.is_empty()).collect();
    while words.len() > 1 && words.last().is_some_and(|word| ENDS.contains(&word.as_str())) {
        words.pop();
    }
    let name = words.concat();
    let name = ["股份有限公司", "有限责任公司", "有限公司"].iter().find_map(|end| name.strip_suffix(end)).unwrap_or(&name);
    if name.chars().count() >= 3 && !COMMON.contains(&name) { name.to_owned() } else { String::new() }
}

/// 一个装着的应用，认东西时要用的。
#[derive(Clone, Debug, Default)]
pub struct Who {
    /// 给用户看的名字。
    pub title: String,
    /// 去掉版本的名字，再加上去掉公司的、程序文件的。
    names: Vec<String>,
    /// 头一个，用来认是不是同一个应用装了两份。
    own: String,
    maker: String,
    /// 它自己的编号，全世界只有一个的才算。
    id: Option<String>,
    pub folder: Option<String>,
    pub program: Option<String>,
}
impl Who {
    /// `key` 是它在卸载记录里的名字。
    pub fn new(title: &str, key: &str, publisher: &str, folder: Option<&str>, program: Option<&str>) -> Self {
        let (own, maker) = (plain(&bare(title)), maker(publisher));
        let stem = program.and_then(|path| path.rsplit(['\\', '/']).next()).map(|file| plain(file.rsplit_once('.').map_or(file, |(stem, _)| stem))).filter(|stem| distinct(stem));
        let short = own.strip_prefix(maker.as_str()).filter(|rest| !maker.is_empty() && !rest.is_empty()).map(str::to_owned);
        let mut names = vec![own.clone()];
        names.extend(short.into_iter().chain(stem));
        let low = key.to_lowercase();
        // 一长串编号（带不带括号都有）或者 `com.example.app`。别的多半就是名字
        let bytes = low.strip_prefix('{').and_then(|low| low.strip_suffix('}')).unwrap_or(&low).as_bytes();
        let code = bytes.len() == 36 && bytes.iter().enumerate().all(|(n, c)| if [8, 13, 18, 23].contains(&n) { *c == b'-' } else { c.is_ascii_hexdigit() });
        let domain = low.split('.').count() >= 3 && low.split('.').all(|part| part.starts_with(|c: char| c.is_ascii_lowercase()) && part.chars().all(|c| c.is_ascii_alphanumeric() || "-_".contains(c)));
        let id = (code || domain && !low.starts_with("com.microsoft.")).then_some(low);
        Self { title: title.to_owned(), names, own, maker, id, folder: folder.map(str::to_owned), program: program.map(str::to_owned) }
    }
    fn named(&self, name: &str) -> bool {
        self.names.iter().any(|one| one == name)
    }
    /// 这一层是公司的文件夹：不列它自己，往里看一层。
    pub fn makes(&self, name: &str) -> bool {
        let name = plain(name);
        !self.maker.is_empty() && name == self.maker && !NEVER.contains(&name.as_str())
    }
    /// 这个程序是它的：就是它，或者在它自己的文件夹里。
    pub fn runs(&self, path: &str, shared: &[String]) -> bool {
        self.program.as_ref().is_some_and(|program| program.eq_ignore_ascii_case(path)) || self.folder.as_ref().is_some_and(|folder| own_folder(folder, shared) && inside(path, folder))
    }
}
/// 在这个文件夹里面，不算它自己。
pub fn inside(path: &str, folder: &str) -> bool {
    path.to_lowercase().starts_with(&format!("{}\\", folder.trim_end_matches('\\').to_lowercase()))
}
/// 一样，或者一个在另一个里面。
pub fn touches(a: &str, b: &str) -> bool {
    a.trim_end_matches('\\').eq_ignore_ascii_case(b.trim_end_matches('\\')) || inside(a, b) || inside(b, a)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Sort {
    Own,
    Maybe,
    Shared,
}
impl Sort {
    pub fn word(self) -> &'static str {
        match self { Self::Own => "own", Self::Maybe => "maybe", Self::Shared => "shared" }
    }
}
/// 是它的哪一种，和凭什么。写法照 `sdk/src/apps.ts` 的 `Leftover`。
pub type Found = (Sort, Value);

/// 放东西的地方里的一项。
pub struct Spot<'a> {
    pub name: &'a str,
    /// 在哪个公司的文件夹里；直接放着的没有。
    pub under: Option<&'a str>,
    /// 完整的位置。
    pub place: &'a str,
    /// 里面头一层各叫什么。
    pub holds: &'a [String],
}
/// 是不是 `me` 留下的。认不出、不该碰的是空的。
pub fn judge(spot: &Spot, me: &Who, others: &[Who]) -> Option<Found> {
    let name = plain(spot.name);
    if NEVER.contains(&name.as_str()) || spot.under.is_some_and(|under| NEVER.contains(&plain(under).as_str())) {
        return None;
    }
    let low = spot.name.to_lowercase();
    let by_id = me.id.as_ref() == Some(&low);
    let by_name = me.named(&name) && match spot.under {
        // 公司也对得上，名字短一点也认；“更新”“公用”这种还是不认
        Some(under) => me.makes(under) && name.chars().count() >= 2 && !COMMON.contains(&name.as_str()),
        None => distinct(&name),
    };
    if !by_id && !by_name {
        return None;
    }
    let holds: Vec<String> = spot.holds.iter().map(|one| plain(one)).collect();
    for other in others {
        // 32 位和 64 位、新旧两版都装着，数据是一起用的
        if other.own == me.own || by_id && other.id == me.id {
            return Some((Sort::Shared, json!({ "kind": "copy" })));
        }
        let lives = [&other.folder, &other.program].into_iter().flatten().any(|path| touches(path, spot.place));
        let inner = spot.under.is_none() && other.names.iter().any(|one| distinct(one) && holds.contains(one));
        let company = spot.under.is_none() && other.maker == name;
        if other.named(&name) || lives || inner || company {
            return Some((Sort::Shared, json!({ "kind": "group", "by": other.title })));
        }
    }
    Some(if by_id { (Sort::Own, json!({ "kind": "id" })) } else { (Sort::Maybe, json!({ "kind": "name" })) })
}
/// 在一个放东西的地方里找。`kids` 给出一个位置里有哪些文件夹（或者键），文件夹和注册表都用它。
/// 公司的文件夹往里看一层；名字就是公司名字的应用，没有同公司的别的应用时才算它自己的。
pub fn search(root: &str, kids: &dyn Fn(&str) -> Vec<String>, me: &Who, others: &[Who]) -> Vec<(String, Found)> {
    let mut out = vec![];
    for name in kids(root) {
        let place = format!("{}\\{name}", root.trim_end_matches('\\'));
        let company = me.makes(&name);
        if !(company && others.iter().any(|one| one.makes(&name))) {
            let spot = |holds| judge(&Spot { name: &name, under: None, place: &place, holds }, me, others);
            // 名字对得上才去看里面
            if spot(&[]).is_some() {
                out.extend(spot(&kids(&place)).map(|found| (place, found)));
                continue;
            }
        }
        if company {
            out.extend(kids(&place).into_iter().filter_map(|one| {
                let inner = format!("{place}\\{one}");
                let found = judge(&Spot { name: &one, under: Some(&name), place: &inner, holds: &[] }, me, others)?;
                Some((inner, found))
            }));
        }
    }
    out
}
/// 装它的那个文件夹。用户自己挑的地方可能还放着别的，名字对不上就不敢说全是它的。
pub fn home(folder: &str, me: &Who, others: &[Who], shared: &[String]) -> Option<Found> {
    let name = plain(folder.trim_end_matches('\\').rsplit('\\').next()?);
    if !own_folder(folder, shared) || NEVER.contains(&name.as_str()) {
        return None;
    }
    if let Some(other) = others.iter().find(|one| [&one.folder, &one.program].into_iter().flatten().any(|path| touches(path, folder))) {
        return Some((Sort::Shared, if other.own == me.own { json!({ "kind": "copy" }) } else { json!({ "kind": "group", "by": other.title }) }));
    }
    let own = me.named(&name) && !COMMON.contains(&name.as_str()) || me.id.as_ref().is_some_and(|id| plain(id) == name);
    Some((if own { Sort::Own } else { Sort::Maybe }, json!({ "kind": "app" })))
}

/// 里面可能有用户自己的东西。写法和 Mac 一样。
pub fn dear(file: &str) -> Option<&'static str> {
    let low = file.to_lowercase();
    match low.rsplit_once('.').map_or("", |(_, end)| end) {
        "gguf" | "ggml" | "safetensors" | "ckpt" => return Some("models"),
        "vmwarevm" | "vmdk" | "qcow2" | "vdi" | "vhd" | "vhdx" | "hdd" | "avhdx" => return Some("machines"),
        _ => {}
    }
    match low.as_str() {
        "steamapps" | "drive_c" | "saves" | "savegames" | "saved games" => Some("games"),
        "login data" | "places.sqlite" | "logins.json" => Some("browser"),
        _ => None,
    }
}
/// 整个应用就是干这个的，它的东西一律不替用户勾。
pub fn whole(me: &Who, browser: bool) -> Option<&'static str> {
    let is = |all: &[&str]| all.iter().any(|one| me.maker == *one || me.named(one));
    if browser {
        Some("browser")
    } else if is(&["steam", "valve", "epicgames", "epicgameslauncher", "gogcom", "goggalaxy", "blizzardentertainment", "battlenet", "riotgames", "eaapp", "electronicarts", "ubisoft", "ubisoftconnect", "rockstargames", "mojang", "minecraftlauncher", "prismlauncher", "roblox", "itch", "playnite"]) {
        Some("games")
    } else if is(&["vmware", "vmwareworkstation", "oraclevirtualbox", "oraclevmvirtualbox", "virtualbox", "docker", "dockerdesktop", "podmandesktop", "bluestacks", "noxplayer", "ldplayer", "qemu"]) {
        Some("machines")
    } else if is(&["ollama", "lmstudio", "jan", "gpt4all", "msty", "comfyui"]) {
        Some("models")
    } else {
        None
    }
}
/// 一样东西有多大，顺便看每个名字。替身不跟着走。有一处看不了就说不知道：那里有什么说不准。
pub fn weigh(place: &Path, stopped: &dyn Fn() -> bool, seen: &mut dyn FnMut(&str)) -> Option<u64> {
    let about = place.symlink_metadata().ok()?;
    if !about.is_dir() {
        return Some(about.len());
    }
    let (mut total, mut left): (u64, Vec<PathBuf>) = (0, vec![place.into()]);
    while let Some(folder) = left.pop() {
        for one in fs::read_dir(folder).ok()? {
            if stopped() {
                return None;
            }
            let one = one.ok()?;
            seen(&one.file_name().to_string_lossy());
            let about = one.metadata().ok()?;
            if about.is_dir() { left.push(one.path()) } else { total += about.len() }
        }
    }
    Some(total)
}

// ---- 注册表 ----

pub const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// 32 位程序的那一份，直接写明在哪，不靠系统转。
pub const RUN_32: &str = r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run";
/// 注册表里的一项，写成 `HKCU\Software\某某`；一个键里的一个值写成 `键\\值`，键的名字里不会有斜杠，所以分得开。
#[derive(Clone, Debug, PartialEq)]
pub struct Key {
    /// 整台电脑的，不只是这个用户的。
    pub machine: bool,
    pub path: String,
    pub value: Option<String>,
}
impl Key {
    pub fn of(text: &str) -> Option<Self> {
        let (root, rest) = text.split_once('\\')?;
        let machine = match root { "HKCU" => false, "HKLM" => true, _ => return None };
        let (path, value) = rest.split_once("\\\\").map_or((rest, None), |(path, value)| (path, Some(value.to_owned())));
        Some(Self { machine, path: path.to_owned(), value })
    }
    pub fn text(&self) -> String {
        let root = if self.machine { "HKLM" } else { "HKCU" };
        self.value.as_ref().map_or_else(|| format!("{root}\\{}", self.path), |value| format!("{root}\\{}\\\\{value}", self.path))
    }
    /// 只许动 `Software` 下面一两层的，和开机启动里的一条。
    pub fn safe(&self) -> bool {
        if self.value.is_some() {
            return [RUN, RUN_32].iter().any(|run| self.path.eq_ignore_ascii_case(run));
        }
        let mut parts: Vec<&str> = self.path.split('\\').collect();
        if !parts.remove(0).eq_ignore_ascii_case("Software") {
            return false;
        }
        if self.machine && parts.first().is_some_and(|part| part.eq_ignore_ascii_case("WOW6432Node")) {
            parts.remove(0);
        }
        matches!(parts.len(), 1 | 2) && parts.iter().all(|part| !part.is_empty() && !NEVER.contains(&plain(part).as_str()))
    }
}
/// 文件只许动：几个放东西的地方里一两层深的，和开始菜单里的快捷方式。
pub fn safe_file(path: &str, places: &[String], menus: &[String]) -> bool {
    let parts: Vec<&str> = path.split('\\').collect();
    if parts.iter().any(|part| [".", ".."].contains(part)) || path.contains('/') {
        return false;
    }
    let rest = |root: &String| inside(path, root).then(|| path[root.trim_end_matches('\\').len() + 1..].split('\\').collect::<Vec<_>>());
    places.iter().filter_map(rest).any(|parts| parts.len() <= 2 && parts.iter().all(|part| !part.is_empty() && !NEVER.contains(&plain(part).as_str()))) || path.to_lowercase().ends_with(".lnk") && menus.iter().any(|menu| inside(path, menu))
}

/// 一个键和它里面的值：名字、种类、内容。
#[derive(Clone, Debug, PartialEq)]
pub struct Section {
    pub path: String,
    pub values: Vec<(String, u32, Vec<u8>)>,
}
/// 写成系统认的 `.reg`：用户自己双击也能放回去。写不进去的名字（带换行）是空的，那就不能删。
pub fn reg_text(machine: bool, all: &[Section]) -> Option<String> {
    let bad = |text: &str| text.contains(['\r', '\n', '\0']);
    let mut out = "Windows Registry Editor Version 5.00\r\n".to_owned();
    for one in all {
        if bad(&one.path) {
            return None;
        }
        out += &format!("\r\n[{}\\{}]\r\n", if machine { "HKEY_LOCAL_MACHINE" } else { "HKEY_CURRENT_USER" }, one.path);
        for (name, kind, bytes) in &one.values {
            if bad(name) {
                return None;
            }
            let name = if name.is_empty() { "@".into() } else { format!("\"{}\"", name.replace('\\', "\\\\").replace('"', "\\\"")) };
            // 一律按字节写，什么种类都不会走样
            let kind = if *kind == 3 { "hex".into() } else { format!("hex({kind:x})") };
            out += &format!("{name}={kind}:{}\r\n", bytes.iter().map(|byte| format!("{byte:02x}")).collect::<Vec<_>>().join(","));
        }
    }
    Some(out)
}
/// 系统要这种写法：前面两个字节说明是 UTF-16。
pub fn utf16(text: &str) -> Vec<u8> {
    [0xfeff].into_iter().chain(text.encode_utf16()).flat_map(u16::to_le_bytes).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn who(title: &str, publisher: &str) -> Who {
        Who::new(title, "", publisher, None, None)
    }
    fn at(title: &str, publisher: &str, program: &str) -> Who {
        Who::new(title, "", publisher, program.rsplit_once('\\').map(|(folder, _)| folder), Some(program))
    }
    /// 直接放着的。
    fn ask(name: &str, holds: &[&str], me: &Who, others: &[Who]) -> Option<(Sort, String)> {
        let holds: Vec<String> = holds.iter().map(|one| (*one).to_owned()).collect();
        judge(&Spot { name, under: None, place: &format!("C:\\Data\\{name}"), holds: &holds }, me, others).map(short)
    }
    /// 公司文件夹里的。
    fn deep(under: &str, name: &str, me: &Who, others: &[Who]) -> Option<(Sort, String)> {
        judge(&Spot { name, under: Some(under), place: &format!("C:\\Data\\{under}\\{name}"), holds: &[] }, me, others).map(short)
    }
    fn short((sort, proof): Found) -> (Sort, String) {
        (sort, [&proof["kind"], &proof["by"]].iter().filter_map(|one| one.as_str()).collect::<Vec<_>>().join(" "))
    }
    fn maybe() -> Option<(Sort, String)> {
        Some((Sort::Maybe, "name".into()))
    }
    fn group(by: &str) -> Option<(Sort, String)> {
        Some((Sort::Shared, format!("group {by}")))
    }

    #[test]
    fn a_name_alone_is_only_a_maybe() {
        let obs = who("OBS Studio 30.2 (64-bit)", "OBS Project");
        assert_eq!((ask("obs-studio", &[], &obs, &[]), ask("OBS Studio", &[], &obs, &[])), (maybe(), maybe()));
        for other in ["obs", "OBS Studio Beta", "obs-studio-plugins", "Studio", "OBS Project"] {
            assert_eq!(ask(other, &[], &obs, &[]), None, "{other}");
        }
        // 中文名两个字就够，一个字不够
        assert_eq!((ask("微信", &[], &who("微信", "腾讯科技(深圳)有限公司"), &[]), ask("图", &[], &who("图", ""), &[])), (maybe(), None));
    }

    #[test]
    fn short_and_common_names_are_left_out() {
        for name in ["Go", "R", "Git", "Zed", "360", "2048", "Notes", "Player", "Launcher", "Code", "Update", "设置", "浏览器", "Python 3.12"] {
            assert_eq!(ask(name, &[], &who(name, "Someone"), &[]), None, "{name}");
        }
        // 加号不能丢：不是同一个
        assert_eq!((ask("Notepad++", &[], &who("Notepad++ (64-bit x64)", "Notepad++ Team"), &[]), ask("Notepad", &[], &who("Notepad++", ""), &[])), (maybe(), None));
        // 程序文件叫 launcher.exe 的到处都是
        let suite = at("Foo Suite", "Foo", r"C:\Program Files\Foo Suite\launcher.exe");
        assert_eq!((ask("launcher", &[], &suite, &[]), ask("Foo Suite", &[], &suite, &[])), (None, maybe()));
    }

    #[test]
    fn the_system_is_never_listed() {
        for name in ["Microsoft", "Windows", "Packages", "Package Cache", "Temp", "NVIDIA Corporation", "Intel", "Common Files", "Classes", "Policies", "Microsoft Edge", "CrashDumps"] {
            assert_eq!(ask(name, &[], &who(name, name), &[]), None, "{name}");
            assert_eq!(deep(name, "Something Long", &who("Something Long", name), &[]), None, "{name}");
        }
        assert!(!who("Visual Studio Code", "Microsoft Corporation").makes("Microsoft"));
    }

    #[test]
    fn a_company_folder_is_opened_not_taken() {
        let chrome = at("Google Chrome", "Google LLC", r"C:\Program Files\Google\Chrome\Application\chrome.exe");
        let drive = at("Google Drive", "Google LLC", r"C:\Program Files\Google\Drive File Stream\GoogleDriveFS.exe");
        assert!(chrome.makes("Google") && !chrome.makes("Chrome") && !chrome.makes("Mozilla"));
        assert_eq!(ask("Google", &["Chrome", "DriveFS"], &chrome, std::slice::from_ref(&drive)), None, "整个公司的不列");
        assert_eq!(deep("Google", "Chrome", &chrome, std::slice::from_ref(&drive)), maybe());
        // 同一个公司的另一个应用、公用的、更新程序
        for other in ["DriveFS", "Common", "Update", "CrashReports", "Chrome Beta"] {
            assert_eq!(deep("Google", other, &chrome, std::slice::from_ref(&drive)), None, "{other}");
        }
        assert_eq!(deep("Mozilla", "Chrome", &chrome, &[]), None, "公司对不上");
        // 在公司的文件夹里，短一点也认；太常见的还是不认
        assert_eq!((deep("Acme", "Go", &who("Acme Go", "Acme Inc."), &[]), deep("Acme", "Player", &who("Acme Player", "Acme Inc."), &[])), (maybe(), None));
    }

    #[test]
    fn an_app_named_after_its_company() {
        let spotify = who("Spotify", "Spotify AB");
        assert_eq!(ask("Spotify", &["Data", "Users"], &spotify, &[]), maybe());
        // 同一个公司还有别的应用，这个文件夹就是大家的
        assert_eq!(ask("Spotify", &[], &spotify, &[who("Spotify Studio", "Spotify AB")]), group("Spotify Studio"));
        // 里面有别的应用的文件夹，或者别的应用就装在里面
        assert_eq!(ask("Acme", &["Paintbox"], &who("Acme", ""), &[who("Paintbox", "Other")]), group("Paintbox"));
        assert_eq!(ask("Acme", &[], &who("Acme", ""), &[at("Else", "", r"C:\Data\Acme\bin\else.exe")]), group("Else"));
        assert_eq!(ask("Acme", &["Data"], &who("Acme", ""), &[who("Data", "")]), maybe(), "名字太常见的不能拿来当别人");
    }

    #[test]
    fn looks_one_level_into_the_company() {
        let tree = [(r"D:\", vec!["Google", "Spotify", "Paintbox", "Microsoft"]), (r"D:\Google", vec!["Chrome", "Drive", "Common"]), (r"D:\Spotify", vec!["Data"]), (r"D:\Paintbox", vec!["brushes"])];
        let kids = |place: &str| tree.iter().find(|(name, _)| *name == place).map(|(_, all)| all.iter().map(|one| (*one).to_owned()).collect()).unwrap_or_default();
        let ask = |me: &Who, others: &[Who]| search(r"D:\", &kids, me, others).into_iter().map(|(place, found)| format!("{place} {}", short(found).0.word())).collect::<Vec<_>>();
        let (chrome, spotify) = (who("Google Chrome", "Google LLC"), who("Spotify", "Spotify AB"));
        assert_eq!(ask(&chrome, std::slice::from_ref(&spotify)), [r"D:\Google\Chrome maybe"]);
        assert_eq!(ask(&spotify, std::slice::from_ref(&chrome)), [r"D:\Spotify maybe"]);
        // 同一个公司还有别的：整个文件夹不列，里面也没有同名的
        assert_eq!(ask(&spotify, &[who("Spotify Studio", "Spotify AB")]), Vec::<String>::new());
        assert_eq!(ask(&who("Paintbox", ""), &[who("Brushes", "")]), [r"D:\Paintbox shared"]);
        assert_eq!(ask(&who("Microsoft Paintbrush", "Microsoft Corporation"), &[]), Vec::<String>::new());
    }

    #[test]
    fn what_others_use_is_shared() {
        let old = who("Blender 3.6", "Blender Foundation");
        assert_eq!(ask("Blender", &[], &old, &[who("Blender 4.2", "Blender Foundation")]), Some((Sort::Shared, "copy".into())));
        // 程序文件同名的两个应用
        let (a, b) = (at("Alpha", "", r"C:\A\mpvnet.exe"), at("Beta Player", "", r"C:\B\mpvnet.exe"));
        assert_eq!(ask("mpvnet", &[], &a, &[b]), group("Beta Player"));
    }

    #[test]
    fn its_own_number_is_certain() {
        let code = "{1F2A0000-008C-0000-1000-0000000FF1CE}";
        let by = |key: &str| Who::new("画图工具", key, "", None, None);
        assert_eq!(ask(code, &[], &by(&code.to_lowercase()), &[]), Some((Sort::Own, "id".into())));
        assert_eq!(ask("com.example.Paint", &[], &by("com.example.paint"), &[]), Some((Sort::Own, "id".into())));
        assert_eq!(ask("com.example.Paint", &[], &by("com.example.paint"), &[by("com.example.paint")]), Some((Sort::Shared, "copy".into())));
        let bare = "0b2b7a3c-1111-5222-8333-abcdefabcdef";
        assert_eq!(ask(bare, &[], &by(bare), &[]), Some((Sort::Own, "id".into())));
        for key in ["{画图画图画图画图画图画图}", "Paintbox", "7-Zip", "paint.net", "app 1.2.3", "{1F2A}_is1", "com.microsoft.thing"] {
            assert_eq!(ask(key, &[], &by(key), &[]), None, "{key}");
        }
    }

    #[test]
    fn knows_the_folder_it_was_installed_to() {
        let shared = [r"C:\Program Files".to_owned(), r"C:\Users\me".into()];
        let ask = |folder: &str, me: &Who, others: &[Who]| home(folder, me, others, &shared).map(short);
        let me = who("7-Zip 24.08", "Igor Pavlov");
        let app = |sort| Some((sort, "app".to_owned()));
        assert_eq!((ask(r"C:\Program Files\7-Zip\", &me, &[]), ask(r"D:\Tools", &me, &[]), ask(r"D:\Apps\bin", &me, &[])), (app(Sort::Own), app(Sort::Maybe), app(Sort::Maybe)));
        assert_eq!(ask(r"D:\Tools", &me, &[at("Else", "", r"D:\Tools\else\a.exe")]), group("Else"));
        assert_eq!(ask(r"D:\Suite\One", &who("One App", ""), &[Who::new("Whole Suite", "", "", Some(r"D:\Suite"), None)]), group("Whole Suite"));
        assert_eq!((ask(r"C:\Program Files", &me, &[]), ask(r"C:\", &me, &[]), ask(r"D:\Microsoft", &me, &[])), (None, None, None));
    }

    #[test]
    fn knows_what_starts_it() {
        let (me, shared) = (at("Foo", "", r"C:\Apps\Foo\foo.exe"), [r"C:\Program Files".to_owned()]);
        assert!(me.runs(r"c:\apps\foo\FOO.exe", &shared) && me.runs(r"C:\Apps\Foo\bin\update.exe", &shared));
        assert!(!me.runs(r"C:\Apps\Foobar\foo.exe", &shared) && !me.runs(r"C:\Apps\Foo", &shared));
        // 程序直接放在大家的文件夹里，旁边的不是它的
        let loose = at("Foo", "", r"C:\Program Files\foo.exe");
        assert!(loose.runs(r"C:\Program Files\foo.exe", &shared) && !loose.runs(r"C:\Program Files\Else\else.exe", &shared));
    }

    #[test]
    fn spots_what_people_would_miss() {
        assert_eq!((dear("a.GGUF"), dear("disk.vhdx"), dear("steamapps"), dear("Login Data"), dear("settings.json")), (Some("models"), Some("machines"), Some("games"), Some("browser"), None));
        assert_eq!((whole(&who("Steam", "Valve Corporation"), false), whole(&who("Docker Desktop", "Docker Inc."), false), whole(&who("LM Studio 0.3", ""), false)), (Some("games"), Some("machines"), Some("models")));
        assert_eq!((whole(&who("Foo", ""), true), whole(&who("Foo", ""), false)), (Some("browser"), None));
    }

    #[test]
    fn weighs_and_looks_inside() {
        let (_keep, base) = crate::tests::scratch("win-leftover-weigh");
        fs::create_dir_all(base.join("a/里")).unwrap();
        fs::write(base.join("a/里/x.gguf"), [0; 7]).unwrap();
        fs::write(base.join("a/b"), [0; 3]).unwrap();
        let mut seen = vec![];
        assert_eq!(weigh(&base.join("a"), &|| false, &mut |name| seen.push(name.to_owned())), Some(10));
        seen.sort();
        assert_eq!(seen, ["b", "x.gguf", "里"]);
        assert_eq!((weigh(&base.join("a"), &|| true, &mut |_| ()), weigh(&base.join("没有"), &|| false, &mut |_| ()), weigh(&base.join("a/b"), &|| false, &mut |_| ())), (None, None, Some(3)));
    }

    #[test]
    fn touches_only_these_places() {
        let good = |text: &str| Key::of(text).is_some_and(|key| key.text() == text && key.safe());
        for yes in [r"HKCU\Software\Foo", r"HKCU\Software\Acme\Foo", r"HKLM\Software\WOW6432Node\Acme\Foo", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run\\Foo \\ x", r"HKLM\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run\\Foo"] {
            assert!(good(yes), "{yes}");
        }
        for no in [r"HKCU\Software", r"HKLM\System\Foo", r"HKCU\Software\Microsoft\Foo", r"HKCU\Software\Classes\foo", r"HKLM\Software\WOW6432Node", r"HKCU\Software\a\b\c", r"HKCU\Software\Foo\\值", r"HKCR\Foo", "HKCU", r"HKCU\Software\", r"HKCU\Software\Acme\Microsoft"] {
            assert!(!good(no), "{no}");
        }
        let (places, menus) = ([r"C:\Users\me\AppData\Roaming".to_owned()], [r"C:\Users\me\AppData\Roaming\Microsoft\Windows\Start Menu\Programs".to_owned()]);
        let file = |rest: &str| safe_file(&format!("{}\\{rest}", places[0]), &places, &menus);
        assert!(file("Foo") && file(r"Acme\Foo") && file(r"Microsoft\Windows\Start Menu\Programs\Acme\Foo.lnk"));
        for no in ["", "Microsoft", r"Microsoft\Foo", r"a\b\c", r"Foo\..\Bar", r"Microsoft\Windows\Start Menu\Programs\Foo", r"Foo\", "a/b"] {
            assert!(!file(no), "{no}");
        }
        assert!(!safe_file(r"C:\Windows\a.lnk", &places, &menus) && !safe_file(r"C:\Users\me\AppData\RoamingX\Foo", &places, &menus));
    }

    #[test]
    fn writes_what_the_system_reads_back() {
        let all = [
            Section { path: r"Software\画图".into(), values: vec![(String::new(), 1, vec![0x61, 0, 0, 0]), (r#"a\"b"#.into(), 4, vec![1, 0, 0, 0]), ("空".into(), 3, vec![])] },
            Section { path: r"Software\画图\里".into(), values: vec![("q".into(), 11, vec![255])] },
        ];
        assert_eq!(reg_text(false, &all).unwrap(), "Windows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\画图]\r\n@=hex(1):61,00,00,00\r\n\"a\\\\\\\"b\"=hex(4):01,00,00,00\r\n\"空\"=hex:\r\n\r\n[HKEY_CURRENT_USER\\Software\\画图\\里]\r\n\"q\"=hex(b):ff\r\n");
        assert!(reg_text(true, &all[1..]).unwrap().contains(r"[HKEY_LOCAL_MACHINE\Software\画图\里]"));
        let line = Section { path: "a".into(), values: vec![("两\n行".into(), 1, vec![])] };
        assert_eq!(reg_text(false, &[line]), None);
        assert_eq!(utf16("a画"), [0xff, 0xfe, 0x61, 0, 0x3b, 0x75]);
    }
}
