//! Media Foundation 的零碎，视频和摄像头共用：开关、画面的写法、读一帧。

use std::{ffi::c_void, ptr::null_mut};

use windows::{
    Win32::{Media::MediaFoundation::*, System::Com::CoTaskMemFree},
    core::{Error, GUID, HSTRING, Interface, PWSTR},
};

use super::{media_rules::upright, making::{failed, why}};
use crate::Trouble;

pub type Sys<T> = windows::core::Result<T>;

/// 用到时才去找的几个系统函数。没装“媒体功能包”的 Windows（N 版、有的服务器版）没有这几个文件，
/// 照平常那样直接连上，整个 `atlas-work` 都会开不了。所以别处不要直接叫 `MF` 开头的函数。
mod late {
    #![allow(non_snake_case)]
    use std::{ffi::c_void, mem::transmute, sync::LazyLock};

    use windows::{
        Win32::{Foundation::E_NOTIMPL, System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW}},
        core::{HRESULT, HSTRING, PCSTR, PCWSTR, Result},
    };

    fn find(file: &str, name: &'static str) -> Option<usize> {
        // SAFETY: 只从系统文件夹里找，找到了一直留着；名字以零结尾
        unsafe { GetProcAddress(LoadLibraryExW(&HSTRING::from(file), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?, PCSTR(name.as_ptr())) }.map(|at| at as usize)
    }
    macro_rules! late {
        ($($file:literal $name:ident($($arg:ident: $kind:ty),*);)*) => {$(
            /// SAFETY: 和系统的同名函数要的一样。
            pub unsafe fn $name($($arg: $kind),*) -> Result<()> {
                static AT: LazyLock<Option<usize>> = LazyLock::new(|| find($file, concat!(stringify!($name), "\0")));
                let at = (*AT).ok_or(E_NOTIMPL)?;
                // SAFETY: 参数照系统头文件里写的
                unsafe { transmute::<usize, unsafe extern "system" fn($($kind),*) -> HRESULT>(at)($($arg),*) }.ok()
            }
        )*};
    }
    late! {
        "mfplat.dll" MFStartup(version: u32, flags: u32);
        "mfplat.dll" MFShutdown();
        "mfplat.dll" MFCreateAttributes(made: *mut *mut c_void, many: u32);
        "mfplat.dll" MFCreateMediaType(made: *mut *mut c_void);
        "mfplat.dll" MFCreateFile(access: i32, open: i32, flags: i32, path: PCWSTR, made: *mut *mut c_void);
        "mfreadwrite.dll" MFCreateSourceReaderFromByteStream(from: *mut c_void, options: *mut c_void, made: *mut *mut c_void);
        "mfreadwrite.dll" MFCreateSourceReaderFromMediaSource(from: *mut c_void, options: *mut c_void, made: *mut *mut c_void);
        "mfreadwrite.dll" MFCreateSinkWriterFromURL(path: PCWSTR, stream: *mut c_void, options: *mut c_void, made: *mut *mut c_void);
        "mf.dll" MFEnumDeviceSources(options: *mut c_void, all: *mut *mut *mut c_void, count: *mut u32);
    }
    #[cfg(test)]
    late! {
        "mfplat.dll" MFCreateMemoryBuffer(size: u32, made: *mut *mut c_void);
        "mfplat.dll" MFCreateSample(made: *mut *mut c_void);
    }
}
/// 新建一样，系统写进我们给的地方。
fn new<T: Interface>(make: impl FnOnce(*mut *mut c_void) -> Sys<()>) -> Sys<T> {
    let mut made = null_mut();
    make(&mut made)?;
    if made.is_null() {
        return Err(Error::empty());
    }
    // SAFETY: 成功了就是一个新的，归我们
    Ok(unsafe { T::from_raw(made) })
}
pub fn open_file(path: &HSTRING) -> Sys<IMFByteStream> {
    // SAFETY: 路径活着
    new(|made| unsafe { late::MFCreateFile(MF_ACCESSMODE_READ.0, MF_OPENMODE_FAIL_IF_NOT_EXIST.0, MF_FILEFLAGS_NONE.0, windows::core::PCWSTR(path.as_ptr()), made) })
}
pub fn read_file(file: &IMFByteStream, options: &IMFAttributes) -> Sys<IMFSourceReader> {
    // SAFETY: 两个都活着
    new(|made| unsafe { late::MFCreateSourceReaderFromByteStream(file.as_raw(), options.as_raw(), made) })
}
pub fn read_source(source: &IMFMediaSource, options: &IMFAttributes) -> Sys<IMFSourceReader> {
    // SAFETY: 两个都活着
    new(|made| unsafe { late::MFCreateSourceReaderFromMediaSource(source.as_raw(), options.as_raw(), made) })
}
pub fn write_file(path: &HSTRING, options: &IMFAttributes) -> Sys<IMFSinkWriter> {
    // SAFETY: 两个都活着
    new(|made| unsafe { late::MFCreateSinkWriterFromURL(windows::core::PCWSTR(path.as_ptr()), null_mut(), options.as_raw(), made) })
}
/// 有哪些摄像头。
pub fn cameras() -> Sys<Vec<IMFActivate>> {
    let wanted = attributes(&[])?;
    let (mut start, mut count) = (null_mut::<*mut c_void>(), 0);
    // SAFETY: 系统给的一排零件，每个拿走一次，再把那排的地方还回去
    unsafe {
        wanted.SetGUID(&MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID)?;
        late::MFEnumDeviceSources(wanted.as_raw(), &mut start, &mut count)?;
        let all = (0..count as usize).map(|n| *start.add(n)).filter(|one| !one.is_null()).map(|one| IMFActivate::from_raw(one)).collect();
        CoTaskMemFree(Some(start.cast()));
        Ok(all)
    }
}
/// 测试里自己做一帧用的。
#[cfg(test)]
pub fn sample(dots: &[u8]) -> Sys<IMFSample> {
    // SAFETY: 缓冲区正好那么大，锁着的时候才写
    unsafe {
        let buffer: IMFMediaBuffer = new(|made| late::MFCreateMemoryBuffer(dots.len() as u32, made))?;
        let mut start = null_mut();
        buffer.Lock(&mut start, None, None)?;
        start.copy_from_nonoverlapping(dots.as_ptr(), dots.len());
        buffer.Unlock()?;
        buffer.SetCurrentLength(dots.len() as u32)?;
        let made: IMFSample = new(|made| late::MFCreateSample(made))?;
        made.AddBuffer(&buffer)?;
        Ok(made)
    }
}

