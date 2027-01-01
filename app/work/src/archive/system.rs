//! 系统自带的 libarchive：Mac 上是 `libarchive.dylib`，Windows 10 起是 `archiveint.dll`。没有头文件，用到的函数在这里声明。
//!
//! 读写都走回调，路径不经过它，Windows 上有中文也不会坏。

use std::{
    ffi::{CStr, CString, c_char, c_int, c_long, c_void},
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    path::PathBuf,
    ptr::{null, null_mut},
};

use crate::Trouble;

type Result<T> = std::result::Result<T, Trouble>;

#[repr(C)]
pub struct Archive([u8; 0]);
#[repr(C)]
pub struct Entry([u8; 0]);
type Opened = extern "C" fn(*mut Archive, *mut c_void) -> c_int;
type Reading = extern "C" fn(*mut Archive, *mut c_void, *mut *const c_void) -> isize;
type Seeking = extern "C" fn(*mut Archive, *mut c_void, i64, c_int) -> i64;
type Skipping = extern "C" fn(*mut Archive, *mut c_void, i64) -> i64;
type Writing = extern "C" fn(*mut Archive, *mut c_void, *const c_void, usize) -> isize;
/// Windows 的 `time_t` 是 64 位，`long` 是 32 位；Mac 都是 64 位。
type Seconds = i64;
/// Windows 的 `mode_t` 是 `unsigned short`，和 Mac 一样宽。
type Mode = u16;

#[cfg_attr(windows, link(name = "archiveint", kind = "raw-dylib"))]
#[cfg_attr(not(windows), link(name = "archive"))]
unsafe extern "C" {
    fn archive_read_new() -> *mut Archive;
    fn archive_read_free(archive: *mut Archive) -> c_int;
    fn archive_read_support_filter_all(archive: *mut Archive) -> c_int;
    fn archive_read_support_format_all(archive: *mut Archive) -> c_int;
    fn archive_read_support_format_raw(archive: *mut Archive) -> c_int;
    fn archive_filter_count(archive: *mut Archive) -> c_int;
    fn archive_format(archive: *mut Archive) -> c_int;
    fn archive_read_add_passphrase(archive: *mut Archive, password: *const c_char) -> c_int;
    fn archive_read_set_read_callback(archive: *mut Archive, read: Reading) -> c_int;
    fn archive_read_set_seek_callback(archive: *mut Archive, seek: Seeking) -> c_int;
    fn archive_read_set_skip_callback(archive: *mut Archive, skip: Skipping) -> c_int;
    fn archive_read_set_callback_data(archive: *mut Archive, data: *mut c_void) -> c_int;
    fn archive_read_open1(archive: *mut Archive) -> c_int;
    fn archive_read_next_header(archive: *mut Archive, entry: *mut *mut Entry) -> c_int;
    fn archive_read_data_block(archive: *mut Archive, block: *mut *const c_void, length: *mut usize, offset: *mut i64) -> c_int;
    fn archive_error_string(archive: *mut Archive) -> *const c_char;
    fn archive_write_new() -> *mut Archive;
    fn archive_write_free(archive: *mut Archive) -> c_int;
    fn archive_write_close(archive: *mut Archive) -> c_int;
    fn archive_write_set_format_by_name(archive: *mut Archive, name: *const c_char) -> c_int;
    fn archive_write_add_filter_gzip(archive: *mut Archive) -> c_int;
    fn archive_write_set_options(archive: *mut Archive, options: *const c_char) -> c_int;
    fn archive_write_set_passphrase(archive: *mut Archive, password: *const c_char) -> c_int;
    fn archive_write_set_bytes_in_last_block(archive: *mut Archive, bytes: c_int) -> c_int;
    fn archive_write_open(archive: *mut Archive, data: *mut c_void, open: Option<Opened>, write: Writing, close: Option<Opened>) -> c_int;
    fn archive_write_header(archive: *mut Archive, entry: *mut Entry) -> c_int;
    fn archive_write_data(archive: *mut Archive, data: *const c_void, length: usize) -> isize;
    fn archive_entry_new() -> *mut Entry;
    fn archive_entry_free(entry: *mut Entry);
    fn archive_entry_pathname(entry: *mut Entry) -> *const c_char;
    fn archive_entry_pathname_utf8(entry: *mut Entry) -> *const c_char;
    fn archive_entry_update_pathname_utf8(entry: *mut Entry, name: *const c_char) -> c_int;
    fn archive_entry_hardlink(entry: *mut Entry) -> *const c_char;
    fn archive_entry_symlink(entry: *mut Entry) -> *const c_char;
    fn archive_entry_symlink_utf8(entry: *mut Entry) -> *const c_char;
    fn archive_entry_update_symlink_utf8(entry: *mut Entry, to: *const c_char) -> c_int;
    fn archive_entry_size(entry: *mut Entry) -> i64;
    fn archive_entry_set_size(entry: *mut Entry, size: i64);
    fn archive_entry_mode(entry: *mut Entry) -> Mode;
    fn archive_entry_filetype(entry: *mut Entry) -> Mode;
    fn archive_entry_set_filetype(entry: *mut Entry, kind: u32);
    fn archive_entry_set_perm(entry: *mut Entry, mode: Mode);
    fn archive_entry_mtime(entry: *mut Entry) -> Seconds;
    fn archive_entry_set_mtime(entry: *mut Entry, seconds: Seconds, nanoseconds: c_long);
    fn archive_entry_is_encrypted(entry: *mut Entry) -> c_int;
}
const OK: c_int = 0;
const END: c_int = 1;
const WARN: c_int = -20;
const FATAL: c_int = -30;
/// 文件清单，不是压缩包：随便一段文字都会被认成它。
const MTREE: c_int = 0x80000;

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    File,
    Folder,
    Link,
    Other,
}
const KINDS: [(Kind, u16); 3] = [(Kind::File, 0o100_000), (Kind::Folder, 0o040_000), (Kind::Link, 0o120_000)];

