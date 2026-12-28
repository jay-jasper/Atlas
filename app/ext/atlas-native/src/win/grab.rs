//! 拦下鼠标，Windows 上的写法。

use super::{COMMAND, CONTROL, Mouse, OPTION, SHIFT, heard};
use crate::hooks::{self, What};

const _: () = assert!(COMMAND == hooks::COMMAND && CONTROL == hooks::CONTROL && OPTION == hooks::OPTION && SHIFT == hooks::SHIFT);

pub fn listen(on: bool) {
    if !on {
        return hooks::forget("hold");
    }
    hooks::listen("hold", false, true, |event| {
        let mouse = match event.what {
            What::Down { left, right } if left || right => Mouse::Down(right),
            What::Up { left, right } if left || right => Mouse::Up,
            What::Move => Mouse::Drag,
            _ => return false,
        };
        heard(mouse, event.held, event.x, event.y)
    });
}
