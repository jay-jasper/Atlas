//! 正在运行的程序和谁开了谁。命令行里可能有密钥，所以不给，只给程序在哪。

use std::collections::{BTreeSet, HashMap};

use serde_json::{Value, json};

use crate::Done;

struct One {
    pid: u32,
    parent: u32,
    name: String,
    /// 和 `processes.ports` 的一样：编号会给别的程序重用，两个一起才认得准。
    started: String,
    /// 1970 年以来的毫秒。
    at: u64,
    /// 终端的编号，写成名字要另外问。
    device: u32,
}

/// `near`：这几个，和它们上面的每一级、直接开的那些。`named`：名字里有这个词的。都没写就是全部。
/// `folders`：连在哪个文件夹里运行也要。
pub fn list(data: &Value) -> Done {
    let all: HashMap<u32, One> = system::all().into_iter().map(|one| (one.pid, one)).collect();
    let near: Vec<u32> = data["near"].as_array().into_iter().flatten().filter_map(|pid| pid.as_u64()?.try_into().ok()).collect();
    let named: Vec<&str> = data["named"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|word| !word.is_empty()).collect();
    let picked: BTreeSet<u32> = if data["near"].is_null() && data["named"].is_null() { all.keys().copied().collect() } else {
        let mut picked: BTreeSet<u32> = all.values().filter(|one| near.contains(&one.parent) || named.iter().any(|word| one.name.contains(word))).map(|one| one.pid).collect();
        for pid in near {
            let mut at = pid;
            // 已经看过的就不再往上，绕圈也停得下来
            while let Some(one) = all.get(&at).filter(|_| at > 1) {
                if !picked.insert(at) && at != pid {
                    break;
                }
                at = one.parent;
            }
        }
        picked
    };
    let folders = data["folders"] == true;
    Ok(picked.iter().filter_map(|pid| all.get(pid)).map(|one| {
        let mut row = json!({ "pid": one.pid, "parent": one.parent, "name": one.name, "path": system::path(one.pid), "started": one.started, "at": one.at, "tty": system::tty(one.device) });
        if folders {
            row["folder"] = json!(system::folder(one.pid));
        }
        row
    }).collect())
}

/// 不给动的：Atlas 自己、开着它的、它的几个能力程序，和系统的。Mac 上和 `Programs.swift` 的 `guarded` 一样。
pub fn guarded(pid: u32) -> bool {
    let all: HashMap<u32, One> = system::all().into_iter().map(|one| (one.pid, one)).collect();
    let (mut family, mut at) = (BTreeSet::new(), std::process::id());
    while at > 1 && family.insert(at) {
        at = all.get(&at).map_or(0, |one| one.parent);
    }
    let path = system::path(pid).replacen("/System/Volumes/Preboot/Cryptexes/OS", "", 1);
    let helper = all.get(&pid).is_some_and(|one| family.contains(&one.parent)) && path.rsplit(['/', '\\']).next().is_some_and(|name| name.starts_with("atlas-"));
    let windows = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into()).to_lowercase() + "\\";
    let system = if cfg!(windows) { path.to_lowercase().starts_with(&windows) } else { ["/System/Library/", "/usr/libexec/", "/usr/sbin/", "/sbin/"].iter().any(|place| path.starts_with(place)) };
    pid <= 1 || family.contains(&pid) || helper || system
}

#[cfg(target_os = "macos")]
mod system {
    use std::{ffi::CStr, mem::{size_of, zeroed}};

    use super::One;

