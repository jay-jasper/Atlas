//! Windows 的系统剪贴板。格式换成 Mac 的叫法，上层就不用分。

use std::{thread::sleep, time::Duration};

use windows::{
    Win32::{
        Foundation::{GlobalFree, HANDLE, HGLOBAL},
        System::{DataExchange::*, Memory::*},
        UI::Shell::{DROPFILES, DragQueryFileW, HDROP},
    },
    core::{HSTRING, PCWSTR, w},
};

pub use crate::images::{pixels, png, thumbnail};
use crate::tools::runner;

use super::{CONCEALED, FILE, IMAGES, LIMIT, Marks, OURS, PRIVATE, Snapshot, TEXT, TRANSIENT, url_of};

const UNICODE: u32 = 13;
const DIB: u32 = 8;
const DIB5: u32 = 17;
const FILES: u32 = 15;
/// 密码管理器和自动写入的程序用来说"别记"的标记。
const EXCLUDE: PCWSTR = w!("ExcludeClipboardContentFromMonitorProcessing");
const IGNORE: PCWSTR = w!("Clipboard Viewer Ignore");
const HISTORY: PCWSTR = w!("CanIncludeInClipboardHistory");
const CLOUD: PCWSTR = w!("CanUploadToCloudClipboard");
const HTML: PCWSTR = w!("HTML Format");
const RTF: PCWSTR = w!("Rich Text Format");
const PNG: PCWSTR = w!("PNG");

/// Mac 上要放掉系统给的临时对象，这里没有。
pub fn pooled<T>(f: impl FnOnce() -> T) -> T {
    f()
}

fn named(name: PCWSTR) -> u32 {
    unsafe { RegisterClipboardFormatW(name) }
}

fn ours() -> u32 {
    named(PCWSTR(HSTRING::from(OURS).as_ptr()))
}

fn has(format: u32) -> bool {
    unsafe { IsClipboardFormatAvailable(format) }.is_ok()
}

/// 开着的剪贴板，放掉就关上。
struct Open;

impl Open {
    /// 别的程序正开着就等一下。
    fn new() -> Option<Open> {
        for _ in 0..20 {
            if unsafe { OpenClipboard(runner::inbox()) }.is_ok() {
                return Some(Open);
            }
            sleep(Duration::from_millis(10));
        }
        None
    }

    fn bytes(&self, format: u32) -> Option<Vec<u8>> {
        unsafe {
            let memory = HGLOBAL(GetClipboardData(format).ok()?.0);
            let at = GlobalLock(memory);
            if at.is_null() {
                return None;
            }
            let bytes = std::slice::from_raw_parts(at.cast::<u8>(), GlobalSize(memory)).to_vec();
            _ = GlobalUnlock(memory);
            Some(bytes)
        }
    }

    fn put(&self, format: u32, bytes: &[u8]) {
        unsafe {
            // 空的也要有一个字节，不然系统不收
            let Ok(memory) = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes.len().max(1)) else { return };
            let at = GlobalLock(memory);
            if !at.is_null() {
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), at.cast(), bytes.len());
                _ = GlobalUnlock(memory);
            }
            // 收下以后归系统，没收下才要自己放掉
            if at.is_null() || SetClipboardData(format, Some(HANDLE(memory.0))).is_err() {
                _ = GlobalFree(Some(memory));
            }
        }
    }
}

impl Drop for Open {
    fn drop(&mut self) {
        _ = unsafe { CloseClipboard() };
    }
}

/// 每变一次加一。
pub fn count() -> isize {
    unsafe { GetClipboardSequenceNumber() as isize }
}

pub fn marks() -> Marks {
    let history = named(HISTORY);
    // 这个标记是一个数，0 才是"别记"
    let refused = || has(history) && Open::new().and_then(|open| open.bytes(history)).is_some_and(|n| n.iter().take(4).all(|b| *b == 0));
    let ours = has(ours());
    Marks { private: has(named(EXCLUDE)) || has(named(IGNORE)) || (!ours && refused()), ours, remote: false }
}

