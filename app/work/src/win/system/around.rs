//! 这台电脑接着什么：显示器、网络、出声音的设备；和墙纸。

use std::{path::Path, time::Duration};

use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use windows::{
    Win32::{
        Devices::{Display::*, FunctionDiscovery::PKEY_Device_FriendlyName},
        Foundation::ERROR_SUCCESS,
        Media::Audio::{DEVICE_STATE_ACTIVE, IMMDeviceEnumerator, MMDeviceEnumerator, eRender},
        NetworkManagement::IpHelper::{ConvertInterfaceIndexToLuid, ConvertInterfaceLuidToGuid, GetBestInterface},
        Networking::NetworkListManager::{INetworkListManager, NetworkListManager},
        System::Com::{CLSCTX_ALL, CoCreateInstance, CoTaskMemFree, STGM_READ},
        UI::{Shell::{DSS_SLIDESHOW, DesktopWallpaper, IDesktopWallpaper}, WindowsAndMessaging::{WM_DEVICECHANGE, WM_DISPLAYCHANGE}},
    },
    core::{GUID, HSTRING, PWSTR, Result},
};
use winreg::{RegKey, enums::HKEY_LOCAL_MACHINE};

use super::{super::system_rules as rules, chinese, failed, wide, window::{Com, Ears, follow}};
use crate::{Done, Trouble, Work};

// MARK: 接着什么

/// 显示器自己报的那一段，系统存在注册表里。`place` 是 `\\?\DISPLAY#DEL40A9#5&1&0&UID1#{…}`。
fn edid(place: &str) -> Option<Vec<u8>> {
    let mut parts = place.trim_start_matches(r"\\?\").split('#');
    let (kind, model, one) = (parts.next()?, parts.next()?, parts.next()?);
    let key = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(format!(r"SYSTEM\CurrentControlSet\Enum\{kind}\{model}\{one}\Device Parameters")).ok()?;
    Some(key.get_raw_value("EDID").ok()?.bytes.to_vec())
}
fn displays(zh: bool) -> Vec<Value> {
    let (mut many, mut modes) = (0, 0);
    // SAFETY: 先问有几个，再照这个数要；两块地方都够大
    let paths = unsafe {
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut many, &mut modes) != ERROR_SUCCESS {
            return vec![];
        }
        let (mut paths, mut about) = (vec![DISPLAYCONFIG_PATH_INFO::default(); many as usize], vec![DISPLAYCONFIG_MODE_INFO::default(); modes as usize]);
        if QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut many, paths.as_mut_ptr(), &mut modes, about.as_mut_ptr(), None) != ERROR_SUCCESS {
            return vec![];
        }
        paths.truncate(many as usize);
        paths
    };
    let found: Vec<(String, String, bool)> = paths.iter().filter_map(|path| {
        let mut name = DISPLAYCONFIG_TARGET_DEVICE_NAME { header: DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, size: size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32, adapterId: path.targetInfo.adapterId, id: path.targetInfo.id }, ..Default::default() };
        // SAFETY: 大小照实写了
        if unsafe { DisplayConfigGetDeviceInfo(&mut name.header) } != 0 {
            return None;
        }
        let inside = [DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_UDI_EMBEDDED, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_LVDS].contains(&name.outputTechnology);
        let place = wide(&name.monitorDevicePath);
        // 笔记本自己的屏幕没有名字
        let plain = match (inside, zh) { (true, true) => "内置显示器", (true, false) => "Built-in display", (false, true) => "显示器", (false, false) => "Display" };
        let title = Some(wide(&name.monitorFriendlyDeviceName)).filter(|name| !name.is_empty()).unwrap_or_else(|| plain.into());
        Some((edid(&place).as_deref().and_then(rules::screen_key).unwrap_or(place), title, inside))
    }).collect();
    let keys = rules::distinct(found.iter().map(|one| one.0.clone()).collect());
    keys.iter().zip(&found).map(|(key, (_, name, inside))| json!({ "id": key, "name": name, "inside": inside })).collect()
}
/// 上网走的那块网卡。只查路由表，不发东西。
fn adapter() -> Option<GUID> {
    let (mut index, mut luid, mut id) = (0, Default::default(), GUID::zeroed());
    // SAFETY: 只往这几个里写
    unsafe { (GetBestInterface(u32::from_ne_bytes([1, 1, 1, 1]), &mut index) == 0 && ConvertInterfaceIndexToLuid(index, &mut luid) == ERROR_SUCCESS && ConvertInterfaceLuidToGuid(&luid, &mut id) == ERROR_SUCCESS).then_some(id) }
}
/// Windows 给每个连过的网络一个编号，同一个网络再连还是它。打乱一下再给，看不出是哪个。
fn network() -> Option<String> {
    let mine = adapter()?;
    // SAFETY: 都是系统给的对象，放掉时自己减引用
    unsafe {
        let all = CoCreateInstance::<_, INetworkListManager>(&NetworkListManager, None, CLSCTX_ALL).ok()?.GetNetworkConnections().ok()?;
        loop {
            let (mut one, mut many) = ([None], 0);
            all.Next(&mut one, Some(&mut many)).ok()?;
            let one = one[0].take()?;
            if one.GetAdapterId() == Ok(mine) {
                let id = one.GetNetwork().ok()?.GetNetworkId().ok()?;
                return Some(Sha1::digest(format!("{id:?}")).iter().map(|byte| format!("{byte:02x}")).collect());
            }
        }
    }
}
fn speakers() -> Result<Vec<String>> {
    // SAFETY: 都是系统给的对象，放掉时自己减引用
    unsafe {
        let all = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)?.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        Ok((0..all.GetCount()?).filter_map(|n| Some(all.Item(n).ok()?.OpenPropertyStore(STGM_READ).ok()?.GetValue(&PKEY_Device_FriendlyName).ok()?.to_string())).filter(|name| !name.is_empty()).collect())
    }
}
/// 读不到的不写，不猜。
fn now(zh: bool) -> Value {
    let _com = Com::new();
    let mut out = json!({ "speakers": speakers().unwrap_or_default() });
    let displays = displays(zh);
    if !displays.is_empty() {
        out["displays"] = json!(displays);
    }
    if let Some(network) = network() {
        out["network"] = json!(network);
    }
    out
}
pub fn connected(data: &Value, _: &Work) -> Done {
    Ok(now(chinese(data)))
}
pub fn listen(data: &Value, work: &Work) -> Done {
    let (ears, zh) = (Ears::open()?, chinese(data));
    // shortcut: 换网络、接蓝牙耳机没有广播，五秒看一次；嫌费电时换成登记 `IMMNotificationClient` 和 `NotifyUnicastIpAddressChange`
    follow(work, &ears, Duration::from_secs(5), |message, _| [WM_DISPLAYCHANGE, WM_DEVICECHANGE].contains(&message).then_some(Duration::from_secs(1)), move || now(zh), |a, b| a == b)
}

