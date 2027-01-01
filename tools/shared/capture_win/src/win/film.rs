//! 录像文件：编码、解码、换容器都用 Media Foundation；画面在显卡上合成。没在真机上跑过。
//! 录的时候写分段的 mp4，程序没了前面的也在；收好以后换成普通的 mp4，别的应用跳着看才顺。

use std::{fs, path::Path, sync::Once};

use tool::{Problem, Result, say};
use windows::{
    Win32::{
        Foundation::E_FAIL,
        Graphics::{Direct2D::{Common::*, *}, Direct3D11::*, Dxgi::{Common::*, IDXGIDevice, IDXGISurface}},
        Media::MediaFoundation::*,
        System::Com::StructuredStorage::PROPVARIANT,
    },
    core::{GUID, HSTRING, Interface},
};

use super::{Did, late::{MFCreateAttributes, MFCreateDXGIDeviceManager, MFCreateMediaType, MFCreateMemoryBuffer, MFCreateSample, MFCreateSinkWriterFromURL, MFCreateSourceReaderFromURL, MFCreateVideoSampleAllocatorEx, MFStartup}, grab::{Card, Frame}, paint::{Canvas, d2d}, wrong};
use crate::{film::{mp4, sound::{Even, RATE}}, geo::Rect, pixels::Pixels};

/// 每条用 Media Foundation 的线都先叫一声。
pub fn ready() {
    static ONCE: Once = Once::new();
    super::com();
    // 整个程序只开一次，退出时系统收走
    ONCE.call_once(|| { let _ = MFStartup(); });
}
const TICK: f64 = 1e7;
fn ticks(seconds: f64) -> i64 {
    (seconds * TICK).round() as i64
}
fn two(a: u32, b: u32) -> u64 {
    u64::from(a) << 32 | u64::from(b)
}
fn attributes(all: &[(GUID, u32)]) -> Did<IMFAttributes> {
    // SAFETY: 写进自己的变量
    unsafe {
        let made = MFCreateAttributes(all.len() as u32)?;
        for (key, value) in all { made.SetUINT32(key, *value)? }
        Ok(made)
    }
}
fn picture(kind: &GUID, w: u32, h: u32, fps: u32) -> Did<IMFMediaType> {
    // SAFETY: 只填一张单子
    unsafe {
        let made = MFCreateMediaType()?;
        made.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        made.SetGUID(&MF_MT_SUBTYPE, kind)?;
        made.SetUINT64(&MF_MT_FRAME_SIZE, two(w, h))?;
        made.SetUINT64(&MF_MT_FRAME_RATE, two(fps, 1))?;
        made.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, two(1, 1))?;
        made.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        Ok(made)
    }
}
fn voice(kind: &GUID, bits: u32) -> Did<IMFMediaType> {
    // SAFETY: 只填一张单子
    unsafe {
        let made = MFCreateMediaType()?;
        made.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        made.SetGUID(&MF_MT_SUBTYPE, kind)?;
        made.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE as u32)?;
        made.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
        made.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, bits)?;
        Ok(made)
    }
}

