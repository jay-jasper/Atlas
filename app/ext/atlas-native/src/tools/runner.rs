//! 每个工具一个引擎。引擎都在主线程上建和停。

use std::{
    cell::RefCell,
    collections::HashMap,
    path::Path,
    rc::Rc,
    sync::{LazyLock, Mutex},
};

use dispatch2::DispatchQueue;
use nsh_core::JsonValue as Value;
use nsh_platform_macos::{
    AppOptions, AppView, AssetBase, Bundle, ComponentContext, Components, NativeComponent,
    objc2::{MainThreadMarker, MainThreadOnly, rc::Retained},
    objc2_app_kit::{NSAutoresizingMaskOptions, NSView},
    objc2_foundation::{NSActivityOptions, NSPoint, NSProcessInfo, NSRect, NSSize, NSString},
};
use serde_json::{Map, json};

use super::{calls, emit, permissions, with_store};

const MEMORY: usize = 128 << 20;

thread_local! {
    /// 只在主线程上用。
    static ENGINES: RefCell<HashMap<String, Rc<AppView>>> = RefCell::default();
}

/// 在主线程上做，不等它做完。
pub fn on_main(f: impl FnOnce(MainThreadMarker) + Send + 'static) {
    DispatchQueue::main().exec_async(move || f(MainThreadMarker::new().expect("主线程")));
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
        let Some(engine) = engine(self.mtm, id) else { return };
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

/// 正在运行的引擎，没有就启动。起不来返回 `None`，并告诉界面。
fn engine(mtm: MainThreadMarker, id: &str) -> Option<Rc<AppView>> {
    if let Some(running) = ENGINES.with_borrow(|all| all.get(id).cloned()) {
        return Some(running);
    }
    match start(mtm, id) {
        Ok(view) => {
            ENGINES.with_borrow_mut(|all| all.insert(id.to_owned(), view.clone()));
            remember_running();
            Some(view)
        }
        Err(error) => {
            emit(id, "failed", json!({ "reason": error }));
            None
        }
    }
}

fn start(mtm: MainThreadMarker, id: &str) -> Result<Rc<AppView>, String> {
    let (folder, data, caps) = with_store(|store| {
        let tool = store.get(id).filter(|t| t.enabled).ok_or("off")?;
        let manifest = tool.manifest.as_ref().ok_or("manifest")?;
        Ok::<_, String>((tool.folder.clone(), store.data_dir(id), permissions::capabilities(manifest, &tool.grants)))
    })??;
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    let code = std::fs::read_to_string(folder.join("bundle.js")).map_err(|e| e.to_string())?;
    let view = AppView::new(mtm, options(id, &folder, &data));
    view.register_component("atlas.tool", Rc::new(move |_: ComponentContext| -> Box<dyn NativeComponent> {
        Box::new(Nothing(plain_view(mtm)))
    }));
    crate::controls::register(|name, factory| view.register_component(name, factory));
    let host = view.host();
    host.set_params(PARAMS.lock().unwrap_or_else(|e| e.into_inner()).clone());
    for (call, _) in permissions::CALLS {
        let id = id.to_owned();
        host.handle(*call, move |mut request| {
            let data = request.take_data();
            calls::answer(&id, call, data, Box::new(move |result| request.reply(result)));
        });
    }
    let bundle = Bundle::source(code).with_app_id(Some(id)).with_capabilities_json(Some(&caps.to_string()))?;
    view.load(bundle.into());
    Ok(view)
}

fn options(id: &str, folder: &Path, data: &Path) -> AppOptions {
    let mut options = AppOptions {
        app_id: id.to_owned(),
        data_dir: Some(data.to_owned()),
        asset_base: Some(AssetBase::Directory(folder.to_owned())),
        ..AppOptions::default()
    };
    options.limits.memory_bytes = MEMORY;
    options
}

fn remember_running() {
    let ids = ENGINES.with_borrow(|all| all.keys().cloned().collect());
    if let Ok(Err(error)) = with_store(|store| store.set_running(ids)) {
        eprintln!("记不下正在运行的工具：{error}");
    }
}

/// 每个工具启动时就能读到的东西：语言、主题颜色。
static PARAMS: LazyLock<Mutex<Map<String, Value>>> = LazyLock::new(Mutex::default);

/// 换了语言或主题，正在运行的也告诉它们。
pub fn set_look(look: Map<String, Value>) {
    *PARAMS.lock().unwrap_or_else(|e| e.into_inner()) = look.clone();
    on_main(move |_| {
        for engine in ENGINES.with_borrow(|all| all.values().cloned().collect::<Vec<_>>()) {
            let _ = engine.host().send("look", Value::Object(look.clone()));
        }
    });
}

/// 给工具发一件事，没在运行就先启动。
pub fn send(id: String, name: String, data: Value) {
    on_main(move |mtm| {
        if let Some(Err(error)) = engine(mtm, &id).map(|engine| engine.host().send(name, data)) {
            eprintln!("发给 {id} 失败：{error}");
        }
    });
}

/// 设置改了。没在运行的，下次启动自己会读。
pub fn settings_changed(id: String) {
    on_main(move |_| {
        let Some(engine) = ENGINES.with_borrow(|all| all.get(&id).cloned()) else { return };
        if let Ok(Some(values)) = with_store(|store| store.get(&id).map(|t| t.setting_values())) {
            let _ = engine.host().send("settings", json!(values));
        }
    });
}

/// 停掉。没在运行就什么都不做。
pub fn stop(id: String) {
    on_main(move |_| {
        if let Some(engine) = ENGINES.with_borrow_mut(|all| all.remove(&id)) {
            engine.stop();
            engine.view().removeFromSuperview();
            calls::decided(&id, None);
            crate::windows::forget(&id);
            crate::clipboard::forget(&id);
            crate::expand::forget(&id);
            crate::queue::forget(&id);
            remember_running();
        }
    });
}
