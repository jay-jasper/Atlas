//! 主界面左上角的红绿灯：淡入、淡出。
use std::cell::Cell;

use block2::RcBlock;
use objc2::{MainThreadMarker, msg_send, rc::Retained};
use objc2_app_kit::{NSAnimationContext, NSApplication, NSButton, NSWindow, NSWindowButton};

thread_local! {
    /// 现在要不要显示。淡出做完时再看一眼，中途又要显示就不藏。
    static SHOWN: Cell<bool> = const { Cell::new(true) };
}

fn buttons(window: &NSWindow) -> impl Iterator<Item = Retained<NSButton>> {
    [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton].into_iter().filter_map(|kind| window.standardWindowButton(kind))
}

/// `seconds` 是 0 就马上变。
pub fn show(mtm: MainThreadMarker, title: &str, on: bool, seconds: f64) {
    SHOWN.set(on);
    let Some(window) = NSApplication::sharedApplication(mtm).windows().iter().find(|w| w.title().to_string() == title && w.standardWindowButton(NSWindowButton::CloseButton).is_some()) else { return };
    if on {
        for button in buttons(&window).filter(|button| button.isHidden()) {
            button.setAlphaValue(0.0);
            button.setHidden(false);
        }
    }
    let fading = window.clone();
    let change = RcBlock::new(move |context: std::ptr::NonNull<NSAnimationContext>| {
        // SAFETY: 系统在这次调用里给的，用完就还
        unsafe { context.as_ref() }.setDuration(seconds);
        for button in buttons(&fading) {
            // SAFETY: `animator` 是每个视图都有的，返回的代理和原来的视图收同样的消息
            unsafe {
                let animator: Retained<NSButton> = msg_send![&*button, animator];
                animator.setAlphaValue(if on { 1.0 } else { 0.0 });
            }
        }
    });
    // 透明了仍然接得到点击，会挡住下面的搜索框，所以要真的藏起来。藏好再变回不透明：
    // 按钮是全透明的，系统就不肯最小化和关闭窗口，⌘M、⌘W 都没反应
    let done = RcBlock::new(move || {
        if !SHOWN.get() {
            for button in buttons(&window) {
                button.setHidden(true);
                button.setAlphaValue(1.0);
            }
        }
    });
    NSAnimationContext::runAnimationGroup_completionHandler(&change, Some(&done));
}
