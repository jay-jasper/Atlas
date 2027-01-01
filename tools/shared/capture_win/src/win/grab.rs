//! 抓屏。优先 Windows.Graphics.Capture：HDR 屏、硬件叠加的画面都抓得到；它在 Win10 上会给整块屏幕闪一圈黄边，去不掉，
//! 所以 Win10 的普通屏幕用 BitBlt，只有 HDR 屏才用它。哪种失败了都换另一种。

use std::{sync::Arc, time::{Duration, Instant}};

use tool::{Problem, Result};
use windows::{
    Foundation::TypedEventHandler,
    Graphics::{Capture::*, DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat}, SizeInt32},
    Win32::{
        Devices::Display::*,
        Foundation::*,
        Graphics::{Direct3D::*, Direct3D11::*, Dwm::*, Dxgi::{Common::*, *}, Gdi::*},
        Storage::Xps::{PRINT_WINDOW_FLAGS, PrintWindow},
        System::WinRT::{Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess}, Graphics::Capture::IGraphicsCaptureItemInterop},
        UI::WindowsAndMessaging::*,
    },
    core::{Interface, factory},
};

use super::{Did, Monitor, build, from_rect, frame_of, wrong};
use crate::{geo::{Rect, rect}, pixels::{Pixels, sdr}};

/// 显卡。录像和抓屏都用它。
#[derive(Clone)]
pub struct Card {
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
}
impl Card {
    pub fn new() -> Did<Card> {
        let open = |kind| {
            let (mut device, mut context) = (None, None);
            // SAFETY: 两个都写进自己的变量
            unsafe { D3D11CreateDevice(None, kind, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut context)) }?;
            Ok(Card { device: device.expect("成功了就有"), context: context.expect("成功了就有") })
        };
        let card = open(D3D_DRIVER_TYPE_HARDWARE).or_else(|_: windows::core::Error| {
            // 没有显卡的（远程桌面、虚拟机）用软件的，它没有解码那一项
            let (mut device, mut context) = (None, None);
            // SAFETY: 同上
            unsafe { D3D11CreateDevice(None, D3D_DRIVER_TYPE_WARP, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT, None, D3D11_SDK_VERSION, Some(&mut device), None, Some(&mut context)) }?;
            Ok::<_, windows::core::Error>(Card { device: device.expect("成功了就有"), context: context.expect("成功了就有") })
        })?;
        // 编码在别的线上用同一块显卡
        // SAFETY: 只开一个开关
        unsafe { if let Ok(many) = card.context.cast::<ID3D11Multithread>() { let _ = many.SetMultithreadProtected(true); } }
        Ok(card)
    }
    /// 贴图抄回内存。`half` 是半精度的，要给 SDR 白有多少尼特。
    pub fn read(&self, from: &ID3D11Texture2D, white: Option<f64>) -> Did<Pixels> {
        // SAFETY: 映射开着时才读，读完就关；每行的长度照系统给的走
        unsafe {
            let mut about = D3D11_TEXTURE2D_DESC::default();
            from.GetDesc(&mut about);
            let plain = D3D11_TEXTURE2D_DESC { MipLevels: 1, ArraySize: 1, Usage: D3D11_USAGE_STAGING, BindFlags: 0, CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32, MiscFlags: 0, ..about };
            let mut to = None;
            self.device.CreateTexture2D(&plain, None, Some(&mut to))?;
            let to = to.ok_or_else(windows::core::Error::empty)?;
            self.context.CopyResource(&to, from);
            let mut at = D3D11_MAPPED_SUBRESOURCE::default();
            self.context.Map(&to, 0, D3D11_MAP_READ, 0, Some(&mut at))?;
            let (w, h) = (about.Width as usize, about.Height as usize);
            let mut out = Pixels { w, h, data: Vec::with_capacity(w * h * 4) };
            let mut half: Vec<u16> = vec![];
            for y in 0..h {
                let line = at.pData.cast::<u8>().add(y * at.RowPitch as usize);
                if white.is_some() { half.extend_from_slice(std::slice::from_raw_parts(line.cast::<u16>(), w * 4)) } else { out.data.extend_from_slice(std::slice::from_raw_parts(line, w * 4)) }
            }
            self.context.Unmap(&to, 0);
            if let Some(white) = white { out.data = sdr(&half, white) }
            Ok(out)
        }
    }
}

