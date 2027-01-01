//! 移到回收站，还能放回来：系统做完会说新的一份在哪，记下来，撤销时搬回原处。

use std::{cell::RefCell, fs, path::{Path, PathBuf}, rc::Rc};

use tool::{Problem, Result};
use windows::{
    Win32::{System::Com::*, UI::Shell::*},
    core::{HRESULT, HSTRING, PCWSTR, Ref, implement},
};

use super::wrong;

#[implement(IFileOperationProgressSink)]
struct Hear(Rc<RefCell<Option<PathBuf>>>);
type Did = windows::core::Result<()>;
impl IFileOperationProgressSink_Impl for Hear_Impl {
    fn PostDeleteItem(&self, _: u32, _: Ref<IShellItem>, done: HRESULT, made: Ref<IShellItem>) -> Did {
        if done.is_ok() && let Some(item) = made.as_ref() {
            // SAFETY: 拿到的字用完还给系统
            unsafe {
                let path = item.GetDisplayName(SIGDN_FILESYSPATH)?;
                *self.0.borrow_mut() = path.to_string().ok().map(PathBuf::from);
                CoTaskMemFree(Some(path.0.cast_const().cast()));
            }
        }
        Ok(())
    }
    fn StartOperations(&self) -> Did { Ok(()) }
    fn FinishOperations(&self, _: HRESULT) -> Did { Ok(()) }
    fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn PreMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn PreCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn PreDeleteItem(&self, _: u32, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Did { Ok(()) }
    fn PostNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: &PCWSTR, _: u32, _: HRESULT, _: Ref<IShellItem>) -> Did { Ok(()) }
    fn UpdateProgress(&self, _: u32, _: u32) -> Did { Ok(()) }
    fn ResetTimer(&self) -> Did { Ok(()) }
    fn PauseTimer(&self) -> Did { Ok(()) }
    fn ResumeTimer(&self) -> Did { Ok(()) }
}
/// 返回它在回收站里的位置，放回来时要用。
pub fn trash(file: &Path) -> Result<PathBuf> {
    crate::shots::there(file)?;
    let place = Rc::new(RefCell::new(None));
    // SAFETY: 都在这条线上做完才返回
    unsafe {
        let job: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL).map_err(wrong)?;
        // 放不进回收站的会问用户，不会悄悄彻底删掉
        job.SetOperationFlags(FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_WANTNUKEWARNING | FOF_SILENT | FOF_NOERRORUI | FILEOPERATION_FLAGS(FOFX_RECYCLEONDELETE.0)).map_err(wrong)?;
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(file), None).map_err(wrong)?;
        let hear: IFileOperationProgressSink = Hear(place.clone()).into();
        job.DeleteItem(&item, &hear).map_err(wrong)?;
        job.PerformOperations().map_err(wrong)?;
    }
    if file.exists() { return Err(Problem::new("无法移到回收站，文件可能正被其他程序使用", "Couldn’t move it to the Recycle Bin. Another program may be using it")) }
    Ok(place.take().unwrap_or_default())
}
/// 放回原处。那里已经有了就不盖掉。
pub fn back(from: &Path, to: &Path) -> Result<()> {
    if !from.exists() { return Err(Problem::new("文件已不在回收站中", "The file is no longer in the Recycle Bin")) }
    if to.exists() { return Err(Problem::new("原位置已有同名文件", "There’s already a file with that name in the original place")) }
    fs::rename(from, to)?;
    // 回收站给每个文件另记了一条：`$R…` 是文件，`$I…` 是记录
    if let Some(rest) = from.file_name().and_then(|n| n.to_str()?.strip_prefix("$R").map(str::to_owned)) { let _ = fs::remove_file(from.with_file_name(format!("$I{rest}"))); }
    Ok(())
}
