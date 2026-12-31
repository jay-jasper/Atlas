//! 本机应用：扫描、中文名、图标、打开。目前只有 macOS。

use std::{
    collections::{HashMap, HashSet},
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};

use objc2::{rc::autoreleasepool, runtime::{AnyObject, ProtocolObject}};
use objc2_app_kit::{
    NSApplicationActivationPolicy, NSPasteboard, NSRunningApplication, NSWorkspace, NSWorkspaceOpenConfiguration,
};
use objc2_foundation::{NSArray, NSDictionary, NSFileManager, NSString, NSURL};

#[derive(Debug, Clone, PartialEq)]
pub struct App {
    /// 显示的名字，跟着界面语言走。
    pub name: String,
    /// 其他能搜到它的名字。
    pub aliases: Vec<String>,
    pub path: PathBuf,
}

/// 这台电脑是什么系统。
pub fn about() -> serde_json::Value {
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    let patch = if version.patchVersion > 0 { format!(".{}", version.patchVersion) } else { String::new() };
    serde_json::json!({ "os": "macos", "version": format!("{}.{}{patch}", version.majorVersion, version.minorVersion), "arch": std::env::consts::ARCH })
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
    let name = NSFileManager::defaultManager().displayNameAtPath(&NSString::from_str(&path.to_string_lossy()));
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

/// 系统设置的一页，或者一页里的一处。
#[derive(Debug, Clone, PartialEq)]
pub struct Setting {
    pub name: String,
    pub aliases: Vec<String>,
    /// 打开它的地址。
    pub link: String,
    /// 一页里的一处，写它在哪一页；整页的是空的。
    pub page: String,
}
const SETTINGS: &str = "/System/Library/ExtensionKit/Extensions";
const SETTINGS_LINK: &str = "x-apple.systempreferences:";
/// 接了设备、归单位管或者有事要处理才有的几页，平时打不开。
const SOMETIMES: [&str; 9] = ["CD-DVD", "ClassKit", "Classroom", "FollowUp", "Touch-Settings", "HeadphoneSettings", "Game-Controller", "SecurityImprovements", "Home.PrivacySettings"];
/// 每一页的编号和它的文件，取图标用。
static PANES: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);

fn pane(link: &Path) -> Option<PathBuf> {
    let id = link.to_str()?.strip_prefix(SETTINGS_LINK)?.split('?').next()?;
    PANES.lock().unwrap_or_else(|e| e.into_inner()).as_ref()?.get(id).cloned()
}

/// 系统设置里能去的地方，名字都是系统自己写的。
pub fn settings(chinese: bool) -> Vec<Setting> {
    let mut found = vec![];
    let mut panes = HashMap::new();
    for entry in fs::read_dir(SETTINGS).into_iter().flatten().flatten() {
        if let Some((id, all)) = autoreleasepool(|_| setting(&entry.path(), chinese)) {
            panes.insert(id, entry.path());
            found.extend(all);
        }
    }
    *PANES.lock().unwrap_or_else(|e| e.into_inner()) = Some(panes);
    found
}

fn setting(path: &Path, chinese: bool) -> Option<(String, Vec<Setting>)> {
    let info = plist(&path.join("Contents/Info.plist"))?;
    let about = child(&info, "EXAppExtensionAttributes")?;
    if string(&about, "EXExtensionPointIdentifier")? != "com.apple.Settings.extension.ui" {
        return None;
    }
    let id = string(&info, "CFBundleIdentifier")?;
    if SOMETIMES.iter().any(|one| id.contains(one)) {
        return None;
    }
    let resources = path.join("Contents/Resources");
    let zh = localized_name(&resources, &["zh_CN", "zh-Hans"]);
    // 有的只在清单里写英文名；程序自己的代号不算
    let en = localized_name(&resources, &["en"]).or_else(|| display_name(&info).filter(|n| !n.contains("Extension") && !n.contains('_')));
    let (name, other) = if chinese { (zh.or_else(|| en.clone())?, en) } else { (en.or_else(|| zh.clone())?, zh) };
    let link = format!("{SETTINGS_LINK}{id}");
    let mut all = vec![Setting { aliases: other.into_iter().filter(|o| *o != name).collect(), name: name.clone(), link: link.clone(), page: String::new() }];
    let words = child(&about, "SettingsExtensionAttributes").and_then(|a| string(&a, "searchTermsFileName"));
    let words = words.and_then(|file| plist(&resources.join(format!("{}.lproj/{file}.searchTerms", if chinese { "zh_CN" } else { "en" }))));
    for (place, group) in words.iter().flat_map(|w| w.allKeys().to_vec()).filter_map(|key| Some((key.to_string(), child(words.as_ref()?, &key.to_string())?))) {
        let Some(list) = group.objectForKey(&NSString::from_str("localizableStrings")).and_then(|v| v.downcast::<NSArray>().ok()) else { continue };
        for one in list.iter().filter_map(|v| v.downcast::<NSDictionary>().ok()) {
            // SAFETY: 属性表的键都是字符串。
            let Some(title) = string(unsafe { one.cast_unchecked::<NSString, AnyObject>() }, "title") else { continue };
            // `Main` 就是整页，没有更细的地方可去
            let link = if place == "Main" { link.clone() } else { format!("{link}?{place}") };
            all.push(Setting { name: title, aliases: vec![], link, page: name.clone() });
        }
    }
    Some((id, all))
}

