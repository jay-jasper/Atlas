//! 本机应用：扫描、中文名、图标、打开。目前只有 macOS。

use std::{
    collections::HashSet,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use objc2::{rc::autoreleasepool, runtime::{AnyObject, ProtocolObject}};
use objc2_app_kit::{
    NSApplicationActivationPolicy, NSPasteboard, NSRunningApplication, NSWorkspace, NSWorkspaceOpenConfiguration,
};
use objc2_foundation::{NSArray, NSDictionary, NSString, NSURL};

#[derive(Debug, Clone, PartialEq)]
pub struct App {
    /// 显示的名字，跟着界面语言走。
    pub name: String,
    /// 其他能搜到它的名字。
    pub aliases: Vec<String>,
    pub path: PathBuf,
}

/// 系统放应用的地方。
pub fn roots() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = [
        "/Applications",
        "/System/Applications",
        "/System/Volumes/Preboot/Cryptexes/App/System/Applications",
        "/System/Library/CoreServices/Finder.app",
    ]
    .map(PathBuf::from)
    .into();
    roots.extend(std::env::home_dir().map(|h| h.join("Applications")));
    roots
}

/// 名字和图标文件，按编号找。
pub fn by_id(id: &str, cache: &Path) -> Vec<String> {
    let Some(path) = NSWorkspace::sharedWorkspace().URLForApplicationWithBundleIdentifier(&NSString::from_str(id)).and_then(|u| u.path()) else {
        return vec![];
    };
    let path = PathBuf::from(path.to_string());
    let name = objc2_foundation::NSFileManager::defaultManager().displayNameAtPath(&NSString::from_str(&path.to_string_lossy()));
    let icon = icon(&path, cache).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    vec![name.to_string().trim_end_matches(".app").to_owned(), icon]
}

/// 在后台打开，不抢到前面。已经开着就什么都不做。没装返回 `false`。
pub fn open_quietly(id: &str) -> bool {
    let id = NSString::from_str(id);
    if NSRunningApplication::runningApplicationsWithBundleIdentifier(&id).firstObject().is_some() {
        return true;
    }
    let desk = NSWorkspace::sharedWorkspace();
    let Some(url) = desk.URLForApplicationWithBundleIdentifier(&id) else { return false };
    let quiet = NSWorkspaceOpenConfiguration::configuration();
    quiet.setActivates(false);
    desk.openApplicationAtURL_configuration_completionHandler(&url, &quiet, None);
    true
}

pub fn id_of(path: &Path) -> Option<String> {
    objc2_foundation::NSBundle::bundleWithPath(&NSString::from_str(path.to_str()?))?.bundleIdentifier().map(|id| id.to_string())
}

/// 旁白开着没有。
pub fn screen_reader() -> bool {
    NSWorkspace::sharedWorkspace().isVoiceOverEnabled()
}

pub fn scan(roots: &[PathBuf], chinese: bool) -> Vec<App> {
    let mut paths = Vec::new();
    for root in roots {
        collect(root, 3, &mut paths);
    }
    let mut seen = HashSet::new();
    paths.retain(|p| seen.insert(p.canonicalize().unwrap_or_else(|_| p.clone())));
    let mut apps: Vec<App> = paths.into_iter().map(|p| describe(p, chinese)).collect();
    apps.sort_by(|a, b| a.name.cmp(&b.name));
    apps
}

/// 应用包里面还有辅助应用，那些不是给人打开的，所以不往里走。
fn collect(path: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if path.extension().is_some_and(|e| e == "app") {
        if path.join("Contents/Info.plist").is_file() || path.join("Wrapper").is_dir() {
            out.push(path.to_owned());
        }
    } else if depth > 0 {
        for entry in fs::read_dir(path).into_iter().flatten().flatten() {
            if !entry.file_name().as_encoded_bytes().starts_with(b".") && entry.path().is_dir() {
                collect(&entry.path(), depth - 1, out);
            }
        }
    }
}

