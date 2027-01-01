//! 压缩包：看里面、解开、打包。读写用系统自带的 libarchive；它读的是别人给的文件，所以另开一个自己来做，见 `apart.rs`。
//! 密码只从标准输入来，不进报错。

mod names;
mod system;

use std::{
    collections::HashSet,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use encoding_rs::Encoding;
use serde_json::{Value, json};
use system::{Alone, Item, Kind, Put, Reader, Writer};
use tool::name_of;
use unicode_normalization::UnicodeNormalization;

use crate::{Done, Trouble, Work, apart::draft, place::Roots};

type Result<T> = std::result::Result<T, Trouble>;

/// 列表最多给工具这么多项，再多界面也看不过来。
const LISTED: usize = 100_000;
/// 比压缩包大这么多倍、又超过这么大，就当是故意做来塞满磁盘的。
const TIMES: u64 = 1000;
const LARGE: u64 = 4_000_000_000;
/// 解出来最多几项。
const MOST: usize = 1_000_000;
/// 包里没写多大的，解的时候给磁盘留这么多。
const SPARE: u64 = 500_000_000;

pub fn run(name: &str, data: &Value, work: &Work) -> Done {
    let roots = Roots::of(data);
    let at = |name: &str| roots.whole(data[name].as_str().unwrap_or_default());
    let password = data["password"].as_str().unwrap_or_default();
    let mut said = Instant::now();
    let mut step = |part: f64| if said.elapsed() > Duration::from_millis(100) {
        said = Instant::now();
        work.progress(json!(part.clamp(0.0, 1.0)));
    };
    match name {
        "archive.list" => {
            let (list, _) = entries(&at("path")?)?;
            let shown: Vec<_> = list.iter().filter(|one| !names::junk(&one.name)).collect();
            Ok(json!({
                "count": shown.len(), "size": shown.iter().map(|one| one.size.max(0)).sum::<i64>(),
                "entries": shown.iter().take(LISTED).map(|one| json!({ "name": one.name, "size": one.size, "folder": one.folder, "locked": one.locked, "time": one.time })).collect::<Vec<_>>(),
            }))
        }
        "archive.unpack" => {
            let path = at("path")?;
            let folder = if data["into"].is_string() { at("into")? } else { at("beside")?.parent().unwrap_or(Path::new("/")).to_owned() };
            let only: HashSet<&str> = data["only"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            Ok(json!({ "path": unpack(&path, &folder, password, &only, &mut step)? }))
        }
        "archive.pack" => {
            let files = data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|path| roots.whole(path)).collect::<Result<Vec<_>>>()?;
            let folder = at("beside")?.parent().unwrap_or(Path::new("/")).to_owned();
            let made = pack(&files, &folder, data["kind"].as_str().unwrap_or("zip"), password, &mut step)?;
            Ok(json!({ "path": made, "size": fs::metadata(&made)?.len() }))
        }
        _ => Err(Trouble("unsupported:".into())),
    }
}

struct Packed {
    name: String,
    size: i64,
    folder: bool,
    locked: bool,
    time: i64,
}
fn raw(item: &Item) -> Vec<u8> {
    let raw = item.raw();
    if raw.is_empty() { item.unicode().unwrap_or_default().into_bytes() } else { raw }
}
/// 打开。`.gz` 这几种可能是包，也可能只是压过的一个文件，先当包看，看不懂再当一个文件。
fn begin(path: &Path, password: &str) -> Result<Reader> {
    let (name, files) = (name_of(path), names::volumes(path));
    let Some(inner) = names::alone(&name) else { return Reader::open(&files, password) };
    if Reader::open(&files, password).and_then(|mut bag| Ok(bag.next()?.is_some())) == Ok(true) {
        return Reader::open(&files, password);
    }
    let about = fs::metadata(path)?;
    let time = about.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0, |at| at.as_secs() as i64);
    let size = if name.to_lowercase().ends_with(".gz") { told_size(path).unwrap_or(-1) } else { -1 };
    Reader::open_alone(path.into(), Alone { name: inner.into(), size, time })
}
/// `.gz` 最后四个字节写着原来多大。只用来给人看，解的时候看真的写了多少。
fn told_size(path: &Path) -> std::io::Result<i64> {
    use std::io::{Seek, SeekFrom};
    let (mut file, mut end) = (File::open(path)?, [0; 4]);
    file.seek(SeekFrom::End(-4))?;
    file.read_exact(&mut end)?;
    Ok(i64::from(u32::from_le_bytes(end)))
}
fn entries(path: &Path) -> Result<(Vec<Packed>, &'static Encoding)> {
    let (mut reader, mut found) = (begin(path, "")?, vec![]);
    while found.len() < 200_000 && let Some(item) = reader.next()? {
        found.push((raw(&item), item.unicode(), Packed { name: String::new(), size: item.size(), folder: item.kind() == Kind::Folder, locked: item.locked(), time: item.time() }));
    }
    let kind = names::encoding(&found.iter().map(|one| one.0.as_slice()).collect::<Vec<_>>());
    Ok((found.into_iter().map(|(raw, unicode, one)| Packed { name: names::read(&raw, unicode, kind), ..one }).collect(), kind))
}
fn set_time(path: &Path, seconds: i64) {
    let Some(at) = u64::try_from(seconds).ok().filter(|at| *at > 0).and_then(|at| UNIX_EPOCH.checked_add(Duration::from_secs(at))) else { return };
    // 时间没写上不算没解开
    let _ = File::options().read(true).write(!path.is_dir()).open(path).and_then(|file| file.set_modified(at));
}
fn set_mode(file: &File, mode: u16) -> Result<()> {
    #[cfg(unix)]
    file.set_permissions(std::os::unix::fs::PermissionsExt::from_mode(0o644 | u32::from(mode) & 0o111))?;
    #[cfg(windows)]
    let _ = (file, mode);
    Ok(())
}
fn link(to: &str, at: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    return std::os::unix::fs::symlink(to, at);
    // Windows 上建快捷方式要开发者模式，建不了就跳过
    #[cfg(windows)]
    return std::os::windows::fs::symlink_file(to, at);
}

