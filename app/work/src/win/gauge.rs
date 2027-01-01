//! 量电脑：处理器、内存、磁盘、网速、显卡、电池，和谁最忙。几个工具同时听，慢的几样共用一份；没人听就全停。
//! 温度、整机功率、风扇没有不用管理员、各家电脑都对的读法，总是空的，也不写进 `kinds`。

use std::{
    collections::{HashMap, HashSet},
    ffi::c_void,
    sync::{Arc, LazyLock, Mutex, MutexGuard, atomic::{AtomicBool, Ordering}},
    thread::{self, sleep},
    time::{Duration, Instant},
};

use serde_json::{Map, Value, json};
use windows::{
    Wdk::System::SystemInformation::{NtQuerySystemInformation, SystemProcessorPerformanceInformation},
    Win32::{
        Devices::DeviceAndDriverInstallation::{DIGCF_DEVICEINTERFACE, DIGCF_PRESENT, SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W, SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW, SetupDiGetDeviceInterfaceDetailW},
        Foundation::{GENERIC_READ, GENERIC_WRITE, HANDLE},
        Storage::FileSystem::{CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW, OPEN_EXISTING},
        System::{
            Diagnostics::Debug::{SEM_FAILCRITICALERRORS, SetThreadErrorMode},
            IO::DeviceIoControl,
            Ioctl::{DISK_PERFORMANCE, IOCTL_DISK_PERFORMANCE},
            Memory::{CreateMemoryResourceNotification, LowMemoryResourceNotification, QueryMemoryResourceNotification},
            Performance::*,
            Power::*,
            RemoteDesktop::{WTS_CURRENT_SESSION, WTSFreeMemory, WTSINFOEXW, WTSQuerySessionInformationW, WTSSessionInfoEx},
            SystemInformation::{GetSystemInfo, GetTickCount, GlobalMemoryStatusEx, MEMORYSTATUSEX, SYSTEM_INFO},
            SystemServices::GUID_CONSOLE_DISPLAY_STATE,
            WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOVABLE, SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION},
        },
        UI::{Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO}, WindowsAndMessaging::DEVICE_NOTIFY_CALLBACK},
    },
    core::{HSTRING, PCWSTR, PWSTR, w},
};

use super::{
    Job,
    monitor_rules::{self, Pack, Raw, paced, spent},
    once, programs, reach, stays,
    who::{self, Held},
};
use crate::{Done, Work};

const KINDS: [&str; 13] = ["cpu", "memory", "disk", "network", "space", "gpu", "heat", "power", "fans", "battery", "address", "disks", "programs"];
/// 两次相减才有数的。
const COUNTED: [&str; 3] = ["cpu", "disk", "network"];
/// 睡着的硬盘要转起来才答，另开一条线问，别的数照走。
const FAR: [&str; 2] = ["space", "disks"];

// ---- 处理器、磁盘、网速 ----

