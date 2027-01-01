//! 声音里只靠算的：设备是哪一类、耳机断开压不压、应用的音量、有多响、用哪个声音念。不碰系统，Mac 上也能跑它的测试。
#![cfg_attr(not(windows), allow(dead_code))]

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

// —— 设备

/// 系统说的设备样子，`EndpointFormFactor` 里的。
const SPEAKERS: u32 = 1;
const HEADPHONES: u32 = 3;
const HEADSET: u32 = 5;
const HANDSET: u32 = 6;
const DISPLAY: u32 = 9;

/// 接在哪条线上，例如 `USB`、`BTHENUM`。`name` 是系统直接说的；说不清时看它的位置，像 `{1}.USB\VID_…`。
pub fn bus(name: &str, path: &str) -> String {
    let vague = ["", "SWD", "MMDEVAPI"].contains(&name.to_uppercase().as_str());
    let from_path = || path.split_once("}.").map_or(path, |(_, rest)| rest).split('\\').next().unwrap_or_default();
    (if vague { from_path() } else { name }).to_uppercase()
}
/// 和 SDK 的 `SoundDevice.kind` 一样的几种。Windows 没有隔空播放，也没有几台拼成的。
pub fn kind(bus: &str, form: u32) -> &'static str {
    if bus.starts_with("BTH") {
        "bluetooth"
    } else if form == DISPLAY {
        "display"
    } else if bus == "USB" {
        "usb"
    } else if ["HDAUDIO", "INTELAUDIO", "SOUNDWIRE", "PCI", "ACPI"].contains(&bus) {
        "built-in"
    } else {
        "other"
    }
}
/// 是不是只有自己听得见。说不准的当耳机：当错了只是拔掉音箱时喇叭小一点，反过来会突然外放。
/// `name` 要用设备自己的名字：系统给每个出声的口都起名“扬声器”。`mic` 是同一台还带不带麦克风。
pub fn in_ears(kind: &str, name: &str, form: u32, mic: bool) -> bool {
    if [HEADPHONES, HEADSET, HANDSET].contains(&form) {
        return true;
    }
    if !["bluetooth", "usb"].contains(&kind) {
        return false;
    }
    let low = name.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| low.contains(word));
    if has(&["headphone", "headset", "earphone", "earbud", "airpods", "buds", "耳机", "耳麦"]) {
        return true;
    }
    if has(&["speaker", "soundbar", "音箱", "音响", "扬声器", "回音壁"]) {
        return false;
    }
    // 说自己是喇叭又没有麦克风的 USB 设备是音箱；带麦克风的多半是耳麦
    !(kind == "usb" && !mic && form == SPEAKERS)
}
/// 没选麦克风时用哪个：系统现在用的；那是蓝牙耳机就用电脑自己的，不然耳机里的声音会变差。
pub fn usual_mic<'a>(all: &'a [(String, &str)], now: &str) -> Option<&'a str> {
    let used = all.iter().find(|(id, _)| id == now)?;
    let own = (used.1 == "bluetooth").then(|| all.iter().find(|(_, kind)| *kind == "built-in")).flatten();
    Some(&own.unwrap_or(used).0)
}
/// “设置 › 隐私 › 麦克风”的几个开关，有一个关着就不行。旧系统没有这几项，当成开着。
pub fn allowed(switches: &[Option<String>]) -> bool {
    !switches.iter().flatten().any(|value| value.eq_ignore_ascii_case("deny"))
}

/// 声音现在从哪出来。`own` 是只有自己听得见的，例如耳机。
#[derive(Clone, PartialEq, Debug)]
pub struct Spot {
    pub id: String,
    pub own: bool,
}
/// 拔掉、没电、走远了才算断开；用户自己换到喇叭、耳机还连着的不算。断开一次只压一次，之后怎么调都不管。
#[derive(Default)]
pub struct Softer {
    last: Option<Spot>,
    /// 刚从哪副耳机换到了外放。设备名单和默认设备谁先变不一定，等一会儿再定。
    left: Option<(String, f64)>,
}
impl Softer {
    /// `here` 是现在连着的，`at` 是第几秒。该压了返回 `true`。
    pub fn see(&mut self, now: Spot, here: &HashSet<String>, at: f64) -> bool {
        // 设备刚没，系统还没换好默认的
        if now.id.is_empty() || !here.contains(&now.id) {
            return false;
        }
        if now.own {
            self.left = None;
        } else if let Some(last) = self.last.as_ref().filter(|last| last.own) {
            self.left = Some((last.id.clone(), at));
        }
        self.last = Some(now.clone());
        let Some((from, since)) = &self.left else { return false };
        if at - since > 3.0 {
            self.left = None;
            return false;
        }
        // 有的电脑耳机孔和喇叭是同一台设备，拔了编号不变
        if *from != now.id && here.contains(from) {
            return false;
        }
        self.left = None;
        true
    }
}
/// 压到多少。本来就更小的、关掉这一项的不动。
pub fn softened(now: f32, limit: Option<f32>) -> Option<f32> {
    limit.filter(|limit| *limit >= 0.0 && now > limit + 0.005)
}

