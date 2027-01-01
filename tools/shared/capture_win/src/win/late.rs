//! 用到时才去找的 Media Foundation 函数。没装“媒体功能包”的 Windows（N 版）没有这几个文件，照平常那样直接连上，
//! 连截图都会打不开。所以别处不要直接叫 `MF` 开头的函数，要新的加在这里。`app/work/src/win/film.rs` 里也是这么做的。
#![allow(non_snake_case)]

use std::{ffi::c_void, mem::transmute, ptr::null_mut, sync::LazyLock};

use tool::say;
use windows::{
    Win32::{
        Foundation::E_NOTIMPL,
        Media::MediaFoundation::*,
        System::LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW},
    },
    core::{Error, GUID, HRESULT, HSTRING, Interface, PCSTR, PCWSTR},
};

use super::Did;

fn find(file: &str, name: &'static str) -> Option<usize> {
    // SAFETY: 只从系统文件夹里找，找到了一直留着；名字以零结尾
    unsafe { GetProcAddress(LoadLibraryExW(&HSTRING::from(file), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?, PCSTR(name.as_ptr())) }.map(|at| at as usize)
}
fn missing() -> Error {
    Error::new(E_NOTIMPL, say("这台电脑未安装媒体功能包。请在设置的“可选功能”中添加后重试", "The Media Feature Pack isn’t installed on this PC. Add it under Optional features in Settings, then try again"))
}
mod raw {
    use super::*;
    macro_rules! late {
        ($($file:literal $name:ident($($arg:ident: $kind:ty),*);)*) => {$(
            /// SAFETY: 和系统的同名函数要的一样。
            pub unsafe fn $name($($arg: $kind),*) -> Did<()> {
                static AT: LazyLock<Option<usize>> = LazyLock::new(|| find($file, concat!(stringify!($name), "\0")));
                let at = (*AT).ok_or_else(missing)?;
                // SAFETY: 参数照系统头文件里写的
                unsafe { transmute::<usize, unsafe extern "system" fn($($kind),*) -> HRESULT>(at)($($arg),*) }.ok()
            }
        )*};
    }
    late! {
        "mfplat.dll" MFStartup(version: u32, flags: u32);
        "mfplat.dll" MFCreateAttributes(made: *mut *mut c_void, many: u32);
        "mfplat.dll" MFCreateMediaType(made: *mut *mut c_void);
        "mfplat.dll" MFCreateMemoryBuffer(size: u32, made: *mut *mut c_void);
        "mfplat.dll" MFCreateSample(made: *mut *mut c_void);
        "mfplat.dll" MFCreateDXGIDeviceManager(token: *mut u32, made: *mut *mut c_void);
        "mfplat.dll" MFCreateVideoSampleAllocatorEx(kind: *const GUID, made: *mut *mut c_void);
        "mfreadwrite.dll" MFCreateSinkWriterFromURL(path: PCWSTR, stream: *mut c_void, how: *mut c_void, made: *mut *mut c_void);
        "mfreadwrite.dll" MFCreateSourceReaderFromURL(path: PCWSTR, how: *mut c_void, made: *mut *mut c_void);
    }
}
/// 新建一样，系统写进我们给的地方。
fn new<T: Interface>(make: impl FnOnce(*mut *mut c_void) -> Did<()>) -> Did<T> {
    let mut made = null_mut();
    make(&mut made)?;
    if made.is_null() { return Err(Error::empty()) }
    // SAFETY: 成功了就是一个新的，归我们
    Ok(unsafe { T::from_raw(made) })
}

// SAFETY（下面都是）：给系统的地方和零件都活到叫完
pub fn MFStartup() -> Did<()> {
    unsafe { raw::MFStartup(MF_VERSION, MFSTARTUP_LITE) }
}
pub fn MFCreateAttributes(many: u32) -> Did<IMFAttributes> {
    new(|made| unsafe { raw::MFCreateAttributes(made, many) })
}
pub fn MFCreateMediaType() -> Did<IMFMediaType> {
    new(|made| unsafe { raw::MFCreateMediaType(made) })
}
pub fn MFCreateMemoryBuffer(size: u32) -> Did<IMFMediaBuffer> {
    new(|made| unsafe { raw::MFCreateMemoryBuffer(size, made) })
}
pub fn MFCreateSample() -> Did<IMFSample> {
    new(|made| unsafe { raw::MFCreateSample(made) })
}
/// 还有它的号，换显卡时要用。
pub fn MFCreateDXGIDeviceManager() -> Did<(u32, IMFDXGIDeviceManager)> {
    let mut token = 0;
    let made = new(|made| unsafe { raw::MFCreateDXGIDeviceManager(&mut token, made) })?;
    Ok((token, made))
}
pub fn MFCreateVideoSampleAllocatorEx() -> Did<IMFVideoSampleAllocatorEx> {
    new(|made| unsafe { raw::MFCreateVideoSampleAllocatorEx(&IMFVideoSampleAllocatorEx::IID, made) })
}
pub fn MFCreateSinkWriterFromURL(path: &HSTRING, how: &IMFAttributes) -> Did<IMFSinkWriter> {
    new(|made| unsafe { raw::MFCreateSinkWriterFromURL(PCWSTR(path.as_ptr()), null_mut(), how.as_raw(), made) })
}
pub fn MFCreateSourceReaderFromURL(path: &HSTRING, how: &IMFAttributes) -> Did<IMFSourceReader> {
    new(|made| unsafe { raw::MFCreateSourceReaderFromURL(PCWSTR(path.as_ptr()), how.as_raw(), made) })
}