/// shortcut: 超过 64 个核心的电脑分成几组，这里只看得到自己那一组；要全看用 `NtQuerySystemInformationEx` 一组组问。
fn cores() -> Vec<(u64, u64)> {
    let (mut all, mut size) = (vec![SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION::default(); 256], 0);
    // SAFETY: 大小照实给，写了多少在 `size` 里
    let code = unsafe { NtQuerySystemInformation(SystemProcessorPerformanceInformation, all.as_mut_ptr().cast(), size_of_val(&all[..]) as u32, &mut size) };
    all.truncate(if code.is_ok() { size as usize / size_of::<SYSTEM_PROCESSOR_PERFORMANCE_INFORMATION>() } else { 0 });
    // 系统的那份时间里已经算上了闲着的
    all.iter().map(|one| ((one.KernelTime + one.UserTime - one.IdleTime).max(0) as u64, (one.KernelTime + one.UserTime).max(0) as u64)).collect()
}
/// 打开一个设备。`rights` 是 0 时只能问，不用管理员。
fn device(path: &HSTRING, rights: u32) -> Option<Held> {
    // SAFETY: 打不开就是空的
    unsafe { CreateFileW(path, rights, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None) }.ok().map(Held)
}
fn ask<In, Out: Default>(device: &Held, what: u32, given: Option<&In>) -> Option<Out> {
    let (mut out, mut size) = (Out::default(), 0);
    // SAFETY: 两边的大小都照实给；只用来装系统定好的那几种纯数字
    unsafe { DeviceIoControl(device.0, what, given.map(|given| std::ptr::from_ref(given).cast()), given.map_or(0, |_| size_of::<In>() as u32), Some((&raw mut out).cast()), size_of::<Out>() as u32, Some(&mut size), None) }.ok()?;
    Some(out)
}
fn drive(n: u32) -> Option<Held> {
    device(&HSTRING::from(format!("\\\\.\\PhysicalDrive{n}")), 0)
}
/// 每次都重新打开：一直开着，用户就没法安全拔掉 U 盘。有哪几块半分钟看一次。
fn disk() -> (u64, u64) {
    static DRIVES: Mutex<(Option<Instant>, Vec<u32>)> = Mutex::new((None, vec![]));
    let mut known = DRIVES.lock().unwrap_or_else(|e| e.into_inner());
    if known.0.is_none_or(|at| at.elapsed() > Duration::from_secs(30)) {
        *known = (Some(Instant::now()), (0..32).filter(|n| drive(*n).is_some()).collect());
    }
    known.1.iter().filter_map(|n| ask::<(), DISK_PERFORMANCE>(&drive(*n)?, IOCTL_DISK_PERFORMANCE, None)).fold((0, 0), |all, one| (all.0 + one.BytesRead.max(0) as u64, all.1 + one.BytesWritten.max(0) as u64))
}
fn raw() -> Raw {
    static START: LazyLock<Instant> = LazyLock::new(Instant::now);
    Raw { at: START.elapsed().as_secs_f64(), cores: cores(), disk: disk(), network: reach::traffic() }
}

// ---- 慢的几样 ----

fn memory() -> Value {
    let mut now = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    // SAFETY: 大小照实写了
    if unsafe { GlobalMemoryStatusEx(&mut now) }.is_err() {
        return Value::Null;
    }
    // 系统把压缩的内存放在一个进程里，它占多少就是压了以后多少
    let compressed = who::table().iter().find(|one| one.name == "Memory Compression").map_or(0, |one| one.memory);
    let pressure = monitor_rules::pressure(low(), now.ullAvailPhys, now.ullTotalPhys, now.ullTotalPageFile.saturating_sub(now.ullAvailPageFile), now.ullTotalPageFile);
    json!({ "used": now.ullTotalPhys - now.ullAvailPhys, "all": now.ullTotalPhys, "compressed": compressed, "swap": swap(), "pressure": pressure })
}
/// 系统说快没内存了。
fn low() -> bool {
    // SAFETY: 不成功就是空的，成功的由 `Held` 关
    let Ok(bell) = unsafe { CreateMemoryResourceNotification(LowMemoryResourceNotification) }.map(Held) else { return false };
    let mut rung = false.into();
    // SAFETY: 句柄还开着
    unsafe { QueryMemoryResourceNotification(bell.0, &mut rung) }.is_ok() && rung.as_bool()
}
/// 虚拟内存文件里用了多少字节。
fn swap() -> u64 {
    /// 系统没公开的一格，任务管理器和各家工具都这么读：下一格离这里多远、一共、在用、最多用过，都按页算。
    const PAGE_FILES: i32 = 18;
    let (mut buffer, mut size) = ([0u32; 1024], 0);
    // SAFETY: 大小照实给
    let code = unsafe { NtQuerySystemInformation(windows::Wdk::System::SystemInformation::SYSTEM_INFORMATION_CLASS(PAGE_FILES), buffer.as_mut_ptr().cast(), size_of_val(&buffer) as u32, &mut size) };
    let mut about = SYSTEM_INFO::default();
    // SAFETY: 只写 `about`
    unsafe { GetSystemInfo(&mut about) };
    let (mut pages, mut at) = (0, 0);
    while code.is_ok() && at + 4 <= (size as usize / 4).min(buffer.len()) {
        pages += u64::from(buffer[at + 2]);
        if buffer[at] == 0 {
            break;
        }
        at += buffer[at] as usize / 4;
    }
    pages * u64::from(about.dwPageSize)
}

