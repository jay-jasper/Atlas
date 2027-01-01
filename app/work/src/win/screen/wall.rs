//! 桌面最底层放网页或视频，图标还在上面。
//! 贴到桌面图标后面没有公开的接口：给 Progman 发 0x052C，它会分出一层 WorkerW，窗口放进那一层。动态壁纸软件都这么做，从 Windows 8 用到现在；
//! Windows 11 24H2 起图标和 WorkerW 都挪进了 Progman 里面，所以两种摆法都认。认不出来就说做不了，不硬放。
//! 网页用 WebView2，视频用系统自带的 Media Foundation，没装 WebView2 也能放视频。

use std::{cell::RefCell, path::PathBuf, rc::Rc, sync::mpsc, time::{Duration, Instant}};

use serde_json::{Value, json};
use webview2_com::{
    CapturePreviewCompletedHandler, CoreWebView2EnvironmentOptions, CreateCoreWebView2ControllerCompletedHandler, CreateCoreWebView2EnvironmentCompletedHandler, DownloadStartingEventHandler, Microsoft::Web::WebView2::Win32::*,
    NavigationCompletedEventHandler, NewWindowRequestedEventHandler, PermissionRequestedEventHandler, ProcessFailedEventHandler, TrySuspendCompletedHandler, take_pwstr,
};
use windows::{
    Win32::{
        Foundation::*,
        Graphics::{Dwm::*, Gdi::*},
        Media::MediaFoundation::*,
        System::{Com::*, Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS}, Threading::GetCurrentThreadId},
        UI::{Shell::SHCreateMemStream, WindowsAndMessaging::*},
    },
    core::{BOOL, BSTR, HSTRING, Interface, PCWSTR, PWSTR, implement, w},
};

use super::{desk::*, ink::*};
use crate::{Done, Trouble, Work, place::Roots, win::{film::{Mf, attributes}, screen_rules::{Area, area, at, covers, filled, in_points, nearest, prompt::Spot}}};

// MARK: 贴到桌面图标后面