/// 这块屏幕开着 HDR 的话，SDR 的白是多少尼特。没开就是空的。
pub fn hdr(screen: &Monitor) -> Option<f64> {
    // SAFETY: 都是系统的只读信息，大小照结构体给
    unsafe {
        let all: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
        let on = (0..).map_while(|n| all.EnumAdapters1(n).ok()).flat_map(|card| (0..).map_while(move |n| card.EnumOutputs(n).ok())).any(|out| {
            out.cast::<IDXGIOutput6>().and_then(|o| o.GetDesc1()).is_ok_and(|d| d.Monitor == screen.handle && d.ColorSpace == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020)
        });
        if !on { return None }
        let (mut paths, mut modes) = (0, 0);
        GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut paths, &mut modes).ok().ok()?;
        let (mut one, mut two) = (vec![DISPLAYCONFIG_PATH_INFO::default(); paths as usize], vec![DISPLAYCONFIG_MODE_INFO::default(); modes as usize]);
        QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut paths, one.as_mut_ptr(), &mut modes, two.as_mut_ptr(), None).ok().ok()?;
        one.truncate(paths as usize);
        let white = one.iter().find_map(|path| {
            let mut name = DISPLAYCONFIG_SOURCE_DEVICE_NAME { header: DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, size: size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32, adapterId: path.sourceInfo.adapterId, id: path.sourceInfo.id }, ..Default::default() };
            if DisplayConfigGetDeviceInfo(&mut name.header) != 0 || name.viewGdiDeviceName != screen.name { return None }
            let mut level = DISPLAYCONFIG_SDR_WHITE_LEVEL { header: DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL, size: size_of::<DISPLAYCONFIG_SDR_WHITE_LEVEL>() as u32, adapterId: path.targetInfo.adapterId, id: path.targetInfo.id }, ..Default::default() };
            (DisplayConfigGetDeviceInfo(&mut level.header) == 0).then(|| f64::from(level.SDRWhiteLevel) * 80.0 / 1000.0)
        });
        Some(white.unwrap_or(200.0))
    }
}
/// 抓哪里：一块屏幕，或者一个窗口。
#[derive(Clone, Copy, Debug)]
pub enum What { Screen(HMONITOR), Window(HWND) }
pub fn item(what: What) -> Did<GraphicsCaptureItem> {
    let maker = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
    // SAFETY: 屏幕、窗口没了只是失败
    unsafe { match what { What::Screen(one) => maker.CreateForMonitor(one), What::Window(one) => maker.CreateForWindow(one) } }
}
/// 开着的一路抓屏。放掉就停。
pub struct Stream {
    pub item: GraphicsCaptureItem,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    device: IDirect3DDevice,
    format: DirectXPixelFormat,
}
impl Stream {
    /// `half` 是 HDR 屏，给半精度的画面。
    pub fn open(card: &Card, what: What, half: bool, pointer: bool, depth: i32) -> Did<Stream> {
        let item = item(what)?;
        // SAFETY: 显卡活着就行
        let device: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&card.device.cast::<IDXGIDevice>()?)?.cast()? };
        let format = if half { DirectXPixelFormat::R16G16B16A16Float } else { DirectXPixelFormat::B8G8R8A8UIntNormalized };
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&device, format, depth, item.Size()?)?;
        let session = pool.CreateCaptureSession(&item)?;
        // 老系统没有这两个开关，设不上就照它平常的样子
        let _ = session.SetIsCursorCaptureEnabled(pointer);
        if build() >= 22000 {
            if let Ok(asked) = GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless) { let _ = asked.join(); }
            let _ = session.SetIsBorderRequired(false);
        }
        Ok(Stream { item, pool, session, device, format })
    }
    pub fn start(&self) -> Did<()> {
        self.session.StartCapture()
    }
    /// 来了新的一帧就叫一声，在系统的线上。
    pub fn on_frame(&self, job: impl Fn() + Send + Sync + 'static) -> Did<()> {
        self.pool.FrameArrived(&TypedEventHandler::new(move |_, _| { job(); Ok(()) }))?;
        Ok(())
    }
    /// 屏幕拔了、窗口关了。
    pub fn on_closed(&self, job: impl Fn() + Send + Sync + 'static) -> Did<()> {
        self.item.Closed(&TypedEventHandler::new(move |_, _| { job(); Ok(()) }))?;
        Ok(())
    }
    /// 有新的就拿：贴图、画面在里面占多大、什么时候的（100 纳秒）。窗口变了大小会自己换一套贴图。
    pub fn next(&self) -> Option<Frame> {
        let frame = self.pool.TryGetNextFrame().ok()?;
        let (size, at) = (frame.ContentSize().ok()?, frame.SystemRelativeTime().ok()?.Duration);
        // SAFETY: 贴图由 `frame` 管着，跟它一起放
        let texture: ID3D11Texture2D = unsafe { frame.Surface().ok()?.cast::<IDirect3DDxgiInterfaceAccess>().ok()?.GetInterface().ok()? };
        let mut about = D3D11_TEXTURE2D_DESC::default();
        // SAFETY: 只写进 `about`
        unsafe { texture.GetDesc(&mut about) }
        if (size.Width as u32, size.Height as u32) != (about.Width, about.Height) && size.Width > 0 && size.Height > 0 { let _ = self.pool.Recreate(&self.device, self.format, 2, SizeInt32 { Width: size.Width, Height: size.Height }); }
        Some(Frame { texture, size: ((size.Width as u32).min(about.Width), (size.Height as u32).min(about.Height)), at, _keep: frame })
    }
}
impl Drop for Stream {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}
pub struct Frame {
    pub texture: ID3D11Texture2D,
    pub size: (u32, u32),
    pub at: i64,
    _keep: Direct3D11CaptureFrame,
}
/// 抓一帧。
fn once(what: What, white: Option<f64>, pointer: bool) -> Did<Pixels> {
    if !GraphicsCaptureSession::IsSupported()? { return Err(windows::core::Error::empty()) }
    let card = Card::new()?;
    let stream = Stream::open(&card, what, white.is_some(), pointer, 1)?;
    stream.start()?;
    let from = Instant::now();
    while from.elapsed() < Duration::from_millis(1200) {
        if let Some(frame) = stream.next() {
            let whole = card.read(&frame.texture, white)?;
            return whole.crop(rect(0.0, 0.0, f64::from(frame.size.0), f64::from(frame.size.1))).ok_or_else(windows::core::Error::empty);
        }
        std::thread::sleep(Duration::from_millis(4));
    }
    Err(windows::core::Error::empty())
}

