//! 工具的界面怎么放进面板，和主线程，Mac 上的写法。Windows 的在 `win/slot.rs`。

use std::{rc::Rc, sync::OnceLock, time::Duration};

use dispatch2::{DispatchQoS, DispatchQueue, DispatchTime, GlobalQueueIdentifier};
use nsh_core::JsonValue as Value;
use nsh_platform_macos::{
    AppOptions, AppView, ComponentContext, Components, NativeComponent,
    objc2::{MainThreadMarker, MainThreadOnly, Message, msg_send, rc::Retained, runtime::{AnyClass, AnyObject, Bool, Imp, Sel}, sel},
    objc2_app_kit::{NSAutoresizingMaskOptions, NSPasteboard, NSView},
    objc2_foundation::{NSActivityOptions, NSPoint, NSProcessInfo, NSRect, NSSize, NSString},
};

use crate::{clipboard::board::{FILE, path_in}, guard::guard};

/// 证明现在在主线程上。
pub type Main = MainThreadMarker;

/// 在主线程上做，不等它做完。
pub fn on_main(f: impl FnOnce(Main) + Send + 'static) {
    DispatchQueue::main().exec_async(move || _ = guard("主线程上的一件事", || f(MainThreadMarker::new().expect("主线程"))));
}

/// 过一会儿在主线程上做。
pub fn later(after: Duration, f: impl FnOnce(Main) + Send + 'static) {
    _ = DispatchQueue::main().after(DispatchTime::NOW.time(after.as_nanos() as i64), move || _ = guard("主线程上的一件事", || f(MainThreadMarker::new().expect("主线程"))));
}

/// 马上在别的线程上做，给跟手的事用。
pub fn aside(f: impl FnOnce() + Send + 'static) {
    DispatchQueue::global_queue(GlobalQueueIdentifier::QualityOfService(DispatchQoS::UserInteractive)).exec_async(|| _ = guard("跟手的一件事", f));
}

pub fn make(main: Main, options: AppOptions) -> Result<Rc<AppView>, String> {
    let view = AppView::new(main, options);
    view.register_component("atlas.tool", Rc::new(move |_: ComponentContext| -> Box<dyn NativeComponent> {
        Box::new(Nothing(plain_view(main)))
    }));
    crate::controls::register(|name, factory| view.register_component(name, factory));
    hear_drops();
    Ok(view)
}

pub fn detach(engine: &AppView) {
    engine.view().removeFromSuperview();
}

type Drop = unsafe extern "C-unwind" fn(&NSView, Sel, &AnyObject) -> Bool;
static DROP: OnceLock<Drop> = OnceLock::new();

/// 用户把文件拖进工具的界面：先记下这几个文件归它读写，再照常告诉它。
/// 工具自己说“用户拖来了这个”不算数，只能在系统把东西交进来的这一刻看。
extern "C-unwind" fn dropped(view: &NSView, name: Sel, info: &AnyObject) -> Bool {
    guard("记下拖进来的文件", || {
        let mut at = Some(view.retain());
        let tool = std::iter::from_fn(|| {
            let now = at.take()?;
            at = unsafe { now.superview() };
            Some(now)
        }).find_map(|view| super::whose(&view));
        let Some(tool) = tool else { return };
        let board: Retained<NSPasteboard> = unsafe { msg_send![info, draggingPasteboard] };
        let files = board.pasteboardItems().map(|items| items.iter().filter_map(|item| path_in(&[(FILE.to_owned(), item.dataForType(&NSString::from_str(FILE))?.to_vec())])).collect::<Vec<_>>()).unwrap_or_default();
        crate::tools::works::hand(&tool, &serde_json::json!(files));
    });
    DROP.get().map_or(Bool::NO, |old| unsafe { old(view, name, info) })
}
fn hear_drops() {
    DROP.get_or_init(|| {
        let class = AnyClass::get(c"NshView").expect("NSH 的视图");
        let method = class.instance_method(sel!(performDragOperation:)).expect("NSH 收拖放");
        // SAFETY: 参数和返回照 `NSDraggingDestination` 写，原来的那个照样会被叫到。
        unsafe {
            let old = method.set_implementation(std::mem::transmute::<extern "C-unwind" fn(&NSView, Sel, &AnyObject) -> Bool, Imp>(dropped));
            std::mem::transmute::<Imp, Drop>(old)
        }
    });
}

/// 面板里画工具界面的地方。换到别的工具、面板收起，引擎都不停。
struct Slot {
    view: Retained<NSView>,
    mtm: MainThreadMarker,
}

impl NativeComponent for Slot {
    fn view(&self) -> Retained<NSView> {
        self.view.clone()
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        if name != "tool" {
            return;
        }
        self.clear();
        let Some(id) = value.and_then(Value::as_str).filter(|id| !id.is_empty()) else { return };
        let Some(engine) = super::engine(self.mtm, id) else { return };
        let inner = engine.view();
        inner.setFrame(self.view.bounds());
        self.view.addSubview(&inner);
    }

    fn focus(&mut self, _: nsh_platform_macos::FocusDirection) -> bool {
        let inner = self.view.subviews().firstObject().and_then(|v| v.subviews().firstObject());
        inner.zip(self.view.window()).is_some_and(|(view, window)| window.makeFirstResponder(Some(&view)))
    }
}

impl Slot {
    fn clear(&self) {
        for inner in self.view.subviews() {
            inner.removeFromSuperview();
        }
    }
}

impl std::ops::Drop for Slot {
    fn drop(&mut self) {
        self.clear();
    }
}

fn plain_view(mtm: MainThreadMarker) -> Retained<NSView> {
    let view = NSView::initWithFrame(NSView::alloc(mtm), NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0)));
    view.setAutoresizesSubviews(true);
    view.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    view
}

pub fn register(components: &Components) {
    // 没有窗口开着时，系统会让后台应用打盹，剪贴板和同步就会漏或者慢
    let activity = NSProcessInfo::processInfo().beginActivityWithOptions_reason(
        NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
        &NSString::from_str("listening for copies and shortcuts"),
    );
    std::mem::forget(activity);
    components.register("atlas.tool", Rc::new(|_: ComponentContext| -> Box<dyn NativeComponent> {
        let mtm = MainThreadMarker::new().expect("主线程");
        Box::new(Slot { view: plain_view(mtm), mtm })
    }));
}

/// 工具引擎里没有这个组件，不然一个工具能把别的工具画出来。
struct Nothing(Retained<NSView>);
impl NativeComponent for Nothing {
    fn view(&self) -> Retained<NSView> {
        self.0.clone()
    }
    fn set_prop(&mut self, _: &str, _: Option<&Value>) {}
}
