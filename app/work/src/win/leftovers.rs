//! 一个应用在电脑里留下了什么，凭什么说是它的。只找，不动；怎么认在 `leftovers_rules.rs`，清掉和放回去在 `removing.rs`。没在真机上跑过。

use std::{
    fs,
    path::Path,
    sync::Mutex,
    sync::atomic::{AtomicUsize, Ordering},
    thread,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::CloseHandle,
        Storage::FileSystem::{CreateFileW, DELETE as MAY_DELETE, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING},
        System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance, IPersistFile, STGM_READ},
        UI::Shell::{IShellLinkW, ShellLink},
    },
    core::{HSTRING, Interface},
};
use winreg::{RegKey, enums::*};

use super::{
    Job, apps_rules,
    installed::{self, App, var},
    leftovers_rules::{self as rules, Key, Sort, Who},
    once,
    programs::trouble,
    removing::{self, Wanted},
    shelf_carry,
    who::{Com, text},
};
use crate::{Done, Trouble, Work};

#[derive(Clone, Debug)]
struct Item {
    path: String,
    what: &'static str,
    sort: Sort,
    proof: Value,
    /// 快捷方式、注册表项这些，里面不会有用户的东西。
    light: bool,
}
/// 给工具看过的，记在它的数据文件夹里：能力程序闲了会退，退了也不能忘。
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Seen {
    path: String,
    /// 是应用自己的一部分（装它的文件夹、快捷方式），应用卸掉了才能清。
    part: bool,
    sort: String,
    proof: Value,
    /// 认得出还是不是同一个：文件是盘和文件的编号，开机启动的是那条命令。
    mark: Option<String>,
    size: Option<u64>,
}
impl Seen {
    /// 还是看的时候那一个。当时就认不出的不算。
    fn still(&self) -> bool {
        self.mark.is_some() && mark(&self.path) == self.mark
    }
}
#[derive(Deserialize, Serialize)]
struct Look {
    app: String,
    items: Vec<Seen>,
}

