//! 接管 `Ctrl+V`，别的按键一概不看。

use std::time::Duration;

use super::caught;
use crate::{hooks::{self, CONTROL, What}, typing};

const NAME: &str = "queue";

pub fn listen() -> bool {
    if !hooks::listening(NAME) {
        hooks::listen(NAME, true, false, |event| match event.what {
            What::KeyDown { code, again } if code == typing::V && event.held == CONTROL => caught(again),
            _ => false,
        });
    }
    true
}

pub fn stop() {
    hooks::forget(NAME);
}

/// 等一会儿。按键在另一条线上收。
pub fn wait(time: Duration) {
    std::thread::sleep(time);
}
