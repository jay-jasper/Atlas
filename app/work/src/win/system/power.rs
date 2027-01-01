//! 电池，让电脑先别睡，睡醒和解锁。

use std::{sync::atomic::{AtomicUsize, Ordering}, thread::sleep, time::{Duration, Instant}};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::HANDLE,
        System::{Power::*, RemoteDesktop::*, SystemServices::{GUID_ACDC_POWER_SOURCE, GUID_BATTERY_PERCENTAGE_REMAINING, POWER_REQUEST_CONTEXT_VERSION}, Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0}},
        UI::WindowsAndMessaging::{DEVICE_NOTIFY_WINDOW_HANDLE, PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, WM_POWERBROADCAST, WM_WTSSESSION_CHANGE, WTS_SESSION_UNLOCK},
    },
    core::{Owned, PWSTR, w},
};

use super::{super::system_rules as rules, window::{Ears, follow}};
use crate::{Done, Trouble, Work};

fn now() -> Value {
    let mut about = SYSTEM_POWER_STATUS::default();
    // SAFETY: 只往 `about` 里写
    match unsafe { GetSystemPowerStatus(&mut about) } {
        Ok(()) => rules::battery(about.ACLineStatus, about.BatteryFlag, about.BatteryLifePercent, about.BatteryLifeTime),
        Err(_) => Value::Null,
    }
}
pub fn battery(_: &Value, _: &Work) -> Done {
    Ok(now())
}
/// 系统只在电量变得多时才广播，要另外登记，每变百分之一都说。
struct Told(HPOWERNOTIFY);
impl Drop for Told {
    fn drop(&mut self) {
        // SAFETY: 自己登记的，只取消一次
        _ = unsafe { UnregisterPowerSettingNotification(self.0) };
    }
}
pub fn on_battery(_: &Value, work: &Work) -> Done {
    let ears = Ears::open()?;
    // SAFETY: 窗口比登记活得久：`_told` 后写，先放
    let _told = [&GUID_BATTERY_PERCENTAGE_REMAINING, &GUID_ACDC_POWER_SOURCE].map(|what| unsafe { RegisterPowerSettingNotification(HANDLE(ears.0.0), what, DEVICE_NOTIFY_WINDOW_HANDLE) }.ok().map(Told));
    // 开始充电比插上电源晚一点，还能用多久也会自己变，所以隔半分钟再看一次
    follow(work, &ears, Duration::from_secs(30), |message, _| (message == WM_POWERBROADCAST).then_some(Duration::from_millis(300)), now, |a, b| a == b)
}

/// 正在替工具让屏幕一直亮着的有几件。`busy` 要分清是不是我们自己。
pub static BRIGHT: AtomicUsize = AtomicUsize::new(0);
struct Bright;
impl Bright {
    fn new() -> Self {
        BRIGHT.fetch_add(1, Ordering::Relaxed);
        Self
    }
}
impl Drop for Bright {
    fn drop(&mut self) {
        BRIGHT.fetch_sub(1, Ordering::Relaxed);
    }
}
/// 开着这件活就不睡。程序没了，系统会自己把请求撤掉，所以不会忘了放开。
pub fn awake(data: &Value, work: &Work) -> Done {
    let refused = |_| Trouble("failed:awake".into());
    let screen = data["screen"] == true;
    let why = REASON_CONTEXT { Version: POWER_REQUEST_CONTEXT_VERSION, Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING, Reason: REASON_CONTEXT_0 { SimpleReasonString: PWSTR(w!("Atlas").as_ptr().cast_mut()) } };
    // SAFETY: 那句话是写死的，系统会抄一份；句柄放掉时请求跟着撤
    let hold = unsafe { Owned::new(PowerCreateRequest(&why).map_err(refused)?) };
    for kind in [Some(PowerRequestSystemRequired), screen.then_some(PowerRequestDisplayRequired)].into_iter().flatten() {
        // SAFETY: 句柄还开着
        unsafe { PowerSetRequest(*hold, kind) }.map_err(refused)?;
    }
    let _bright = screen.then(Bright::new);
    work.say(json!(true));
    while !work.stopped() {
        sleep(Duration::from_millis(100));
    }
    Ok(Value::Null)
}

/// 屏幕锁着没有。问不到当成没锁。
fn locked() -> bool {
    let (mut found, mut size) = (PWSTR::null(), 0);
    // SAFETY: 系统给的那块内存，看过大小再读，读完还给它
    unsafe {
        if WTSQuerySessionInformationW(None, WTS_CURRENT_SESSION, WTSSessionInfoEx, &mut found, &mut size).is_err() {
            return false;
        }
        let about = found.0.cast::<WTSINFOEXW>();
        let locked = size as usize >= size_of::<WTSINFOEXW>() && (*about).Level == 1 && (*about).Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_LOCK as i32;
        WTSFreeMemory(found.0.cast());
        locked
    }
}
/// 登记了要听睡醒和解锁，放掉时取消。
struct Waking<'a>(&'a Ears, Option<HPOWERNOTIFY>);
impl<'a> Waking<'a> {
    fn new(ears: &'a Ears) -> Self {
        // SAFETY: 窗口比登记活得久
        unsafe {
            _ = WTSRegisterSessionNotification(ears.0, NOTIFY_FOR_THIS_SESSION);
            // 新的电脑合上盖子不是真的睡，那种醒过来要另外登记才听得到
            Self(ears, RegisterSuspendResumeNotification(HANDLE(ears.0.0), DEVICE_NOTIFY_WINDOW_HANDLE).ok())
        }
    }
}
impl Drop for Waking<'_> {
    fn drop(&mut self) {
        // SAFETY: 自己登记的，窗口还开着
        unsafe {
            _ = WTSUnRegisterSessionNotification(self.0.0);
            if let Some(told) = self.1 {
                _ = UnregisterSuspendResumeNotification(told);
            }
        }
    }
}
/// 唤醒和解锁常常连着来；锁着的时候等解锁，只说一次。
pub fn on_wake(_: &Value, work: &Work) -> Done {
    let ears = Ears::open()?;
    let _waking = Waking::new(&ears);
    let (mut due, mut last): (Option<Instant>, Option<Instant>) = (None, None);
    while !work.stopped() {
        let back = |(message, what): &(u32, usize)| match *message {
            WM_POWERBROADCAST => [PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND].contains(&(*what as u32)),
            WM_WTSSESSION_CHANGE => *what as u32 == WTS_SESSION_UNLOCK,
            _ => false,
        };
        if ears.wait().iter().any(back) {
            due = Some(Instant::now() + Duration::from_secs(1));
        }
        if due.take_if(|at| *at <= Instant::now()).is_some() && !locked() && last.is_none_or(|at| at.elapsed() > Duration::from_secs(20)) {
            last = Some(Instant::now());
            work.say(json!(true));
        }
    }
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn listening_stops_soon_after_it_is_told_to() {
        for run in [awake, on_battery, on_wake] {
            let work = idle();
            let other = work.clone();
            let going = std::thread::spawn(move || run(&json!({}), &other).is_ok());
            sleep(Duration::from_millis(400));
            work.stop();
            let since = Instant::now();
            going.join().unwrap();
            assert!(since.elapsed() < Duration::from_millis(400));
        }
        assert_eq!(BRIGHT.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn the_battery_is_empty_or_whole() {
        let now = battery(&Value::Null, &idle()).unwrap();
        assert!(now.is_null() || now["percent"].as_u64().is_some_and(|n| n <= 100) && now["plugged"].is_boolean() && now["charging"].is_boolean());
    }
}