/// 放进谁里面；`below` 是要压在它下面的那一层图标。
struct Behind {
    parent: HWND,
    below: Option<HWND>,
}
fn behind() -> Option<Behind> {
    unsafe extern "system" fn find(window: HWND, found: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumWindows` 期间叫，`found` 一直在
        unsafe {
            if FindWindowExW(Some(window), None, w!("SHELLDLL_DefView"), None).is_ok()
                && let Ok(next) = FindWindowExW(None, Some(window), w!("WorkerW"), None)
            {
                *(found.0 as *mut HWND) = next;
            }
        }
        true.into()
    }
    // SAFETY: 只找窗口、发一条桌面认识的消息，最多等一秒
    unsafe {
        let desktop = FindWindowW(w!("Progman"), None).ok()?;
        SendMessageTimeoutW(desktop, 0x052C, WPARAM(0xD), LPARAM(1), SMTO_NORMAL, 1000, None);
        // 24H2 起：图标和底层都在 Progman 里
        if let Ok(icons) = FindWindowExW(Some(desktop), None, w!("SHELLDLL_DefView"), None) {
            return FindWindowExW(Some(desktop), None, w!("WorkerW"), None).ok().map(|_| Behind { parent: desktop, below: Some(icons) });
        }
        let mut layer = HWND::default();
        _ = EnumWindows(Some(find), LPARAM(&raw mut layer as isize));
        (!layer.is_invalid()).then_some(Behind { parent: layer, below: None })
    }
}
/// 放进去，先不露出来。
fn attach(window: HWND, to: &Behind, r: Area) -> Result<(), Trouble> {
    // SAFETY: `window` 是自己的；坐标换成从那一层的左上角算
    unsafe {
        let style = GetWindowLongPtrW(window, GWL_STYLE) as u32;
        SetWindowLongPtrW(window, GWL_STYLE, ((style & !WS_POPUP.0) | WS_CHILD.0) as isize);
        SetParent(window, Some(to.parent)).map_err(bad)?;
        let mut p = [POINT { x: r.x as i32, y: r.y as i32 }];
        MapWindowPoints(None, Some(to.parent), &mut p);
        SetWindowPos(window, Some(to.below.unwrap_or(HWND_TOP)), p[0].x, p[0].y, r.w as i32, r.h as i32, SWP_NOACTIVATE).map_err(bad)
    }
}

// MARK: 视频

/// 系统在别的线上说的，递回来。
#[implement(IMFMediaEngineNotify)]
struct Notify {
    say: mpsc::Sender<(usize, MF_MEDIA_ENGINE_EVENT)>,
    n: usize,
    wake: u32,
}
impl IMFMediaEngineNotify_Impl for Notify_Impl {
    fn EventNotify(&self, event: u32, _: usize, _: u32) -> windows::core::Result<()> {
        let event = MF_MEDIA_ENGINE_EVENT(event as i32);
        if matches!(event, MF_MEDIA_ENGINE_EVENT_LOADEDMETADATA | MF_MEDIA_ENGINE_EVENT_FIRSTFRAMEREADY | MF_MEDIA_ENGINE_EVENT_ERROR) {
            _ = self.say.send((self.n, event));
            // SAFETY: 只叫醒，不带东西
            _ = unsafe { PostThreadMessageW(self.wake, WM_NULL, WPARAM(0), LPARAM(0)) };
        }
        Ok(())
    }
}
struct Film(IMFMediaEngine);
impl Film {
    fn open(window: HWND, path: &str, notify: Notify) -> windows::core::Result<Film> {
        let notify: IMFMediaEngineNotify = notify.into();
        // SAFETY: Media Foundation 已经开好；给它的东西它自己拿着
        unsafe {
            let all: IMFMediaEngineClassFactory = CoCreateInstance(&CLSID_MFMediaEngineClassFactory, None, CLSCTX_INPROC_SERVER)?;
            let how = attributes(&[])?;
            how.SetUnknown(&MF_MEDIA_ENGINE_CALLBACK, &notify)?;
            how.SetUINT64(&MF_MEDIA_ENGINE_PLAYBACK_HWND, window.0 as usize as u64)?;
            let film = Film(all.CreateInstance(0, &how)?);
            film.0.SetMuted(true)?;
            film.0.SetLoop(true)?;
            film.0.SetAutoPlay(true)?;
            film.0.SetSource(&BSTR::from(path))?;
            Ok(film)
        }
    }
    /// 铺满整块屏，多出来的裁掉。
    fn fill(&self, room: Area) {
        let (mut w, mut h) = (0, 0);
        // SAFETY: 往两个变量里写；几个框活到调用结束
        unsafe {
            if self.0.GetNativeVideoSize(Some(&mut w), Some(&mut h)).is_ok() && w > 0 && h > 0 && let Ok(more) = self.0.cast::<IMFMediaEngineEx>() {
                let r = filled(w.into(), h.into(), room.w, room.h);
                let part = MFVideoNormalizedRect { left: r.x as f32, top: r.y as f32, right: r.right() as f32, bottom: r.bottom() as f32 };
                _ = more.UpdateVideoStream(Some(&part), Some(&RECT { left: 0, top: 0, right: room.w as i32, bottom: room.h as i32 }), None);
            }
        }
    }
}
impl Drop for Film {
    fn drop(&mut self) {
        // SAFETY: 关掉以后它不再往窗口上画
        _ = unsafe { self.0.Shutdown() };
    }
}

// MARK: 网页

/// 浏览器说的。都在这条线上，收消息的时候来。
enum Heard {
    Ready(ICoreWebView2Controller),
    /// 没开起来。
    Broken(String),
    /// 打开了；没打开的写着为什么。
    Loaded(Option<COREWEBVIEW2_WEB_ERROR_STATUS>),
    /// 网页的进程没了。`whole` 是整个浏览器都没了。
    Crashed { whole: bool },
    /// 停下来以前拍的一张。
    Still(IStream),
}
/// 说了还没看的，和是第几块屏。
type Told = Rc<RefCell<Vec<(usize, Heard)>>>;
struct Web {
    url: String,
    open: Option<(ICoreWebView2Controller, ICoreWebView2)>,
    /// 什么时候再试一次。
    again: Option<Instant>,
}
impl Drop for Web {
    fn drop(&mut self) {
        // SAFETY: 自己开的
        self.open.iter().for_each(|(controller, _)| _ = unsafe { controller.Close() });
    }
}
fn has_browser() -> bool {
    let mut version = PWSTR::null();
    // SAFETY: 版本由系统分配，`take_pwstr` 负责放
    unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version).is_ok() && !take_pwstr(version).is_empty() }
}
/// 开一个浏览器放进 `window`，开好了从 `heard` 里说。只是看，不留登录和记录。
fn browse(window: HWND, n: usize, folder: &str, heard: &Told) -> windows::core::Result<()> {
    let how = CoreWebView2EnvironmentOptions::default();
    // SAFETY: 刚建的，还没给别人
    unsafe { how.set_additional_browser_arguments("--autoplay-policy=user-gesture-required".into()) };
    let how: ICoreWebView2EnvironmentOptions = how.into();
    let say = heard.clone();
    let made = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |result, all| {
        let broken = say.clone();
        let ready = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |result, one| {
            say.borrow_mut().push((n, match (result, one) { (Ok(()), Some(one)) => Heard::Ready(one), (Err(error), _) => Heard::Broken(error.message()), _ => Heard::Broken(String::new()) }));
            Ok(())
        }));
        let open = || {
            result?;
            let all = all.ok_or(E_FAIL)?;
            // SAFETY: 都是浏览器刚给的
            unsafe {
                // 旧的运行库没有无痕，那样记录留在工具的临时文件夹里，工具停了会清
                match all.cast::<ICoreWebView2Environment10>() {
                    Ok(more) => {
                        let how = more.CreateCoreWebView2ControllerOptions()?;
                        how.SetIsInPrivateModeEnabled(true)?;
                        more.CreateCoreWebView2ControllerWithOptions(window, &how, &ready)
                    }
                    Err(_) => all.CreateCoreWebView2Controller(window, &ready),
                }
            }
        };
        open().inspect_err(|error: &windows::core::Error| broken.borrow_mut().push((n, Heard::Broken(error.message()))))
    }));
    // SAFETY: 字符串活到调用结束，浏览器自己抄一份
    unsafe { CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &HSTRING::from(folder), &how, &made) }
}
/// 刚开好的：静音，不弹窗、不下载、不要权限，然后打开网址。
fn settle(controller: &ICoreWebView2Controller, url: &str, room: Area, n: usize, heard: &Told) -> windows::core::Result<ICoreWebView2> {
    let mut token = 0;
    // SAFETY: 都在开它的那条线上；处理的函数由浏览器拿着，关掉时放
    unsafe {
        let page = controller.CoreWebView2()?;
        controller.SetBounds(RECT { left: 0, top: 0, right: room.w as i32, bottom: room.h as i32 })?;
        let settings = page.Settings()?;
        settings.SetAreDefaultScriptDialogsEnabled(false)?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        if let Ok(more) = page.cast::<ICoreWebView2_8>() {
            more.SetIsMuted(true)?;
        }
        let say = heard.clone();
        page.add_NavigationCompleted(&NavigationCompletedEventHandler::create(Box::new(move |_, about| {
            let (mut good, mut why) = (BOOL(0), COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN);
            if let Some(about) = about {
                about.IsSuccess(&mut good)?;
                about.WebErrorStatus(&mut why)?;
            }
            // 网站自己给的“找不到”也是一页，照样显示
            let fine = good.as_bool() || why == COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
            if why != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED {
                say.borrow_mut().push((n, Heard::Loaded((!fine).then_some(why))));
            }
            Ok(())
        })), &mut token)?;
        let say = heard.clone();
        page.add_ProcessFailed(&ProcessFailedEventHandler::create(Box::new(move |_, about| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED;
            if let Some(about) = about {
                about.ProcessFailedKind(&mut kind)?;
            }
            // 显卡、网络那些小进程没了，浏览器自己会补
            if matches!(kind, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
                say.borrow_mut().push((n, Heard::Crashed { whole: kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED }));
            }
            Ok(())
        })), &mut token)?;
        page.add_NewWindowRequested(&NewWindowRequestedEventHandler::create(Box::new(|_, about| about.map_or(Ok(()), |about| about.SetHandled(true)))), &mut token)?;
        page.add_PermissionRequested(&PermissionRequestedEventHandler::create(Box::new(|_, about| about.map_or(Ok(()), |about| about.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)))), &mut token)?;
        if let Ok(more) = page.cast::<ICoreWebView2_4>() {
            more.add_DownloadStarting(&DownloadStartingEventHandler::create(Box::new(|_, about| about.map_or(Ok(()), |about| about.SetCancel(true)))), &mut token)?;
        }
        page.Navigate(&HSTRING::from(url))?;
        Ok(page)
    }
}
/// 网页为什么打不开，给用户看的。
fn reason(why: COREWEBVIEW2_WEB_ERROR_STATUS) -> &'static str {
    match why {
        COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED => words("没有连上网络", "No internet connection"),
        COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED => words("找不到这个网站", "The site couldn’t be found"),
        COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT => words("网站太久没有回应", "The site took too long to respond"),
        COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE | COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET => words("连不上这个网站", "Couldn’t connect to the site"),
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT => words("网站的证书有问题", "The site’s certificate isn’t valid"),
        _ => words("网站出错了", "Something went wrong"),
    }
}
/// 浏览器拍下来的那张。
fn decode(from: &IStream) -> Option<(Vec<u32>, usize, usize)> {
    let mut bytes = vec![];
    // SAFETY: 每次最多写满 `part`，长度照系统说的
    unsafe {
        from.Seek(0, STREAM_SEEK_SET, None).ok()?;
        let mut part = vec![0u8; 1 << 16];
        loop {
            let mut got = 0;
            if from.Read(part.as_mut_ptr().cast(), part.len() as u32, Some(&mut got)).is_err() || got == 0 {
                break;
            }
            bytes.extend_from_slice(&part[..got as usize]);
        }
    }
    let image = image::load_from_memory(&bytes).ok()?.to_rgb8();
    let (w, h) = image.dimensions();
    Some((image.pixels().map(|dot| u32::from(dot.0[0]) << 16 | u32::from(dot.0[1]) << 8 | u32::from(dot.0[2])).collect(), w as usize, h as usize))
}

// MARK: 一块屏幕上的一张

enum What {
    Film(Film),
    Web(Web),
}
struct Wall {
    // 先关里面的，再关窗口
    what: What,
    pane: Pane,
    screen: Spot,
    /// 出来过一次了。还没打开的不停，不然永远打不开。
    ready: bool,
    paused: bool,
    still: Option<(Vec<u32>, usize, usize)>,
}
impl Wall {
    /// 被盖住或用电池时停下来，不白费电。停着的时候留着最后一幅画面。
    fn pause(&mut self, n: usize, yes: bool, heard: &Told) {
        if !self.ready || std::mem::replace(&mut self.paused, yes) == yes {
            return;
        }
        // SAFETY: 都在开它们的那条线上
        unsafe {
            match &self.what {
                What::Film(film) => _ = if yes { film.0.Pause() } else { film.0.Play() },
                What::Web(Web { open: Some((_, page)), .. }) if yes => {
                    let Some(to) = SHCreateMemStream(None) else { return };
                    let (say, made) = (heard.clone(), to.clone());
                    let done = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                        if result.is_ok() {
                            say.borrow_mut().push((n, Heard::Still(made)));
                        }
                        Ok(())
                    }));
                    _ = page.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &to, &done);
                }
                What::Web(Web { open: Some((controller, page)), .. }) => {
                    if let Ok(more) = page.cast::<ICoreWebView2_3>() {
                        _ = more.Resume();
                    }
                    _ = controller.SetIsVisible(true);
                    self.still = None;
                }
                What::Web(_) => {}
            }
        }
    }
    /// 拍好了：换上这一张，网页睡下去。
    fn sleep(&mut self, from: &IStream) {
        let What::Web(Web { open: Some((controller, page)), .. }) = &self.what else { return };
        if !self.paused {
            return;
        }
        self.still = decode(from);
        // SAFETY: 在开它的那条线上；睡没睡成都不要紧
        unsafe {
            _ = controller.SetIsVisible(false);
            if let Ok(more) = page.cast::<ICoreWebView2_3>() {
                _ = more.TrySuspend(&TrySuspendCompletedHandler::create(Box::new(|_, _| Ok(()))));
            }
        }
        self.paint();
    }
    fn paint(&mut self) {
        if let Some((dots, w, h)) = &self.still {
            self.pane.draw(None, |pen| pen.load(dots, *w, *h).iter().for_each(|image| pen.picture(image, pen.room, true)));
        }
    }
    fn alive(&self) -> bool {
        // SAFETY: 只问还在不在
        unsafe { IsWindow(Some(self.pane.window.0)) }.as_bool()
    }
}

fn on_battery() -> bool {
    let mut now = SYSTEM_POWER_STATUS::default();
    // SAFETY: 往 `now` 里写
    unsafe { GetSystemPowerStatus(&mut now) }.is_ok() && now.ACLineStatus == 0
}
/// 看得见的普通窗口都在哪。
fn windows_now() -> Vec<Area> {
    unsafe extern "system" fn add(window: HWND, all: LPARAM) -> BOOL {
        // SAFETY: 只在 `EnumWindows` 期间叫，`all` 一直在；往本函数的变量里写，大小照实给
        unsafe {
            let (mut hidden, mut r) = (0u32, RECT::default());
            let extra = GetWindowLongPtrW(window, GWL_EXSTYLE) as u32;
            // 在别的桌面上、睡着的商店应用，系统也说“看得见”
            _ = DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&raw mut hidden).cast(), 4);
            if IsWindowVisible(window).as_bool() && !IsIconic(window).as_bool() && hidden == 0 && extra & (WS_EX_TRANSPARENT | WS_EX_LAYERED).0 == 0 && !["Progman", "WorkerW"].contains(&&*class_of(window))
                && DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, (&raw mut r).cast(), size_of::<RECT>() as u32).is_ok()
            {
                (*(all.0 as *mut Vec<Area>)).push(of(r));
            }
        }
        true.into()
    }
    let mut all: Vec<Area> = vec![];
    // SAFETY: 回调只在这次调用里用 `all`
    _ = unsafe { EnumWindows(Some(add), LPARAM(&raw mut all as isize)) };
    all
}

/// 一张要放什么。
#[derive(Clone)]
enum Item {
    Film(String),
    Web(String),
}
struct Set {
    ink: Rc<Ink>,
    folder: String,
    heard: Told,
    films: (mpsc::Sender<(usize, MF_MEDIA_ENGINE_EVENT)>, mpsc::Receiver<(usize, MF_MEDIA_ENGINE_EVENT)>),
}
impl Set {
    fn lay(&self, wanted: &[(Spot, Item)]) -> Result<Vec<Wall>, Trouble> {
        let to = behind().ok_or_else(|| Trouble("failed:desktop".into()))?;
        wanted.iter().enumerate().map(|(n, (screen, item))| {
            let window = Window::open(How { solid: true, dark: true, low: true, ..How::default() }, "")?;
            attach(window.0, &to, screen.all)?;
            let handle = window.0;
            let mut pane = Pane::new(window, &self.ink, true);
            pane.fit(area(0.0, 0.0, screen.all.w, screen.all.h), screen.scale);
            let what = match item {
                // SAFETY: 没有参数
                Item::Film(path) => What::Film(Film::open(handle, path, Notify { say: self.films.0.clone(), n, wake: unsafe { GetCurrentThreadId() } }).map_err(bad)?),
                Item::Web(url) => {
                    browse(handle, n, &self.folder, &self.heard).map_err(bad)?;
                    What::Web(Web { url: url.clone(), open: None, again: None })
                }
            };
            Ok(Wall { what, pane, screen: *screen, ready: false, paused: false, still: None })
        }).collect()
    }
}
/// 关掉以后，露出来的那块让桌面自己重画。
fn restore() {
    // SAFETY: 只请它重画，不碰用户的壁纸设置
    unsafe {
        if let Some(to) = behind() {
            _ = RedrawWindow(Some(to.parent), None, None, RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN);
        }
    }
}
/// `walls` 一项一块屏：`{x, y}` 是那块屏的左上角（点），加上 `path`（视频）或 `url`（网页）。
pub fn open(data: &Value, work: &Work) -> Done {
    let _stage = Stage::open(data);
    let roots = Roots::of(data);
    let all = screens();
    let corners = in_points(&all.iter().map(|one| (one.all, one.scale)).collect::<Vec<_>>());
    let mut wanted = vec![];
    for one in data["walls"].as_array().into_iter().flatten() {
        let item = if let Some(path) = one["path"].as_str() {
            let path: PathBuf = roots.whole(path)?;
            if !path.exists() {
                return Err(Trouble(format!("gone:{}", path.display())));
            }
            // 放视频的那边不认 `\\?\` 开头的写法
            let path = path.to_string_lossy();
            Item::Film(path.strip_prefix(r"\\?\UNC\").map(|rest| format!(r"\\{rest}")).unwrap_or_else(|| path.trim_start_matches(r"\\?\").to_owned()))
        } else {
            let url = one["url"].as_str().filter(|url| url.starts_with("https://") || url.starts_with("http://")).ok_or_else(|| Trouble("failed:link".into()))?;
            Item::Web(url.to_owned())
        };
        let p = at(one["x"].as_f64().unwrap_or(0.0), one["y"].as_f64().unwrap_or(0.0));
        wanted.extend(nearest(&corners, p).map(|n| (all[n], item)));
    }
    if wanted.iter().any(|(_, item)| matches!(item, Item::Web(_))) && !has_browser() {
        return Err(Trouble("unsupported:webview2".into()));
    }
    // 只放网页的不用开，没装媒体功能包也能铺
    let _films = wanted.iter().any(|(_, item)| matches!(item, Item::Film(_))).then(Mf::open).transpose()?;
    let folder = PathBuf::from(data["held"].as_str().ok_or_else(|| Trouble("failed:held".into()))?).join("webview");
    let set = Set { ink: Ink::new()?, folder: folder.to_string_lossy().into_owned(), heard: Rc::default(), films: mpsc::channel() };
    let saving = data["battery"].as_bool().unwrap_or(true);
    let mut walls = set.lay(&wanted)?;
    work.say(json!({ "shown": walls.len() }));
    let problem = |why: Option<&str>| work.say(json!({ "problem": why }));
    let mut looked = Instant::now();
    while !work.stopped() {
        let events = pump(IDLE);
        for (window, _) in events.iter().filter(|(_, said)| *said == Said::Paint) {
            walls.iter_mut().filter(|one| one.pane.window.0 == *window).for_each(Wall::paint);
        }
        for (n, event) in set.films.1.try_iter() {
            let Some(Wall { what: What::Film(film), pane, ready, .. }) = walls.get_mut(n) else { continue };
            match event {
                MF_MEDIA_ENGINE_EVENT_ERROR => problem(Some(words("系统放不了这个视频的格式", "Windows can’t play this video format"))),
                MF_MEDIA_ENGINE_EVENT_LOADEDMETADATA => film.fill(pane.at),
                _ => {
                    film.fill(pane.at);
                    *ready = true;
                    pane.window.show();
                    problem(None);
                }
            }
        }
        let said = std::mem::take(&mut *set.heard.borrow_mut());
        for (n, heard) in said {
            let Some(wall) = walls.get_mut(n) else { continue };
            if let Heard::Still(from) = &heard {
                wall.sleep(from);
                continue;
            }
            let Wall { what: What::Web(web), pane, ready, paused, still, .. } = wall else { continue };
            let soon = |seconds| Some(Instant::now() + Duration::from_secs(seconds));
            match heard {
                Heard::Ready(controller) => match settle(&controller, &web.url, pane.at, n, &set.heard) {
                    Ok(page) => {
                        web.open = Some((controller, page));
                        (*ready, *paused, *still) = (false, false, None);
                    }
                    Err(error) => {
                        problem(Some(&error.message()));
                        web.again = soon(60);
                    }
                },
                Heard::Broken(why) => {
                    problem(Some(if why.is_empty() { words("网站出错了", "Something went wrong") } else { &why }));
                    web.again = soon(60);
                }
                Heard::Loaded(None) => {
                    // 打开了才露出来，中间不闪黑
                    *ready = true;
                    pane.window.show();
                    problem(None);
                }
                // 断网时过一会儿再试
                Heard::Loaded(Some(why)) => {
                    problem(Some(reason(why)));
                    web.again = soon(60);
                }
                Heard::Crashed { whole } => {
                    if whole {
                        web.open = None;
                    }
                    web.again = soon(5);
                }
                Heard::Still(_) => {}
            }
        }
        for (n, wall) in walls.iter_mut().enumerate() {
            let Wall { what: What::Web(web), pane, .. } = wall else { continue };
            if web.again.is_some_and(|at| at <= Instant::now()) {
                web.again = None;
                // SAFETY: 在开它的那条线上
                let done = web.open.as_ref().map_or_else(|| browse(pane.window.0, n, &set.folder, &set.heard), |(_, page)| unsafe { page.Reload() });
                if done.is_err() {
                    web.again = Some(Instant::now() + Duration::from_secs(60));
                }
            }
        }
        if looked.elapsed() < Duration::from_secs(2) {
            continue;
        }
        looked = Instant::now();
        // 资源管理器重开过，放在它里面的窗口跟着没了，重新铺；它还没准备好就下次再来
        if walls.iter().any(|one| !one.alive()) || walls.is_empty() && !wanted.is_empty() {
            walls.clear();
            set.heard.borrow_mut().clear();
            set.films.1.try_iter().for_each(drop);
            walls = set.lay(&wanted).unwrap_or_default();
            continue;
        }
        let (battery, windows) = (saving && on_battery(), windows_now());
        for (n, wall) in walls.iter_mut().enumerate() {
            let hidden = windows.iter().any(|one| covers(*one, wall.screen.all, wall.screen.work));
            wall.pause(n, battery || hidden, &set.heard);
        }
    }
    drop(walls);
    restore();
    Ok(json!(null))
}
