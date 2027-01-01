//! 录屏：选一块、一个窗口或者整屏，数几秒，录成 mp4；录过的列表也在这里。和 Mac 上 `native/main.swift` 收一样的、说一样的。
//! Windows 上没有摄像头小窗：列出来的摄像头总是空的，界面里也不出现。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod app;
#[cfg(windows)]
mod take;
#[cfg(windows)]
mod tray;

fn main() {
    #[cfg(windows)]
    app::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