fn who(app: &App) -> Who {
    Who::new(&app.name, app.key(), &app.publisher, app.folder.as_deref(), app.program.as_deref())
}
/// 放数据的几个地方，和装应用的几个地方。
fn places() -> Vec<String> {
    let mut all: Vec<String> = ["LOCALAPPDATA", "APPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(|name| var(name)).collect();
    all.extend(var("USERPROFILE").map(|profile| format!("{profile}\\AppData\\LocalLow")));
    all
}
fn menus() -> Vec<String> {
    ["APPDATA", "ProgramData"].iter().filter_map(|name| var(name)).map(|place| format!("{place}\\Microsoft\\Windows\\Start Menu\\Programs")).collect()
}
/// 里面有哪些文件夹。指到别处的不算：清它等于清别处的。
fn folders(place: &str) -> Vec<String> {
    fs::read_dir(format!("{place}\\")).into_iter().flatten().flatten().filter(|one| one.file_type().is_ok_and(|kind| kind.is_dir() && !kind.is_symlink())).map(|one| one.file_name().to_string_lossy().into_owned()).collect()
}
fn keys(place: &str) -> Vec<String> {
    let Some(key) = Key::of(place) else { return vec![] };
    let root = RegKey::predef(if key.machine { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER });
    root.open_subkey_with_flags(&key.path, KEY_READ).map(|one| one.enum_keys().flatten().collect()).unwrap_or_default()
}
/// 读快捷方式的组件要求在这样开的线上用。
fn shell() -> Com {
    Com::of(COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
}
/// 快捷方式指到哪。要先 `shell()`。
fn target(link: &Path) -> Option<String> {
    let mut path = vec![0; 1024];
    // SAFETY: 都在这个函数里用完；长度跟着 `path` 走
    unsafe {
        let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        shell.cast::<IPersistFile>().ok()?.Load(&HSTRING::from(link), STGM_READ).ok()?;
        shell.GetPath(&mut path, std::ptr::null_mut(), 0).ok()?;
    }
    Some(text(&path)).filter(|path| !path.is_empty())
}
/// 开始菜单里的快捷方式，最多往里三层。
fn links(place: &Path, deep: usize, out: &mut Vec<String>) {
    for one in fs::read_dir(place).into_iter().flatten().flatten() {
        let (path, kind) = (one.path(), one.file_type());
        if kind.as_ref().is_ok_and(|kind| kind.is_dir() && !kind.is_symlink()) && deep > 0 {
            links(&path, deep - 1, out);
        } else if kind.is_ok_and(|kind| kind.is_file()) && path.extension().is_some_and(|end| end.eq_ignore_ascii_case("lnk")) {
            out.push(path.to_string_lossy().into_owned());
        }
    }
}
/// 一条命令开的是哪个程序。
fn program(line: &str) -> Option<String> {
    apps_rules::split(&apps_rules::expand(line, var), |path| Path::new(path).is_file() || Path::new(&format!("{path}.exe")).is_file()).map(|(program, _)| program)
}
/// 登记成浏览器了没有。
fn browser(me: &Who) -> bool {
    const PLACE: &str = r"Software\Clients\StartMenuInternet";
    [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER].into_iter().any(|root| {
        let Ok(all) = RegKey::predef(root).open_subkey_with_flags(PLACE, KEY_READ) else { return false };
        all.enum_keys().flatten().filter_map(|name| all.open_subkey_with_flags(format!(r"{name}\shell\open\command"), KEY_READ).and_then(|one| one.get_value::<String, _>("")).ok()).filter_map(|line| program(&line)).any(|path| me.runs(&path, &installed::shared()))
    })
}

/// 应用自己和它留下的。
fn find(app: &App, all: &[App]) -> Vec<Item> {
    let (me, shared) = (who(app), installed::shared());
    let mut out = vec![Item { path: app.path.clone(), what: "app", sort: Sort::Own, proof: json!({ "kind": "app" }), light: false }];
    // 商店应用的数据由系统跟着一起删，单独动了它会打不开
    if app.in_store() {
        return out;
    }
    let others: Vec<Who> = all.iter().filter(|one| !one.path.eq_ignore_ascii_case(&app.path)).map(who).collect();
    if let Some(folder) = app.folder.as_ref().filter(|folder| !folder.eq_ignore_ascii_case(&app.path)) && let Some((sort, proof)) = rules::home(folder, &me, &others, &shared) {
        out.push(Item { path: folder.clone(), what: "app", sort, proof, light: false });
    }
    for root in places() {
        for (path, (sort, proof)) in rules::search(&root, &folders, &me, &others) {
            // 装它的文件夹上面说过了；包着它的那一层，别的是什么说不准
            if !app.folder.as_ref().is_some_and(|folder| rules::touches(folder, &path)) && !out.iter().any(|one| one.path.eq_ignore_ascii_case(&path)) {
                out.push(Item { path, what: "data", sort, proof, light: false });
            }
        }
    }
    for root in [r"HKCU\Software", r"HKLM\Software", r"HKLM\Software\WOW6432Node"] {
        for (path, (sort, proof)) in rules::search(root, &keys, &me, &others) {
            out.push(Item { path, what: "settings", sort, proof, light: true });
        }
    }
    let starts = || json!({ "kind": "starts" });
    for (machine, path) in [(false, rules::RUN), (true, rules::RUN), (true, rules::RUN_32)] {
        let root = RegKey::predef(if machine { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER });
        let Ok(list) = root.open_subkey_with_flags(path, KEY_READ) else { continue };
        for name in list.enum_values().flatten().map(|(name, _)| name).filter(|name| !name.is_empty()) {
            if list.get_value::<String, _>(&name).ok().and_then(|line| program(&line)).is_some_and(|path| me.runs(&path, &shared)) {
                out.push(Item { path: Key { machine, path: path.into(), value: Some(name) }.text(), what: "login", sort: Sort::Own, proof: starts(), light: true });
            }
        }
    }
    let _com = shell();
    for menu in menus() {
        let mut all = vec![];
        links(Path::new(&menu), 3, &mut all);
        for path in all {
            if target(Path::new(&path)).is_some_and(|to| me.runs(&apps_rules::expand(&to, var), &shared)) {
                let login = rules::inside(&path, &format!("{menu}\\Startup"));
                out.push(Item { path, what: if login { "login" } else { "app" }, sort: Sort::Own, proof: starts(), light: true });
            }
        }
    }
    // 上面的规则万一写错了，这里再拦一道
    let (places, menus) = (places(), menus());
    out.retain(|one| one.what == "app" && !one.light || Key::of(&one.path).map_or_else(|| rules::safe_file(&one.path, &places, &menus), |key| key.safe()));
    out
}

/// 现在这个用户动不动得了。只是试着打开，什么也不改。
fn movable(path: &str) -> bool {
    if let Some(key) = Key::of(path) {
        let root = RegKey::predef(if key.machine { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER });
        return root.open_subkey_with_flags(&key.path, if key.value.is_some() { KEY_SET_VALUE } else { KEY_READ | KEY_SET_VALUE | DELETE }).is_ok();
    }
    // SAFETY: 名字以零结尾，打开了马上关；大家都还能用它
    unsafe { CreateFileW(&HSTRING::from(path), MAY_DELETE.0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, None, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, None).map(|file| _ = CloseHandle(file)) }.is_ok()
}
fn mark(path: &str) -> Option<String> {
    match Key::of(path) {
        // 键没有编号，里面的设置本来就会变，只认还在不在
        Some(Key { value: None, .. }) => Some("key".into()),
        Some(key) => removing::read(&key).ok().map(|all| format!("{:?}", all[0].values)),
        None => shelf_carry::item_of(Path::new(path)).mark,
    }
}
fn story(app: &App, one: &Item, apart: bool, whole: Option<&'static str>, work: &Work) -> (Value, Seen) {
    let itself = one.path == app.path;
    let mut dear = if one.light || itself { None } else { whole };
    let mut weigh = |path: &str| rules::weigh(Path::new(path), &|| work.stopped(), &mut |name| dear = dear.or_else(|| rules::dear(name)));
    let size = match Key::of(&one.path) {
        Some(key) => removing::read(&key).ok().map(|all| all.iter().flat_map(|one| &one.values).map(|(name, _, bytes)| (name.len() + bytes.len()) as u64).sum()),
        // 装它的文件夹另列了一项，这里只说登记的那个程序，加起来才不会算两遍
        None if itself && apart => Some(app.program.as_deref().and_then(|path| fs::metadata(path).ok()).map_or(0, |about| about.len())),
        None if itself => app.folder.as_deref().and_then(&mut weigh).or(app.said),
        None => weigh(&one.path).map(|size| if one.what == "app" && !one.light { size.saturating_sub(app.program.as_deref().filter(|path| rules::inside(path, &one.path)).and_then(|path| fs::metadata(path).ok()).map_or(0, |about| about.len())) } else { size }),
    };
    let admin = if itself { app.for_all() } else { !movable(&one.path) };
    // 没看过里面的、动不了的也不勾
    let sure = one.sort == Sort::Own && (itself || dear.is_none() && size.is_some() && !admin);
    let mut out = json!({ "path": one.path, "what": one.what, "sort": one.sort.word(), "proof": one.proof, "sure": sure, "admin": admin });
    if let Some(size) = size {
        out["size"] = json!(size);
    }
    if let Some(dear) = dear.filter(|_| !itself) {
        out["dear"] = json!(dear);
    }
    (out, seen(one, size))
}
fn seen(one: &Item, size: Option<u64>) -> Seen {
    Seen { path: one.path.clone(), part: one.what == "app", sort: one.sort.word().into(), proof: one.proof.clone(), mark: mark(&one.path), size }
}
/// `{app}`。Homebrew 的清单 Windows 上没有，`list` 一直是 `false`。
fn leftovers(data: &Value, work: &Work) -> Done {
    let path = data["app"].as_str().filter(|path| !path.is_empty()).ok_or_else(|| trouble("failed:app"))?;
    let home = removing::home(data)?;
    let all = installed::catalog();
    let app = all.iter().find(|app| app.path.eq_ignore_ascii_case(path)).ok_or_else(|| trouble(format!("gone:{path}")))?;
    let items = find(app, &all);
    let me = who(app);
    let whole = rules::whole(&me, browser(&me));
    let apart = app.folder.as_ref().is_some_and(|folder| items[1..].iter().any(|one| one.path == *folder));
    let (next, ready) = (AtomicUsize::new(0), Mutex::new(vec![None; items.len()]));
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                while let Some((n, one)) = Some(next.fetch_add(1, Ordering::SeqCst)).and_then(|n| Some((n, items.get(n)?))).filter(|_| !work.stopped()) {
                    let done = story(app, one, apart, whole, work);
                    ready.lock().unwrap_or_else(|e| e.into_inner())[n] = Some(done);
                }
            });
        }
    });
    if work.stopped() {
        return Err(trouble("failed:stopped"));
    }
    let (stories, seen): (Vec<Value>, Vec<Seen>) = ready.into_inner().unwrap_or_else(|e| e.into_inner()).into_iter().flatten().unzip();
    removing::write(&home.join("leftovers.json"), &Look { app: app.path.clone(), items: seen })?;
    Ok(json!({ "items": stories, "list": false }))
}

