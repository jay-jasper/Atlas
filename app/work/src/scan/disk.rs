//! Mac 上怎么读一个文件夹、磁盘还剩多少、一个文件是什么样。
use std::{
    ffi::{CStr, CString, OsStr},
    fs::{File, Metadata},
    io,
    mem::MaybeUninit,
    os::{fd::AsRawFd, macos::fs::MetadataExt as _, unix::{ffi::OsStrExt, fs::MetadataExt}},
    path::{Path, PathBuf},
};

use objc2_foundation::{NSArray, NSDate, NSNumber, NSString, NSURL, NSURLAddedToDirectoryDateKey, NSURLIsPackageKey, NSURLResourceKey, NSURLVolumeAvailableCapacityForImportantUsageKey, NSURLVolumeAvailableCapacityKey, NSURLVolumeTotalCapacityKey};
use serde_json::{Value, json};

use super::find::About;

/// 还在云上的，一读就会下载。
const SF_DATALESS: u32 = 0x4000_0000;

unsafe extern "C" {
    fn setiopolicy_np(kind: libc::c_int, scope: libc::c_int, policy: libc::c_int) -> libc::c_int;
    fn pthread_set_qos_class_self_np(class: libc::c_uint, less: libc::c_int) -> libc::c_int;
}
const THREAD: libc::c_int = 1;
/// 就算漏看了标记，也不让系统因为这条线去下载。
pub fn leave_the_cloud_alone() {
    // SAFETY: 只有数字；3 是 IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES，1 是不下载
    unsafe { setiopolicy_np(3, THREAD, 1) };
}
/// 这条线让着别的程序，读文件也不改“上次访问”。
pub fn be_gentle() {
    // SAFETY: 都只有数字；4 是 IOPOL_UTILITY，2 是访问时间，1 是不改，0x11 是 QOS_CLASS_UTILITY
    unsafe {
        setiopolicy_np(0, THREAD, 4);
        setiopolicy_np(2, THREAD, 1);
        pthread_set_qos_class_self_np(0x11, 0);
    }
}

pub fn root(path: PathBuf) -> PathBuf {
    path
}
pub fn real(path: &Path) -> io::Result<PathBuf> {
    path.canonicalize()
}