fn describe(path: PathBuf, chinese: bool) -> App {
    let file_name = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let resources = path.join("Contents/Resources");
    let zh = localized_name(&resources, &["zh_CN", "zh-Hans", "zh-CN", "zh_Hans", "zh"]);
    let info = plist(&path.join("Contents/Info.plist"));
    let plain = info.as_deref().and_then(display_name);
    let name = zh.clone().filter(|_| chinese).unwrap_or_else(|| file_name.clone());
    let mut aliases: Vec<String> = [Some(file_name), zh, plain].into_iter().flatten().collect();
    aliases.retain(|a| *a != name);
    aliases.dedup();
    App { name, aliases, path }
}

type Plist = NSDictionary<NSString, AnyObject>;

/// 用系统的读法，二进制、XML 和旧式 `.strings` 都认。
fn plist(path: &Path) -> Option<objc2::rc::Retained<Plist>> {
    let path = NSString::from_str(path.to_str()?);
    // SAFETY: 属性表的键都是字符串，值在用之前会检查类型。
    #[allow(deprecated)]
    unsafe {
        Plist::dictionaryWithContentsOfFile(&path)
    }
}

fn display_name(dict: &Plist) -> Option<String> {
    ["CFBundleDisplayName", "CFBundleName"].iter().find_map(|key| {
        let value = dict.objectForKey(&NSString::from_str(key))?;
        let name = value.downcast_ref::<NSString>()?.to_string();
        (!name.trim().is_empty()).then_some(name)
    })
}

fn localized_name(resources: &Path, languages: &[&str]) -> Option<String> {
    if let Some(table) = plist(&resources.join("InfoPlist.loctable")) {
        for language in languages {
            let value = table.objectForKey(&NSString::from_str(language));
            let Some(dict) = value.and_then(|v| v.downcast::<NSDictionary>().ok()) else { continue };
            // SAFETY: 同上，语言表也是字符串做键。
            let dict = unsafe { dict.cast_unchecked::<NSString, AnyObject>() };
            if let Some(name) = display_name(dict) {
                return Some(name);
            }
        }
    }
    languages
        .iter()
        .find_map(|l| display_name(&*plist(&resources.join(format!("{l}.lproj/InfoPlist.strings")))?))
}

/// 图标存成 PNG，返回文件位置。文件改过以后会重新取。
pub fn icon(path: &Path, cache: &Path) -> Option<PathBuf> {
    let modified = fs::metadata(path).ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    let mut hash = DefaultHasher::new();
    (path, modified).hash(&mut hash);
    let file = cache.join(format!("{:016x}.png", hash.finish()));
    if !file.is_file() {
        let png = autoreleasepool(|_| render_icon(path))?;
        fs::create_dir_all(cache).ok()?;
        // 先写到别处再改名，免得界面读到写了一半的图。
        let part = file.with_extension(format!("{:?}.part", std::thread::current().id()));
        fs::write(&part, png).ok()?;
        fs::rename(part, &file).ok()?;
    }
    Some(file)
}

fn render_icon(path: &Path) -> Option<Vec<u8>> {
    const SIDE: f64 = 84.0;
    let image = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path.to_str()?));
    crate::clipboard::board::draw(&image, SIDE, SIDE)
}

fn file_url(path: &Path) -> Option<objc2::rc::Retained<NSURL>> {
    Some(NSURL::fileURLWithPath(&NSString::from_str(path.to_str()?)))
}

/// 打开应用或文件。文件已经不在时返回 `false`。
pub fn open(path: &Path) -> bool {
    path.exists() && file_url(path).is_some_and(|u| NSWorkspace::sharedWorkspace().openURL(&u))
}

