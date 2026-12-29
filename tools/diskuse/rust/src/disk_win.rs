//! Windows 上怎么读一个文件夹、磁盘还剩多少。没在真机上跑过。
use std::{fs, io, mem, os::windows::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}, io::AsRawHandle}, path::{Path, PathBuf}, ptr::null_mut};

use serde_json::{Value, json};
use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS, FILE_ATTRIBUTE_RECALL_ON_OPEN, GetDiskFreeSpaceExW, GetFileInformationByHandle};

use crate::Inside;

/// 界面说的 `/` 是整个磁盘。
pub fn root(path: &str) -> PathBuf {
    if path == "/" { format!("{}\\", std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into())).into() } else { path.into() }
}
pub fn leave_the_cloud_alone() {}
/// 有几个名字的文件给出编号。只看大文件，一个个打开太慢。
fn twin(path: &Path) -> Option<u64> {
    let file = fs::OpenOptions::new().access_mode(0).open(path).ok()?;
    // SAFETY: 文件开着；全是零的结构体合法
    let about = unsafe {
        let mut about: BY_HANDLE_FILE_INFORMATION = mem::zeroed();
        (GetFileInformationByHandle(file.as_raw_handle(), &mut about) != 0).then_some(about)
    }?;
    (about.nNumberOfLinks > 1).then_some(u64::from(about.nFileIndexHigh) << 32 | u64::from(about.nFileIndexLow))
}
pub struct Around;
impl Around {
    pub fn new(_: &Path) -> Self {
        Self
    }
    pub fn read(&self, path: &Path) -> Inside {
        let mut inside = Inside::default();
        let all = match fs::read_dir(path) {
            Ok(all) => all,
            Err(error) => {
                inside.blocked = error.kind() == io::ErrorKind::PermissionDenied;
                return inside;
            }
        };
        for one in all.flatten() {
            // 列文件夹时就给了，不用再问一次
            let Ok(about) = one.metadata() else { continue };
            let name = one.file_name().to_string_lossy().into_owned();
            let cloud = about.file_attributes() & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0;
            if about.is_dir() {
                // 还在云上的文件夹不碰，一读就会下载。指到别处的链接不算文件夹
                if about.file_attributes() & FILE_ATTRIBUTE_RECALL_ON_OPEN == 0 {
                    inside.folders.push(name);
                }
            } else {
                // shortcut: 压缩过的文件按原来的大小算；要准得一个个问 GetCompressedFileSizeW
                let size = if cloud { 0 } else { about.len() };
                let twin = if size >= 1_000_000 { twin(&one.path()) } else { None };
                inside.add(name, size, twin);
            }
        }
        inside
    }
}
pub fn space(path: &Path) -> Value {
    let place: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let (mut free, mut all) = (0, 0);
    // SAFETY: `place` 以零结尾，两个数字都是自己的
    unsafe { GetDiskFreeSpaceExW(place.as_ptr(), &mut free, &mut all, null_mut()) };
    json!({ "all": all, "free": free })
}
/// Windows 没有“完全磁盘访问权限”。
pub fn allow() {}