fn string(dict: &Plist, key: &str) -> Option<String> {
    let text = dict.objectForKey(&NSString::from_str(key))?.downcast_ref::<NSString>()?.to_string();
    (!text.trim().is_empty()).then_some(text)
}
fn child(dict: &Plist, key: &str) -> Option<objc2::rc::Retained<Plist>> {
    let found = dict.objectForKey(&NSString::from_str(key))?.downcast::<NSDictionary>().ok()?;
    // SAFETY: 属性表的键都是字符串。
    Some(unsafe { objc2::rc::Retained::cast_unchecked(found) })
}

/// 图标存成 PNG，返回文件位置。文件改过以后会重新取。
pub fn icon(path: &Path, cache: &Path) -> Option<PathBuf> {
    let pane = pane(path);
    let path = pane.as_deref().unwrap_or(path);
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

/// 打开应用、文件、系统设置的一页，或者词典里的一个词。文件已经不在时返回 `false`。
pub fn open(path: &Path) -> bool {
    if let Some(link) = path.to_str().filter(|p| p.starts_with(SETTINGS_LINK) || p.starts_with("dict://")) {
        return open_link(link);
    }
    path.exists() && file_url(path).is_some_and(|u| NSWorkspace::sharedWorkspace().openURL(&u))
}

/// 能打开它的应用和名字，系统默认的在前。
pub fn openers(path: &Path) -> Vec<(PathBuf, String)> {
    let Some(url) = file_url(path).filter(|_| path.exists()) else { return vec![] };
    let desk = NSWorkspace::sharedWorkspace();
    let first = desk.URLForApplicationToOpenURL(&url);
    let mut seen = HashSet::new();
    first
        .into_iter()
        .chain(desk.URLsForApplicationsToOpenURL(&url).iter())
        .filter_map(|app| Some(PathBuf::from(app.path()?.to_string())))
        .filter(|app| seen.insert(app.clone()))
        .map(|app| {
            let name = NSFileManager::defaultManager().displayNameAtPath(&NSString::from_str(&app.to_string_lossy())).to_string();
            (app, name.trim_end_matches(".app").to_owned())
        })
        .collect()
}
/// 用这个应用打开它。
pub fn open_with(path: &Path, app: &Path) -> bool {
    let (Some(file), Some(app_url)) = (file_url(path), file_url(app)) else { return false };
    if !path.exists() || !app.exists() {
        return false;
    }
    NSWorkspace::sharedWorkspace().openURLs_withApplicationAtURL_configuration_completionHandler(&NSArray::from_retained_slice(&[file]), &app_url, &NSWorkspaceOpenConfiguration::configuration(), None);
    true
}
/// 正在最前面就隐藏，不然打开、拿到前面。给应用的快捷键用。
pub fn toggle(path: &Path) -> bool {
    let same = |a: &Path| a == path || a.canonicalize().ok().zip(path.canonicalize().ok()).is_some_and(|(a, b)| a == b);
    match running_apps().into_iter().find(|(p, app)| app.isActive() && same(p)) {
        Some((_, app)) => app.hide(),
        None => open(path),
    }
}

/// 一个应用装在哪。
pub fn place_of(id: &str) -> Option<PathBuf> {
    NSWorkspace::sharedWorkspace().URLForApplicationWithBundleIdentifier(&NSString::from_str(id))?.path().map(|path| path.to_string().into())
}

/// 移到废纸篓。没移成是 `None`；里面是它现在在哪，系统没说就是空的。
pub fn trash(path: &Path) -> Option<PathBuf> {
    let mut place = None;
    NSFileManager::defaultManager().trashItemAtURL_resultingItemURL_error(&*file_url(path)?, Some(&mut place)).ok()?;
    Some(place.and_then(|place| place.path()).map(|p| p.to_string().into()).unwrap_or_default())
}
/// 从废纸篓放回原处。原处又有了同名的就不放。
pub fn put_back(from: &Path, to: &Path) -> bool {
    let (Some(from), Some(to)) = (file_url(from), file_url(to)) else { return false };
    NSFileManager::defaultManager().moveItemAtURL_toURL_error(&from, &to).is_ok()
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

/// 用默认的浏览器或邮件打开。
pub fn open_link(link: &str) -> bool {
    NSURL::URLWithString(&NSString::from_str(link)).is_some_and(|url| NSWorkspace::sharedWorkspace().openURL(&url))
}

/// 在访达中选中它。
pub fn reveal(paths: &[PathBuf]) -> bool {
    let urls: Vec<_> = paths.iter().filter(|path| path.exists()).filter_map(|path| file_url(path)).collect();
    if !urls.is_empty() {
        NSWorkspace::sharedWorkspace().activateFileViewerSelectingURLs(&NSArray::from_retained_slice(&urls));
    }
    !urls.is_empty()
}

/// 把文件本身放进剪贴板。
pub fn copy_files(paths: &[PathBuf]) -> bool {
    let urls: Vec<_> = paths.iter().filter(|p| p.exists()).filter_map(|p| file_url(p)).map(ProtocolObject::from_retained).collect();
    if urls.is_empty() || urls.len() < paths.len() {
        return false; // 少了一个也不算复制好了
    }
    let board = NSPasteboard::generalPasteboard();
    board.clearContents();
    board.writeObjects(&NSArray::from_retained_slice(&urls))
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

    #[test]
    fn system_settings_have_names_places_and_icons() {
        let zh = settings(true);
        let page = zh.iter().find(|s| s.link.ends_with("com.apple.BluetoothSettings") && s.page.is_empty()).unwrap();
        assert_eq!((page.name.as_str(), page.aliases.as_slice()), ("蓝牙", ["Bluetooth".to_owned()].as_slice()));
        assert!(zh.iter().any(|s| s.link.ends_with("?Privacy_Camera") && !s.page.is_empty()));
        assert!(!zh.iter().any(|s| s.name.ends_with("Extension")), "{:?}", zh.iter().filter(|s| s.name.ends_with("Extension")).collect::<Vec<_>>());
        assert!(settings(false).iter().any(|s| s.name == "Bluetooth" && s.page.is_empty()));
        let dir = temp("settings");
        assert!(icon(Path::new(&page.link), &dir).is_some());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_text_file_can_be_opened_by_some_app() {
        let dir = temp("openers");
        let file = dir.join("a.txt");
        fs::write(&file, "a").unwrap();
        let all = openers(&file);
        assert!(all.iter().any(|(app, name)| app.exists() && !name.is_empty() && !name.ends_with(".app")), "{all:?}");
        assert_eq!(all.len(), all.iter().map(|a| &a.0).collect::<HashSet<_>>().len());
        assert!(openers(&dir.join("none.txt")).is_empty());
        assert!(!open_with(&dir.join("none.txt"), &all[0].0));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn trash_and_put_back_keep_what_is_already_there() {
        let dir = temp("trash");
        let file = dir.join("atlas-test-trash.txt");
        fs::write(&file, "old").unwrap();
        let place = trash(&file).unwrap();
        assert!(!file.exists() && place.exists());
        fs::write(&file, "new").unwrap();
        assert!(!put_back(&place, &file));
        assert_eq!(fs::read_to_string(&file).unwrap(), "new");
        fs::remove_file(&file).unwrap();
        assert!(put_back(&place, &file));
        assert_eq!(fs::read_to_string(&file).unwrap(), "old");
        assert!(trash(&dir.join("none")).is_none());
        fs::remove_dir_all(dir).unwrap();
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
        assert!(!reveal(&["/没有这个.app".into()]));
        assert!(!copy_files(&[PathBuf::from("/没有这个.app")]) && !copy_files(&[]));
    }
}
