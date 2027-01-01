//! 声音这几样公用的：有哪些设备、换默认的、谁在用声音。没在真机上跑过。

use std::{
    collections::HashMap,
    ffi::c_void,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};

use serde_json::Value;
use windows::{
    Win32::{
        Devices::FunctionDiscovery::{PKEY_Device_ContainerId, PKEY_Device_EnumeratorName, PKEY_Device_FriendlyName, PKEY_DeviceInterface_FriendlyName},
        Foundation::{CloseHandle, E_ACCESSDENIED, FILETIME, HANDLE, PROPERTYKEY, S_OK, SIZE, STILL_ACTIVE},
        Graphics::Gdi::{BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DeleteObject, GetDC, GetDIBits, GetObjectW, HBITMAP, ReleaseDC},
        Media::Audio::{Endpoints::IAudioEndpointVolume, *},
        Storage::{
            FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW},
            Packaging::Appx::GetApplicationUserModelId,
        },
        System::{
            Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, STGM_READ},
            Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS},
            Performance::{QueryPerformanceCounter, QueryPerformanceFrequency},
            Threading::{GetExitCodeProcess, GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        },
        UI::Shell::{IShellItem, IShellItemImageFactory, PropertiesSystem::IPropertyStore, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY, SIIGBF_ICONONLY, SIIGBF_RESIZETOFIT},
    },
    core::{BSTR, GUID, HRESULT, HSTRING, Interface, PCWSTR, PWSTR, Result},
};

use super::sound_rules::{Level, bus, kind};
use crate::Trouble;

/// 用系统组件的每条线先建一个，放在最前面，这样最后才放掉。
pub struct Com(bool);
impl Com {
    pub fn new() -> Self {
        // SAFETY: 和 `drop` 里的成对
        Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
    }
}
impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: 这条线上开过，用到的组件都已经放掉
            unsafe { CoUninitialize() };
        }
    }
}

pub fn trouble(error: &windows::core::Error) -> Trouble {
    const DISK_FULL: HRESULT = HRESULT::from_win32(112);
    Trouble(match error.code() {
        DISK_FULL => "limit:disk".into(),
        E_ACCESSDENIED => "denied:system".into(),
        _ => format!("failed:{}", error.message().trim()),
    })
}
pub fn text<'a>(data: &'a Value, name: &str) -> std::result::Result<&'a str, Trouble> {
    data[name].as_str().filter(|text| !text.is_empty()).ok_or_else(|| Trouble(format!("failed:{name}")))
}
/// 系统给的字，抄走就还给它。
fn take(text: Result<PWSTR>) -> Option<String> {
    let text = text.ok()?;
    // SAFETY: 系统刚给的，有结尾；抄完才放
    unsafe {
        let found = text.to_string().ok();
        CoTaskMemFree(Some(text.0 as *const c_void));
        found
    }
}
/// 现在是第几秒，和声音包上写的时间同一个钟。
pub fn clock() -> f64 {
    static EVERY: LazyLock<f64> = LazyLock::new(|| {
        let mut every = 0;
        // SAFETY: 写进自己的变量；这个系统上不会失败
        _ = unsafe { QueryPerformanceFrequency(&mut every) };
        every.max(1) as f64
    });
    let mut now = 0;
    // SAFETY: 同上
    _ = unsafe { QueryPerformanceCounter(&mut now) };
    now as f64 / *EVERY
}

// —— 设备

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Way {
    Out,
    In,
}
impl Way {
    pub const ALL: [Self; 2] = [Self::Out, Self::In];
    pub fn name(self) -> &'static str {
        if self == Self::Out { "out" } else { "in" }
    }
    pub fn read(data: &Value) -> std::result::Result<Self, Trouble> {
        Self::ALL.into_iter().find(|way| data["way"] == way.name()).ok_or_else(|| Trouble("failed:way".into()))
    }
    pub fn flow(self) -> EDataFlow {
        if self == Self::Out { eRender } else { eCapture }
    }
}