/// 文件夹里的一样东西。
pub struct Item<'a> {
    pub name: &'a OsStr,
    pub folder: bool,
    /// 真的占了多少。
    pub disk: u64,
    /// 有几个名字指着它的，才有编号。
    pub twin: Option<u64>,
    pub device: u64,
    /// 上次修改，1970 年起的秒。
    pub changed: i64,
    /// 还在云上的文件夹，不能进去。
    pub cloud: bool,
}
fn item(name: &OsStr, about: &libc::stat) -> Item<'static> {
    let folder = about.st_mode & libc::S_IFMT == libc::S_IFDIR;
    // SAFETY: 只在这一次回调里用，名字那时还在
    let name = unsafe { std::mem::transmute::<&OsStr, &'static OsStr>(name) };
    let device = about.st_dev as u64;
    Item {
        name, folder, device, disk: about.st_blocks as u64 * 512, changed: about.st_mtime,
        // 整个磁盘有好几个卷，编号可能撞上
        twin: (!folder && about.st_nlink > 1).then_some(about.st_ino ^ device << 48),
        cloud: folder && about.st_flags & SF_DATALESS != 0,
    }
}
/// 这个位置自己。
pub fn itself(path: &Path) -> Option<Item<'static>> {
    let place = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut about = MaybeUninit::<libc::stat>::uninit();
    // SAFETY: `place` 以零结尾；成功了 `about` 才写满
    unsafe { (libc::lstat(place.as_ptr(), about.as_mut_ptr()) == 0).then(|| item(OsStr::new(""), &about.assume_init())) }
}
/// 一样样看过去，不进里面一层。不用标准库的：它看每个文件都要从头走一遍路径，慢。
pub fn each(path: &Path, mut look: impl FnMut(Item)) -> io::Result<()> {
    let place = CString::new(path.as_os_str().as_bytes())?;
    // SAFETY: `place` 以零结尾
    let folder = unsafe { libc::opendir(place.as_ptr()) };
    if folder.is_null() {
        return Err(io::Error::last_os_error());
    }
    /// 中途出错也要关上。
    struct Open(*mut libc::DIR);
    impl Drop for Open {
        fn drop(&mut self) {
            // SAFETY: 打开了，只关这一次
            unsafe { libc::closedir(self.0) };
        }
    }
    let folder = Open(folder);
    // SAFETY: `folder` 只有这个线程用；`one` 在下一次 `readdir` 以前有效
    unsafe {
        let number = libc::dirfd(folder.0);
        while let Some(one) = libc::readdir(folder.0).as_ref() {
            let name = CStr::from_ptr(one.d_name.as_ptr());
            if name == c"." || name == c".." {
                continue;
            }
            let mut about = MaybeUninit::<libc::stat>::uninit();
            if libc::fstatat(number, name.as_ptr(), about.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) == 0 {
                look(item(OsStr::from_bytes(name.to_bytes()), &about.assume_init()));
            }
        }
    }
    Ok(())
}
/// 扫整个磁盘，还是只扫一个文件夹。
pub struct Around {
    whole: bool,
    device: u64,
}
impl Around {
    pub fn new(root: &Path) -> Self {
        Self { whole: root == Path::new("/"), device: device(root) }
    }
    pub fn skips(&self, path: &Path, one: &Item) -> bool {
        if self.whole {
            path == Path::new("/") && (one.name == "Volumes" || one.name == "dev") || path == Path::new("/System") && one.name == "Volumes"
        } else {
            one.device != self.device
        }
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

// 下面是找重复和旧文件用的

/// 问访达知道的一件事。
macro_rules! value {
    ($path:expr, $key:expr, $kind:ty) => {
        NSURL::fileURLWithPath(&NSString::from_str(&$path.to_string_lossy())).resourceValuesForKeys_error(&NSArray::from_slice(&[$key])).ok().and_then(|all| all.objectForKey($key)?.downcast::<$kind>().ok())
    };
}
pub fn device(path: &Path) -> u64 {
    path.symlink_metadata().map_or(0, |about| about.dev())
}
pub fn cloudy(about: &Metadata) -> bool {
    about.st_flags() & SF_DATALESS != 0
}
/// 在访达里看不见的。
pub fn hidden(about: &Metadata) -> bool {
    about.st_flags() & libc::UF_HIDDEN != 0
}
pub fn about(path: &Path) -> Option<About> {
    let about = path.symlink_metadata().ok().filter(Metadata::is_file)?;
    Some(About {
        size: about.len(), disk: about.blocks() * 512, device: about.dev(), id: about.ino(), names: about.nlink(), cloud: cloudy(&about),
        stamp: i128::from(about.mtime()) * 1_000_000_000 + i128::from(about.mtime_nsec()), changed: about.mtime() * 1000,
    })
}
/// 只有它自己在用的空间：APFS 克隆出来的几份共用一块，移走一份腾不出那一块。磁盘不支持就是空的。
pub fn own(path: &Path) -> Option<u64> {
    let place = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut asked = libc::attrlist { bitmapcount: libc::ATTR_BIT_MAP_COUNT, reserved: 0, commonattr: libc::ATTR_CMN_RETURNED_ATTRS, volattr: 0, dirattr: 0, fileattr: 0, forkattr: libc::ATTR_CMNEXT_PRIVATESIZE };
    // 总长 4，实际给了哪几样 20，然后是大小 8，不对齐
    let mut answer = [0u8; 32];
    // SAFETY: 路径以零结尾，回答写不出 `answer`
    let failed = unsafe { libc::getattrlist(place.as_ptr(), (&raw mut asked).cast(), answer.as_mut_ptr().cast(), answer.len(), libc::FSOPT_ATTR_CMN_EXTENDED | libc::FSOPT_NOFOLLOW) } != 0;
    let word = |at: usize| u32::from_ne_bytes(answer[at..at + 4].try_into().unwrap());
    (!failed && word(20) & libc::ATTR_CMNEXT_PRIVATESIZE != 0).then(|| u64::from_ne_bytes(answer[24..32].try_into().unwrap()))
}
/// 不留在系统的缓存里，不然比一遍大文件，别的应用要重新读盘。
pub fn open(path: &Path) -> io::Result<File> {
    let file = File::open(path)?;
    // SAFETY: 文件开着
    unsafe { libc::fcntl(file.as_raw_fd(), libc::F_NOCACHE, 1) };
    Ok(file)
}
const OPENED: &CStr = c"com.apple.lastuseddate#PS";
/// 上次打开、放进这个文件夹的时间，毫秒。系统没记的是空的。
pub fn used(path: &Path) -> (Option<i64>, Option<i64>) {
    let opened = CString::new(path.as_os_str().as_bytes()).ok().and_then(|place| {
        let mut when = [0i64; 2];
        // SAFETY: 两个字都以零结尾，最多写满 `when`
        let size = unsafe { libc::getxattr(place.as_ptr(), OPENED.as_ptr(), when.as_mut_ptr().cast(), size_of::<[i64; 2]>(), 0, libc::XATTR_NOFOLLOW) };
        (size == 16 && when[0] > 0).then(|| when[0] * 1000)
    });
    // SAFETY: 系统里的常量
    let key = unsafe { NSURLAddedToDirectoryDateKey };
    let added = value!(path, key, NSDate).map(|date| (date.timeIntervalSince1970() * 1000.0) as i64);
    (opened, added)
}
#[cfg(test)]
pub fn mark_opened(path: &Path, seconds: i64) {
    let place = CString::new(path.as_os_str().as_bytes()).unwrap();
    // SAFETY: 两个字都以零结尾
    assert_eq!(unsafe { libc::setxattr(place.as_ptr(), OPENED.as_ptr(), [seconds, 0].as_ptr().cast(), 16, 0, 0) }, 0);
}
/// 看着是一个文件、其实是文件夹的：应用、照片图库、剪辑项目。里面少一个就坏了。
pub fn package(path: &Path) -> bool {
    const KNOWN: [&str; 12] = ["app", "photoslibrary", "photolibrary", "aplibrary", "musiclibrary", "tvlibrary", "imovielibrary", "fcpbundle", "logicx", "band", "sparsebundle", "xcodeproj"];
    let Some(end) = path.extension() else { return false };
    // SAFETY: 系统里的常量
    let key = unsafe { NSURLIsPackageKey };
    KNOWN.contains(&end.to_string_lossy().to_lowercase().as_str()) || value!(path, key, NSNumber).is_some_and(|yes| yes.as_bool())
}
/// 系统和应用放东西的地方。
pub fn private(path: &Path) -> bool {
    const PLACES: [&str; 11] = ["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/opt", "/etc", "/dev", "/cores", "/private/etc"];
    PLACES.iter().any(|place| path == Path::new(place)) || path.ends_with("Library") && path.parent().is_some_and(|home| home.parent() == Some(Path::new("/Users")) || std::env::home_dir().as_deref() == Some(home))
}
/// iCloud 云盘和各家网盘放在“资源库”里，但里面是用户自己的文件。
pub fn drive(path: &Path) -> bool {
    path.ancestors().any(|up| ["Mobile Documents", "CloudStorage"].iter().any(|name| up.ends_with(Path::new("Library").join(name))))
}
