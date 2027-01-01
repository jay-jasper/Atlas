//! 接着的磁盘：能推出的有哪些、推出、推不出来时谁占着，接上和拔掉时说一声。

use std::{collections::{HashMap, HashSet}, fs::{File, OpenOptions}, os::windows::{fs::OpenOptionsExt, io::AsRawHandle}, sync::{LazyLock, Mutex, mpsc::channel}, thread, time::{Duration, Instant}};

use base64::Engine;
use serde_json::{Value, json};
use windows::{
    Win32::{
        Devices::{DeviceAndDriverInstallation::*, Properties::{DEVPKEY_Device_Capabilities, DEVPKEY_Device_InstanceId, DEVPROPTYPE}},
        Foundation::{ERROR_NO_MEDIA_IN_DRIVE, ERROR_NOT_READY, GENERIC_READ, GENERIC_WRITE, HANDLE, SIZE},
        Graphics::Gdi::{BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDIBits},
        Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW},
        System::{Diagnostics::Debug::{SEM_FAILCRITICALERRORS, SetThreadErrorMode}, EventLog::*, IO::DeviceIoControl, Ioctl::*, SystemInformation::GetSystemWindowsDirectoryW},
        UI::{Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SHFILEINFOW, SHGFI_DISPLAYNAME, SHGetFileInfoW, SIIGBF_ICONONLY}, WindowsAndMessaging::WM_DEVICECHANGE},
    },
    core::{HSTRING, PCWSTR, w},
};

use super::{super::system_rules::{self as rules, Drive, How}, chinese, programs::{Program, windowed}, wide, window::{Com, Ears, follow}};
use crate::{Done, Work};

struct Disk {
    /// `E:\`。
    path: String,
    /// 在哪块盘上。一块盘分了几个区的，推一个就全推了。
    whole: String,
    /// 系统给那块盘的编号；光驱没有。
    number: Option<u32>,
    how: How,
}