/// 除了应用自己，还要清的。
pub struct Rest {
    home: std::path::PathBuf,
    items: Vec<Seen>,
}
impl Rest {
    /// 只能是最近一次找出来给用户看过的。
    pub fn of(data: &Value, app: &str, paths: &[&str]) -> Result<Self, Trouble> {
        if paths.is_empty() {
            return Ok(Self { home: Default::default(), items: vec![] });
        }
        let denied = || trouble("denied:app");
        let home = removing::home(data).map_err(|_| denied())?;
        let look: Look = fs::read(home.join("leftovers.json")).ok().and_then(|text| serde_json::from_slice(&text).ok()).ok_or_else(denied)?;
        if !look.app.eq_ignore_ascii_case(app) {
            return Err(denied());
        }
        let items = paths.iter().map(|path| look.items.iter().find(|one| one.path == *path).cloned().ok_or_else(denied)).collect::<Result<_, _>>()?;
        Ok(Self { home, items })
    }
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
    /// 卸载以前再找一遍：还在，还是它的，凭的也一样，才留下。卸了以后就没有东西可以比了。
    /// `going` 是应用也要卸；不卸的话，装它的文件夹和快捷方式不能动。
    pub fn check(&mut self, app: &App, going: bool, work: &Work) {
        if self.is_empty() {
            return;
        }
        let now = find(app, &installed::catalog());
        self.items.retain(|one| {
            let why = if one.part && !going { "failed:uninstall.first" } else if !now.iter().any(|found| found.path == one.path && found.sort.word() == one.sort && found.proof == one.proof) || !one.still() { "failed:leftover.changed" } else { return true };
            work.say(json!({ "failed": one.path, "why": why }));
            false
        });
    }
    /// 应用没卸掉，它的东西一样都不动。
    pub fn spare(&self, work: &Work) {
        self.items.iter().for_each(|one| work.say(json!({ "failed": one.path, "why": "failed:uninstall.left" })));
    }
    pub fn clear(&self, name: &str, icon: String, work: &Work) -> Result<(), Trouble> {
        if self.is_empty() {
            return Ok(());
        }
        let wanted: Vec<Wanted> = self.items.iter().map(|one| Wanted { path: one.path.clone(), size: one.size }).collect();
        removing::clear(name, icon, &wanted, &self.home, &|path| self.items.iter().any(|one| one.path == path && one.still()), work)
    }
}