/// 正在运行、有界面的应用。
fn running_apps() -> Vec<(PathBuf, objc2::rc::Retained<NSRunningApplication>)> {
    let all = NSWorkspace::sharedWorkspace().runningApplications();
    all.iter()
        .filter(|app| app.activationPolicy() != NSApplicationActivationPolicy::Prohibited)
        .filter_map(|app| Some((PathBuf::from(app.bundleURL()?.path()?.to_string()), app)))
        .collect()
}
pub fn running() -> Vec<String> {
    running_apps().into_iter().map(|(path, _)| path.to_string_lossy().into_owned()).collect()
}
/// `quit`、`kill`、`hide`、`restart`。没在运行、不肯退出就返回 `false`。
pub fn control(path: &Path, what: &str) -> bool {
    let same = |a: &Path| a == path || a.canonicalize().ok().zip(path.canonicalize().ok()).is_some_and(|(a, b)| a == b);
    let find = || running_apps().into_iter().filter(|(p, _)| same(p)).map(|(_, app)| app).collect::<Vec<_>>();
    let apps = find();
    if apps.is_empty() || !apps.iter().fold(true, |ok, app| {
        let done = match what {
            "quit" | "restart" => app.terminate(),
            "kill" => app.forceTerminate(),
            "hide" => app.hide(),
            _ => false,
        };
        ok && done
    }) {
        return false;
    }
    if what == "hide" {
        return true;
    }
    // 有没存的内容时，应用会停下来问用户，所以等久一点
    for _ in 0..if what == "restart" { 300 } else { 50 } {
        if find().is_empty() {
            return what != "restart" || open(path);
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    false
}

/// 在访达中选中它。
/// 用默认的浏览器或邮件打开。
pub fn open_link(link: &str) -> bool {
    NSURL::URLWithString(&NSString::from_str(link)).is_some_and(|url| NSWorkspace::sharedWorkspace().openURL(&url))
}

pub fn reveal(path: &Path) -> bool {
    let Some(url) = file_url(path).filter(|_| path.exists()) else { return false };
    NSWorkspace::sharedWorkspace().activateFileViewerSelectingURLs(&NSArray::from_retained_slice(&[url]));
    true
}

/// 把文件本身放进剪贴板。
pub fn copy_file(path: &Path) -> bool {
    let Some(url) = file_url(path).filter(|_| path.exists()) else { return false };
    let board = NSPasteboard::generalPasteboard();
    board.clearContents();
    board.writeObjects(&NSArray::from_retained_slice(&[ProtocolObject::from_retained(url)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atlas-apps-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn bundle(root: &Path, name: &str, files: &[(&str, &str)]) {
        let contents = root.join(format!("{name}.app/Contents"));
        fs::create_dir_all(&contents).unwrap();
        fs::write(contents.join("Info.plist"), "<plist version=\"1.0\"><dict><key>CFBundleName</key><string>Inner</string></dict></plist>").unwrap();
        for (file, text) in files {
            let file = contents.join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
    }

    #[test]
    fn scans_names_and_skips_helpers() {
        let root = temp("scan");
        bundle(&root, "Paper", &[("Resources/zh-Hans.lproj/InfoPlist.strings", "\"CFBundleDisplayName\" = \"纸张\";")]);
        bundle(&root.join("Folder"), "Deep", &[]);
        bundle(&root.join("Paper.app/Contents"), "Helper", &[]);
        fs::create_dir_all(root.join("Broken.app")).unwrap();
        let mut apps = scan(&[root.clone(), root.clone()], true);
        apps.sort_by(|a, b| a.path.cmp(&b.path));
        let names: Vec<_> = apps.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, ["Deep", "纸张"]);
        assert_eq!(apps[1].aliases, ["Paper", "Inner"]);
        assert_eq!(scan(&[root.join("Paper.app")], false)[0].name, "Paper");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_the_systems_own_apps() {
        let apps = scan(&roots(), true);
        for (name, file) in [("备忘录", "Notes.app"), ("访达", "Finder.app"), ("计算器", "Calculator.app")] {
            let app = apps.iter().find(|a| a.path.ends_with(file)).unwrap_or_else(|| panic!("{file}"));
            assert_eq!(app.name, name);
        }
        assert!(apps.iter().any(|a| a.path.ends_with("Safari.app")));
    }

    #[test]
    fn icon_is_a_cached_png() {
        let cache = temp("icon");
        let app = Path::new("/System/Applications/Notes.app");
        let file = icon(app, &cache).unwrap();
        let bytes = fs::read(&file).unwrap();
        assert!(bytes.starts_with(b"\x89PNG") && bytes.len() > 1000, "{}", bytes.len());
        assert_eq!(icon(app, &cache).as_deref(), Some(file.as_path()));
        assert_eq!(fs::read_dir(&cache).unwrap().count(), 1);
        assert_eq!(icon(Path::new("/没有这个.app"), &cache), None);
        fs::remove_dir_all(cache).unwrap();
    }

    #[test]
    fn missing_files_do_not_open() {
        assert!(!open(Path::new("/没有这个.app")));
        assert!(!reveal(Path::new("/没有这个.app")));
        assert!(!copy_file(Path::new("/没有这个.app")));
    }
}
