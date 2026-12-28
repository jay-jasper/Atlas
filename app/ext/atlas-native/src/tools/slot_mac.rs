//! 工具的界面怎么放进面板，和主线程，Mac 上的写法。Windows 的在 `win/slot.rs`。

use std::{rc::Rc, time::Duration};

use dispatch2::{DispatchQoS, DispatchQueue, DispatchTime, GlobalQueueIdentifier};
use nsh_core::JsonValue as Value;
use nsh_platform_macos::{
    AppOptions, AppView, ComponentContext, Components, NativeComponent,
    objc2::{MainThreadMarker, MainThreadOnly, rc::Retained},
    objc2_app_kit::{NSAutoresizingMaskOptions, NSView},
    objc2_foundation::{NSActivityOptions, NSPoint, NSProcessInfo, NSRect, NSSize, NSString},
};

/// 证明现在在主线程上。
pub type Main = MainThreadMarker;

/// 在主线程上做，不等它做完。
pub fn on_main(f: impl FnOnce(Main) + Send + 'static) {
    DispatchQueue::main().exec_async(move || f(MainThreadMarker::new().expect("主线程")));
}

/// 过一会儿在主线程上做。
pub fn later(after: Duration, f: impl FnOnce(Main) + Send + 'static) {
    _ = DispatchQueue::main().after(DispatchTime::NOW.time(after.as_nanos() as i64), move || f(MainThreadMarker::new().expect("主线程")));
}

/// 马上在别的线程上做，给跟手的事用。
pub fn aside(f: impl FnOnce() + Send + 'static) {
    DispatchQueue::global_queue(GlobalQueueIdentifier::QualityOfService(DispatchQoS::UserInteractive)).exec_async(f);
}

pub fn make(main: Main, options: AppOptions) -> Result<Rc<AppView>, String> {
    let view = AppView::new(main, options);
    view.register_component("atlas.tool", Rc::new(move |_: ComponentContext| -> Box<dyn NativeComponent> {
        Box::new(Nothing(plain_view(main)))
    }));
    crate::controls::register(|name, factory| view.register_component(name, factory));
    Ok(view)
}

pub fn detach(engine: &AppView) {
    engine.view().removeFromSuperview();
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

impl Drop for Slot {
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