pub const JOBS: &[Job] = &[once("apps.leftovers", leftovers)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    /// 只看，不动：挑一个真装着的，找出来的每一样都说得出凭什么，而且在许动的地方里。
    #[test]
    fn explains_everything_it_lists() {
        let place = tool::Scratch::new("win-leftovers");
        let all = installed::catalog();
        // 下面那个假的随时会没
        for app in all.iter().filter(|app| !app.name.starts_with("AtlasPretend")).take(5) {
            let found = leftovers(&json!({ "app": app.path, "home": place.0 }), &idle()).unwrap();
            let items = found["items"].as_array().unwrap();
            assert!(items[0]["path"] == app.path && items[0]["what"] == "app" && found["list"] == false);
            for one in &items[1..] {
                assert!(one["proof"]["kind"].is_string() && one["admin"].is_boolean(), "{one}");
                assert!(one["sure"] != true || one["sort"] == "own" && one["admin"] == false && one["size"].is_u64(), "{one}");
                assert!(!one["path"].as_str().unwrap().to_lowercase().ends_with(r"\microsoft"), "{one}");
            }
            // 没给它看过的不收
            let data = json!({ "home": place.0 });
            assert!(Rest::of(&data, &app.path, &[r"C:\别的"]).is_err() && Rest::of(&data, r"C:\没有.exe", &[&app.path]).is_err());
            assert!(!Rest::of(&data, &app.path, &[&app.path]).unwrap().is_empty());
        }
        assert_eq!(leftovers(&json!({ "app": r"C:\没有.exe", "home": place.0 }), &idle()).unwrap_err().0, r"gone:C:\没有.exe");
        assert!(leftovers(&json!({ "app": r"C:\没有.exe" }), &idle()).is_err());
    }

    /// 自己登记一个假的应用，卸载命令就是删掉这条登记：从找、卸、清到放回去走一遍。走的时候都删掉。
    #[test]
    fn takes_a_pretend_app_apart_and_puts_it_back() {
        const NAME: &str = "AtlasPretendPaintbox";
        const ENTRY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\AtlasPretendPaintbox";
        const OWN: &str = r"Software\AtlasPretendPaintbox";
        struct Gone;
        impl Drop for Gone {
            fn drop(&mut self) {
                let user = RegKey::predef(HKEY_CURRENT_USER);
                _ = user.delete_subkey_all(ENTRY);
                _ = user.delete_subkey_all(OWN);
            }
        }
        let (place, _gone) = (tool::Scratch::new("win-pretend"), Gone);
        let (folder, user) = (place.0.join(NAME), RegKey::predef(HKEY_CURRENT_USER));
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("box.exe"), "假的").unwrap();
        fs::write(folder.join("画.txt"), "内容").unwrap();
        user.create_subkey(OWN).unwrap().0.set_value("颜色", &"红").unwrap();
        let (entry, _) = user.create_subkey(ENTRY).unwrap();
        let reg = format!(r"{}\System32\reg.exe", super::super::programs::windows_folder());
        for (name, value) in [("DisplayName", NAME.to_owned()), ("InstallLocation", folder.to_string_lossy().into_owned()), ("DisplayIcon", folder.join("box.exe").to_string_lossy().into_owned()), ("UninstallString", format!(r#""{reg}" delete "HKCU\{ENTRY}" /f"#))] {
            entry.set_value(name, &value).unwrap();
        }
        drop(entry);

        let run = |name: &str, more: Value| {
            let mut data = json!({ "home": place.0.join("home") });
            data.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            (super::super::find(name).unwrap().run)(&data, &idle())
        };
        let app = folder.join("box.exe").to_string_lossy().into_owned();
        let (home, key) = (folder.to_string_lossy().into_owned(), format!(r"HKCU\{OWN}"));
        let found = run("apps.leftovers", json!({ "app": app })).unwrap();
        let one = |path: &str| found["items"].as_array().unwrap().iter().find(|one| one["path"] == path).cloned().unwrap();
        assert_eq!((&one(&app)["sure"], &one(&home)["sort"], &one(&home)["sure"]), (&json!(true), &json!("own"), &json!(true)));
        assert_eq!((&one(&key)["sort"], &one(&key)["sure"], &one(&key)["what"]), (&json!("maybe"), &json!(false), &json!("settings")));

        // 应用不卸，装它的文件夹就不动；没看过的不收
        assert_eq!(run("apps.remove", json!({ "app": app, "paths": [home] })).unwrap(), false);
        assert!(folder.join("box.exe").exists());
        assert_eq!(run("apps.remove", json!({ "app": app, "paths": [app, r"HKCU\Software\别的"] })).unwrap_err().0, "denied:app");

        assert_eq!(run("apps.remove", json!({ "app": app, "paths": [app, home, key] })).unwrap(), true);
        assert!(user.open_subkey(ENTRY).is_err() && user.open_subkey(OWN).is_err());
        let past = run("apps.removed", json!({})).unwrap();
        assert_eq!(past[0]["name"], NAME);
        let back = run("apps.putBack", json!({ "id": past[0]["id"] })).unwrap();
        assert_eq!((&back["back"], &back["stuck"]), (&past[0]["all"], &json!(0)));
        assert_eq!(user.open_subkey(OWN).unwrap().get_value::<String, _>("颜色").unwrap(), "红");
        // 回收站关着的机器上它一直没动，也在
        assert_eq!(fs::read_to_string(folder.join("画.txt")).unwrap(), "内容");
    }

    #[test]
    fn follows_shortcuts_and_commands() {
        let windows = super::super::programs::windows_folder();
        let notepad = format!(r"{windows}\System32\notepad.exe");
        assert!(program(&format!("\"{notepad}\" /x")).is_some_and(|path| path == notepad));
        assert!(program(r"%SystemRoot%\System32\notepad.exe -a").is_some_and(|path| path.eq_ignore_ascii_case(&notepad)));
        let place = tool::Scratch::new("win-mark");
        let (_com, link) = (shell(), place.0.join("记事本.lnk"));
        // SAFETY: 都在这条线上用完
        unsafe {
            let made: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            made.SetPath(&HSTRING::from(&*notepad)).unwrap();
            made.cast::<IPersistFile>().unwrap().Save(&HSTRING::from(link.as_path()), true).unwrap();
        }
        assert!(target(&link).is_some_and(|path| path.eq_ignore_ascii_case(&notepad)) && target(Path::new(r"C:\没有.lnk")).is_none());
        let mut all = vec![];
        links(&place.0, 1, &mut all);
        assert_eq!(all, [link.to_string_lossy()]);
        // 换了一个同名的就认得出
        let folder = place.0.join("a");
        fs::create_dir(&folder).unwrap();
        let path = folder.to_string_lossy().into_owned();
        let before = mark(&path);
        assert!(before.is_some() && before == mark(&path) && movable(&path));
        fs::rename(&folder, place.0.join("b")).unwrap();
        fs::create_dir(&folder).unwrap();
        assert!(mark(&path) != before && mark(&place.0.join("没有").to_string_lossy()).is_none());
    }
}
