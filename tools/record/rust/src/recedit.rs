//! 剪辑台：预览、导出、时间轴底下那条。和 Mac 上 `native/recedit/main.swift` 收一样的、说一样的；没有摄像头那一轨。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod edit;
#[cfg(windows)]
mod preview;

fn main() {
    #[cfg(windows)]
    edit::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