/// 换成正式的名字。有同名的加编号；就算同一刻有别人也写了这个名字，也不盖掉。
fn keep(draft: &Path, wanted: &Path) -> Result<PathBuf> {
    loop {
        let to = tool::fresh(wanted);
        match rename(draft, &to) {
            Ok(()) => return Ok(to),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
    }
}
#[cfg(target_os = "macos")]
fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let c = |path: &Path| CString::new(path.as_os_str().as_bytes());
    let (old, new) = (c(from)?, c(to)?);
    // SAFETY: 两个路径都以 0 结尾，活到调用结束
    if unsafe { libc::renamex_np(old.as_ptr(), new.as_ptr(), libc::RENAME_EXCL) } == 0 {
        return Ok(());
    }
    let error = std::io::Error::last_os_error();
    // U 盘和网络盘不认“不许盖掉”，刚看过没有同名的，直接改
    if matches!(error.raw_os_error(), Some(libc::ENOTSUP | libc::EINVAL)) { fs::rename(from, to) } else { Err(error) }
}
#[cfg(not(target_os = "macos"))]
fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::rename(from, to)
}

/// 解出来的大小有没有不对劲。包里写的大小可以造假，所以边解边看真的写了多少。
struct Watch {
    packed: u64,
    /// 包里说一共多大。
    told: u64,
    free: Option<u64>,
}
impl Watch {
    fn look(&self, wrote: u64, count: usize) -> Result<()> {
        if count > MOST || wrote > LARGE && wrote / TIMES > self.packed {
            return Err(Trouble("limit:bomb".into()));
        }
        if wrote > self.told && self.free.is_some_and(|free| wrote.saturating_add(SPARE) > free) {
            return Err(Trouble("limit:disk".into()));
        }
        Ok(())
    }
}
/// `place` 到 `at` 中间的每一层都是真的文件夹，没有替身：顺着替身建文件夹，就建到外面去了。
fn plain(place: &Path, at: &Path) -> bool {
    let Some(rest) = at.parent().and_then(|parent| parent.strip_prefix(place).ok()) else { return false };
    let mut now = place.to_owned();
    rest.components().all(|part| {
        now.push(part);
        now.symlink_metadata().map_or(true, |about| about.is_dir())
    })
}
/// 解到 `folder` 里。`only` 是只要哪几个，空的就全要；选了文件夹，里面的都要。返回解到了哪。
fn unpack(path: &Path, folder: &Path, password: &str, only: &HashSet<&str>, step: &mut dyn FnMut(f64)) -> Result<PathBuf> {
    let (list, kind) = entries(path)?;
    let wanted = |name: &str| !names::junk(name) && (only.is_empty() || only.contains(name) || only.iter().any(|one| one.ends_with('/') && name.starts_with(one)));
    let need = list.iter().filter(|one| wanted(&one.name)).fold(0u64, |sum, one| sum.saturating_add(one.size.max(0) as u64));
    let files = names::volumes(path);
    let packed: u64 = files.iter().filter_map(|file| fs::metadata(file).ok()).map(|about| about.len()).sum();
    let watch = Watch { packed, told: need, free: free_space(folder) };
    watch.look(need, list.len())?;
    if watch.free.is_some_and(|free| need >= free) {
        return Err(Trouble(format!("limit:room {need}")));
    }
    if password.is_empty() && list.iter().any(|one| one.locked && wanted(&one.name)) {
        return Err(Trouble("failed:password".into()));
    }
    let place = draft(&folder.join("x"));
    fs::create_dir(&place)?;
    let mut reader = begin(path, password)?;
    let (mut count, mut wrote, mut links, mut folders) = (0, 0u64, vec![], vec![]);
    while let Some(item) = reader.next()? {
        let name = names::read(&raw(&item), item.unicode(), kind);
        // 硬链接指向包里的别的文件，单独取没有意义，也可能指到外面
        let Some(to) = names::inside(&name, cfg!(windows)).filter(|_| wanted(&name) && !item.hard_link()).map(|to| place.join(to)) else { continue };
        match item.kind() {
            Kind::Folder => {
                fs::create_dir_all(&to)?;
                folders.push((to, item.time()));
            }
            Kind::File => {
                if let Some(parent) = to.parent() {
                    fs::create_dir_all(parent)?;
                }
                let (mut file, mut length) = (File::create(&to)?, 0);
                item.copy(&mut file, &mut |at, end| {
                    length = end;
                    step(at as f64 / packed.max(1) as f64);
                    watch.look(wrote.saturating_add(end), count)
                })?;
                wrote = wrote.saturating_add(length);
                set_mode(&file, item.mode())?;
                drop(file);
                set_time(&to, item.time());
            }
            // 替身最后才建：先建的话，后面的文件会顺着它写到外面去
            Kind::Link => links.extend(item.link().map(|target| (to, target))),
            Kind::Other => continue,
        }
        count += 1;
        watch.look(wrote, count)?;
    }
    for (at, target) in links {
        if plain(&place, &at) && at.parent().is_some_and(|parent| fs::create_dir_all(parent).is_ok()) {
            _ = link(&target, &at);
        }
    }
    if count == 0 {
        return Err(Trouble("failed:archiveEmpty".into()));
    }
    // 从网上下载的压缩包，解出来的也算从网上下载的，系统打开前照样会检查
    if let Some(mark) = mark(path) {
        walk(&place, &mut |one, _| {
            set_mark(one, &mark);
            Ok(())
        })?;
    }
    // 里面的文件都写完了再改，不然时间又变了
    for (folder, time) in folders.iter().rev() {
        set_time(folder, *time);
    }
    let top: Vec<PathBuf> = fs::read_dir(&place)?.flatten().map(|one| one.path()).collect();
    if let [one] = &top[..] {
        return keep(one, &folder.join(one.file_name().unwrap_or_default()));
    }
    let name = name_of(path);
    let base = names::base(&name);
    keep(&place, &folder.join(if base.is_empty() { "Archive" } else { base }))
}

