//! 截图：框一块、标注、决定去哪；改已有的图；认字和打码；角上的小图。`capture <做什么> <设置>`，和 Mac 上 `native/main.swift` 收一样的、说一样的。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod app;
#[cfg(windows)]
mod viewer;

fn main() {
    #[cfg(windows)]
    app::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
