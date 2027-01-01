//! 贴在屏幕上的图。一张都没有就退出，要用时工具再开。和 Mac 上 `native/pin/main.swift` 收一样的、说一样的。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
#[path = "pins.rs"]
mod pins;

fn main() {
    #[cfg(windows)]
    pins::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