/// 显卡的计数器。Windows 10 1709 起才有，驱动太老的也没有。
struct Gpu {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
}
// SAFETY: 只在锁里用，一次只有一条线碰它
unsafe impl Send for Gpu {}
impl Gpu {
    fn new() -> Option<Self> {
        let mut one = Self { query: PDH_HQUERY::default(), counter: PDH_HCOUNTER::default() };
        // SAFETY: 开成了才往下走，关在 `drop` 里
        unsafe {
            if PdhOpenQueryW(None, 0, &mut one.query) != 0 {
                std::mem::forget(one);
                return None;
            }
            // 名字按英文写，系统是哪种语言都认
            (PdhAddEnglishCounterW(one.query, w!("\\GPU Engine(*)\\Utilization Percentage"), 0, &mut one.counter) == 0 && PdhCollectQueryData(one.query) == 0).then_some(one)
        }
    }
    /// 从上次问到现在的平均。刚开、没有显卡时是空的。
    fn read(&self) -> Option<f64> {
        // SAFETY: 先问多大再照着给；名字指在同一块里，读完才放
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let (mut size, mut count) = (0, 0);
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, None) != PDH_MORE_DATA {
                return None;
            }
            let mut buffer = vec![0u64; size as usize / 8 + 1];
            let items = buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, Some(items)) != 0 {
                return None;
            }
            let all: Vec<(String, f64)> = std::slice::from_raw_parts(items, count as usize).iter().filter(|one| one.FmtValue.CStatus <= PDH_CSTATUS_NEW_DATA).filter_map(|one| Some((one.szName.to_string().ok()?, one.FmtValue.Anonymous.doubleValue))).collect();
            monitor_rules::busiest_engine(&all)
        }
    }
}
impl Drop for Gpu {
    fn drop(&mut self) {
        // SAFETY: 开成了的才有，只关这一次
        unsafe { PdhCloseQuery(self.query) };
    }
}

