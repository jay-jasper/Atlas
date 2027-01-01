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
        return Err(Problem::new("无法移到回收站，文件可能正被其他程序使用", "Couldn’t move it to the Recycle Bin. Another program may be using it"));
    }
    Ok(None)
}
/// 移过去，可以跨磁盘。那里已经有了就不移。
#[cfg(windows)]
pub fn move_to(from: &Path, to: &Path) -> Result<()> {
    use windows_sys::Win32::{Foundation::ERROR_NOT_SAME_DEVICE, Storage::FileSystem::{MOVEFILE_COPY_ALLOWED, MoveFileExW}};
    let folder = from.symlink_metadata()?.is_dir();
    let (old, new) = (wide(from), wide(to));
    // SAFETY: 两个路径都以零结尾，用完才释放。不写“可以盖掉”，那里已经有了就失败
    let done = to.symlink_metadata().is_err() && (unsafe { MoveFileExW(old.as_ptr(), new.as_ptr(), if folder { 0 } else { MOVEFILE_COPY_ALLOWED }) } != 0
        // 文件夹它不会跨磁盘搬，交给资源管理器那套
        || folder && std::io::Error::last_os_error().raw_os_error() == Some(ERROR_NOT_SAME_DEVICE as i32) && shell(windows_sys::Win32::UI::Shell::FO_MOVE, from, Some(to), 0)?);
    if !done {
        return Err(Problem::new("无法移动，文件可能正被其他程序使用", "Couldn’t move it. Another program may be using it"));
    }
    Ok(())
}
/// 末尾多放一个零：资源管理器那套要两个。
#[cfg(windows)]
fn wide(path: &Path) -> Vec<u16> {
    std::os::windows::ffi::OsStrExt::encode_wide(path.as_os_str()).chain([0, 0]).collect()
}
/// 资源管理器那套不认 `\\?\` 开头的写法（微软文档写明了），`canonicalize` 给的正是这种。
/// 名字末尾是点或空格的去掉以后会指到别的文件，照原样给它，宁可做不成。
#[cfg(any(windows, test))]
fn usual(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    let Some(rest) = text.strip_prefix(r"\\?\").filter(|rest| !rest.split('\\').any(|part| part.ends_with(['.', ' ']))) else { return path.into() };
    match rest.strip_prefix(r"UNC\") {
        Some(rest) => format!(r"\\{rest}").into(),
        None if rest.as_bytes().get(1) == Some(&b':') => rest.into(),
        None => path.into(),
    }
}
#[cfg(windows)]
fn shell(what: u32, from: &Path, to: Option<&Path>, more: u32) -> Result<bool> {
    use windows_sys::Win32::UI::Shell::{FOF_NOCONFIRMATION, FOF_NOCONFIRMMKDIR, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW, SHFileOperationW};
    from.symlink_metadata()?;
    let (from, to) = (wide(&usual(from)), to.map(|to| wide(&usual(to))));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_names_for_the_shell() {
        let usual = |path: &str| usual(Path::new(path)).to_string_lossy().into_owned();
        assert_eq!((usual(r"\\?\C:\图\a.txt"), usual(r"\\?\UNC\nas\a"), usual(r"D:\a")), (r"C:\图\a.txt".into(), r"\\nas\a".into(), r"D:\a".into()));
        // 去掉前缀就成了另一个文件
        for odd in [r"\\?\C:\a.", r"\\?\C:\b \c", r"\\?\Volume{1}\a"] {
            assert_eq!(usual(odd), odd);
        }
    }
    #[test]
    fn moving_never_covers() {
        let place = crate::Scratch::new("files-move");
        // `canonicalize` 在 Windows 上给的是 `\\?\` 开头的
        let base = place.0.canonicalize().unwrap();
        for name in ["a", "b"] {
            std::fs::write(base.join(name), name).unwrap();
        }
        assert!(move_to(&base.join("a"), &base.join("b")).is_err() && move_to(&base.join("没有"), &base.join("c")).is_err());
        std::fs::create_dir(base.join("d")).unwrap();
        move_to(&base.join("a"), &base.join("d/a")).unwrap();
        move_to(&base.join("d"), &base.join("e")).unwrap();
        assert_eq!((std::fs::read_to_string(base.join("e/a")).unwrap(), std::fs::read_to_string(base.join("b")).unwrap()), ("a".into(), "b".into()));
    }
}
