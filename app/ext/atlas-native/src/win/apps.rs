//! 本机应用：开始菜单里能打开的那些。位置写成 `shell:AppsFolder\编号`，商店应用和普通程序都能这样打开。

use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::Duration,
};

use windows::{
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, WPARAM},
        Storage::EnhancedStorage::PKEY_Link_TargetParsingPath,
        System::{Com::CoTaskMemFree, Threading::{OpenProcess, PROCESS_TERMINATE, TerminateProcess}},
        UI::{
            Shell::*,
            WindowsAndMessaging::{GetForegroundWindow, PostMessageW, SW_MINIMIZE, SW_SHOWNORMAL, ShowWindowAsync, WM_CLOSE},
        },
    },
    core::{HSTRING, Interface, PCWSTR, PWSTR, w},
};

pub use crate::windows::ax::screen_reader;
use crate::{
    clipboard::board::{self, Snapshot, url_of},
    images::{com, picture},
    windows::ax,
};

const FOLDER: &str = "shell:AppsFolder\\";

/// 这台电脑是什么系统。10 和 11 的主版本号一样，要看后面那段。
pub fn about() -> serde_json::Value {
    let mut info = windows::Win32::System::SystemInformation::OSVERSIONINFOW { dwOSVersionInfoSize: size_of::<windows::Win32::System::SystemInformation::OSVERSIONINFOW>() as u32, ..Default::default() };
    // SAFETY: 大小照实写了
    _ = unsafe { windows::Wdk::System::SystemServices::RtlGetVersion(&mut info) };
    serde_json::json!({ "os": "windows", "version": format!("{}.{}.{}", info.dwMajorVersion, info.dwMinorVersion, info.dwBuildNumber), "arch": std::env::consts::ARCH })
}

#[derive(Debug, Clone, PartialEq)]
pub struct App {
    /// 显示的名字，跟着系统语言走。
    pub name: String,
    /// 其他能搜到它的名字。
    pub aliases: Vec<String>,
    pub path: PathBuf,
}

/// 系统设置的一页。和 Mac 那边一样的样子；这里没有更细的，`page` 总是空的。
pub struct Setting {
    pub name: String,
    pub aliases: Vec<String>,
    pub link: String,
    pub page: String,
}
const PAGES: &[(&str, &str, &str)] = &[
    ("bluetooth", "蓝牙和设备", "Bluetooth & devices"), ("network-wifi", "Wi-Fi", "Wi-Fi"), ("network-vpn", "VPN", "VPN"), ("network-proxy", "代理", "Proxy"),
    ("network-status", "网络和 Internet", "Network & internet"), ("display", "屏幕", "Display"), ("nightlight", "夜间模式", "Night light"), ("sound", "声音", "Sound"),
    ("notifications", "通知", "Notifications"), ("quiethours", "专注", "Focus"), ("powersleep", "电源和电池", "Power & battery"), ("storagesense", "存储", "Storage"),
    ("multitasking", "多任务处理", "Multitasking"), ("clipboard", "剪贴板", "Clipboard"), ("about", "系统信息", "About"), ("printers", "打印机和扫描仪", "Printers & scanners"),
    ("mousetouchpad", "鼠标", "Mouse"), ("devices-touchpad", "触摸板", "Touchpad"), ("typing", "输入", "Typing"), ("personalization-background", "背景", "Background"),
    ("colors", "颜色", "Colors"), ("themes", "主题", "Themes"), ("lockscreen", "锁屏界面", "Lock screen"), ("taskbar", "任务栏", "Taskbar"),
    ("appsfeatures", "安装的应用", "Installed apps"), ("defaultapps", "默认应用", "Default apps"), ("startupapps", "启动", "Startup"), ("yourinfo", "帐户信息", "Your info"),
    ("signinoptions", "登录选项", "Sign-in options"), ("dateandtime", "日期和时间", "Date & time"), ("regionlanguage", "语言和区域", "Language & region"),
    ("easeofaccess", "辅助功能", "Accessibility"), ("privacy", "隐私和安全性", "Privacy & security"), ("windowsupdate", "Windows 更新", "Windows Update"),
];
pub fn settings(chinese: bool) -> Vec<Setting> {
    let pick = |zh: &str, en: &str| if chinese { (zh.to_owned(), en.to_owned()) } else { (en.to_owned(), zh.to_owned()) };
    PAGES
        .iter()
        .map(|(link, zh, en)| {
            let (name, other) = pick(zh, en);
            Setting { name, aliases: vec![other], link: format!("ms-settings:{link}"), page: String::new() }
        })
        .collect()
}

