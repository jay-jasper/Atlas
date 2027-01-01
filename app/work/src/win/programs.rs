//! 开着的应用和进程：哪些有窗口、叫什么、图标，哪些不给动，请它退出、让它慢点，和谁最忙。

use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{LazyLock, Mutex},
    thread::sleep,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{FILETIME, HWND, LPARAM, RECT, SIZE, STILL_ACTIVE, WPARAM},
        Graphics::{
            Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute},
            Gdi::{BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC},
        },
        Storage::{EnhancedStorage::PKEY_AppUserModel_ID, FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VS_FIXEDFILEINFO, VerQueryValueW}},
        System::{
            Com::{CLSCTX_ALL, CoCreateInstance, StructuredStorage::PropVariantToStringAlloc},
            Threading::*,
        },
        UI::{
            Shell::{IShellItem, IShellItemImageFactory, IVirtualDesktopManager, PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow}, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY, SIIGBF_ICONONLY, SIIGBF_RESIZETOFIT, VirtualDesktopManager},
            WindowsAndMessaging::*,
        },
    },
    core::HSTRING,
};

use super::{
    Job, apps_rules,
    monitor_rules::{self, Above, Busy},
    once,
    who::{self, Com, Held, One, Program, take, text},
};
use crate::{Done, Trouble, Work};

pub fn trouble(code: impl Into<String>) -> Trouble {
    Trouble(code.into())
}
pub fn windows_folder() -> String {
    std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into())
}
/// 开着我们的那个，就是 Atlas。
pub fn atlas() -> u32 {
    static ATLAS: LazyLock<u32> = LazyLock::new(|| who::table().iter().find(|one| one.pid == std::process::id()).map_or(0, |one| one.parent));
    *ATLAS
}
/// Atlas 和它的能力程序。
pub fn ours(pid: u32) -> bool {
    pid == std::process::id() || pid == atlas()
}

// ---- 窗口 ----

/// 用户看得到、能切过去的窗口，最小化的和在别的桌面上的也算。
#[derive(Clone, Copy)]
pub struct Pane {
    pub window: HWND,
    pub pid: u32,
    pub small: bool,
}
pub fn panes() -> Vec<Pane> {
    let _com = Com::new();
    let mut desks: Option<Option<IVirtualDesktopManager>> = None;
    who::windows().into_iter().filter_map(|window| {
        // SAFETY: 都是问一个窗口，没了就答没有
        let (style, small, owned) = unsafe {
            if !IsWindowVisible(window).as_bool() {
                return None;
            }
            (WINDOW_EX_STYLE(GetWindowLongPtrW(window, GWL_EXSTYLE) as u32), IsIconic(window).as_bool(), GetWindow(window, GW_OWNER).is_ok_and(|owner| !owner.is_invalid()))
        };
        let side = style.contains(WS_EX_TOOLWINDOW) || style.contains(WS_EX_NOACTIVATE) || owned;
        if side && !style.contains(WS_EX_APPWINDOW) || ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "PseudoConsoleWindow"].contains(&&*who::class(window)) {
            return None;
        }
        // 藏着的有两种：在别的桌面上的算，系统先备好还没给人看的不算
        if cloaked(window) {
            // SAFETY: 线上已经说过要用组件
            let desks = desks.get_or_insert_with(|| unsafe { CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_ALL) }.ok());
            // SAFETY: 同上
            if desks.as_ref().is_none_or(|desks| unsafe { desks.IsWindowOnCurrentVirtualDesktop(window) }.map_or(true, |here| here.as_bool())) {
                return None;
            }
        }
        let mut frame = RECT::default();
        // SAFETY: 只写 `frame`
        _ = unsafe { GetWindowRect(window, &mut frame) };
        if !small && (frame.right - frame.left <= 1 || frame.bottom - frame.top <= 1) {
            return None;
        }
        Some(Pane { window, pid: owner(window)?, small })
    }).collect()
}
fn cloaked(window: HWND) -> bool {
    let mut value = 0u32;
    // SAFETY: 大小照实给
    unsafe { DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&raw mut value).cast(), 4) }.is_ok() && value != 0
}
/// 商店应用最小化以后，里面的那块会摘走，只剩系统的外框。外框上写着编号，按编号找它的进程。
pub fn owner(window: HWND) -> Option<u32> {
    let pid = who::owner(window);
    if pid != who::pid_of(window) || who::class(window) != "ApplicationFrameWindow" {
        return Some(pid);
    }
    // SAFETY: 只读一项，那段字由 `take` 放掉
    let id = unsafe {
        let store: IPropertyStore = SHGetPropertyStoreForWindow(window).ok()?;
        take(PropVariantToStringAlloc(&store.GetValue(&PKEY_AppUserModel_ID).ok()?))
    }?;
    who::table().iter().find(|one| program(one).is_some_and(|found| found.store && found.id == id)).map(|one| one.pid)
}

