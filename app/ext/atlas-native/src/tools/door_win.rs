//! 等 AI 来连，和认出是谁，Windows 上的写法。和 Mac 一样用本机的 socket，Windows 10 1803 起有。
//! 放在用户自己的文件夹里，系统本来就不让别的用户进。没在真机上跑过。

use std::{
    ffi::c_void,
    fs,
    os::windows::io::AsRawSocket,
    path::{Path, PathBuf},
    thread,
};

use uds_windows::{UnixListener, UnixStream};
use windows::{
    Win32::{
        Foundation::{CloseHandle, FILETIME, HANDLE, HWND},
        Networking::WinSock::{SOCKET, WSAEAFNOSUPPORT, WSAIoctl},
        Security::{
            Cryptography::{CERT_NAME_SIMPLE_DISPLAY_TYPE, CertGetNameStringW},
            WinTrust::{
                WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0, WINTRUST_FILE_INFO, WTD_CACHE_ONLY_URL_RETRIEVAL, WTD_CHOICE_FILE, WTD_REVOKE_NONE,
                WTD_STATEACTION_CLOSE, WTD_STATEACTION_VERIFY, WTD_UI_NONE, WTHelperGetProvCertFromChain, WTHelperGetProvSignerFromChain, WTHelperProvDataFromStateData, WinVerifyTrust,
            },
        },
        System::{
            Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS},
            Threading::{GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        },
    },
    core::{HSTRING, PCWSTR, PWSTR},
};

use super::{DEEPEST, name_of, talk};
use crate::guard::guard;

/// 程序叫什么、签名写的是谁，2027-01-01 看的 npm 上的 Windows 版。
const SIGNED: [(&str, &str, &str); 2] = [("claude", "claude.exe", "Anthropic, PBC"), ("codex", "codex.exe", "OpenAI OpCo, LLC")];
/// 只是转手的，不拿它当名字。
const BETWEEN: [&str; 2] = ["cmd.exe", "conhost.exe"];

pub fn listen(at: &Path) -> Result<(), String> {
    fs::create_dir_all(at.parent().ok_or("door")?).map_err(|error| error.to_string())?;
    // 上次没收拾的
    _ = fs::remove_file(at);
    let listener = UnixListener::bind(at).map_err(|error| if error.raw_os_error() == Some(WSAEAFNOSUPPORT.0) { "unsupported:".into() } else { error.to_string() })?;
    thread::spawn(move || {
        for stream in listener.incoming() {
            match stream {
                Ok(stream) => _ = thread::spawn(move || _ = guard("AI 的一条连接", || serve(stream))),
                Err(error) => {
                    eprintln!("接不了 AI 的连接：{error}");
                    thread::sleep(std::time::Duration::from_secs(1));
                }
            }
        }
    });
    Ok(())
}

fn serve(stream: UnixStream) {
    let Some(pid) = peer(&stream) else { return };
    let Ok(out) = stream.try_clone() else { return };
    let above = above(pid);
    talk(stream, out, above.contains(&std::process::id()), || who(&above));
}

/// 连过来的是哪个进程。
fn peer(stream: &UnixStream) -> Option<u32> {
    // `SIO_AF_UNIX_GETPEERPID`，afunix.h 里的
    const PEER_PID: u32 = 0x5800_0100;
    let (mut pid, mut wrote) = (0u32, 0u32);
    // SAFETY: 写进去的是一个整数，大小照实说
    let done = unsafe { WSAIoctl(SOCKET(stream.as_raw_socket() as usize), PEER_PID, None, 0, Some((&raw mut pid).cast::<c_void>()), 4, &mut wrote, None, None) };
    (done == 0 && pid > 0).then_some(pid)
}

struct Process(HANDLE);
impl Process {
    fn open(pid: u32) -> Option<Process> {
        // SAFETY: 打不开就是 `None`
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok().map(Process)
    }
    fn born(&self) -> Option<u64> {
        let [mut born, mut a, mut b, mut c] = [FILETIME::default(); 4];
        // SAFETY: 四个都在
        unsafe { GetProcessTimes(self.0, &mut born, &mut a, &mut b, &mut c) }.ok()?;
        Some((u64::from(born.dwHighDateTime) << 32) | u64::from(born.dwLowDateTime))
    }
    fn path(&self) -> Option<PathBuf> {
        let mut path = vec![0u16; 32 * 1024];
        let mut length = path.len() as u32;
        // SAFETY: 长度照实说，返回的是写了多少
        unsafe { QueryFullProcessImageNameW(self.0, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut length) }.ok()?;
        Some(String::from_utf16_lossy(&path[..length as usize]).into())
    }
}
impl Drop for Process {
    fn drop(&mut self) {
        // SAFETY: 自己打开的，只关这一次
        _ = unsafe { CloseHandle(self.0) };
    }
}

