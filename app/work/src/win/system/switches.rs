//! 系统的开关：深色、静音、Wi-Fi、桌面图标……读真实的状态，再改。
//! Mac 有、这里没有的：夜间模式（只有没公开、常变的写法）、原彩显示、台前调度。

use std::{sync::Mutex, thread::sleep, time::Duration};

use serde_json::{Value, json};
use windows::{
    Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState},
    Win32::{
        Foundation::{LPARAM, WPARAM},
        Media::Audio::{EDataFlow, ERole, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator, eCapture, eCommunications, eConsole, eRender},
        System::{Com::{CLSCTX_ALL, CLSCTX_LOCAL_SERVER, CoCreateInstance, IServiceProvider}, Variant::VARIANT},
        UI::{Shell::*, WindowsAndMessaging::{HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE}},
    },
    core::{Error, Interface, PCWSTR, Result, w},
};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

use super::{chinese, window::Com};
use crate::{Done, Trouble, Work};

struct Switch {
    id: &'static str,
    zh: &'static str,
    en: &'static str,
    /// 读真实的状态；读不到是空的，就不列出来。
    read: fn() -> Option<bool>,
    set: fn(bool) -> Result<()>,
}
const SWITCHES: &[Switch] = &[
    Switch { id: "dark", zh: "深色模式", en: "Dark mode", read: dark, set: set_dark },
    Switch { id: "mic", zh: "静音麦克风", en: "Mute microphone", read: || muted(eCapture), set: |on| mute(eCapture, on) },
    Switch { id: "sound", zh: "静音扬声器", en: "Mute speakers", read: || muted(eRender), set: |on| mute(eRender, on) },
    Switch { id: "wifi", zh: "Wi-Fi", en: "Wi-Fi", read: || radio(RadioKind::WiFi), set: |on| set_radio(RadioKind::WiFi, on) },
    Switch { id: "bluetooth", zh: "蓝牙", en: "Bluetooth", read: || radio(RadioKind::Bluetooth), set: |on| set_radio(RadioKind::Bluetooth, on) },
    Switch { id: "desktop", zh: "隐藏桌面图标", en: "Hide desktop icons", read: bare, set: set_bare },
    Switch { id: "hidden", zh: "显示隐藏的文件", en: "Show hidden files", read: || Some(explorer("Hidden") == Some(1)), set: |on| set_explorer("Hidden", if on { 1 } else { 2 }, SSF_SHOWALLOBJECTS, on) },
    Switch { id: "extensions", zh: "显示文件扩展名", en: "Show file extensions", read: || Some(explorer("HideFileExt") == Some(0)), set: |on| set_explorer("HideFileExt", u32::from(!on), SSF_SHOWEXTENSIONS, on) },
    Switch { id: "dock", zh: "自动隐藏任务栏", en: "Hide the taskbar automatically", read: || Some(taskbar() & ABS_AUTOHIDE != 0), set: set_taskbar },
];

// MARK: 深色

const THEME: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
fn dark() -> Option<bool> {
    // 从没改过的没有这一项，是浅色
    let light = RegKey::predef(HKEY_CURRENT_USER).open_subkey(THEME).and_then(|key| key.get_value::<u32, _>("AppsUseLightTheme")).unwrap_or(1);
    Some(light == 0)
}
/// 应用和任务栏一起换。
fn set_dark(on: bool) -> Result<()> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(THEME).map_err(Error::from)?;
    for name in ["AppsUseLightTheme", "SystemUsesLightTheme"] {
        key.set_value(name, &u32::from(!on)).map_err(Error::from)?;
    }
    announce(w!("ImmersiveColorSet"));
    Ok(())
}
/// 告诉开着的程序设置变了。没反应的不等。
fn announce(what: PCWSTR) {
    // SAFETY: 名字是写死的，一直在
    unsafe { SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(what.0 as isize), SMTO_ABORTIFHUNG, 100, None) };
}

// MARK: 声音

/// 平时用的和通话用的可以是两个设备，都要管到。
fn devices(flow: EDataFlow) -> Vec<IAudioEndpointVolume> {
    let one = |role: ERole| -> Result<IAudioEndpointVolume> {
        // SAFETY: 都是系统给的对象，放掉时自己减引用
        unsafe { CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)?.GetDefaultAudioEndpoint(flow, role)?.Activate(CLSCTX_ALL, None) }
    };
    [eConsole, eCommunications].into_iter().filter_map(|role| one(role).ok()).collect()
}
fn muted(flow: EDataFlow) -> Option<bool> {
    // SAFETY: 对象还在
    let all: Vec<bool> = devices(flow).iter().filter_map(|one| unsafe { one.GetMute() }.ok()).map(|on| on.as_bool()).collect();
    (!all.is_empty()).then(|| all.iter().all(|on| *on))
}
fn mute(flow: EDataFlow, on: bool) -> Result<()> {
    // SAFETY: 对象还在；不写是谁改的
    devices(flow).iter().try_for_each(|one| unsafe { one.SetMute(on, std::ptr::null()) })
}

// MARK: Wi-Fi 和蓝牙