fn text(at: *const c_char) -> Option<Vec<u8>> {
    // SAFETY: libarchive 给的要么是空，要么是以 0 结尾的字符串；马上抄走
    (!at.is_null()).then(|| unsafe { CStr::from_ptr(at) }.to_bytes().to_vec())
}
fn c(text: &str) -> Result<CString> {
    CString::new(text).map_err(|_| Trouble("failed:badLetter".into()))
}
fn explain(archive: *mut Archive) -> Trouble {
    // SAFETY: archive 还没释放
    let why = String::from_utf8_lossy(&text(unsafe { archive_error_string(archive) }).unwrap_or_default()).into_owned();
    let low = why.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| low.contains(word));
    Trouble(if has(&["passphrase", "password"]) {
        "failed:password".into()
    } else if has(&["encrypt"]) {
        "failed:archiveLocked".into()
    } else if has(&["truncated", "damaged", "crc", "checksum"]) {
        format!("failed:archiveDamaged {why}")
    } else {
        format!("failed:archiveOther {why}")
    })
}

/// 几个分卷接成一个文件来读。
struct Volumes {
    files: Vec<(File, u64)>,
    at: u64,
    whole: u64,
    part: Vec<u8>,
}
impl Volumes {
    fn read(&mut self) -> std::io::Result<usize> {
        let mut start = 0;
        for (file, size) in &mut self.files {
            if self.at < start + *size {
                file.seek(SeekFrom::Start(self.at - start))?;
                let count = file.read(&mut self.part)?;
                self.at += count as u64;
                return Ok(count);
            }
            start += *size;
        }
        Ok(0)
    }
}
extern "C" fn on_read(_: *mut Archive, data: *mut c_void, part: *mut *const c_void) -> isize {
    // SAFETY: data 是 Reader 里那个 Volumes，读完之前一直在，也没有别人用
    let from = unsafe { &mut *data.cast::<Volumes>() };
    match from.read() {
        Ok(count) => {
            // SAFETY: part 是 libarchive 给的出口
            unsafe { *part = from.part.as_ptr().cast() };
            count as isize
        }
        Err(_) => FATAL as isize,
    }
}
extern "C" fn on_seek(_: *mut Archive, data: *mut c_void, offset: i64, whence: c_int) -> i64 {
    // SAFETY: 同上
    let from = unsafe { &mut *data.cast::<Volumes>() };
    let start = [0, from.at, from.whole].get(whence as usize).copied().unwrap_or(0);
    let Some(at) = start.checked_add_signed(offset).filter(|at| *at <= from.whole) else { return i64::from(FATAL) };
    from.at = at;
    at as i64
}
extern "C" fn on_skip(_: *mut Archive, data: *mut c_void, count: i64) -> i64 {
    // SAFETY: 同上
    let from = unsafe { &mut *data.cast::<Volumes>() };
    let count = (count.max(0) as u64).min(from.whole - from.at);
    from.at += count;
    count as i64
}