/// 上次看到的应用：编号（见 `ax::Program::id`）、名字、位置、程序文件。
#[derive(Clone)]
struct Known {
    id: String,
    name: String,
    path: PathBuf,
    target: Option<PathBuf>,
}
static KNOWN: Mutex<Vec<Known>> = Mutex::new(vec![]);

fn known(find: impl Fn(&Known) -> bool) -> Option<Known> {
    KNOWN.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|k| find(k)).cloned()
}

/// 这里不按文件夹找。
pub fn roots() -> Vec<PathBuf> {
    vec![]
}

fn take(text: windows::core::Result<PWSTR>) -> Option<String> {
    let text = text.ok()?;
    let found = unsafe { text.to_string() }.ok();
    unsafe { CoTaskMemFree(Some(text.0.cast())) };
    found.filter(|t| !t.is_empty())
}

/// 开始菜单里的说明、网址和卸载，不是给人搜来打开的应用。
fn is_app(name: &str, id: &str) -> bool {
    let (name, id) = (name.to_lowercase(), id.to_lowercase());
    let other = [".chm", ".html", ".htm", ".url", ".txt", ".pdf", ".rtf", ".msc"].iter().any(|end| id.ends_with(end)) || id.starts_with("http");
    !other && !name.starts_with("uninstall") && !name.ends_with(" uninstaller") && !name.starts_with("卸载")
}

pub fn scan(_: &[PathBuf], _: bool) -> Vec<App> {
    com();
    let found = unsafe { all() }.unwrap_or_default();
    let mut apps: Vec<App> = found
        .iter()
        .map(|k| {
            let file = k.target.as_ref().and_then(|t| t.file_stem()).map(|s| s.to_string_lossy().into_owned());
            App { name: k.name.clone(), aliases: file.into_iter().filter(|f| *f != k.name).collect(), path: k.path.clone() }
        })
        .collect();
    apps.sort_by(|a, b| a.name.cmp(&b.name));
    *KNOWN.lock().unwrap_or_else(|e| e.into_inner()) = found;
    apps
}

unsafe fn all() -> windows::core::Result<Vec<Known>> {
    unsafe {
        let folder: IShellItem = SHCreateItemFromParsingName(w!("shell:AppsFolder"), None)?;
        let items: IEnumShellItems = folder.BindToHandler(None, &BHID_EnumItems)?;
        let mut found = vec![];
        loop {
            let mut item = [None];
            _ = items.Next(&mut item, None);
            let [Some(item)] = item else { break };
            let (name, place) = (take(item.GetDisplayName(SIGDN_NORMALDISPLAY)), take(item.GetDisplayName(SIGDN_PARENTRELATIVEPARSING)));
            let (Some(name), Some(place)) = (name, place) else { continue };
            if !is_app(&name, &place) {
                continue;
            }
            let target = item.cast::<IShellItem2>().ok().and_then(|item| take(item.GetString(&PKEY_Link_TargetParsingPath))).map(PathBuf::from);
            let file = target.as_ref().and_then(|t| t.file_name()).map(|f| f.to_string_lossy().to_lowercase());
            found.push(Known { id: file.unwrap_or_else(|| place.clone()), name, path: format!("{FOLDER}{place}").into(), target });
        }
        Ok(found)
    }
}

/// 名字和图标文件，按编号找。
pub fn by_id(id: &str, cache: &Path) -> Vec<String> {
    let Some(app) = known(|k| k.id == id) else { return vec![] };
    let icon = icon(&app.path, cache).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    vec![app.name, icon]
}

/// shortcut: Windows 上不能不抢到前面就打开，先不做；有人要时用 `SW_SHOWNOACTIVATE` 试。
pub fn open_quietly(_: &str) -> bool {
    false
}

pub fn id_of(path: &Path) -> Option<String> {
    let file = || path.extension().filter(|e| e.eq_ignore_ascii_case("exe")).and(path.file_name()).map(|f| f.to_string_lossy().to_lowercase());
    known(|k| k.path == path).map(|k| k.id).or_else(file)
}

pub fn icon(path: &Path, cache: &Path) -> Option<PathBuf> {
    picture(path, cache, 96, SIIGBF_RESIZETOFIT | SIIGBF_ICONONLY)
}

fn exists(path: &Path) -> bool {
    path.to_string_lossy().starts_with(FOLDER) || path.exists()
}

/// 打开应用、文件或系统设置的一页。文件已经不在时返回 `false`。
pub fn open(path: &Path) -> bool {
    if let Some(link) = path.to_str().filter(|p| p.starts_with("ms-settings:")) {
        return open_link(link);
    }
    com();
    exists(path) && unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(path), None, None, SW_SHOWNORMAL) }.0 as usize > 32
}

