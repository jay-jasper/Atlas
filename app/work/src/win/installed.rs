//! 装了哪些应用：在哪、多大、多久没用，和卸载。卸载走应用自己登记的卸载程序（系统安装器、商店应用用系统的），它留下的另外清，见 `leftovers.rs`。

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Mutex, TryLockError, atomic::{AtomicUsize, Ordering}},
    thread::{self, sleep},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    ApplicationModel::{Package, PackageSignatureKind},
    Management::Deployment::PackageManager,
    Win32::{
        Foundation::{ERROR_CANCELLED, HANDLE},
        Security::Cryptography::*,
        Storage::EnhancedStorage::PKEY_Link_TargetParsingPath,
        System::Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
        UI::{Shell::*, WindowsAndMessaging::SW_SHOWNORMAL},
    },
    core::{HSTRING, Interface, PCWSTR, w},
};
use winreg::{RegKey, enums::*};

use super::{
    Job, apps_rules,
    leftovers::Rest,
    once,
    programs::{self, trouble},
    running,
    who::{self, Com, Held, take, text},
};
use crate::{Done, Trouble, Work};

const FOLDER: &str = "shell:AppsFolder\\";

// ---- 开始菜单 ----

/// 开始菜单里的一项。编号和主程序的 `win/apps.rs` 算得一样。
#[derive(Clone)]
pub struct Item {
    pub id: String,
    pub name: String,
    /// `shell:AppsFolder\编号`，能打开，也能取图标。
    pub place: String,
    pub target: Option<String>,
}
pub fn menu() -> Vec<Item> {
    let _com = Com::new();
    // SAFETY: 组件都在这个函数里用完就放，字由 `take` 放
    unsafe {
        let Ok(items) = SHCreateItemFromParsingName::<_, _, IShellItem>(w!("shell:AppsFolder"), None).and_then(|folder| folder.BindToHandler::<_, IEnumShellItems>(None, &BHID_EnumItems)) else { return vec![] };
        let mut all = vec![];
        loop {
            let mut item = [None];
            _ = items.Next(&mut item, None);
            let [Some(item)] = item else { break };
            let (Some(name), Some(place)) = (take(item.GetDisplayName(SIGDN_NORMALDISPLAY)), take(item.GetDisplayName(SIGDN_PARENTRELATIVEPARSING))) else { continue };
            if !is_app(&name, &place) {
                continue;
            }
            let target = item.cast::<IShellItem2>().ok().and_then(|item| take(item.GetString(&PKEY_Link_TargetParsingPath)));
            let file = target.as_ref().and_then(|target| Path::new(target).file_name()).map(|file| file.to_string_lossy().to_lowercase());
            all.push(Item { id: file.unwrap_or_else(|| place.clone()), name, place: format!("{FOLDER}{place}"), target });
        }
        all
    }
}
/// 说明、网址和卸载不是应用。
fn is_app(name: &str, place: &str) -> bool {
    let (name, place) = (name.to_lowercase(), place.to_lowercase());
    let other = [".chm", ".html", ".htm", ".url", ".txt", ".pdf", ".rtf", ".msc"].iter().any(|end| place.ends_with(end)) || place.starts_with("http");
    !other && !name.starts_with("uninstall") && !name.ends_with(" uninstaller") && !name.starts_with("卸载")
}

// ---- 装了哪些 ----

