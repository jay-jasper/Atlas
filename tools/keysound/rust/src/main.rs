//! 键盘音效，Windows 上用。收的命令、说的话和 `native/main.swift` 一样，界面分不出是谁。
//!
//! 只看按下和抬起，不记按了什么。Windows 听键盘不用权限，所以从不说 `need`。
#![cfg_attr(not(windows), allow(dead_code))]

mod keys;
mod sound;
#[cfg(windows)]
mod win;

fn main() {
    #[cfg(windows)]
    win::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