/// 打开一块盘来问它的事。`access` 是 0 时不用管理员。
fn open(place: &str, access: u32) -> Option<File> {
    const EVERYONE: u32 = 7;
    OpenOptions::new().access_mode(access).share_mode(EVERYONE).open(place).ok()
}
fn letter(path: &str) -> String {
    format!(r"\\.\{}", path.trim_end_matches('\\'))
}
/// 问一件事，答案写进 `T`。
fn ask<T: Default>(disk: &File, code: u32, given: &[u8]) -> Option<T> {
    let (mut out, mut used) = (T::default(), 0);
    // SAFETY: 句柄开着，两块地方的大小照实写了；`T` 只用系统的纯数据结构
    unsafe { DeviceIoControl(HANDLE(disk.as_raw_handle()), code, (!given.is_empty()).then_some(given.as_ptr().cast()), given.len() as u32, Some((&raw mut out).cast()), size_of::<T>() as u32, Some(&mut used), None) }.ok()?;
    Some(out)
}
fn tell(disk: &File, code: u32) -> windows::core::Result<()> {
    let mut used = 0;
    // SAFETY: 句柄开着，没有给它看的，也没有要它写的
    unsafe { DeviceIoControl(HANDLE(disk.as_raw_handle()), code, None, 0, None, 0, Some(&mut used), None) }
}
/// 是哪一类设备、第几个。
fn number(disk: &File) -> Option<(u32, u32)> {
    let about: STORAGE_DEVICE_NUMBER = ask(disk, IOCTL_STORAGE_GET_DEVICE_NUMBER, &[])?;
    Some((about.DeviceType, about.DeviceNumber))
}
/// 接在什么线上。
fn bus(disk: &File) -> i32 {
    // 要问的那一项和问法都是 0：`StorageDeviceProperty`、`PropertyStandardQuery`
    ask::<STORAGE_DEVICE_DESCRIPTOR>(disk, IOCTL_STORAGE_QUERY_PROPERTY, &[0; size_of::<STORAGE_PROPERTY_QUERY>()]).map_or(0, |about| about.BusType.0)
}
/// 光驱、读卡器里没有东西的不算。
fn empty(path: &HSTRING) -> bool {
    // SAFETY: 什么都不要它写，只看成不成
    unsafe { GetVolumeInformationW(path, None, None, None, None, None) }.is_err_and(|error| [ERROR_NOT_READY, ERROR_NO_MEDIA_IN_DRIVE].iter().any(|one| error.code() == one.to_hresult()))
}
fn all() -> Vec<Disk> {
    // SAFETY: 只影响这条线：光驱空着时别弹“请插入磁盘”
    _ = unsafe { SetThreadErrorMode(SEM_FAILCRITICALERRORS, None) };
    let mut buffer = [0; 260];
    // SAFETY: 大小由切片带着
    unsafe { GetSystemWindowsDirectoryW(Some(&mut buffer)) };
    let home: String = wide(&buffer).chars().take(2).collect();
    let home_disk = open(&letter(&home), 0).as_ref().and_then(number);
    // SAFETY: 没有参数。每一位是一个盘符
    let letters = unsafe { GetLogicalDrives() };
    (0..26u8).filter(|n| letters >> n & 1 == 1).filter_map(|n| {
        let path = format!("{}:\\", char::from(b'A' + n));
        let name = HSTRING::from(&path);
        // SAFETY: 名字用完才放
        let drive = match unsafe { GetDriveTypeW(&name) } {
            2 => Drive::Removable,
            3 => Drive::Fixed,
            5 => Drive::Disc,
            _ => return None,
        };
        let disk = open(&letter(&path), 0)?;
        let mine = number(&disk);
        let how = rules::ejects(drive, bus(&disk), path.starts_with(&home) || mine.is_some() && mine == home_disk)?;
        (!empty(&name)).then(|| Disk { whole: mine.map_or_else(|| path.clone(), |(kind, n)| format!("{kind}/{n}")), number: mine.filter(|_| drive != Drive::Disc).map(|(_, n)| n), path, how })
    }).collect()
}

/// 和文件资源管理器里写的一样，例如 `KINGSTON (E:)`。
fn name(path: &str) -> String {
    let mut about = SHFILEINFOW::default();
    // SAFETY: 大小照实写了
    unsafe { SHGetFileInfoW(&HSTRING::from(path), Default::default(), Some(&mut about), size_of::<SHFILEINFOW>() as u32, SHGFI_DISPLAYNAME) };
    Some(wide(&about.szDisplayName)).filter(|name| !name.is_empty()).unwrap_or_else(|| path.trim_end_matches('\\').to_owned())
}
/// 能直接给界面显示的图标，64 见方。没画成是空的。
fn icon(path: &str) -> String {
    // 图标要一会儿才画好，看过的留着
    static KNOWN: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);
    let key = format!("{path} {}", name(path));
    if let Some(found) = KNOWN.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
        return found.clone();
    }
    let made = draw(path).unwrap_or_default();
    KNOWN.lock().unwrap_or_else(|e| e.into_inner()).insert(key, made.clone());
    made
}
fn draw(path: &str) -> Option<String> {
    const SIDE: i32 = 64;
    let mut pixels = vec![0u8; (SIDE * SIDE * 4) as usize];
    // SAFETY: 图和画布用完都放掉；`pixels` 正好装得下 64×64、每点四字节
    let lines = unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(path), None).ok()?;
        let picture = item.GetImage(SIZE { cx: SIDE, cy: SIDE }, SIIGBF_ICONONLY).ok()?;
        let canvas = CreateCompatibleDC(None);
        // 高写成负的，第一行就是最上面那行
        let mut about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: SIDE, biHeight: -SIDE, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
        let lines = GetDIBits(canvas, picture, 0, SIDE as u32, Some(pixels.as_mut_ptr().cast()), &mut about, DIB_RGB_COLORS);
        _ = DeleteDC(canvas);
        _ = DeleteObject(picture.into());
        lines
    };
    (lines == SIDE).then(|| png(pixels, SIDE as u32)).flatten()
}
/// Windows 给的是蓝绿红、颜色已经乘过透明度，换成 PNG 的写法。
pub fn png(mut pixels: Vec<u8>, side: u32) -> Option<String> {
    for dot in pixels.chunks_exact_mut(4) {
        dot.swap(0, 2);
        let clear = u32::from(dot[3]);
        if clear > 0 {
            dot[..3].iter_mut().for_each(|c| *c = (u32::from(*c) * 255 / clear).min(255) as u8);
        }
    }
    let mut out = std::io::Cursor::new(vec![]);
    image::RgbaImage::from_raw(side, side, pixels)?.write_to(&mut out, image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(out.into_inner())))
}

