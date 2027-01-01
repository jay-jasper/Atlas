//! 输入法：有哪些、现在是哪个、换。对应 `app/senses/Keyboards.swift`。
//!
//! 一种语言下面可以有好几个输入法（微软拼音、搜狗……），它们的键盘布局是同一个，要用系统的文字服务才分得开。
//! Windows 8 起输入法默认是整个会话一个；用户打开了“为每个应用窗口使用不同的输入法”时，按窗口各记各的，那时换窗口也会说一次。
//! 微软拼音里按 Shift 换中英文不算换输入法，这里看不到。

use std::{
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        Globalization::{GetLocaleInfoEx, LCIDToLocaleName, LOCALE_SISO639LANGNAME, LOCALE_SLOCALIZEDDISPLAYNAME},
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
        UI::{
            Input::KeyboardAndMouse::{GetKeyboardLayout, HKL},
            Shell::SHLoadIndirectString,
            TextServices::*,
            WindowsAndMessaging::*,
        },
    },
    core::{GUID, HSTRING, Interface, PCWSTR},
};

use super::{Job, front, line::com, once, stays};
use crate::{Done, Trouble, Work};

#[derive(Clone, Copy, Debug, PartialEq)]
struct Source {
    language: u16,
    /// 输入法的编号；只是键盘布局的是空的。
    tip: Option<(GUID, GUID)>,
    layout: usize,
}
impl Source {
    fn of(one: &TF_INPUTPROCESSORPROFILE) -> Source {
        Source { language: one.langid, tip: (one.dwProfileType == TF_PROFILETYPE_INPUTPROCESSOR).then_some((one.clsid, one.guidProfile)), layout: if one.dwProfileType == TF_PROFILETYPE_INPUTPROCESSOR { 0 } else { one.hkl.0 as usize & 0xFFFF_FFFF } }
    }
    /// 输入法的写法和系统自己的一样：`0804:{…}{…}`；布局写成 `0409:04090409`。重启以后也不变。
    fn id(&self) -> String {
        match self.tip {
            Some((class, profile)) => format!("{:04X}:{{{class:?}}}{{{profile:?}}}", self.language),
            None => format!("{:04X}:{:08X}", self.language, self.layout),
        }
    }
}

/// 语言的一样东西：名字、两个字母的代号。
fn locale(language: u16, what: u32) -> String {
    let (mut tag, mut out) = ([0; 85], [0; 128]);
    // SAFETY: 长度照实给
    let length = unsafe {
        LCIDToLocaleName(language.into(), Some(&mut tag), 0);
        // 不认识的语言名字是空的，拿空的去问，系统答的是“不分语言”的那一份（`iv`）
        if tag[0] == 0 {
            return String::new();
        }
        GetLocaleInfoEx(PCWSTR(tag.as_ptr()), what, Some(&mut out))
    };
    // 长度里算上了末尾的零
    String::from_utf16_lossy(&out[..(length - 1).max(0) as usize])
}
/// 提示里写的短名字。
fn short(two: &str) -> String {
    match two {
        "zh" => "中".into(),
        "ja" => "あ".into(),
        "ko" => "한".into(),
        other => other.chars().take(2).collect::<String>().to_uppercase(),
    }
}
/// 键盘布局在注册表里的编号。高位是 `F` 开头的是变体，要按 `Layout Id` 找。
fn layout_name(layout: usize) -> Option<String> {
    let all = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey("SYSTEM\\CurrentControlSet\\Control\\Keyboard Layouts").ok()?;
    let high = layout >> 16 & 0xFFFF;
    let key = if high & 0xF000 == 0xF000 {
        let wanted = format!("{:04x}", high & 0xFFF);
        all.enum_keys().flatten().filter_map(|name| all.open_subkey(name).ok()).find(|key| key.get_value::<String, _>("Layout Id").is_ok_and(|id| id.eq_ignore_ascii_case(&wanted)))?
    } else {
        all.open_subkey(format!("{high:08x}")).ok()?
    };
    let shown = key.get_value::<String, _>("Layout Display Name").ok().and_then(|name| {
        let mut out = [0; 256];
        // SAFETY: 长度照实给
        unsafe { SHLoadIndirectString(&HSTRING::from(name), &mut out, None) }.ok()?;
        Some(String::from_utf16_lossy(&out[..out.iter().position(|c| *c == 0)?]))
    });
    shown.or_else(|| key.get_value("Layout Text").ok()).filter(|name| !name.is_empty())
}

