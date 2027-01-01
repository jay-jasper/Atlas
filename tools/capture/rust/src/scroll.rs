//! 滚动截图：地方由截图那边框好，这里连着拍，再接成一张。和 Mac 上 `native/scroll/main.swift` 收一样的、说一样的。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
#[path = "session.rs"]
mod session;

fn main() {
    #[cfg(windows)]
    session::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