// —— 各应用的音量

/// 一个应用想要的样子。`device` 空着就跟着系统。
#[derive(Clone, PartialEq, Debug)]
pub struct Want {
    pub volume: f32,
    pub muted: bool,
    pub device: String,
}
impl Want {
    pub fn read(data: &Value) -> Self {
        Self { volume: data["volume"].as_f64().unwrap_or(1.0).clamp(0.0, 2.0) as f32, muted: data["muted"] == true, device: data["device"].as_str().unwrap_or_default().into() }
    }
    pub fn plain(&self) -> bool {
        self.volume == 1.0 && !self.muted && self.device.is_empty()
    }
}
/// 系统音量合成器里一个应用的样子。
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Level {
    pub volume: f32,
    pub muted: bool,
}
impl Level {
    /// 系统存的小数会差一点点。
    pub fn near(&self, other: &Self) -> bool {
        self.muted == other.muted && (self.volume - other.volume).abs() < 0.01
    }
}
/// 改过的一个：原来什么样，我们改成了什么样。先写进文件再改，被强行结束了下次也还原得回去。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Kept {
    pub was: Level,
    pub set: Level,
}
/// 键是系统给这个应用这份声音起的编号，应用重开也不变。
pub type Journal = BTreeMap<String, Kept>;

/// 该调成多少；做不到的那部分是什么。系统只能往小调，也没有公开的办法让一个应用从别的设备出声。
pub fn mixed(was: &Level, want: &Want) -> (Level, Option<&'static str>) {
    let volume = was.volume * want.volume;
    let missing = if !want.device.is_empty() { Some("unsupported:audio.device") } else if volume > 1.005 { Some("unsupported:audio.louder") } else { None };
    (Level { volume: volume.min(1.0), muted: was.muted || want.muted }, missing)
}

// —— 有多响

/// 真峰值：ITU-R BS.1770 的四倍插值，抓得到两个采样之间冒出来的尖。
#[derive(Default, Clone)]
struct TruePeak {
    past: [f32; 12],
    at: usize,
}
const A: [f32; 12] = [0.001_708_984_4, 0.010_986_328, -0.019_653_32, 0.033_203_125, -0.059_448_242, 0.137_329_1, 0.972_167_97, -0.102_294_92, 0.047_607_42, -0.026_611_328, 0.014_892_578, -0.008_300_781];
const B: [f32; 12] = [-0.029_174_805, 0.029_296_875, -0.051_757_813, 0.089_111_33, -0.166_503_9, 0.465_087_9, 0.779_785_16, -0.200_317_38, 0.101_562_5, -0.058_227_54, 0.033_081_055, -0.018_920_898];
impl TruePeak {
    fn push(&mut self, x: f32) -> f32 {
        self.at = (self.at + 1) % 12;
        self.past[self.at] = x;
        // 后两组是前两组倒过来
        let mut sums = [0f32; 4];
        for n in 0..12 {
            let past = self.past[(self.at + 12 - n) % 12];
            sums[0] += A[n] * past;
            sums[1] += B[n] * past;
            sums[2] += B[11 - n] * past;
            sums[3] += A[11 - n] * past;
        }
        sums.iter().fold(x.abs(), |top, sum| top.max(sum.abs()))
    }
}
/// 分贝，最小 `floor`。
pub fn decibels(x: f32, floor: f64) -> f64 {
    if x > 0.0 { f64::from(20.0 * x.log10()).max(floor) } else { floor }
}
/// 左右两声道的峰值和平均。
#[derive(Default)]
pub struct Meter {
    peaks: [TruePeak; 2],
    top: [f32; 2],
    power: [f32; 2],
    count: usize,
}
impl Meter {
    /// 左右左右排着的。
    pub fn take(&mut self, samples: &[f32]) {
        for pair in samples.chunks_exact(2) {
            for c in 0..2 {
                self.top[c] = self.top[c].max(self.peaks[c].push(pair[c]));
                self.power[c] += pair[c] * pair[c];
            }
        }
        self.count += samples.len() / 2;
    }
    fn read(&mut self) -> Option<([f32; 2], [f32; 2])> {
        let (top, power, count) = (std::mem::take(&mut self.top), std::mem::take(&mut self.power), std::mem::take(&mut self.count));
        (count > 0).then(|| (top, power.map(|sum| sum / count as f32)))
    }
}
/// 上次问到现在有多响：峰值、平均。没有声音来是空的。
/// 一个应用开了几份时一份一个表，响度加在一起，峰值取最高的。
pub fn loudness<'a>(meters: impl Iterator<Item = &'a mut Meter>) -> Option<([f64; 2], [f64; 2])> {
    let all: Vec<_> = meters.filter_map(Meter::read).collect();
    let (top, power) = all.iter().fold(([0f32; 2], [0f32; 2]), |(top, power), (t, p)| ([top[0].max(t[0]), top[1].max(t[1])], [power[0] + p[0], power[1] + p[1]]));
    (!all.is_empty()).then(|| (top.map(|x| decibels(x, -90.0)), power.map(|x| decibels(x.sqrt(), -90.0))))
}

