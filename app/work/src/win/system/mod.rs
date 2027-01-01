//! 这台电脑：电源、锁屏和关机、磁盘、开关、设置页、代理、接着什么、谁在用麦克风。
//! 没有做 `system.onPorts`：充电器几瓦、线能跑多快，Windows 不给普通程序看。

mod around;
mod attention;
mod leaving;
mod pages;
mod power;
mod programs;
mod proxy;
mod sensors;
mod switches;
mod volumes;
mod window;

use serde_json::Value;

use super::{Job, once, stays};

pub const JOBS: &[Job] = &[
    stays("system.awake", power::awake),
    once("system.battery", power::battery),
    stays("system.onBattery", power::on_battery),
    stays("system.onWake", power::on_wake),
    once("system.lock", leaving::lock),
    once("system.sleep", leaving::sleep),
    once("system.displayOff", leaving::display_off),
    once("system.screenSaver", leaving::screen_saver),
    once("system.logOut", leaving::log_out),
    once("system.restart", leaving::restart),
    once("system.shutDown", leaving::shut_down),
    once("system.trashCount", leaving::trash_count),
    once("system.emptyTrash", leaving::empty_trash),
    once("system.busy", attention::busy),
    once("system.focus", attention::focus),
    once("system.volumes", volumes::list),
    stays("system.onVolumes", volumes::listen),
    once("system.eject", volumes::eject),
    once("system.switches", switches::list),
    once("system.setSwitch", switches::set),
    once("system.pages", pages::list),
    once("system.openPage", pages::open),
    once("system.connected", around::connected),
    stays("system.onConnected", around::listen),
    once("system.wallpaper", around::wallpaper),
    once("system.setWallpaper", around::set_wallpaper),
    once("system.proxy", proxy::read),
    once("system.setProxy", proxy::set),
    stays("system.onSensors", sensors::listen),
];

/// 工具用的是不是中文。没告诉我们时看系统的。
fn chinese(data: &Value) -> bool {
    const CHINESE: u16 = 4;
    // SAFETY: 没有参数。低十位是哪种语言
    let system = || unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() } & 0x3ff;
    data["language"].as_str().map_or_else(|| system() == CHINESE, |language| language.starts_with("zh"))
}
fn wide(buffer: &[u16]) -> String {
    String::from_utf16_lossy(&buffer[..buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len())])
}
/// 系统自己的报错。
fn failed(error: windows::core::Error) -> crate::Trouble {
    crate::Trouble(format!("failed:{}", error.message()))
}
