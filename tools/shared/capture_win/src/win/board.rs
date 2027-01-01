//! 剪贴板：图片、文件、文字。

use std::path::{Path, PathBuf};

use tool::{Problem, Result};
use windows::{
    Win32::{
        Foundation::{GlobalFree, HANDLE, HGLOBAL},
        Graphics::Gdi::{BI_BITFIELDS, BITMAPV5HEADER},
        System::{DataExchange::*, Memory::*, Ole::{CF_DIBV5, CF_HDROP, CF_UNICODETEXT}},
        UI::{ColorSystem::LCS_sRGB, Shell::{DROPFILES, DragQueryFileW, HDROP}},
    },
    core::w,
};

use super::{wide, wide_path};
use crate::pixels::Pixels;

/// 打开着的剪贴板，放掉就关。
struct Board;
impl Board {
    fn open() -> Result<Board> {
        // 别的程序正用着就等一等
        for _ in 0..20 {
            // SAFETY: 成功了一定会关
            if unsafe { OpenClipboard(None) }.is_ok() { return Ok(Board) }
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        Err(Problem::new("没能写进剪贴板", "Couldn’t write to the clipboard"))
    }
    fn put(&self, kind: u32, data: &[u8]) -> Result<()> {
        // SAFETY: 交出去以后内存归系统；没交成自己放
        unsafe {
            let bad = || Problem::new("没能写进剪贴板", "Couldn’t write to the clipboard");
            let block = GlobalAlloc(GMEM_MOVEABLE, data.len().max(1)).map_err(|_| bad())?;
            let to = GlobalLock(block);
            if to.is_null() { let _ = GlobalFree(Some(block)); return Err(bad()) }
            std::ptr::copy_nonoverlapping(data.as_ptr(), to.cast(), data.len());
            let _ = GlobalUnlock(block);
            if SetClipboardData(kind, Some(HANDLE(block.0))).is_err() { let _ = GlobalFree(Some(block)); return Err(bad()) }
        }
        Ok(())
    }
    fn read(&self, kind: u32) -> Option<Vec<u8>> {
        // SAFETY: 内存归系统，抄一份出来
        unsafe {
            let block = HGLOBAL(GetClipboardData(kind).ok()?.0);
            let from = GlobalLock(block);
            if from.is_null() { return None }
            let data = std::slice::from_raw_parts(from.cast::<u8>(), GlobalSize(block)).to_vec();
            let _ = GlobalUnlock(block);
            Some(data)
        }
    }
}
impl Drop for Board {
    fn drop(&mut self) {
        // SAFETY: 和打开成对
        unsafe { let _ = CloseClipboard(); }
    }
}
fn png() -> u32 {
    // SAFETY: 名字是写死的
    unsafe { RegisterClipboardFormatW(w!("PNG")) }
}
fn bytes(units: Vec<u16>) -> Vec<u8> {
    units.into_iter().flat_map(u16::to_le_bytes).collect()
}
fn dib(image: &Pixels) -> Vec<u8> {
    let header = BITMAPV5HEADER {
        bV5Size: size_of::<BITMAPV5HEADER>() as u32, bV5Width: image.w as i32, bV5Height: image.h as i32, bV5Planes: 1, bV5BitCount: 32, bV5Compression: BI_BITFIELDS, bV5SizeImage: image.data.len() as u32,
        bV5RedMask: 0xFF_0000, bV5GreenMask: 0xFF00, bV5BlueMask: 0xFF, bV5AlphaMask: 0xFF00_0000, bV5CSType: LCS_sRGB.0 as u32, bV5Intent: 4, ..Default::default()
    };
    // SAFETY: 全是数字的结构体，照字节抄
    let mut out = unsafe { std::slice::from_raw_parts((&raw const header).cast::<u8>(), size_of::<BITMAPV5HEADER>()) }.to_vec();
    // 位图从最下面一行放起，颜色不乘透明度
    let rgba = image.straight();
    for row in rgba.chunks_exact(image.w * 4).rev() { out.extend(row.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0], p[3]])) }
    out
}
fn drop_files(files: &[PathBuf]) -> Vec<u8> {
    let header = DROPFILES { pFiles: size_of::<DROPFILES>() as u32, fWide: true.into(), ..Default::default() };
    // SAFETY: 全是数字的结构体，照字节抄
    let mut out = unsafe { std::slice::from_raw_parts((&raw const header).cast::<u8>(), size_of::<DROPFILES>()) }.to_vec();
    files.iter().for_each(|f| out.extend(bytes(wide_path(f))));
    out.extend([0, 0]);
    out
}
fn empty() -> Result<Board> {
    let board = Board::open()?;
    // SAFETY: 刚打开
    unsafe { let _ = EmptyClipboard(); }
    Ok(board)
}
/// 同一件东西给两种：贴进聊天、文稿是图，贴进资源管理器是文件。`file` 是空的就只给图。
pub fn image(image: &Pixels, scale: f64, file: Option<&Path>) -> Result<()> {
    // 转换慢，先做好再打开，免得别的程序等
    let (one, two) = (image.png(scale)?, dib(image));
    let board = empty()?;
    if let Some(file) = file { board.put(CF_HDROP.0.into(), &drop_files(&[file.into()]))? }
    board.put(png(), &one)?;
    board.put(CF_DIBV5.0.into(), &two)
}
pub fn files(all: &[PathBuf]) -> Result<()> {
    empty()?.put(CF_HDROP.0.into(), &drop_files(all))
}
pub fn text(text: &str) -> Result<()> {
    empty()?.put(CF_UNICODETEXT.0.into(), &bytes(wide(&text.replace("\r\n", "\n").replace('\n', "\r\n"))))
}
/// 剪贴板里的：文件、图片、文字，先有哪样给哪样。
pub enum Held { File(PathBuf), Image(Pixels), Text(String), Nothing }
pub fn text_now() -> Option<String> {
    let units: Vec<u16> = Board::open().ok()?.read(CF_UNICODETEXT.0.into())?.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|u| *u != 0).collect();
    Some(String::from_utf16_lossy(&units).replace("\r\n", "\n"))
}
pub fn held() -> Held {
    let Ok(board) = Board::open() else { return Held::Nothing };
    // SAFETY: 句柄归系统，板子开着时有效
    let file = unsafe { GetClipboardData(CF_HDROP.0.into()) }.ok().and_then(|drop| {
        let mut path = vec![0; 32768];
        // SAFETY: 长度是缓冲区的
        let long = unsafe { DragQueryFileW(HDROP(drop.0), 0, Some(&mut path)) } as usize;
        (long > 0).then(|| PathBuf::from(String::from_utf16_lossy(&path[..long])))
    });
    if let Some(file) = file { return Held::File(file) }
    // 有 PNG 就不用位图：位图常常丢了透明
    let image = board.read(png()).and_then(|d| Pixels::read(&d).ok()).or_else(|| {
        let dib = board.read(CF_DIBV5.0.into())?;
        // 补上文件头才是一张能读的位图
        let header = u32::from_le_bytes(dib.get(..4)?.try_into().ok()?);
        let mut dib = dib;
        // 很多程序不填透明度，整张都是 0，其实是不透明
        if dib.get(14) == Some(&32) && let Some(dots) = dib.get_mut(header as usize..) && dots.iter().skip(3).step_by(4).all(|a| *a == 0) { dots.iter_mut().skip(3).step_by(4).for_each(|a| *a = 255) }
        let mut file = b"BM".to_vec();
        file.extend((14 + dib.len() as u32).to_le_bytes());
        file.extend([0; 4]);
        file.extend((14 + header).to_le_bytes());
        file.extend(&dib);
        Pixels::read(&file).ok()
    });
    if let Some(image) = image { return Held::Image(image) }
    drop(board);
    text_now().filter(|t| !t.trim().is_empty()).map_or(Held::Nothing, Held::Text)
}
