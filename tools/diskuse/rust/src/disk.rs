//! Mac 上怎么读一个文件夹、磁盘还剩多少。
use std::{ffi::{CStr, CString}, io, mem::MaybeUninit, os::unix::{ffi::OsStrExt, fs::MetadataExt}, path::{Path, PathBuf}};

use objc2_foundation::{NSArray, NSNumber, NSString, NSURL, NSURLResourceKey, NSURLVolumeAvailableCapacityForImportantUsageKey, NSURLVolumeAvailableCapacityKey, NSURLVolumeTotalCapacityKey};
use serde_json::{Value, json};

use crate::Inside;

/// 还在云上的文件夹，一读就会下载。
const SF_DATALESS: u32 = 0x4000_0000;

pub fn root(path: &str) -> PathBuf {
    path.into()
}
/// 就算漏看了标记，也不让系统因为我们去下载。
pub fn leave_the_cloud_alone() {
    unsafe extern "C" {
        fn setiopolicy_np(kind: libc::c_int, scope: libc::c_int, policy: libc::c_int) -> libc::c_int;
    }
    const VFS_MATERIALIZE_DATALESS_FILES: libc::c_int = 3;
    const PROCESS: libc::c_int = 0;
    const OFF: libc::c_int = 1;
    // SAFETY: 只有三个数字
    unsafe { setiopolicy_np(VFS_MATERIALIZE_DATALESS_FILES, PROCESS, OFF) };
}
/// 扫整个磁盘，还是只扫一个文件夹。
pub struct Around {
    whole: bool,
    device: u64,
}
impl Around {
    pub fn new(root: &Path) -> Self {
        Self { whole: root == Path::new("/"), device: root.symlink_metadata().map_or(0, |about| about.dev()) }
    }
    fn skips(&self, path: &Path, name: &str, device: u64) -> bool {
        if self.whole {
            path == Path::new("/") && ["Volumes", "dev"].contains(&name) || path == Path::new("/System") && name == "Volumes"
        } else {
            device != self.device
        }
    }
    /// 不用标准库的：它看每个文件都要从头走一遍路径，慢。
    pub fn read(&self, path: &Path) -> Inside {
        let mut inside = Inside::default();
        let Ok(place) = CString::new(path.as_os_str().as_bytes()) else { return inside };
        // SAFETY: `place` 以零结尾
        let folder = unsafe { libc::opendir(place.as_ptr()) };
        if folder.is_null() {
            inside.blocked = matches!(io::Error::last_os_error().raw_os_error(), Some(libc::EPERM | libc::EACCES));
            return inside;
        }
        // SAFETY: `folder` 打开了，只有这个线程用；`item` 在下一次 `readdir` 以前有效
        unsafe {
            let number = libc::dirfd(folder);
            while let Some(item) = libc::readdir(folder).as_ref() {
                let name = CStr::from_ptr(item.d_name.as_ptr());
                if name == c"." || name == c".." {
                    continue;
                }
                let mut about = MaybeUninit::<libc::stat>::uninit();
                if libc::fstatat(number, name.as_ptr(), about.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) != 0 {
                    continue;
                }
                let about = about.assume_init();
                let name = name.to_string_lossy();
                if about.st_mode & libc::S_IFMT == libc::S_IFDIR {
                    if about.st_flags & SF_DATALESS == 0 && !self.skips(path, &name, about.st_dev as u64) {
                        inside.folders.push(name.into_owned());
                    }
                } else {
                    inside.add(name.into_owned(), about.st_blocks as u64 * 512, (about.st_nlink > 1).then_some(about.st_ino));
                }
            }
            libc::closedir(folder);
        }
        inside
    }
}
/// 和访达说的一样，可以腾出来的也算剩下的。
pub fn space(path: &Path) -> Value {
    // SAFETY: 系统里的常量
    let keys: [&NSURLResourceKey; 3] = unsafe { [NSURLVolumeTotalCapacityKey, NSURLVolumeAvailableCapacityForImportantUsageKey, NSURLVolumeAvailableCapacityKey] };
    let found = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy())).resourceValuesForKeys_error(&NSArray::from_slice(&keys)).ok();
    let [all, important, free] = keys.map(|key| found.as_ref().and_then(|found| found.objectForKey(key)?.downcast::<NSNumber>().ok()).map_or(0, |size| size.as_i64()));
    json!({ "all": all, "free": important.max(free) })
}
pub fn allow() {
    let _ = tool::run("/usr/bin/open", &["x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"]);
}
