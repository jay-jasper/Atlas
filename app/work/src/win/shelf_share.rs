//! 暂存架的“分享”：打开系统的分享窗口。文件要先换成系统认的样子，可能慢，在另一条线上做。

use windows::{
    ApplicationModel::DataTransfer::{DataRequestedEventArgs, DataTransferManager},
    Foundation::{TypedEventHandler, Uri},
    Storage::{IStorageItem, StorageFile, StorageFolder},
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize},
        UI::{Shell::IDataTransferManagerInterop, WindowsAndMessaging::{PostMessageW, SetForegroundWindow}},
    },
    core::{AgileReference, HSTRING, Interface, Ref, Result, factory},
};
use windows_collections::IIterable;

use super::{shelf::SHARED, shelf_rules::Item};

pub struct Ready {
    title: String,
    /// 在别的线上做的，用时再换成这条线能用的。
    files: Vec<AgileReference<IStorageItem>>,
    link: Option<String>,
    text: String,
}

pub fn prepare(window: HWND, all: Vec<Item>) {
    if all.is_empty() {
        return;
    }
    let window = window.0 as isize;
    std::thread::spawn(move || {
        // SAFETY: 这条线程自己的
        let started = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok();
        let file = |path: &str| -> Result<AgileReference<IStorageItem>> {
            let name = HSTRING::from(path);
            let item: IStorageItem = if std::path::Path::new(path).is_dir() { StorageFolder::GetFolderFromPathAsync(&name)?.join()?.cast()? } else { StorageFile::GetFileFromPathAsync(&name)?.join()?.cast()? };
            AgileReference::new(&item)
        };
        let ready = Ready {
            title: all[0].title(),
            files: all.iter().filter_map(|one| file(one.path.as_ref()?).ok()).collect(),
            link: all.iter().find_map(|one| one.link.clone()),
            text: all.iter().filter_map(|one| one.text.as_deref()).collect::<Vec<_>>().join("\r\n"),
        };
        let ready = Box::into_raw(Box::new(ready));
        // SAFETY: 送到了由窗口那边收，没送到就自己收
        unsafe {
            if PostMessageW(Some(HWND(window as _)), SHARED, WPARAM(0), LPARAM(ready as isize)).is_err() {
                drop(Box::from_raw(ready));
            }
            if started {
                RoUninitialize();
            }
        }
    });
}

/// 在窗口的线程上打开。用户刚点了按钮。
pub fn show(window: HWND, ready: Ready) -> Result<()> {
    let system = factory::<DataTransferManager, IDataTransferManagerInterop>()?;
    // SAFETY: 窗口是自己的，还开着
    let manager: DataTransferManager = unsafe { system.GetForWindow(window)? };
    let fill = move |asked: Ref<DataRequestedEventArgs>| -> Result<()> {
        let data = asked.ok()?.Request()?.Data()?;
        data.Properties()?.SetTitle(&HSTRING::from(&ready.title))?;
        if !ready.files.is_empty() {
            let files: Vec<Option<IStorageItem>> = ready.files.iter().filter_map(|one| one.resolve().ok()).map(Some).collect();
            let files: IIterable<IStorageItem> = files.into();
            data.SetStorageItemsReadOnly(&files)?;
        }
        if let Some(link) = &ready.link {
            data.SetWebLink(&Uri::CreateUri(&HSTRING::from(link))?)?;
        }
        if !ready.text.is_empty() {
            data.SetText(&HSTRING::from(&ready.text))?;
        }
        Ok(())
    };
    // 只管这一次，问过就不再听
    let mine = std::sync::Arc::new(std::sync::Mutex::new(None));
    let heard = mine.clone();
    let token = manager.DataRequested(&TypedEventHandler::new(move |sender: Ref<DataTransferManager>, asked| {
        let from = sender.as_ref().cloned();
        let done = fill(asked);
        if let (Some(manager), Some(token)) = (from, heard.lock().ok().and_then(|mut token| token.take())) {
            _ = manager.RemoveDataRequested(token);
        }
        done
    }))?;
    *mine.lock().unwrap_or_else(|e| e.into_inner()) = Some(token);
    // SAFETY: 同上；不在前面时系统不给开
    unsafe {
        _ = SetForegroundWindow(window);
        system.ShowShareUIForWindow(window)
    }
}