/// 文件夹里的全部东西，不跟着快捷方式走。少看一个也算出错。
fn walk(folder: &Path, each: &mut dyn FnMut(&Path, &fs::Metadata) -> Result<()>) -> Result<()> {
    let mut all = fs::read_dir(folder)?.collect::<std::io::Result<Vec<_>>>()?;
    all.sort_by_key(fs::DirEntry::file_name);
    for one in all {
        let (path, about) = (one.path(), one.metadata()?);
        each(&path, &about)?;
        if about.is_dir() {
            walk(&path, each)?;
        }
    }
    Ok(())
}
/// 打包，放进 `folder`。文件名统一写成 UTF-8 的合成写法，Windows 上也不乱码。
fn pack(files: &[PathBuf], folder: &Path, kind: &str, password: &str, step: &mut dyn FnMut(f64)) -> Result<PathBuf> {
    let name = match files {
        [] => return Err(Trouble("failed:paths".into())),
        [one] => name_of(one),
        _ => name_of(folder),
    };
    let mut all: Vec<(PathBuf, String, fs::Metadata)> = vec![];
    for top in files {
        let about = fs::symlink_metadata(top)?;
        let folder = about.is_dir();
        all.push((top.clone(), name_of(top), about));
        if folder {
            walk(top, &mut |path, about| {
                if path.file_name().is_some_and(|name| name != ".DS_Store") {
                    let inside: Vec<String> = path.strip_prefix(top).unwrap_or(path).components().map(|part| part.as_os_str().to_string_lossy().into_owned()).collect();
                    all.push((path.into(), format!("{}/{}", name_of(top), inside.join("/")), about.clone()));
                }
                Ok(())
            })?;
        }
    }
    let whole: u64 = all.iter().filter(|one| one.2.is_file()).map(|one| one.2.len()).sum();
    let out = draft(&folder.join("x"));
    let mut writer = Writer::create(File::create(&out)?, kind, password)?;
    let (mut done, mut part) = (0, vec![0; 1 << 18]);
    for (path, name, about) in &all {
        let what = if about.is_symlink() { Kind::Link } else if about.is_dir() { Kind::Folder } else if about.is_file() { Kind::File } else { continue };
        let link = if what == Kind::Link { fs::read_link(path)?.to_string_lossy().into_owned() } else { String::new() };
        let name = name.nfc().collect::<String>() + if what == Kind::Folder { "/" } else { "" };
        #[cfg(unix)]
        let mode = (std::os::unix::fs::PermissionsExt::mode(&about.permissions()) & 0o777) as u16;
        #[cfg(windows)]
        let mode = if what == Kind::Folder { 0o755 } else { 0o644 };
        let time = about.modified().unwrap_or(SystemTime::UNIX_EPOCH).duration_since(UNIX_EPOCH).map_or(0, |at| at.as_secs() as i64);
        // 先打开再写名字，读不了就整个不做，不会少装一个还当作装好了
        let mut input = if what == Kind::File { Some(File::open(path).map_err(|_| Trouble(format!("failed:cantRead {}", name_of(path))))?) } else { None };
        writer.put(&Put { name: &name, kind: what, mode, time, size: if what == Kind::File { about.len() } else { 0 }, link: &link })?;
        while let Some(input) = &mut input {
            let count = input.read(&mut part)?;
            if count == 0 {
                break;
            }
            writer.write(&part[..count])?;
            done += count as u64;
            step(done as f64 / whole.max(1) as f64);
        }
    }
    writer.finish()?;
    keep(&out, &folder.join(format!("{name}.{kind}")))
}