/// 系统不给名单，由它自己的小窗挑，见 `open_with`。
pub fn openers(_: &Path) -> Vec<(PathBuf, String)> {
    vec![]
}
/// 一个应用装在哪。
pub fn place_of(id: &str) -> Option<PathBuf> {
    known(|k| k.id == id).map(|k| k.path)
}
/// 打开系统的“打开方式”。
pub fn open_with(path: &Path, _: &Path) -> bool {
    path.exists() && Command::new("rundll32.exe").arg("shell32.dll,OpenAs_RunDLL").arg(path).spawn().is_ok()
}
/// 正在最前面就最小化，开着就拿到前面，没开就打开。给应用的快捷键用。
pub fn toggle(path: &Path) -> bool {
    let Some(id) = id_of(path) else { return open(path) };
    let windows = ax::of_program(&id);
    let front = unsafe { GetForegroundWindow() };
    if windows.iter().any(|(window, _)| *window == front) {
        return control(path, "hide");
    }
    match windows.first().and_then(|(window, _)| ax::handle(window.0 as usize as u32).ok()) {
        Some(window) => {
            window.raise();
            true
        }
        None => open(path),
    }
}

/// 移到回收站。没移成是 `None`；系统不说放到了哪里，所以里面总是空的。
pub fn trash(path: &Path) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStrExt;
    path.symlink_metadata().ok()?;
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    // 太大放不进回收站时系统会问，不会悄悄彻底删掉
    let flags = FOF_ALLOWUNDO | FOF_WANTNUKEWARNING | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT;
    let mut job = SHFILEOPSTRUCTW { wFunc: FO_DELETE, pFrom: PCWSTR(from.as_ptr()), fFlags: flags.0 as u16, ..Default::default() };
    // SAFETY: 路径用完才释放，末尾有两个零
    (unsafe { SHFileOperationW(&mut job) } == 0 && !job.fAnyOperationsAborted.as_bool()).then(PathBuf::new)
}
pub fn put_back(_: &Path, _: &Path) -> bool {
    false
}

/// 正在运行、有界面的应用。
pub fn running() -> Vec<String> {
    let ids: Vec<String> = ax::listed().into_iter().filter_map(|w| Some(ax::program(w.pid)?.id)).collect();
    let all = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    all.iter().filter(|k| ids.contains(&k.id)).map(|k| k.path.to_string_lossy().into_owned()).collect()
}

/// `quit`、`kill`、`hide`、`restart`。没在运行、不肯退出就返回 `false`。
pub fn control(path: &Path, what: &str) -> bool {
    // 文件管理器同时管着桌面和任务栏，只关窗口，不强停
    let Some(id) = id_of(path).filter(|id| id != "explorer.exe" || what != "kill") else { return false };
    let find = || ax::of_program(&id);
    let windows = find();
    if windows.is_empty() {
        return false;
    }
    for (window, pid) in windows {
        act(window, pid, what);
    }
    if what == "hide" {
        return true;
    }
    // 有没存的内容时，应用会停下来问用户，所以等久一点
    for _ in 0..if what == "restart" { 300 } else { 50 } {
        if find().is_empty() {
            return what != "restart" || open(path);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

fn act(window: HWND, pid: i32, what: &str) {
    unsafe {
        match what {
            "hide" => _ = ShowWindowAsync(window, SW_MINIMIZE),
            "quit" | "restart" => _ = PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)),
            "kill" => {
                if let Ok(process) = OpenProcess(PROCESS_TERMINATE, false, pid as u32) {
                    _ = TerminateProcess(process, 1);
                    _ = CloseHandle(process);
                }
            }
            _ => {}
        }
    }
}

/// 用默认的浏览器或邮件打开。
pub fn open_link(link: &str) -> bool {
    com();
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(link), None, None, SW_SHOWNORMAL) }.0 as usize > 32
}

/// 在文件管理器里选中它。
/// 资源管理器一次只能选中一个，就选第一个。
pub fn reveal(paths: &[PathBuf]) -> bool {
    let Some(path) = paths.iter().find(|path| path.exists()).map(PathBuf::as_path) else { return false };
    use std::os::windows::process::CommandExt;
    let target = known(|k| k.path == path).and_then(|k| k.target);
    let file = target.as_deref().unwrap_or(path);
    // 路径里不会有引号，系统不让
    file.exists() && Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", file.display())).spawn().is_ok()
}

/// 把文件本身放进剪贴板。
pub fn copy_files(paths: &[PathBuf]) -> bool {
    if paths.is_empty() || !paths.iter().all(|path| path.exists()) {
        return false; // 少了一个也不算复制好了
    }
    board::write(&Snapshot(paths.iter().map(|path| vec![(board::FILE.into(), url_of(&path.to_string_lossy()).into_bytes())]).collect()), false);
    true
}