pub struct Reader {
    archive: *mut Archive,
    /// 里面不是打的包，只是压过的一个文件：名字、大小、时间都要自己给。
    pub alone: Option<Alone>,
    // 先释放 archive 再放掉它，见 Drop
    volumes: Box<Volumes>,
}
/// 单独压过的一个文件，例如 `报告.csv.gz`。
#[derive(Clone)]
pub struct Alone {
    pub name: String,
    /// 不知道是 -1。
    pub size: i64,
    pub time: i64,
}
impl Drop for Reader {
    fn drop(&mut self) {
        // SAFETY: 只有这里释放
        unsafe { archive_read_free(self.archive) };
    }
}
/// 正在读的那一项。读下一项之前有效。
pub struct Item<'a> {
    reader: &'a Reader,
    entry: *mut Entry,
}
impl Reader {
    pub fn open(files: &[PathBuf], password: &str) -> Result<Self> {
        Self::start(files, password, None)
    }
    /// 当作单独压过的一个文件来读。没压过的不算，随便一个文件改个名字蒙混不过去。
    pub fn open_alone(file: PathBuf, alone: Alone) -> Result<Self> {
        let reader = Self::start(&[file], "", Some(alone))?;
        // SAFETY: archive 有效；最里面一层总是“没压过”，所以压过的至少两层
        if unsafe { archive_filter_count(reader.archive) } < 2 {
            return Err(Trouble("failed:notArchive".into()));
        }
        Ok(reader)
    }
    fn start(files: &[PathBuf], password: &str, alone: Option<Alone>) -> Result<Self> {
        let files = files.iter().map(|path| File::open(path).and_then(|file| file.metadata().map(|about| (file, about.len())))).collect::<std::io::Result<Vec<_>>>()?;
        let whole = files.iter().map(|file| file.1).sum();
        let mut volumes = Box::new(Volumes { files, at: 0, whole, part: vec![0; 1 << 16] });
        let password = c(password)?;
        // SAFETY: volumes 在堆上，地址不变，活得比 archive 久；回调的写法和 libarchive 要的一样
        unsafe {
            let archive = archive_read_new();
            archive_read_support_filter_all(archive);
            if alone.is_some() { archive_read_support_format_raw(archive) } else { archive_read_support_format_all(archive) };
            if !password.is_empty() {
                archive_read_add_passphrase(archive, password.as_ptr());
            }
            archive_read_set_read_callback(archive, on_read);
            archive_read_set_seek_callback(archive, on_seek);
            archive_read_set_skip_callback(archive, on_skip);
            archive_read_set_callback_data(archive, (&raw mut *volumes).cast());
            let reader = Self { archive, alone, volumes };
            if archive_read_open1(archive) != OK {
                return Err(Trouble("failed:notArchive".into()));
            }
            Ok(reader)
        }
    }
    pub fn next(&mut self) -> Result<Option<Item<'_>>> {
        let mut entry = null_mut();
        // SAFETY: archive 有效，entry 归它管
        match unsafe { archive_read_next_header(self.archive, &raw mut entry) } {
            END => Ok(None),
            // SAFETY: 同上
            OK | WARN if unsafe { archive_format(self.archive) } & 0xff_0000 == MTREE => Err(Trouble("failed:notArchive".into())),
            OK | WARN => Ok(Some(Item { reader: self, entry })),
            _ => Err(explain(self.archive)),
        }
    }
}
// SAFETY（下面几个）：entry 在读下一项之前有效，Item 借着 Reader，读不了下一项
impl Item<'_> {
    pub fn raw(&self) -> Vec<u8> {
        if let Some(alone) = &self.reader.alone {
            return alone.name.clone().into_bytes();
        }
        text(unsafe { archive_entry_pathname(self.entry) }).unwrap_or_default()
    }
    pub fn unicode(&self) -> Option<String> {
        if let Some(alone) = &self.reader.alone {
            return Some(alone.name.clone());
        }
        String::from_utf8(text(unsafe { archive_entry_pathname_utf8(self.entry) })?).ok()
    }
    pub fn size(&self) -> i64 {
        self.reader.alone.as_ref().map_or_else(|| unsafe { archive_entry_size(self.entry) }, |alone| alone.size)
    }
    pub fn kind(&self) -> Kind {
        let kind = unsafe { archive_entry_filetype(self.entry) };
        KINDS.iter().find(|one| one.1 == kind).map_or(Kind::Other, |one| one.0)
    }
    pub fn mode(&self) -> u16 {
        unsafe { archive_entry_mode(self.entry) }
    }
    pub fn time(&self) -> i64 {
        self.reader.alone.as_ref().map_or_else(|| unsafe { archive_entry_mtime(self.entry) }, |alone| alone.time)
    }
    pub fn locked(&self) -> bool {
        unsafe { archive_entry_is_encrypted(self.entry) == 1 }
    }
    pub fn hard_link(&self) -> bool {
        unsafe { !archive_entry_hardlink(self.entry).is_null() }
    }
    pub fn link(&self) -> Option<String> {
        let to = text(unsafe { archive_entry_symlink_utf8(self.entry) }).or_else(|| text(unsafe { archive_entry_symlink(self.entry) }))?;
        Some(String::from_utf8_lossy(&to).into_owned())
    }
    /// 内容写进文件。中间没写到的地方是空洞，填零。每写一块以前问一次 `step`：压缩包读到第几个字节，这个文件要写到多长。
    pub fn copy(&self, to: &mut File, step: &mut dyn FnMut(u64, u64) -> Result<()>) -> Result<()> {
        let (mut block, mut length, mut offset, mut end) = (null(), 0, 0, 0);
        loop {
            match unsafe { archive_read_data_block(self.reader.archive, &raw mut block, &raw mut length, &raw mut offset) } {
                END => break,
                OK | WARN => {}
                _ => return Err(explain(self.reader.archive)),
            }
            // 包里写的大小不一定是真的，真的写到多长以这里为准
            end = (offset.max(0) as u64).saturating_add(length as u64);
            step(self.reader.volumes.at, end)?;
            if length > 0 {
                to.seek(SeekFrom::Start(offset as u64))?;
                // SAFETY: 这一块在读下一块之前有效
                to.write_all(unsafe { std::slice::from_raw_parts(block.cast(), length) })?;
            }
        }
        // 文件末尾是空洞的，长度要补齐
        if end > to.metadata()?.len() {
            to.set_len(end)?;
        }
        Ok(())
    }
}