// ---- 是哪个应用 ----

/// 打开几百个进程问一遍要几十毫秒，所以记着；编号会重用，连启动时间一起认。
pub fn program(one: &One) -> Option<Program> {
    static KNOWN: LazyLock<Mutex<HashMap<(u32, u64), Option<Program>>>> = LazyLock::new(Mutex::default);
    let key = (one.pid, one.born);
    if let Some(found) = KNOWN.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
        return found.clone();
    }
    let found = who::program(one.pid);
    let mut known = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    if known.len() > 4000 {
        known.clear();
    }
    known.insert(key, found.clone());
    found
}
/// 显示的名字：商店应用问系统，别的看程序文件里写的，都没有就用文件名。
pub fn title(program: &Program) -> String {
    static NAMES: LazyLock<Mutex<HashMap<Program2, String>>> = LazyLock::new(Mutex::default);
    let key = (program.id.clone(), program.path.clone());
    if let Some(name) = NAMES.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
        return name.clone();
    }
    let name = program.store.then(|| shell_name(&program.id)).flatten().or_else(|| described(&program.path)).unwrap_or_else(|| program.path.file_stem().unwrap_or_default().to_string_lossy().into_owned());
    NAMES.lock().unwrap_or_else(|e| e.into_inner()).insert(key, name.clone());
    name
}
type Program2 = (String, std::path::PathBuf);
fn shell_name(id: &str) -> Option<String> {
    let _com = Com::new();
    // SAFETY: 组件在这个函数里用完就放
    unsafe {
        let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(format!("shell:AppsFolder\\{id}")), None).ok()?;
        take(item.GetDisplayName(SIGDN_NORMALDISPLAY))
    }
}
/// 程序文件里写的说明；`of` 拿整份去读。
fn about<T>(path: &Path, of: impl FnOnce(&dyn Fn(&str) -> Option<(*const u8, u32)>) -> Option<T>) -> Option<T> {
    let path = HSTRING::from(path);
    // SAFETY: 先问多大再照着给；没有说明时大小是 0
    let info = unsafe {
        let size = GetFileVersionInfoSizeW(&path, None);
        let mut info = vec![0u32; size as usize / 4 + 1];
        GetFileVersionInfoW(&path, None, size, info.as_mut_ptr().cast()).ok()?;
        info
    };
    of(&|what| {
        let (mut at, mut length) = (std::ptr::null_mut(), 0);
        // SAFETY: 返回的指在 `info` 里面，它比 `of` 活得久
        let found = unsafe { VerQueryValueW(info.as_ptr().cast(), &HSTRING::from(what), &mut at, &mut length) };
        (found.as_bool() && length > 0 && !at.is_null()).then_some((at.cast_const().cast(), length))
    })
}
fn described(path: &Path) -> Option<String> {
    about(path, |read| {
        // SAFETY: 长度是系统说的，几个字就是几个字
        let words = |what: &str| read(what).map(|(at, length)| unsafe { std::slice::from_raw_parts(at.cast::<u16>(), length as usize) });
        let (at, length) = read("\\VarFileInfo\\Translation")?;
        // SAFETY: 这一项是一对对的两个数，至少有四个字节才读
        let (language, page) = (length >= 4).then(|| unsafe { (at.cast::<u16>().read_unaligned(), at.cast::<u16>().add(1).read_unaligned()) })?;
        let name = text(words(&format!("\\StringFileInfo\\{language:04x}{page:04x}\\FileDescription"))?);
        Some(name.trim().to_owned()).filter(|name| !name.is_empty())
    })
}
/// 程序文件的版本，四段数字。
pub fn version(path: &Path) -> Option<String> {
    about(path, |read| {
        let (at, length) = read("\\")?;
        // SAFETY: 大小够才读
        let found = (length as usize >= size_of::<VS_FIXEDFILEINFO>()).then(|| unsafe { at.cast::<VS_FIXEDFILEINFO>().read_unaligned() })?;
        Some(format!("{}.{}.{}.{}", found.dwFileVersionMS >> 16, found.dwFileVersionMS & 0xffff, found.dwFileVersionLS >> 16, found.dwFileVersionLS & 0xffff))
    })
}
/// 系统画的图标，直接给界面显示。`place` 是文件，或者 `shell:AppsFolder\编号`。
pub fn icon(place: &str, side: u32) -> Option<String> {
    let side = side.clamp(16, 256);
    let _com = Com::new();
    // SAFETY: 位图、屏幕的画布用完都放掉；像素的大小按位图自己说的给
    let (pixels, wide, high) = unsafe {
        let item: IShellItemImageFactory = SHCreateItemFromParsingName(&HSTRING::from(place), None).ok()?;
        let bitmap = item.GetImage(SIZE { cx: side as i32, cy: side as i32 }, SIIGBF_RESIZETOFIT | SIIGBF_ICONONLY).ok()?;
        let mut shape = BITMAP::default();
        GetObjectW(bitmap.into(), size_of::<BITMAP>() as i32, Some((&raw mut shape).cast()));
        let (wide, high) = (shape.bmWidth.clamp(0, 1024), shape.bmHeight.abs().clamp(0, 1024));
        let mut pixels = vec![0u8; (wide * high * 4) as usize];
        // 高写成负的，从最上面一行开始给
        let mut want = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: wide, biHeight: -high, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
        let screen = GetDC(None);
        let lines = GetDIBits(screen, bitmap, 0, high as u32, Some(pixels.as_mut_ptr().cast()), &mut want, DIB_RGB_COLORS);
        ReleaseDC(None, screen);
        _ = DeleteObject(bitmap.into());
        (lines == high && high > 0).then_some((pixels, wide as u32, high as u32))?
    };
    let mut out = std::io::Cursor::new(vec![]);
    image::RgbaImage::from_raw(wide, high, apps_rules::straight(pixels))?.write_to(&mut out, image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", tool::base64(&out.into_inner())))
}
/// 从哪取图标：商店应用的程序文件里没有图标。
pub fn face(program: &Program) -> String {
    if program.store { format!("shell:AppsFolder\\{}", program.id) } else { program.path.to_string_lossy().into_owned() }
}

/// 一个有窗口的应用。
#[derive(Clone)]
pub struct App {
    pub one: One,
    pub program: Program,
    pub name: String,
    /// 全部最小化了。
    pub hidden: bool,
    pub windows: Vec<HWND>,
}
// SAFETY: 窗口的编号只是个数，哪条线上都能用
unsafe impl Send for App {}
/// 开着的应用，最近用过的在前。一个应用开了几份就是几个。Atlas 自己不算。
pub fn apps() -> Vec<App> {
    let all: HashMap<u32, One> = who::table().into_iter().map(|one| (one.pid, one)).collect();
    let mut found: Vec<App> = vec![];
    for pane in panes() {
        if let Some(app) = found.iter_mut().find(|app| app.one.pid == pane.pid) {
            app.windows.push(pane.window);
            app.hidden &= pane.small;
        } else if !ours(pane.pid) && let Some(one) = all.get(&pane.pid) && let Some(program) = program(one) {
            found.push(App { one: one.clone(), name: title(&program), program, hidden: pane.small, windows: vec![pane.window] });
        }
    }
    found
}
/// 请窗口关上。管理员身份的不听普通身份的，是 `false`。
pub fn close(window: HWND) -> bool {
    // SAFETY: 只是放一句话进它的队里，不等
    unsafe { PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)) }.is_ok()
}

