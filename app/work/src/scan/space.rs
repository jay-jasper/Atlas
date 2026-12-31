//! 磁盘一共多大、还剩多少。`system` 再加上系统单独放的几个卷和本机快照：普通程序进不去，但系统肯说有多大。
use serde_json::Value;

use super::{disk, full};
use crate::{Done, place};

pub fn space(data: &Value) -> Done {
    let root = disk::root(full(data["path"].as_str().unwrap_or("/"), &place::home()));
    #[cfg(target_os = "macos")]
    if data["system"] == true {
        let mut all = disk::space(&root);
        (all["volumes"], all["snapshots"]) = (mac::volumes().into(), mac::snapshots().into());
        return Ok(all);
    }
    Ok(disk::space(&root))
}

#[cfg(target_os = "macos")]
mod mac {
    use std::{ffi::CStr, mem::MaybeUninit};

    use serde_json::json;

    use super::*;

    /// `/System/Volumes/Data` 是哪个卷，例如 `disk3s5`。
    fn data_volume() -> String {
        let mut about = MaybeUninit::<libc::statfs>::uninit();
        // SAFETY: 路径以零结尾；成功了 `about` 才写满，里面的名字以零结尾
        unsafe {
            if libc::statfs(c"/System/Volumes/Data".as_ptr(), about.as_mut_ptr()) != 0 {
                return String::new();
            }
            CStr::from_ptr((&raw const (*about.as_ptr()).f_mntfromname).cast()).to_string_lossy().trim_start_matches("/dev/").to_owned()
        }
    }
    /// 问不到就是空的。
    pub fn volumes() -> Vec<Value> {
        let list = || {
            let out = tool::run("/usr/sbin/diskutil", &["apfs", "list", "-plist"]).ok()?.out;
            plist::from_bytes::<Value>(out.as_bytes()).ok()
        };
        list().map(|all| beside(&all, &data_volume())).unwrap_or_default()
    }
    /// 和 `mine` 在一起的、系统用的几个卷：`{role, size}`。
    pub fn beside(all: &Value, mine: &str) -> Vec<Value> {
        let lists = all["Containers"].as_array().into_iter().flatten().filter_map(|one| one["Volumes"].as_array());
        let volumes = lists.into_iter().find(|all| all.iter().any(|one| one["DeviceIdentifier"] == mine));
        ["VM", "Preboot", "Recovery", "Update"].into_iter().filter_map(|role| {
            let one = volumes?.iter().find(|one| one["Roles"].as_array().is_some_and(|roles| roles.iter().any(|one| one == role)))?;
            Some(json!({ "role": role, "size": one["CapacityInUse"].as_u64()? }))
        }).collect()
    }
    /// 有几个本机快照。系统不说占了多大。
    pub fn snapshots() -> usize {
        tool::run("/usr/bin/tmutil", &["listlocalsnapshots", "/"]).ok().filter(|done| done.ok).map_or(0, |done| count(&done.out))
    }
    pub fn count(text: &str) -> usize {
        text.lines().filter(|line| line.contains("com.apple.")).count()
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn finds_the_system_volumes_next_to_the_data() {
        let volume = |id: &str, role: &str, size: u64| json!({ "DeviceIdentifier": id, "Roles": [role], "CapacityInUse": size });
        let all = json!({ "Containers": [{ "Volumes": [volume("disk1s1", "Preboot", 1)] }, { "Volumes": [volume("disk3s5", "Data", 9), volume("disk3s6", "VM", 2_000_000_000), volume("disk3s2", "Preboot", 7_000_000_000)] }] });
        assert_eq!(mac::beside(&all, "disk3s5"), [json!({ "role": "VM", "size": 2_000_000_000u64 }), json!({ "role": "Preboot", "size": 7_000_000_000u64 })]);
        assert!(mac::beside(&all, "disk9").is_empty() && mac::beside(&Value::Null, "disk3s5").is_empty());
        assert_eq!(mac::count("Snapshots for disk /:\ncom.apple.TimeMachine.2026-12-30-090000.local\ncom.apple.TimeMachine.2026-12-30-100000.local\n"), 2);
    }
    #[test]
    fn says_how_much_is_left() {
        let now = space(&json!({})).unwrap();
        assert!(now["all"].as_u64().unwrap() > now["free"].as_u64().unwrap() && now.get("volumes").is_none());
    }
}
