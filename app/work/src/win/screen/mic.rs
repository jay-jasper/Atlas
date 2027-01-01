//! 提词窗“出声才走”用的：只听有多响，不认字、不录下来。

use std::{
    sync::{Arc, atomic::{AtomicBool, Ordering}, mpsc},
    time::Duration,
};

use windows::{
    Win32::{Foundation::E_ACCESSDENIED, Media::Audio::*, System::Com::*},
    core::HSTRING,
};

use super::desk::Stage;
use crate::win::screen_rules::prompt::loudness;

pub enum Level {
    /// 多响，分贝；这一截有几秒。
    Loud(f64, f64),
    /// 听不了了，是什么代号。
    Failed(String),
}
/// 放掉就关麦克风。
pub struct Mic {
    pub levels: mpsc::Receiver<Level>,
    stop: Arc<AtomicBool>,
}
impl Mic {
    /// `id` 空着是系统默认的；那只拔掉了也用默认的。
    pub fn open(id: &str) -> Mic {
        let ((say, levels), stop) = (mpsc::channel(), Arc::new(AtomicBool::new(false)));
        let (id, over) = (id.to_owned(), stop.clone());
        std::thread::spawn(move || {
            let _stage = Stage::open(&serde_json::Value::Null);
            if let Err(error) = listen(&id, &say, &over) {
                _ = say.send(Level::Failed(if error.code() == E_ACCESSDENIED { "denied:microphone" } else { "gone:microphone" }.into()));
            }
        });
        Mic { levels, stop }
    }
}
impl Drop for Mic {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// 系统给的格式，用完还给它。
struct Format(*mut WAVEFORMATEX);
impl Drop for Format {
    fn drop(&mut self) {
        // SAFETY: `GetMixFormat` 给的，要这样放
        unsafe { CoTaskMemFree(Some(self.0.cast_const().cast())) };
    }
}
fn listen(id: &str, say: &mpsc::Sender<Level>, over: &AtomicBool) -> windows::core::Result<()> {
    // SAFETY: COM 已经在这条线上开了；每次拿到的缓冲区只在还回去以前读，长度照系统说的
    unsafe {
        let all: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let named = if id.is_empty() { None } else { all.GetDevice(&HSTRING::from(id)).ok() };
        let device = named.map_or_else(|| all.GetDefaultAudioEndpoint(eCapture, eConsole), Ok)?;
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
        let format = Format(client.GetMixFormat()?);
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 2_000_000, 0, format.0, None)?;
        let about = format.0.read_unaligned();
        let (rate, block, bits) = (f64::from(about.nSamplesPerSec), usize::from(about.nBlockAlign), about.wBitsPerSample);
        let capture: IAudioCaptureClient = client.GetService()?;
        client.Start()?;
        while !over.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(20));
            while capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                let quiet = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null();
                let bytes = if quiet { &[][..] } else { std::slice::from_raw_parts(data.cast_const(), frames as usize * block) };
                // 共享模式给的不是 32 位小数就是 16 位整数
                let db = if bits == 32 {
                    loudness(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])))
                } else {
                    loudness(bytes.chunks_exact(2).map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0))
                };
                capture.ReleaseBuffer(frames)?;
                if say.send(Level::Loud(db, f64::from(frames) / rate)).is_err() {
                    break;
                }
            }
        }
        client.Stop()
    }
}