/// 笔记本自己的电池，不算接着的不间断电源。
fn packs() -> Vec<Pack> {
    let mut all = vec![];
    // SAFETY: 清单用完就放；每一项的大小先问再给，开头写的是固定那段的大小
    unsafe {
        let Ok(list) = SetupDiGetClassDevsW(Some(&GUID_DEVICE_BATTERY), PCWSTR::null(), None, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE) else { return all };
        for n in 0..16 {
            let mut one = SP_DEVICE_INTERFACE_DATA { cbSize: size_of::<SP_DEVICE_INTERFACE_DATA>() as u32, ..Default::default() };
            if SetupDiEnumDeviceInterfaces(list, None, &GUID_DEVICE_BATTERY, n, &mut one).is_err() {
                break;
            }
            let mut size = 0;
            _ = SetupDiGetDeviceInterfaceDetailW(list, &one, None, 0, Some(&mut size), None);
            let mut buffer = vec![0u64; size as usize / 8 + 2];
            let detail = buffer.as_mut_ptr().cast::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>();
            (*detail).cbSize = size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
            if size > 0 && SetupDiGetDeviceInterfaceDetailW(list, &one, Some(detail), size, None, None).is_ok() {
                let path = HSTRING::from(PCWSTR((&raw const (*detail).DevicePath).cast()).to_string().unwrap_or_default());
                all.extend(device(&path, GENERIC_READ.0 | GENERIC_WRITE.0).and_then(|battery| pack(&battery)));
            }
        }
        _ = SetupDiDestroyDeviceInfoList(list);
    }
    all
}
fn pack(battery: &Held) -> Option<Pack> {
    let tag: u32 = ask(battery, IOCTL_BATTERY_QUERY_TAG, Some(&0u32)).filter(|tag| *tag != 0)?;
    let what = |level| BATTERY_QUERY_INFORMATION { BatteryTag: tag, InformationLevel: level, AtRate: 0 };
    let about: BATTERY_INFORMATION = ask(battery, IOCTL_BATTERY_QUERY_INFORMATION, Some(&what(BatteryInformation)))?;
    if about.Capabilities & BATTERY_SYSTEM_BATTERY == 0 || about.Capabilities & BATTERY_IS_SHORT_TERM != 0 {
        return None;
    }
    let now: BATTERY_STATUS = ask(battery, IOCTL_BATTERY_QUERY_STATUS, Some(&BATTERY_WAIT_STATUS { BatteryTag: tag, ..Default::default() }))?;
    // 有的只说相对的多少，不是毫瓦时：比例能用，功率和还要多久不能
    let real = about.Capabilities & BATTERY_CAPACITY_RELATIVE == 0;
    let known = |n: u32| (n != BATTERY_UNKNOWN_CAPACITY && n > 0).then_some(n);
    Some(Pack {
        first: known(about.DesignedCapacity), full: known(about.FullChargedCapacity), now: (now.Capacity != BATTERY_UNKNOWN_CAPACITY).then_some(now.Capacity), cycles: about.CycleCount,
        rate: (real && now.Rate as u32 != BATTERY_UNKNOWN_RATE).then_some(now.Rate),
        // 多半不报，问不到就算了
        heat: ask(battery, IOCTL_BATTERY_QUERY_INFORMATION, Some(&what(BatteryTemperature))).filter(|heat| (2000..4000).contains(heat)),
        charging: now.PowerState & BATTERY_CHARGING != 0,
    })
}
fn power() -> SYSTEM_POWER_STATUS {
    let mut now = SYSTEM_POWER_STATUS::default();
    // SAFETY: 只写 `now`，不成功就还是空的
    _ = unsafe { GetSystemPowerStatus(&mut now) };
    now
}
fn battery() -> Value {
    let all = packs();
    if all.is_empty() {
        return Value::Null;
    }
    let now = power();
    monitor_rules::battery(&all, (now.BatteryLifePercent <= 100).then_some(now.BatteryLifePercent), now.ACLineStatus == 1, (now.BatteryLifeTime != u32::MAX).then_some(now.BatteryLifeTime))
}
fn room(root: &str) -> Option<(u64, u64)> {
    let (mut free, mut size) = (0, 0);
    // SAFETY: 只写这两个数
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(root), Some(&mut free), Some(&mut size), None) }.ok()?;
    (size > 0).then_some((free, size))
}
fn space() -> Value {
    let root = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into()) + "\\";
    room(&root).map_or(Value::Null, |(free, size)| json!({ "free": free, "size": size }))
}
/// 接在这台电脑上的硬盘。网络上的不看：对方不在时会一直等。
fn disks() -> Value {
    // 读卡器里没有卡时，别让系统弹窗
    // SAFETY: 只管这一条线
    _ = unsafe { SetThreadErrorMode(SEM_FAILCRITICALERRORS, None) };
    // SAFETY: 没有参数
    let there = unsafe { GetLogicalDrives() };
    (b'A'..=b'Z').enumerate().filter(|(n, _)| there >> n & 1 == 1).filter_map(|(_, letter)| {
        let (root, mut name) = (format!("{}:\\", letter as char), [0u16; 261]);
        // SAFETY: 名字的长度跟着数组走
        unsafe {
            if ![DRIVE_FIXED, DRIVE_REMOVABLE].contains(&GetDriveTypeW(&HSTRING::from(&root))) {
                return None;
            }
            _ = GetVolumeInformationW(&HSTRING::from(&root), Some(&mut name), None, None, None, None);
        }
        let (free, size) = room(&root)?;
        let name = who::text(&name);
        Some(json!({ "name": if name.is_empty() { format!("{}:", letter as char) } else { format!("{name} ({}:)", letter as char) }, "free": free, "size": size }))
    }).collect()
}

// ---- 有没有人在看 ----