struct Desk {
    all: ITfInputProcessorProfiles,
    switch: ITfInputProcessorProfileMgr,
}
impl Desk {
    fn open() -> Result<Desk, Trouble> {
        com();
        // SAFETY: 这条线已经说过要用系统组件
        let all: ITfInputProcessorProfiles = unsafe { CoCreateInstance(&CLSID_TF_InputProcessorProfiles, None, CLSCTX_INPROC_SERVER) }.map_err(|_| Trouble("unsupported:".into()))?;
        Ok(Desk { switch: all.cast().map_err(|_| Trouble("unsupported:".into()))?, all })
    }
    /// 用户打开了的，不含手写、语音那些。
    fn list(&self) -> Vec<Source> {
        let mut found = vec![];
        // SAFETY: 一次拿一个，拿到几个系统会说
        unsafe {
            let Ok(all) = self.switch.EnumProfiles(0) else { return found };
            loop {
                let (mut one, mut got) = ([TF_INPUTPROCESSORPROFILE::default()], 0);
                if all.Next(&mut one, &mut got).is_err() || got == 0 {
                    return found;
                }
                let one = &one[0];
                if one.dwFlags & TF_IPP_FLAG_ENABLED != 0 && one.dwFlags & TF_IPP_FLAG_SUBSTITUTEDBYINPUTPROCESSOR == 0 && (one.dwProfileType == TF_PROFILETYPE_KEYBOARDLAYOUT || one.catid == GUID_TFCAT_TIP_KEYBOARD) {
                    found.push(Source::of(one));
                }
            }
        }
    }
    fn name(&self, one: &Source) -> String {
        // SAFETY: 编号都是系统刚给的
        let named = one.tip.and_then(|(class, profile)| unsafe { self.all.GetLanguageProfileDescription(&class, one.language, &profile) }.ok()).map(|name| name.to_string()).filter(|name| !name.is_empty());
        let language = || locale(one.language, LOCALE_SLOCALIZEDDISPLAYNAME);
        named.unwrap_or_else(|| match layout_name(one.layout) {
            Some(layout) => format!("{} · {layout}", language()),
            None => language(),
        })
    }
    fn about(&self, one: &Source) -> Value {
        json!({ "id": one.id(), "name": self.name(one), "short": short(&locale(one.language, LOCALE_SISO639LANGNAME)) })
    }
    /// 用户正在用的那个窗口现在是哪个。
    fn now(&self) -> Option<Source> {
        let all = self.list();
        // SAFETY: 只读
        let layout = unsafe { GetKeyboardLayout(GetWindowThreadProcessId(typing(), None)) }.0 as usize & 0xFFFF_FFFF;
        let mut active = TF_INPUTPROCESSORPROFILE::default();
        // SAFETY: `active` 一直在
        let active = unsafe { self.switch.GetActiveProfile(&GUID_TFCAT_TIP_KEYBOARD, &mut active) }.is_ok().then(|| Source::of(&active)).filter(|one| all.contains(one));
        choose(&all, layout, active)
    }
    fn switch(&self, to: &Source) {
        let window = typing();
        // SAFETY: 发给别的窗口的只是一个编号；没有这个窗口就发不到
        unsafe {
            // 先请那个窗口换到这种语言。输入法没有自己的布局，用这种语言本来的
            let language = usize::from(to.language);
            let wanted = if to.tip.is_some() { language << 16 | language } else { to.layout };
            _ = PostMessageW(Some(window), WM_INPUTLANGCHANGEREQUEST, WPARAM(0), LPARAM(wanted as u32 as i32 as isize));
            let (class, profile) = to.tip.unwrap_or_default();
            let (kind, layout) = if to.tip.is_some() { (TF_PROFILETYPE_INPUTPROCESSOR, HKL::default()) } else { (TF_PROFILETYPE_KEYBOARDLAYOUT, HKL(to.layout as u32 as i32 as isize as *mut _)) };
            _ = self.switch.ActivateProfile(kind, to.language, &class, &profile, layout, TF_IPPMF_FORSESSION | TF_IPPMF_DONTCARECURRENTINPUTLANGUAGE);
        }
    }
}
/// 照布局的语言挑：只有一个就是它；有好几个看系统说正在用哪个。命令行窗口问不到布局，也听系统的。
fn choose(all: &[Source], layout: usize, active: Option<Source>) -> Option<Source> {
    let language = (layout & 0xFFFF) as u16;
    if layout == 0 || active.is_some_and(|one| one.language == language) {
        return active.or_else(|| all.first().copied());
    }
    let same = |one: &&Source| one.language == language;
    all.iter().filter(same).find(|one| one.tip.is_none() && one.layout == layout).or_else(|| all.iter().find(same)).copied().or(active)
}
/// 正在打字的那个小窗口，没有就是最前面的。
fn typing() -> HWND {
    // SAFETY: 大小照实写了
    unsafe {
        let front = GetForegroundWindow();
        let mut about = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        let known = GetGUIThreadInfo(GetWindowThreadProcessId(front, None), &mut about).is_ok() && !about.hwndFocus.is_invalid();
        if known { about.hwndFocus } else { front }
    }
}

