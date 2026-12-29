//! 真的 Mac 控件：按钮、开关、下拉菜单、系统符号。
//!
//! 它们只管样子和鼠标。名字、角色、状态和键盘由外面的容器说，所以这里不再报给读屏，免得念两遍。

use std::{cell::{Cell, RefCell}, rc::Rc};

use nsh_platform_macos::{ComponentContext, ComponentFactory, NativeComponent};
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, NSObject},
    sel,
};
use objc2_app_kit::{
    NSAccessibility, NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSButton, NSColor, NSControl,
    NSControlStateValueOff, NSControlStateValueOn, NSFontWeightMedium, NSImage, NSImageScaling, NSImageSymbolConfiguration, NSImageView, NSPopUpButton,
    NSSwitch, NSView,
};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
use serde_json::{Value, json};

type Action = Box<dyn Fn()>;

define_class!(
    // SAFETY: NSObject 对子类没有要求；没有实现 Drop。
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = RefCell<Option<Action>>]
    struct Target;

    impl Target {
        #[unsafe(method(fire:))]
        fn fire(&self, _: Option<&AnyObject>) {
            if let Some(action) = self.ivars().borrow().as_ref() {
                action();
            }
        }
    }
);

/// 控件不留住 target，所以要和控件放在一起。
fn target(mtm: MainThreadMarker, control: &NSControl, action: impl Fn() + 'static) -> Retained<Target> {
    let this = Target::alloc(mtm).set_ivars(RefCell::new(Some(Box::new(action))));
    let this: Retained<Target> = unsafe { msg_send![super(this), init] };
    unsafe {
        control.setTarget(Some(&this));
        control.setAction(Some(sel!(fire:)));
    }
    control.setAccessibilityElement(false);
    if let Some(cell) = control.cell() {
        cell.setAccessibilityElement(false);
    }
    this
}

/// 面板的主题可以和系统的深浅不一样，控件要跟着主题。
fn dress(view: &NSView, value: Option<&Value>) {
    let name = value.and_then(Value::as_bool).map(|dark| unsafe { if dark { NSAppearanceNameDarkAqua } else { NSAppearanceNameAqua } });
    view.setAppearance(name.and_then(NSAppearance::appearanceNamed).as_deref());
}

/// 告诉排版系统这个控件自己要多大。
fn measure(view: &NSView, context: &ComponentContext) {
    let size = view.fittingSize();
    context.set_size(size.width.ceil() as f32, size.height.ceil() as f32);
}

fn text(value: Option<&Value>) -> &str {
    value.and_then(Value::as_str).unwrap_or_default()
}

struct Button {
    view: Retained<NSButton>,
    context: ComponentContext,
    _target: Retained<Target>,
}

impl Button {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Self {
        let view = unsafe { NSButton::buttonWithTitle_target_action(&NSString::new(), None, None, mtm) };
        let sender = context.clone();
        let target = target(mtm, &view, move || sender.emit("fire", Value::Null));
        Self { view, context, _target: target }
    }
}

impl NativeComponent for Button {
    fn view(&self) -> Retained<NSView> {
        Retained::into_super(Retained::into_super(self.view.clone()))
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        match name {
            "title" => self.view.setTitle(&NSString::from_str(text(value))),
            "primary" => self.view.setBezelColor(value.and_then(Value::as_bool).unwrap_or_default().then(NSColor::controlAccentColor).as_deref()),
            "dark" => return dress(&self.view, value),
            _ => return,
        }
        measure(&self.view, &self.context);
    }
}

struct Switch {
    view: Retained<NSSwitch>,
    on: Rc<Cell<bool>>,
    _target: Retained<Target>,
}

impl Switch {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Self {
        let view = NSSwitch::new(mtm);
        measure(&view, &context);
        let on = Rc::new(Cell::new(false));
        let was = on.clone();
        let target = target(mtm, &view, move || context.emit("change", json!({ "on": !was.get() })));
        Self { view, on, _target: target }
    }

    fn show(&self) {
        self.view.setState(if self.on.get() { NSControlStateValueOn } else { NSControlStateValueOff });
    }
}

impl NativeComponent for Switch {
    fn view(&self) -> Retained<NSView> {
        Retained::into_super(Retained::into_super(self.view.clone()))
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        match name {
            "on" => {
                self.on.set(value.and_then(Value::as_bool).unwrap_or_default());
                self.show();
            }
            "dark" => dress(&self.view, value),
            _ => {}
        }
    }

    /// 点了以后没改成，例如系统不让：回到真实的状态。
    fn command(&mut self, name: &str, _: &Value) {
        if name == "settle" {
            self.show();
        }
    }
}

struct Choice {
    view: Retained<NSPopUpButton>,
    context: ComponentContext,
    items: Rc<RefCell<Vec<String>>>,
    value: String,
    _target: Retained<Target>,
}