/// 屏幕关着。系统一变就说，也包括刚开始听的那一下。
static BLACK: AtomicBool = AtomicBool::new(false);
unsafe extern "system" fn shown(_: *const c_void, _: u32, setting: *const c_void) -> u32 {
    // SAFETY: 系统给的就是这一种，后面跟着一个数
    let state = unsafe { (*setting.cast::<POWERBROADCAST_SETTING>()).Data[0] };
    BLACK.store(state == 0, Ordering::Relaxed);
    0
}
/// 屏幕开关的通知，丢掉就不听了。
struct Screen(*mut c_void);
// SAFETY: 只在锁里建、在锁里丢
unsafe impl Send for Screen {}
impl Screen {
    fn watch() -> Option<Self> {
        let how = DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS { Callback: Some(shown), Context: std::ptr::null_mut() };
        let mut made = std::ptr::null_mut();
        // SAFETY: 系统登记时把 `how` 抄走了；`shown` 一直在
        unsafe { PowerSettingRegisterNotification(&GUID_CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_CALLBACK, HANDLE((&raw const how).cast_mut().cast()), &mut made) }.is_ok().then_some(Self(made))
    }
}
impl Drop for Screen {
    fn drop(&mut self) {
        // SAFETY: 登记成了的才有，只取消这一次
        _ = unsafe { PowerSettingUnregisterNotification(HPOWERNOTIFY(self.0 as isize)) };
        BLACK.store(false, Ordering::Relaxed);
    }
}
fn locked() -> bool {
    let (mut found, mut size) = (PWSTR::null(), 0);
    // SAFETY: 大小够才读，读完就放
    unsafe {
        if WTSQuerySessionInformationW(None, WTS_CURRENT_SESSION, WTSSessionInfoEx, &mut found, &mut size).is_err() {
            return false;
        }
        let about = (size as usize >= size_of::<WTSINFOEXW>()).then(|| found.0.cast::<WTSINFOEXW>().read_unaligned());
        WTSFreeMemory(found.0.cast());
        // 0 是锁着，1 是没锁
        about.is_some_and(|about| about.Level == 1 && about.Data.WTSInfoExLevel1.SessionFlags == 0)
    }
}
/// 五分钟没人碰电脑。
fn nobody() -> bool {
    let mut last = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    // SAFETY: 大小照实写了；开机 49 天数字会绕回来，所以绕着减
    unsafe { GetLastInputInfo(&mut last).as_bool() && GetTickCount().wrapping_sub(last.dwTime) > 300_000 }
}

// ---- 听 ----

/// 几个工具共用的。
#[derive(Default)]
struct Shared {
    ears: usize,
    last: Option<(Instant, Raw)>,
    kept: HashMap<&'static str, (Instant, Value)>,
    asking: HashSet<&'static str>,
    gpu: Option<Gpu>,
    screen: Option<Screen>,
}
static SHARED: LazyLock<Mutex<Shared>> = LazyLock::new(Mutex::default);
fn shared() -> MutexGuard<'static, Shared> {
    SHARED.lock().unwrap_or_else(|e| e.into_inner())
}
/// 一个在听的。最后一个走了，旧数、计数器、通知都不留。
struct Ear;
impl Ear {
    fn new() -> Self {
        let mut now = shared();
        now.ears += 1;
        if now.screen.is_none() {
            now.screen = Screen::watch();
        }
        Self
    }
}
impl Drop for Ear {
    fn drop(&mut self) {
        let mut now = shared();
        now.ears -= 1;
        if now.ears == 0 {
            *now = Shared::default();
        }
    }
}
fn read(kind: &'static str, gap: f64, dark: bool) -> Value {
    let mut now = shared();
    if let Some((_, old)) = now.kept.get(kind).filter(|(at, _)| dark && kind != "memory" || at.elapsed().as_secs_f64() < gap - 0.3) {
        return old.clone();
    }
    // 屏幕黑着时不读慢的，内存除外：历史和提醒要它
    if dark && kind != "memory" {
        return if kind == "fans" { json!([]) } else { Value::Null };
    }
    if FAR.contains(&kind) {
        if now.asking.insert(kind) {
            thread::spawn(move || {
                let value = if kind == "space" { space() } else { disks() };
                let mut now = shared();
                now.asking.remove(kind);
                if now.ears > 0 {
                    now.kept.insert(kind, (Instant::now(), value));
                }
            });
        }
        return now.kept.get(kind).map_or(Value::Null, |(_, old)| old.clone());
    }
    let value = match kind {
        "memory" => memory(),
        "gpu" => match &now.gpu {
            Some(gpu) => json!(gpu.read()),
            // 刚打开，下一次才有数
            None => { now.gpu = Gpu::new(); Value::Null }
        },
        "battery" => battery(),
        "address" => json!(reach::address()),
        "fans" => json!([]),
        _ => Value::Null,
    };
    now.kept.insert(kind, (Instant::now(), value.clone()));
    value
}