/// 要写成什么样。
pub struct Want {
    pub size: (u32, u32),
    pub fps: u32,
    pub bits: u32,
    pub audio: bool,
    /// 边写边能读的，录的时候用；不然是普通的 mp4。
    pub pieces: bool,
}
pub struct Writer {
    sink: IMFSinkWriter,
    video: u32,
    audio: Option<u32>,
    pool: IMFVideoSampleAllocatorEx,
    _manager: IMFDXGIDeviceManager,
    fps: u32,
}
impl Writer {
    pub fn new(path: &Path, want: &Want, card: &Card) -> Result<Writer> {
        Writer::coded(path, want, card, false)
    }
    /// `hevc` 压得更小；有的电脑没有这种编码，那就抛错。
    pub fn coded(path: &Path, want: &Want, card: &Card, hevc: bool) -> Result<Writer> {
        ready();
        let make = |hardware: u32| -> Did<Writer> {
            let (w, h) = want.size;
            // SAFETY: 参数都活到这一句完；失败时建了一半的自己会放掉
            unsafe {
                let (token, manager) = MFCreateDXGIDeviceManager()?;
                manager.ResetDevice(&card.device, token)?;
                // 不让它自己拦着：录的时候卡住就丢帧，导出时画面和声音互相等会卡死。压多少张由贴图的数目管
                let how = attributes(&[(MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, hardware), (MF_SINK_WRITER_DISABLE_THROTTLING, 1)])?;
                how.SetUnknown(&MF_SINK_WRITER_D3D_MANAGER, &manager)?;
                how.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, if want.pieces { &MFTranscodeContainerType_FMPEG4 } else { &MFTranscodeContainerType_MPEG4 })?;
                let sink = MFCreateSinkWriterFromURL(&HSTRING::from(path), &how)?;
                let out = picture(if hevc { &MFVideoFormat_HEVC } else { &MFVideoFormat_H264 }, w, h, want.fps)?;
                out.SetUINT32(&MF_MT_AVG_BITRATE, want.bits)?;
                out.SetUINT32(&MF_MT_MPEG2_PROFILE, if hevc { eAVEncH265VProfile_Main_420_8.0 } else { eAVEncH264VProfile_High.0 } as u32)?;
                out.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
                out.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
                out.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
                out.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
                let video = sink.AddStream(&out)?;
                let into = picture(&MFVideoFormat_ARGB32, w, h, want.fps)?;
                into.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_0_255.0 as u32)?;
                // 两秒一个能跳到的地方；先后重排会让分段的文件对不上时间，关掉
                let encoding = attributes(&[(CODECAPI_AVEncMPVGOPSize, want.fps * 2), (CODECAPI_AVEncMPVDefaultBPictureCount, 0)])?;
                sink.SetInputMediaType(video, &into, &encoding).or_else(|_| sink.SetInputMediaType(video, &into, None))?;
                let mut audio = None;
                if want.audio {
                    let aac = voice(&MFAudioFormat_AAC, 16)?;
                    aac.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 24_000)?;
                    let one = sink.AddStream(&aac)?;
                    let pcm = voice(&MFAudioFormat_PCM, 16)?;
                    pcm.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
                    pcm.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, RATE as u32 * 4)?;
                    sink.SetInputMediaType(one, &pcm, None)?;
                    audio = Some(one);
                }
                // 编码器用完一张才还一张，不会一边编一边被盖掉
                let pool = MFCreateVideoSampleAllocatorEx()?;
                pool.SetDirectXManager(&manager)?;
                let bind = attributes(&[(MF_SA_D3D11_BINDFLAGS, (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32), (MF_SA_D3D11_USAGE, D3D11_USAGE_DEFAULT.0 as u32)])?;
                // 4K 的一张 33 兆，不能多占显存
                pool.InitializeSampleAllocatorEx(4, if w * h > 4_000_000 { 12 } else { 24 }, &bind, &into)?;
                sink.BeginWriting()?;
                Ok(Writer { sink, video, audio, pool, _manager: manager, fps: want.fps })
            }
        };
        // 显卡的编码器有的收不了这么大、这么小的，换软件的再试
        make(1).or_else(|_| { let _ = fs::remove_file(path); make(0) }).map_err(|e| Problem(format!("{}{}", say("无法写入视频：", "Couldn’t write the video: "), e.message())))
    }
    /// 写一张：`draw` 往给的贴图里画。编码器太慢、一张空的都没有时跳过，返回 `false`。
    pub fn frame(&self, at: f64, draw: impl FnOnce(&ID3D11Texture2D) -> Result<()>) -> Result<bool> {
        // SAFETY: 贴图由样本管着，写进去以后编码器用完才还回来
        unsafe {
            let sample = match self.pool.AllocateSample() { Ok(s) => s, Err(e) if e.code() == MF_E_SAMPLEALLOCATOR_EMPTY => return Ok(false), Err(e) => return Err(wrong(e)) };
            let go = || -> Did<(ID3D11Texture2D, IMFMediaBuffer)> {
                let buffer = sample.GetBufferByIndex(0)?;
                let mut raw = std::ptr::null_mut();
                buffer.cast::<IMFDXGIBuffer>()?.GetResource(&ID3D11Texture2D::IID, &mut raw)?;
                Ok((ID3D11Texture2D::from_raw(raw), buffer))
            };
            let (texture, buffer) = go().map_err(wrong)?;
            draw(&texture)?;
            let put = || -> Did<()> {
                buffer.SetCurrentLength(buffer.cast::<IMF2DBuffer>()?.GetContiguousLength()?)?;
                sample.SetSampleTime(ticks(at))?;
                sample.SetSampleDuration(ticks(1.0 / f64::from(self.fps)))?;
                self.sink.WriteSample(self.video, &sample)
            };
            put().map_err(wrong)?;
            Ok(true)
        }
    }
    /// 写一块声音，从第 `at` 个样本起。
    pub fn sound(&self, at: usize, samples: &[f32]) -> Result<()> {
        let Some(audio) = self.audio.filter(|_| !samples.is_empty()) else { return Ok(()) };
        // SAFETY: 内存够写；锁了一定开
        let go = || unsafe {
            let bytes = samples.len() * 2;
            let buffer = MFCreateMemoryBuffer(bytes as u32)?;
            let mut to = std::ptr::null_mut();
            buffer.Lock(&mut to, None, None)?;
            for (n, s) in samples.iter().enumerate() { to.cast::<i16>().add(n).write_unaligned((s.clamp(-1.0, 1.0) * 32767.0) as i16) }
            buffer.Unlock()?;
            buffer.SetCurrentLength(bytes as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(ticks(at as f64 / RATE as f64))?;
            sample.SetSampleDuration(ticks(samples.len() as f64 / 2.0 / RATE as f64))?;
            self.sink.WriteSample(audio, &sample)
        };
        go().map_err(wrong)
    }
    pub fn finish(self) -> Result<()> {
        // SAFETY: 写完就不再用
        unsafe { self.sink.Finalize() }.map_err(wrong)
    }
}