/// 现在的每个进程是谁启动的：`(自己, 上级)`。
fn parents() -> Vec<(u32, u32)> {
    let mut all = vec![];
    // SAFETY: 句柄用完就关；大小照实写了
    unsafe {
        let Ok(list) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return all };
        let mut one = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(list, &mut one).is_ok();
        while more {
            all.push((one.th32ProcessID, one.th32ParentProcessID));
            more = Process32NextW(list, &mut one).is_ok();
        }
        _ = CloseHandle(list);
    }
    all
}
/// 一层层是谁启动的。上级早就退了的，编号可能已经给了别人：比它还晚启动的不算。
fn above(pid: u32) -> Vec<u32> {
    let all = parents();
    let up = |pid: &u32| {
        let parent = all.iter().find(|(own, _)| own == pid)?.1;
        let (own, above) = (Process::open(*pid)?.born()?, Process::open(parent)?.born()?);
        (parent != *pid && above <= own).then_some(parent)
    };
    std::iter::successors(up(&pid), up).take(DEEPEST).collect()
}

/// 签名对，而且是谁签的。不上网查有没有作废，免得断网时卡住。
fn signer(path: &Path) -> Option<String> {
    let path = HSTRING::from(path);
    let mut file = WINTRUST_FILE_INFO { cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32, pcwszFilePath: PCWSTR(path.as_ptr()), ..Default::default() };
    let mut ask = WINTRUST_DATA {
        cbStruct: size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 { pFile: &raw mut file },
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // SAFETY: `file`、`path` 到最后都在；查完的那份要再叫一次才放，读名字在放之前
    unsafe {
        let good = WinVerifyTrust(HWND::default(), &mut action, (&raw mut ask).cast()) == 0;
        let name = good.then(|| {
            let signer = WTHelperGetProvSignerFromChain(WTHelperProvDataFromStateData(ask.hWVTStateData).as_mut()?, 0, false, 0);
            let cert = WTHelperGetProvCertFromChain(signer.as_mut()?, 0).as_ref()?;
            let mut name = [0u16; 256];
            let length = CertGetNameStringW(cert.pCert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, None, Some(&mut name)) as usize;
            Some(String::from_utf16_lossy(&name[..length.saturating_sub(1)]))
        });
        ask.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(HWND::default(), &mut action, (&raw mut ask).cast());
        name.flatten()
    }
}

/// 往上找，对得上签名的才用它的名字；都对不上，按启动它的那个程序在哪记。
fn who(above: &[u32]) -> (String, String) {
    let paths: Vec<PathBuf> = above.iter().filter_map(|pid| Process::open(*pid)?.path()).collect();
    for path in &paths {
        // 程序很大，先看名字再查签名
        if let Some((id, ..)) = SIGNED.iter().find(|(_, file, by)| is(path, file) && signer(path).as_deref() == Some(*by)) {
            return ((*id).into(), name_of(id));
        }
    }
    let Some(place) = paths.iter().find(|path| !BETWEEN.iter().any(|file| is(path, file))).or(paths.first()) else { return ("path:?".into(), "?".into()) };
    (format!("path:{}", place.display()), place.file_stem().unwrap_or_default().to_string_lossy().into_owned())
}
fn is(path: &Path, file: &str) -> bool {
    path.file_name().is_some_and(|name| name.eq_ignore_ascii_case(file))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_who_is_on_the_other_end() {
        let at = std::env::temp_dir().join(format!("atlas-door-{}", std::process::id()));
        _ = fs::remove_file(&at);
        let listener = UnixListener::bind(&at).unwrap();
        let _one = UnixStream::connect(&at).unwrap();
        let (other, _) = listener.accept().unwrap();
        assert_eq!(peer(&other), Some(std::process::id()));
        assert!(!above(std::process::id()).is_empty());
        assert_eq!(signer(&std::env::current_exe().unwrap()), None, "没签名的冒不了名");
        fs::remove_file(at).unwrap();
    }
}
