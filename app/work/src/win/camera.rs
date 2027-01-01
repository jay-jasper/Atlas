//! 摄像头画面的小窗，像照镜子。画面只在屏幕上，不给工具，也不存。算的在 `camera_rules.rs`。
//! 一条线程读摄像头，另一条管窗口；窗口关了就放开摄像头。Mac 的在 `senses/Mirroring.swift`。

use std::{
    cell::RefCell,
    sync::{Arc, Mutex, Once, atomic::{AtomicBool, AtomicU64, Ordering::Relaxed}},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{COLORREF, E_ACCESSDENIED, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM},
        Graphics::Gdi::*,
        Media::MediaFoundation::*,
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI, SetThreadDpiAwarenessContext},
            Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, VK_ESCAPE},
            WindowsAndMessaging::*,
        },
    },
    core::w,
};

use super::{Job, camera_rules::{self as rules, Look, Shot}, film::*, making::*, once, stays};
use crate::{Done, Trouble, Work};

fn id(one: &IMFActivate) -> String {
    text(one, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_SYMBOLIC_LINK).unwrap_or_default()
}
fn name(one: &IMFActivate) -> String {
    text(one, &MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME).unwrap_or_default()
}
fn list(_: &Value, _: &Work) -> Done {
    let _com = Com::open();
    let _mf = Mf::open()?;
    Ok(cameras().map_err(why)?.iter().map(|one| json!({ "id": id(one), "name": name(one) })).collect())
}

/// 正在读的一个摄像头。放掉它就是不看了。
struct Feed(Arc<Shared>);
#[derive(Default)]
struct Shared {
    stop: AtomicBool,
    over: AtomicBool,
    /// 第几帧，窗口靠它知道有没有新的。
    count: AtomicU64,
    shot: Mutex<Shot>,
    wrong: Mutex<Option<Trouble>>,
    name: Mutex<String>,
    source: Mutex<Option<Source>>,
}
impl Feed {
    fn open(camera: &str) -> Self {
        let shared = Arc::<Shared>::default();
        let (own, camera) = (shared.clone(), camera.to_owned());
        thread::spawn(move || {
            if let Err(wrong) = watch(&camera, &own) {
                *own.wrong.lock().unwrap_or_else(|e| e.into_inner()) = Some(wrong);
            }
            own.over.store(true, Relaxed);
        });
        Self(shared)
    }
    fn busy(&self) -> Trouble {
        failed(&format!("cameraBusy {}", self.0.name.lock().unwrap_or_else(|e| e.into_inner())))
    }
}
impl Drop for Feed {
    fn drop(&mut self) {
        self.0.stop.store(true, Relaxed);
        // 等它放开摄像头，最多一帧多一点
        let began = Instant::now();
        while !self.0.over.load(Relaxed) && began.elapsed() < Duration::from_millis(120) {
            thread::sleep(Duration::from_millis(5));
        }
        // 卡在等画面上的，从外面关掉它，那条线程就醒了
        if !self.0.over.load(Relaxed) {
            let shared = self.0.clone();
            thread::spawn(move || {
                let _com = Com::open();
                _ = shared.source.lock().unwrap_or_else(|e| e.into_inner()).take();
            });
        }
    }
}
/// 读的那条线程不管怎么结束，都把摄像头关掉。
struct Closing<'a>(&'a Shared);
impl Drop for Closing<'_> {
    fn drop(&mut self) {
        _ = self.0.source.lock().unwrap_or_else(|e| e.into_inner()).take();
    }
}
/// 关掉才会灭灯。
struct Source(IMFMediaSource);
// SAFETY: Media Foundation 的零件哪条线程都能用
unsafe impl Send for Source {}
impl Drop for Source {
    fn drop(&mut self) {
        // SAFETY: 只关一次
        _ = unsafe { self.0.Shutdown() };
    }
}
fn watch(camera: &str, shared: &Shared) -> Result<(), Trouble> {
    let _com = Com::open();
    let _mf = Mf::open()?;
    let _closing = Closing(shared);
    let all = cameras().map_err(why)?;
    let one = all.iter().find(|one| !camera.is_empty() && id(one) == camera).or(all.first()).ok_or_else(|| failed("noCamera"))?;
    let name = name(one);
    *shared.name.lock().unwrap_or_else(|e| e.into_inner()) = name.clone();
    let busy = |error: windows::core::Error| if error.code() == E_ACCESSDENIED { Trouble("system:camera".into()) } else { failed(&format!("cameraBusy {name}")) };
    const FIRST: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
    // SAFETY: 都是刚拿到的零件，只在这条线程上用
    let reader = unsafe {
        let source = Source(one.ActivateObject::<IMFMediaSource>().map_err(busy)?);
        let options = attributes(&[(MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)]).map_err(why)?;
        let reader = read_source(&source.0, &options).map_err(busy)?;
        let kinds: Vec<IMFMediaType> = (0..500).map_while(|n| reader.GetNativeMediaType(FIRST, n).ok()).collect();
        let sizes: Vec<_> = kinds.iter().map(|one| {
            let ((w, h), (up, down)) = (apart(one.GetUINT64(&MF_MT_FRAME_SIZE).unwrap_or(0)), apart(one.GetUINT64(&MF_MT_FRAME_RATE).unwrap_or(0)));
            (w, h, f64::from(up) / f64::from(down.max(1)))
        }).collect();
        if let Some(n) = rules::choose(&sizes) {
            // 不肯就用它自己的
            _ = reader.SetCurrentMediaType(FIRST, None, &kinds[n]);
        }
        reader.SetCurrentMediaType(FIRST, None, &kind(MFMediaType_Video, MFVideoFormat_RGB32, &[]).map_err(why)?).map_err(busy)?;
        *shared.source.lock().unwrap_or_else(|e| e.into_inner()) = Some(source);
        reader
    };
    let mut now = shape(&reader, FIRST).map_err(why)?;
    while !shared.stop.load(Relaxed) {
        let got = next(&reader, FIRST).map_err(busy)?;
        if got.is(MF_SOURCE_READERF_ERROR) || got.is(MF_SOURCE_READERF_ENDOFSTREAM) {
            return Err(failed(&format!("cameraBusy {name}")));
        }
        if got.is(MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED) {
            now = shape(&reader, FIRST).map_err(why)?;
        }
        let Some(sample) = got.sample else { continue };
        let (width, height) = now.0;
        rows(&sample, now, |dots, stride| {
            let (row, step) = (width as usize * 4, stride.unsigned_abs() as usize);
            if step < row || height == 0 || dots.len() < step * (height as usize - 1) + row {
                return;
            }
            let mut shot = shared.shot.lock().unwrap_or_else(|e| e.into_inner());
            (shot.width, shot.height) = (width as usize, height as usize);
            shot.dots.clear();
            for y in 0..height as usize {
                let y = if stride < 0 { height as usize - 1 - y } else { y };
                shot.dots.extend_from_slice(&dots[y * step..][..row]);
            }
            shared.count.fetch_add(1, Relaxed);
        }).map_err(why)?;
    }
    Ok(())
}

