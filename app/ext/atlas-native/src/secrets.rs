//! 每个工具的数据库密钥。放在系统钥匙串里，工具看不到。

#[cfg(any(debug_assertions, target_os = "macos"))]
use std::path::Path;

/// 32 个字节。
pub type Key = [u8; 32];

fn fresh() -> Result<Key, String> {
    let mut key = Key::default();
    getrandom::fill(&mut key).map_err(|e| e.to_string())?;
    Ok(key)
}

/// 开发时每次编译签名都变，系统会反复要密码，所以放在文件里。正式版不走这里。
#[cfg(debug_assertions)]
pub fn key(tool: &str, data: &Path, create: bool) -> Result<Key, String> {
    use std::fs;
    // `data` 是 `tools/data/<编号>`。工作线程上问不到应用自己的文件夹，所以从它推
    let folder = data.ancestors().nth(2).ok_or("data:nowhere")?.join("dev-keys");
    let file = folder.join(tool);
    if let Ok(found) = fs::read(&file) {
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
#[cfg(debug_assertions)]
pub fn put(name: &str, data: &Path, key: &Key) -> Result<(), String> {
    use std::{fs, io::Write};
    #[cfg(unix)]
    use std::os::unix::fs::OpenOptionsExt;
    let folder = data.ancestors().nth(2).ok_or("data:nowhere")?.join("dev-keys");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let mut how = fs::OpenOptions::new();
    how.write(true).create(true).truncate(true);
    #[cfg(unix)]
    how.mode(0o600);
    let mut out = how.open(folder.join(name)).map_err(|e| e.to_string())?;
    out.write_all(key).map_err(|e| e.to_string())
}

#[cfg(all(not(debug_assertions), target_os = "macos"))]
const SERVICE: &str = "dev.atlas.app.data";

#[cfg(all(not(debug_assertions), target_os = "macos"))]
pub fn put(name: &str, _: &Path, key: &Key) -> Result<(), String> {
    security_framework::passwords::set_generic_password(SERVICE, name, key).map_err(|e| e.to_string())
}

/// 没有密钥而数据库已经在了，或者系统不让读，都报错，绝不新建。
#[cfg(all(not(debug_assertions), target_os = "macos"))]
pub fn key(tool: &str, data: &Path, create: bool) -> Result<Key, String> {
    use security_framework::passwords::get_generic_password;
    const NOT_FOUND: i32 = -25300;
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

/// Windows 正式版：文件用系统给这个用户的密钥（DPAPI）加密，换个用户或电脑就打不开。
#[cfg(all(not(debug_assertions), windows))]
#[path = "win/vault.rs"]
mod vault;
#[cfg(all(not(debug_assertions), windows))]
pub use vault::{key, put};