fn now() -> Value {
    let _com = Com::new();
    let all = all();
    let names: Vec<String> = all.iter().map(|one| name(&one.path)).collect();
    all.iter().zip(&names).map(|(one, name)| {
        let (mut size, mut free) = (0u64, 0u64);
        // SAFETY: 只往这两个数里写。读不到就都是 0
        _ = unsafe { GetDiskFreeSpaceExW(&HSTRING::from(&one.path), None, Some(&mut size), Some(&mut free)) };
        let with: Vec<&String> = all.iter().zip(&names).filter(|(other, _)| other.whole == one.whole && other.path != one.path).map(|(_, name)| name).collect();
        json!({ "path": one.path, "name": name, "size": size, "free": free, "icon": icon(&one.path), "with": with })
    }).collect()
}
pub fn list(_: &Value, _: &Work) -> Done {
    Ok(now())
}
/// 剩多少一直在变，不为它再说一次。
fn alike(a: &Value, b: &Value) -> bool {
    let plain = |all: &Value| all.as_array().map(|all| all.iter().map(|one| [&one["path"], &one["name"], &one["size"], &one["with"]].map(Value::clone)).collect::<Vec<_>>());
    plain(a) == plain(b)
}
pub fn listen(_: &Value, work: &Work) -> Done {
    let ears = Ears::open()?;
    // 改名没有广播，隔一会儿自己看
    follow(work, &ears, Duration::from_secs(15), |message, _| (message == WM_DEVICECHANGE).then_some(Duration::from_millis(500)), now, alike)
}

// MARK: 推出