/// 老办法：从桌面上抄一块。
fn copied(b: Rect, pointer: bool, draw: impl FnOnce(HDC, HDC) -> bool) -> Option<Pixels> {
    let (w, h) = (b.w as i32, b.h as i32);
    if w <= 0 || h <= 0 { return None }
    // SAFETY: 位图的内存够 w × h × 4，抄完才放；画布、位图用完都放掉
    unsafe {
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let about = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        let mut bits = std::ptr::null_mut();
        let mut out = None;
        if let Ok(bitmap) = CreateDIBSection(Some(screen), &about, DIB_RGB_COLORS, &mut bits, None, 0) {
            let old = SelectObject(dc, bitmap.into());
            if draw(dc, screen) {
                if pointer { stamp_pointer(dc, b) }
                let _ = GdiFlush();
                let mut data = std::slice::from_raw_parts(bits.cast::<u8>(), (w * h * 4) as usize).to_vec();
                // GDI 不管透明度，全是 0
                data.iter_mut().skip(3).step_by(4).for_each(|a| *a = 255);
                out = Some(Pixels { w: w as usize, h: h as usize, data });
            }
            SelectObject(dc, old);
            let _ = DeleteObject(bitmap.into());
        }
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        out
    }
}
/// 把鼠标指针画上去。
fn stamp_pointer(dc: HDC, b: Rect) {
    // SAFETY: 图标的两张位图用完都放掉
    unsafe {
        let mut now = CURSORINFO { cbSize: size_of::<CURSORINFO>() as u32, ..Default::default() };
        if GetCursorInfo(&mut now).is_err() || now.flags != CURSOR_SHOWING { return }
        let mut about = ICONINFO::default();
        if GetIconInfo(now.hCursor.into(), &mut about).is_ok() {
            let _ = DrawIconEx(dc, now.ptScreenPos.x - about.xHotspot as i32 - b.x as i32, now.ptScreenPos.y - about.yHotspot as i32 - b.y as i32, now.hCursor.into(), 0, 0, 0, None, DI_NORMAL);
            let _ = DeleteObject(about.hbmColor.into());
            let _ = DeleteObject(about.hbmMask.into());
        }
    }
}
fn blit(b: Rect, pointer: bool) -> Option<Pixels> {
    // SAFETY: 两块画布都在
    copied(b, pointer, |to, from| unsafe { BitBlt(to, 0, 0, b.w as i32, b.h as i32, Some(from), b.x as i32, b.y as i32, SRCCOPY | CAPTUREBLT) }.is_ok())
}
fn blind() -> Problem {
    Problem::new("无法截取屏幕", "Couldn’t capture the screen")
}
/// 一块屏幕现在的样子，已经换成普通的颜色。
pub fn screen(one: &Monitor, pointer: bool) -> Result<Pixels> {
    let white = hdr(one);
    let modern = || once(What::Screen(one.handle), white, pointer).ok().filter(|p| (p.w, p.h) == (one.all.w as usize, one.all.h as usize));
    if white.is_some() || build() >= 22000 { modern().or_else(|| blit(one.all, pointer)) } else { blit(one.all, pointer).or_else(modern) }.ok_or_else(blind)
}
/// 每块屏幕各拍一张，几块一起拍，差不了几毫秒。
pub fn screens(pointer: bool) -> Result<Vec<(Monitor, Arc<Pixels>)>> {
    let all = super::monitors();
    let handles: Vec<_> = all.iter().map(|m| { let raw = (m.handle.0 as isize, m.all, m.work, m.dpi, m.name); std::thread::spawn(move || screen(&Monitor { handle: HMONITOR(raw.0 as *mut _), all: raw.1, work: raw.2, dpi: raw.3, name: raw.4 }, pointer)) }).collect();
    let made: Vec<_> = all.into_iter().zip(handles).filter_map(|(m, h)| Some((m, Arc::new(h.join().ok()?.ok()?)))).collect();
    if made.is_empty() { Err(blind()) } else { Ok(made) }
}
/// 连着拍同一块，滚动截图用：BitBlt 不闪黄边，也不用每次开关。HDR 屏才一直开着一路。
pub struct Again {
    place: Rect,
    screen: Monitor,
    live: Option<(Card, Stream, f64)>,
    last: Option<Pixels>,
}
impl Again {
    pub fn new(place: Rect, screen: Monitor) -> Again {
        let live = hdr(&screen).and_then(|white| {
            let card = Card::new().ok()?;
            let stream = Stream::open(&card, What::Screen(screen.handle), true, false, 2).ok()?;
            stream.start().ok()?;
            Some((card, stream, white))
        });
        Again { place, screen, live, last: None }
    }
    pub fn take(&mut self) -> Option<Pixels> {
        let Some((card, stream, white)) = &self.live else { return blit(self.place, false) };
        // 画面没变就没有新的一帧，用上次的
        if let Some(frame) = std::iter::from_fn(|| stream.next()).last() { self.last = card.read(&frame.texture, Some(*white)).ok()?.crop(self.place.shift(-self.screen.all.x, -self.screen.all.y)) }
        self.last.clone()
    }
}

