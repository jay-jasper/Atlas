//! 光标是不是在密码框里。在的话不出声：Mac 上系统不把密码框里的按键告诉别人，这里要自己看。
//!
//! 只看“是不是密码框”这一项，不读里面的字。光标换地方时系统来说，不用每按一下都问。

use std::{
    sync::{
        atomic::{AtomicIsize, Ordering},
        mpsc::{self, Sender},
    },
    thread,
};

use windows::{
    Win32::{
        System::Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize},
        UI::{Accessibility::*, WindowsAndMessaging::GetForegroundWindow},
    },
    core::{Ref, Result, implement},
};

/// 光标在密码框里时，最前面的是哪个窗口；不在就是 0。
static WHERE: AtomicIsize = AtomicIsize::new(0);

/// 现在是不是在密码框里。换了窗口、新的那个又不说光标在哪的，不算。很快，听键盘时能叫。
pub fn typing() -> bool {
    let at = WHERE.load(Ordering::Relaxed);
    // SAFETY: 只问最前面是哪个窗口
    at != 0 && at == unsafe { GetForegroundWindow() }.0 as isize
}
fn note(field: Option<&IUIAutomationElement>) {
    // SAFETY: 这一项已经跟着一起拿来了，不用再去问那个应用
    let secret = field.is_some_and(|field| unsafe { field.CachedIsPassword() }.is_ok_and(|yes| yes.as_bool()));
    // SAFETY: 只问最前面是哪个窗口
    WHERE.store(if secret { unsafe { GetForegroundWindow() }.0 as isize } else { 0 }, Ordering::Relaxed);
}

#[implement(IUIAutomationFocusChangedEventHandler)]
struct Moved;
impl IUIAutomationFocusChangedEventHandler_Impl for Moved_Impl {
    fn HandleFocusChangedEvent(&self, field: Ref<IUIAutomationElement>) -> Result<()> {
        note(field.as_ref());
        Ok(())
    }
}

/// 看着光标，放掉就不看了。
pub struct Watch(#[expect(dead_code, reason = "放掉它，那条线就走")] Sender<()>);
pub fn watch() -> Watch {
    let (stay, gone) = mpsc::channel();
    thread::spawn(move || {
        // SAFETY: 这条线自己的，登记的在走之前取消，对象先放掉再收尾
        unsafe {
            if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
                return;
            }
            let start = || -> Result<_> {
                let eyes: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
                let wants = eyes.CreateCacheRequest()?;
                wants.AddProperty(UIA_IsPasswordPropertyId)?;
                let moved: IUIAutomationFocusChangedEventHandler = Moved.into();
                eyes.AddFocusChangedEventHandler(&wants, &moved)?;
                note(eyes.GetFocusedElementBuildCache(&wants).ok().as_ref());
                Ok((eyes, moved))
            };
            // 看不了就照常出声
            if let Ok((eyes, moved)) = start() {
                _ = gone.recv();
                _ = eyes.RemoveFocusChangedEventHandler(&moved);
            }
            WHERE.store(0, Ordering::Relaxed);
            CoUninitialize();
        }
    });
    Watch(stay)
}
