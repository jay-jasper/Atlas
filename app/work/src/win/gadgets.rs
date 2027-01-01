//! 蓝牙的耳机、键盘、鼠标还剩多少电。先看系统自己记的（设置里显示的就是它），没有的用标准的电量服务问。
//! 耳机的左、右、盒各多少只有厂家自己的程序知道，这里只有一个数。

use std::{collections::HashMap, sync::mpsc::channel, thread, time::{Duration, Instant}};

use serde_json::{Value, json};
use windows::{
    Devices::{
        Bluetooth::{BluetoothCacheMode, BluetoothConnectionStatus, BluetoothDevice, BluetoothLEDevice, GenericAttributeProfile::{GattCharacteristicUuids, GattCommunicationStatus, GattServiceUuids}},
        Enumeration::DeviceInformation,
    },
    Storage::Streams::DataReader,
    Win32::{
        Devices::{
            DeviceAndDriverInstallation::{DIGCF_ALLCLASSES, DIGCF_PRESENT, SP_DEVINFO_DATA, SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW, SetupDiGetDeviceInstanceIdW, SetupDiGetDevicePropertyW},
            Properties::{DEVPROP_TYPE_BYTE, DEVPROPTYPE},
        },
        Foundation::DEVPROPKEY,
    },
    core::{GUID, HSTRING, PCWSTR},
};

use super::{Job, once, who::{self, Com}};
use crate::{Done, Work};

/// 系统记着的电量，百分之几。没写进文档，但系统设置和各家工具读的都是它，Windows 10 起就有。
const LEVEL: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5), pid: 2 };

