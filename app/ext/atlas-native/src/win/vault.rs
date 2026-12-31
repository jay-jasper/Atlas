//! 正式版的密钥，Windows 上的写法。

use std::{fs, path::{Path, PathBuf}};

use windows::{
    Win32::{
        Foundation::{HLOCAL, LocalFree},
        Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData},
    },
    core::PCWSTR,
};

use super::{Key, fresh};

fn file(name: &str, data: &Path) -> Result<PathBuf, String> {
    Ok(data.ancestors().nth(2).ok_or("data:nowhere")?.join("keys").join(name))
}

fn turn(bytes: &[u8], lock: bool) -> Result<Vec<u8>, String> {
    let from = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_ptr().cast_mut() };
    let mut to = CRYPT_INTEGER_BLOB::default();
    let quiet = CRYPTPROTECT_UI_FORBIDDEN;
    unsafe {
        let done = if lock { CryptProtectData(&from, PCWSTR::null(), None, None, None, quiet, &mut to) } else { CryptUnprotectData(&from, None, None, None, None, quiet, &mut to) };
        done.map_err(|e| e.message())?;
        let out = std::slice::from_raw_parts(to.pbData, to.cbData as usize).to_vec();
        LocalFree(Some(HLOCAL(to.pbData.cast())));
        Ok(out)
    }
}

pub fn put(name: &str, data: &Path, key: &Key) -> Result<(), String> {
    let file = file(name, data)?;
    fs::create_dir_all(file.parent().ok_or("data:nowhere")?).map_err(|e| e.to_string())?;
    // 先写到别处再改名：写一半断电，旧的还在
    let part = file.with_file_name(format!("{name}.part"));
    fs::write(&part, turn(key, true)?).and_then(|()| fs::rename(&part, &file)).map_err(|e| e.to_string())
}

/// 没有密钥而数据库已经在了，或者打不开，都报错，绝不新建。
pub fn key(tool: &str, data: &Path, create: bool) -> Result<Key, String> {
    match fs::read(file(tool, data)?) {
        Ok(found) => turn(&found, false).ok().and_then(|key| key.try_into().ok()).ok_or_else(|| "data:locked".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && create => {
            let key = fresh()?;
            put(tool, data, &key)?;
            Ok(key)
        }
        Err(_) => Err("data:locked".into()),
    }
}

/// 工具存的密钥，一个工具一份，和数据库的密钥分开放。
fn safe(tool: &str, data: &Path) -> Result<PathBuf, String> {
    Ok(data.ancestors().nth(2).ok_or("data:nowhere")?.join("secrets").join(tool))
}
pub fn read(tool: &str, data: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(safe(tool, data)?) {
        Ok(found) => turn(&found, false).map(Some).map_err(|_| "data:locked".into()),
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
    let part = file.with_file_name(format!("{tool}.part"));
    fs::write(&part, turn(all, true)?).and_then(|()| fs::rename(&part, &file)).map_err(|e| e.to_string())
}
