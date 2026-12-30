//! 会拦下键盘鼠标的那几处共用（只有 Mac）。用户关掉“辅助功能”以后，系统还把事件交过来，却不收还回去的，
//! 整台电脑的按键和点击就都没反应了。所以权限一有变动就先松手，确认还准才接着拦。

use std::{cell::RefCell, ffi::c_void, ptr::{NonNull, null, null_mut}, sync::{Mutex, Once, PoisonError}};

use objc2_core_foundation::{
    CFDictionary, CFMachPort, CFNotificationCenter, CFNotificationName, CFNotificationSuspensionBehavior, CFRetained, CFRunLoop, CFString,
    kCFRunLoopDefaultMode,
};
use objc2_core_graphics::{CGEvent, CGEventTapCallBack, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventTapProxy, CGEventType};

struct Port(CFRetained<CFMachPort>);
// 只拿来开关和作废，系统准许在别的线程上做
unsafe impl Send for Port {}

/// 正拦着的，权限一变全部先松开。
static HOLDING: Mutex<Vec<Port>> = Mutex::new(Vec::new());

fn holding() -> std::sync::MutexGuard<'static, Vec<Port>> {
    HOLDING.lock().unwrap_or_else(PoisonError::into_inner)
}

unsafe extern "C-unwind" fn pass(_: CGEventTapProxy, _: CGEventType, event: NonNull<CGEvent>, _: *mut c_void) -> *mut CGEvent {
    event.as_ptr()
}

fn create(mask: u64, heard: CGEventTapCallBack) -> Option<CFRetained<CFMachPort>> {
    let (at, place) = (CGEventTapLocation::SessionEventTap, CGEventTapPlacement::HeadInsertEventTap);
    unsafe { CGEvent::tap_create(at, place, CGEventTapOptions::Default, mask, heard, null_mut()) }
}

/// 系统现在还准不准拦。`AXIsProcessTrusted` 关掉以后可能还说准，试着建一个什么都不听的才准，一次不到 0.1 毫秒。
fn allowed() -> bool {
    create(0, Some(pass)).map(|probe| probe.invalidate()).is_some()
}

unsafe extern "C-unwind" fn changed(
    _: *mut CFNotificationCenter, _: *mut c_void, _: *const CFNotificationName, _: *const c_void, _: *const CFDictionary,
) {
    let_go();
}

fn let_go() {
    holding().iter().for_each(|port| CGEvent::tap_enable(&port.0, false));
}

fn follow() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let name = CFString::from_static_str("com.apple.tcc.access.changed");
        let now = CFNotificationSuspensionBehavior::DeliverImmediately;
        if let Some(center) = CFNotificationCenter::distributed_center() {
            unsafe { center.add_observer(null(), Some(changed), Some(&name), null(), now) };
        }
    });
}

/// 一条线程上的一个监听。
pub struct Tap(RefCell<Option<CFRetained<CFMachPort>>>);

impl Tap {
    pub const fn new() -> Self {
        Self(RefCell::new(None))
    }

    /// 在这条线上拦；系统不让就是 `false`。每隔一两秒叫一次：松开过的，还准就重新拦上，不准就拆掉。
    pub fn listen(&self, mask: u64, heard: CGEventTapCallBack) -> bool {
        let on = self.0.borrow().as_ref().is_some_and(|port| CGEvent::tap_is_enabled(port));
        if on && allowed() {
            return true;
        }
        self.stop();
        follow();
        let Some(port) = create(mask, heard) else { return false };
        let source = CFMachPort::new_run_loop_source(None, Some(&port), 0);
        _ = CFRunLoop::current().map(|r| r.add_source(source.as_deref(), unsafe { kCFRunLoopDefaultMode }));
        holding().push(Port(port.clone()));
        self.0.replace(Some(port));
        true
    }

    /// 系统嫌慢停掉时用。还准才重开，不准就留着不动，等下一次 `listen` 拆掉。
    pub fn wake(&self) {
        if allowed() {
            _ = self.0.borrow().as_ref().map(|port| CGEvent::tap_enable(port, true));
        }
    }

    pub fn stop(&self) {
        let Some(port) = self.0.take() else { return };
        holding().retain(|held| held.0 != port);
        port.invalidate();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 权限一变就松手；还准的话，下一次 `listen` 自己接上。没给测试程序权限的电脑上只看“拿不到就说拿不到”。
    #[test]
    fn lets_go_when_access_changes_and_comes_back() {
        let tap = Tap::new();
        // 空的，不碰测试电脑上的按键
        if !tap.listen(0, Some(pass)) {
            assert!(!allowed());
            return;
        }
        let on = || tap.0.borrow().as_ref().is_some_and(|port| CGEvent::tap_is_enabled(port));
        assert!(on());
        let_go();
        assert!(!on());
        assert!(tap.listen(0, Some(pass)) && on());
        tap.stop();
        assert!(holding().is_empty());
    }
}
