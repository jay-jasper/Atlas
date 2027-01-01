//! 显示器控制，Windows 上用。收的命令、说的话和 `native/main.swift` 一样，界面分不出是谁。
//!
//! 压暗盖的是一层点得穿的黑窗口，不碰系统的颜色表：程序退出、被强行停掉，窗口就没了，屏幕自己恢复。
#![cfg_attr(not(windows), allow(dead_code))]

mod desk;
mod rules;
mod wire;
#[cfg(windows)]
mod win;

fn main() {
    #[cfg(windows)]
    win::main();
    #[cfg(not(windows))]
    tool::give_up(&tool::Problem("unsupported:".into()));
}