thread_local! {
    /// 窗口收到的、还没处理的。先记下来，等系统那边返回了再做，免得在它叫我们的时候又去叫它。
    static HEARD: RefCell<Vec<(u32, WPARAM, LPARAM)>> = const { RefCell::new(vec![]) };
}
/// SAFETY: 只由系统照窗口的规矩叫。
unsafe extern "system" fn hear(window: HWND, what: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match what {
        WM_LBUTTONDOWN | WM_LBUTTONUP | WM_LBUTTONDBLCLK | WM_RBUTTONUP | WM_MOUSEMOVE | WM_MOUSEWHEEL | WM_KEYDOWN | WM_CLOSE | WM_DPICHANGED | WM_CAPTURECHANGED => {
            HEARD.with(|all| all.borrow_mut().push((what, w, l)));
            LRESULT(0)
        }
        // SAFETY: 原样交给系统
        _ => unsafe { DefWindowProcW(window, what, w, l) },
    }
}

/// 画好的内容放在这里，系统从这里拿。
struct Canvas {
    dc: HDC,
    bitmap: HBITMAP,
    before: HGDIOBJ,
    start: *mut u8,
    size: (i32, i32),
}
impl Canvas {
    fn new(size: (i32, i32)) -> Sys<Self> {
        let about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: size.0, biHeight: -size.1, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() }, ..Default::default() };
        let mut start = std::ptr::null_mut();
        // SAFETY: 高写成负数，第一行是最上面那行；没建成就把前面的放掉
        unsafe {
            let dc = CreateCompatibleDC(None);
            let bitmap = CreateDIBSection(Some(dc), &about, DIB_RGB_COLORS, &mut start, None, 0).inspect_err(|_| _ = DeleteDC(dc))?;
            Ok(Self { dc, bitmap, before: SelectObject(dc, bitmap.into()), start: start.cast(), size })
        }
    }
    fn fill(&mut self, dots: &[u8]) {
        let size = self.size.0 as usize * self.size.1 as usize * 4;
        // SAFETY: 位图正好那么大，只有这里写
        unsafe { std::slice::from_raw_parts_mut(self.start, size) }.copy_from_slice(&dots[..size]);
    }
}
impl Drop for Canvas {
    fn drop(&mut self) {
        // SAFETY: 先换回原来的再删
        unsafe {
            SelectObject(self.dc, self.before);
            _ = DeleteObject(self.bitmap.into());
            _ = DeleteDC(self.dc);
        }
    }
}