/// 怎么卸。
#[derive(Clone, Debug)]
enum How {
    /// 登记在注册表的哪里，和它自己写的卸载命令。
    Entry { root: isize, view: u32, key: String, command: String },
    /// 商店应用的完整名字。
    Store(String),
}
#[derive(Clone, Debug)]
pub struct App {
    /// 程序在哪；商店应用是 `shell:AppsFolder\编号`；找不到程序的是文件夹，再没有就是 `uninstall:登记的名字`。
    pub path: String,
    pub id: String,
    pub name: String,
    pub version: String,
    /// 登记的是谁做的。
    pub publisher: String,
    pub program: Option<String>,
    pub folder: Option<String>,
    icon: String,
    /// 它自己登记的大小，字节。
    pub said: Option<u64>,
    pub by_store: bool,
    how: How,
}
impl App {
    /// 它在卸载记录里的名字；商店应用是空的。
    pub fn key(&self) -> &str {
        match &self.how { How::Entry { key, .. } => key, How::Store(_) => "" }
    }
    /// 由系统装、由系统卸的那种，不一定是从商店来的。
    pub fn in_store(&self) -> bool {
        matches!(self.how, How::Store(_))
    }
    /// 给整台电脑装的，卸载要管理员。
    pub fn for_all(&self) -> bool {
        matches!(self.how, How::Entry { root, .. } if root == HKEY_LOCAL_MACHINE as isize)
    }
}
pub fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}
/// 大家共用的那几层文件夹。
pub fn shared() -> Vec<String> {
    let profile = var("USERPROFILE").unwrap_or_default();
    let mut all: Vec<String> = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP"].iter().filter_map(|name| var(name)).collect();
    all.extend(["Desktop", "Documents", "Downloads", r"AppData\Local\Programs", r"AppData\Local\Microsoft"].map(|part| format!("{profile}\\{part}")));
    all.extend(var("ProgramFiles").map(|place| format!("{place}\\Common Files")));
    all
}
const UNINSTALL: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
/// 注册表里登记的。
fn entries(menu: &[Item]) -> Vec<App> {
    let (shared, windows) = (shared(), programs::windows_folder());
    let targets: Vec<(String, String)> = menu.iter().filter_map(|one| Some((one.name.clone(), one.target.clone()?))).collect();
    let mut all = vec![];
    for (root, view) in [(HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY), (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY), (HKEY_CURRENT_USER, 0)] {
        let Ok(list) = RegKey::predef(root).open_subkey_with_flags(UNINSTALL, KEY_READ | view) else { continue };
        for key in list.enum_keys().flatten() {
            let Ok(one) = list.open_subkey_with_flags(&key, KEY_READ | view) else { continue };
            let words = |name: &str| one.get_value::<String, _>(name).unwrap_or_default().trim_matches(['\0', ' ']).to_owned();
            let number = |name: &str| one.get_value::<u32, _>(name).unwrap_or(0);
            let (name, command) = (words("DisplayName"), words("UninstallString"));
            // 系统的部件、补丁、别人的附件，系统设置里也不列
            let part = number("SystemComponent") == 1 || !words("ParentKeyName").is_empty() || ["hotfix", "security update", "update rollup", "service pack"].contains(&words("ReleaseType").to_lowercase().as_str());
            if name.is_empty() || part || command.is_empty() && number("WindowsInstaller") != 1 {
                continue;
            }
            let command = if number("NoRemove") == 1 { String::new() } else if command.is_empty() { format!("msiexec /X{key}") } else { command };
            let written = apps_rules::expand(&words("InstallLocation"), var).trim().trim_matches('"').trim_end_matches('\\').to_owned();
            let written = Some(written).filter(|folder| apps_rules::own_folder(folder, &shared) && Path::new(folder).is_dir());
            let icon = apps_rules::expand(&words("DisplayIcon"), var);
            let program = apps_rules::program(&name, written.as_deref(), &icon, &targets, &windows).filter(|path| Path::new(path).is_file()).map(str::to_owned);
            // 没写装在哪的，看程序旁边是不是它自己的文件夹
            let folder = written.or_else(|| program.as_deref().and_then(|path| Path::new(path).parent()).map(|place| place.to_string_lossy().into_owned()).filter(|place| apps_rules::own_folder(place, &shared)));
            let file = program.as_deref().and_then(|path| Path::new(path).file_name()).map(|file| file.to_string_lossy().to_lowercase());
            all.push(App {
                path: program.clone().or_else(|| folder.clone()).unwrap_or_else(|| format!("uninstall:{key}")), id: file.unwrap_or_else(|| key.clone()), name, version: words("DisplayVersion"), publisher: words("Publisher"), program, folder, icon,
                said: Some(u64::from(number("EstimatedSize")) * 1024).filter(|size| *size > 0), by_store: false, how: How::Entry { root: root as isize, view, key, command },
            });
        }
    }
    all
}
/// 商店应用。系统自己的、给别的应用打底的不算。
fn packages(menu: &[Item]) -> windows::core::Result<Vec<App>> {
    let mut all = vec![];
    for one in PackageManager::new()?.FindPackagesByUserSecurityId(&HSTRING::new())? {
        let mine = |one: &Package| -> windows::core::Result<Option<App>> {
            let kind = one.SignatureKind()?;
            if one.IsFramework()? || one.IsResourcePackage()? || one.IsBundle()? || one.IsOptional()? || kind == PackageSignatureKind::System {
                return Ok(None);
            }
            let id = one.Id()?;
            // 开始菜单里没有的，用户看不见也打不开
            let start = format!("{FOLDER}{}!", id.FamilyName()?);
            let Some(item) = menu.iter().find(|item| item.place.starts_with(&start)) else { return Ok(None) };
            let v = id.Version()?;
            let folder = one.InstalledLocation().and_then(|place| place.Path()).ok().map(|place| place.to_string());
            Ok(Some(App {
                path: item.place.clone(), id: item.place[FOLDER.len()..].to_owned(), name: item.name.clone(), version: format!("{}.{}.{}.{}", v.Major, v.Minor, v.Build, v.Revision),
                publisher: String::new(), program: None, folder, icon: item.place.clone(), said: None, by_store: kind == PackageSignatureKind::Store, how: How::Store(id.FullName()?.to_string()),
            }))
        };
        // 一个装坏了的不影响别的
        all.extend(mine(&one).ok().flatten());
    }
    Ok(all)
}
/// Atlas 自己不在这里卸。
fn is_atlas(app: &App) -> bool {
    let me = std::env::current_exe().unwrap_or_default().to_string_lossy().to_lowercase();
    app.folder.as_ref().is_some_and(|folder| me.starts_with(&format!("{}\\", folder.to_lowercase())))
}
/// 自己装的全部，一个位置只留一条：同一个应用常常登记两遍。
pub fn catalog() -> Vec<App> {
    let _com = Com::new();
    let menu = menu();
    let mut seen = HashSet::new();
    let mut all = entries(&menu);
    all.extend(packages(&menu).unwrap_or_default());
    all.retain(|app| !is_atlas(app) && seen.insert(app.path.to_lowercase()));
    all
}
fn known(path: &str) -> Result<App, Trouble> {
    catalog().into_iter().find(|app| app.path.eq_ignore_ascii_case(path)).ok_or_else(|| trouble(format!("gone:{path}")))
}
/// 从开始菜单、资源管理器打开的，系统记着上次是什么时候；开机自己启动的不算。没写进文档，从 Windows 7 起一直是这样。
fn used() -> HashMap<String, u64> {
    let mut all = HashMap::new();
    for kind in ["{CEBFF5CD-ACE2-4F4F-9178-9926F41749EA}", "{F4E57C4B-2036-45F0-A9AB-443BCFE33D9F}"] {
        let Ok(list) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist\{kind}\Count")) else { continue };
        for (name, value) in list.enum_values().flatten() {
            if let Some(at) = apps_rules::opened(&value.bytes) {
                let old = all.entry(apps_rules::unscramble(&name)).or_insert(0);
                *old = at.max(*old);
            }
        }
    }
    all
}
fn last(app: &App, used: &HashMap<String, u64>) -> Option<u64> {
    let own = app.id.to_lowercase();
    let program = app.program.as_ref().map(|path| path.to_lowercase());
    used.iter().filter(|(name, _)| match &program {
        // 系统文件夹里的只记着后面那段
        Some(path) => *name == path || name.starts_with('\\') && path.ends_with(name.as_str()),
        None => **name == own,
    }).map(|(_, at)| *at).max()
}
fn about(app: &App, used: &HashMap<String, u64>) -> Value {
    let mut one = json!({ "path": app.path, "id": app.id, "name": app.name, "version": app.version });
    if let Some(at) = last(app, used) {
        one["used"] = json!(at);
    }
    if app.by_store {
        one["by"] = json!("store");
    }
    one
}
fn installed(_: &Value, _: &Work) -> Done {
    let (used, (places, stores)) = (used(), running::open_now());
    Ok(catalog().iter().map(|app| {
        let mut one = about(app, &used);
        one["find"] = json!(apps_rules::searchable(&app.name));
        one["running"] = json!(match &app.program { Some(path) => places.contains(&path.to_lowercase()), None => stores.contains(&app.id) });
        one
    }).collect())
}
/// `{paths, icon, size}`：量好一个、画好一个就说，攒一小会儿一起说。
fn details(data: &Value, work: &Work) -> Done {
    let wanted: HashSet<String> = data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_lowercase).collect();
    let all: Vec<App> = catalog().into_iter().filter(|app| wanted.contains(&app.path.to_lowercase())).collect();
    let side = data["icon"].as_f64().unwrap_or(0.0).clamp(0.0, 256.0) as u32;
    let (ready, next, busy) = (Mutex::new(vec![]), AtomicUsize::new(0), AtomicUsize::new(0));
    let add = |one: Value| ready.lock().unwrap_or_else(|e| e.into_inner()).push(one);
    let flush = || {
        let some = std::mem::take(&mut *ready.lock().unwrap_or_else(|e| e.into_inner()));
        if !some.is_empty() && !work.stopped() {
            work.say(json!(some));
        }
    };
    thread::scope(|scope| {
        if side > 0 {
            busy.fetch_add(1, Ordering::SeqCst);
            scope.spawn(|| {
                for app in all.iter().take_while(|_| !work.stopped()) {
                    let place = app.program.clone().unwrap_or_else(|| apps_rules::icon_file(&app.icon).to_owned());
                    if let Some(icon) = Some(place).filter(|place| !place.is_empty()).and_then(|place| programs::icon(&place, side)) {
                        add(json!({ "path": app.path, "icon": icon }));
                    }
                }
                busy.fetch_sub(1, Ordering::SeqCst);
            });
        }
        for _ in 0..if data["size"] == true { 4 } else { 0 } {
            busy.fetch_add(1, Ordering::SeqCst);
            scope.spawn(|| {
                while let Some(app) = all.get(next.fetch_add(1, Ordering::SeqCst)).filter(|_| !work.stopped()) {
                    // 量不到文件夹的，用它自己登记的；都没有就不说
                    let size = app.folder.as_ref().and_then(|folder| apps_rules::measure(Path::new(folder), &|| work.stopped())).filter(|size| *size > 0).or(app.said);
                    if let Some(size) = size.filter(|_| !work.stopped()) {
                        add(json!({ "path": app.path, "size": size }));
                    }
                }
                busy.fetch_sub(1, Ordering::SeqCst);
            });
        }
        while busy.load(Ordering::SeqCst) > 0 {
            sleep(Duration::from_millis(120));
            flush();
        }
    });
    flush();
    Ok(Value::Null)
}
fn info(data: &Value, _: &Work) -> Done {
    let app = known(data["path"].as_str().filter(|path| !path.is_empty()).ok_or_else(|| trouble("failed:path"))?)?;
    let mut one = about(&app, &used());
    one["build"] = json!(app.program.as_ref().and_then(|path| programs::version(Path::new(path))).unwrap_or_else(|| app.version.clone()));
    if let Some(team) = team(&app) {
        one["team"] = json!(team);
    }
    Ok(one)
}
/// 谁签的名。
pub fn team(app: &App) -> Option<String> {
    let team = match &app.how {
        // 完整名字最后一段是开发者的编号
        How::Store(name) => name.rsplit('_').next().map(str::to_owned),
        How::Entry { .. } => app.program.as_ref().and_then(|path| signer(Path::new(path))),
    };
    team.filter(|team| !team.is_empty())
}
/// 程序文件里的签名写的是谁。只读出来，不查对不对；签在系统目录里的读不到。
fn signer(path: &Path) -> Option<String> {
    let path = HSTRING::from(path);
    let (mut store, mut message) = (HCERTSTORE::default(), std::ptr::null_mut());
    // SAFETY: 成功才有这两样，读完都放；大小先问再给
    unsafe {
        CryptQueryObject(CERT_QUERY_OBJECT_FILE, path.as_ptr().cast(), CERT_QUERY_CONTENT_FLAG_PKCS7_SIGNED_EMBED, CERT_QUERY_FORMAT_FLAG_BINARY, 0, None, None, None, Some(&mut store), Some(&mut message), None).ok()?;
        let name = (|| {
            let mut size = 0;
            CryptMsgGetParam(message, CMSG_SIGNER_CERT_INFO_PARAM, 0, None, &mut size).ok()?;
            let mut buffer = vec![0u64; size as usize / 8 + 1];
            CryptMsgGetParam(message, CMSG_SIGNER_CERT_INFO_PARAM, 0, Some(buffer.as_mut_ptr().cast()), &mut size).ok()?;
            let one = CertFindCertificateInStore(store, X509_ASN_ENCODING | PKCS_7_ASN_ENCODING, 0, CERT_FIND_SUBJECT_CERT, Some(buffer.as_ptr().cast()), None);
            if one.is_null() {
                return None;
            }
            let mut name = [0u16; 512];
            CertGetNameStringW(one, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, None, Some(&mut name));
            _ = CertFreeCertificateContext(Some(one));
            Some(text(&name))
        })();
        _ = CryptMsgClose(Some(message));
        _ = CertCloseStore(Some(store), 0);
        name.filter(|name| !name.is_empty())
    }
}