// ---- 动它 ----

/// 不给动的：Atlas 和它的能力程序、系统的、看不到放在哪的。资源管理器管着桌面和任务栏，也不动。
pub fn guarded(one: &One) -> bool {
    let path = program(one).map(|program| program.path.to_string_lossy().into_owned()).unwrap_or_default();
    one.pid <= 4 || ours(one.pid) || one.parent == atlas() && one.name.to_lowercase().starts_with("atlas-") || apps_rules::is_system(&path, &windows_folder())
}
/// 还是列出来时的那一个吗：没了、编号给了别人都是空的。
pub fn find(pid: u32, started: &str) -> Option<One> {
    who::table().into_iter().find(|one| one.pid == pid && one.started() == started)
}
/// 打开的就是那一个才算，免得刚好这时编号给了别的程序。
fn exactly(one: &One, rights: PROCESS_ACCESS_RIGHTS) -> Option<Held> {
    let process = who::open(one.pid, rights | PROCESS_QUERY_LIMITED_INFORMATION)?;
    let mut times = [FILETIME::default(); 4];
    let [born, end, system, user] = &mut times;
    // SAFETY: 四个都是自己的
    unsafe { GetProcessTimes(process.0, born, end, system, user) }.ok()?;
    // 已经退出的，只要还有谁拿着它的句柄就照样打得开
    let mut code = 0;
    // SAFETY: 句柄还开着
    unsafe { GetExitCodeProcess(process.0, &mut code) }.ok()?;
    if code != STILL_ACTIVE.0 as u32 {
        return None;
    }
    ((u64::from(times[0].dwHighDateTime) << 32 | u64::from(times[0].dwLowDateTime)) == one.born).then_some(process)
}
/// 强制结束。没保存的会丢，所以只在用户说了强制时用。
pub fn kill(one: &One) -> Result<(), Trouble> {
    if guarded(one) {
        return Err(trouble("denied:process.guarded"));
    }
    let process = exactly(one, PROCESS_TERMINATE).ok_or_else(|| trouble("denied:process"))?;
    let mut critical = false.into();
    // SAFETY: 句柄还开着
    if unsafe { IsProcessCritical(process.0, &mut critical) }.is_err() || critical.as_bool() {
        return Err(trouble("denied:process.guarded"));
    }
    // SAFETY: 同上。上面拦住了结束它会让系统停掉的那种
    unsafe { TerminateProcess(process.0, 1) }.map_err(|_| trouble("denied:process"))
}
fn given(data: &Value) -> Option<(u32, &str)> {
    let pid = data["pid"].as_u64()?.try_into().ok().filter(|pid| *pid > 4)?;
    data["started"].as_str().filter(|at| !at.is_empty()).map(|at| (pid, at))
}
/// 请它退出。`app` 是关它的每个窗口，和用户点右上角一样，它还能问要不要保存。最多等三秒，还在就是 `false`。
fn quit(data: &Value, work: &Work) -> Done {
    let (pid, started) = given(data).ok_or_else(|| trouble("gone:"))?;
    let Some(one) = find(pid, started) else { return Ok(json!(true)) };
    if guarded(&one) {
        return Err(trouble("denied:process.guarded"));
    }
    if data["force"] == true {
        if let Err(error) = kill(&one) {
            return if find(pid, started).is_none() { Ok(json!(true)) } else { Err(error) };
        }
    } else {
        // 不是应用的，藏着的窗口也说一声。一个窗口都没有的听不见，直接答还在，用户能再选强制
        let all: Vec<HWND> = if data["app"] == true { panes().into_iter().filter(|pane| pane.pid == pid).map(|pane| pane.window).collect() } else { who::windows().into_iter().filter(|window| who::pid_of(*window) == pid).collect() };
        if all.is_empty() {
            return Ok(json!(false));
        }
        if all.into_iter().filter(|window| close(*window)).count() == 0 {
            return if find(pid, started).is_none() { Ok(json!(true)) } else { Err(trouble("denied:process")) };
        }
    }
    for _ in 0..30 {
        if find(pid, started).is_none() {
            return Ok(json!(true));
        }
        if work.stopped() {
            break;
        }
        sleep(Duration::from_millis(100));
    }
    Ok(json!(false))
}
/// 放慢以前各是哪一档，放回来时用。我们闲了会退出，那时就不记得了，放回普通那档。
static BEFORE: LazyLock<Mutex<HashMap<(u32, u64), PROCESS_CREATION_FLAGS>>> = LazyLock::new(Mutex::default);
/// 放到最低那档，再请系统给它省电的核心，和任务管理器的“效率模式”一样；或者放回来。返回动了几个。
fn slow(data: &Value, _: &Work) -> Done {
    let on = data["on"] == true;
    let now: HashMap<u32, One> = who::table().into_iter().map(|one| (one.pid, one)).collect();
    let all: Vec<&One> = data["all"].as_array().into_iter().flatten().filter_map(given).filter_map(|(pid, started)| now.get(&pid).filter(|one| one.started() == started)).collect();
    if on && all.iter().any(|one| guarded(one)) {
        return Err(trouble("denied:process.guarded"));
    }
    Ok(json!(all.into_iter().filter(|one| pace(one, on)).count()))
}
fn pace(one: &One, on: bool) -> bool {
    let Some(process) = exactly(one, PROCESS_SET_INFORMATION) else { return false };
    let (key, mut before) = ((one.pid, one.born), BEFORE.lock().unwrap_or_else(|e| e.into_inner()));
    if on {
        // SAFETY: 句柄还开着
        let old = PROCESS_CREATION_FLAGS(unsafe { GetPriorityClass(process.0) });
        if old.0 != 0 && old != IDLE_PRIORITY_CLASS {
            before.insert(key, old);
        }
    }
    let class = if on { IDLE_PRIORITY_CLASS } else { before.remove(&key).unwrap_or(NORMAL_PRIORITY_CLASS) };
    let state = PROCESS_POWER_THROTTLING_STATE { Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION, ControlMask: if on { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 }, StateMask: if on { PROCESS_POWER_THROTTLING_EXECUTION_SPEED } else { 0 } };
    // SAFETY: 句柄还开着，大小照实给。老系统不认省电那一项，不要紧
    unsafe {
        _ = SetProcessInformation(process.0, ProcessPowerThrottling, (&raw const state).cast(), size_of_val(&state) as u32);
        SetPriorityClass(process.0, class)
    }.is_ok()
}

