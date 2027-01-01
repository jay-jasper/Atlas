//! 现在接着哪几块屏，各在哪、叫什么、是不是内建的。

use serde_json::Value;
use windows::{
    Win32::{
        Devices::Display::*,
        Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, LPARAM, POINT, RECT},
        Graphics::Gdi::*,
        UI::{
            HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
            WindowsAndMessaging::GetCursorPos,
        },
    },
    core::BOOL,
};

use super::{displays_rules::{Area, numbered}, keys::chinese};

#[derive(Clone)]
pub struct Screen {
    /// 设备路径。同一块屏接在同一个口上，一直是这个。
    pub key: String,
    pub name: String,
    pub inside: bool,
    pub area: Area,
    /// 系统给的句柄，换了分辨率就可能变。
    pub monitor: isize,
}
impl Screen {
    pub fn scale(&self) -> f64 {
        let (mut x, mut y) = (96, 96);
        // SAFETY: 句柄失效了只会失败，那就按 100% 算
        _ = unsafe { GetDpiForMonitor(HMONITOR(self.monitor as _), MDT_EFFECTIVE_DPI, &mut x, &mut y) };
        f64::from(x) / 96.0
    }
}
fn text(wide: &[u16]) -> String {
    String::from_utf16_lossy(&wide[..wide.iter().position(|c| *c == 0).unwrap_or(wide.len())])
}

struct Target {
    /// `\\.\DISPLAY1`，和 `GetMonitorInfoW` 说的是同一个。
    device: String,
    path: String,
    name: String,
    inside: bool,
}
fn targets() -> Vec<Target> {
    let (mut paths, mut modes) = (vec![], vec![]);
    // 两步之间可能正好插了屏，不够装就再来
    for _ in 0..4 {
        let (mut many, mut more) = (0, 0);
        // SAFETY: 数组的大小就是系统刚说的，返回后按它写了几个截短
        let done = unsafe {
            if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut many, &mut more) != ERROR_SUCCESS {
                return vec![];
            }
            paths.resize(many as usize, DISPLAYCONFIG_PATH_INFO::default());
            modes.resize(more as usize, DISPLAYCONFIG_MODE_INFO::default());
            QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut many, paths.as_mut_ptr(), &mut more, modes.as_mut_ptr(), None)
        };
        paths.truncate(many as usize);
        if done != ERROR_INSUFFICIENT_BUFFER {
            break;
        }
    }
    paths.iter().filter_map(|path| {
        let mut from = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
        from.header = DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, size: size_of_val(&from) as u32, adapterId: path.sourceInfo.adapterId, id: path.sourceInfo.id };
        let mut to = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
        to.header = DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, size: size_of_val(&to) as u32, adapterId: path.targetInfo.adapterId, id: path.targetInfo.id };
        // SAFETY: 开头写明了是哪种、多大，系统只写这么多
        let good = unsafe { DisplayConfigGetDeviceInfo(&mut from.header) == 0 && DisplayConfigGetDeviceInfo(&mut to.header) == 0 };
        let inside = [DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_LVDS, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_UDI_EMBEDDED].contains(&to.outputTechnology);
        good.then(|| Target { device: text(&from.viewGdiDeviceName), path: text(&to.monitorDevicePath), name: text(&to.monitorFriendlyDeviceName), inside })
    }).collect()
}

unsafe extern "system" fn each(monitor: HMONITOR, _: HDC, _: *mut RECT, all: LPARAM) -> BOOL {
    // SAFETY: 就是 `all` 里那个数组，叫完才放掉
    unsafe { &mut *(all.0 as *mut Vec<HMONITOR>) }.push(monitor);
    true.into()
}
/// 复制屏幕时几块算一块，只调排在前面的那块，和 Mac 一样。
pub fn all() -> Vec<Screen> {
    let mut monitors: Vec<HMONITOR> = vec![];
    // SAFETY: 叫的时候 `monitors` 一直在，`each` 只往里加
    _ = unsafe { EnumDisplayMonitors(None, None, Some(each), LPARAM(&raw mut monitors as isize)) };
    let targets = targets();
    let mut screens: Vec<Screen> = monitors.into_iter().filter_map(|monitor| {
        let mut about = MONITORINFOEXW::default();
        about.monitorInfo.cbSize = size_of_val(&about) as u32;
        // SAFETY: 写明了是带名字的那种，大小对得上
        if !unsafe { GetMonitorInfoW(monitor, (&raw mut about).cast()) }.as_bool() {
            return None;
        }
        let (device, at) = (text(&about.szDevice), about.monitorInfo.rcMonitor);
        let area = Area { left: at.left, top: at.top, right: at.right, bottom: at.bottom };
        // 远程桌面时问不到是哪块，就用系统的编号
        let target = targets.iter().find(|one| one.device == device);
        let inside = target.is_some_and(|one| one.inside);
        let name = target.map(|one| one.name.clone()).filter(|name| !name.trim().is_empty());
        let name = name.unwrap_or_else(|| if inside { if chinese(&Value::Null) { "内建显示器" } else { "Built-in display" }.into() } else { device.trim_start_matches(r"\\.\").into() });
        let key = target.map(|one| one.path.clone()).filter(|path| !path.is_empty()).unwrap_or(device);
        Some(Screen { key, name, inside, area, monitor: monitor.0 as isize })
    }).collect();
    let names = numbered(screens.iter().map(|one| one.name.clone()).collect());
    screens.iter_mut().zip(names).for_each(|(one, name)| one.name = name);
    screens
}
/// 鼠标在哪块屏。
pub fn under_mouse(all: &[Screen]) -> Option<&Screen> {
    let mut at = POINT::default();
    // SAFETY: 只写 `at`
    unsafe { GetCursorPos(&mut at) }.ok()?;
    all.iter().find(|one| one.area.has(at.x, at.y))
}
