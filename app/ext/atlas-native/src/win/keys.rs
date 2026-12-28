//! 听用户打字，Windows 上的写法。只听，不拦。

use std::{
    sync::{LazyLock, Mutex, mpsc},
    time::{Duration, Instant},
};

use windows::Win32::UI::Input::KeyboardAndMouse::*;

use super::{Key, heard};
use crate::hooks::{self, COMMAND, CONTROL, What};

const NAME: &str = "expand";

/// 看光标的事一次只做一件，免得两边同时问同一个应用。
static LOOKING: Mutex<()> = Mutex::new(());

type Job = Box<dyn FnOnce() + Send>;

/// 先排的等得久也不要紧：只有两种时长，差不了多少。
pub fn later(after: Duration, f: impl FnOnce() + Send + 'static) {
    static LINE: LazyLock<Mutex<mpsc::Sender<(Instant, Job)>>> = LazyLock::new(|| {
        let (line, jobs) = mpsc::channel::<(Instant, Job)>();
        std::thread::spawn(move || {
            for (at, job) in jobs {
                std::thread::sleep(at.saturating_duration_since(Instant::now()));
                let _one = LOOKING.lock().unwrap_or_else(|e| e.into_inner());
                job();
            }
        });
        Mutex::new(line)
    });
    _ = LINE.lock().unwrap_or_else(|e| e.into_inner()).send((Instant::now() + after, Box::new(f)));
}

pub fn now<R: Send>(f: impl FnOnce() -> Option<R> + Send) -> Option<R> {
    let _one = LOOKING.lock().unwrap_or_else(|e| e.into_inner());
    f()
}

pub fn listen() -> bool {
    if !hooks::listening(NAME) {
        hooks::listen(NAME, true, true, |event| {
            match event.what {
                What::Down { .. } => heard(Key::Away),
                What::KeyDown { code, .. } if !hooks::modifier(code) => heard(match VIRTUAL_KEY(code) {
                    _ if event.held & (COMMAND | CONTROL) != 0 => Key::Away,
                    VK_ESCAPE | VK_TAB | VK_HOME | VK_END | VK_PRIOR | VK_NEXT | VK_LEFT | VK_RIGHT | VK_UP | VK_DOWN => Key::Away,
                    VK_BACK => Key::Back,
                    _ => Key::Letter,
                }),
                _ => {}
            }
            false
        });
    }
    true
}

pub fn stop() {
    hooks::forget(NAME);
}

/// 收着按键等一会儿。按键在另一条线上收。
pub fn wait(time: Duration) {
    std::thread::sleep(time);
}
