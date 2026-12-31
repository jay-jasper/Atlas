use super::{About, Listening};
use objc2_app_kit::NSRunningApplication;
use std::{collections::HashMap, ffi::CStr, mem::{size_of, zeroed}, path::PathBuf};
use tool::{Problem, Result, run};

/// `lsof -F`：每行第一个字母说这行是什么。
pub fn listening() -> Result<Vec<Listening>> {
    // 没有任何监听时 lsof 返回 1，不是出错
    let done = run("/usr/sbin/lsof", &["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"])?;
    let found = read(&done.out);
    if found.is_empty() && !done.err.is_empty() { Err(Problem(done.err)) } else { Ok(found) }
}
fn read(out: &str) -> Vec<Listening> {
    let mut all: Vec<Listening> = vec![];
    for line in out.lines() {
        if let Some(pid) = line.strip_prefix('p') {
            all.push(Listening { pid: pid.parse().unwrap_or(0), ..Default::default() });
        } else if let Some(place) = line.strip_prefix('n')
            && let Some(port) = place.rsplit(':').next().and_then(|port| port.parse().ok())
            && let Some(last) = all.last_mut()
        {
            last.ports.insert(port);
            last.everyone |= place.starts_with('*');
        }
    }
    all
}

/// 向系统问一个进程的一种资料。
fn ask<T>(pid: u32, what: i32) -> Option<T> {
    let size = size_of::<T>() as i32;
    // SAFETY: 只用来装 `proc_bsdinfo` 和 `proc_vnodepathinfo`，都是纯数字，全零也合法；写多少由 `size` 限定
    unsafe {
        let mut info: T = zeroed();
        (libc::proc_pidinfo(pid as i32, what, 0, (&raw mut info).cast(), size) == size).then_some(info)
    }
}
fn info(pid: u32) -> Option<libc::proc_bsdinfo> {
    ask(pid, libc::PROC_PIDTBSDINFO)
}
pub fn started(pid: u32) -> String {
    info(pid).map(|one| format!("{}.{}", one.pbi_start_tvsec, one.pbi_start_tvusec)).unwrap_or_default()
}
fn path(pid: u32) -> PathBuf {
    let mut buffer = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: 长度照实给
    let length = unsafe { libc::proc_pidpath(pid as i32, buffer.as_mut_ptr().cast(), buffer.len() as u32) };
    String::from_utf8_lossy(&buffer[..length.max(0) as usize]).into_owned().into()
}
fn folder(pid: u32) -> String {
    let Some(one) = ask::<libc::proc_vnodepathinfo>(pid, libc::PROC_PIDVNODEPATHINFO) else { return String::new() };
    // SAFETY: 系统写的路径以零结尾
    unsafe { CStr::from_ptr((&raw const one.pvi_cdir.vip_path).cast()) }.to_string_lossy().into_owned()
}
/// 它自己或者哪一级上面是个应用：叫什么，装在哪。
fn owner(pid: u32) -> Option<(String, PathBuf)> {
    let mut next = pid;
    for _ in 0..12 {
        if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(next as i32)
            && let Some(place) = app.bundleURL().and_then(|url| url.path()).map(|path| PathBuf::from(path.to_string()))
            && place.extension().is_some_and(|kind| kind == "app")
        {
            return Some((app.localizedName().map(|name| name.to_string()).unwrap_or_default(), place));
        }
        next = info(next)?.pbi_ppid;
        if next <= 1 {
            return None;
        }
    }
    None
}
pub fn about(all: &[Listening]) -> Vec<About> {
    let pids = all.iter().map(|one| one.pid.to_string()).collect::<Vec<_>>().join(",");
    let lines = if all.is_empty() { String::new() } else { run("/bin/ps", &["-ww", "-o", "pid=,user=,args=", "-p", &pids]).map(|done| done.out).unwrap_or_default() };
    let said: HashMap<u32, (&str, &str)> = lines.lines().filter_map(|line| {
        let (pid, rest) = line.trim_start().split_once(' ')?;
        let (user, command) = rest.trim_start().split_once(' ')?;
        Some((pid.parse().ok()?, (user, command.trim())))
    }).collect();
    // SAFETY: 没有参数，不会失败
    let me = unsafe { libc::getuid() };
    all.iter().map(|one| {
        let (user, command) = said.get(&one.pid).copied().unwrap_or_default();
        let app = owner(one.pid);
        About {
            started: started(one.pid), user: user.into(), mine: info(one.pid).is_some_and(|i| i.pbi_uid == me),
            name: path(one.pid).file_name().unwrap_or_default().to_string_lossy().into_owned(), command: command.into(), folder: folder(one.pid),
            app: app.as_ref().map(|(name, _)| name.clone()).unwrap_or_default(), icon: app.map(|(_, place)| place),
        }
    }).collect()
}
/// 说了没有；没权限或者已经没了是 `false`。
pub fn stop(pid: u32, force: bool) -> bool {
    // SAFETY: 只是发信号，编号在外面查过大于 1
    unsafe { libc::kill(pid as i32, if force { libc::SIGKILL } else { libc::SIGTERM }) == 0 }
}

#[cfg(test)]
#[test]
fn reads_lsof() {
    let found = read("p12\nf3\nn127.0.0.1:3000\nf4\nn[::1]:3000\np9\nf1\nn*:22\n");
    assert_eq!(found, [Listening { pid: 12, ports: [3000].into(), everyone: false }, Listening { pid: 9, ports: [22].into(), everyone: true }]);
}