/// 设备的一项，例如编号、能不能拔。
fn property(node: u32, key: &windows::Win32::Foundation::DEVPROPKEY) -> Option<u32> {
    let (mut kind, mut value, mut size) = (DEVPROPTYPE::default(), 0u32, 4);
    // SAFETY: 要的是四字节的数，大小照实写了
    (unsafe { CM_Get_DevNode_PropertyW(node, key, &mut kind, Some((&raw mut value).cast()), &mut size, 0) } == CR_SUCCESS).then_some(value)
}
/// 第几块盘对应的设备。
fn node(number: u32) -> Option<u32> {
    let mut size = 0;
    // SAFETY: 先问要多大，再照这个大小要；名单是一串名字，每个后面一个零
    let all = unsafe {
        (CM_Get_Device_Interface_List_SizeW(&mut size, &GUID_DEVINTERFACE_DISK, PCWSTR::null(), CM_GET_DEVICE_INTERFACE_LIST_PRESENT) == CR_SUCCESS).then_some(())?;
        let mut all = vec![0u16; size as usize];
        (CM_Get_Device_Interface_ListW(&GUID_DEVINTERFACE_DISK, PCWSTR::null(), &mut all, CM_GET_DEVICE_INTERFACE_LIST_PRESENT) == CR_SUCCESS).then_some(all)?
    };
    let place = all.split(|c| *c == 0).filter(|one| !one.is_empty()).map(String::from_utf16_lossy).find(|place| open(place, 0).as_ref().and_then(self::number).is_some_and(|(_, n)| n == number))?;
    let (mut kind, mut id, mut size, mut found) = (DEVPROPTYPE::default(), [0u16; 512], 1024, 0);
    // SAFETY: `size` 是 `id` 有多少字节
    unsafe {
        (CM_Get_Device_Interface_PropertyW(&HSTRING::from(place), &DEVPKEY_Device_InstanceId, &mut kind, Some(id.as_mut_ptr().cast()), &mut size, 0) == CR_SUCCESS).then_some(())?;
        (CM_Locate_DevNodeW(&mut found, PCWSTR(id.as_ptr()), CM_LOCATE_DEVNODE_NORMAL) == CR_SUCCESS).then_some(found)
    }
}
/// 盘插在哪个能拔的设备上：U 盘自己、移动硬盘的盒子。
fn plug(disk: u32) -> Option<u32> {
    let up = |node: u32| {
        let mut above = 0;
        // SAFETY: 只往 `above` 里写
        (unsafe { CM_Get_Parent(&mut above, node, 0) } == CR_SUCCESS).then_some(above)
    };
    let first = up(disk)?;
    std::iter::successors(Some(first), |node| up(*node)).take(3).find(|node| property(*node, &DEVPKEY_Device_Capabilities).is_some_and(|able| able & CM_DEVCAP_REMOVABLE.0 != 0)).or(Some(first))
}
/// 推不出来时是系统说的原因。
fn unplug(number: Option<u32>) -> Result<(), i32> {
    let device = number.and_then(node).and_then(plug).ok_or(0)?;
    let mut why = PNP_VETO_TYPE::default();
    // 刚写完东西、正在被索引的，过一会儿就好了
    for again in 0..3 {
        if again > 0 {
            thread::sleep(Duration::from_millis(700));
        }
        let mut who = [0u16; 260];
        // SAFETY: 要了原因，系统就不会自己弹窗；名字的大小由切片带着
        if unsafe { CM_Request_Device_EjectW(device, Some(&mut why), Some(&mut who), 0) } == CR_SUCCESS {
            return Ok(());
        }
    }
    Err(why.0)
}
/// 只推出里面的卡、光盘。先锁住，有文件开着就锁不上。
fn release(places: &[String], disc: bool) -> Result<(), i32> {
    const OPEN: i32 = 5;
    let access = if disc { GENERIC_READ.0 } else { GENERIC_READ.0 | GENERIC_WRITE.0 };
    // 先全锁上再推，免得推了一半；句柄放掉就解锁
    let all: Vec<File> = places.iter().map(|place| open(&letter(place), access).filter(|disk| tell(disk, FSCTL_LOCK_VOLUME).is_ok()).ok_or(OPEN)).collect::<Result<_, _>>()?;
    for disk in &all {
        tell(disk, FSCTL_DISMOUNT_VOLUME).map_err(|_| OPEN)?;
    }
    all.first().ok_or(0).and_then(|disk| tell(disk, IOCTL_STORAGE_EJECT_MEDIA).map_err(|_| 0))
}
/// 刚才是谁拦住的。推不出来时系统会记进日志，每个人都能看。
fn blockers(since: Instant) -> Vec<(u32, String)> {
    let query = format!("*[System[Provider[@Name='Microsoft-Windows-Kernel-PnP'] and EventID=225 and TimeCreated[timediff(@SystemTime) <= {}]]]", since.elapsed().as_millis() + 1000);
    let mut found = vec![];
    // SAFETY: 每个句柄用完都关；`text` 多大照实写了，单位是字节
    unsafe {
        let Ok(all) = EvtQuery(None, w!("System"), &HSTRING::from(query), EvtQueryChannelPath.0 | EvtQueryReverseDirection.0) else { return found };
        let (mut events, mut many) = ([0isize; 32], 0);
        if EvtNext(all, &mut events, 1000, 0, &mut many).is_ok() {
            for event in events[..many as usize].iter().map(|event| EVT_HANDLE(*event)) {
                let (mut text, mut used, mut count) = (vec![0u16; 8192], 0, 0);
                if EvtRender(None, event, EvtRenderEventXml.0, (text.len() * 2) as u32, Some(text.as_mut_ptr().cast()), &mut used, &mut count).is_ok() {
                    found.extend(rules::blocker(&wide(&text)));
                }
                _ = EvtClose(event);
            }
        }
        _ = EvtClose(all);
    }
    found
}
/// 给用户看的名字；有窗口、能请它退出的带上 `app`。文件资源管理器管着桌面，不能请走。
fn named(all: Vec<(u32, String)>) -> Vec<Value> {
    let _com = Com::new();
    let (windows, mut seen) = (windowed(), HashSet::new());
    all.into_iter().filter_map(|(pid, file)| {
        // 进程号可能已经给了别的程序，名字对得上才算
        let program = Program::of(pid).filter(|one| rules::exe_id(&one.path) == file.to_lowercase());
        let name = program.as_ref().map_or(file, Program::name);
        if name.is_empty() || !seen.insert(name.clone()) {
            return None;
        }
        Some(match program.filter(|one| windows.contains(&one.pid) && one.id != "explorer.exe") {
            Some(one) => json!({ "name": name, "app": { "pid": one.pid, "id": one.id } }),
            None => json!({ "name": name }),
        })
    }).collect()
}
/// `paths` 是推哪几块，不写就是全部。只推列得出来的，写别的位置不会动。
pub fn eject(data: &Value, work: &Work) -> Done {
    let _com = Com::new();
    let wanted: Option<Vec<&str>> = data["paths"].as_array().map(|all| all.iter().filter_map(Value::as_str).collect());
    let (mut done, mut failed, mut tried) = (vec![], vec![], HashSet::new());
    let all = all();
    for one in all.iter().filter(|one| wanted.as_ref().is_none_or(|paths| paths.contains(&one.path.as_str()))) {
        if work.stopped() {
            break;
        }
        // 同一块盘上的，刚才一起推过了
        if !tried.insert(&one.whole) {
            continue;
        }
        let (name, since, (to, from)) = (name(&one.path), Instant::now(), channel());
        let (how, number, places) = (one.how, one.number, all.iter().filter(|other| other.whole == one.whole).map(|other| other.path.clone()).collect::<Vec<_>>());
        thread::spawn(move || _ = to.send(if how == How::Device { unplug(number) } else { release(&places, number.is_none()) }));
        match from.recv_timeout(Duration::from_secs(60)) {
            Ok(Ok(())) => done.push(name),
            Ok(Err(why)) => {
                // 日志晚一点才写好
                thread::sleep(Duration::from_millis(300));
                failed.push(json!({ "name": name, "why": rules::veto(why, chinese(data)), "by": named(blockers(since)) }));
            }
            Err(_) => failed.push(json!({ "name": name, "late": true, "why": "", "by": [] })),
        }
    }
    Ok(json!({ "done": done, "failed": failed }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn never_lists_the_disk_windows_is_on() {
        let all = list(&Value::Null, &idle()).unwrap();
        let home = std::env::var("SystemDrive").unwrap_or("C:".into());
        for one in all.as_array().unwrap() {
            assert!(!one["path"].as_str().unwrap().starts_with(&home) && !one["name"].as_str().unwrap().is_empty());
        }
        assert!(alike(&all, &now()));
    }

    #[test]
    fn ejects_nothing_it_did_not_list() {
        let done = eject(&json!({ "paths": ["C:\\", "\\\\server\\x", ""] }), &idle()).unwrap();
        assert_eq!(done, json!({ "done": [], "failed": [] }));
        blockers(Instant::now());
    }

    #[test]
    fn turns_pixels_into_a_picture() {
        assert!(png(vec![10, 20, 30, 128].repeat(4), 2).is_some_and(|text| text.starts_with("data:image/png;base64,")));
        assert!(png(vec![0; 3], 2).is_none());
    }
}