/// 系统记着的电量，按蓝牙地址。断开的也还记着，所以要和连着的对一下。
fn noted() -> HashMap<u64, u8> {
    let mut all = HashMap::new();
    for kind in ["BTHENUM", "BTHLE", "BTHLEDEVICE", "BTHHFENUM"] {
        // SAFETY: 清单用完就放，长度都跟着数组走
        unsafe {
            let name = HSTRING::from(kind);
            let Ok(list) = SetupDiGetClassDevsW(None, PCWSTR(name.as_ptr()), None, DIGCF_ALLCLASSES | DIGCF_PRESENT) else { continue };
            for n in 0..4096 {
                let mut one = SP_DEVINFO_DATA { cbSize: size_of::<SP_DEVINFO_DATA>() as u32, ..Default::default() };
                if SetupDiEnumDeviceInfo(list, n, &mut one).is_err() {
                    break;
                }
                let (mut kind, mut level, mut id) = (DEVPROPTYPE::default(), [0u8; 1], [0u16; 512]);
                if SetupDiGetDevicePropertyW(list, &one, &LEVEL, &mut kind, Some(&mut level), None, 0).is_ok() && kind == DEVPROP_TYPE_BYTE && level[0] <= 100 && SetupDiGetDeviceInstanceIdW(list, &one, Some(&mut id), None).is_ok() && let Some(address) = address(&who::text(&id)) {
                    all.insert(address, level[0]);
                }
            }
            _ = SetupDiDestroyDeviceInfoList(list);
        }
    }
    all
}
/// 设备编号里的蓝牙地址，例如 `BTHLE\DEV_AABBCCDDEEFF\…`、`BTHENUM\{…}\7&…&0&AABBCCDDEEFF_C00000000`。
fn address(id: &str) -> Option<u64> {
    id.split(['\\', '&', '_']).rfind(|part| part.len() == 12 && part.chars().all(|c| c.is_ascii_hexdigit())).and_then(|part| u64::from_str_radix(part, 16).ok()).filter(|address| *address != 0)
}
/// 用标准的电量服务问一个低功耗的设备。
fn ask(device: &BluetoothLEDevice) -> windows::core::Result<Option<u8>> {
    let found = device.GetGattServicesForUuidWithCacheModeAsync(GattServiceUuids::Battery()?, BluetoothCacheMode::Cached)?.join()?;
    for service in found.Services()? {
        for one in service.GetCharacteristicsForUuidAsync(GattCharacteristicUuids::BatteryLevel()?)?.join()?.Characteristics()? {
            let said = one.ReadValueWithCacheModeAsync(BluetoothCacheMode::Uncached)?.join()?;
            if said.Status()? == GattCommunicationStatus::Success {
                let level = DataReader::FromBuffer(&said.Value()?)?.ReadByte()?;
                return Ok((level <= 100).then_some(level));
            }
        }
        _ = service.Close();
    }
    Ok(None)
}
/// 现在连着的：地址、名字，低功耗的还能接着问。
fn connected() -> Vec<(u64, String, Option<BluetoothLEDevice>)> {
    let mut all: Vec<(u64, String, Option<BluetoothLEDevice>)> = vec![];
    let ids = |how: windows::core::Result<HSTRING>| how.and_then(|how| DeviceInformation::FindAllAsyncAqsFilter(&how)).and_then(|all| all.join()).into_iter().flatten().filter_map(|one| one.Id().ok()).collect::<Vec<_>>();
    for id in ids(BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected)) {
        if let Ok(one) = BluetoothLEDevice::FromIdAsync(&id).and_then(|one| one.join()) && let (Ok(address), Ok(name)) = (one.BluetoothAddress(), one.Name()) {
            all.push((address, name.to_string(), Some(one)));
        }
    }
    for id in ids(BluetoothDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected)) {
        if let Ok(one) = BluetoothDevice::FromIdAsync(&id).and_then(|one| one.join()) && let (Ok(address), Ok(name)) = (one.BluetoothAddress(), one.Name()) && !all.iter().any(|(known, ..)| *known == address) {
            all.push((address, name.to_string(), None));
        }
    }
    all
}
fn devices(_: &Value, work: &Work) -> Done {
    let (say, heard) = channel::<(String, u8)>();
    thread::spawn(move || {
        let _com = Com::new();
        let noted = noted();
        for (address, name, low) in connected() {
            match (noted.get(&address), low) {
                (Some(level), _) => _ = say.send((name, *level)),
                // 有的睡着了不理人，各问各的，别互相等
                (None, Some(low)) => {
                    let say = say.clone();
                    thread::spawn(move || {
                        let _com = Com::new();
                        if let Ok(Some(level)) = ask(&low) {
                            _ = say.send((name, level));
                        }
                        drop(low);
                    });
                }
                _ => {}
            }
        }
    });
    // 最多等六秒，问到几个算几个
    let (until, mut all) = (Instant::now() + Duration::from_secs(6), HashMap::new());
    while Instant::now() < until && !work.stopped() {
        match heard.recv_timeout(Duration::from_millis(50)) {
            Ok((name, level)) => _ = all.insert(name, level),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            Err(_) => {}
        }
    }
    // 充没充电它们不说
    Ok(all.into_iter().filter(|(name, _)| !name.is_empty()).map(|(name, level)| json!({ "name": name, "parts": [{ "part": "", "level": level }], "charging": false })).collect())
}

pub const JOBS: &[Job] = &[once("system.devices", devices)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_address_in_an_id() {
        assert_eq!(address(r"BTHLE\DEV_AABBCCDDEEFF\7&1A2B&0&AABBCCDDEEFF"), Some(0xaabb_ccdd_eeff));
        assert_eq!(address(r"BTHENUM\{0000111E-0000-1000-8000-00805F9B34FB}_VID&0001004C_PID&200E\7&2B&0&0C1122334455_C00000000"), Some(0x0c11_2233_4455));
        assert_eq!((address(r"BTHENUM\x"), address(r"A\7&0&000000000000_C0")), (None, None));
    }

    #[test]
    fn works_without_bluetooth() {
        assert!(devices(&Value::Null, &crate::tests::idle()).unwrap().is_array());
    }
}
