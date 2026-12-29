//! 屏幕插拔、换了排列时告诉工具。插上一块会连着变好几次，停下来 2 秒以后才说。

use std::{
    collections::BTreeSet,
    sync::{
        Mutex, Once,
        atomic::{AtomicU32, Ordering},
    },
    time::Duration,
};

use serde_json::Value;

use crate::tools::runner;

/// 问过屏幕的工具。
static ASKED: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
static CHANGES: AtomicU32 = AtomicU32::new(0);

pub fn follow(tool: &str) {
    static ONCE: Once = Once::new();
    ASKED.lock().unwrap_or_else(|e| e.into_inner()).insert(tool.to_owned());
    ONCE.call_once(listen);
}

pub fn forget(tool: &str) {
    ASKED.lock().unwrap_or_else(|e| e.into_inner()).remove(tool);
}

fn changed() {
    let mine = CHANGES.fetch_add(1, Ordering::Relaxed) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        if CHANGES.load(Ordering::Relaxed) == mine {
            for tool in ASKED.lock().unwrap_or_else(|e| e.into_inner()).iter() {
                runner::send(tool.clone(), "windows.screens".into(), Value::Null);
            }
        }
    });
}

#[cfg(target_os = "macos")]
fn listen() {
    use objc2_app_kit::NSApplicationDidChangeScreenParametersNotification;
    use objc2_foundation::{NSNotification, NSNotificationCenter};
    let note = block2::RcBlock::new(|_: std::ptr::NonNull<NSNotification>| changed());
    // 一直听着，不用取消
    std::mem::forget(unsafe { NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(Some(NSApplicationDidChangeScreenParametersNotification), None, None, &note) });
}

/// 没有现成的消息循环可以听 `WM_DISPLAYCHANGE`，隔几秒看一眼。
#[cfg(windows)]
fn listen() {
    std::thread::spawn(|| {
        let mut before = super::ax::screens();
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let now = super::ax::screens();
            if now != before {
                before = now;
                changed();
            }
        }
    });
}