impl Choice {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Self {
        let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(120.0, 24.0));
        let view = NSPopUpButton::initWithFrame_pullsDown(NSPopUpButton::alloc(mtm), frame, false);
        let items: Rc<RefCell<Vec<String>>> = Rc::default();
        let (sender, menu, all) = (context.clone(), view.clone(), items.clone());
        let target = target(mtm, &view, move || {
            let chosen = usize::try_from(menu.indexOfSelectedItem()).ok().and_then(|i| all.borrow().get(i).cloned());
            if let Some(value) = chosen {
                sender.emit("change", json!({ "value": value }));
            }
        });
        Self { view, context, items, value: String::new(), _target: target }
    }

    fn show(&self) {
        if let Some(at) = self.items.borrow().iter().position(|v| *v == self.value) {
            self.view.selectItemAtIndex(at as isize);
        }
    }
}

impl NativeComponent for Choice {
    fn view(&self) -> Retained<NSView> {
        Retained::into_super(Retained::into_super(Retained::into_super(self.view.clone())))
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        match name {
            // `[[值, 标题], …]`
            "options" => {
                let options: Vec<(String, String)> = value.and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();
                self.view.removeAllItems();
                for (_, title) in &options {
                    self.view.addItemWithTitle(&NSString::from_str(title));
                }
                *self.items.borrow_mut() = options.into_iter().map(|(value, _)| value).collect();
                measure(&self.view, &self.context);
            }
            "value" => self.value = text(value).to_owned(),
            "dark" => return dress(&self.view, value),
            _ => return,
        }
        self.show();
    }

    fn command(&mut self, name: &str, _: &Value) {
        if name == "open" {
            // 菜单开着时会一直占着，等这次调用结束再开
            let view = dispatch2::MainThreadBound::new(self.view.clone(), self.view.mtm());
            dispatch2::DispatchQueue::main().exec_async(move || {
                if let Some(mtm) = MainThreadMarker::new() {
                    unsafe { view.get(mtm).performClick(None) };
                }
            });
        }
    }
}

struct Symbol {
    view: Retained<NSImageView>,
    context: ComponentContext,
    name: String,
    size: f64,
}

impl NativeComponent for Symbol {
    fn view(&self) -> Retained<NSView> {
        Retained::into_super(Retained::into_super(self.view.clone()))
    }

    fn set_prop(&mut self, name: &str, value: Option<&Value>) {
        match name {
            "name" => self.name = text(value).to_owned(),
            "size" => self.size = value.and_then(Value::as_f64).unwrap_or(13.0),
            "color" => return self.view.setContentTintColor(color(text(value)).as_deref()),
            _ => return,
        }
        let config = NSImageSymbolConfiguration::configurationWithPointSize_weight(self.size, unsafe { NSFontWeightMedium });
        let image = NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str(&self.name), None);
        self.view.setImage(image.and_then(|image| image.imageWithSymbolConfiguration(&config)).as_deref());
        measure(&self.view, &self.context);
    }
}

/// `#RRGGBB` 或 `#RRGGBBAA`。
fn color(hex: &str) -> Option<Retained<NSColor>> {
    let part = |at: usize| u8::from_str_radix(hex.get(at..at + 2)?, 16).ok().map(|n| f64::from(n) / 255.0);
    let (red, green, blue) = (part(1).filter(|_| hex.starts_with('#'))?, part(3)?, part(5)?);
    Some(NSColor::colorWithSRGBRed_green_blue_alpha(red, green, blue, part(7).unwrap_or(1.0)))
}

/// 主程序和每个工具的引擎都要登记一遍，登记到哪由 `add` 决定。
pub fn register(add: impl Fn(&str, ComponentFactory)) {
    fn factory<C: NativeComponent + 'static>(make: fn(MainThreadMarker, ComponentContext) -> C) -> ComponentFactory {
        Rc::new(move |context| Box::new(make(MainThreadMarker::new().expect("主线程"), context)))
    }
    add("atlas.button", factory(Button::new));
    add("atlas.switch", factory(Switch::new));
    add("atlas.choice", factory(Choice::new));
    add("atlas.symbol", factory(|mtm, context| {
        let view = NSImageView::new(mtm);
        view.setImageScaling(NSImageScaling::ScaleNone);
        view.setAccessibilityElement(false);
        Symbol { view, context, name: String::new(), size: 13.0 }
    }));
}

#[cfg(test)]
mod tests {
    use super::color;

    #[test]
    fn reads_colors() {
        assert!(color("#0A84FF").is_some() && color("#0A84FF80").is_some());
        assert!(color("").is_none() && color("红").is_none() && color("#12").is_none());
    }
}
