//! 听用户在别的应用里怎么动鼠标，不拦。回调都在主线程上。

use std::{
    cell::RefCell,
    collections::HashMap,
    rc::Rc,
    sync::{Arc, atomic::{AtomicBool, Ordering}},
};

use windows::Win32::{
    Foundation::POINT,
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::GetCursorPos},
};

use crate::{
    hooks::{self, What},
    tools::runner::{Main, on_main},
};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Down,
    Drag,
    Up,
    Move,
}

type Heard = Rc<dyn Fn(Main, Kind)>;
thread_local! {
    static HEARD: RefCell<HashMap<&'static str, Heard>> = RefCell::default();
}

/// 放掉就不听了。
pub struct Watch(&'static str);

impl Drop for Watch {
    fn drop(&mut self) {
        hooks::forget(self.0);
        HEARD.with_borrow_mut(|all| _ = all.remove(self.0));
    }
}

fn tell(name: &'static str, kind: Kind) {
    on_main(move |main| {
        let heard = HEARD.with_borrow(|all| all.get(name).cloned());
        _ = heard.map(|heard| heard(main, kind));
    });
}

/// 听左键和拖动，或者只听移动。一个 `name` 只能有一个在听。
pub fn watch(name: &'static str, buttons: bool, f: impl Fn(Main, Kind) + 'static) -> Option<Watch> {
    HEARD.with_borrow_mut(|all| all.insert(name, Rc::new(f)));
    // 按着左键；排着的移动不用再排
    let pressed = AtomicBool::new(false);
    let waiting = Arc::new(AtomicBool::new(false));
    hooks::listen(name, false, true, move |event| {
        match event.what {
            What::Down { left: true, .. } if buttons => {
                pressed.store(true, Ordering::Relaxed);
                tell(name, Kind::Down);
            }
            What::Up { left: true, .. } if buttons => {
                pressed.store(false, Ordering::Relaxed);
                tell(name, Kind::Up);
            }
            What::Move if (!buttons || pressed.load(Ordering::Relaxed)) && !waiting.swap(true, Ordering::Relaxed) => {
                let waiting = waiting.clone();
                on_main(move |_| waiting.store(false, Ordering::Relaxed));
                tell(name, if buttons { Kind::Drag } else { Kind::Move });
            }
            _ => {}
        }
        false
    });
    Some(Watch(name))
}

/// 指针在哪，单位是像素，从主屏左上角算。第一个数只有 Mac 用。
pub fn pointer(_: Main) -> (f64, f64, f64) {
    let mut at = POINT::default();
    _ = unsafe { GetCursorPos(&mut at) };
    (0.0, at.x.into(), at.y.into())
}

/// 有鼠标键按着。
pub fn pressed() -> bool {
    [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON].into_iter().any(hooks::down)
}

/// 正按着 `Shift`。
pub fn shift() -> bool {
    hooks::down(VK_SHIFT)
}