fn listen(data: &Value, work: &Work) -> Done {
    let asked: HashSet<String> = data["kinds"].as_array().into_iter().flatten().filter_map(|kind| kind.as_str().map(str::to_owned)).collect();
    if asked.is_empty() || !asked.iter().all(|kind| KINDS.contains(&kind.as_str())) {
        return Err(programs::trouble("failed:kinds"));
    }
    let every = data["every"].as_f64().filter(|every| *every >= 1.0 && *every < 86_400.0).ok_or_else(|| programs::trouble("limit:every"))?;
    // 磁盘剩多少最费时间，最多一分钟一次
    let gap = |kind: &str| data["slower"][kind].as_f64().map_or(every, |slow| slow.max(1.0)).max(if FAR.contains(&kind) { 60.0 } else { 0.0 });
    let _ear = Ear::new();
    let slow: Vec<&'static str> = KINDS.into_iter().filter(|kind| asked.contains(*kind) && !COUNTED.contains(kind) && *kind != "programs").collect();
    let counted = COUNTED.iter().any(|kind| asked.contains(*kind));
    // 刚换了快慢的，接着上次量的减，马上就有数；头一次的，半秒后给第一个
    let old = shared().last.as_ref().filter(|(at, _)| (0.2..60.0).contains(&at.elapsed().as_secs_f64())).map(|(_, raw)| raw.clone());
    let wait = counted && old.is_none();
    let mut base = if counted { Some(old.unwrap_or_else(raw)) } else { None };
    let mut next = Instant::now() + Duration::from_millis(if wait { 500 } else { 0 });
    let mut said: Option<Instant> = None;
    let mut waiting: Vec<&'static str> = slow.iter().copied().filter(|kind| FAR.contains(kind)).collect();
    let (listing, faces) = (Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(HashSet::new())));
    while !work.stopped() {
        // 头一次问到磁盘剩多少，马上说
        if said.is_some() && !waiting.is_empty() {
            let there = |kind: &&'static str| shared().kept.contains_key(*kind);
            if waiting.iter().any(there) {
                waiting.retain(|kind| !there(kind));
                // 离上次太近减不出数，隔一小会儿
                next = Instant::now() + Duration::from_millis(300);
                said = None;
            }
        }
        let now = Instant::now();
        if now < next {
            sleep((next - now).min(Duration::from_millis(100)));
            continue;
        }
        next = (next + Duration::from_secs_f64(every)).max(now + Duration::from_secs_f64(every / 2.0));
        let dark = BLACK.load(Ordering::Relaxed) || locked();
        // 差不到半步的一起说
        if said.is_some_and(|at| at.elapsed().as_secs_f64() < paced(every, dark, nobody(), power().SystemStatusFlag == 1) - every / 2.0) {
            continue;
        }
        said = Some(now);
        let mut out = Map::new();
        if counted {
            let new = raw();
            shared().last = Some((Instant::now(), new.clone()));
            let made = base.as_ref().and_then(|old| spent(old, &new, &asked, (every * 1.5).max(60.0)));
            base = Some(new);
            // 睡醒以后第一次隔得太久，不算
            let Some(made) = made else { continue };
            out = made;
        }
        slow.iter().for_each(|kind| _ = out.insert((*kind).into(), read(kind, gap(kind), dark)));
        if !out.is_empty() && !work.stopped() {
            work.say(Value::Object(out));
        }
        if asked.contains("programs") && !dark && !listing.swap(true, Ordering::Relaxed) {
            list(work, &listing, &faces);
        }
    }
    Ok(Value::Null)
}
/// 头一次要画几十个图标，另开一条线，别让别的数等着。上一次还没列完就不再排。
fn list(work: &Work, listing: &Arc<AtomicBool>, faces: &Arc<Mutex<HashSet<String>>>) {
    let (work, listing, faces) = (work.clone(), listing.clone(), faces.clone());
    thread::spawn(move || {
        let found = programs::list();
        let mut shown = faces.lock().unwrap_or_else(|e| e.into_inner());
        let mut icons = Map::new();
        for (id, place) in found.faces {
            if work.stopped() {
                return;
            }
            // 图标只在第一次见到时给，以后只说编号
            if shown.insert(id.clone()) && let Some(icon) = programs::icon(&place, 40) {
                icons.insert(id, json!(icon));
            }
        }
        if !work.stopped() {
            work.say(json!({ "programs": if found.programs.is_empty() { json!({ "failed": "failed:broken" }) } else { json!({ "programs": found.programs, "apps": found.apps, "icons": icons }) } }));
        }
        listing.store(false, Ordering::Relaxed);
    });
}
/// 这台电脑读得到哪几样，读不到的界面上不该出现。
fn kinds(_: &Value, _: &Work) -> Done {
    let gpu = Gpu::new().is_some_and(|gpu| { sleep(Duration::from_millis(120)); gpu.read().is_some() });
    let mut all: Vec<&str> = KINDS.into_iter().filter(|kind| !["heat", "power", "fans"].contains(kind) && (*kind != "gpu" || gpu) && (*kind != "battery" || !packs().is_empty())).collect();
    all.sort_unstable();
    Ok(json!(all))
}
fn health(_: &Value, _: &Work) -> Done {
    Ok(monitor_rules::health(&packs()))
}