pub struct Device {
    pub id: String,
    /// 写给用户看的，例如“扬声器 (Realtek(R) Audio)”。
    pub name: String,
    /// 设备自己的名字。
    pub maker: String,
    pub kind: &'static str,
    pub form: u32,
    /// 同一台机器上的几个口，这个一样。
    pub body: String,
    own: IMMDevice,
}
impl Device {
    pub fn volume(&self) -> Result<IAudioEndpointVolume> {
        // SAFETY: 设备还拿着；拔掉了会报错
        unsafe { self.own.Activate(CLSCTX_ALL, None) }
    }
    pub fn client(&self) -> Result<IAudioClient> {
        // SAFETY: 同上
        unsafe { self.own.Activate(CLSCTX_ALL, None) }
    }
}

pub fn listed() -> Result<IMMDeviceEnumerator> {
    // SAFETY: 这条线上已经有 `Com`
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}
fn words(store: &IPropertyStore, key: &PROPERTYKEY) -> String {
    // SAFETY: 读出来的归自己，放掉时会清
    unsafe { store.GetValue(key) }.ok().and_then(|value| BSTR::try_from(&value).ok()).map(|text| text.to_string()).unwrap_or_default()
}
fn device(own: IMMDevice) -> Option<Device> {
    /// 设备在系统里的位置，形如 `{1}.USB\VID_…`。没写进文档，只在系统没直接说接在哪时才看。
    const PLACE: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0xb3f8fa53_0004_438e_9003_51a46e139bfc), pid: 2 };
    // SAFETY: 设备还拿着
    let (id, store) = unsafe { (take(own.GetId())?, own.OpenPropertyStore(STGM_READ).ok()?) };
    // SAFETY: 同 `words`
    let form = unsafe { store.GetValue(&PKEY_AudioEndpoint_FormFactor) }.ok().and_then(|value| u32::try_from(&value).ok()).unwrap_or(10);
    let kind = kind(&bus(&words(&store, &PKEY_Device_EnumeratorName), &words(&store, &PLACE)), form);
    Some(Device { id, name: words(&store, &PKEY_Device_FriendlyName), maker: words(&store, &PKEY_DeviceInterface_FriendlyName), kind, form, body: words(&store, &PKEY_Device_ContainerId), own })
}
/// 接着能用的。
pub fn devices(way: Way) -> Vec<Device> {
    let all = || -> Result<Vec<Device>> {
        // SAFETY: 编号都在个数以内
        unsafe {
            let all = listed()?.EnumAudioEndpoints(way.flow(), DEVICE_STATE_ACTIVE)?;
            Ok((0..all.GetCount()?).filter_map(|n| device(all.Item(n).ok()?)).collect())
        }
    };
    all().unwrap_or_default()
}
pub fn find(id: &str, way: Way) -> Option<Device> {
    devices(way).into_iter().find(|one| one.id == id)
}
fn used(way: Way, role: ERole) -> Option<String> {
    // SAFETY: 只读
    unsafe { take(listed().ok()?.GetDefaultAudioEndpoint(way.flow(), role).ok()?.GetId()) }
}
/// 系统现在用的。
pub fn usual(way: Way) -> Option<String> {
    used(way, eConsole)
}

use policy::IPolicyConfig;
// 占位置的那几个没人叫
#[allow(dead_code)]
mod policy {
    use windows::core::{HRESULT, PCWSTR};
    use windows_core::{IUnknown, IUnknown_Vtbl};

    /// 换默认设备。系统没有公开的办法，这个接口没写进文档，但从 Windows 7 到 11 没变过，换声音设备的软件都用它。
    /// 只用得着后面那一个，前面十个占着位置。
    #[windows_core::interface("f8679f50-850a-41cf-9c72-430f290290c8")]
    pub unsafe trait IPolicyConfig: IUnknown {
        fn unused_0(&self) -> HRESULT;
        fn unused_1(&self) -> HRESULT;
        fn unused_2(&self) -> HRESULT;
        fn unused_3(&self) -> HRESULT;
        fn unused_4(&self) -> HRESULT;
        fn unused_5(&self) -> HRESULT;
        fn unused_6(&self) -> HRESULT;
        fn unused_7(&self) -> HRESULT;
        fn unused_8(&self) -> HRESULT;
        fn unused_9(&self) -> HRESULT;
        pub fn set_default(&self, id: PCWSTR, role: i32) -> HRESULT;
    }
}
/// 换成用它，通话用的也一起换。已经是了就不动。
pub fn use_it(id: &str, way: Way) -> Result<()> {
    const POLICY: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    let roles = [eConsole, eMultimedia, eCommunications];
    if roles.iter().all(|role| used(way, *role).as_deref() == Some(id)) {
        return Ok(());
    }
    let id = HSTRING::from(id);
    // SAFETY: 接口的样子见上；字用完才放
    unsafe {
        let policy: IPolicyConfig = CoCreateInstance(&POLICY, None, CLSCTX_ALL)?;
        roles.iter().try_for_each(|role| policy.set_default(PCWSTR(id.as_ptr()), role.0).ok())
    }
}

