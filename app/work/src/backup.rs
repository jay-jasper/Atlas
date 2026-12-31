//! 改用户的文件以前留一份，放在工具自己的数据文件夹里。里面可能有密钥，只有自己能读。

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use crate::Trouble;

/// 留最近几份。
const MOST: usize = 20;

/// `home` 是工具的数据文件夹。返回放在哪。
pub fn keep(text: &str, name: &str, home: &Path) -> Result<PathBuf, Trouble> {
    let folder = home.join("backups");
    fs::create_dir_all(&folder)?;
    let path = folder.join(format!("{name} {}.txt", SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |at| at.as_millis())));
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&path)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    let mut old: Vec<PathBuf> = fs::read_dir(&folder)?.flatten().map(|one| one.path()).collect();
    old.sort_by(|a, b| b.cmp(a));
    old.iter().skip(MOST).for_each(|one| _ = fs::remove_file(one));
    Ok(path)
}
