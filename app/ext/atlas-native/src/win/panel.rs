//! 系统的打开和存储对话框，Windows 上的写法。

use std::path::PathBuf;

use windows::{
    Win32::{
        System::Com::*,
        UI::Shell::{Common::COMDLG_FILTERSPEC, *},
    },
    core::{HSTRING, PCWSTR},
};

use super::{Wanted, done};
use crate::tools::calls::Reply;

/// 对话框要自己的一条线，开着的时候别的都不停。
pub fn ask(wanted: Wanted, reply: Reply) {
    std::thread::spawn(move || {
        _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        // 出错和取消一样，都是没选
        let picked = unsafe { show(&wanted) }.unwrap_or_default();
        done(wanted, picked, reply);
        unsafe { CoUninitialize() };
    });
}

fn path(item: &IShellItem) -> Option<PathBuf> {
    unsafe {
        let name = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = PathBuf::from(name.to_hstring().to_os_string());
        CoTaskMemFree(Some(name.0.cast()));
        Some(path)
    }
}

unsafe fn show(wanted: &Wanted) -> windows::core::Result<Vec<PathBuf>> {
    unsafe {
        if wanted.save.is_some() {
            let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetFileName(&HSTRING::from(&wanted.name))?;
            dialog.SetOptions(dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_OVERWRITEPROMPT)?;
            // 不写扩展名时补上原来的
            if let Some(end) = std::path::Path::new(&wanted.name).extension() {
                dialog.SetDefaultExtension(&HSTRING::from(end))?;
            }
            dialog.Show(None)?;
            return Ok(path(&dialog.GetResult()?).into_iter().collect());
        }
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        let mut options = dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST;
        if wanted.pick && wanted.many {
            options |= FOS_ALLOWMULTISELECT;
        }
        // 系统的对话框要么选文件，要么选文件夹；两样都行时选文件
        if wanted.pick && wanted.folders && !wanted.files {
            options |= FOS_PICKFOLDERS;
        }
        dialog.SetOptions(options)?;
        if !wanted.types.is_empty() {
            let types: Vec<_> = wanted.types.iter().map(|t| format!("*.{t}")).collect();
            let types = HSTRING::from(types.join(";"));
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: PCWSTR(types.as_ptr()), pszSpec: PCWSTR(types.as_ptr()) }])?;
        }
        if let Some(from) = &wanted.from
            && let Ok(folder) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(from.as_os_str()), None)
        {
            _ = dialog.SetDefaultFolder(&folder); // 用户上次停在别处的，还从那里开始
        }
        dialog.Show(None)?;
        let found = dialog.GetResults()?;
        (0..found.GetCount()?).map(|i| found.GetItemAt(i)).filter_map(|item| item.map(|item| path(&item)).transpose()).collect()
    }
}
