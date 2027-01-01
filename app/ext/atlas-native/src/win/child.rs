//! 启动和停掉工具自带的程序，Windows 上的写法。

use std::{
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::PathBuf,
    process::{Child, Command},
    sync::Arc,
    thread,
    time::Duration,
};

use windows::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
            SetInformationJobObject, TerminateJobObject,
        },
        Threading::CREATE_NO_WINDOW,
    },
};

/// 从 Atlas 的环境里带过去的。少了 `SystemRoot`，很多程序起不来。
pub const KEEP: [&str; 17] = [
    "SystemRoot", "windir", "SystemDrive", "TEMP", "TMP", "USERPROFILE", "USERNAME", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA",
    "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "PATHEXT", "ComSpec", "PROCESSOR_ARCHITECTURE",
];

/// Windows 没有"用谁的名义"这回事，官方的和别人的一样。
pub fn prepare(command: &mut Command, _official: bool) -> Result<(), String> {
    let root = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()));
    let system = root.join("System32");
    let path = std::env::join_paths([&system, &root, &system.join("Wbem"), &system.join("WindowsPowerShell\\v1.0")]).map_err(|e| e.to_string())?;
    command.env("PATH", path).creation_flags(CREATE_NO_WINDOW.0);
    Ok(())
}

struct Job(HANDLE);
// SAFETY: 句柄只用来停程序，系统允许在别的线程上用。
unsafe impl Send for Job {}
unsafe impl Sync for Job {}
impl Drop for Job {
    fn drop(&mut self) {
        _ = unsafe { CloseHandle(self.0) };
    }
}

/// 程序，连它自己开的。
#[derive(Clone)]
pub struct Group(Option<Arc<Job>>);

impl Group {
    /// shortcut: 刚启动就开了别的程序的话，那个可能没算进来；真遇到再改成先停着、放进来了再走。
    pub fn of(child: &Child) -> Group {
        let job = unsafe { CreateJobObjectW(None, None) }.ok().map(|job| Arc::new(Job(job)));
        let job = job.filter(|job| unsafe { AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle())) }.is_ok());
        Group(job)
    }
    /// 只算它自己，它开的不算：能力程序会替用户打开浏览器、卸载程序，停它时不能一起关。它另开的干活进程，见它没了会自己退。
    pub fn alone(child: &Child) -> Group {
        let group = Group::of(child);
        let Some(job) = &group.0 else { return group };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
        // SAFETY: 句柄还开着，给的大小就是这一份的大小
        _ = unsafe { SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size_of_val(&limits) as u32) };
        group
    }
}

/// 一起停。输入这时已经关了，程序可以自己收尾；三秒后还在就强停。
pub fn end(group: &Group) {
    let Some(job) = group.0.clone() else { return };
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(3));
        _ = unsafe { TerminateJobObject(job.0, 1) };
    });
}
