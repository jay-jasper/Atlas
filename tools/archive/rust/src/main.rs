//! 看、解开、打包压缩包。

mod lib_archive;
mod names;

use std::{
    collections::HashSet,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use encoding_rs::Encoding;
use lib_archive::{Item, Kind, Put, Reader, Writer};
use serde_json::{Value, json};
use tool::{Made, Problem, Result, each, files_tool, keep, name_of, progress, size_text, temporary};
use unicode_normalization::UnicodeNormalization;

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
fn entries(path: &Path) -> Result<(Vec<Packed>, &'static Encoding)> {
    let (mut reader, mut found) = (Reader::open(&names::volumes(path), "")?, vec![]);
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

/// 解开。`only` 是只要哪几个，空的就全要；选了文件夹，里面的都要。返回解到了哪。
fn extract(path: &Path, password: &str, only: &HashSet<&str>, step: &mut dyn FnMut(f64)) -> Result<PathBuf> {
    let folder = path.parent().unwrap_or(Path::new("."));
    let (list, kind) = entries(path)?;
    let wanted = |name: &str| !names::junk(name) && (only.is_empty() || only.contains(name) || only.iter().any(|one| one.ends_with('/') && name.starts_with(one)));
    let need: u64 = list.iter().filter(|one| wanted(&one.name)).map(|one| one.size.max(0) as u64).sum();
    if free_space(folder).is_some_and(|free| need >= free) {
        let need = size_text(need);
        return Err(Problem::new(format!("解开要 {need}，磁盘不够"), format!("It needs {need} and the disk doesn’t have that much")));
    }
    if password.is_empty() && list.iter().any(|one| one.locked) {
        return Err(Problem("password".into()));
    }
    let files = names::volumes(path);
    let whole: u64 = files.iter().filter_map(|file| fs::metadata(file).ok()).map(|about| about.len()).sum();
    let place = temporary(&folder.join("x"));
    fs::create_dir(&place)?;
    let mut reader = Reader::open(&files, password)?;
    let (mut count, mut links, mut folders) = (0, vec![], vec![]);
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
                let mut file = File::create(&to)?;
                item.copy(&mut file, &mut |at| step(at as f64 / whole.max(1) as f64))?;
                set_mode(&file, item.mode())?;
                drop(file);
                set_time(&to, item.time());
            }
            // 快捷方式最后才建：先建的话，后面的文件会顺着它写到外面去
            Kind::Link => links.extend(item.link().map(|target| (to, target))),
            Kind::Other => continue,
        }
        count += 1;
    }
    for (at, target) in links {
        if let Some(parent) = at.parent() {
            // 上一级本身是个快捷方式就不建，不然又写到外面去了
            if fs::create_dir_all(parent).is_ok() && parent.canonicalize().ok().zip(place.canonicalize().ok()).is_some_and(|(parent, place)| parent.starts_with(place)) {
                let _ = link(&target, &at);
            }
        }
    }
    if count == 0 {
        return Err(Problem::new("里面没有能解出来的文件", "There’s nothing to extract"));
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
/// 打包。文件名统一写成 UTF-8 的合成写法，Windows 上也不乱码。
fn pack(files: &[PathBuf], kind: &str, password: &str) -> Result<PathBuf> {
    let folder = files[0].parent().unwrap_or(Path::new("."));
    let name = if files.len() == 1 { name_of(&files[0]) } else { name_of(folder) };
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
    let out = temporary(&folder.join("x"));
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
        let mut input = if what == Kind::File { Some(File::open(path).map_err(|_| Problem::new(format!("读不了 {}", name_of(path)), format!("Can’t read {}", name_of(path))))?) } else { None };
        writer.put(&Put { name: &name, kind: what, mode, time, size: if what == Kind::File { about.len() } else { 0 }, link: &link })?;
        while let Some(input) = &mut input {
            let count = input.read(&mut part)?;
            if count == 0 {
                break;
            }
            writer.write(&part[..count])?;
            done += count as u64;
            progress(done as f64 / whole.max(1) as f64, &name_of(path));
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

fn main() {
    // 不设这个，libarchive 读不出中文名
    #[cfg(unix)]
    // SAFETY: 还没有别的线程
    unsafe { libc::setlocale(libc::LC_CTYPE, c"en_US.UTF-8".as_ptr()) };
    files_tool(
        &[("list", |args| {
            let (list, _) = entries(Path::new(args.first().map_or("", String::as_str)))?;
            Ok(json!(list.iter().filter(|one| !names::junk(&one.name)).map(|one| json!({ "name": one.name, "size": one.size, "folder": one.folder, "locked": one.locked, "time": one.time })).collect::<Vec<_>>()))
        })],
        |files, input| {
            let password = input["password"].as_str().unwrap_or("");
            if let Some(kind) = input["kind"].as_str() {
                if files.is_empty() {
                    return Err(Problem::new("没有文件", "No files"));
                }
                let place = pack(files, kind, password)?;
                let note = format!("{}  {}", name_of(&place), size_text(fs::metadata(&place)?.len()));
                let mut made = Some(Made { out: Some(place), note });
                return Ok(files.iter().map(|file| (file.clone(), Ok(made.take().unwrap_or_default()))).collect());
            }
            let only: HashSet<&str> = input["only"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            Ok(each(files, |path, step| {
                let result = extract(path, password, &only, step);
                tool::clean(); // 没解完的不留到下一个
                let place = result?;
                Ok(Made { note: name_of(&place), out: Some(place) })
            }))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 打包再解开，内容、快捷方式、时间都在；密码不对就解不开。
    #[test]
    fn there_and_back() {
        #[cfg(unix)]
        unsafe { libc::setlocale(libc::LC_CTYPE, c"en_US.UTF-8".as_ptr()) };
        for (kind, password) in [("zip", ""), ("zip", "密 码1"), ("7z", ""), ("tar.gz", "")] {
            let place = tool::Scratch::new(&format!("archive-{}-{}", kind.len(), password.len()));
            let top = place.0.join("资料 夹");
            fs::create_dir_all(top.join("里面/空")).unwrap();
            let big: Vec<u8> = (0..700_000u32).flat_map(|n| n.wrapping_mul(n).to_le_bytes()).collect();
            fs::write(top.join("里面/大.bin"), &big).unwrap();
            fs::write(top.join("a.txt"), "hi").unwrap();
            set_time(&top.join("a.txt"), 1_500_000_000);
            #[cfg(unix)]
            link("a.txt", &top.join("link")).unwrap();
            let out = pack(std::slice::from_ref(&top), kind, password).unwrap();
            assert_eq!(name_of(&out), format!("资料 夹.{kind}"));
            assert_eq!(entries(&out).unwrap().0.iter().filter(|one| one.name.ends_with("里面/大.bin") && one.size == big.len() as i64 && one.locked != password.is_empty()).count(), 1);
            if !password.is_empty() {
                assert_eq!(extract(&out, "", &HashSet::new(), &mut |_| ()).unwrap_err().0, "password");
                assert_eq!(extract(&out, "no", &HashSet::new(), &mut |_| ()).unwrap_err().0, "password");
            }
            let back = extract(&out, password, &HashSet::new(), &mut |_| ()).unwrap();
            assert_eq!(name_of(&back), "资料 夹 2");
            assert!(fs::read(back.join("里面/大.bin")).unwrap() == big && back.join("里面/空").is_dir());
            assert_eq!(fs::metadata(back.join("a.txt")).unwrap().modified().unwrap(), UNIX_EPOCH + Duration::from_secs(1_500_000_000));
            #[cfg(unix)]
            assert_eq!(fs::read_link(back.join("link")).unwrap(), Path::new("a.txt"));
            let one = extract(&out, password, &HashSet::from(["资料 夹/a.txt"]), &mut |_| ()).unwrap();
            assert!(one.join("a.txt").exists() && !one.join("里面").exists());
            tool::clean();
        }
    }
    /// 快捷方式指到外面，后面的文件顺着它写：外面不能多出东西。
    #[cfg(unix)]
    #[test]
    fn never_writes_outside() {
        let place = tool::Scratch::new("archive-out");
        let (out, file) = (place.0.join("外面"), place.0.join("bad.zip"));
        fs::create_dir(&out).unwrap();
        let mut writer = Writer::create(File::create(&file).unwrap(), "zip", "").unwrap();
        for (name, kind, link) in [("d", Kind::Link, out.to_str().unwrap()), ("d/evil", Kind::File, ""), ("../up", Kind::File, ""), ("ok", Kind::File, "")] {
            writer.put(&Put { name, kind, mode: 0o644, time: 0, size: 0, link }).unwrap();
        }
        writer.finish().unwrap();
        let made = extract(&file, "", &HashSet::new(), &mut |_| ()).unwrap();
        assert!(made.join("ok").exists() && fs::read_dir(&out).unwrap().next().is_none() && !place.0.join("up").exists());
    }
}
