//! 搬用户的文件：移到废纸篓、移到别处，都不会盖掉或彻底删掉什么。

use std::path::{Path, PathBuf};

#[cfg(target_os = "macos")]
use objc2_foundation::{NSError, NSFileManager, NSString, NSURL};

use crate::{Problem, Result};

#[cfg(target_os = "macos")]
fn url(path: &Path) -> objc2::rc::Retained<NSURL> {
    NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
}
#[cfg(target_os = "macos")]
fn why(error: objc2::rc::Retained<NSError>) -> Problem {
    Problem(error.localizedDescription().to_string())
}
/// 返回它在废纸篓里叫什么，放回原处时要用。
#[cfg(target_os = "macos")]
pub fn trash(path: &Path) -> Result<Option<PathBuf>> {
    let mut place = None;
    NSFileManager::defaultManager().trashItemAtURL_resultingItemURL_error(&url(path), Some(&mut place)).map_err(why)?;
    Ok(place.and_then(|place| place.path()).map(|path| path.to_string().into()))
}
/// 移过去，可以跨磁盘。那里已经有了就不移。
#[cfg(target_os = "macos")]
pub fn move_to(from: &Path, to: &Path) -> Result<()> {
    NSFileManager::defaultManager().moveItemAtURL_toURL_error(&url(from), &url(to)).map_err(why)
}

/// 系统不说放到了回收站的哪里，返回的总是 `None`。
#[cfg(windows)]
pub fn trash(path: &Path) -> Result<Option<PathBuf>> {
    use windows_sys::Win32::UI::Shell::{FO_DELETE, FOF_ALLOWUNDO, FOF_WANTNUKEWARNING};
    // 太大放不进回收站时系统会问，不会悄悄彻底删掉
    if !shell(FO_DELETE, path, None, FOF_ALLOWUNDO | FOF_WANTNUKEWARNING)? {
        return Err(Problem::new("没能移到回收站，可能正被别的程序用着", "Couldn’t move it to the Recycle Bin. Another program may be using it"));
    }
    Ok(None)
}
/// 移过去，可以跨磁盘。那里已经有了就不移。
#[cfg(windows)]
pub fn move_to(from: &Path, to: &Path) -> Result<()> {
    if to.symlink_metadata().is_ok() || !shell(windows_sys::Win32::UI::Shell::FO_MOVE, from, Some(to), 0)? {
        return Err(Problem::new("没能移过去，可能正被别的程序用着", "Couldn’t move it. Another program may be using it"));
    }
    Ok(())
}
#[cfg(windows)]
fn shell(what: u32, from: &Path, to: Option<&Path>, more: u32) -> Result<bool> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{FOF_NOCONFIRMATION, FOF_NOCONFIRMMKDIR, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW, SHFileOperationW};
    from.symlink_metadata()?;
    let wide = |path: &Path| path.as_os_str().encode_wide().chain([0, 0]).collect::<Vec<u16>>();
    let (from, to) = (wide(from), to.map(wide));
    let flags = FOF_NOCONFIRMATION | FOF_NOCONFIRMMKDIR | FOF_NOERRORUI | FOF_SILENT | more;
    // SAFETY: 全是零的结构体合法，两个路径用完才释放，末尾都有两个零
    unsafe {
        let mut job = SHFILEOPSTRUCTW { wFunc: what, pFrom: from.as_ptr(), pTo: to.as_ref().map_or(std::ptr::null(), |to| to.as_ptr()), fFlags: flags as u16, ..std::mem::zeroed() };
        Ok(SHFileOperationW(&mut job) == 0 && job.fAnyOperationsAborted == 0)
    }
}
/// “下载”文件夹。Windows 上用户可能把它搬到了别的盘。
pub fn downloads() -> PathBuf {
    #[cfg(windows)]
    {
        use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr::null_mut, slice};
        use windows_sys::Win32::{System::Com::CoTaskMemFree, UI::Shell::{FOLDERID_Downloads, SHGetKnownFolderPath}};
        let mut place = null_mut();
        // SAFETY: 成功时 `place` 指着以零结尾的字，用完还给系统
        unsafe {
            let found = (SHGetKnownFolderPath(&FOLDERID_Downloads, 0, null_mut(), &mut place) == 0).then(|| {
                let size = (0..).take_while(|n| *place.add(*n) != 0).count();
                OsString::from_wide(slice::from_raw_parts(place, size)).into()
            });
            CoTaskMemFree(place.cast());
            if let Some(found) = found {
                return found;
            }
        }
    }
    std::env::home_dir().unwrap_or_default().join("Downloads")
}
