//! 截图墙：截图文件夹里有什么，小图、图上的字，复制、删掉、清过期的；拼图也在这里。和 Mac 上 `native/wall/main.swift` 收一样的、说一样的。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
#[path = "files.rs"]
mod files;

fn main() {
    #[cfg(windows)]
    files::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