// ---- 谁最忙 ----

/// 每个进程的上一级；和替谁干活时要看的：有窗口的、资源管理器。
pub struct Family {
    pub above: Above,
    pub faces: HashSet<u32>,
    pub shell: HashSet<u32>,
}
impl Family {
    pub fn of(all: &[One]) -> Self {
        Self {
            above: all.iter().map(|one| (one.pid, (one.parent, one.born))).collect(),
            faces: panes().into_iter().map(|pane| pane.pid).collect(),
            shell: all.iter().filter(|one| one.name.eq_ignore_ascii_case("explorer.exe")).map(|one| one.pid).collect(),
        }
    }
    pub fn boss(&self, pid: u32) -> u32 {
        monitor_rules::boss(pid, &self.above, &self.faces, &self.shell)
    }
}
#[derive(Clone, Default)]
pub struct Listed {
    pub programs: Vec<Value>,
    pub apps: Vec<Value>,
    /// 图标的编号，和从哪取。
    pub faces: Vec<(String, String)>,
}
/// 上次列的时候各用了多少，两次相减就是这几秒的。
#[derive(Default)]
struct Last {
    at: Option<Instant>,
    spent: HashMap<(u32, u64), (u64, u64)>,
    said: Listed,
}
static LAST: LazyLock<Mutex<Last>> = LazyLock::new(Mutex::default);
/// 只在列程序的那条线上用：头一次要等半秒才有得减。
pub fn list() -> Listed {
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    // 几个工具一起要的，给同一份
    if last.at.is_some_and(|at| at.elapsed() < Duration::from_millis(400)) {
        return last.said.clone();
    }
    let spent = |all: &[One]| all.iter().map(|one| ((one.pid, one.born), (one.busy, one.wrote))).collect();
    // 隔得久的减出来是一大段的平均，不是现在
    if last.at.is_none_or(|at| at.elapsed() > Duration::from_secs(20)) {
        (last.spent, last.at) = (spent(&who::table()), Some(Instant::now()));
        sleep(Duration::from_millis(500));
    }
    let all: Vec<One> = who::table().into_iter().filter(|one| one.pid != 0).collect();
    let seconds = last.at.map_or(1.0, |at| at.elapsed().as_secs_f64()).max(0.1);
    let family = Family::of(&all);
    let me = all.iter().find(|one| one.pid == std::process::id()).map_or(0, |one| one.session);
    let rows: Vec<Busy> = all.iter().map(|one| {
        // 刚开的，从启动到现在都算这几秒的
        let (busy, wrote) = last.spent.get(&(one.pid, one.born)).copied().unwrap_or_default();
        Busy { pid: one.pid, cpu: one.busy.saturating_sub(busy) as f64 / 1e5 / seconds, memory: one.memory as f64, write: one.wrote.saturating_sub(wrote) as f64 / seconds, app: family.boss(one.pid) }
    }).collect();
    let mine = |one: &One| one.session == me && !guarded(one) && who::open(one.pid, PROCESS_TERMINATE | PROCESS_SET_INFORMATION).is_some();
    let some = monitor_rules::shown(&rows);
    let mut said = Listed { programs: rows.iter().zip(&all).filter(|(row, _)| some.contains(&row.pid)).map(|(row, one)| json!({ "pid": row.pid, "started": one.started(), "cpu": row.cpu, "memory": row.memory, "mine": mine(one), "name": one.name, "app": row.app, "write": row.write })).collect(), ..Listed::default() };
    let bosses: HashSet<u32> = rows.iter().map(|row| row.app).filter(|app| *app > 0).collect();
    for one in all.iter().filter(|one| bosses.contains(&one.pid)) {
        let Some(program) = program(one) else {
            said.apps.push(json!({ "pid": one.pid, "started": one.started(), "mine": false, "name": one.name, "icon": "" }));
            continue;
        };
        said.apps.push(json!({ "pid": one.pid, "started": one.started(), "mine": mine(one), "name": title(&program), "icon": program.id }));
        said.faces.push((program.id.clone(), face(&program)));
    }
    (last.spent, last.at, last.said) = (spent(&all), Some(Instant::now()), said.clone());
    said
}