// —— 谁在用声音

/// 一个应用的一份声音，就是系统音量合成器里的一条。
pub struct Session {
    pub app: App,
    pub pid: u32,
    pub playing: bool,
    /// 应用重开也不变的编号。
    pub key: String,
    /// 只认这一次的。
    pub once: String,
    volume: ISimpleAudioVolume,
}
impl Session {
    pub fn level(&self) -> Result<Level> {
        // SAFETY: 只读
        unsafe { Ok(Level { volume: self.volume.GetMasterVolume()?, muted: self.volume.GetMute()?.as_bool() }) }
    }
    pub fn set(&self, to: &Level) -> Result<()> {
        // SAFETY: 音量在 0 到 1 之间
        unsafe {
            self.volume.SetMasterVolume(to.volume, std::ptr::null())?;
            self.volume.SetMute(to.muted, std::ptr::null())
        }
    }
}
/// 正在用声音的，系统提示音和我们自己的不算。
pub fn sessions(way: Way) -> Vec<Session> {
    let mut known = HashMap::new();
    devices(way).iter().filter_map(|device| on_device(device, &mut known).ok()).flatten().collect()
}
fn on_device(device: &Device, known: &mut HashMap<u32, Option<App>>) -> Result<Vec<Session>> {
    let mut found = vec![];
    // SAFETY: 编号都在个数以内；应用刚好退了的会报错，跳过
    unsafe {
        let manager: IAudioSessionManager2 = device.own.Activate(CLSCTX_ALL, None)?;
        let all = manager.GetSessionEnumerator()?;
        for n in 0..all.GetCount()? {
            let Ok(one) = all.GetSession(n).and_then(|one| one.cast::<IAudioSessionControl2>()) else { continue };
            let (Ok(state), Ok(pid)) = (one.GetState(), one.GetProcessId()) else { continue };
            if state == AudioSessionStateExpired || pid == 0 || one.IsSystemSoundsSession() == S_OK {
                continue;
            }
            let Some(app) = known.entry(pid).or_insert_with(|| owner(pid)).clone() else { continue };
            let (Some(key), Some(once), Ok(volume)) = (take(one.GetSessionIdentifier()), take(one.GetSessionInstanceIdentifier()), one.cast()) else { continue };
            found.push(Session { app, pid, playing: state == AudioSessionStateActive, key, once, volume });
        }
    }
    Ok(found)
}

