//! 一个进程、一个窗口是哪个应用的。编号和主程序的 `win/ax.rs` 算得一样。接链接的小程序也用。

use std::{ffi::c_void, path::PathBuf};

use windows::{
    Wdk::System::SystemInformation::{NtQuerySystemInformation, SystemProcessInformation},
    Win32::{
        Foundation::{CloseHandle, HANDLE, HWND, LPARAM, STATUS_INFO_LENGTH_MISMATCH},
        Storage::Packaging::Appx::GetApplicationUserModelId,
        System::{
            Com::{COINIT, COINIT_MULTITHREADED, CoInitializeEx, CoTaskMemFree, CoUninitialize},
            Threading::{OpenProcess, PROCESS_ACCESS_RIGHTS, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
            WindowsProgramming::SYSTEM_PROCESS_INFORMATION,
        },
        UI::WindowsAndMessaging::{EnumChildWindows, EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId},
    },
    core::{BOOL, PWSTR},
};

/// 用系统组件前每条线都要先说一声，用完还回去。写在函数最前面，这样它最后才放。
pub struct Com(bool);
impl Com {
    pub fn new() -> Self {
        Self::of(COINIT_MULTITHREADED)
    }
    pub fn of(kind: COINIT) -> Self {
        // SAFETY: 成功了才在 `drop` 里还
        Self(unsafe { CoInitializeEx(None, kind) }.is_ok())
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: 和 `of` 里成功的那次成对，在同一条线上
            unsafe { CoUninitialize() };
        }
    }
}
/// 用完自己关的句柄。
pub struct Held(pub HANDLE);
impl Drop for Held {
    fn drop(&mut self) {
        // SAFETY: 是自己打开的，只关这一次
        _ = unsafe { CloseHandle(self.0) };
    }
}
pub fn text(buffer: &[u16]) -> String {
    String::from_utf16_lossy(&buffer[..buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len())])
}
/// 系统分配的一段字，拿走以后替它放掉。
pub fn take(found: windows::core::Result<PWSTR>) -> Option<String> {
    let found = found.ok().filter(|text| !text.is_null())?;
    // SAFETY: 系统给的以零结尾，只放这一次
    let text = unsafe {
        let text = found.to_string().ok();
        CoTaskMemFree(Some(found.0.cast()));
        text
    };
    text.filter(|text| !text.is_empty())
}

/// 一个进程。不用打开它就知道的这些，别的用户的、系统的也看得到。
#[derive(Clone, Debug, Default)]
pub struct One {
    pub pid: u32,
    pub parent: u32,
    pub session: u32,
    pub name: String,
    /// 什么时候启动的，1601 年以来，千万分之一秒。
    pub born: u64,
    /// 一共用了多少处理器时间，千万分之一秒。
    pub busy: u64,
    /// 只有它自己用的内存，和任务管理器里的一样。
    pub memory: u64,
    /// 一共写了多少字节。
    pub wrote: u64,
}
impl One {
    /// 和 `processes.list` 给的一样。
    pub fn started(&self) -> String {
        (self.born / 10_000_000).saturating_sub(11_644_473_600).to_string()
    }
}
/// 现在的全部进程。
pub fn table() -> Vec<One> {
    // 八个字节一格，里面的指针和数字才对得齐
    let mut buffer = vec![0u64; 64 * 1024];
    loop {
        let (size, mut need) = ((buffer.len() * 8) as u32, 0);
        // SAFETY: 大小照实给
        let code = unsafe { NtQuerySystemInformation(SystemProcessInformation, buffer.as_mut_ptr().cast(), size, &mut need) };
        if code == STATUS_INFO_LENGTH_MISMATCH && buffer.len() < 16 << 20 {
            // 问和取之间可能又多了几个，多留一点
            buffer = vec![0; (need as usize / 8 + 8 * 1024).max(buffer.len() + 1)];
            continue;
        }
        if code.is_err() {
            return vec![];
        }
        break;
    }
    let (mut all, mut at) = (vec![], 0usize);
    while at + size_of::<SYSTEM_PROCESS_INFORMATION>() <= buffer.len() * 8 {
        // SAFETY: 上面看过装得下；名字指在同一个 `buffer` 里，它还在
        let (one, name) = unsafe {
            let one = buffer.as_ptr().cast::<u8>().add(at).cast::<SYSTEM_PROCESS_INFORMATION>().read_unaligned();
            let name = if one.ImageName.Buffer.is_null() { String::new() } else { String::from_utf16_lossy(std::slice::from_raw_parts(one.ImageName.Buffer.0, usize::from(one.ImageName.Length) / 2)) };
            (one, name)
        };
        // 文档没写全的那几格：自己的内存、三个时间（启动、自己的、替它在系统里的），微软自己的头文件和各家工具都这么读
        let part = |n: usize| u64::from_le_bytes(one.Reserved1[n..n + 8].try_into().unwrap_or_default());
        all.push(One {
            pid: one.UniqueProcessId.0 as usize as u32, parent: one.Reserved2 as usize as u32, session: one.SessionId, name,
            memory: part(0), born: part(24), busy: part(32) + part(40), wrote: one.Reserved7[4] as u64,
        });
        if one.NextEntryOffset == 0 {
            break;
        }
        at += one.NextEntryOffset as usize;
    }
    all
}