pub const JOBS: &[Job] = &[once("processes.quit", quit), once("processes.slow", slow)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn sees_itself_the_same_way_as_the_list() {
        let all = who::table();
        let me = all.iter().find(|one| one.pid == std::process::id()).unwrap();
        assert!(me.memory > 0 && me.born > 0 && all.len() > 5 && program(me).unwrap().id.ends_with(".exe"));
        let list = crate::processes::list(&json!({ "near": [me.pid] })).unwrap();
        let same = list.as_array().unwrap().iter().find(|one| one["pid"] == me.pid).unwrap();
        assert_eq!((&same["started"], &same["parent"]), (&json!(me.started()), &json!(me.parent)));
        assert!(guarded(me) && all.iter().filter(|one| one.pid <= 4).all(guarded));
    }

    #[test]
    fn leaves_itself_and_the_gone_alone() {
        let me = who::table().into_iter().find(|one| one.pid == std::process::id()).unwrap();
        assert_eq!(quit(&json!({ "pid": me.pid, "started": me.started(), "force": true }), &idle()).unwrap_err().0, "denied:process.guarded");
        assert_eq!(quit(&json!({ "pid": me.pid, "started": "1" }), &idle()).unwrap(), true);
        assert!(quit(&json!({ "pid": 4, "started": "0" }), &idle()).is_err() && quit(&json!({}), &idle()).is_err());
        assert!(slow(&json!({ "all": [{ "pid": me.pid, "started": me.started() }], "on": true }), &idle()).is_err());
        assert_eq!(slow(&json!({ "all": [{ "pid": me.pid, "started": "1" }], "on": true }), &idle()).unwrap(), 0);
    }

    /// 只动自己刚开的那一个。
    #[test]
    fn slows_a_child_down_and_back() {
        let mut child = std::process::Command::new("ping").args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let one = who::table().into_iter().find(|one| one.pid == child.id()).unwrap();
        // SAFETY: 句柄用完就关
        let class = || unsafe { GetPriorityClass(who::open(one.pid, PROCESS_QUERY_LIMITED_INFORMATION).unwrap().0) };
        let before = class();
        assert!(pace(&one, true) && class() == IDLE_PRIORITY_CLASS.0);
        assert!(pace(&one, false) && class() == before);
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(!pace(&one, true));
    }

    #[test]
    fn lists_without_asking_anyone() {
        let found = list();
        assert!(found.programs.iter().any(|one| one["pid"] == std::process::id() || one["memory"].as_f64().unwrap() > 0.0));
        assert!(found.programs.iter().all(|one| one["mine"] != true || one["pid"] != std::process::id()));
    }
}