fn radios(kind: RadioKind) -> Result<Vec<Radio>> {
    Ok(Radio::GetRadiosAsync()?.join()?.into_iter().filter(|one| one.Kind() == Ok(kind)).collect())
}
/// 没有的、被实体开关或管理员关死的是空的。
fn radio(kind: RadioKind) -> Option<bool> {
    let all: Vec<RadioState> = radios(kind).ok()?.iter().filter_map(|one| one.State().ok()).filter(|state| [RadioState::On, RadioState::Off].contains(state)).collect();
    (!all.is_empty()).then(|| all.contains(&RadioState::On))
}
fn set_radio(kind: RadioKind, on: bool) -> Result<()> {
    if Radio::RequestAccessAsync()?.join()? != RadioAccessStatus::Allowed {
        return Err(Error::empty());
    }
    for one in radios(kind)? {
        one.SetStateAsync(if on { RadioState::On } else { RadioState::Off })?.join()?;
    }
    Ok(())
}

// MARK: 桌面和文件资源管理器

/// 桌面自己那个“文件夹窗口”。没有登录桌面时是错的。
fn desktop() -> Result<IFolderView2> {
    let mut window = 0;
    // SAFETY: 都是系统给的对象；两个 `VARIANT` 用完才放
    unsafe {
        let all: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER)?;
        let found = all.FindWindowSW(&VARIANT::from(0i32), &VARIANT::default(), SWC_DESKTOP, &mut window, SWFO_NEEDDISPATCH)?;
        let browser: IShellBrowser = found.cast::<IServiceProvider>()?.QueryService(&SID_STopLevelBrowser)?;
        browser.QueryActiveShellView()?.cast()
    }
}
fn bare() -> Option<bool> {
    // SAFETY: 对象还在
    unsafe { desktop().ok()?.GetCurrentFolderFlags() }.ok().map(|flags| flags & FWF_NOICONS.0 as u32 != 0)
}
fn set_bare(on: bool) -> Result<()> {
    let icons = FWF_NOICONS.0 as u32;
    // SAFETY: 对象还在
    unsafe { desktop()?.SetCurrentFolderFlags(icons, if on { icons } else { 0 }) }
}

const EXPLORER: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced";
fn explorer(name: &str) -> Option<u32> {
    RegKey::predef(HKEY_CURRENT_USER).open_subkey(EXPLORER).ok()?.get_value(name).ok()
}
/// 存下来，再让开着的窗口跟着变。
fn set_explorer(name: &str, value: u32, what: SSF_MASK, on: bool) -> Result<()> {
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(EXPLORER).map_err(Error::from)?;
    key.set_value(name, &value).map_err(Error::from)?;
    // 这两项在那块内存里的位置，正好和 `SSF_` 的数一样
    let mut state = SHELLSTATEA { _bitfield1: if on { what.0 as i32 } else { 0 }, ..Default::default() };
    // SAFETY: 只写 `what` 说的那一项
    unsafe {
        SHGetSetSettings(Some(&mut state), what, true);
        announce(w!("ShellState"));
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
    Ok(())
}

fn bar(message: u32, state: u32) -> u32 {
    let mut about = APPBARDATA { cbSize: size_of::<APPBARDATA>() as u32, lParam: LPARAM(state as isize), ..Default::default() };
    // SAFETY: 大小照实写了
    unsafe { SHAppBarMessage(message, &mut about) as u32 }
}
fn taskbar() -> u32 {
    bar(ABM_GETSTATE, 0)
}
fn set_taskbar(on: bool) -> Result<()> {
    let now = taskbar();
    bar(ABM_SETSTATE, if on { now | ABS_AUTOHIDE } else { now & !ABS_AUTOHIDE });
    Ok(())
}

// MARK: 给工具的

/// 一次只读、只改一个：几个工具同时来也不会撞上。
static ONE: Mutex<()> = Mutex::new(());

pub fn list(data: &Value, _: &Work) -> Done {
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let (_com, zh) = (Com::new(), chinese(data));
    Ok(SWITCHES.iter().filter_map(|one| Some(json!({ "id": one.id, "name": if zh { one.zh } else { one.en }, "on": (one.read)()? }))).collect())
}
/// 不写 `on` 就换成相反的。返回改完以后真实的状态。
pub fn set(data: &Value, _: &Work) -> Done {
    let id = data["id"].as_str().filter(|id| !id.is_empty()).ok_or(Trouble("failed:id".into()))?;
    let found = SWITCHES.iter().find(|one| one.id == id).ok_or_else(|| Trouble(format!("gone:{id}")))?;
    let name = if chinese(data) { found.zh } else { found.en };
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let _com = Com::new();
    let now = (found.read)().ok_or_else(|| Trouble(format!("failed:switchUnread {name}")))?;
    let wanted = data["on"].as_bool().unwrap_or(!now);
    let stuck = || Trouble(format!("failed:switchStuck {name}"));
    (found.set)(wanted).map_err(|_| stuck())?;
    // 无线的要一会儿才真的开
    for _ in 0..40 {
        if (found.read)() == Some(wanted) {
            return Ok(json!({ "name": name, "on": wanted }));
        }
        sleep(Duration::from_millis(50));
    }
    Err(stuck())
}

// 只读，不改
#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn lists_only_what_it_can_read() {
        let all = list(&json!({ "language": "zh" }), &idle()).unwrap();
        let ids: Vec<_> = all.as_array().unwrap().iter().map(|one| one["id"].as_str().unwrap()).collect();
        assert!(ids.contains(&"dark") && ids.contains(&"extensions") && !ids.contains(&"night"));
        assert!(all.as_array().unwrap().iter().all(|one| one["on"].is_boolean()));
    }

    #[test]
    fn refuses_a_switch_it_does_not_know() {
        assert_eq!(set(&json!({ "id": "night" }), &idle()), Err(Trouble("gone:night".into())));
        assert_eq!(set(&json!({}), &idle()), Err(Trouble("failed:id".into())));
    }
}