/// 还有多少空间。Mac 上算上系统能腾出来的，和访达说的一样。
#[cfg(unix)]
fn free_space(folder: &Path) -> Option<u64> {
    use std::{ffi::c_void, os::unix::ffi::OsStrExt, ptr::null_mut};
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFURLVolumeAvailableCapacityForImportantUsageKey: *const c_void;
        fn CFURLCreateFromFileSystemRepresentation(by: *const c_void, path: *const u8, length: isize, folder: u8) -> *const c_void;
        fn CFURLCopyResourcePropertyForKey(url: *const c_void, key: *const c_void, value: *mut *const c_void, error: *mut *const c_void) -> u8;
        fn CFNumberGetValue(number: *const c_void, kind: isize, value: *mut c_void) -> u8;
        fn CFRelease(one: *const c_void);
    }
    let path = folder.as_os_str().as_bytes();
    let (mut number, mut free) = (std::ptr::null(), 0i64);
    // SAFETY: 建出来的两个都放掉；4 是 kCFNumberSInt64Type
    unsafe {
        let url = CFURLCreateFromFileSystemRepresentation(std::ptr::null(), path.as_ptr(), path.len() as isize, 1);
        if url.is_null() {
            return None;
        }
        let good = CFURLCopyResourcePropertyForKey(url, kCFURLVolumeAvailableCapacityForImportantUsageKey, &raw mut number, null_mut()) != 0;
        CFRelease(url);
        if !good || number.is_null() {
            return None;
        }
        let good = CFNumberGetValue(number, 4, (&raw mut free).cast()) != 0;
        CFRelease(number);
        // 有些外接磁盘和网络磁盘不报这个数，给 0
        (good && free > 0).then_some(free as u64)
    }
}
#[cfg(windows)]
fn free_space(folder: &Path) -> Option<u64> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    let (path, mut free) = (folder.as_os_str().encode_wide().chain([0]).collect::<Vec<u16>>(), 0);
    // SAFETY: path 以 0 结尾，活到调用结束
    (unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(path.as_ptr(), &raw mut free, null_mut(), null_mut()) } != 0).then_some(free)
}
/// “从网上下载的”标记。
#[cfg(unix)]
const MARK: &std::ffi::CStr = c"com.apple.quarantine";
#[cfg(unix)]
fn mark(path: &Path) -> Option<Vec<u8>> {
    let path = std::ffi::CString::new(std::os::unix::ffi::OsStrExt::as_bytes(path.as_os_str())).ok()?;
    let mut mark = vec![0; 1024];
    // SAFETY: 长度就是 mark 的长度
    let length = unsafe { libc::getxattr(path.as_ptr(), MARK.as_ptr(), mark.as_mut_ptr().cast(), mark.len(), 0, 0) };
    mark.truncate(usize::try_from(length).ok().filter(|length| *length > 0)?);
    Some(mark)
}
#[cfg(unix)]
fn set_mark(path: &Path, mark: &[u8]) {
    let Ok(path) = std::ffi::CString::new(std::os::unix::ffi::OsStrExt::as_bytes(path.as_os_str())) else { return };
    // SAFETY: 长度就是 mark 的长度
    unsafe { libc::setxattr(path.as_ptr(), MARK.as_ptr(), mark.as_ptr().cast(), mark.len(), 0, libc::XATTR_NOFOLLOW) };
}
#[cfg(windows)]
fn beside(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(":Zone.Identifier");
    name.into()
}
#[cfg(windows)]
fn mark(path: &Path) -> Option<Vec<u8>> {
    fs::read(beside(path)).ok()
}
#[cfg(windows)]
fn set_mark(path: &Path, mark: &[u8]) {
    if path.is_file() {
        let _ = fs::write(beside(path), mark);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::scratch;

    fn chinese() {
        #[cfg(unix)]
        // SAFETY: 只改这一项，别的测试不看它
        unsafe { libc::setlocale(libc::LC_CTYPE, c"en_US.UTF-8".as_ptr()) };
    }
    fn open(path: &Path, password: &str, only: &[&str]) -> Result<PathBuf> {
        unpack(path, path.parent().unwrap(), password, &only.iter().copied().collect(), &mut |_| ())
    }
    #[cfg(unix)]
    fn make(file: &Path, items: &[(&str, Kind, &str)]) {
        let mut writer = Writer::create(File::create(file).unwrap(), "zip", "").unwrap();
        for (name, kind, link) in items {
            writer.put(&Put { name, kind: *kind, mode: 0o644, time: 0, size: 0, link }).unwrap();
        }
        writer.finish().unwrap();
    }

    /// 打包再解开，内容、替身、时间都在；密码不对就解不开。
    #[test]
    fn there_and_back() {
        chinese();
        for (kind, password) in [("zip", ""), ("zip", "密 码1"), ("7z", ""), ("tar.gz", "")] {
            let (_kept, place) = scratch(&format!("archive-{}-{}", kind.len(), password.len()));
            let top = place.join("资料 夹");
            fs::create_dir_all(top.join("里面/空")).unwrap();
            let big: Vec<u8> = (0..700_000u32).flat_map(|n| n.wrapping_mul(n).to_le_bytes()).collect();
            fs::write(top.join("里面/大.bin"), &big).unwrap();
            fs::write(top.join("a.txt"), "hi").unwrap();
            set_time(&top.join("a.txt"), 1_500_000_000);
            #[cfg(unix)]
            link("a.txt", &top.join("link")).unwrap();
            let out = pack(std::slice::from_ref(&top), &place, kind, password, &mut |_| ()).unwrap();
            assert_eq!(name_of(&out), format!("资料 夹.{kind}"));
            assert_eq!(entries(&out).unwrap().0.iter().filter(|one| one.name.ends_with("里面/大.bin") && one.size == big.len() as i64 && one.locked != password.is_empty()).count(), 1);
            if !password.is_empty() {
                for wrong in ["", "no"] {
                    assert_eq!(open(&out, wrong, &[]), Err(Trouble("failed:password".into())));
                }
            }
            let back = open(&out, password, &[]).unwrap();
            assert_eq!(name_of(&back), "资料 夹 2");
            assert!(fs::read(back.join("里面/大.bin")).unwrap() == big && back.join("里面/空").is_dir());
            assert_eq!(fs::metadata(back.join("a.txt")).unwrap().modified().unwrap(), UNIX_EPOCH + Duration::from_secs(1_500_000_000));
            #[cfg(unix)]
            assert_eq!(fs::read_link(back.join("link")).unwrap(), Path::new("a.txt"));
            let one = open(&out, password, &["资料 夹/a.txt"]).unwrap();
            assert!(one.join("a.txt").exists() && !one.join("里面").exists());
        }
    }
    /// 只压过的一个文件，不是包：名字去掉最后一截，内容一样。没压过的改了名字也不认。
    #[test]
    fn opens_a_file_squeezed_alone() {
        let (_kept, place) = scratch("archive-alone");
        let put = |name: &str, hex: &str| {
            let bytes: Vec<u8> = (0..hex.len()).step_by(2).map(|n| u8::from_str_radix(&hex[n..n + 2], 16).unwrap()).collect();
            fs::write(place.join(name), bytes).unwrap();
        };
        // 都是“atlas\n”，用 gzip、bzip2、xz 压的
        put("a.txt.gz", "1f8b08000000000000ff4b2cc9492ce60200d4111aa206000000");
        put("b.bz2", "425a68393141592653591e350c900000014180001020040c00200030cd00c3405d971772453850901e350c90");
        put("c.log.xz", "fd377a585a000004e6d6b4460200210116000000742fe5a301000561746c61730a0000005beac5b4b2fa7f0000011e06c12fa41d1fb6f37d010000000004595a");
        for name in ["a.txt.gz", "b.bz2", "c.log.xz"] {
            let path = place.join(name);
            let inner = name.rsplit_once('.').unwrap().0;
            let (list, _) = entries(&path).unwrap();
            assert_eq!((list.len(), list[0].name.as_str(), list[0].size), (1, inner, if name.ends_with(".gz") { 6 } else { -1 }));
            let made = open(&path, "", &[]).unwrap();
            assert_eq!((name_of(&made), fs::read_to_string(&made).unwrap()), (inner.to_owned(), "atlas\n".to_owned()));
        }
        fs::write(place.join("fake.gz"), "只是文字").unwrap();
        assert_eq!(entries(&place.join("fake.gz")).err(), Some(Trouble("failed:notArchive".into())));
    }
    /// 替身指到外面，后面的文件、替身顺着它写：外面不能多出东西。
    #[cfg(unix)]
    #[test]
    fn never_writes_outside() {
        let (_kept, place) = scratch("archive-out");
        let (out, file) = (place.join("外面"), place.join("bad.zip"));
        fs::create_dir(&out).unwrap();
        make(&file, &[("d", Kind::Link, out.to_str().unwrap()), ("d/evil", Kind::File, ""), ("../up", Kind::File, ""), ("e", Kind::Link, out.to_str().unwrap()), ("e/new/deep", Kind::Link, "x"), ("e/x", Kind::Link, "x"), ("ok", Kind::File, "")]);
        let made = open(&file, "", &[]).unwrap();
        assert!(made.join("ok").exists() && !place.join("up").exists());
        assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
    }
    #[test]
    fn stops_what_would_fill_the_disk() {
        let watch = Watch { packed: 1_000_000, told: 0, free: Some(9_000_000_000) };
        assert!(watch.look(900_000_000, 1).is_ok() && watch.look(5_000_000_000, 1) == Err(Trouble("limit:bomb".into())));
        assert_eq!(watch.look(0, MOST + 1), Err(Trouble("limit:bomb".into())));
        let watch = Watch { packed: 100_000_000, told: 1000, free: Some(9_000_000_000) };
        assert!(watch.look(8_000_000_000, 1).is_ok() && watch.look(8_600_000_000, 1) == Err(Trouble("limit:disk".into())));
    }
    /// 只听 Atlas 看过的几处；名字撞了不盖。
    #[test]
    fn stays_where_it_was_told() {
        let (_kept, place) = scratch("archive-roots");
        let work = crate::tests::idle();
        fs::write(place.join("a.txt"), "1").unwrap();
        let file = place.join("a.txt");
        let ask = |name: &str, data: Value| run(name, &data, &work);
        let packed = |roots: Value| ask("archive.pack", json!({ "paths": [file], "beside": file, "kind": "zip", "roots": roots }));
        assert_eq!(packed(json!([place.join("b")])).unwrap_err().0, format!("denied:{}", file.display()));
        assert_eq!(packed(json!([file])).unwrap()["path"], json!(place.join("a.txt.zip")));
        assert_eq!(packed(json!([file])).unwrap()["path"], json!(place.join("a.txt 2.zip")));
        let zip = place.join("a.txt.zip");
        assert_eq!(ask("archive.unpack", json!({ "path": zip, "beside": zip, "roots": [zip] })).unwrap()["path"], json!(place.join("a 2.txt")));
        assert_eq!(ask("archive.list", json!({ "path": zip, "roots": [zip] })).unwrap()["entries"][0]["name"], "a.txt");
        assert!(ask("archive.unpack", json!({ "path": zip, "into": place.join("other"), "roots": [zip] })).is_err());
    }
}
