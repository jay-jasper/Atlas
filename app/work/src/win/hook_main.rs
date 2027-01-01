//! `atlas-hook.exe`：Claude Code 和 Codex 的钩子，抄到工具自己的文件夹里叫 `hook.exe`。对应 `agents.rs` 里 Mac 的那段脚本。没在真机上跑过。
//! 记一份状态就退出。写不成也不出声、不报错：它坏了，不能连累用户的会话。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod hook_rules;

#[cfg(windows)]
fn main() {
    _ = run::start();
}
#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
mod run {
    use std::{fs, io::Read, path::Path};

    use serde_json::Value;
    use sysinfo::{Pid, Process, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

    use crate::hook_rules::{heard, keep};

    pub fn start() -> Option<()> {
        let events = std::env::current_exe().ok()?.with_file_name("events");
        let mut said = vec![];
        // 先读完，不然对方会写不进来
        std::io::stdin().take(64 << 20).read_to_end(&mut said).ok()?;
        if !events.is_dir() {
            return None;
        }
        let said: Value = serde_json::from_slice(&said).ok()?;
        let who = if std::env::args().nth(1).as_deref() == Some("codex") { "codex" } else { "claude" };
        let (id, text) = heard(&said, who, session(who, said["cwd"].as_str().unwrap_or_default()), |id| fs::read_to_string(events.join(id)).unwrap_or_default())?;
        keep(&events, &id, &text).ok()
    }
    fn named(one: &Process, who: &str) -> bool {
        one.name().to_string_lossy().to_lowercase().contains(who)
    }
    fn serves(one: &Process) -> bool {
        one.cmd().iter().any(|word| word == "app-server")
    }
    /// 中间可能隔着 cmd 和 PowerShell，它们马上就没了，所以在这里就往上找到会话自己。
    fn session(who: &str, folder: &str) -> u32 {
        let mut all = System::new();
        all.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        let mut above = vec![];
        let mut at = all.process(Pid::from_u32(std::process::id()));
        while let Some(one) = at.filter(|_| above.len() < 8) {
            // 编号会重用：比它晚启动的不是开它的那个
            at = one.parent().and_then(|pid| all.process(pid)).filter(|up| up.start_time() <= one.start_time());
            above.extend(at.map(Process::pid));
        }
        let is = |pid: &&Pid, name: &str| all.process(**pid).is_some_and(|one| named(one, name));
        let Some(found) = above.iter().find(|pid| is(pid, who)).or_else(|| above.iter().find(|pid| is(pid, "node"))).or(above.first()).copied() else { return 0 };
        if who != "codex" {
            return found.as_u32();
        }
        // Codex 的几个会话可能共用一个后台服务。按文件夹找终端里的那个，正好一个才算
        let codexes: Vec<Pid> = all.processes().values().filter(|one| named(one, "codex")).map(Process::pid).collect();
        all.refresh_processes_specifics(ProcessesToUpdate::Some(&codexes), true, ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always).with_cwd(UpdateKind::Always));
        if !all.process(found).is_some_and(serves) {
            return found.as_u32();
        }
        let plain = |path: &Path| path.to_string_lossy().trim_end_matches('\\').to_lowercase();
        let here: Vec<&Pid> = codexes.iter().filter(|pid| all.process(**pid).is_some_and(|one| !serves(one) && one.cwd().is_some_and(|at| plain(at) == plain(Path::new(folder))))).collect();
        if let [one] = here[..] { one.as_u32() } else { found.as_u32() }
    }
}
