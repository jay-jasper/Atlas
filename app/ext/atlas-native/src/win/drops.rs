//! 用户把文件拖进工具的界面：先记下这几个文件归它读写，再照常告诉它，和 Mac 的 `slot_mac.rs` 一样。没在真机上跑过。
//! 工具自己说“用户拖来了这个”不算数，只能在系统把东西交进来的这一刻看。NSH 没有留口子，所以它去登记收拖放的时候，在外面套一层。

use std::{ffi::c_void, sync::{Once, OnceLock}};

use nsh_platform_windows::AppView;
use windows::{
    Win32::{
        Foundation::{HWND, POINTL},
        System::{
            Com::{DVASPECT_CONTENT, FORMATETC, IDataObject, TYMED_HGLOBAL},
            LibraryLoader::{GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, GetModuleHandleExW},
            Memory::{PAGE_PROTECTION_FLAGS, PAGE_READWRITE, VirtualProtect},
            Ole::{CF_HDROP, DROPEFFECT, IDropTarget, IDropTarget_Impl, ReleaseStgMedium},
            SystemServices::MODIFIERKEYS_FLAGS,
        },
        UI::{Shell::HDROP, WindowsAndMessaging::GetParent},
    },
    core::{HRESULT, Interface, PCWSTR, Ref, Result},
};

use crate::guard::guard;

type Register = unsafe extern "system" fn(HWND, *mut c_void) -> HRESULT;
static REAL: OnceLock<Register> = OnceLock::new();

#[windows_core::implement(IDropTarget)]
struct Watched {
    window: HWND,
    real: IDropTarget,
}
impl IDropTarget_Impl for Watched_Impl {
    fn DragEnter(&self, data: Ref<IDataObject>, keys: MODIFIERKEYS_FLAGS, at: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        unsafe { self.real.DragEnter(data.as_ref(), keys, *at, effect) }
    }
    fn DragOver(&self, keys: MODIFIERKEYS_FLAGS, at: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        unsafe { self.real.DragOver(keys, *at, effect) }
    }
    fn DragLeave(&self) -> Result<()> {
        unsafe { self.real.DragLeave() }
    }
    fn Drop(&self, data: Ref<IDataObject>, keys: MODIFIERKEYS_FLAGS, at: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        guard("记下拖进来的文件", || {
            let tool = std::iter::successors(Some(self.window), |window| unsafe { GetParent(*window) }.ok()).find_map(super::super::whose);
            if let (Some(tool), Some(data)) = (tool, data.as_ref()) {
                crate::tools::works::hand(&tool, &serde_json::json!(files(data)));
            }
        });
        unsafe { self.real.Drop(data.as_ref(), keys, *at, effect) }
    }
}

fn files(data: &IDataObject) -> Vec<String> {
    let want = FORMATETC { cfFormat: CF_HDROP.0, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: -1, tymed: TYMED_HGLOBAL.0 as u32 };
    // SAFETY: 要的是 CF_HDROP，给的就是 HDROP；用完还给系统
    unsafe {
        let Ok(mut medium) = data.GetData(&want) else { return vec![] };
        let found = if medium.tymed == TYMED_HGLOBAL.0 as u32 { crate::clipboard::board::dropped(HDROP(medium.u.hGlobal.0)) } else { vec![] };
        ReleaseStgMedium(&mut medium);
        found
    }
}

/// 代替系统的 `RegisterDragDrop`：套上一层再交给系统。
unsafe extern "system" fn register(window: HWND, target: *mut c_void) -> HRESULT {
    let real = REAL.get().expect("先记下原来的才会换");
    // SAFETY: 系统规定这里是一个 IDropTarget，它还归叫的人，所以只借来加一次引用
    let Some(target) = (unsafe { IDropTarget::from_raw_borrowed(&target) }) else { return unsafe { real(window, target) } };
    let ours: IDropTarget = Watched { window, real: target.clone() }.into();
    // 系统自己会加引用，登记完我们的这份就可以放
    unsafe { real(window, ours.as_raw()) }
}

/// 开第一个引擎以前叫一次。没换成就只是拖进来的文件读不了，别的照常。
pub fn hear() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        if swap().is_none() {
            eprintln!("没能听到拖进来的文件");
        }
    });
}
fn swap() -> Option<()> {
    // SAFETY: NSH 和我们在同一个程序文件里，它一直载着；只改那一格，改完恢复原来的保护。这时还没有引擎，没人在叫它
    unsafe {
        let mut module = Default::default();
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, PCWSTR(AppView::hwnd as *const () as *const u16), &mut module).ok()?;
        let base = module.0 as *const u8;
        // 头里写着整个有多大：可选头的第 56 字节
        let head = base.add(0x3c).cast::<u32>().read_unaligned() as usize;
        let size = base.add(head + 24 + 56).cast::<u32>().read_unaligned() as usize;
        let at = super::imports_rules::cell(std::slice::from_raw_parts(base, size), "ole32.dll", "RegisterDragDrop")?;
        let cell = base.add(at).cast_mut().cast::<Register>();
        REAL.set(cell.read()).ok()?;
        let mut was = PAGE_PROTECTION_FLAGS::default();
        VirtualProtect(cell.cast(), size_of::<Register>(), PAGE_READWRITE, &mut was).ok()?;
        cell.write(register);
        _ = VirtualProtect(cell.cast(), size_of::<Register>(), was, &mut was);
    }
    Some(())
}