/// 读出全部格式。太大就返回大小。
pub fn read() -> Result<Snapshot, usize> {
    let Some(open) = Open::new() else { return Ok(Snapshot::default()) };
    let mut first: Vec<(String, Vec<u8>)> = vec![];
    let mut more = vec![];
    if has(FILES) && let Ok(drop) = unsafe { GetClipboardData(FILES) } {
        for path in dropped(HDROP(drop.0)) {
            let item = vec![(FILE.to_owned(), url_of(&path).into_bytes())];
            if first.is_empty() { first = item } else { more.push(item) }
        }
    }
    let mut size = 0;
    let mut take = |format: u32| -> Result<Option<Vec<u8>>, usize> {
        let found = has(format).then(|| open.bytes(format)).flatten();
        size += found.as_ref().map_or(0, Vec::len);
        if size > LIMIT { Err(size) } else { Ok(found) }
    };
    if let Some(text) = take(UNICODE)? {
        let units: Vec<u16> = text.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|c| *c != 0).collect();
        first.push((TEXT.into(), String::from_utf16_lossy(&units).replace("\r\n", "\n").into_bytes()));
    }
    if let Some(html) = take(named(HTML))?.and_then(|html| super::from_cf_html(&html)) {
        first.push(("public.html".into(), html));
    }
    if let Some(mut rtf) = take(named(RTF))? {
        rtf.truncate(rtf.iter().position(|b| *b == 0).unwrap_or(rtf.len()));
        first.push(("public.rtf".into(), rtf));
    }
    // 有 PNG 就不用位图：位图常常丢了透明
    let image = match take(named(PNG))? {
        Some(png) => Some(png),
        None => take(DIB5)?.or(take(DIB)?).and_then(|dib| crate::images::from_dib(&dib)),
    };
    first.extend(image.map(|png| (IMAGES[0].to_owned(), png)));
    let items = if first.is_empty() { vec![] } else { vec![first] };
    Ok(Snapshot(items.into_iter().chain(more).collect()))
}

/// 拖来的、复制的文件，完整路径。
pub fn dropped(drop: HDROP) -> Vec<String> {
    let count = unsafe { DragQueryFileW(drop, u32::MAX, None) };
    let one = |i| {
        let mut path = vec![0; unsafe { DragQueryFileW(drop, i, None) } as usize + 1];
        let length = unsafe { DragQueryFileW(drop, i, Some(&mut path)) } as usize;
        String::from_utf16_lossy(&path[..length])
    };
    (0..count).map(one).collect()
}

fn wide(text: &str) -> Vec<u8> {
    text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect()
}

/// 换掉剪贴板的内容，返回写完以后的计数。`transient` 是临时借用，别的剪贴板软件也不会记。
pub fn write(snapshot: &Snapshot, transient: bool) -> isize {
    // 图片要转换，先做好再打开，免得别的程序等
    let image = snapshot.image().map(|image| (png(image), crate::images::to_dib(image)));
    if let Some(open) = Open::new() {
        _ = unsafe { EmptyClipboard() };
        let files = snapshot.files();
        if !files.is_empty() {
            let header = DROPFILES { pFiles: size_of::<DROPFILES>() as u32, fWide: true.into(), ..Default::default() };
            let mut list = unsafe { std::slice::from_raw_parts((&raw const header).cast::<u8>(), size_of::<DROPFILES>()) }.to_vec();
            files.iter().for_each(|path| list.extend(wide(path)));
            list.extend([0, 0]);
            open.put(FILES, &list);
        } else if let Some(text) = snapshot.plain() {
            open.put(UNICODE, &wide(&text.replace("\r\n", "\n").replace('\n', "\r\n")));
        }
        if let Some(html) = snapshot.html() {
            open.put(named(HTML), &super::to_cf_html(&html));
        }
        if let Some((_, rtf)) = snapshot.0.iter().flatten().find(|(kind, _)| kind == "public.rtf") {
            open.put(named(RTF), &[rtf.as_slice(), &[0]].concat());
        }
        if let Some((png, dib)) = image {
            _ = png.map(|png| open.put(named(PNG), &png));
            _ = dib.map(|dib| open.put(DIB5, &dib));
        }
        open.put(ours(), &[]);
        let hidden = snapshot.0.iter().flatten().any(|(kind, _)| PRIVATE.contains(&kind.as_str()) || kind == CONCEALED || kind == TRANSIENT);
        if transient || hidden {
            open.put(named(EXCLUDE), &[]);
            open.put(named(HISTORY), &[0; 4]);
            open.put(named(CLOUD), &[0; 4]);
        }
    }
    count()
}

/// 系统让不让读。Windows 不问，谁都能读。
pub fn access() -> &'static str {
    "ok"
}
