//! 一条通到声音设备的路：共享模式，设备要数据时叫一声。能用小缓冲就用小的，跟手。

use windows::{
    Win32::{
        Foundation::HANDLE,
        Media::{
            Audio::*,
            KernelStreaming::WAVE_FORMAT_EXTENSIBLE,
            Multimedia::{KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT},
        },
        System::Com::{CLSCTX_ALL, CoTaskMemFree},
    },
    core::Result,
};

use crate::sound::{Frame, Mixer, spread};

pub struct Stream {
    client: IAudioClient,
    out: IAudioRenderClient,
    pub rate: u32,
    channels: usize,
    size: u32,
    pub running: bool,
    room: Vec<Frame>,
}
/// 系统给的格式，用完还给它。
struct Format(*mut WAVEFORMATEX);
impl Drop for Format {
    fn drop(&mut self) {
        // SAFETY: `GetMixFormat` 给的，只放这一次
        unsafe { CoTaskMemFree(Some(self.0.cast())) };
    }
}
impl Format {
    fn floats(&self) -> bool {
        // SAFETY: 系统给的一直有效；写着是长的那种，后面才有 `SubFormat`。都按没对齐的读
        unsafe {
            let short = self.0.read_unaligned();
            let (tag, bits) = (u32::from(short.wFormatTag), short.wBitsPerSample);
            let kind = || self.0.cast::<WAVEFORMATEXTENSIBLE>().read_unaligned().SubFormat;
            bits == 32 && (tag == WAVE_FORMAT_IEEE_FLOAT || tag == WAVE_FORMAT_EXTENSIBLE && short.cbSize >= 22 && kind() == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT)
        }
    }
}

impl Stream {
    /// 接到现在的默认设备。没有输出设备就会失败。`ready` 是设备要数据时响的铃。
    pub fn open(all: &IMMDeviceEnumerator, ready: HANDLE) -> Result<Stream> {
        // SAFETY: 都在声音那条线上；`format` 用完才放；`ready` 比这条路活得久
        unsafe {
            let device = all.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let first: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = Format(first.GetMixFormat()?);
            let shape = format.0.read_unaligned();
            let (rate, channels) = (shape.nSamplesPerSec, shape.nChannels);
            let quick = || -> Result<IAudioClient> {
                let client: IAudioClient3 = device.Activate(CLSCTX_ALL, None)?;
                let (mut usual, mut unit, mut least, mut most) = (0, 0, 0, 0);
                client.GetSharedModeEnginePeriod(format.0, &mut usual, &mut unit, &mut least, &mut most)?;
                client.InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, least, format.0, None)?;
                windows::core::Interface::cast(&client)
            };
            let (client, channels) = match if format.floats() { quick().ok() } else { None } {
                Some(client) => (client, channels),
                // 驱动不肯用小缓冲的，用普通的，格式让系统换
                None => {
                    let plain = WAVEFORMATEX { wFormatTag: WAVE_FORMAT_IEEE_FLOAT as u16, nChannels: 2, nSamplesPerSec: rate, nAvgBytesPerSec: rate * 8, nBlockAlign: 8, wBitsPerSample: 32, cbSize: 0 };
                    first.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 0, 0, &plain, None)?;
                    (first, 2)
                }
            };
            client.SetEventHandle(ready)?;
            let (size, out) = (client.GetBufferSize()?, client.GetService()?);
            Ok(Stream { client, out, rate, channels: channels.into(), size, running: false, room: vec![] })
        }
    }
    /// 先写满再开，第一声不用等下一轮。
    pub fn start(&mut self, mixer: &mut Mixer) -> Result<()> {
        self.fill(mixer)?;
        // SAFETY: 自己的，已经准备好
        unsafe { self.client.Start() }?;
        self.running = true;
        Ok(())
    }
    /// 放开设备，不费电；要用时再开很快。
    pub fn stop(&mut self) -> Result<()> {
        self.running = false;
        // SAFETY: 自己的；停了才能清空
        unsafe {
            self.client.Stop()?;
            self.client.Reset()
        }
    }
    /// 设备里空出来多少就写多少。设备没了会失败。
    pub fn fill(&mut self, mixer: &mut Mixer) -> Result<()> {
        // SAFETY: 要了多少格就写多少格，写完马上还；设备给的地方按 4 字节对齐
        unsafe {
            let free = self.size.saturating_sub(self.client.GetCurrentPadding()?);
            if free == 0 {
                return Ok(());
            }
            let to = self.out.GetBuffer(free)?;
            if mixer.quiet() {
                return self.out.ReleaseBuffer(free, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32);
            }
            self.room.resize(free as usize, [0.0; 2]);
            mixer.mix(&mut self.room);
            spread(&self.room, self.channels, std::slice::from_raw_parts_mut(to.cast(), free as usize * self.channels));
            self.out.ReleaseBuffer(free, 0)
        }
    }
}