extern "C" fn on_write(_: *mut Archive, data: *mut c_void, from: *const c_void, length: usize) -> isize {
    // SAFETY: data 是 Writer 里那个 File；from 有 length 这么长
    let (file, part) = unsafe { (&mut *data.cast::<File>(), std::slice::from_raw_parts(from.cast::<u8>(), length)) };
    file.write_all(part).map_or(FATAL as isize, |()| length as isize)
}
pub struct Writer {
    archive: *mut Archive,
    file: Box<File>,
}
impl Drop for Writer {
    fn drop(&mut self) {
        // SAFETY: 只有这里释放；没写完也会再调一次 on_write，这时 file 还在
        unsafe { archive_write_free(self.archive) };
    }
}
/// 要装进去的一项。
pub struct Put<'a> {
    pub name: &'a str,
    pub kind: Kind,
    pub mode: u16,
    pub time: i64,
    pub size: u64,
    pub link: &'a str,
}
impl Writer {
    pub fn create(file: File, kind: &str, password: &str) -> Result<Self> {
        let password = c(password)?;
        // SAFETY: file 在堆上，地址不变，活得比 archive 久
        unsafe {
            let mut writer = Self { archive: archive_write_new(), file: Box::new(file) };
            let archive = writer.archive;
            let good = |code: c_int| if code == OK { Ok(()) } else { Err(explain(archive)) };
            good(archive_write_set_format_by_name(writer.archive, match kind { "tar.gz" => c"pax", "7z" => c"7zip", _ => c"zip" }.as_ptr()))?;
            match kind {
                "tar.gz" => good(archive_write_add_filter_gzip(writer.archive))?,
                // Windows 上名字本来就按 UTF-8 给，它不认这个选项也没关系
                "zip" => { archive_write_set_options(writer.archive, c"zip:hdrcharset=UTF-8".as_ptr()); }
                _ => {}
            }
            if !password.is_empty() && (kind != "zip" || archive_write_set_options(writer.archive, c"zip:encryption=aes256".as_ptr()) != OK || archive_write_set_passphrase(writer.archive, password.as_ptr()) != OK) {
                return Err(Trouble("failed:zipOnly".into()));
            }
            archive_write_set_bytes_in_last_block(writer.archive, 1);
            if archive_write_open(writer.archive, (&raw mut *writer.file).cast(), None, on_write, None) != OK {
                return Err(explain(writer.archive));
            }
            Ok(writer)
        }
    }
    pub fn put(&mut self, one: &Put) -> Result<()> {
        let (name, link) = (c(one.name)?, c(one.link)?);
        // SAFETY: entry 在这里建、在这里放
        let code = unsafe {
            let entry = archive_entry_new();
            archive_entry_update_pathname_utf8(entry, name.as_ptr());
            archive_entry_set_filetype(entry, u32::from(KINDS.iter().find(|kind| kind.0 == one.kind).map_or(0, |kind| kind.1)));
            archive_entry_set_perm(entry, one.mode);
            archive_entry_set_mtime(entry, one.time, 0);
            if one.kind == Kind::Link {
                archive_entry_update_symlink_utf8(entry, link.as_ptr());
            }
            archive_entry_set_size(entry, one.size as i64);
            let code = archive_write_header(self.archive, entry);
            archive_entry_free(entry);
            code
        };
        if code < WARN { Err(explain(self.archive)) } else { Ok(()) }
    }
    pub fn write(&mut self, part: &[u8]) -> Result<()> {
        // SAFETY: part 活到调用结束
        if unsafe { archive_write_data(self.archive, part.as_ptr().cast(), part.len()) } < 0 { Err(explain(self.archive)) } else { Ok(()) }
    }
    pub fn finish(self) -> Result<()> {
        // SAFETY: archive 还没释放
        if unsafe { archive_write_close(self.archive) } == OK { Ok(()) } else { Err(explain(self.archive)) }
    }
}
