//! 内建屏的亮度，问系统的 WMI。只在 `line.rs` 那条线上用。

use windows::{
    Win32::{
        Foundation::RPC_E_TOO_LATE,
        System::{
            Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoInitializeSecurity, CoSetProxyBlanket, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL, RPC_C_AUTHN_LEVEL_DEFAULT, RPC_C_IMP_LEVEL_IMPERSONATE},
            Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE},
            Variant::VARIANT,
            Wmi::*,
        },
    },
    core::{BSTR, HSTRING, PCWSTR, Result, w},
};

/// 问一次最多等多久，毫秒。
const LONGEST: i32 = 3000;

pub struct Panel {
    services: IWbemServices,
    /// 设亮度的那个函数要的参数，空的。
    blank: IWbemClassObject,
    /// 每块内建屏的编号，和设它时用的路径。
    paths: Vec<(String, BSTR)>,
}
fn get(object: &IWbemClassObject, name: PCWSTR) -> Result<VARIANT> {
    let mut value = VARIANT::default();
    // SAFETY: 只写 `value`，它自己会放掉
    unsafe { object.Get(name, 0, &mut value, None, None) }?;
    Ok(value)
}
fn text(object: &IWbemClassObject, name: PCWSTR) -> Result<BSTR> {
    BSTR::try_from(&get(object, name)?)
}
impl Panel {
    /// 台式机上没有内建屏，会失败。
    pub fn open() -> Result<Panel> {
        // SAFETY: 这条线已经 `CoInitializeEx`；拿到的对象都由 `windows` 自己放掉
        unsafe {
            // 只能设一次，设过了就算
            if let Err(error) = CoInitializeSecurity(None, -1, None, None, RPC_C_AUTHN_LEVEL_DEFAULT, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE, None)
                && error.code() != RPC_E_TOO_LATE
            {
                return Err(error);
            }
            let none = BSTR::new();
            let locator: IWbemLocator = CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER)?;
            let services = locator.ConnectServer(&BSTR::from("ROOT\\WMI"), &none, &none, &none, WBEM_FLAG_CONNECT_USE_MAX_WAIT.0, &none, None)?;
            CoSetProxyBlanket(&services, RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE, PCWSTR::null(), RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE, None, EOAC_NONE)?;
            let mut class = None;
            services.GetObject(&BSTR::from("WmiMonitorBrightnessMethods"), WBEM_GENERIC_FLAG_TYPE(0), None, Some(&mut class), None)?;
            let (mut wants, mut gives) = (None, None);
            class.ok_or_else(windows::core::Error::empty)?.GetMethod(w!("WmiSetBrightness"), 0, &mut wants, &mut gives)?;
            let blank = wants.ok_or_else(windows::core::Error::empty)?;
            let mut panel = Panel { services, blank, paths: vec![] };
            panel.paths = panel.each("SELECT * FROM WmiMonitorBrightnessMethods")?.iter().filter_map(|one| Some((text(one, w!("InstanceName")).ok()?.to_string(), text(one, w!("__PATH")).ok()?))).collect();
            Ok(panel)
        }
    }
    fn each(&self, query: &str) -> Result<Vec<IWbemClassObject>> {
        let mut found = vec![];
        // SAFETY: `one` 只装一个，系统也只写一个
        unsafe {
            let all = self.services.ExecQuery(&BSTR::from("WQL"), &BSTR::from(query), WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY, None)?;
            loop {
                let (mut one, mut many) = ([None], 0);
                all.Next(LONGEST, &mut one, &mut many).ok()?;
                match one {
                    [Some(object)] if many == 1 => found.push(object),
                    _ => return Ok(found),
                }
            }
        }
    }
    /// 每块内建屏现在多亮，0 到 1。
    pub fn levels(&self) -> Vec<(String, f64)> {
        let all = self.each("SELECT InstanceName, CurrentBrightness FROM WmiMonitorBrightness WHERE Active = TRUE").unwrap_or_default();
        all.iter().filter_map(|one| {
            let now = i32::try_from(&get(one, w!("CurrentBrightness")).ok()?).ok()?;
            Some((text(one, w!("InstanceName")).ok()?.to_string(), f64::from(now.clamp(0, 100)) / 100.0))
        }).collect()
    }
    pub fn set(&self, instance: &str, value: f64) -> Result<()> {
        let path = self.paths.iter().find(|one| one.0 == instance).ok_or_else(windows::core::Error::empty)?;
        let percent = crate::wire::raw(value, 100) as u8;
        // SAFETY: 参数的名字和种类照 `WmiSetBrightness` 的说明；0 是马上变
        unsafe {
            let given = self.blank.SpawnInstance(0)?;
            given.Put(&HSTRING::from("Timeout"), 0, &VARIANT::from(0i32), 0)?;
            given.Put(&HSTRING::from("Brightness"), 0, &VARIANT::from(percent), 0)?;
            self.services.ExecMethod(&path.1, &BSTR::from("WmiSetBrightness"), WBEM_GENERIC_FLAG_TYPE(0), None, &given, None, None)
        }
    }
}