/// 显卡里的一张图。
pub type Texture = ID3D11Texture2D;
/// 在显卡上合成一帧。
pub struct Stage {
    pub card: Card,
    on: ID2D1DeviceContext,
}
impl Stage {
    pub fn new(card: Card) -> Result<Stage> {
        ready();
        // SAFETY: 照文档从显卡建
        let make = || unsafe {
            let device = d2d()?.CreateDevice(&card.device.cast::<IDXGIDevice>()?)?;
            let on = device.CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE)?;
            on.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            Ok(on)
        };
        let on = make().map_err(wrong)?;
        Ok(Stage { card, on })
    }
    /// 一张能画上去、也能拿来画的贴图。
    pub fn texture(&self, w: u32, h: u32) -> Result<ID3D11Texture2D> {
        let about = D3D11_TEXTURE2D_DESC { Width: w, Height: h, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT_B8G8R8A8_UNORM, SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_DEFAULT, BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32, CPUAccessFlags: 0, MiscFlags: 0 };
        let mut made = None;
        // SAFETY: 写进自己的变量
        unsafe { self.card.device.CreateTexture2D(&about, None, Some(&mut made)) }.map_err(wrong)?;
        made.ok_or_else(|| Problem::new("内存不足", "Not enough memory"))
    }
    pub fn copy(&self, from: &ID3D11Texture2D, to: &ID3D11Texture2D) {
        // SAFETY: 两张一样大
        unsafe { self.card.context.CopyResource(to, from) }
    }
    fn bitmap(&self, texture: &ID3D11Texture2D, format: DXGI_FORMAT, target: bool) -> Did<ID2D1Bitmap1> {
        let about = D2D1_BITMAP_PROPERTIES1 { pixelFormat: D2D1_PIXEL_FORMAT { format, alphaMode: D2D1_ALPHA_MODE_IGNORE }, dpiX: 96.0, dpiY: 96.0, bitmapOptions: if target { D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW } else { D2D1_BITMAP_OPTIONS_NONE }, ..Default::default() };
        // SAFETY: 贴图比位图活得久
        unsafe { self.on.CreateBitmapFromDxgiSurface(&texture.cast::<IDXGISurface>()?, Some(&about)) }
    }
    /// 往 `to` 里画，一点就是一个像素。
    pub fn draw(&self, to: &ID3D11Texture2D, job: impl FnOnce(&mut Canvas)) -> Result<()> {
        // SAFETY: 开始和收尾成对，画完就把目标摘下来
        let go = || unsafe {
            self.on.SetTarget(&self.bitmap(to, DXGI_FORMAT_B8G8R8A8_UNORM, true)?);
            let mut canvas = Canvas::on(self.on.cast()?)?;
            self.on.BeginDraw();
            canvas.reset();
            job(&mut canvas);
            let done = self.on.EndDraw(None, None);
            self.on.SetTarget(None);
            done
        };
        go().map_err(wrong)
    }
    /// 抓来的一帧：`from` 那块（像素）放大缩小到 `into`。`white` 是 HDR 屏上 SDR 的白有多少尼特，换成普通的颜色。
    pub fn screen(&self, frame: &Frame, from: Rect, to: &ID3D11Texture2D, into: Rect, white: Option<f64>) -> Result<()> {
        let source = self.bitmap(&frame.texture, if white.is_some() { DXGI_FORMAT_R16G16B16A16_FLOAT } else { DXGI_FORMAT_B8G8R8A8_UNORM }, false).map_err(wrong)?;
        let mut bad = None;
        self.draw(to, |canvas| {
            canvas.clear([0.0, 0.0, 0.0, 1.0]);
            let k = (into.w / from.w, into.h / from.h);
            let Some(white) = white else { return canvas.part(&source, from, into) };
            // SAFETY: 属性的字节照文档的大小给
            let mut go = || unsafe {
                let (lower, manage) = (self.on.CreateEffect(&CLSID_D2D1ColorMatrix)?, self.on.CreateEffect(&CLSID_D2D1ColorManagement)?);
                let v = (80.0 / white.max(80.0)) as f32;
                let matrix: [f32; 20] = [v, 0., 0., 0., 0., v, 0., 0., 0., 0., v, 0., 0., 0., 0., 1., 0., 0., 0., 0.];
                lower.SetInput(0, &source, true);
                lower.SetValue(D2D1_COLORMATRIX_PROP_COLOR_MATRIX.0 as u32, D2D1_PROPERTY_TYPE_MATRIX_5X4, &matrix.iter().flat_map(|f| f.to_ne_bytes()).collect::<Vec<_>>())?;
                let (one, two) = (self.on.CreateColorContext(D2D1_COLOR_SPACE_SCRGB, None)?, self.on.CreateColorContext(D2D1_COLOR_SPACE_SRGB, None)?);
                for (key, context) in [(D2D1_COLORMANAGEMENT_PROP_SOURCE_COLOR_CONTEXT, &one), (D2D1_COLORMANAGEMENT_PROP_DESTINATION_COLOR_CONTEXT, &two)] { manage.SetValue(key.0 as u32, D2D1_PROPERTY_TYPE_COLOR_CONTEXT, &(context.as_raw() as usize).to_ne_bytes())? }
                manage.SetInput(0, &lower.GetOutput()?, true);
                let image = manage.GetOutput()?;
                canvas.placed(into.x - from.x * k.0, into.y - from.y * k.1, k.0, k.1, |_| {
                    self.on.DrawImage(&image, None, Some(&D2D_RECT_F { left: from.x as f32, top: from.y as f32, right: from.right() as f32, bottom: from.bottom() as f32 }), D2D1_INTERPOLATION_MODE_LINEAR, D2D1_COMPOSITE_MODE_SOURCE_OVER);
                });
                Ok(())
            };
            let done: Did<()> = go();
            bad = done.err();
        })?;
        bad.map_or(Ok(()), |e| Err(wrong(e)))
    }
    pub fn read(&self, texture: &ID3D11Texture2D) -> Result<Pixels> {
        self.card.read(texture, None).map_err(wrong)
    }
}