// —— 放出来、念出来

/// 一段 WAV 里的声音。
#[derive(Debug, PartialEq)]
pub struct Wave<'a> {
    /// 1 是整数，3 是小数。
    pub tag: u16,
    pub channels: u16,
    pub rate: u32,
    pub bits: u16,
    pub data: &'a [u8],
}
pub fn wave(file: &[u8]) -> Option<Wave<'_>> {
    let short = |part: &[u8], at: usize| Some(u16::from_le_bytes(part.get(at..at + 2)?.try_into().ok()?));
    let long = |part: &[u8], at: usize| Some(u32::from_le_bytes(part.get(at..at + 4)?.try_into().ok()?));
    if file.get(..4)? != b"RIFF" || file.get(8..12)? != b"WAVE" {
        return None;
    }
    let (mut at, mut about) = (12, None);
    loop {
        let (name, size) = (file.get(at..at + 4)?, long(file, at + 4)? as usize);
        let start = at + 8;
        // 边做边给的，长度可能写得比真的大
        let part = &file[start..start.saturating_add(size).min(file.len())];
        match name {
            b"fmt " => {
                let tag = short(part, 0)?;
                about = Some((if tag == 0xFFFE { short(part, 24)? } else { tag }, short(part, 2)?, long(part, 4)?, short(part, 14)?));
            }
            b"data" => {
                let (tag, channels, rate, bits) = about?;
                let whole = usize::from(channels) * usize::from(bits / 8);
                return (whole > 0 && rate > 0).then(|| Wave { tag, channels, rate, bits, data: &part[..part.len() / whole * whole] });
            }
            _ => {}
        }
        // 单数长的后面垫了一个
        at = start.checked_add(size)?.checked_add(size % 2)?;
    }
}

