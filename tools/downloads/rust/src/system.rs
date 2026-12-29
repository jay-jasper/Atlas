//! Mac 上怎么知道文件是什么时候放进来的、怎么复制文件、怎么按 ⌘V。
use std::path::{Path, PathBuf};

use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_app_kit::{NSPasteboard, NSPasteboardWriting};
use objc2_core_graphics::{CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation};
use objc2_foundation::{NSArray, NSDate, NSDirectoryEnumerationOptions, NSFileManager, NSFileReadNoPermissionError, NSString, NSURL, NSURLAddedToDirectoryDateKey, NSURLCreationDateKey};
use serde_json::{Value, json};
use tool::{Problem, Result, run};

fn url(path: &Path) -> Retained<NSURL> {
    NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
}
/// 文件夹里的东西和放进来的时间，藏起来的不算。
pub fn inside(folder: &Path) -> Result<Vec<(PathBuf, f64)>> {
    // SAFETY: 系统里的常量
    let keys = unsafe { [NSURLAddedToDirectoryDateKey, NSURLCreationDateKey] };
    let wanted = NSArray::from_slice(&keys);
    let all = NSFileManager::defaultManager().contentsOfDirectoryAtURL_includingPropertiesForKeys_options_error(&url(folder), Some(&wanted), NSDirectoryEnumerationOptions::SkipsHiddenFiles).map_err(|error| {
        if error.code() == NSFileReadNoPermissionError {
            Problem::new("系统没让 Atlas 读“下载”文件夹。到“系统设置 › 隐私与安全性 › 文件与文件夹”里打开", "macOS isn’t letting Atlas read your Downloads folder. Turn it on in System Settings › Privacy & Security › Files & Folders")
        } else {
            Problem(error.localizedDescription().to_string())
        }
    })?;
    Ok(all.iter().filter_map(|one| {
        let about = one.resourceValuesForKeys_error(&wanted).ok();
        let at = about.and_then(|about| keys.iter().find_map(|key| about.objectForKey(key)?.downcast::<NSDate>().ok())).unwrap_or_else(NSDate::distantPast);
        Some((one.path()?.to_string().into(), at.timeIntervalSince1970()))
    }).collect())
}
pub fn copy(paths: &[&Path]) -> Result<Value> {
    copy_to(&NSPasteboard::generalPasteboard(), paths);
    Ok(json!(true))
}
fn copy_to(board: &NSPasteboard, paths: &[&Path]) {
    let all: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = paths.iter().map(|path| ProtocolObject::from_retained(url(path))).collect();
    board.clearContents();
    board.writeObjects(&NSArray::from_retained_slice(&all));
}
/// 替用户按键要“辅助功能”权限。
pub fn need_access() -> Result<()> {
    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        safe fn AXIsProcessTrusted() -> bool;
    }
    if AXIsProcessTrusted() { Ok(()) } else { Err(Problem("access".into())) }
}
pub fn press_paste() {
    for down in [true, false] {
        CGEvent::post(CGEventTapLocation::SessionEventTap, key(down).as_deref());
    }
}
/// ⌘V 按下或松开。
fn key(down: bool) -> Option<objc2_core_foundation::CFRetained<CGEvent>> {
    const V: u16 = 9;
    /// 我们自己发的都带这个记号，Atlas 看到就不再处理第二遍。
    const OURS: i64 = 0x4174_6C61;
    let event = CGEvent::new_keyboard_event(CGEventSource::new(CGEventSourceStateID::Private).as_deref(), V, down);
    CGEvent::set_flags(event.as_deref(), CGEventFlags::MaskCommand);
    CGEvent::set_integer_value_field(event.as_deref(), CGEventField::EventSourceUserData, OURS);
    event
}
/// 系统的索引里找，不翻硬盘。
pub fn folders(home: &Path, text: &str) -> Result<Vec<PathBuf>> {
    let done = run("/usr/bin/mdfind", &["-onlyin", &home.to_string_lossy(), &format!("kMDItemContentType == 'public.folder' && kMDItemFSName == '*{text}*'cd")])?;
    if !done.ok {
        return Err(Problem(if done.err.is_empty() { done.out } else { done.err }.trim().into()));
    }
    Ok(done.out.lines().map(PathBuf::from).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 用自己的剪贴板试，不碰用户的。
    #[test]
    fn copies_files_the_way_finder_does() {
        let board = NSPasteboard::pasteboardWithUniqueName();
        copy_to(&board, &[Path::new("/etc/hosts"), Path::new("/private/tmp")]);
        let items = board.pasteboardItems().unwrap();
        let links: Vec<String> = items.iter().filter_map(|one| Some(one.stringForType(&NSString::from_str("public.file-url"))?.to_string())).collect();
        // SAFETY: 没有参数也不返回什么；这块剪贴板是我们自己建的
        let _: () = unsafe { objc2::msg_send![&*board, releaseGlobally] };
        assert_eq!(links, ["file:///etc/hosts", "file:///private/tmp/"]);
    }
    /// 只看做好的按键，不发出去。
    #[test]
    fn paste_is_command_v() {
        let event = key(true).unwrap();
        assert_eq!(CGEvent::integer_value_field(Some(&event), CGEventField::KeyboardEventKeycode), 9);
        assert!(CGEvent::flags(Some(&event)).contains(CGEventFlags::MaskCommand));
        assert_eq!(CGEvent::integer_value_field(Some(&event), CGEventField::EventSourceUserData), 0x4174_6C61);
    }
}