    /// 向系统问一个进程的一种资料。
    fn ask<T>(pid: u32, what: i32) -> Option<T> {
        let size = size_of::<T>() as i32;
        // SAFETY: 只用来装 `proc_bsdinfo` 和 `proc_vnodepathinfo`，都是纯数字，全零也合法；写多少由 `size` 限定
        unsafe {
            let mut info: T = zeroed();
            (libc::proc_pidinfo(pid as i32, what, 0, (&raw mut info).cast(), size) == size).then_some(info)
        }
    }
    fn words(all: &[libc::c_char]) -> String {
        let bytes: Vec<u8> = all.iter().take_while(|c| **c != 0).map(|c| *c as u8).collect();
        String::from_utf8_lossy(&bytes).into_owned()
    }
    pub fn path(pid: u32) -> String {
        let mut buffer = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        // SAFETY: 长度照实给
        let length = unsafe { libc::proc_pidpath(pid as i32, buffer.as_mut_ptr().cast(), buffer.len() as u32) };
        String::from_utf8_lossy(&buffer[..length.max(0) as usize]).into_owned()
    }
    /// 例如 `/dev/ttys003`；后台的没有。
    pub fn tty(device: u32) -> Option<String> {
        if device == 0 || device == u32::MAX {
            return None;
        }
        let mut name = [0; 64];
        // SAFETY: 长度照实给，写不下就返回空的；成功时以零结尾
        unsafe {
            let found = devname_r(device as libc::dev_t, libc::S_IFCHR, name.as_mut_ptr(), name.len() as i32);
            (!found.is_null()).then(|| format!("/dev/{}", CStr::from_ptr(name.as_ptr()).to_string_lossy()))
        }
    }
    unsafe extern "C" {
        fn devname_r(device: libc::dev_t, kind: libc::mode_t, name: *mut libc::c_char, size: i32) -> *mut libc::c_char;
    }
    pub fn all() -> Vec<One> {
        let mut pids = vec![0i32; 16384];
        // SAFETY: 大小照实给，返回写了几个
        let count = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), (pids.len() * size_of::<i32>()) as i32) };
        pids.truncate(count.max(0) as usize);
        pids.into_iter().filter(|pid| *pid > 0).filter_map(|pid| {
            let pid = pid as u32;
            let one: libc::proc_bsdinfo = ask(pid, libc::PROC_PIDTBSDINFO)?;
            let (long, short) = (words(&one.pbi_name), words(&one.pbi_comm));
            let name = if !long.is_empty() { long } else if !short.is_empty() { short } else { path(pid).rsplit('/').next().unwrap_or_default().into() };
            Some(One { pid, parent: one.pbi_ppid, name, started: format!("{}.{}", one.pbi_start_tvsec, one.pbi_start_tvusec), at: one.pbi_start_tvsec * 1000 + one.pbi_start_tvusec / 1000, device: one.e_tdev })
        }).collect()
    }
    pub fn folder(pid: u32) -> String {
        let Some(one) = ask::<libc::proc_vnodepathinfo>(pid, libc::PROC_PIDVNODEPATHINFO) else { return String::new() };
        // SAFETY: 系统写的路径以零结尾
        unsafe { CStr::from_ptr((&raw const one.pvi_cdir.vip_path).cast()) }.to_string_lossy().into_owned()
    }
}
#[cfg(windows)]
mod system {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

    use super::One;

    pub fn all() -> Vec<One> {
        let mut system = System::new();
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        system.processes().values().map(|one| One {
            pid: one.pid().as_u32(), parent: one.parent().map_or(0, Pid::as_u32), name: one.name().to_string_lossy().into_owned(),
            started: one.start_time().to_string(), at: one.start_time() * 1000, device: 0,
        }).collect()
    }
    fn look(pid: u32, what: ProcessRefreshKind) -> System {
        let mut system = System::new();
        system.refresh_processes_specifics(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true, what);
        system
    }
    pub fn path(pid: u32) -> String {
        let system = look(pid, ProcessRefreshKind::nothing().with_exe(UpdateKind::Always));
        system.process(Pid::from_u32(pid)).and_then(|one| one.exe()).map(|path| path.to_string_lossy().into_owned()).unwrap_or_default()
    }
    pub fn tty(_: u32) -> Option<String> {
        None
    }
    pub fn folder(pid: u32) -> String {
        let system = look(pid, ProcessRefreshKind::nothing().with_cwd(UpdateKind::Always));
        system.process(Pid::from_u32(pid)).and_then(|one| one.cwd()).map(|path| path.to_string_lossy().trim_end_matches('\\').to_owned()).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_who_opened_whom() {
        let mut child = if cfg!(windows) { std::process::Command::new("ping").args(["-n", "60", "127.0.0.1"]).spawn() } else { std::process::Command::new("/bin/sleep").args(["60"]).spawn() }.unwrap();
        let me = std::process::id();
        let ask = |data: Value| list(&data).unwrap().as_array().unwrap().clone();
        let near = ask(json!({ "near": [me], "folders": true }));
        let find = |pid: u32| near.iter().find(|one| one["pid"] == pid).cloned().unwrap_or_default();
        assert_eq!(find(child.id())["parent"], me);
        assert!(!find(find(me)["parent"].as_u64().unwrap() as u32).is_null(), "上一级也在");
        assert_eq!(std::path::Path::new(find(me)["folder"].as_str().unwrap()).canonicalize().unwrap(), std::env::current_dir().unwrap().canonicalize().unwrap());
        // 命令行不给
        assert!(near.iter().all(|one| one.get("command").is_none() && one.get("args").is_none()));
        assert!(ask(json!({ "named": ["sleep", "PING"] })).iter().any(|one| one["pid"] == child.id()) || cfg!(windows));
        assert!(ask(json!({})).len() > near.len() && ask(json!({ "near": [] })).is_empty());
        assert!(guarded(me) && guarded(1) && (cfg!(windows) || !guarded(child.id())));
        child.kill().unwrap();
        child.wait().unwrap();
    }
}