// ---- 卸载 ----

/// 还登记着没有。
fn there(how: &How) -> bool {
    match how {
        How::Entry { root, view, key, .. } => RegKey::predef(*root as _).open_subkey_with_flags(format!("{UNINSTALL}\\{key}"), KEY_READ | view).is_ok(),
        How::Store(name) => {
            let _com = Com::new();
            PackageManager::new().and_then(|all| all.FindPackageByUserSecurityIdPackageFullName(&HSTRING::new(), &HSTRING::from(name))).is_ok()
        }
    }
}
/// 开着就先请它退出，等它问完要不要保存。
fn leave(app: &App, work: &Work) -> Result<(), Trouble> {
    let mine = || programs::apps().into_iter().filter(|one| match &app.program {
        Some(path) => one.program.path.to_string_lossy().eq_ignore_ascii_case(path),
        None => one.program.id == app.id,
    }).collect::<Vec<_>>();
    mine().iter().flat_map(|one| &one.windows).for_each(|window| _ = programs::close(*window));
    for _ in 0..30 {
        if mine().is_empty() || work.stopped() {
            return Ok(());
        }
        sleep(Duration::from_millis(200));
    }
    Err(trouble(format!("failed:open {}", app.name)))
}
/// 用它自己的卸载程序，要不要管理员由系统问。等它和它开的都走了才回来：很多会把自己抄到临时文件夹里再接着做。
fn uninstall(command: &str, work: &Work) -> Result<(), Trouble> {
    let command = apps_rules::expand(command, var);
    let (program, words) = match apps_rules::msi_code(&command) {
        Some(code) => (format!("{}\\System32\\msiexec.exe", programs::windows_folder()), format!("/X{code}")),
        None => apps_rules::split(&command, |path| Path::new(path).is_file() || Path::new(&format!("{path}.exe")).is_file()).ok_or_else(|| trouble("failed:uninstall.none"))?,
    };
    if Path::new(&program).is_absolute() && !Path::new(&program).is_file() && !Path::new(&format!("{program}.exe")).is_file() {
        return Err(trouble("failed:uninstall.none"));
    }
    // 系统文档要求这样开的线才能用 `ShellExecuteEx`
    let _com = Com::of(COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    let folder = Path::new(&program).parent().filter(|place| place.is_dir()).map(Path::to_owned).unwrap_or_else(|| PathBuf::from(programs::windows_folder()));
    let (program, words, folder) = (HSTRING::from(program), HSTRING::from(words), HSTRING::from(folder.as_path()));
    let mut how = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32, fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI, lpVerb: w!("open"),
        lpFile: PCWSTR(program.as_ptr()), lpParameters: PCWSTR(words.as_ptr()), lpDirectory: PCWSTR(folder.as_ptr()), nShow: SW_SHOWNORMAL.0, ..Default::default()
    };
    // SAFETY: 三段字都活到叫完；开成了的句柄由 `Held` 关
    unsafe { ShellExecuteExW(&mut how) }.map_err(|error| if error.code() == ERROR_CANCELLED.to_hresult() { trouble("failed:canceled") } else { trouble(format!("failed:{}", error.message())) })?;
    let process = Some(how.hProcess).filter(|process| *process != HANDLE::default()).map(Held);
    // SAFETY: 句柄还开着
    let first = process.as_ref().map_or(0, |process| unsafe { windows::Win32::System::Threading::GetProcessId(process.0) });
    let mut family: HashSet<(u32, u64)> = who::table().iter().filter(|one| one.pid == first).map(|one| (one.pid, one.born)).collect();
    let until = Instant::now() + Duration::from_secs(30 * 60);
    loop {
        let all = who::table();
        // 上一级已经走了的，编号还写在它开的那个上；比它晚启动的才是它开的
        let more: Vec<(u32, u64)> = all.iter().filter(|one| family.iter().any(|(pid, born)| *pid == one.parent && *born <= one.born)).map(|one| (one.pid, one.born)).collect();
        family.extend(more);
        if !all.iter().any(|one| family.contains(&(one.pid, one.born))) {
            return Ok(());
        }
        if work.stopped() {
            return Err(trouble("failed:stopped"));
        }
        if Instant::now() > until {
            return Err(trouble("limit:time"));
        }
        sleep(Duration::from_millis(200));
    }
}
/// `{app, paths}`：应用由它自己的卸载程序卸，放不回去；别的只能是 `apps.leftovers` 找出来的，进回收站，能放回去。
/// 先说 `{asking}`（要管理员时系统会问），再一样样说 `{moved}` 或 `{failed, why}`。返回应用是不是没了。
/// 应用没卸掉（多半是用户在它的卸载程序里点了取消），它的东西一样都不动。
fn remove(data: &Value, work: &Work) -> Done {
    let path = data["app"].as_str().filter(|path| !path.is_empty()).ok_or_else(|| trouble("failed:app"))?;
    let paths: Vec<&str> = data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    if paths.is_empty() {
        return Err(trouble("failed:paths"));
    }
    let more: Vec<&str> = paths.iter().copied().filter(|one| !one.eq_ignore_ascii_case(path)).collect();
    let going = more.len() < paths.len();
    let mut rest = Rest::of(data, path, &more)?;
    // 一次只卸一个：两个卸载程序一起跑，系统安装器会说正忙
    static TURN: Mutex<()> = Mutex::new(());
    let _turn = loop {
        match TURN.try_lock() {
            Ok(turn) => break turn,
            Err(TryLockError::Poisoned(turn)) => break turn.into_inner(),
            Err(TryLockError::WouldBlock) if work.stopped() => return Err(trouble("failed:stopped")),
            Err(TryLockError::WouldBlock) => sleep(Duration::from_millis(100)),
        }
    };
    let app = known(path)?;
    rest.check(&app, going, work);
    if !going && rest.is_empty() {
        return Ok(json!(false));
    }
    leave(&app, work)?;
    if work.stopped() {
        return Err(trouble("failed:stopped"));
    }
    // 卸了以后程序没了，图标先拿
    let icon = if rest.is_empty() { None } else { app.program.as_deref().and_then(|place| programs::icon(place, 56)) }.unwrap_or_default();
    if going && !take_off(&app, work) {
        rest.spare(work);
        return Ok(json!(false));
    }
    rest.clear(&app.name, icon, work)?;
    Ok(json!(going))
}
/// 卸掉应用自己，返回是不是没了。
fn take_off(app: &App, work: &Work) -> bool {
    let done = match &app.how {
        How::Entry { command, .. } if command.is_empty() => Err(trouble("failed:uninstall.none")),
        How::Entry { command, root, .. } => {
            if *root == HKEY_LOCAL_MACHINE as isize {
                work.say(json!({ "asking": true }));
            }
            uninstall(command, work)
        }
        How::Store(name) => {
            let _com = Com::new();
            PackageManager::new().and_then(|all| all.RemovePackageAsync(&HSTRING::from(name))).and_then(|job| job.join()).and_then(|done| done.ExtendedErrorCode()).and_then(|code| code.ok()).map_err(|error| trouble(format!("failed:{}", error.message())))
        }
    };
    // 有的走了以后才收拾登记，等一小会儿
    let mut left = there(&app.how);
    for _ in 0..25 {
        if !left || done.is_err() {
            break;
        }
        sleep(Duration::from_millis(200));
        left = there(&app.how);
    }
    if left {
        // 卸载程序关了、应用还在，多半是用户在里面点了取消
        let why = done.err().unwrap_or_else(|| trouble("failed:uninstall.left"));
        work.say(json!({ "failed": app.path, "why": why.0 }));
    } else {
        work.say(json!({ "moved": app.path }));
    }
    !left
}