/// 读录像。
fn reader(path: &Path, how: &[(GUID, u32)]) -> Did<IMFSourceReader> {
    ready();
    let how = attributes(how)?;
    MFCreateSourceReaderFromURL(&HSTRING::from(path), &how)
}
const VIDEO: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
const AUDIO: u32 = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
const ALL: u32 = MF_SOURCE_READER_ALL_STREAMS.0 as u32;
fn seek(from: &IMFSourceReader, at: f64) -> Did<()> {
    // SAFETY: 空的编号就是按时间
    unsafe { from.SetCurrentPosition(&GUID::zeroed(), &PROPVARIANT::from(ticks(at.max(0.0)))) }
}
/// 下一块：时间、数据；到头了是空的。
fn next(from: &IMFSourceReader, stream: u32) -> Did<Option<(f64, IMFSample)>> {
    loop {
        let (mut flags, mut at, mut sample) = (0, 0, None);
        // SAFETY: 都写进自己的变量
        unsafe { from.ReadSample(stream, 0, None, Some(&mut flags), Some(&mut at), Some(&mut sample))? }
        if let Some(sample) = sample { return Ok(Some((at as f64 / TICK, sample))) }
        if flags & (MF_SOURCE_READERF_ENDOFSTREAM.0 | MF_SOURCE_READERF_ERROR.0) as u32 != 0 { return Ok(None) }
    }
}
pub struct Eyes {
    from: IMFSourceReader,
    pub size: (u32, u32),
    /// 裁掉编码时补的边以后，真正的画面在哪。
    inside: Rect,
    pub fps: f64,
    pub seconds: f64,
    held: Option<(f64, Pixels)>,
    ahead: Option<(f64, IMFSample)>,
    over: bool,
}
impl Eyes {
    pub fn open(path: &Path) -> Result<Eyes> {
        crate::shots::there(path)?;
        // SAFETY: 选好流、换好格式再读
        let go = || unsafe {
            let from = reader(path, &[(MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)])?;
            from.SetStreamSelection(ALL, false)?;
            from.SetStreamSelection(VIDEO, true)?;
            let native = from.GetNativeMediaType(VIDEO, 0)?;
            let rate = native.GetUINT64(&MF_MT_FRAME_RATE).unwrap_or(two(30, 1));
            let want = MFCreateMediaType()?;
            want.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            want.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)?;
            from.SetCurrentMediaType(VIDEO, None, &want)?;
            let now = from.GetCurrentMediaType(VIDEO)?;
            let size = now.GetUINT64(&MF_MT_FRAME_SIZE)?;
            let (w, h) = ((size >> 32) as u32, size as u32);
            // H.264 按 16 对齐，1080 会变成 1088，多的要裁掉
            let mut area = MFVideoArea::default();
            let bytes = std::slice::from_raw_parts_mut((&raw mut area).cast::<u8>(), size_of::<MFVideoArea>());
            let inside = if native.GetBlob(&MF_MT_MINIMUM_DISPLAY_APERTURE, bytes, None).is_ok() { crate::geo::rect(f64::from(area.OffsetX.value), f64::from(area.OffsetY.value), f64::from(area.Area.cx), f64::from(area.Area.cy)) } else { crate::geo::rect(0.0, 0.0, f64::from(w), f64::from(h)) };
            Ok((from, w, h, inside, (rate >> 32) as f64 / (rate as u32).max(1) as f64))
        };
        let (from, w, h, inside, fps) = go().map_err(|e: windows::core::Error| Problem(format!("{}{}", say("无法读取此文件中的画面：", "Couldn’t read video from this file: "), e.message())))?;
        let seconds = mp4::read(path).map_or(0.0, |m| m.seconds);
        // SAFETY: 只问一句
        let seconds = if seconds > 0.0 { seconds } else { unsafe { from.GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION) }.ok().and_then(|v| u64::try_from(&v).ok()).map_or(0.0, |v| v as f64 / TICK) };
        let inside = if inside.empty() || inside.right() > f64::from(w) || inside.bottom() > f64::from(h) { crate::geo::rect(0.0, 0.0, f64::from(w), f64::from(h)) } else { inside };
        Ok(Eyes { from, size: (inside.w as u32, inside.h as u32), inside, fps: fps.clamp(24.0, 60.0), seconds, held: None, ahead: None, over: false })
    }
    fn dots(&self, sample: &IMFSample) -> Did<Pixels> {
        let (w, h) = ((self.inside.x + self.inside.w) as usize, (self.inside.y + self.inside.h) as usize);
        let (x0, y0) = (self.inside.x as usize, self.inside.y as usize);
        let mut out = Pixels { w: w - x0, h: h - y0, data: Vec::with_capacity((w - x0) * (h - y0) * 4) };
        // SAFETY: 锁了一定开；一行一行照系统给的宽走，倒着放的宽是负的
        unsafe {
            let buffer = sample.ConvertToContiguousBuffer()?;
            let flat = buffer.cast::<IMF2DBuffer>()?;
            let (mut line, mut pitch) = (std::ptr::null_mut(), 0);
            flat.Lock2D(&mut line, &mut pitch)?;
            for y in y0..h { out.data.extend_from_slice(std::slice::from_raw_parts(line.offset(y as isize * pitch as isize).add(x0 * 4), (w - x0) * 4)) }
            flat.Unlock2D()?;
        }
        out.data.iter_mut().skip(3).step_by(4).for_each(|a| *a = 255);
        Ok(out)
    }
    /// 第 `t` 秒那一刻的画面：不晚于它的最后一帧。往后走接着读，往回或者跳得远才重新找。
    pub fn at(&mut self, t: f64) -> Result<&Pixels> {
        let mut go = || -> Did<()> {
            let here = self.held.as_ref().map(|h| h.0);
            if here.is_none_or(|h| t < h - 0.001 || t > h + 4.0 && self.ahead.as_ref().is_none_or(|a| a.0 < t - 4.0)) {
                seek(&self.from, t)?;
                (self.held, self.ahead, self.over) = (None, None, false);
            }
            // 只有要给出去的那张才换成像素
            let mut best: Option<(f64, IMFSample)> = None;
            loop {
                if self.ahead.is_none() && !self.over { self.ahead = next(&self.from, VIDEO)?; self.over = self.ahead.is_none() }
                match self.ahead.take() {
                    Some(one) if one.0 <= t + 0.001 || self.held.is_none() && best.is_none() => best = Some(one),
                    other => { self.ahead = other; break }
                }
            }
            if let Some((at, sample)) = best { self.held = Some((at, self.dots(&sample)?)) }
            Ok(())
        };
        go().map_err(wrong)?;
        self.held.as_ref().map(|h| &h.1).ok_or_else(|| Problem::new("无法读取画面", "Couldn’t read the video"))
    }
}
/// 录像里的声音，换成 48000 两个声道。
pub struct Ears {
    from: IMFSourceReader,
    even: Even,
    held: Vec<f32>,
    /// `held` 的开头是第几个样本。
    at: usize,
    over: bool,
}
impl Ears {
    /// 没有声音是空的。
    pub fn open(path: &Path) -> Result<Option<Ears>> {
        // SAFETY: 选好流、换好格式再读
        let go = || unsafe {
            let from = reader(path, &[])?;
            from.SetStreamSelection(ALL, false)?;
            if from.SetStreamSelection(AUDIO, true).is_err() { return Ok(None) }
            let want = MFCreateMediaType()?;
            want.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
            want.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_Float)?;
            from.SetCurrentMediaType(AUDIO, None, &want)?;
            let now = from.GetCurrentMediaType(AUDIO)?;
            let even = Even::new(now.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND)? as usize, now.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS)? as usize);
            Ok(Some(Ears { from, even, held: vec![], at: 0, over: false }))
        };
        go().map_err(|e: windows::core::Error| wrong(e))
    }
    /// 从第 `at` 个起读 `count` 个，过了头是静音。
    pub fn read(&mut self, at: usize, count: usize) -> Result<Vec<f32>> {
        let mut go = || -> Did<()> {
            if at < self.at || at > self.at + self.held.len() / 2 + RATE * 2 {
                seek(&self.from, at as f64 / RATE as f64)?;
                (self.at, self.over) = (usize::MAX, false);
                self.held.clear();
            }
            while !self.over && (self.at == usize::MAX || self.at + self.held.len() / 2 < at + count) {
                let Some((t, sample)) = next(&self.from, AUDIO)? else { self.over = true; break };
                // SAFETY: 锁了一定开，长度是系统给的
                let raw = unsafe {
                    let buffer = sample.ConvertToContiguousBuffer()?;
                    let (mut from, mut long) = (std::ptr::null_mut(), 0);
                    buffer.Lock(&mut from, None, Some(&mut long))?;
                    let raw: Vec<f32> = std::slice::from_raw_parts(from, long as usize).chunks_exact(4).map(|b| f32::from_ne_bytes([b[0], b[1], b[2], b[3]])).collect();
                    buffer.Unlock()?;
                    raw
                };
                if self.at == usize::MAX { self.at = (t * RATE as f64).round() as usize }
                self.held.extend(self.even.feed(&raw));
                // 前面用不着的放掉
                let gone = at.saturating_sub(self.at).min(self.held.len() / 2);
                self.held.drain(..gone * 2);
                self.at += gone;
            }
            Ok(())
        };
        go().map_err(wrong)?;
        let mut out = vec![0.0; count * 2];
        if self.at == usize::MAX { return Ok(out) }
        let (skip, lead) = (at.saturating_sub(self.at) * 2, self.at.saturating_sub(at) * 2);
        for (to, from) in out.iter_mut().skip(lead).zip(self.held.iter().skip(skip)) { *to = *from }
        Ok(out)
    }
}
/// 分段写的换成普通的 mp4：画面声音原样搬，不重新编码。录到一半断了的也从这里救回来。
pub fn mend(path: &Path, chapters: &[(f64, String)]) -> Result<()> {
    let _ = mp4::trim(path);
    let made = tool::temporary(path);
    // SAFETY: 读一块写一块，写完才换
    let go = || unsafe {
        let from = reader(path, &[(MF_READWRITE_DISABLE_CONVERTERS, 1)])?;
        let how = attributes(&[(MF_READWRITE_DISABLE_CONVERTERS, 1), (MF_SINK_WRITER_DISABLE_THROTTLING, 1)])?;
        how.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)?;
        let to = MFCreateSinkWriterFromURL(&HSTRING::from(made.as_path()), &how)?;
        let mut ways = vec![];
        for n in 0.. {
            let Ok(kind) = from.GetNativeMediaType(n, 0) else { break };
            from.SetStreamSelection(n, true)?;
            let into = to.AddStream(&kind)?;
            to.SetInputMediaType(into, &kind, None)?;
            ways.push(into);
        }
        if ways.is_empty() { return Err(windows::core::Error::from(E_FAIL)) }
        to.BeginWriting()?;
        let mut left = ways.len();
        while left > 0 {
            let (mut stream, mut flags, mut at, mut sample) = (0, 0, 0, None);
            from.ReadSample(MF_SOURCE_READER_ANY_STREAM.0 as u32, 0, Some(&mut stream), Some(&mut flags), Some(&mut at), Some(&mut sample))?;
            if let Some(sample) = sample { to.WriteSample(ways[stream as usize], &sample)? }
            if flags & MF_SOURCE_READERF_ERROR.0 as u32 != 0 { return Err(windows::core::Error::from(E_FAIL)) }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 { left -= 1 }
        }
        to.Finalize()
    };
    let done = go().map_err(wrong).and_then(|()| {
        if !chapters.is_empty() { mp4::add_chapters(&made, chapters)?; }
        // 长短对得上才换，换错了就把好的弄没了
        let (old, new) = (mp4::read(path), mp4::read(&made));
        if !matches!((&old, &new), (Some(a), Some(b)) if b.seconds > a.seconds - 0.5 && b.width == a.width) { return Err(Problem::new("未能完成录像的保存", "Couldn’t finish saving the recording")) }
        if crate::shots::is_ours(path) { crate::shots::mark_ours(&made) }
        Ok(fs::rename(&made, path)?)
    });
    if done.is_err() { let _ = fs::remove_file(&made); }
    done
}