pub const JOBS: &[Job] = &[stays("system.stats", listen), once("system.kinds", kinds), once("system.batteryHealth", health)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn counts_go_up() {
        let old = raw();
        sleep(Duration::from_millis(300));
        let new = raw();
        assert!(!new.cores.is_empty() && new.cores.iter().zip(&old.cores).all(|(new, old)| new.1 >= old.1 && new.0 <= new.1));
        let all = spent(&old, &new, &COUNTED.map(str::to_owned).into(), 60.0).unwrap();
        assert!((0.0..=100.0).contains(&all["cpu"]["all"].as_f64().unwrap()));
    }

    #[test]
    fn reads_what_every_computer_has() {
        let now = memory();
        assert!(now["all"].as_u64().unwrap() > now["used"].as_u64().unwrap() && [1, 2, 4].contains(&now["pressure"].as_u64().unwrap()));
        assert!(space()["size"].as_u64().unwrap() > 0 && !disks().as_array().unwrap().is_empty());
        let all = kinds(&Value::Null, &idle()).unwrap();
        assert!(all.as_array().unwrap().contains(&json!("cpu")) && !all.as_array().unwrap().contains(&json!("heat")));
        assert!(battery().is_null() || battery()["cycles"].is_number());
    }

    #[test]
    fn refuses_what_it_cannot_measure_and_stops_at_once() {
        assert_eq!(listen(&json!({ "kinds": ["cpu", "x"], "every": 1 }), &idle()).unwrap_err().0, "failed:kinds");
        assert_eq!(listen(&json!({ "kinds": ["cpu"], "every": 0.5 }), &idle()).unwrap_err().0, "limit:every");
        let work = idle();
        let stop = work.clone();
        let going = thread::spawn(move || listen(&json!({ "kinds": ["cpu", "memory", "space"], "every": 1 }), &work).unwrap());
        sleep(Duration::from_millis(900));
        stop.stop();
        let from = Instant::now();
        going.join().unwrap();
        assert!(from.elapsed() < Duration::from_millis(400));
    }
}
