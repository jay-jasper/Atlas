//! 能自动重建的缓存。在哪、谁在用着就不动，都写死在这里：工具只说编号，给不了路径。
//! 加一种以前要确认：里面没有登录、设置和用户的文件，删了会自己长回来。

use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use super::{batches, weigh::{Ground, Seen, measure}};
use crate::{Done, Trouble, Work};

struct Rule {
    id: &'static str,
    /// 从个人文件夹往下写。最后一段是 `*` 的，清里面的每一样，文件夹自己留着。
    paths: &'static [&'static str],
    /// 这些应用开着就不动。
    apps: &'static [&'static str],
    /// 这些命令在跑就不动。
    tools: &'static [&'static str],
}
const fn rule(id: &'static str, paths: &'static [&'static str], apps: &'static [&'static str], tools: &'static [&'static str]) -> Rule {
    Rule { id, paths, apps, tools }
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
const RULES: &[Rule] = &[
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
    rule("jetbrains", &["Library/Caches/JetBrains/*"], &["com.jetbrains.intellij", "com.jetbrains.WebStorm", "com.jetbrains.pycharm", "com.jetbrains.goland", "com.jetbrains.CLion", "com.jetbrains.rustrover", "com.jetbrains.intellij.ce", "com.jetbrains.pycharm.ce"], &[]),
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

/// 一种缓存在哪几处，给 `weigh` 用。写着 `/*` 的，量整个文件夹。
pub fn places(id: &str) -> Vec<String> {
    RULES.iter().filter(|rule| rule.id == id).flat_map(|rule| rule.paths).map(|path| format!("~/{}", path.trim_end_matches("/*"))).collect()
}

impl Rule {
    /// 现在要清的是哪几样，和有几处被换到了别的地方。上面哪一层是替身，清的就不是这里写的那个文件夹了，不碰。
    fn items(&self, ground: &Ground) -> (Vec<PathBuf>, usize) {
        let (mut all, mut away) = (vec![], 0);
        for path in self.paths {
            let place = ground.home.join(path.trim_end_matches("/*"));
            let Ok(about) = place.symlink_metadata() else { continue };
            let straight = !about.is_symlink() && place.canonicalize().is_ok_and(|real| real.to_string_lossy().to_lowercase() == place.to_string_lossy().to_lowercase());
            if !straight {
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
#[cfg(not(target_os = "macos"))]
fn app(_: &[&str]) -> Option<String> {
    None
}
#[cfg(not(target_os = "macos"))]
fn command(_: &[&str]) -> Option<String> {
    None
}

fn supported() -> Result<(), Trouble> {
    // 上面的位置都是 Mac 的
    if cfg!(target_os = "macos") { Ok(()) } else { Err(Trouble("unsupported:".into())) }
}
fn size(path: &Path, seen: &mut Seen, ground: &Ground, work: &Work) -> Option<u64> {
    measure(path, &Default::default(), &Default::default(), seen, ground, work).map(|found| found.own)
}

/// 各占多少，谁正在用。量好一种说一种，这台电脑上没有的不说。
pub fn look(work: &Work) -> Done {
    supported()?;
    let ground = Ground::here();
    Ok(batches(RULES, 6, work, |rule| look_at(rule, &ground, work)))
}
fn look_at(rule: &Rule, ground: &Ground, work: &Work) -> Option<Value> {
    let (items, away) = rule.items(ground);
    if items.is_empty() && away == 0 {
        return None;
    }
    let mut seen = Seen::new();
    let sizes: Vec<_> = items.iter().map(|path| size(path, &mut seen, ground, work)).collect();
    let missed = sizes.iter().filter(|one| one.is_none()).count() + away;
    Some(json!({ "id": rule.id, "size": sizes.into_iter().flatten().sum::<u64>(), "missed": missed, "busy": rule.user(), "first": items.first() }))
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
            let bytes = size(path, &mut seen, ground, work).unwrap_or(0);
            // 量到一半说停，就不再动
            if work.stopped() {
                return Err(Trouble("failed:stopped".into()));
            }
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
        assert_eq!(RULES.iter().map(|rule| rule.id).collect::<HashSet<_>>().len(), RULES.len());
        for path in RULES.iter().flat_map(|rule| rule.paths) {
            assert!(!path.starts_with(['/', '~']) && !path.contains("..") && !path.trim_end_matches("/*").contains('*') && path.split('/').count() > 1, "{path}");
        }
        assert_eq!(places("brew"), ["~/Library/Caches/Homebrew"]);
        assert!(places("没有").is_empty());
    }
    #[test]
    fn the_tool_has_words_for_each_and_no_more() {
        let all = include_str!("../../../../tools/cleanup/spots.ts");
        let part = all.split("export const clearable").nth(1).unwrap().split("];").next().unwrap();
        let ids: Vec<&str> = part.split("{ id: \"").skip(1).map(|rest| rest.split('"').next().unwrap()).collect();
        assert_eq!(ids, RULES.iter().map(|rule| rule.id).collect::<Vec<_>>());
    }
}