/// 一个应用。编号和 `ext/atlas-native/src/win/ax.rs` 算的一样：商店应用是系统给的，别的是小写的程序文件名。
#[derive(Clone, Debug)]
pub struct App {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
}
struct Process(HANDLE);
impl Process {
    fn open(pid: u32) -> Option<Self> {
        // SAFETY: 打不开就是空的，打开的在 `drop` 里关
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok().map(Self)
    }
}
impl Drop for Process {
    fn drop(&mut self) {
        // SAFETY: 自己打开的，只关一次
        _ = unsafe { CloseHandle(self.0) };
    }
}
fn cut(buffer: &[u16]) -> String {
    String::from_utf16_lossy(buffer.split(|c| *c == 0).next().unwrap_or_default())
}
fn app(pid: u32) -> Option<App> {
    static NAMES: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);
    let process = Process::open(pid)?;
    let (mut path, mut length) = (vec![0; 1024], 1024);
    // SAFETY: 大小照实写了
    unsafe { QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut length) }.ok()?;
    let path = PathBuf::from(cut(&path));
    let (mut store, mut length) = (vec![0; 256], 256);
    // SAFETY: 同上
    let store = unsafe { GetApplicationUserModelId(process.0, &mut length, Some(PWSTR(store.as_mut_ptr()))) }.is_ok().then(|| cut(&store));
    let id = store.clone().unwrap_or(path.file_name()?.to_string_lossy().to_lowercase());
    // 问名字要读文件，同一个应用只问一次
    let known = NAMES.lock().unwrap_or_else(|e| e.into_inner()).get(&id).cloned();
    let name = known.unwrap_or_else(|| {
        let name = store.and_then(|id| shell_name(&id)).or_else(|| described(&path)).unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy().into_owned());
        NAMES.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), name.clone());
        name
    });
    Some(App { id, name, path })
}
fn shell_name(id: &str) -> Option<String> {
    // SAFETY: 这条线上已经有 `Com`
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(format!("shell:AppsFolder\\{id}")), None).ok()?;
        take(item.GetDisplayName(SIGDN_NORMALDISPLAY))
    }
}
/// 程序文件里写的名字。
fn described(path: &Path) -> Option<String> {
    let path = HSTRING::from(path);
    // SAFETY: 读到的都在 `info` 里面，它活到最后；长度是系统说的
    unsafe {
        let size = GetFileVersionInfoSizeW(&path, None);
        let mut info = vec![0u8; size as usize];
        GetFileVersionInfoW(&path, None, size, info.as_mut_ptr().cast()).ok()?;
        let read = |what: &str| -> Option<Vec<u16>> {
            let (mut at, mut length) = (std::ptr::null_mut(), 0);
            let found = VerQueryValueW(info.as_ptr().cast(), &HSTRING::from(what), &mut at, &mut length).as_bool() && length > 0;
            found.then(|| std::slice::from_raw_parts(at.cast::<u16>(), length as usize).to_vec())
        };
        // 这一项的长度按字节算，两个数在最前面
        let language = read("\\VarFileInfo\\Translation").filter(|all| all.len() >= 2)?;
        let name = cut(&read(&format!("\\StringFileInfo\\{:04x}{:04x}\\FileDescription", language[0], language[1]))?);
        Some(name.trim().to_owned()).filter(|name| !name.is_empty())
    }
}
/// 每个进程是谁开的。
fn parents() -> HashMap<u32, u32> {
    let mut all = HashMap::new();
    // SAFETY: 大小照实写了，用完就关
    unsafe {
        let Ok(list) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return all };
        let list = Process(list);
        let mut one = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(list.0, &mut one).is_ok();
        while more {
            all.insert(one.th32ProcessID, one.th32ParentProcessID);
            more = Process32NextW(list.0, &mut one).is_ok();
        }
    }
    all
}
/// 编号会给别的程序重用：比孩子还晚开的不是它的上一级。
fn parent(pid: u32, all: &HashMap<u32, u32>) -> Option<u32> {
    let up = *all.get(&pid).filter(|up| **up > 4)?;
    (since(up)? <= since(pid)?).then_some(up)
}
/// 网页做的应用，声音由一个公用的小程序发出，算到开它的那个应用头上。
fn owner(pid: u32) -> Option<App> {
    const SHARED: &str = "msedgewebview2.exe";
    let ours = std::env::current_exe().ok().and_then(|path| Some(path.file_name()?.to_string_lossy().to_lowercase()));
    let mut found = app(pid)?;
    if found.id == SHARED {
        let (all, mut up) = (parents(), pid);
        for _ in 0..8 {
            let Some(next) = parent(up, &all) else { break };
            up = next;
            found = app(up)?;
            if found.id != SHARED {
                break;
            }
        }
    }
    (Some(&found.id) != ours.as_ref()).then_some(found)
}
/// 听一个应用要从它最上面的那个进程听起，下面的都带上。返回现在有哪几个。
pub fn roots(id: &str) -> Vec<u32> {
    let all = parents();
    let mut found: Vec<u32> = sessions(Way::Out)
        .into_iter()
        .filter(|one| one.app.id == id)
        .map(|one| {
            let mut top = one.pid;
            for _ in 0..8 {
                match parent(top, &all).filter(|up| owner(*up).is_some_and(|app| app.id == id)) {
                    Some(up) => top = up,
                    None => break,
                }
            }
            top
        })
        .collect();
    found.sort_unstable();
    found.dedup();
    found
}

