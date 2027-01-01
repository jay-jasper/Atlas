//! 现在能不能打断用户，开着“请勿打扰”没有。

use std::sync::atomic::Ordering;

use serde_json::{Value, json};
use windows::{
    UI::Notifications::{ToastNotificationManager, ToastNotificationMode},
    Win32::{
        Foundation::{HWND, RECT},
        Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow},
        Media::Audio::{AudioSessionStateActive, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator, eConsole, eRender},
        System::{Com::{CLSCTX_ALL, CoCreateInstance}, Power::{CallNtPowerInformation, ES_DISPLAY_REQUIRED, SystemExecutionState}},
        UI::{HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetThreadDpiAwarenessContext}, Shell::{QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState}, WindowsAndMessaging::*},
    },
    core::{Interface, Result},
};

use super::{super::system_rules as rules, power::BRIGHT, programs::Program, sensors, wide, window::Com};
use crate::{Done, Work};

/// 有程序不让屏幕变黑。系统不说是谁；我们自己正开着时就分不清了，当成没有。
fn bright() -> bool {
    let mut now = 0u32;
    // SAFETY: 要的是四字节的数，大小照实写了
    let read = unsafe { CallNtPowerInformation(SystemExecutionState, None, 0, Some((&raw mut now).cast()), 4) };
    read.is_ok() && now & ES_DISPLAY_REQUIRED.0 != 0 && BRIGHT.load(Ordering::Relaxed) == 0
}
/// 正在出声音的程序。
fn loud() -> Result<Vec<Program>> {
    // SAFETY: 都是系统给的对象，放掉时自己减引用
    unsafe {
        let device = CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)?.GetDefaultAudioEndpoint(eRender, eConsole)?;
        let all = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)?.GetSessionEnumerator()?;
        Ok((0..all.GetCount()?).filter_map(|n| {
            let one = all.GetSession(n).ok()?;
            let active = one.GetState().ok()? == AudioSessionStateActive;
            active.then(|| Program::of(one.cast::<IAudioSessionControl2>().ok()?.GetProcessId().ok()?)).flatten()
        }).collect())
    }
}
/// 最前面的在放视频：有程序不让屏幕变黑，它又在出声音。浏览器出声音的是另一个进程，所以比程序不比进程号。
fn watching(front: HWND) -> bool {
    let mut pid = 0;
    // SAFETY: 窗口没了只会得到 0
    unsafe { GetWindowThreadProcessId(front, Some(&mut pid)) };
    bright() && Program::of(pid).is_some_and(|front| loud().unwrap_or_default().iter().any(|one| one.id == front.id))
}
fn full(front: HWND) -> bool {
    let (mut at, mut screen, mut class) = (RECT::default(), MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() }, [0; 64]);
    // SAFETY: 只往这几个里写，大小照实写了；窗口没了会失败
    let framed = unsafe {
        GetClassNameW(front, &mut class);
        // 桌面自己也盖满整块屏
        if ["Progman", "WorkerW"].contains(&wide(&class).as_str()) || GetWindowRect(front, &mut at).is_err() || !GetMonitorInfoW(MonitorFromWindow(front, MONITOR_DEFAULTTONEAREST), &mut screen).as_bool() {
            return false;
        }
        GetWindowLongPtrW(front, GWL_STYLE) as u32 & WS_CAPTION.0 == WS_CAPTION.0
    };
    let sides = |r: RECT| [r.left, r.top, r.right, r.bottom];
    rules::fills(sides(at), sides(screen.rcMonitor), framed)
}
pub fn busy(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    // SAFETY: 只影响这条线：几块屏放大得不一样时，坐标才对得上
    unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    if sensors::on_call() {
        return Ok(json!("call"));
    }
    // SAFETY: 都没有参数
    let (front, state) = unsafe { (GetForegroundWindow(), SHQueryUserNotificationState().unwrap_or_default()) };
    if state == QUNS_PRESENTATION_MODE || watching(front) {
        return Ok(json!("watching"));
    }
    Ok(if state == QUNS_RUNNING_D3D_FULL_SCREEN || full(front) { json!("fullScreen") } else { Value::Null })
}

/// 系统说现在通知能不能弹：开了请勿打扰、专注时段、只让要紧的弹，都算开着。Windows 10 没有这个接口，是空的。
pub fn focus(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    let mode = ToastNotificationManager::GetDefault().and_then(|all| all.NotificationMode());
    Ok(mode.map_or(Value::Null, |mode| json!(mode != ToastNotificationMode::Unrestricted)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn answers_even_without_a_desktop() {
        let now = busy(&Value::Null, &idle()).unwrap();
        assert!(now.is_null() || ["call", "watching", "fullScreen"].contains(&now.as_str().unwrap()));
        assert!(focus(&Value::Null, &idle()).is_ok_and(|on| on.is_null() || on.is_boolean()));
    }
}