struct Mirror {
    window: HWND,
    look: Look,
    /// 屏幕放大几倍。
    scale: f64,
    /// 左上角在哪。
    at: (i32, i32),
    canvas: Canvas,
    /// 拖的时候，指针在窗口里的哪里。
    held: Option<(i32, i32)>,
}
impl Drop for Mirror {
    fn drop(&mut self) {
        // SAFETY: 在开它的那条线程上关
        unsafe {
            _ = DestroyWindow(self.window);
        }
    }
}
fn pointer() -> POINT {
    let mut at = POINT::default();
    // SAFETY: 写进一个活着的变量
    _ = unsafe { GetCursorPos(&mut at) };
    at
}
impl Mirror {
    fn open(look: Look) -> Sys<Self> {
        static CLASS: Once = Once::new();
        // SAFETY: 类只登记一次，名字一直在；窗口归这条线程
        unsafe {
            let own = GetModuleHandleW(None)?.into();
            CLASS.call_once(|| {
                let about = WNDCLASSW { style: CS_DBLCLKS, lpfnWndProc: Some(hear), hInstance: own, hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(), lpszClassName: w!("AtlasMirror"), ..Default::default() };
                RegisterClassW(&about);
            });
            let screen = MonitorFromPoint(pointer(), MONITOR_DEFAULTTONEAREST);
            let mut about = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            _ = GetMonitorInfoW(screen, &mut about);
            let (mut dpi, mut same) = (96, 96);
            _ = GetDpiForMonitor(screen, MDT_EFFECTIVE_DPI, &mut dpi, &mut same);
            let scale = f64::from(dpi) / 96.0;
            let (size, RECT { left, top, right, bottom }) = (look.pixels(scale), about.rcWork);
            let at = rules::corner([left, top, right, bottom], size, scale);
            let canvas = Canvas::new(size)?;
            let window = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW, w!("AtlasMirror"), w!("Atlas"), WS_POPUP, at.0, at.1, size.0, size.1, None, None, Some(own), None)?;
            Ok(Self { window, look, scale, at, canvas, held: None })
        }
    }
    /// 换了大小、形状：中间不动。
    fn resize(&mut self) -> Sys<()> {
        let (size, old) = (self.look.pixels(self.scale), self.canvas.size);
        if size != old {
            self.at = rules::around([self.at.0, self.at.1, self.at.0 + old.0, self.at.1 + old.1], size);
            self.canvas = Canvas::new(size)?;
        }
        Ok(())
    }
    fn draw(&mut self, shot: &Shot) -> Sys<()> {
        let size = self.canvas.size;
        self.canvas.fill(&rules::paint(shot, (size.0 as usize, size.1 as usize), self.look.round, 14.0 * self.scale));
        let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default() };
        // SAFETY: 传的都是活着的变量，画布和说的一样大
        unsafe { UpdateLayeredWindow(self.window, None, Some(&POINT { x: self.at.0, y: self.at.1 }), Some(&SIZE { cx: size.0, cy: size.1 }), Some(self.canvas.dc), Some(&POINT::default()), COLORREF(0), Some(&blend), ULW_ALPHA) }
    }
    /// 用户动了它。返回 `false` 是关掉。
    fn take(&mut self, what: u32, w: WPARAM) -> Sys<bool> {
        match what {
            WM_CLOSE | WM_RBUTTONUP => return Ok(false),
            WM_KEYDOWN if w.0 == usize::from(VK_ESCAPE.0) => return Ok(false),
            WM_LBUTTONDOWN => {
                let at = pointer();
                self.held = Some((at.x - self.at.0, at.y - self.at.1));
                // SAFETY: 自己的窗口
                unsafe { SetCapture(self.window) };
            }
            WM_LBUTTONUP | WM_CAPTURECHANGED => {
                if self.held.take().is_some() && what == WM_LBUTTONUP {
                    // SAFETY: 刚才是自己抓着的
                    _ = unsafe { ReleaseCapture() };
                }
            }
            WM_MOUSEMOVE => {
                if let Some((x, y)) = self.held {
                    let at = pointer();
                    self.at = (at.x - x, at.y - y);
                }
            }
            WM_LBUTTONDBLCLK => {
                self.look.round = !self.look.round;
                self.resize()?;
            }
            WM_MOUSEWHEEL => {
                self.look.size = rules::clamp(self.look.size + f64::from((w.0 >> 16) as u16 as i16) / 120.0 * 24.0);
                self.resize()?;
            }
            WM_DPICHANGED => {
                // SAFETY: 自己的窗口
                let scale = f64::from(unsafe { GetDpiForWindow(self.window) }.max(96)) / 96.0;
                let grown = scale / self.scale;
                self.scale = scale;
                self.resize()?;
                // 拖到另一块屏幕上：指针还抓着原来那一点
                if let Some((x, y)) = &mut self.held {
                    (*x, *y) = ((f64::from(*x) * grown) as i32, (f64::from(*y) * grown) as i32);
                    let at = pointer();
                    self.at = (at.x - *x, at.y - *y);
                }
            }
            _ => {}
        }
        Ok(true)
    }
}
fn show(data: &Value, work: &Work) -> Done {
    let _com = Com::open();
    {
        let _mf = Mf::open()?;
        if cameras().map_err(why)?.is_empty() {
            return Err(failed("noCamera"));
        }
    }
    let mut look = Look::default();
    look.take(data);
    look.take(&data["now"]);
    // SAFETY: 只管这条线程。照真的像素画，放大了的屏幕上才不糊
    unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    HEARD.with(|all| all.borrow_mut().clear());
    let mut mirror = Mirror::open(look).map_err(why)?;
    let mut feed = Feed::open(&mirror.look.camera);
    let (mut seen, mut dirty, mut began) = (0, true, Instant::now());
    mirror.draw(&Shot::default()).map_err(why)?;
    // SAFETY: 自己的窗口。拿到键盘，Esc 才关得掉；系统不让抢时点一下它就有了
    unsafe {
        _ = ShowWindow(mirror.window, SW_SHOW);
        _ = SetForegroundWindow(mirror.window);
    }
    while !work.stopped() {
        // SAFETY: 只收这条线程的消息；有消息或过了 10 毫秒就醒
        unsafe {
            MsgWaitForMultipleObjects(None, false, 10, QS_ALLINPUT);
            let mut message = MSG::default();
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                DispatchMessageW(&message);
            }
        }
        for (what, w, _) in HEARD.with(|all| std::mem::take(&mut *all.borrow_mut())) {
            dirty |= what != WM_MOUSEMOVE || mirror.held.is_some();
            if !mirror.take(what, w).map_err(why)? {
                return Err(failed("closed"));
            }
        }
        for said in work.told() {
            let camera = mirror.look.camera.clone();
            mirror.look.take(&said);
            mirror.resize().map_err(why)?;
            dirty = true;
            // 只换样子，摄像头不用重开
            if mirror.look.camera != camera {
                feed = reopened(feed, &mirror.look.camera);
                (seen, began) = (0, Instant::now());
            }
        }
        if let Some(wrong) = feed.0.wrong.lock().unwrap_or_else(|e| e.into_inner()).take() {
            return Err(wrong);
        }
        let count = feed.0.count.load(Relaxed);
        // 有的驱动被占着也不说，只是一直没有画面
        if count == 0 && began.elapsed() > Duration::from_secs(10) {
            return Err(feed.busy());
        }
        if dirty || count != seen {
            (dirty, seen) = (false, count);
            mirror.draw(&feed.0.shot.lock().unwrap_or_else(|e| e.into_inner())).map_err(why)?;
        }
    }
    Ok(Value::Null)
}
/// 先放开原来的再开新的，同一个摄像头不能同时开两次。
fn reopened(old: Feed, camera: &str) -> Feed {
    drop(old);
    Feed::open(camera)
}

pub const JOBS: &[Job] = &[once("camera.list", list), stays("camera.show", show)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    // 真的开窗口、开摄像头的不在这里测：会亮灯
    #[test]
    fn lists_without_a_camera_too() {
        match list(&Value::Null, &idle()) {
            Ok(all) => assert!(all.as_array().unwrap().iter().all(|one| one["id"].is_string() && one["name"].is_string())),
            Err(error) => assert!(error.0.starts_with("failed:"), "{error:?}"),
        }
    }
    #[test]
    fn a_canvas_holds_what_was_painted() {
        let mut canvas = Canvas::new((20, 10)).unwrap();
        canvas.fill(&rules::paint(&Shot::default(), (20, 10), true, 0.0));
        // SAFETY: 位图是 20×10，每点四个字节
        let dots = unsafe { std::slice::from_raw_parts(canvas.start, 800) };
        assert_eq!((dots[3], dots[(5 * 20 + 10) * 4 + 3]), (0, 255));
    }
}