pub const JOBS: &[Job] = &[once("apps.installed", installed), once("apps.details", details), once("apps.info", info), once("apps.remove", remove)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn lists_what_is_installed() {
        let all = installed(&Value::Null, &idle()).unwrap();
        let all = all.as_array().unwrap();
        assert!(all.iter().all(|one| ["path", "id", "name", "find", "version"].iter().all(|key| one[*key].is_string()) && one["running"].is_boolean()));
        // 有的话，挑一个问得到
        if let Some(one) = all.first() {
            let more = info(&json!({ "path": one["path"] }), &idle()).unwrap();
            assert!(more["id"] == one["id"] && more["build"].is_string());
        }
    }

    /// 只试不该做的，不真的卸。
    #[test]
    fn refuses_to_remove_what_it_did_not_find() {
        let ask = |data: Value| remove(&data, &idle()).unwrap_err().0;
        assert_eq!(ask(json!({ "app": r"C:\没有.exe", "paths": [r"C:\没有.exe"] })), r"gone:C:\没有.exe");
        assert_eq!(ask(json!({ "app": r"C:\a.exe", "paths": [r"C:\a.exe", r"C:\别的"] })), "denied:app");
        assert_eq!((ask(json!({ "app": r"C:\a.exe", "paths": [] })), ask(json!({}))), ("failed:paths".into(), "failed:app".into()));
        assert_eq!(uninstall(r#""C:\没有\unins000.exe" /x"#, &idle()).unwrap_err().0, "failed:uninstall.none");
        assert!(!there(&How::Entry { root: HKEY_CURRENT_USER as isize, view: 0, key: "atlas-没有这个".into(), command: String::new() }));
    }

    #[test]
    fn reads_versions_and_signatures() {
        let system = PathBuf::from(programs::windows_folder()).join("System32");
        let version = programs::version(&system.join("kernel32.dll")).unwrap();
        let parts: Vec<u32> = version.split('.').map(|part| part.parse().unwrap()).collect();
        // 没在清单里写明支持 Windows 10 的程序（测试程序就是）问系统自己的文件，前两段会被系统换成 6.2，第三段还是真的
        assert!(parts.len() == 4 && matches!(parts[..2], [10, 0] | [6, 2 | 3]) && parts[2] >= 10240, "{version}");
        assert_eq!(signer(Path::new(r"C:\没有.exe")), None);
    }
}
