//! 工具的悬浮窗里 NSH 做不到的几样：垫在别的窗口后面、垫到桌面上、跟着指针走，和问指针、光标在哪。
//! 坐标一律从主屏左上角算起。

use std::{cell::RefCell, ptr::NonNull};

use block2::RcBlock;
use objc2::{MainThreadMarker, rc::{Retained, Weak}, runtime::AnyObject};
use objc2_app_kit::{NSApplication, NSEvent, NSEventMask, NSScreen, NSWindow, NSWindowCollectionBehavior, NSWindowOrderingMode};
use objc2_core_graphics::{CGWindowLevelForKey, CGWindowLevelKey};
use objc2_foundation::NSPoint;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{tools::{calls::Reply, runner::on_main}, windows::ax};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wanted {
    /// 刚打开时的标题，SDK 随机起的，只用来认出是哪个窗口。
    window: String,
    /// 垫在这个窗口后面。
    under: Option<u32>,
    /// 垫在桌面图标下面。
    #[serde(default)]
    desktop: bool,
    /// 跟着指针走，左上角离指针多远。
    follow: Option<(f64, f64)>,
}

struct Following {
    window: Weak<NSWindow>,
    by: (f64, f64),
}
thread_local! {
    static FOLLOWING: RefCell<Vec<Following>> = RefCell::default();
    static EARS: RefCell<Vec<Retained<AnyObject>>> = RefCell::default();
}

fn top(mtm: MainThreadMarker) -> f64 {
    NSScreen::screens(mtm).firstObject().map_or(0.0, |screen| screen.frame().size.height)
}

/// 指针在哪；有光标的给光标的框，应用不说就给它最前面的窗口。
pub fn spot(what: &str, reply: Reply) {
    if what == "caret" {
        // 问别的应用可能要等，不占主线程
        std::thread::spawn(move || reply(Ok(ax::typing_at().map_or(Value::Null, |found| {
            let (kind, r) = match found { ax::Typing::Caret(r) => ("caret", r), ax::Typing::Window(r) => ("window", r) };
            json!({ "kind": kind, "x": r.x, "y": r.y, "width": r.w, "height": r.h })
        }))));
        return;
    }
    on_main(move |mtm| {
        let at = NSEvent::mouseLocation();
        reply(Ok(json!({ "kind": "pointer", "x": at.x, "y": top(mtm) - at.y, "width": 0, "height": 0 })));
    });
}

/// 马上照着摆。窗口已经关了就是 `false`。
pub fn place(wanted: Wanted, reply: Reply) {
    on_main(move |mtm| {
        let Some(window) = NSApplication::sharedApplication(mtm).windows().iter().find(|window| window.title().to_string() == wanted.window) else { return reply(Ok(json!(false))) };
        if wanted.desktop {
            window.setLevel(CGWindowLevelForKey(CGWindowLevelKey::DesktopWindowLevelKey) as isize);
            window.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::Stationary | NSWindowCollectionBehavior::IgnoresCycle);
        }
        if let Some(under) = wanted.under {
            window.setLevel(0);
            window.orderWindow_relativeTo(NSWindowOrderingMode::Below, under as isize);
        }
        if let Some(by) = wanted.follow {
            FOLLOWING.with_borrow_mut(|all| all.push(Following { window: Weak::from_retained(&window), by }));
            listen();
            step(mtm);
        }
        reply(Ok(json!(true)));
    });
}

/// 有窗口要跟才听，最后一个关了就不听。
fn listen() {
    if EARS.with_borrow(|ears| !ears.is_empty()) {
        return;
    }
    let moved = NSEventMask::MouseMoved | NSEventMask::LeftMouseDragged | NSEventMask::RightMouseDragged | NSEventMask::OtherMouseDragged;
    let go = || MainThreadMarker::new().map_or((), step);
    let away = RcBlock::new(move |_: NonNull<NSEvent>| go());
    let here = RcBlock::new(move |event: NonNull<NSEvent>| { go(); event.as_ptr() });
    // SAFETY: 本地的那个把收到的事件原样还回去
    let ears = [NSEvent::addGlobalMonitorForEventsMatchingMask_handler(moved, &away), unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(moved, &here) }];
    EARS.set(ears.into_iter().flatten().collect());
}
fn step(_: MainThreadMarker) {
    let at = NSEvent::mouseLocation();
    let left = FOLLOWING.with_borrow_mut(|all| {
        all.retain(|one| {
            let Some(window) = one.window.load().filter(|window| window.isVisible()) else { return false };
            let place = NSPoint::new(at.x + one.by.0, at.y - one.by.1);
            window.setFrameTopLeftPoint(place);
            true
        });
        all.len()
    });
    if left == 0 {
        // 在它自己的回调里不能拆
        on_main(|_| if FOLLOWING.with_borrow(Vec::is_empty) {
            // SAFETY: 都是上面登记时系统给的
            EARS.take().iter().for_each(|ear| unsafe { NSEvent::removeMonitor(ear) });
        });
    }
}
