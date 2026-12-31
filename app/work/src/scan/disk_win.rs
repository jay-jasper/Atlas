//! Windows 上怎么读一个文件夹、磁盘还剩多少、一个文件是什么样。没在真机上跑过。
use std::{ffi::OsStr, fs::{self, File, Metadata}, io, mem, os::windows::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}, io::AsRawHandle}, path::{Path, PathBuf}, ptr::null_mut};

use serde_json::{Value, json};
use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS, FILE_ATTRIBUTE_RECALL_ON_OPEN, GetDiskFreeSpaceExW, GetFileInformationByHandle};
use windows_sys::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN};

use super::find::About;

pub fn leave_the_cloud_alone() {}
/// 这条线让着别的程序，读盘也排在后面。
pub fn be_gentle() {
    // SAFETY: 说的是这个线程自己
    unsafe { SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN) };
}

/// 界面说的 `/` 是整个磁盘。
pub fn root(path: PathBuf) -> PathBuf {
    if path == Path::new("/") { format!("{}\\", std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into())).into() } else { path }
}
/// 不用 `canonicalize`：它给的 `\\?\` 开头的路径，回收站不认。
pub fn real(path: &Path) -> io::Result<PathBuf> {
    path.metadata()?;
    std::path::absolute(path)
}

fn details(path: &Path) -> Option<BY_HANDLE_FILE_INFORMATION> {
    let file = fs::OpenOptions::new().access_mode(0).open(path).ok()?;
    // SAFETY: 文件开着；全是零的结构体合法
    unsafe {
        let mut about: BY_HANDLE_FILE_INFORMATION = mem::zeroed();
        (GetFileInformationByHandle(file.as_raw_handle(), &mut about) != 0).then_some(about)
    }
}
fn number(about: &BY_HANDLE_FILE_INFORMATION) -> u64 {
    u64::from(about.nFileIndexHigh) << 32 | u64::from(about.nFileIndexLow)
}
/// 1601 年起、一格 100 纳秒的时间，换成 1970 年起的毫秒。
fn millis(time: u64) -> i64 {
    ((i128::from(time) - 116_444_736_000_000_000) / 10_000) as i64
}

/// 文件夹里的一样东西。
pub struct Item<'a> {
    pub name: &'a OsStr,
    pub folder: bool,
    pub disk: u64,
    /// 有几个名字指着它的，才有编号。只看大文件，一个个打开太慢。
    pub twin: Option<u64>,
    /// 上次修改，1970 年起的秒。
    pub changed: i64,
    pub device: u64,
    /// 还在云上的文件夹，不能进去。
    pub cloud: bool,
}
fn item<'a>(name: &'a OsStr, path: &Path, about: &Metadata) -> Item<'a> {
    // shortcut: 压缩过的文件按原来的大小算；要准得一个个问 GetCompressedFileSizeW
    let folder = about.is_dir();
    let disk = if folder || cloudy(about) { 0 } else { about.len() };
    let twin = if disk >= 1_000_000 { details(path).filter(|about| about.nNumberOfLinks > 1).map(|about| number(&about)) } else { None };
    Item { name, folder, disk, twin, device: 0, changed: millis(about.last_write_time()) / 1000, cloud: folder && about.file_attributes() & FILE_ATTRIBUTE_RECALL_ON_OPEN != 0 }
}
pub fn itself(path: &Path) -> Option<Item<'static>> {
    Some(item(OsStr::new(""), path, &path.symlink_metadata().ok()?))
}
pub fn each(path: &Path, mut look: impl FnMut(Item)) -> io::Result<()> {
    for one in fs::read_dir(path)?.flatten() {
        // 列文件夹时就给了，不用再问一次。指到别处的链接不算文件夹
        if let Ok(about) = one.metadata() {
            look(item(&one.file_name(), &one.path(), &about));
        }
    }
    Ok(())
}
pub struct Around;
impl Around {
    pub fn new(_: &Path) -> Self {
        Self
    }
    pub fn skips(&self, _: &Path, _: &Item) -> bool {
        false
    }
}
pub fn space(path: &Path) -> Value {
    let place: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let (mut free, mut all) = (0, 0);
    // SAFETY: `place` 以零结尾，两个数字都是自己的
    unsafe { GetDiskFreeSpaceExW(place.as_ptr(), &mut free, &mut all, null_mut()) };
    json!({ "all": all, "free": free })
}

// 下面是找重复和旧文件用的

/// 指到别的盘的链接本来就不走，不用认是哪块盘。
pub fn device(_: &Path) -> u64 {
    0
}
pub fn cloudy(about: &Metadata) -> bool {
    about.file_attributes() & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0
}
pub fn hidden(about: &Metadata) -> bool {
    about.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0
}
pub fn about(path: &Path) -> Option<About> {
    let about = path.symlink_metadata().ok().filter(Metadata::is_file)?;
    let time = about.last_write_time();
    let mut all = About { size: about.len(), disk: about.len(), device: 0, id: 0, names: 1, cloud: cloudy(&about), stamp: time.into(), changed: millis(time) };
    if !all.cloud {
        let more = details(path)?;
        (all.device, all.id, all.names) = (more.dwVolumeSerialNumber.into(), number(&more), more.nNumberOfLinks.into());
    }
    Some(all)
}
/// shortcut: ReFS 盘上几份能共用一块空间，这里当成各占各的；要准得问 FSCTL_GET_RETRIEVAL_POINTERS
pub fn own(_: &Path) -> Option<u64> {
    None
}
pub fn open(path: &Path) -> io::Result<File> {
    File::open(path)
}
/// Windows 记的“上次访问”平时是关着的，杀毒软件也会改它，不能当成打开过，就说不知道。
pub fn used(_: &Path) -> (Option<i64>, Option<i64>) {
    (None, None)
}
/// 从 Mac 拷来的应用和图库，里面也不碰。
pub fn package(path: &Path) -> bool {
    path.extension().is_some_and(|end| ["app", "photoslibrary", "fcpbundle", "imovielibrary", "logicx", "lrdata"].iter().any(|known| end.eq_ignore_ascii_case(known)))
}
/// 系统和应用放东西的地方。
pub fn private(path: &Path) -> bool {
    ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"].iter().filter_map(std::env::var_os).any(|place| path.as_os_str().eq_ignore_ascii_case(&place)) || path.file_name().is_some_and(|name| name.eq_ignore_ascii_case("AppData"))
}
/// 网盘在 Windows 上不放在应用的地方。
pub fn drive(_: &Path) -> bool {
    false
}