fn sources(_: &Value, _: &Work) -> Done {
    let desk = Desk::open()?;
    Ok(desk.list().iter().map(|one| desk.about(one)).collect())
}
/// 换成这个。`in` 是只在这个应用还在最前面时才换，已经走开了就不管，答 `null`。
fn choose_one(data: &Value, _: &Work) -> Done {
    let id = data["id"].as_str().filter(|id| !id.is_empty()).ok_or_else(|| Trouble("failed:id".into()))?;
    let away = || data["in"].as_str().is_some_and(|app| front::front().id != app);
    let desk = Desk::open()?;
    let said = |one: &Source, changed: bool, ok: bool| {
        let mut all = desk.about(one);
        (all["changed"], all["ok"]) = (json!(changed), json!(ok));
        all
    };
    let wanted = desk.list().into_iter().find(|one| one.id() == id);
    // 系统说换了，不一定真换了：过一会儿读回来，不对再试一次
    for _ in 0..2 {
        if away() {
            return Ok(Value::Null);
        }
        if let Some(now) = desk.now().filter(|now| now.id() == id) {
            return Ok(said(&now, false, true));
        }
        desk.switch(wanted.as_ref().ok_or_else(|| Trouble(format!("gone:{id}")))?);
        thread::sleep(Duration::from_millis(120));
        if away() {
            return Ok(Value::Null);
        }
        if let Some(now) = desk.now().filter(|now| now.id() == id) {
            return Ok(said(&now, true, true));
        }
    }
    Ok(wanted.map_or(Value::Null, |one| said(&one, false, false)))
}
/// 换到下一个，大写锁定用。
pub fn next() {
    let Ok(desk) = Desk::open() else { return };
    let all = desk.list();
    let at = desk.now().and_then(|now| all.iter().position(|one| *one == now));
    if let Some(at) = at.filter(|_| all.len() > 1) {
        desk.switch(&all[(at + 1) % all.len()]);
    }
}
/// 系统只告诉换的那个程序自己，所以隔一会儿看一眼，看一次不到一毫秒。
fn on_source(_: &Value, work: &Work) -> Done {
    let desk = Desk::open()?;
    let (mut last, mut looked) = (None, None::<Instant>);
    while !work.stopped() {
        if looked.is_none_or(|at| at.elapsed() > Duration::from_millis(300)) {
            looked = Some(Instant::now());
            if let Some(now) = desk.now().filter(|now| last != Some(*now)) {
                work.say(desk.about(&now));
                last = Some(now);
            }
        }
        thread::sleep(Duration::from_millis(100));
    }
    Ok(Value::Null)
}
pub const JOBS: &[Job] = &[once("input.sources", sources), once("input.use", choose_one), stays("input.onSource", on_source)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_one_in_use() {
        let tip = |n: u128| Source { language: 0x804, tip: Some((GUID::from_u128(n), GUID::from_u128(n + 1))), layout: 0 };
        let plain = Source { language: 0x409, tip: None, layout: 0x0409_0409 };
        let other = Source { language: 0x409, tip: None, layout: 0xF002_0409 };
        let all = [tip(1), tip(5), plain, other];
        assert_eq!(choose(&all, 0x0804_0804, Some(tip(5))), Some(tip(5)));
        assert_eq!(choose(&all, 0xF002_0409, Some(tip(5))), Some(other), "窗口在用另一种语言");
        assert_eq!(choose(&all, 0x0804_0804, None), Some(tip(1)));
        assert_eq!(choose(&all, 0, Some(plain)), Some(plain), "命令行窗口问不到");
        assert_eq!(choose(&[], 0x0409_0409, None), None);
        assert_eq!(plain.id(), "0409:04090409");
        assert!(tip(1).id().starts_with("0804:{00000000-0000-0000-0000-000000000001}{"));
        assert_eq!([short("zh"), short("ja"), short("ko"), short("en"), short("")], ["中", "あ", "한", "EN", ""]);
    }
    #[test]
    fn languages_have_names() {
        assert_eq!(locale(0x409, LOCALE_SISO639LANGNAME), "en");
        assert!(!locale(0x804, LOCALE_SLOCALIZEDDISPLAYNAME).is_empty());
        assert_eq!(locale(0xFFFF, LOCALE_SISO639LANGNAME), "");
    }
    #[test]
    fn lists_without_changing_anything() {
        // 没有桌面的机器上可能一个都没有
        let work = crate::tests::idle();
        if let Ok(all) = sources(&Value::Null, &work) {
            for one in all.as_array().unwrap() {
                assert!(one["id"].as_str().unwrap().contains(':') && one["name"].is_string() && one["short"].is_string());
            }
            assert!(matches!(choose_one(&json!({ "id": "0000:没有", "in": "没有.exe" }), &work), Ok(Value::Null)));
        }
    }
}