/// 单独拍一个窗口，挡住它的不进来。`clear` 是圆角外面留透明，不然垫白。
pub fn window(id: isize, clear: bool) -> Result<Pixels> {
    let one = HWND(id as *mut _);
    let place = frame_of(one);
    let screen = super::screen_of(place);
    let white = screen.as_ref().and_then(hdr);
    let made = once(What::Window(one), white, false).ok().or_else(|| {
        let mut all = RECT::default();
        // SAFETY: 只写进 `all`
        unsafe { GetWindowRect(one, &mut all) }.ok()?;
        let all = from_rect(all);
        // 2 是连硬件画的也要
        // SAFETY: 画布在
        copied(all, false, |to, _| unsafe { PrintWindow(one, to, PRINT_WINDOW_FLAGS(2)) }.as_bool())?.crop(place.shift(-all.x, -all.y))
    }).ok_or_else(blind)?;
    // Win11 的窗口是圆角，拍下来的角上是方的
    let mut corner = DWMWCP_DEFAULT;
    // SAFETY: 大小对；问不到就当默认的
    let zoomed = unsafe { let _ = DwmGetWindowAttribute(one, DWMWA_WINDOW_CORNER_PREFERENCE, (&raw mut corner).cast(), 4); IsZoomed(one).as_bool() };
    // SAFETY: 只问样子
    let framed = unsafe { GetWindowLongPtrW(one, GWL_STYLE) } as u32 & WS_THICKFRAME.0 != 0;
    let made = if build() >= 22000 && !zoomed && framed && corner != DWMWCP_DONOTROUND && !made.see_through() { crate::dress::rounded(&made, 8.0 * screen.map_or(1.0, |s| s.dpi)) } else { made };
    Ok(if clear { made } else { made.on([255; 3]) })
}
/// 现在的鼠标指针：图、热点在哪，像素。`old` 是上次的，没换就不重画。
pub fn pointer(old: &mut isize) -> Option<(Pixels, i32, i32)> {
    // SAFETY: 图标的两张位图用完都放掉
    unsafe {
        let mut now = CURSORINFO { cbSize: size_of::<CURSORINFO>() as u32, ..Default::default() };
        GetCursorInfo(&mut now).ok()?;
        if now.flags != CURSOR_SHOWING || now.hCursor.0 as isize == *old { return None }
        *old = now.hCursor.0 as isize;
        let mut about = ICONINFO::default();
        GetIconInfo(now.hCursor.into(), &mut about).ok()?;
        let mut shape = BITMAP::default();
        let plain = about.hbmColor.is_invalid();
        GetObjectW(about.hbmMask.into(), size_of::<BITMAP>() as i32, Some((&raw mut shape).cast()));
        let _ = DeleteObject(about.hbmColor.into());
        let _ = DeleteObject(about.hbmMask.into());
        // 只有黑白的，两张叠着放
        let b = rect(0.0, 0.0, f64::from(shape.bmWidth), f64::from(if plain { shape.bmHeight / 2 } else { shape.bmHeight }));
        // 黑底、白底各画一次，差多少就是多透明
        let on = |back: u32| copied(b, false, |to, _| {
            let brush = CreateSolidBrush(COLORREF(back));
            FillRect(to, &RECT { left: 0, top: 0, right: b.w as i32, bottom: b.h as i32 }, brush);
            let _ = DeleteObject(brush.into());
            DrawIconEx(to, 0, 0, now.hCursor.into(), 0, 0, 0, None, DI_NORMAL).is_ok()
        });
        let (mut dark, light) = (on(0)?, on(0xFF_FFFF)?);
        for (d, l) in dark.data.chunks_exact_mut(4).zip(light.data.chunks_exact(4)) {
            // 反色的（写字的光标）白底上更暗，当成黑的画
            let a = 255 - (0..3).map(|c| l[c].saturating_sub(d[c])).min().unwrap_or(0);
            if (0..3).all(|c| d[c] > l[c]) { d[..3].fill(0) }
            d[3] = a.max(d[0]).max(d[1]).max(d[2]);
        }
        Some((dark, about.xHotspot as i32, about.yHotspot as i32))
    }
}
/// 这台电脑能不能录：1903 起才有。
pub fn can_record() -> Result<()> {
    if GraphicsCaptureSession::IsSupported().map_err(wrong)? && build() >= 18362 { Ok(()) } else { Err(Problem::new("录屏需要 Windows 10 1903 或更高版本", "Recording needs Windows 10 version 1903 or later")) }
}
