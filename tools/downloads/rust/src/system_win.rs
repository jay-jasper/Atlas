//! Windows 上怎么列文件、复制文件、按 Ctrl+V。没在真机上跑过。
use std::{collections::VecDeque, fs, mem, os::windows::fs::MetadataExt, path::{Path, PathBuf}, time::{Duration, Instant, UNIX_EPOCH}};

use serde_json::{Value, json};
use tool::{Problem, Result, quoted, run};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VK_CONTROL, VK_V};

const HIDDEN: u32 = 2;

/// 系统不记什么时候放进来的，用在这里建起来的时间，下载的文件两样是一回事。
pub fn inside(folder: &Path) -> Result<Vec<(PathBuf, f64)>> {
    Ok(fs::read_dir(folder)?.flatten().filter_map(|one| {
        let about = one.metadata().ok().filter(|about| about.file_attributes() & HIDDEN == 0)?;
        let at = about.created().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map_or(0.0, |at| at.as_secs_f64());
        Some((one.path(), at))
    }).filter(|(path, _)| !tool::name_of(path).starts_with('.')).collect())
}
pub fn copy(paths: &[&Path]) -> Result<Value> {
    let all: Vec<_> = paths.iter().map(|path| quoted(&path.to_string_lossy())).collect();
    let done = run("powershell", &["-NoProfile", "-Command", &format!("Set-Clipboard -LiteralPath {}", all.join(","))])?;
    if done.ok { Ok(json!(true)) } else { Err(Problem(done.err.trim().into())) }
}
/// Windows 上按键不用另外的权限。
pub fn need_access() -> Result<()> {
    Ok(())
}
pub fn press_paste() {
    let keys = [(VK_CONTROL, 0), (VK_V, 0), (VK_V, KEYEVENTF_KEYUP), (VK_CONTROL, KEYEVENTF_KEYUP)]
        .map(|(key, flags)| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: key, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } });
    // SAFETY: 数量和大小都对得上
    unsafe { SendInput(keys.len() as u32, keys.as_ptr(), mem::size_of::<INPUT>() as i32) };
}
/// 从个人文件夹一层层往下找。
pub fn folders(home: &Path, text: &str) -> Result<Vec<PathBuf>> {
    let (start, mut found, mut line) = (Instant::now(), vec![], VecDeque::from([home.to_owned()]));
    // shortcut: 只找三秒，很深的可能找不到；要全就接 Windows 的搜索索引
    while start.elapsed() < Duration::from_secs(3) && let Some(folder) = line.pop_front() {
        for one in fs::read_dir(folder).into_iter().flatten().flatten().filter(|one| one.file_type().is_ok_and(|kind| kind.is_dir())) {
            let path = one.path();
            if crate::wanted(path.strip_prefix(home).unwrap_or(&path)) {
                if tool::name_of(&path).to_lowercase().contains(text) {
                    found.push(path.clone());
                }
                line.push_back(path);
            }
        }
    }
    Ok(found)
}
