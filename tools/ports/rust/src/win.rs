use crate::{About, Listening};
use std::{collections::{BTreeMap, BTreeSet}, ffi::c_void, ptr::null_mut};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind, Users};
use tool::{Problem, Result, run};
use windows_sys::Win32::{
    Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR},
    NetworkManagement::IpHelper::{GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER},
    Networking::WinSock::{AF_INET, AF_INET6},
};

/// 系统给的表：先是有几行，再是一行行。
fn table<Row: Copy>(family: u16) -> Result<Vec<Row>> {
    let mut size = 0u32;
    // 问大小和真去取之间可能又多了几行，所以多试几次
    for _ in 0..5 {
        // 行里都是四个字节一格的数字，用 u32 装正好对齐
        let mut buffer = vec![0u32; size as usize / 4 + 1];
        let mut room = (buffer.len() * 4) as u32;
        // SAFETY: 长度照实给，不够时系统只写要多大
        let code = unsafe { GetExtendedTcpTable(if size == 0 { null_mut() } else { buffer.as_mut_ptr().cast::<c_void>() }, &mut room, 0, family.into(), TCP_TABLE_OWNER_PID_LISTENER, 0) };
        match code {
            NO_ERROR if size > 0 => {
                let count = (buffer[0] as usize).min((buffer.len() - 1) * 4 / size_of::<Row>());
                // SAFETY: 行从第二格开始，个数不超过装得下的
                return Ok((0..count).map(|n| unsafe { buffer.as_ptr().add(1).cast::<Row>().add(n).read_unaligned() }).collect());
            }
            NO_ERROR => return Ok(vec![]),
            ERROR_INSUFFICIENT_BUFFER => size = room,
            _ => return Err(Problem(std::io::Error::from_raw_os_error(code as i32).to_string())),
        }
    }
    Err(Problem::new("端口一直在变，再试一次", "Ports kept changing. Try again"))
}
pub fn listening() -> Result<Vec<Listening>> {
    let mut all = BTreeMap::<u32, Listening>::new();
    let mut add = |pid: u32, port: u32, everyone: bool| {
        let one = all.entry(pid).or_insert_with(|| Listening { pid, ..Default::default() });
        // 端口是网络上的字节顺序
        one.ports.insert(u16::from_be(port as u16));
        one.everyone |= everyone;
    };
    for row in table::<MIB_TCPROW_OWNER_PID>(AF_INET)? {
        add(row.dwOwningPid, row.dwLocalPort, row.dwLocalAddr == 0);
    }
    for row in table::<MIB_TCP6ROW_OWNER_PID>(AF_INET6)? {
        add(row.dwOwningPid, row.dwLocalPort, row.ucLocalAddr == [0; 16]);
    }
    Ok(all.into_values().collect())
}
fn look(pids: &[u32], what: ProcessRefreshKind) -> System {
    // 同一个编号写两次，sysinfo 会当它已经退出，从结果里拿掉
    let once: BTreeSet<Pid> = pids.iter().map(|pid| Pid::from_u32(*pid)).collect();
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&once.into_iter().collect::<Vec<_>>()), true, what);
    system
}
pub fn started(pid: u32) -> String {
    look(&[pid], ProcessRefreshKind::nothing()).process(Pid::from_u32(pid)).map(|one| one.start_time().to_string()).unwrap_or_default()
}
pub fn about(all: &[Listening]) -> Vec<About> {
    let me = std::process::id();
    let pids: Vec<u32> = all.iter().map(|one| one.pid).chain([me]).collect();
    let system = look(&pids, ProcessRefreshKind::nothing().with_user(UpdateKind::Always).with_cmd(UpdateKind::Always).with_exe(UpdateKind::Always).with_cwd(UpdateKind::Always));
    let users = Users::new_with_refreshed_list();
    let mine = system.process(Pid::from_u32(me)).and_then(|one| one.user_id());
    all.iter().map(|one| {
        let Some(found) = system.process(Pid::from_u32(one.pid)) else { return About::default() };
        About {
            started: found.start_time().to_string(),
            user: found.user_id().and_then(|id| users.get_user_by_id(id)).map(|user| user.name().to_owned()).unwrap_or_default(),
            mine: found.user_id().is_some() && found.user_id() == mine,
            name: found.name().to_string_lossy().into_owned(),
            command: found.cmd().iter().map(|part| part.to_string_lossy()).collect::<Vec<_>>().join(" "),
            folder: found.cwd().map(|place| place.to_string_lossy().trim_end_matches('\\').to_owned()).unwrap_or_default(),
            app: String::new(),
            icon: found.exe().map(Into::into),
        }
    }).collect()
}
/// 说了没有。没有窗口的程序客气地说它听不见，也算说过了，等不到会再问要不要强制。
pub fn stop(pid: u32, force: bool) -> bool {
    let pid = pid.to_string();
    if force {
        return run("taskkill.exe", &["/F", "/PID", &pid]).is_ok_and(|done| done.ok);
    }
    run("taskkill.exe", &["/PID", &pid]).is_ok()
}
