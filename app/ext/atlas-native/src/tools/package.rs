//! 工具的安装包 `.atlasplugin`：一个 zip。解开时只收认识的东西，放进工具自己的文件夹。

use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};

use super::manifest::{Problem, problem};

/// 包最大多少，解开以后最大多少，最多几个文件。
pub const MAX_BYTES: usize = 100 << 20;
const MAX_UNPACKED: u64 = 300 << 20;
const MAX_FILES: usize = 5000;

pub fn fingerprint(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// 解到 `into`，它必须还不存在。出错就不留下半个。
pub fn unpack(bytes: &[u8], into: &Path) -> Result<(), Problem> {
    let done = fs::create_dir_all(into).map_err(|e| e.to_string()).and_then(|()| extract(bytes, into));
    if let Err(reason) = done {
        let _ = fs::remove_dir_all(into);
        return problem("package.broken", reason);
    }
    Ok(())
}

fn extract(bytes: &[u8], into: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(io::Cursor::new(bytes)).map_err(|e| e.to_string())?;
    if zip.len() > MAX_FILES {
        return Err("too many files".into());
    }
    let mut left = MAX_UNPACKED;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        // 跑到包外面的路径、链接，一律不要
        let Some(path) = entry.enclosed_name().filter(|_| !entry.is_symlink()) else {
            return Err(format!("unsafe path, entry {i}"));
        };
        let to = into.join(&path);
        if entry.is_dir() {
            fs::create_dir_all(&to).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut file = File::create_new(&to).map_err(|e| format!("{}: {e}", path.display()))?;
        let size = io::copy(&mut entry.by_ref().take(left + 1), &mut file).map_err(|e| e.to_string())?;
        left = left.checked_sub(size).ok_or("too big")?;
        #[cfg(unix)]
        if path.starts_with("bin") {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&to, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        }
    }
    // 只收源码：特制的字节码能破坏内存
    fs::read_to_string(into.join("bundle.js")).map_err(|e| format!("bundle.js: {e}"))?;
    Ok(())
}

/// 浏览器下载的包带着隔离标记。解开的每个文件也要带上，不然等于绕过系统的检查。
#[cfg(target_os = "macos")]
pub fn keep_quarantine(package: &Path, folder: &Path) -> io::Result<()> {
    use std::process::Command;
    const NAME: &str = "com.apple.quarantine";
    let mark = Command::new("/usr/bin/xattr").arg("-p").arg(NAME).arg(package).output()?;
    if !mark.status.success() {
        return Ok(()); // 没有标记
    }
    let mark = String::from_utf8_lossy(&mark.stdout).trim().to_owned();
    let done = Command::new("/usr/bin/xattr").arg("-r").arg("-w").arg(NAME).arg(mark).arg(folder).status()?;
    if done.success() { Ok(()) } else { Err(io::Error::other("quarantine")) }
}

/// 文件夹里的文件一共多大。
pub fn size(folder: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(folder) else { return 0 };
    entries
        .flatten()
        .map(|entry| match entry.metadata() {
            Ok(meta) if meta.is_dir() => size(&entry.path()),
            Ok(meta) => meta.len(),
            Err(_) => 0,
        })
        .sum()
}

/// 自带的本地程序：这台电脑能用的，和哪都能用的脚本。
pub fn programs(folder: &Path) -> Vec<PathBuf> {
    let places = [platform(), "any".into()].map(|place| folder.join("bin").join(place));
    let mut found: Vec<_> = places.iter().filter_map(|place| fs::read_dir(place).ok()).flatten().flatten().map(|e| e.path()).collect();
    found.sort();
    found
}

/// 带了程序，但全是给别的系统的。同一个系统、芯片不对的不算。
pub fn only_elsewhere(folder: &Path) -> bool {
    let places: Vec<_> = fs::read_dir(folder.join("bin")).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    !places.is_empty() && !places.iter().any(|place| place == "any" || place.starts_with(&format!("{}-", std::env::consts::OS)))
}

/// 这台电脑在包里叫什么，例如 `macos-aarch64`。
pub fn platform() -> String {
    format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH)
}

#[cfg(test)]
pub mod tests {
    use std::io::Write;

    use zip::write::SimpleFileOptions;

    use super::*;

    pub fn pack(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(io::Cursor::new(vec![]));
        for (name, text) in files {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn place(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atlas-package-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn unpacks_a_package() {
        let to = place("good");
        unpack(&pack(&[("atlas.json", "{}"), ("bundle.js", "1"), ("assets/a.svg", "<svg/>")]), &to).unwrap();
        assert_eq!(fs::read_to_string(to.join("assets/a.svg")).unwrap(), "<svg/>");
        assert_eq!(size(&to), 9);
        fs::remove_dir_all(to).unwrap();
    }

    #[test]
    fn leaves_nothing_behind_when_a_path_escapes() {
        let to = place("escape");
        for name in ["../evil.js", "a/../../evil"] {
            assert_eq!(unpack(&pack(&[("bundle.js", "1"), (name, "x")]), &to).unwrap_err().key, "package.broken", "{name}");
            assert!(!to.exists(), "{name}");
        }
    }

    #[test]
    fn refuses_what_is_not_a_package() {
        let to = place("junk");
        assert!(unpack(b"not a zip", &to).is_err());
        assert!(unpack(&pack(&[("atlas.json", "{}")]), &to).is_err()); // 没有脚本
    }
}