pub fn open(pid: u32, rights: PROCESS_ACCESS_RIGHTS) -> Option<Held> {
    // SAFETY: 只是问，打不开就是空的
    unsafe { OpenProcess(rights, false, pid) }.ok().map(Held)
}
/// 一个进程是哪个应用、程序在哪。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Program {
    /// 商店应用是系统给的编号，别的是小写的程序文件名，例如 `notepad.exe`。
    pub id: String,
    pub path: PathBuf,
    pub store: bool,
}
pub fn program(pid: u32) -> Option<Program> {
    let process = open(pid, PROCESS_QUERY_LIMITED_INFORMATION)?;
    let (mut path, mut length) = (vec![0; 1024], 1024);
    // SAFETY: 长度照实给
    unsafe { QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut length) }.ok()?;
    let path = PathBuf::from(text(&path));
    let (mut id, mut length) = (vec![0; 256], 256);
    // SAFETY: 长度照实给；不是商店应用时会说不是
    let store = unsafe { GetApplicationUserModelId(process.0, &mut length, Some(PWSTR(id.as_mut_ptr()))) }.is_ok().then(|| text(&id)).filter(|id| !id.is_empty());
    let file = path.file_name()?.to_string_lossy().to_lowercase();
    Some(Program { store: store.is_some(), id: store.unwrap_or(file), path })
}

pub fn pid_of(window: HWND) -> u32 {
    let mut pid = 0;
    // SAFETY: 窗口没了就写 0
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    pid
}
pub fn class(window: HWND) -> String {
    let mut name = [0; 256];
    // SAFETY: 长度跟着数组走
    let length = unsafe { GetClassNameW(window, &mut name) };
    String::from_utf16_lossy(&name[..length.max(0) as usize])
}
/// 窗口是哪个进程的。商店应用的外框归系统的一个程序，真正的在里面。
pub fn owner(window: HWND) -> u32 {
    let pid = pid_of(window);
    if class(window) != "ApplicationFrameWindow" {
        return pid;
    }
    unsafe extern "system" fn look(child: HWND, look: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumChildWindows` 期间叫，那两个数一直在
        let look = unsafe { &mut *(look.0 as *mut (u32, u32)) };
        look.1 = pid_of(child);
        (look.1 == look.0).into()
    }
    let mut found = (pid, pid);
    // SAFETY: 叫完才回来，`found` 活得更久
    unsafe { _ = EnumChildWindows(Some(window), Some(look), LPARAM(&raw mut found as isize)) };
    found.1
}
/// 最前面的窗口；锁屏、切换的那一下没有。
pub fn front() -> Option<HWND> {
    // SAFETY: 没有参数
    Some(unsafe { GetForegroundWindow() }).filter(|window| !window.is_invalid())
}
/// 全部最外层的窗口，从最上面的开始。
pub fn windows() -> Vec<HWND> {
    unsafe extern "system" fn add(window: HWND, all: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumWindows` 期间叫，`all` 一直在
        unsafe { &mut *(all.0 as *mut c_void).cast::<Vec<HWND>>() }.push(window);
        true.into()
    }
    let mut all: Vec<HWND> = vec![];
    // SAFETY: 叫完才回来，`all` 活得更久
    _ = unsafe { EnumWindows(Some(add), LPARAM(&raw mut all as isize)) };
    all
}