/// 用以前要开，用完关。写在 `Com` 后面、别的前面。
pub struct Mf;
impl Mf {
    pub fn open() -> Result<Self, Trouble> {
        // SAFETY: 成功的一次对应一次关
        unsafe { late::MFStartup(MF_VERSION, MFSTARTUP_FULL) }.map(|()| Self).map_err(|_| failed("needsCodec Media"))
    }
}
impl Drop for Mf {
    fn drop(&mut self) {
        // SAFETY: 见上
        _ = unsafe { late::MFShutdown() };
    }
}

pub fn pair(high: u32, low: u32) -> u64 {
    u64::from(high) << 32 | u64::from(low)
}
pub fn apart(both: u64) -> (u32, u32) {
    ((both >> 32) as u32, both as u32)
}
/// 几项设置。
pub fn attributes(all: &[(GUID, u32)]) -> Sys<IMFAttributes> {
    // SAFETY: 刚建好的零件
    unsafe {
        let made: IMFAttributes = new(|made| late::MFCreateAttributes(made, all.len() as u32))?;
        for (name, value) in all {
            made.SetUINT32(name, *value)?;
        }
        Ok(made)
    }
}
/// 一种画面或声音的写法。
pub fn kind(major: GUID, sub: GUID, numbers: &[(GUID, u32)]) -> Sys<IMFMediaType> {
    // SAFETY: 刚建好的零件
    unsafe {
        let made: IMFMediaType = new(|made| late::MFCreateMediaType(made))?;
        made.SetGUID(&MF_MT_MAJOR_TYPE, &major)?;
        made.SetGUID(&MF_MT_SUBTYPE, &sub)?;
        for (name, value) in numbers {
            made.SetUINT32(name, *value)?;
        }
        Ok(made)
    }
}
pub fn text(from: &IMFAttributes, name: &GUID) -> Option<String> {
    let (mut found, mut size) = (PWSTR::null(), 0);
    // SAFETY: 成功了才读，读完还给系统
    unsafe {
        from.GetAllocatedString(name, &mut found, &mut size).ok()?;
        let text = found.to_string().ok();
        CoTaskMemFree(Some(found.0.cast()));
        text
    }
}
/// 读到的一份。
pub struct Got {
    pub stream: u32,
    pub flags: u32,
    pub time: i64,
    pub sample: Option<IMFSample>,
}
impl Got {
    pub fn is(&self, flag: MF_SOURCE_READER_FLAG) -> bool {
        self.flags & flag.0 as u32 != 0
    }
}
pub fn next(reader: &IMFSourceReader, stream: u32) -> Sys<Got> {
    let mut got = Got { stream: 0, flags: 0, time: 0, sample: None };
    // SAFETY: 四个都是活着的变量
    unsafe { reader.ReadSample(stream, 0, Some(&mut got.stream), Some(&mut got.flags), Some(&mut got.time), Some(&mut got.sample)) }?;
    Ok(got)
}
/// 现在给的画面多大，一行多少字节（负的是倒着放）。只在缓冲区自己说不清时才用得上，见 `rows`。
pub fn shape(reader: &IMFSourceReader, stream: u32) -> Sys<((u32, u32), i32)> {
    // SAFETY: 只读几个数
    unsafe {
        let now = reader.GetCurrentMediaType(stream)?;
        let size = apart(now.GetUINT64(&MF_MT_FRAME_SIZE)?);
        let stride = match now.GetUINT32(&MF_MT_DEFAULT_STRIDE) {
            Ok(stride) => stride as i32,
            // 没写就是从上往下，微软的例子（VideoThumbnail）也这么当。`MFGetStrideForBitmapInfoHeader` 说的是位图文件的老规矩，转换器给的不是那样
            Err(_) => size.0 as i32 * 4,
        };
        Ok((size, stride))
    }
}
/// 看一眼一帧：内容，和一行多少字节（负的是从最下面一行开始放的）。哪头是上面，缓冲区自己最清楚。
pub fn rows<T>(sample: &IMFSample, ((_, height), stride): ((u32, u32), i32), look: impl FnOnce(&[u8], i32) -> T) -> Sys<T> {
    // SAFETY: 锁着的时候才读，从哪开始、多长都是系统说的
    unsafe {
        let Ok(flat) = sample.ConvertToContiguousBuffer()?.cast::<IMF2DBuffer2>() else { return with(sample, |dots| look(dots, stride)) };
        let (mut top, mut pitch, mut start, mut size) = (null_mut(), 0, null_mut(), 0);
        flat.Lock2DSize(MF2DBuffer_LockFlags_Read, &mut top, &mut pitch, &mut start, &mut size)?;
        let whole = if start.is_null() { &[][..] } else { std::slice::from_raw_parts(start, size as usize) };
        // `top` 是最上面那行；倒着放的，内存里最前面的是最下面那行
        let below = if pitch < 0 { pitch.unsigned_abs() as usize * (height as usize).saturating_sub(1) } else { 0 };
        let first = (top as usize).checked_sub(start as usize).and_then(|at| at.checked_sub(below));
        let done = look(first.and_then(|first| whole.get(first..)).unwrap_or_default(), pitch);
        flat.Unlock2D()?;
        Ok(done)
    }
}
/// 看一眼一份里的内容。
pub fn with<T>(sample: &IMFSample, look: impl FnOnce(&[u8]) -> T) -> Sys<T> {
    // SAFETY: 锁着的时候才读，长度是系统说的
    unsafe {
        let buffer = sample.ConvertToContiguousBuffer()?;
        let (mut start, mut size) = (std::ptr::null_mut(), 0);
        buffer.Lock(&mut start, None, Some(&mut size))?;
        let done = look(if start.is_null() { &[] } else { std::slice::from_raw_parts(start, size as usize) });
        buffer.Unlock()?;
        Ok(done)
    }
}
pub fn picture(sample: &IMFSample, (size, stride): ((u32, u32), i32), turn: u32) -> Result<image::RgbaImage, Trouble> {
    rows(sample, (size, stride), |dots, stride| upright(dots, size, stride, turn)).map_err(why)?.ok_or_else(|| failed("unreadable"))
}
