//! 每个工具的数据库密钥，和工具存进来的密钥（见 `tools/safe.rs`）。正式版放在系统钥匙串里，工具看不到。

#[cfg(all(not(debug_assertions), target_os = "macos"))]
use std::path::Path;

/// 32 个字节。
pub type Key = [u8; 32];

fn fresh() -> Result<Key, String> {
    let mut key = Key::default();
    getrandom::fill(&mut key).map_err(|e| e.to_string())?;
    Ok(key)
}

/// 放在文件里。开发版和只在本机签名的试用包用：每次编译签名都变，钥匙串会当成别的程序，反复要密码。
#[cfg(any(debug_assertions, target_os = "macos"))]
mod file {
    use super::{Key, fresh};
    use std::{fs, io::Write, path::{Path, PathBuf}};

    /// `data` 是 `tools/data/<编号>`。工作线程上问不到应用自己的文件夹，所以从它推。
    fn folder(data: &Path) -> Result<PathBuf, String> {
        Ok(data.ancestors().nth(2).ok_or("data:nowhere")?.join("dev-keys"))
    }
    pub fn key(tool: &str, data: &Path, create: bool) -> Result<Key, String> {
        if let Ok(found) = fs::read(folder(data)?.join(tool)) {
            return found.try_into().map_err(|_| "data:locked".into());
        }
        if !create {
            return Err("data:locked".into());
        }
        let key = fresh()?;
        put(tool, data, &key)?;
        Ok(key)
    }
    /// 换成这个密钥。只给同步用，数据库的密钥不能换。
    pub fn put(name: &str, data: &Path, key: &Key) -> Result<(), String> {
        let folder = folder(data)?;
        fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let mut how = fs::OpenOptions::new();
        how.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
        let mut out = how.open(folder.join(name)).map_err(|e| e.to_string())?;
        out.write_all(key).map_err(|e| e.to_string())
    }

    /// 工具存的密钥另放一处，一个工具一份。
    fn safe(tool: &str, data: &Path) -> Result<PathBuf, String> {
        Ok(folder(data)?.with_file_name("dev-secrets").join(tool))
    }
    pub fn read(tool: &str, data: &Path) -> Result<Option<Vec<u8>>, String> {
        match fs::read(safe(tool, data)?) {
            Ok(found) => Ok(Some(found)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err("data:locked".into()),
        }
    }
    /// 空的是整份删掉。
    pub fn write(tool: &str, data: &Path, all: Option<&[u8]>) -> Result<(), String> {
        let file = safe(tool, data)?;
        let Some(all) = all else {
            return match fs::remove_file(file) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
                _ => Ok(()),
            };
        };
        fs::create_dir_all(file.parent().ok_or("data:nowhere")?).map_err(|e| e.to_string())?;
        // 先写到别处再改名：写一半断电，旧的还在
        let part = file.with_file_name(format!("{tool}.part"));
        let mut how = fs::OpenOptions::new();
        how.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
        how.open(&part).and_then(|mut out| out.write_all(all).and_then(|()| out.sync_all())).and_then(|()| fs::rename(&part, &file)).map_err(|e| e.to_string())
    }
}
#[cfg(debug_assertions)]
pub use file::{key, put, read, write};

#[cfg(all(not(debug_assertions), target_os = "macos"))]
mod keychain {
    use super::{Key, fresh};
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};
    use std::path::Path;

    const SERVICE: &str = "dev.atlas.app.data";
    const NOT_FOUND: i32 = -25300;

    pub fn put(name: &str, _: &Path, key: &Key) -> Result<(), String> {
        set_generic_password(SERVICE, name, key).map_err(|e| e.to_string())
    }
    /// 没有密钥而数据库已经在了，或者系统不让读，都报错，绝不新建。
    pub fn key(tool: &str, data: &Path, create: bool) -> Result<Key, String> {
        match get_generic_password(SERVICE, tool) {
            Ok(found) => found.try_into().map_err(|_| "data:locked".into()),
            Err(error) if error.code() == NOT_FOUND && create => {
                let key = fresh()?;
                put(tool, data, &key)?;
                Ok(key)
            }
            Err(_) => Err("data:locked".into()),
        }
    }

    /// 工具存的密钥，一个工具一份。
    const SAFE: &str = "dev.atlas.app.secrets";
    pub fn read(tool: &str, _: &Path) -> Result<Option<Vec<u8>>, String> {
        match get_generic_password(SAFE, tool) {
            Ok(found) => Ok(Some(found)),
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(_) => Err("data:locked".into()),
        }
    }
    pub fn write(tool: &str, _: &Path, all: Option<&[u8]>) -> Result<(), String> {
        match all.map_or_else(|| delete_generic_password(SAFE, tool), |all| set_generic_password(SAFE, tool, all)) {
            Err(error) if all.is_some() || error.code() != NOT_FOUND => Err(error.to_string()),
            _ => Ok(()),
        }
    }
}
/// `package.sh` 没给签名身份时写上 `ATLAS_LOCAL`。
#[cfg(all(not(debug_assertions), target_os = "macos"))]
const LOCAL: bool = option_env!("ATLAS_LOCAL").is_some();
#[cfg(all(not(debug_assertions), target_os = "macos"))]
pub fn key(tool: &str, data: &Path, create: bool) -> Result<Key, String> {
    if LOCAL { file::key(tool, data, create) } else { keychain::key(tool, data, create) }
}
#[cfg(all(not(debug_assertions), target_os = "macos"))]
pub fn put(name: &str, data: &Path, key: &Key) -> Result<(), String> {
    if LOCAL { file::put(name, data, key) } else { keychain::put(name, data, key) }
}
#[cfg(all(not(debug_assertions), target_os = "macos"))]
pub fn read(tool: &str, data: &Path) -> Result<Option<Vec<u8>>, String> {
    if LOCAL { file::read(tool, data) } else { keychain::read(tool, data) }
}
#[cfg(all(not(debug_assertions), target_os = "macos"))]
pub fn write(tool: &str, data: &Path, all: Option<&[u8]>) -> Result<(), String> {
    if LOCAL { file::write(tool, data, all) } else { keychain::write(tool, data, all) }
}

/// Windows 正式版：文件用系统给这个用户的密钥（DPAPI）加密，换个用户或电脑就打不开。
#[cfg(all(not(debug_assertions), windows))]
#[path = "win/vault.rs"]
mod vault;
#[cfg(all(not(debug_assertions), windows))]
pub use vault::{key, put, read, write};
