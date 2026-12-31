//! 哪些程序在监听端口，和结束其中一个。
use std::{collections::BTreeSet, path::PathBuf, thread::sleep, time::Duration};

use serde_json::{Value, json};

use crate::{Done, Trouble};

#[cfg_attr(windows, path = "win.rs")]
#[cfg_attr(not(windows), path = "mac.rs")]
mod system;

#[derive(Debug, Default, PartialEq)]
struct Listening {
    pid: u32,
    ports: BTreeSet<u16>,
    /// 局域网里别的机器也能连。
    everyone: bool,
}
#[derive(Default)]
struct About {
    /// 什么时候启动的。编号会给别的程序重用，两个一起才认得准。
    started: String,
    user: String,
    mine: bool,
    name: String,
    command: String,
    folder: String,
    app: String,
    /// 图标从哪个文件取；不是应用就没有。
    icon: Option<PathBuf>,
}

/// 先客气地说，最多等三秒；还在就返回 `false`。`started` 是列出来时的启动时间。
fn end(pid: u32, started: &str, force: bool) -> Result<bool, Trouble> {
    if pid <= 1 || started.is_empty() {
        return Err(Trouble("gone:".into()));
    }
    // 已经没了，或者编号给了别的程序
    let gone = || system::started(pid) != started;
    if gone() {
        return Ok(true);
    }
    if crate::processes::guarded(pid) {
        return Err(Trouble("denied:process.guarded".into()));
    }
    if !system::stop(pid, force) {
        return if gone() { Ok(true) } else { Err(Trouble("denied:process".into())) };
    }
    for _ in 0..60 {
        if gone() {
            return Ok(true);
        }
        sleep(Duration::from_millis(50));
    }
    Ok(false)
}
pub fn stop(data: &Value) -> Done {
    Ok(end(data["pid"].as_u64().and_then(|pid| pid.try_into().ok()).unwrap_or(0), data["started"].as_str().unwrap_or_default(), data["force"] == true)?.into())
}
pub fn list() -> Done {
    let found = system::listening()?;
    let about = system::about(&found);
    let icons = tool::pictures::icons(&about.iter().filter_map(|one| one.icon.as_deref()).collect::<Vec<_>>(), 32);
    let mut icons = icons.into_iter();
    Ok(found.iter().zip(&about).map(|(one, a)| json!({
        "pid": one.pid, "started": a.started, "user": a.user, "mine": a.mine, "ports": one.ports, "everyone": one.everyone,
        "name": a.name, "command": a.command, "folder": a.folder, "app": a.app,
        "icon": a.icon.as_ref().and_then(|_| icons.next().flatten()).unwrap_or_default(),
    })).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, process::Command};

    #[test]
    fn finds_who_listens() {
        let (own, all) = (TcpListener::bind("127.0.0.1:0").unwrap(), TcpListener::bind("0.0.0.0:0").unwrap());
        let ports = [&own, &all].map(|one| one.local_addr().unwrap().port());
        let found = system::listening().unwrap();
        let me = found.iter().position(|one| one.pid == std::process::id()).unwrap();
        assert!(ports.iter().all(|port| found[me].ports.contains(port)) && found[me].everyone);
        let about = system::about(&found);
        assert!(about.len() == found.len() && about[me].mine && !about[me].started.is_empty() && about[me].name.starts_with("atlas_work"));
        assert_eq!(PathBuf::from(&about[me].folder).canonicalize().unwrap(), std::env::current_dir().unwrap().canonicalize().unwrap());
    }

    #[test]
    fn ends_only_the_one_that_was_seen() {
        let mut child = if cfg!(windows) { Command::new("ping").args(["-n", "60", "127.0.0.1"]).spawn() } else { Command::new("/bin/sleep").arg("60").spawn() }.unwrap();
        let pid = child.id();
        // 启动时间对不上：那是别的程序，不动它
        assert!(end(pid, "1.1", false).unwrap());
        assert!(child.try_wait().unwrap().is_none());
        let started = system::started(child.id());
        // 要有人收走它，不然一直算还在
        let waiting = std::thread::spawn(move || child.wait());
        assert!(end(pid, &started, true).unwrap());
        assert!(!waiting.join().unwrap().unwrap().success());
        let me = std::process::id();
        assert_eq!(end(me, &system::started(me), false).unwrap_err().0, "denied:process.guarded");
        assert!(end(1, "1.1", false).is_err() && end(77, "", false).is_err());
    }
}
