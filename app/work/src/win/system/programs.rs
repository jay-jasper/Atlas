//! 一个进程是哪个应用。编号和 `ext/atlas-native/src/win/ax.rs` 的 `program` 算得一样，别的函数才认得。

use std::{collections::HashSet, path::Path};

use windows::{
    Win32::{
        Foundation::{HWND, LPARAM},
        Storage::{FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW}, Packaging::Appx::GetApplicationUserModelId},
        System::{Com::CoTaskMemFree, ProcessStatus::EnumProcesses, Threading::{OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW}},
        UI::{Shell::{IShellItem, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY}, WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible}},
    },
    core::{BOOL, HSTRING, Owned, PWSTR},
};

use super::{super::system_rules::exe_id, wide};

pub struct Program {
    pub pid: u32,
    /// 商店应用是系统给的编号，别的是小写的程序文件名。
    pub id: String,
    pub path: String,
}
impl Program {
    /// 看不到的（系统的、别的用户的）是空的。
    pub fn of(pid: u32) -> Option<Self> {
        let (mut path, mut size) = (vec![0u16; 1024], 1024);
        let (mut id, mut length) = ([0u16; 256], 256);
        // SAFETY: 句柄用完就放，几块地方多大都照实写了
        let store = unsafe {
            let process = Owned::new(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?);
            QueryFullProcessImageNameW(*process, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut size).ok()?;
            GetApplicationUserModelId(*process, &mut length, Some(PWSTR(id.as_mut_ptr()))).is_ok()
        };
        let path = wide(&path);
        Some(Self { pid, id: if store { wide(&id) } else { exe_id(&path) }, path })
    }
    /// 给人看的名字。要先有 `Com`。
    pub fn name(&self) -> String {
        let stem = || Path::new(&self.path).file_stem().unwrap_or_default().to_string_lossy().into_owned();
        self.id.contains('!').then(|| shell_name(&self.id)).flatten().or_else(|| described(&self.path)).unwrap_or_else(stem)
    }
}
fn shell_name(id: &str) -> Option<String> {
    // SAFETY: 系统给的那段文字，抄出来就还给它
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(format!("shell:AppsFolder\\{id}")), None).ok()?;
        let name = item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?;
        let found = name.to_string().ok();
        CoTaskMemFree(Some(name.0.cast()));
        found
    }
}
/// 程序文件里写的名字。
fn described(path: &str) -> Option<String> {
    let path = HSTRING::from(path);
    // SAFETY: 读到的都在 `info` 里，`info` 一直在；长度是系统给的
    unsafe {
        let size = GetFileVersionInfoSizeW(&path, None);
        let mut info = vec![0u8; size as usize];
        GetFileVersionInfoW(&path, None, size, info.as_mut_ptr().cast()).ok()?;
        let read = |what: &str| -> Option<&[u16]> {
            let (mut at, mut length) = (std::ptr::null_mut(), 0);
            let found = VerQueryValueW(info.as_ptr().cast(), &HSTRING::from(what), &mut at, &mut length).as_bool() && length > 0;
            found.then(|| std::slice::from_raw_parts(at.cast::<u16>(), length as usize))
        };
        let language = read("\\VarFileInfo\\Translation")?;
        let name = wide(read(&format!("\\StringFileInfo\\{:04x}{:04x}\\FileDescription", language.first()?, language.get(1)?))?);
        Some(name.trim().to_owned()).filter(|name| !name.is_empty())
    }
}

/// 看得到的全部进程。
pub fn all() -> Vec<Program> {
    let (mut pids, mut used) = (vec![0u32; 4096], 0);
    // SAFETY: 大小照实写了
    if unsafe { EnumProcesses(pids.as_mut_ptr(), (pids.len() * 4) as u32, &mut used) }.is_err() {
        return vec![];
    }
    pids.truncate(used as usize / 4);
    pids.into_iter().filter(|pid| *pid != 0).filter_map(Program::of).collect()
}
/// 有露着的窗口的进程，能请它退出。
pub fn windowed() -> HashSet<u32> {
    unsafe extern "system" fn look(window: HWND, all: LPARAM) -> BOOL {
        let mut pid = 0;
        // SAFETY: 只在 `EnumWindows` 期间叫，`all` 一直在
        unsafe {
            if IsWindowVisible(window).as_bool() && GetWindowThreadProcessId(window, Some(&mut pid)) != 0 {
                (*(all.0 as *mut HashSet<u32>)).insert(pid);
            }
        }
        true.into()
    }
    let mut all = HashSet::new();
    // SAFETY: `all` 比这次调用活得久
    _ = unsafe { EnumWindows(Some(look), LPARAM(&raw mut all as isize)) };
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_its_own_process() {
        let _com = super::super::window::Com::new();
        let me = Program::of(std::process::id()).unwrap();
        assert!(me.id.ends_with(".exe") && me.path.to_lowercase().ends_with(&me.id) && !me.name().is_empty());
        assert!(all().iter().any(|one| one.pid == me.pid));
        assert!(Program::of(u32::MAX - 3).is_none());
        windowed();
    }
}