/// 还开着的话，是什么时候开的。
fn since(pid: u32) -> Option<u64> {
    let process = Process::open(pid)?;
    let (mut code, mut times) = (0, [FILETIME::default(); 4]);
    let [born, ended, kernel, user] = &mut times;
    // SAFETY: 写进自己的变量
    unsafe {
        GetExitCodeProcess(process.0, &mut code).ok()?;
        GetProcessTimes(process.0, born, ended, kernel, user).ok()?;
    }
    (code == STILL_ACTIVE.0 as u32).then(|| u64::from(born.dwHighDateTime) << 32 | u64::from(born.dwLowDateTime))
}
/// 编号会给别的程序重用，和它一起才认得准。没开着是空的。
pub fn started(pid: u32) -> String {
    since(pid).map(|at| at.to_string()).unwrap_or_default()
}

/// 应用的图标，`data:` 开头的一段。每个应用只取一次。
pub fn icon(app: &App) -> String {
    static ICONS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);
    if let Some(known) = ICONS.lock().unwrap_or_else(|e| e.into_inner()).get(&app.id) {
        return known.clone();
    }
    let made = draw(app).unwrap_or_default();
    ICONS.lock().unwrap_or_else(|e| e.into_inner()).insert(app.id.clone(), made.clone());
    made
}
fn draw(app: &App) -> Option<String> {
    use base64::Engine;
    let place = if app.id.contains('!') { HSTRING::from(format!("shell:AppsFolder\\{}", app.id)) } else { HSTRING::from(app.path.as_path()) };
    // SAFETY: 图用完就删
    let (width, height, pixels) = unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&place, None).ok()?;
        let image = item.GetImage(SIZE { cx: 64, cy: 64 }, SIIGBF_RESIZETOFIT | SIIGBF_ICONONLY).ok()?;
        let read = pixels(image);
        _ = DeleteObject(image.into());
        read?
    };
    let mut png = std::io::Cursor::new(vec![]);
    image::RgbaImage::from_raw(width, height, pixels)?.write_to(&mut png, image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner())))
}
/// 系统给的是蓝绿红、乘过透明度的，换成平常的。
///
/// # Safety
/// `image` 要还没删。
unsafe fn pixels(image: HBITMAP) -> Option<(u32, u32, Vec<u8>)> {
    let mut about = BITMAP::default();
    // SAFETY: 大小照实写了；高写成负的是从上往下排
    let mut raw = unsafe {
        (GetObjectW(image.into(), size_of::<BITMAP>() as i32, Some((&raw mut about).cast())) != 0 && about.bmWidth > 0 && about.bmHeight > 0).then_some(())?;
        let mut raw = vec![0u8; about.bmWidth as usize * about.bmHeight as usize * 4];
        let mut info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: about.bmWidth, biHeight: -about.bmHeight, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
        let screen = GetDC(None);
        let rows = GetDIBits(screen, image, 0, about.bmHeight as u32, Some(raw.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
        ReleaseDC(None, screen);
        (rows > 0).then_some(raw)?
    };
    // 老图标没有透明度，全是零，当成不透明
    let solid = raw.chunks_exact(4).all(|p| p[3] == 0);
    for p in raw.chunks_exact_mut(4) {
        let alpha = if solid { 255 } else { u32::from(p[3]) };
        let plain = |x: u8| (u32::from(x) * 255).checked_div(alpha).unwrap_or(0).min(255) as u8;
        (p[0], p[1], p[2], p[3]) = (plain(p[2]), plain(p[1]), plain(p[0]), alpha as u8);
    }
    Some((about.bmWidth as u32, about.bmHeight as u32, raw))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 没有声卡的机器上名单是空的，也要能过。
    #[test]
    fn looks_without_touching_anything() {
        let _com = Com::new();
        for way in Way::ALL {
            let all = devices(way);
            assert!(all.iter().all(|one| !one.id.is_empty()));
            assert!(usual(way).is_none_or(|id| all.iter().any(|one| one.id == id)));
            assert!(find("nothing", way).is_none());
            _ = sessions(way);
        }
        assert!(roots("nothing.exe").is_empty());
        let before = clock();
        assert!(clock() >= before);
    }

    #[test]
    fn knows_a_program() {
        let _com = Com::new();
        let me = std::process::id();
        assert!(!started(me).is_empty() && started(me) == started(me));
        assert!(started(u32::MAX - 3).is_empty());
        let one = app(me).unwrap();
        assert!(one.id.ends_with(".exe") && one.id == one.id.to_lowercase() && !one.name.is_empty());
        assert!(owner(me).is_none(), "自己不算");
        assert!(parents().contains_key(&me));
    }
}
