//! 声音现在从哪里出来，系统自己调不调得了。

use windows::Win32::{
    Devices::FunctionDiscovery::PKEY_Device_DeviceDesc,
    Media::Audio::{DigitalAudioDisplayDevice, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator, PKEY_AudioEndpoint_FormFactor, eMultimedia, eRender},
    System::Com::{CLSCTX_ALL, CoCreateInstance, STGM_READ},
};
use windows::core::{BSTR, Result};

pub struct Speaker {
    pub name: String,
    /// 从显示器出的（HDMI、DisplayPort）。
    pub display: bool,
    /// 设备自己有音量。没有的，Windows 只能在电脑里把声音乘小，显示器的音量不变。
    pub can: bool,
}
/// `ENDPOINT_HARDWARE_SUPPORT_VOLUME`。
const VOLUME: u32 = 1;

/// 没有输出设备就会失败。
pub fn now() -> Result<Speaker> {
    // SAFETY: 主线程已经 `CoInitializeEx`；拿到的对象、文字都由 `windows` 自己放掉
    unsafe {
        let all: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = all.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let about = device.OpenPropertyStore(STGM_READ)?;
        let display = u32::try_from(&about.GetValue(&PKEY_AudioEndpoint_FormFactor)?)? == DigitalAudioDisplayDevice.0 as u32;
        let name = BSTR::try_from(&about.GetValue(&PKEY_Device_DeviceDesc)?)?.to_string();
        // 多半不是从显示器出的，后面的就不用问了
        let can = !display || device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)?.QueryHardwareSupport()? & VOLUME != 0;
        Ok(Speaker { name, display, can })
    }
}
