//! 指针的速度和加速。Windows 只有一份设置，不分鼠标，所以哪只在动就换成哪只的。
//! 改之前先记在硬盘上：停了、被直接杀掉，都能照着还原，对应 `app/senses/Reverting.swift`。改的时候不存进用户的设置，重启也会回来。

use std::{fs, io::Write, path::Path};

use serde_json::Value;
use windows::{
    Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
        UI::WindowsAndMessaging::*,
    },
    core::w,
};

use super::{
    front,
    mouse_rules::{Pointer, back, note, noted, wanted},
};

/// 改和还原一个一个来：Atlas 刚打开时，还原上次的和工具重新改的会碰在一起。
struct Turn(HANDLE);
impl Turn {
    fn wait() -> Option<Turn> {
        // SAFETY: 句柄放掉时关
        unsafe {
            let one = CreateMutexW(None, false, w!("Local\\Atlas.Pointer")).ok()?;
            // 拿着它的程序没了也算轮到
            WaitForSingleObject(one, 5000);
            Some(Turn(one))
        }
    }
}
impl Drop for Turn {
    fn drop(&mut self) {
        // SAFETY: 自己建的
        unsafe {
            _ = ReleaseMutex(self.0);
            _ = CloseHandle(self.0);
        }
    }
}

fn read() -> Option<Pointer> {
    let mut now = Pointer { speed: 0, curve: [0; 3] };
    // SAFETY: 一个写一个整数，一个写三个整数，都放得下
    unsafe {
        SystemParametersInfoW(SPI_GETMOUSESPEED, 0, Some((&raw mut now.speed).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)).ok()?;
        SystemParametersInfoW(SPI_GETMOUSE, 0, Some((&raw mut now.curve).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)).ok()?;
    }
    Some(now)
}
/// 只改这次登录里的，不写进用户的设置。
fn write(mut to: Pointer) {
    // SAFETY: 速度这一项直接把数当指针传，系统就是这么定的
    unsafe {
        _ = SystemParametersInfoW(SPI_SETMOUSESPEED, 0, Some(to.speed as usize as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
        _ = SystemParametersInfoW(SPI_SETMOUSE, 0, Some((&raw mut to.curve).cast()), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0));
    }
}
fn kept(file: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}
/// 真的落到硬盘上才算记下。
pub fn keep(file: &Path, what: &Value) -> std::io::Result<()> {
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder)?;
    }
    let draft = file.with_extension("new");
    let mut to = fs::File::create(&draft)?;
    to.write_all(what.to_string().as_bytes())?;
    to.sync_all()?;
    drop(to);
    fs::rename(draft, file)
}

/// 照设置改，`mouse` 是正在动的那只。没成就返回代号。
pub fn apply(file: &Path, straight: bool, speeds: &Value, mouse: Option<&str>) -> Option<&'static str> {
    let asked = straight || speeds.as_object().is_some_and(|all| !all.is_empty());
    if !asked && !file.exists() {
        return None;
    }
    let _turn = Turn::wait();
    let now = read()?;
    // 改过的话，原来的照记着的算，不按改过的
    let was = kept(file).and_then(|kept| noted(&kept)).map_or(now, |(was, set)| back(was, set, now));
    let to = wanted(was, straight, speeds, mouse);
    if to == was {
        if now != was {
            write(was);
        }
        _ = fs::remove_file(file);
        return None;
    }
    if to != now {
        // 记不下来就不要改
        if keep(file, &note(was, to, std::process::id())).is_err() {
            return Some("failed:notNoted");
        }
        write(to);
    }
    None
}
pub fn give_back(file: &Path) {
    if !file.exists() {
        return;
    }
    let _turn = Turn::wait();
    if let (Some((was, set)), Some(now)) = (kept(file).and_then(|kept| noted(&kept)), read()) {
        let to = back(was, set, now);
        if to != now {
            write(to);
        }
    }
    _ = fs::remove_file(file);
}
/// 上次没来得及还原的。改它的那个程序还在就不动。
pub fn recover(folder: &Path) {
    for file in fs::read_dir(folder).into_iter().flatten().flatten().map(|one| one.path()).filter(|file| file.extension().is_some_and(|end| end == "pointer")) {
        let owner = kept(&file).and_then(|kept| kept["pid"].as_u64()).and_then(|pid| front::app(pid as u32));
        if owner.is_none_or(|app| !app.id.starts_with("atlas-work")) {
            give_back(&file);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn nothing_asked_nothing_touched() {
        let (_kept, base) = crate::tests::scratch("pointer");
        let file = base.join("x.pointer");
        assert_eq!(apply(&file, false, &json!({}), Some("1:2")), None);
        assert!(!file.exists());
        // 记的和现在对不上，说明重启过或者用户自己改过：只丢掉记的，不动设置
        if let Some(now) = read() {
            let odd = Pointer { speed: if now.speed == 3 { 4 } else { 3 }, curve: [7, 7, 7] };
            keep(&file, &note(odd, odd, 0)).unwrap();
            recover(&base);
            assert!(!file.exists() && read() == Some(now));
        }
    }
}
