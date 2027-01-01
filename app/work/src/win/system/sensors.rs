//! 谁在用麦克风、摄像头、录屏、定位：系统把每个应用什么时候开始用、什么时候停的记在注册表里，设置的“隐私”页看的也是它。

use std::time::{Duration, Instant};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::WAIT_OBJECT_0,
        System::{Registry::{HKEY, REG_NOTIFY_CHANGE_LAST_SET, REG_NOTIFY_CHANGE_NAME, RegNotifyChangeKeyValue}, Threading::{CreateEventW, WaitForSingleObject}},
    },
    core::Owned,
};
use winreg::{RegKey, enums::{HKEY_CURRENT_USER, KEY_NOTIFY, KEY_READ}};

use super::{super::system_rules as rules, programs::{self, Program}, window::Com};
use crate::{Done, Trouble, Work};

const STORE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore";
/// 录屏只记得到用新接口的应用，老办法录的系统不知道。
const KINDS: [(&str, &str); 4] = [("microphone", "microphone"), ("webcam", "camera"), ("graphicsCaptureProgrammatic", "screen"), ("location", "location")];

/// 记着正在用的：哪一样、写在哪个名字下。商店应用是包的名字，别的是程序的位置。
fn marked() -> Vec<(&'static str, String)> {
    let mut found = vec![];
    for (name, kind) in KINDS {
        let Ok(all) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"{STORE}\{name}")) else { continue };
        let plain = all.open_subkey("NonPackaged");
        for key in [Some(&all), plain.as_ref().ok()].into_iter().flatten() {
            for app in key.enum_keys().flatten() {
                let Ok(one) = key.open_subkey(&app) else { continue };
                if rules::in_use(one.get_value("LastUsedTimeStart").ok(), one.get_value("LastUsedTimeStop").ok()) {
                    found.push((kind, app));
                }
            }
        }
    }
    found
}
/// 应用崩了，系统来不及记它停了，所以还要看它在不在。
fn using() -> Vec<(&'static str, Program)> {
    let marked = marked();
    if marked.is_empty() {
        return vec![];
    }
    let mut found: Vec<(&str, Program)> = vec![];
    for one in programs::all() {
        let (key, pack) = (rules::consent_key(&one.path), one.id.split_once('!').map(|(pack, _)| pack.to_owned()));
        for (kind, name) in &marked {
            let mine = name.to_lowercase() == key || pack.as_ref().is_some_and(|pack| pack.eq_ignore_ascii_case(name));
            // 一个应用开着好几个进程，只说一次
            if mine && !found.iter().any(|(had, other)| had == kind && other.id == one.id) {
                found.push((kind, Program { pid: one.pid, id: one.id.clone(), path: one.path.clone() }));
            }
        }
    }
    found
}
/// 有应用在用麦克风或摄像头。
pub fn on_call() -> bool {
    using().iter().any(|(kind, _)| ["microphone", "camera"].contains(kind))
}
fn now() -> Value {
    using().iter().map(|(kind, one)| json!({ "kind": kind, "id": one.id, "name": one.name() })).collect()
}
pub fn listen(_: &Value, work: &Work) -> Done {
    let _com = Com::new();
    let store = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(STORE, KEY_READ | KEY_NOTIFY).map_err(|_| Trouble("unsupported:".into()))?;
    // SAFETY: 没有名字的信号，放掉时自己关
    let changed = unsafe { Owned::new(CreateEventW(None, false, false, None).map_err(super::failed)?) };
    let (mut last, mut looked, mut armed) = (json!(null), Instant::now(), false);
    while !work.stopped() {
        // 正在用的应用崩了，注册表不会变
        let stale = last.as_array().is_some_and(|all| !all.is_empty()) && looked.elapsed() > Duration::from_secs(10);
        if !armed {
            // 先登记再看，中间变的才不会漏。登记一次只管一次
            // SAFETY: 两个句柄都比登记活得久；这条线走了，登记也跟着没
            unsafe { RegNotifyChangeKeyValue(HKEY(store.raw_handle() as _), true, REG_NOTIFY_CHANGE_NAME | REG_NOTIFY_CHANGE_LAST_SET, Some(*changed), true) }.ok().map_err(super::failed)?;
        }
        if !armed || stale {
            let now = now();
            looked = Instant::now();
            if last != now {
                work.say(now.clone());
                last = now;
            }
        }
        // SAFETY: 句柄还开着
        armed = unsafe { WaitForSingleObject(*changed, 150) } != WAIT_OBJECT_0;
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_who_is_using_what() {
        let _com = Com::new();
        for one in now().as_array().unwrap() {
            assert!(["microphone", "camera", "screen", "location"].contains(&one["kind"].as_str().unwrap()) && !one["id"].as_str().unwrap().is_empty());
        }
    }
}