/// 用哪个声音念。`all` 是装着的声音各是哪种语言，`usual` 是用户在系统里选的那个。没有这种语言的是空的。
pub fn voice(language: &str, all: &[String], usual: Option<usize>) -> Option<usize> {
    let main = |tag: &str| tag.split('-').next().unwrap_or_default().to_lowercase();
    let near: &[&str] = match language {
        "zh-Hans" | "zh" => &["zh-CN", "zh-SG"],
        "zh-Hant" => &["zh-TW", "zh-HK"],
        _ => &[],
    };
    let fits = |tag: &String| if near.is_empty() { tag.eq_ignore_ascii_case(language) || !language.contains('-') && main(tag) == main(language) } else { near.iter().any(|one| tag.eq_ignore_ascii_case(one)) };
    usual.filter(|n| all.get(*n).is_some_and(fits)).or_else(|| all.iter().position(fits)).or_else(|| all.iter().position(|tag| main(tag) == main(language)))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn knows_what_a_device_is() {
        let of = |name: &str, path: &str, form| kind(&bus(name, path), form);
        assert_eq!(of("HDAUDIO", "", 1), "built-in");
        assert_eq!(of("HDAUDIO", "", 9), "display");
        assert_eq!(of("USB", "", 1), "usb");
        assert_eq!(of("BTHHFENUM", "", 5), "bluetooth");
        assert_eq!(of("", "{1}.BTHENUM\\{0000110B}\\7&1", 3), "bluetooth");
        assert_eq!(of("SWD", "{1}.USB\\VID_046D&PID_0A8F", 5), "usb");
        assert_eq!(of("ROOT", "", 1), "other");
        assert_eq!(of("", "", 10), "other");
    }

    #[test]
    fn knows_whether_only_you_hear_it() {
        assert!(in_ears("built-in", "Realtek(R) Audio", 3, false), "电脑上的耳机孔");
        assert!(!in_ears("built-in", "Realtek(R) Audio", 1, true));
        assert!(!in_ears("display", "Headphones Monitor", 9, false));
        assert!(in_ears("bluetooth", "WH-1000XM4", 1, false));
        assert!(!in_ears("bluetooth", "JBL Speaker", 1, false));
        assert!(!in_ears("usb", "USB Audio Device", 1, false));
        assert!(in_ears("usb", "USB Audio Device", 1, true), "带麦克风的多半是耳麦");
        assert!(in_ears("usb", "漫步者耳机", 1, false));
    }

    #[test]
    fn picks_a_microphone_that_keeps_headphones_sounding_good() {
        let all = [("a".to_owned(), "bluetooth"), ("b".to_owned(), "usb"), ("c".to_owned(), "built-in")];
        assert_eq!(usual_mic(&all, "b"), Some("b"));
        assert_eq!(usual_mic(&all, "a"), Some("c"));
        assert_eq!(usual_mic(&all[..2], "a"), Some("a"));
        assert_eq!(usual_mic(&all, ""), None);
        assert!(allowed(&[None, Some("Allow".into())]));
        assert!(!allowed(&[Some("Allow".into()), Some("Deny".into())]));
    }

    #[test]
    fn turns_down_once_when_headphones_go() {
        let here = |ids: &[&str]| ids.iter().map(|id| (*id).to_owned()).collect::<HashSet<_>>();
        let spot = |id: &str, own| Spot { id: id.into(), own };
        let mut one = Softer::default();
        assert!(!one.see(spot("ears", true), &here(&["ears", "box"]), 0.0));
        assert!(!one.see(spot("ears", true), &here(&["box"]), 1.0), "系统还没换好");
        assert!(one.see(spot("box", false), &here(&["box"]), 1.2));
        assert!(!one.see(spot("box", false), &here(&["box"]), 1.3), "只压一次");
        // 自己换到喇叭，耳机还连着
        let mut one = Softer::default();
        one.see(spot("ears", true), &here(&["ears", "box"]), 0.0);
        assert!(!one.see(spot("box", false), &here(&["ears", "box"]), 1.0));
        assert!(one.see(spot("box", false), &here(&["box"]), 2.0), "默认先变，名单后变");
        // 换了很久才拔
        let mut one = Softer::default();
        one.see(spot("ears", true), &here(&["ears", "box"]), 0.0);
        one.see(spot("box", false), &here(&["ears", "box"]), 1.0);
        assert!(!one.see(spot("box", false), &here(&["box"]), 9.0));
        // 同一台设备
        let mut one = Softer::default();
        one.see(spot("jack", true), &here(&["jack"]), 0.0);
        assert!(one.see(spot("jack", false), &here(&["jack"]), 1.0));
        assert_eq!((softened(0.8, Some(0.2)), softened(0.1, Some(0.2)), softened(0.8, None), softened(0.8, Some(-1.0))), (Some(0.2), None, None, None));
    }

    #[test]
    fn mixes_from_what_it_was() {
        let was = Level { volume: 0.5, muted: false };
        let want = |data: Value| Want::read(&data);
        assert!(want(json!({ "volume": 1, "muted": false, "device": "" })).plain());
        assert_eq!(mixed(&was, &want(json!({ "volume": 0.5 }))), (Level { volume: 0.25, muted: false }, None));
        assert_eq!(mixed(&was, &want(json!({ "volume": 2 }))), (Level { volume: 1.0, muted: false }, None));
        assert_eq!(mixed(&Level { volume: 1.0, muted: false }, &want(json!({ "volume": 1.5 }))), (Level { volume: 1.0, muted: false }, Some("unsupported:audio.louder")));
        assert_eq!(mixed(&was, &want(json!({ "volume": 1, "muted": true, "device": "x" }))), (Level { volume: 0.5, muted: true }, Some("unsupported:audio.device")));
        assert!(was.near(&Level { volume: 0.503, muted: false }) && !was.near(&Level { volume: 0.5, muted: true }));
    }

    #[test]
    fn measures_loudness() {
        let mut one = Meter::default();
        assert_eq!(loudness([&mut one].into_iter()), None);
        // 左边满格方波，右边没声音
        one.take(&[1.0, 0.0].repeat(4800));
        let (peak, rms) = loudness([&mut one].into_iter()).unwrap();
        assert!(peak[0] >= 0.0 && rms[0].abs() < 0.01, "{peak:?} {rms:?}");
        assert_eq!((peak[1], rms[1]), (-90.0, -90.0));
        // 四分之一采样率的正弦，采样点都避开了顶：真峰值比采样高
        let mut one = Meter::default();
        let sine: Vec<f32> = (0..4800).flat_map(|n| [(std::f32::consts::FRAC_PI_2 * n as f32 + std::f32::consts::FRAC_PI_4).sin(); 2]).collect();
        one.take(&sine);
        let (peak, rms) = loudness([&mut one].into_iter()).unwrap();
        assert!(peak[0] > -0.6 && peak[0] < 0.6, "{peak:?}");
        assert!((rms[0] + 3.01).abs() < 0.05, "{rms:?}");
        let (mut a, mut b) = (Meter::default(), Meter::default());
        a.take(&[0.5; 960]);
        b.take(&[0.5; 960]);
        assert!((loudness([&mut a, &mut b].into_iter()).unwrap().1[0] + 3.01).abs() < 0.05, "两份一样响的，加起来响 3 分贝");
        assert_eq!(decibels(0.0001, -60.0), -60.0);
    }

    #[test]
    fn reads_a_wave() {
        let chunk = |name: &[u8], body: &[u8]| [name, &(body.len() as u32).to_le_bytes(), body, &vec![0; body.len() % 2]].concat();
        let plain = [&1u16.to_le_bytes()[..], &1u16.to_le_bytes(), &16000u32.to_le_bytes(), &32000u32.to_le_bytes(), &2u16.to_le_bytes(), &16u16.to_le_bytes()].concat();
        let file = |parts: &[Vec<u8>]| [b"RIFF\0\0\0\0WAVE".to_vec(), parts.concat()].concat();
        let made = file(&[chunk(b"LIST", b"odd"), chunk(b"fmt ", &plain), chunk(b"data", &[1, 2, 3, 4, 5])]);
        assert_eq!(wave(&made), Some(Wave { tag: 1, channels: 1, rate: 16000, bits: 16, data: &[1, 2, 3, 4] }));
        // 长度写大了，有多少算多少
        let mut long = file(&[chunk(b"fmt ", &plain), chunk(b"data", &[1, 2])]);
        let at = long.len() - 6;
        long[at..at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
        assert_eq!(wave(&long).unwrap().data, [1, 2]);
        let mut wide = plain.clone();
        wide[0..2].copy_from_slice(&0xFFFEu16.to_le_bytes());
        wide.extend([22, 0, 16, 0, 3, 0, 0, 0, 3, 0]);
        assert_eq!(wave(&file(&[chunk(b"fmt ", &wide), chunk(b"data", &[0, 0])])).unwrap().tag, 3);
        assert_eq!((wave(b"RIFF"), wave(&file(&[chunk(b"data", &[1, 2])])), wave(&file(&[chunk(b"fmt ", &plain)]))), (None, None, None));
    }

    #[test]
    fn picks_a_voice() {
        let all: Vec<String> = ["en-US", "zh-TW", "zh-CN", "en-GB", "ja-JP"].map(Into::into).to_vec();
        assert_eq!(voice("zh-Hans", &all, Some(0)), Some(2));
        assert_eq!(voice("zh-Hant", &all, None), Some(1));
        assert_eq!(voice("en", &all, Some(3)), Some(3), "用户自己选的优先");
        assert_eq!(voice("en", &all, Some(2)), Some(0));
        assert_eq!(voice("en-GB", &all, Some(0)), Some(3));
        assert_eq!(voice("ja", &all, None), Some(4));
        assert_eq!(voice("fr", &all, Some(0)), None);
        assert_eq!(voice("zh-Hans", &all[..2], None), Some(1), "只有繁体的声音也念得了");
    }
}
