//! 能自动重建的缓存。在哪、谁在用着就不动，都写死在这里：工具只说编号，给不了路径。
//! 加一种以前要确认：里面没有登录、设置和用户的文件，删了会自己长回来。

use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use super::{batches, weigh::{Ground, Seen, Weight, measure}};
use crate::{Done, Trouble, Work};

struct Rule {
    id: &'static str,
    /// 从个人文件夹往下写。最后一段是 `*` 的，清里面的每一样，文件夹自己留着；中间一段是 `*` 的，是那一层的每个文件夹。
    paths: &'static [&'static str],
    /// 这些应用开着就不动。
    apps: &'static [&'static str],
    /// 这些命令在跑就不动。
    tools: &'static [&'static str],
    /// 里面多少天没有动过才清。零是不看。
    days: u64,
}
const fn rule(id: &'static str, paths: &'static [&'static str], apps: &'static [&'static str], tools: &'static [&'static str]) -> Rule {
    Rule { id, paths, apps, tools, days: 0 }
}
/// Electron 做的应用都一样。
macro_rules! electron {
    ($id:literal, $folder:literal, $app:literal) => {
        rule($id, &[
            concat!("Library/Application Support/", $folder, "/Cache"), concat!("Library/Application Support/", $folder, "/Code Cache"),
            concat!("Library/Application Support/", $folder, "/GPUCache"), concat!("Library/Application Support/", $folder, "/Service Worker/CacheStorage"),
        ], &[$app], &[])
    };
}
const RULES: &[Rule] = if cfg!(windows) { WINDOWS } else { MAC };
const MAC: &[Rule] = &[
    rule("derived", &["Library/Developer/Xcode/DerivedData/*"], &["com.apple.dt.Xcode"], &["xcodebuild"]),
    rule("support", &["Library/Developer/Xcode/iOS DeviceSupport/*", "Library/Developer/Xcode/watchOS DeviceSupport/*"], &["com.apple.dt.Xcode"], &[]),
    rule("simulator", &["Library/Developer/CoreSimulator/Caches/*"], &["com.apple.iphonesimulator"], &[]),
    rule("npm", &[".npm/_cacache", ".npm/_npx"], &[], &["npm", "npx"]),
    rule("yarn", &["Library/Caches/Yarn", ".yarn/berry/cache"], &[], &["yarn"]),
    rule("bun", &[".bun/install/cache"], &[], &["bun"]),
    rule("pip", &["Library/Caches/pip", ".cache/pip", ".cache/uv"], &[], &["pip", "pip3", "uv"]),
    rule("brew", &["Library/Caches/Homebrew/*"], &[], &["brew"]),
    rule("cargo", &[".cargo/registry/cache", ".cargo/registry/src"], &[], &["cargo", "rustc"]),
    rule("go", &["Library/Caches/go-build"], &[], &["go"]),
    rule("gradle", &[".gradle/caches"], &["com.google.android.studio"], &["gradle"]),
    rule("pods", &["Library/Caches/CocoaPods"], &[], &["pod"]),
    rule("playwright", &["Library/Caches/ms-playwright"], &[], &[]),
    // 旁边的 `LocalHistory` 是“本地历史”，删了找不回来
    rule("jetbrains", &["Library/Caches/JetBrains/*/caches", "Library/Caches/JetBrains/*/index"], &["com.jetbrains.intellij", "com.jetbrains.WebStorm", "com.jetbrains.pycharm", "com.jetbrains.goland", "com.jetbrains.CLion", "com.jetbrains.rustrover", "com.jetbrains.intellij.ce", "com.jetbrains.pycharm.ce"], &[]),
    electron!("vscode", "Code", "com.microsoft.VSCode"),
    electron!("cursor", "Cursor", "com.todesktop.230313mzl4w4u92"),
    rule("chrome", &["Library/Caches/Google/Chrome/*"], &["com.google.Chrome"], &[]),
    rule("edge", &["Library/Caches/Microsoft Edge/*"], &["com.microsoft.edgemac"], &[]),
    rule("firefox", &["Library/Caches/Firefox/Profiles/*"], &["org.mozilla.firefox"], &[]),
    rule("arc", &["Library/Caches/Arc/*"], &["company.thebrowser.Browser"], &[]),
    electron!("slack", "Slack", "com.tinyspeck.slackmacgap"),
    electron!("discord", "discord", "com.hnc.Discord"),
    rule("spotify", &["Library/Caches/com.spotify.client"], &["com.spotify.client"], &[]),
    rule("reports", &["Library/Logs/DiagnosticReports/*"], &[], &[]),
];
/// Windows 上 Electron 做的应用。
macro_rules! roaming {
    ($id:literal, $folder:literal, $app:literal) => {
        rule($id, &[
            concat!("AppData/Roaming/", $folder, "/Cache"), concat!("AppData/Roaming/", $folder, "/Code Cache"),
            concat!("AppData/Roaming/", $folder, "/GPUCache"), concat!("AppData/Roaming/", $folder, "/Service Worker/CacheStorage"),
        ], &[$app], &[])
    };
}
/// 都在个人文件夹里，不用管理员。`apps` 是小写的程序名。
/// 没放进来的：缩略图（资源管理器一直开着它，删不掉）、`.m2`（里面有自己装的包）、pnpm 的仓库（项目里的文件连着它）、
/// JetBrains 整个文件夹（里面有“本地历史”和 Toolbox 装的应用）、INetCache（Outlook 打开的附件在里面）。
const WINDOWS: &[Rule] = &[
    // 别人用着的删不掉；刚放的可能还要用，等重启的安装程序也在这里
    Rule { days: 7, ..rule("temp", &["AppData/Local/Temp/*"], &[], &[]) },
    rule("npm", &["AppData/Local/npm-cache/_cacache", "AppData/Local/npm-cache/_npx"], &[], &["npm-cli", "npx-cli"]),
    rule("yarn", &["AppData/Local/Yarn/Cache", "AppData/Local/Yarn/Berry/cache"], &[], &["yarn"]),
    rule("bun", &[".bun/install/cache"], &[], &["bun"]),
    rule("pip", &["AppData/Local/pip/Cache", "AppData/Local/uv/cache"], &[], &["pip", "pip3", "uv"]),
    rule("cargo", &[".cargo/registry/cache", ".cargo/registry/src"], &[], &["cargo", "rustc"]),
    rule("go", &["AppData/Local/go-build"], &[], &["go"]),
    rule("gradle", &[".gradle/caches"], &["studio64.exe", "idea64.exe"], &["gradle", "GradleDaemon", "GradleWrapperMain"]),
    rule("nuget", &[".nuget/packages", "AppData/Local/NuGet/v3-cache"], &["devenv.exe", "rider64.exe"], &["dotnet", "msbuild", "nuget"]),
    rule("playwright", &["AppData/Local/ms-playwright"], &[], &["playwright"]),
    rule("jetbrains", &["AppData/Local/JetBrains/*/caches", "AppData/Local/JetBrains/*/index"], &["idea64.exe", "webstorm64.exe", "pycharm64.exe", "goland64.exe", "clion64.exe", "rustrover64.exe", "rider64.exe", "phpstorm64.exe", "datagrip64.exe"], &[]),
    roaming!("vscode", "Code", "code.exe"),
    roaming!("cursor", "Cursor", "cursor.exe"),
    rule("chrome", &["AppData/Local/Google/Chrome/User Data/*/Cache", "AppData/Local/Google/Chrome/User Data/*/Code Cache", "AppData/Local/Google/Chrome/User Data/*/GPUCache"], &["chrome.exe"], &[]),
    rule("edge", &["AppData/Local/Microsoft/Edge/User Data/*/Cache", "AppData/Local/Microsoft/Edge/User Data/*/Code Cache", "AppData/Local/Microsoft/Edge/User Data/*/GPUCache"], &["msedge.exe"], &[]),
    rule("firefox", &["AppData/Local/Mozilla/Firefox/Profiles/*/cache2", "AppData/Local/Mozilla/Firefox/Profiles/*/startupCache"], &["firefox.exe"], &[]),
    roaming!("slack", "Slack", "slack.exe"),
    roaming!("discord", "discord", "discord.exe"),
    rule("spotify", &["AppData/Local/Spotify/Data", "AppData/Local/Spotify/Storage"], &["spotify.exe"], &[]),
    // 正开着的游戏用着的那几个删不掉，别的照清
    rule("shaders", &["AppData/Local/D3DSCache/*", "AppData/Local/NVIDIA/DXCache/*", "AppData/Local/NVIDIA/GLCache/*", "AppData/LocalLow/NVIDIA/PerDriverVersion/DXCache/*", "AppData/Local/AMD/DxCache/*", "AppData/Local/AMD/DxcCache/*", "AppData/Local/AMD/VkCache/*", "AppData/LocalLow/Intel/ShaderCache/*"], &[], &[]),
    rule("reports", &["AppData/Local/Microsoft/Windows/WER/ReportArchive/*", "AppData/Local/Microsoft/Windows/WER/ReportQueue/*", "AppData/Local/CrashDumps/*"], &[], &[]),
];
/// 占着缓存的程序，给用户看的名字。没有的就写程序名。
#[cfg(windows)]
const NAMES: &[(&str, &str)] = &[
    ("chrome.exe", "Chrome"), ("msedge.exe", "Edge"), ("firefox.exe", "Firefox"), ("code.exe", "VS Code"), ("cursor.exe", "Cursor"), ("slack.exe", "Slack"), ("discord.exe", "Discord"), ("spotify.exe", "Spotify"),
    ("devenv.exe", "Visual Studio"), ("studio64.exe", "Android Studio"), ("idea64.exe", "IntelliJ IDEA"), ("webstorm64.exe", "WebStorm"), ("pycharm64.exe", "PyCharm"), ("goland64.exe", "GoLand"), ("clion64.exe", "CLion"), ("rustrover64.exe", "RustRover"), ("rider64.exe", "Rider"), ("phpstorm64.exe", "PhpStorm"), ("datagrip64.exe", "DataGrip"),
    ("npm-cli", "npm"), ("npx-cli", "npx"), ("GradleDaemon", "Gradle"), ("GradleWrapperMain", "Gradle"),
];

/// 一种缓存在哪几处，给 `weigh` 用。写着 `/*` 的，量整个文件夹。
pub fn places(id: &str, home: &Path) -> Vec<PathBuf> {
    RULES.iter().filter(|rule| rule.id == id).flat_map(|rule| rule.paths).flat_map(|path| spread(home, path.trim_end_matches("/*"))).collect()
}
/// 中间的 `*` 换成那一层真有的文件夹，替身不算。一段段接，Windows 的回收站不认 `/`。
fn spread(home: &Path, path: &str) -> Vec<PathBuf> {
    path.split('/').fold(vec![home.to_owned()], |all, part| {
        if part != "*" {
            return all.into_iter().map(|path| path.join(part)).collect();
        }
        let mut inside: Vec<_> = all.iter().filter_map(|path| std::fs::read_dir(path).ok()).flatten().flatten().filter(|one| one.file_type().is_ok_and(|kind| kind.is_dir())).map(|one| one.path()).collect();
        inside.sort();
        inside
    })
}
/// 真的就在这里，路上没有哪一层是替身。
fn straight(place: &Path) -> bool {
    let plain = |path: &Path| path.to_string_lossy().trim_start_matches(r"\\?\").to_lowercase();
    place.canonicalize().is_ok_and(|real| plain(&real) == plain(place))
}

impl Rule {
    /// 现在要清的是哪几样，和有几处被换到了别的地方。上面哪一层是替身，清的就不是这里写的那个文件夹了，不碰。
    fn items(&self, ground: &Ground) -> (Vec<PathBuf>, usize) {
        let (mut all, mut away) = (vec![], 0);
        for (path, place) in self.paths.iter().flat_map(|path| spread(&ground.home, path.trim_end_matches("/*")).into_iter().map(move |place| (path, place))) {
            let Ok(about) = place.symlink_metadata() else { continue };
            if about.is_symlink() || !straight(&place) {
                away += 1;
            } else if path.ends_with("/*") {
                let inside = std::fs::read_dir(&place).into_iter().flatten().flatten();
                all.extend(inside.filter(|one| one.file_name() != ".DS_Store" && one.file_type().is_ok_and(|kind| !kind.is_symlink())).map(|one| one.path()));
            } else {
                all.push(place);
            }
        }
        (all, away)
    }
    /// 正在用它的应用或命令。
    fn user(&self) -> Option<String> {
        app(self.apps).or_else(|| if self.tools.is_empty() { None } else { command(self.tools) })
    }
}
#[cfg(target_os = "macos")]
fn app(ids: &[&str]) -> Option<String> {
    use objc2_app_kit::NSRunningApplication;
    use objc2_foundation::NSString;
    objc2::rc::autoreleasepool(|_| ids.iter().find_map(|id| {
        let one = NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(id)).firstObject()?;
        Some(one.localizedName().map_or_else(|| (*id).to_owned(), |name| name.to_string()))
    }))
}
#[cfg(target_os = "macos")]
fn command(names: &[&str]) -> Option<String> {
    let all = tool::run("/bin/ps", &["-axo", "comm="]).ok()?.out;
    let going = |line: &str| line.rsplit('/').next().and_then(|name| names.iter().find(|one| name.split(' ').next() == Some(**one)));
    all.lines().find_map(going).map(|name| (*name).to_owned())
}
/// 命令行里有没有这个命令：`npm` 这些其实是 `node.exe` 在跑，看它跑的是哪个文件。命令行只在这里比，不给出去。
#[cfg_attr(not(windows), allow(dead_code))]
fn runs(line: &[String], names: &[&str]) -> Option<String> {
    let last = |part: &str| part.rsplit(['/', '\\']).next().unwrap_or_default().to_lowercase();
    // 程序自己、它跑的第一个文件、Java 的主类
    line.iter().take(12).filter(|part| !part.starts_with('-')).find_map(|part| {
        let part = last(part);
        let part = ["exe", "js", "cjs", "cmd"].iter().find_map(|end| part.strip_suffix(end)?.strip_suffix('.')).unwrap_or(&part);
        names.iter().find(|name| { let name = name.to_lowercase(); part == name || part.strip_suffix(&name).is_some_and(|rest| rest.ends_with('.')) }).map(|name| (*name).to_owned())
    })
}
#[cfg(windows)]
fn processes(what: sysinfo::ProcessRefreshKind) -> sysinfo::System {
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, what);
    system
}
#[cfg(windows)]
fn named(id: &str) -> String {
    NAMES.iter().find(|(one, _)| *one == id).map_or(id, |(_, name)| name).to_owned()
}
#[cfg(windows)]
fn app(ids: &[&str]) -> Option<String> {
    if ids.is_empty() {
        return None;
    }
    let all = processes(sysinfo::ProcessRefreshKind::nothing());
    ids.iter().find(|id| all.processes().values().any(|one| one.name().eq_ignore_ascii_case(id))).map(|id| named(id))
}
#[cfg(windows)]
fn command(names: &[&str]) -> Option<String> {
    let all = processes(sysinfo::ProcessRefreshKind::nothing().with_cmd(sysinfo::UpdateKind::Always));
    all.processes().values().find_map(|one| {
        let line: Vec<String> = std::iter::once(one.name()).chain(one.cmd().iter().skip(1).map(|part| part.as_os_str())).map(|part| part.to_string_lossy().into_owned()).collect();
        runs(&line, names)
    }).map(|name| named(&name))
}
#[cfg(not(any(target_os = "macos", windows)))]
fn app(_: &[&str]) -> Option<String> {
    None
}
#[cfg(not(any(target_os = "macos", windows)))]
fn command(_: &[&str]) -> Option<String> {
    None
}

fn supported() -> Result<(), Trouble> {
    if cfg!(any(target_os = "macos", windows)) { Ok(()) } else { Err(Trouble("unsupported:".into())) }
}
fn size(path: &Path, seen: &mut Seen, ground: &Ground, work: &Work) -> Option<Weight> {
    measure(path, &Default::default(), &Default::default(), seen, ground, work)
}
impl Rule {
    /// 放得够久了。看里面最近一次改动，不是文件夹自己的。
    fn old(&self, found: &Weight) -> bool {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
        self.days == 0 || now - found.changed >= self.days as i64 * 86_400
    }
}

/// 各占多少，谁正在用。量好一种说一种，这台电脑上没有的不说。
pub fn look(work: &Work) -> Done {
    supported()?;
    let ground = Ground::here();
    Ok(batches(RULES, 6, work, |rule| look_at(rule, &ground, work)))
}
fn look_at(rule: &Rule, ground: &Ground, work: &Work) -> Option<Value> {
    let (items, away) = rule.items(ground);
    let mut seen = Seen::new();
    // 还不够久的当没有
    let all: Vec<_> = items.iter().map(|path| (path, size(path, &mut seen, ground, work))).filter(|(_, found)| found.as_ref().is_none_or(|found| rule.old(found))).collect();
    if all.is_empty() && away == 0 {
        return None;
    }
    let missed = all.iter().filter(|(_, found)| found.is_none()).count() + away;
    Some(json!({ "id": rule.id, "size": all.iter().filter_map(|(_, found)| Some(found.as_ref()?.own)).sum::<u64>(), "missed": missed, "busy": rule.user(), "first": all.first().map(|(path, _)| path) }))
}

/// 移到废纸篓。`ids` 里不认得的不管；动手以前再看一遍有没有在用。
pub fn clear(data: &Value, work: &Work) -> Done {
    supported()?;
    clear_on(&Ground::here(), data, work, &|path| tool::files::trash(path).map(|_| ()).map_err(Trouble::from), &Rule::user)
}
fn clear_on(ground: &Ground, data: &Value, work: &Work, bin: &dyn Fn(&Path) -> Result<(), Trouble>, user: &dyn Fn(&Rule) -> Option<String>) -> Done {
    let wanted: Vec<&str> = data["ids"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let rules: Vec<&Rule> = RULES.iter().filter(|rule| wanted.contains(&rule.id)).collect();
    let (mut freed, mut done, mut left) = (0, 0, vec![]);
    for (n, rule) in rules.iter().enumerate() {
        if let Some(by) = user(rule) {
            left.push(json!({ "id": rule.id, "by": by }));
            continue;
        }
        let (items, away) = rule.items(ground);
        let mut bad = 0;
        let mut seen = Seen::new();
        for (m, path) in items.iter().enumerate() {
            if work.stopped() {
                return Err(Trouble("failed:stopped".into()));
            }
            work.progress(json!((n as f64 + m as f64 / items.len() as f64) / rules.len() as f64));
            let found = size(path, &mut seen, ground, work);
            // 量到一半说停，就不再动
            if work.stopped() {
                return Err(Trouble("failed:stopped".into()));
            }
            // 限了天数的，量不到就不知道多久了，不动
            if rule.days > 0 && !found.as_ref().is_some_and(|found| rule.old(found)) {
                continue;
            }
            let bytes = found.map_or(0, |found| found.own);
            match bin(path) {
                Ok(()) => (freed, done) = (freed + bytes, done + 1),
                Err(_) => bad += 1,
            }
        }
        if bad > 0 {
            left.push(json!({ "id": rule.id, "count": bad }));
        }
        if away > 0 {
            left.push(json!({ "id": rule.id, "away": away }));
        }
    }
    Ok(json!({ "freed": freed, "done": done, "left": left }))
}

#[cfg(all(test, unix))]
mod tests {
    use std::{cell::RefCell, collections::HashSet, fs, os::unix::fs::symlink};

    use super::*;
    use crate::tests::{idle, scratch};

    /// 全在假的个人文件夹里，“废纸篓”也是假的。
    #[test]
    fn clears_only_what_is_written_here() {
        let (_keep, base) = scratch("caches");
        let (home, bin) = (base.join("me"), base.join("假废纸篓"));
        fs::create_dir_all(&bin).unwrap();
        for file in ["Library/Caches/Homebrew/a", "Library/Caches/Homebrew/b/c", ".npm/_cacache/a", ".npm/别的", "Library/Caches/Google/Chrome/a", "文稿/要紧的", "Library/Application Support/Slack/Cache/a", "Library/Application Support/Slack/登录"] {
            let path = home.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, vec![1; 100_000]).unwrap();
        }
        // 有人把缓存文件夹换成了指向“文稿”的替身，里面还藏着一个
        fs::create_dir_all(home.join(".cargo/registry")).unwrap();
        symlink(home.join("文稿"), home.join(".cargo/registry/cache")).unwrap();
        fs::create_dir_all(home.join("Library/Developer/Xcode")).unwrap();
        symlink(home.join("文稿"), home.join("Library/Developer/Xcode/DerivedData")).unwrap();
        symlink(home.join("文稿"), home.join("Library/Caches/Homebrew/指过去的")).unwrap();
        let ground = Ground { home: home.clone(), whole: true };
        let moved = RefCell::new(vec![]);
        let ask = |ids: &[&str]| clear_on(&ground, &json!({ "ids": ids, "paths": [home.join("文稿")] }), &idle(), &|path| {
            fs::rename(path, bin.join(format!("{}", moved.borrow().len())))?;
            moved.borrow_mut().push(path.strip_prefix(&home).unwrap().to_string_lossy().into_owned());
            Ok(())
        }, &|rule| (rule.id == "chrome").then(|| "Chrome".into())).unwrap();
        let brew = look_at(RULES.iter().find(|rule| rule.id == "brew").unwrap(), &ground, &idle()).unwrap();
        assert!(brew["size"].as_u64().unwrap() >= 200_000 && brew["missed"] == 0);
        assert_eq!(ask(&["没有这种", "~/文稿", "../文稿", "wechat"])["done"], 0);
        let done = ask(&["brew", "npm", "slack", "chrome", "cargo", "derived"]);
        assert_eq!(done["done"], 4);
        assert!(done["freed"].as_u64().unwrap() >= 400_000);
        assert_eq!(done["left"], json!([{ "id": "derived", "away": 1 }, { "id": "cargo", "away": 1 }, { "id": "chrome", "by": "Chrome" }]));
        let mut all = moved.borrow().clone();
        all.sort();
        assert_eq!(all, [".npm/_cacache", "Library/Application Support/Slack/Cache", "Library/Caches/Homebrew/a", "Library/Caches/Homebrew/b"]);
        for still in ["文稿/要紧的", ".npm/别的", "Library/Application Support/Slack/登录", "Library/Caches/Google/Chrome/a", "Library/Caches/Homebrew"] {
            assert!(home.join(still).exists(), "{still}");
        }
    }
    #[test]
    fn stops_before_the_next_one() {
        let (_keep, home) = scratch("caches-stop");
        fs::create_dir_all(home.join(".npm/_cacache")).unwrap();
        let work = idle();
        work.stop();
        let done = clear_on(&Ground { home: home.clone(), whole: true }, &json!({ "ids": ["npm"] }), &work, &|_| panic!("不该动"), &|_| None);
        assert_eq!(done.unwrap_err().0, "failed:stopped");
    }
    #[test]
    fn every_place_is_plain_and_inside_a_cache() {
        for (rules, stars) in [(MAC, 1), (WINDOWS, 1)] {
            assert_eq!(rules.iter().map(|rule| rule.id).collect::<HashSet<_>>().len(), rules.len());
            for path in rules.iter().flat_map(|rule| rule.paths) {
                let inside: Vec<_> = path.trim_end_matches("/*").split('/').collect();
                assert!(!path.starts_with(['/', '~']) && !path.contains("..") && !path.contains('\\') && inside.len() > 1, "{path}");
                // `*` 只能单独一段，不能是第一、二层：那样会扫到用户的文件夹
                assert!(inside.iter().filter(|part| part.contains('*')).count() <= stars && inside.iter().position(|part| part.contains('*')).is_none_or(|at| at > 2 && inside[at] == "*"), "{path}");
            }
        }
        let home = Path::new("/没有这个人");
        assert_eq!(places("brew", home), [home.join("Library/Caches/Homebrew")]);
        assert!(places("没有", home).is_empty());
    }
    #[test]
    fn the_tool_has_words_for_each_and_no_more() {
        for (all, name, rules) in [(include_str!("../../../../tools/cleanup/spots.ts"), "const onMac", MAC), (include_str!("../../../../tools/cleanup/windows.ts"), "const onWindows", WINDOWS)] {
            let part = all.split(name).nth(1).unwrap().split("];").next().unwrap();
            let ids: Vec<&str> = part.split("{ id: \"").skip(1).map(|rest| rest.split('"').next().unwrap()).collect();
            assert_eq!(ids, rules.iter().map(|rule| rule.id).collect::<Vec<_>>());
        }
    }
    /// Windows 的写法，在假的个人文件夹里试。
    #[test]
    fn a_star_in_the_middle_is_each_folder_there() {
        let (_keep, home) = scratch("caches-star");
        let users = home.join("AppData/Local/Google/Chrome/User Data");
        for one in ["Default/Cache/a", "Profile 1/Cache/b", "Profile 1/Login Data", "Local State"] {
            let path = users.join(one);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, vec![1; 100_000]).unwrap();
        }
        symlink(users.join("Default"), users.join("替身")).unwrap();
        let ground = Ground { home: home.clone(), whole: true };
        let chrome = WINDOWS.iter().find(|rule| rule.id == "chrome").unwrap();
        assert_eq!(chrome.items(&ground), (vec![users.join("Default/Cache"), users.join("Profile 1/Cache")], 0));
        // 临时文件：放了七天的才算，看里面最近一次改动
        let temp = WINDOWS.iter().find(|rule| rule.id == "temp").unwrap();
        for (name, days) in [("旧的", 30), ("新的", 1)] {
            let path = home.join("AppData/Local/Temp").join(name).join("里");
            fs::create_dir_all(&path).unwrap();
            let at = std::time::SystemTime::now() - std::time::Duration::from_secs(days * 86_400);
            for path in [&path.join("a"), &path, path.parent().unwrap()] {
                if !path.exists() {
                    fs::write(path, vec![1; 100_000]).unwrap();
                }
                fs::File::open(path).unwrap().set_modified(at).unwrap();
            }
        }
        let found = look_at(temp, &ground, &idle()).unwrap();
        assert!(found["first"].as_str().unwrap().ends_with("旧的") && (100_000..200_000).contains(&found["size"].as_u64().unwrap()));
    }
    #[test]
    fn knows_a_command_by_what_it_runs() {
        let line = |text: &str| text.split('|').map(str::to_owned).collect::<Vec<_>>();
        assert_eq!(runs(&line(r"node.exe|C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js|install"), &["npm-cli", "npx-cli"]).as_deref(), Some("npm-cli"));
        assert_eq!(runs(&line("Cargo.exe|build"), &["cargo"]).as_deref(), Some("cargo"));
        assert_eq!(runs(&line("java.exe|-Xmx1g|org.gradle.launcher.daemon.bootstrap.GradleDaemon|8.1"), &["GradleDaemon"]).as_deref(), Some("GradleDaemon"));
        assert_eq!(runs(&line(r"node.exe|C:\work\server.js"), &["npm-cli", "yarn"]), None);
    }
}