// MARK: 墙纸

fn take(text: PWSTR) -> String {
    // SAFETY: 系统给的一段文字，抄出来就还给它，只还一次
    unsafe {
        let found = text.to_string().unwrap_or_default();
        CoTaskMemFree(Some(text.0.cast()));
        found
    }
}
/// 管墙纸的，和现在接着的每块屏幕。
fn screens() -> Result<(IDesktopWallpaper, Vec<HSTRING>)> {
    // SAFETY: 都是系统给的对象，放掉时自己减引用
    unsafe {
        let desk: IDesktopWallpaper = CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL)?;
        let all = (0..desk.GetMonitorDevicePathCount()?).filter_map(|n| Some(HSTRING::from(take(desk.GetMonitorDevicePathAt(n).ok()?))));
        // 以前接过的也在里面，那些没有大小
        let here = all.filter(|one| desk.GetMonitorRECT(one).is_ok_and(|at| at.right > at.left)).collect();
        Ok((desk, here))
    }
}
/// 每块屏幕一张。轮着放的、每天换的、只有颜色的，换掉以后就回不去了，当成读不到。
pub fn wallpaper(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    let Ok((desk, screens)) = screens() else { return Ok(Value::Null) };
    // SAFETY: 对象还在
    if unsafe { desk.GetStatus() }.is_ok_and(|now| now.0 & DSS_SLIDESHOW.0 != 0) {
        return Ok(Value::Null);
    }
    // SAFETY: 对象和名字都还在
    let all: Vec<String> = screens.iter().filter_map(|one| unsafe { desk.GetWallpaper(one) }.ok().map(take)).filter(|path| Path::new(path).is_file() && !rules::changing(path)).collect();
    Ok(if all.is_empty() || all.len() != screens.len() { Value::Null } else { json!(all) })
}
pub fn set_wallpaper(data: &Value, _: &Work) -> Done {
    let all: Vec<&str> = data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let first = *all.first().ok_or(Trouble("failed:paths".into()))?;
    if let Some(gone) = all.iter().find(|path| !Path::new(path).is_file()) {
        return Err(Trouble(format!("gone:{gone}")));
    }
    let _com = Com::new();
    let (desk, screens) = screens().map_err(failed)?;
    for (n, screen) in screens.iter().enumerate() {
        // SAFETY: 对象和名字都还在
        unsafe { desk.SetWallpaper(screen, &HSTRING::from(*all.get(n).unwrap_or(&first))) }.map_err(failed)?;
    }
    Ok(Value::Null)
}

// 只读，不改
#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn says_what_is_connected() {
        let now = connected(&json!({ "language": "en" }), &idle()).unwrap();
        assert!(now["speakers"].is_array());
        for one in now["displays"].as_array().into_iter().flatten() {
            assert!(!one["id"].as_str().unwrap().is_empty() && !one["name"].as_str().unwrap().is_empty() && one["inside"].is_boolean());
        }
        assert!(now.get("network").is_none_or(|id| id.as_str().unwrap().len() == 40));
    }

    #[test]
    fn checks_the_picture_before_changing_anything() {
        assert!(wallpaper(&Value::Null, &idle()).is_ok());
        assert_eq!(set_wallpaper(&json!({ "paths": [] }), &idle()), Err(Trouble("failed:paths".into())));
        assert_eq!(set_wallpaper(&json!({ "paths": ["Z:\\nope.jpg"] }), &idle()), Err(Trouble("gone:Z:\\nope.jpg".into())));
    }
}
