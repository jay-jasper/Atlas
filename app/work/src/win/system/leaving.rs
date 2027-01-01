//! 锁屏、睡眠、关显示器、屏保、注销、重启、关机，和清空回收站。

use std::{sync::mpsc::channel, thread, time::Duration};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HANDLE, LPARAM, WPARAM},
        Security::{AdjustTokenPrivileges, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW, SE_PRIVILEGE_ENABLED, SE_SHUTDOWN_NAME, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY},
        System::{Power::{GetPwrCapabilities, SYSTEM_POWER_CAPABILITIES, SetSuspendState}, Shutdown::*, Threading::{GetCurrentProcess, OpenProcessToken}},
        UI::{Shell::{SHERB_NOCONFIRMATION, SHERB_NOPROGRESSUI, SHERB_NOSOUND, SHEmptyRecycleBinW, SHQUERYRBINFO, SHQueryRecycleBinW}, WindowsAndMessaging::{DefWindowProcW, SC_MONITORPOWER, WM_SYSCOMMAND}},
    },
    core::{Owned, PCWSTR},
};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

use super::{failed, window::{Com, Ears}};
use crate::{Done, Trouble, Work};

fn refused() -> Trouble {
    Trouble("failed:refused".into())
}
pub fn lock(_: &Value, _: &Work) -> Done {
    // SAFETY: 没有参数
    unsafe { LockWorkStation() }.map_err(|_| Trouble("failed:lock".into()))?;
    Ok(Value::Null)
}

/// 睡眠和关机要先打开这一项，每个用户都有，只是平时关着。
fn may_leave() -> windows::core::Result<()> {
    // SAFETY: 句柄用完就放；`wanted` 里写了只有一项
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut token)?;
        let token = Owned::new(token);
        let mut wanted = TOKEN_PRIVILEGES { PrivilegeCount: 1, Privileges: [LUID_AND_ATTRIBUTES { Attributes: SE_PRIVILEGE_ENABLED, ..Default::default() }] };
        LookupPrivilegeValueW(None, SE_SHUTDOWN_NAME, &mut wanted.Privileges[0].Luid)?;
        AdjustTokenPrivileges(*token, false, Some(&wanted), 0, None, None)
    }
}
pub fn sleep(_: &Value, _: &Work) -> Done {
    let mut able = SYSTEM_POWER_CAPABILITIES::default();
    // SAFETY: 只往 `able` 里写
    if !unsafe { GetPwrCapabilities(&mut able) } {
        return Err(refused());
    }
    // 新的笔记本没有老式的睡眠，关掉屏幕就是睡
    if able.AoAc {
        return blank();
    }
    if !(able.SystemS1 || able.SystemS2 || able.SystemS3) {
        return Err(Trouble("unsupported:".into()));
    }
    may_leave().map_err(|_| refused())?;
    let (to, from) = channel();
    // 它要到睡醒才返回，不等；马上就返回的是没睡成
    // SAFETY: 参数只是开关：不是休眠、不强来、闹钟照样能叫醒
    thread::spawn(move || _ = to.send(unsafe { SetSuspendState(false, false, false) }));
    match from.recv_timeout(Duration::from_secs(2)) {
        Ok(false) => Err(refused()),
        _ => Ok(Value::Null),
    }
}
/// 让系统做一件窗口菜单里的事。发给自己的窗口就行，不用广播。
fn command(what: u32, how: isize) -> Result<(), Trouble> {
    let ears = Ears::open()?;
    // 等按下的键松开，不然屏幕马上又亮了
    thread::sleep(Duration::from_millis(500));
    // SAFETY: 窗口是自己的，参数都是数字
    unsafe { DefWindowProcW(ears.0, WM_SYSCOMMAND, WPARAM(what as usize), LPARAM(how)) };
    Ok(())
}
fn blank() -> Done {
    const OFF: isize = 2;
    command(SC_MONITORPOWER, OFF)?;
    Ok(Value::Null)
}
pub fn display_off(_: &Value, _: &Work) -> Done {
    blank()
}
pub fn screen_saver(_: &Value, _: &Work) -> Done {
    const SC_SCREENSAVE: u32 = 0xf140;
    // Windows 默认没有选，这时叫它也没有反应
    let chosen = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Control Panel\Desktop").and_then(|desk| desk.get_value::<String, _>("SCRNSAVE.EXE"));
    if chosen.is_ok_and(|file| !file.is_empty()) {
        command(SC_SCREENSAVE, 0)?;
        return Ok(Value::Null);
    }
    Err(Trouble("failed:noScreenSaver".into()))
}

/// 不强关：没保存的应用会自己拦住问用户。
fn leave(how: EXIT_WINDOWS_FLAGS) -> Done {
    may_leave().map_err(|_| refused())?;
    // SAFETY: 参数只是开关
    unsafe { ExitWindowsEx(how, SHTDN_REASON_MAJOR_OTHER | SHTDN_REASON_MINOR_OTHER | SHTDN_REASON_FLAG_PLANNED) }.map_err(|_| refused())?;
    Ok(Value::Null)
}
pub fn log_out(_: &Value, _: &Work) -> Done {
    leave(EWX_LOGOFF)
}
pub fn restart(_: &Value, _: &Work) -> Done {
    leave(EWX_REBOOT)
}
pub fn shut_down(_: &Value, _: &Work) -> Done {
    // 和开始菜单里的“关机”一样，下次开机快
    leave(EWX_POWEROFF | EWX_HYBRID_SHUTDOWN)
}

/// 每块盘都有自己的回收站，这里是加起来的。
fn count() -> Result<i64, Trouble> {
    let mut about = SHQUERYRBINFO { cbSize: size_of::<SHQUERYRBINFO>() as u32, ..Default::default() };
    // SAFETY: 大小照实写了
    unsafe { SHQueryRecycleBinW(PCWSTR::null(), &mut about) }.map_err(failed)?;
    Ok(about.i64NumItems)
}
pub fn trash_count(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    Ok(json!(count()?))
}
pub fn empty_trash(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    // 已经空了，系统会当成出错
    if count()? > 0 {
        // SAFETY: 不写哪块盘就是全部。工具已经问过用户，系统不用再问
        unsafe { SHEmptyRecycleBinW(None, PCWSTR::null(), SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND) }.map_err(failed)?;
    }
    Ok(Value::Null)
}

// 锁屏、睡眠、关机、清空都不测：测了就真的做了
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_the_recycle_bin() {
        // 没有登录桌面的机器上可能问不到
        assert!(trash_count(&Value::Null, &crate::tests::idle()).is_ok_and(|n| n.as_i64().is_some_and(|n| n >= 0)) || count().is_err());
    }
}
