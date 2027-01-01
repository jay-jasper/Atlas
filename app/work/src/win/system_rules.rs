//! `system.*` 里只算不碰系统的部分，在哪个系统上都能测。

use serde_json::{Value, json};

/// 电池。没有电池、系统说不知道的是空的。Windows 不说还要多久充满，所以没有 `minutesToFull`。
pub fn battery(plugged: u8, flag: u8, percent: u8, seconds: u32) -> Value {
    if flag == 255 || flag & 128 != 0 || percent > 100 {
        return Value::Null;
    }
    let mut out = json!({ "percent": percent, "plugged": plugged == 1, "charging": flag & 8 != 0 });
    // 插着电、还没算好时是 -1
    if plugged != 1 && seconds != u32::MAX && seconds >= 60 {
        out["minutesLeft"] = json!(seconds / 60);
    }
    out
}

// MARK: 代理

/// 一种协议走哪：地址和端口。
pub type Way = Option<(String, u16)>;
fn way(text: &str) -> Way {
    let text = text.split_once("://").map_or(text, |(_, rest)| rest).trim_end_matches('/');
    // 只有 `[::1]:80` 这样的才看最后一个冒号，光写 `::1` 的没有端口
    let split = text.rsplit_once(':').filter(|(host, _)| !host.contains(':') || host.ends_with(']'));
    let (host, port) = match split {
        Some((host, port)) => (host, port.parse().ok()?),
        None => (text, 80),
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    (!host.is_empty()).then(|| (host.to_owned(), port))
}
/// 系统存的 `ProxyServer`：`host:port` 是网页全走它，`http=…;https=…;socks=…` 是分开写的。返回 http、https、socks。
pub fn ways(server: &str) -> [Way; 3] {
    let mut out = [None, None, None];
    let all: Vec<&str> = server.split([';', ' ']).map(str::trim).filter(|one| !one.is_empty()).collect();
    if let Some(one) = all.iter().find(|one| !one.contains('=')) {
        (out[0], out[1]) = (way(one), way(one));
    }
    for (name, one) in all.iter().filter_map(|one| one.split_once('=')) {
        if let Some(n) = ["http", "https", "socks"].iter().position(|known| name.trim().eq_ignore_ascii_case(known)) {
            out[n] = way(one.trim());
        }
    }
    out
}
/// 反过来写。只有网页代理时用最简单的写法，有的软件只认得这种。
pub fn server(host: &str, http: u16, socks: u16) -> String {
    let host = if host.contains(':') && !host.starts_with('[') { format!("[{host}]") } else { host.to_owned() };
    match (http, socks) {
        (0, 0) => String::new(),
        (http, 0) => format!("{host}:{http}"),
        (0, socks) => format!("socks={host}:{socks}"),
        (http, socks) => format!("http={host}:{http};https={host}:{http};socks={host}:{socks}"),
    }
}
/// 地址里不能有会被当成分隔的字。
pub fn good_host(host: &str) -> bool {
    !host.is_empty() && !host.starts_with('-') && !host.contains(|c: char| c.is_whitespace() || ";=/\\\"".contains(c))
}
/// 例外名单换成 Windows 的写法。它只认星号，`169.254/16` 这种要换成 `169.254.*`。
pub fn bypass(all: &[String]) -> String {
    let mut out: Vec<String> = vec![];
    for one in all.iter().map(|one| one.trim()).filter(|one| !one.is_empty() && !one.starts_with('-') && !one.contains(';')) {
        for one in spread(one).unwrap_or_else(|| vec![if one.starts_with('.') { format!("*{one}") } else { one.to_owned() }]) {
            if !out.contains(&one) {
                out.push(one);
            }
        }
    }
    out.join(";")
}
/// `10.0.0.0/8` 这样的一段地址。不是这种写法就是空的。
fn spread(text: &str) -> Option<Vec<String>> {
    let (from, bits) = text.split_once('/')?;
    let bits: usize = bits.parse().ok().filter(|bits| *bits <= 32)?;
    let mut parts: Vec<u8> = from.split('.').map(|part| part.parse().ok()).collect::<Option<_>>()?;
    if parts.len() > 4 {
        return None;
    }
    parts.resize(4, 0);
    let (whole, rest) = (bits / 8, bits % 8);
    let head: String = parts[..whole].iter().map(|part| format!("{part}.")).collect();
    if whole == 4 {
        return Some(vec![head.trim_end_matches('.').to_owned()]);
    }
    if rest == 0 {
        return Some(vec![format!("{head}*")]);
    }
    let many = 1u16 << (8 - rest);
    let first = u16::from(parts[whole]) / many * many;
    let tail = if whole < 3 { ".*" } else { "" };
    Some((first..first + many).map(|n| format!("{head}{n}{tail}")).collect())
}
pub fn skips(text: &str) -> Vec<String> {
    text.split([';', ' ', '\n', '\r', '\t']).filter(|one| !one.is_empty()).map(str::to_owned).collect()
}

// MARK: 显示器

/// 显示器自己报的厂家、型号、编号。换一个接口插也不变，系统给的位置会变。
pub fn screen_key(edid: &[u8]) -> Option<String> {
    if edid.len() < 128 || edid[..8] != [0, 255, 255, 255, 255, 255, 255, 0] {
        return None;
    }
    let maker = u16::from_be_bytes([edid[8], edid[9]]);
    let letter = |by: u16| char::from(b'@' + (maker >> by & 31) as u8);
    let (model, number) = (u16::from_le_bytes([edid[10], edid[11]]), u32::from_le_bytes([edid[12], edid[13], edid[14], edid[15]]));
    let mut key = format!("{}{}{}-{model:04X}-{number:08X}", letter(10), letter(5), letter(0));
    // 有的编号写在后面的文字里
    for part in edid[54..126].chunks(18).filter(|part| part[..4] == [0, 0, 0, 255]) {
        let text: String = part[5..].iter().take_while(|c| **c != 10).filter(|c| c.is_ascii_alphanumeric()).map(|c| char::from(*c)).collect();
        if !text.is_empty() {
            key = format!("{key}-{text}");
        }
    }
    Some(key)
}
/// 两块一模一样、又不报编号的，按先后分开。
pub fn distinct(keys: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for key in keys {
        let again = out.iter().filter(|one| **one == key || one.starts_with(&format!("{key}#"))).count();
        out.push(if again == 0 { key } else { format!("{key}#{}", again + 1) });
    }
    out
}
/// 窗口盖满了整块屏。`framed` 是有标题栏的：任务栏自动隐藏时，最大化的窗口也这么大。
pub fn fills(window: [i32; 4], screen: [i32; 4], framed: bool) -> bool {
    !framed && window[0] <= screen[0] && window[1] <= screen[1] && window[2] >= screen[2] && window[3] >= screen[3]
}
/// “聚焦”每天自己换的墙纸，换掉就回不去。
pub fn changing(path: &str) -> bool {
    let path = path.to_lowercase();
    ["\\contentdeliverymanager", "\\irisservice\\"].iter().any(|part| path.contains(part))
}

// MARK: 磁盘

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Drive {
    Removable,
    Fixed,
    Disc,
}
/// 怎么推出。
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum How {
    /// 整个设备一起断开，U 盘、移动硬盘。
    Device,
    /// 只推出里面的卡、光盘。
    Media,
}
/// 不能推出的是空的。`bus` 是系统的 `STORAGE_BUS_TYPE`；`system` 是装着 Windows 的那块。
pub fn ejects(drive: Drive, bus: i32, system: bool) -> Option<How> {
    const FIREWIRE: i32 = 4;
    const USB: i32 = 7;
    const SD: i32 = 12;
    const MMC: i32 = 13;
    match drive {
        _ if system => None,
        Drive::Disc => Some(How::Media),
        Drive::Removable => Some(if bus == SD || bus == MMC { How::Media } else { How::Device }),
        Drive::Fixed => (bus == USB || bus == FIREWIRE).then_some(How::Device),
    }
}
/// 系统为什么不让推出，`PNP_VETO_TYPE`。
pub fn veto(kind: i32, zh: bool) -> &'static str {
    let (cn, en) = match kind {
        2 | 5 | 6 => ("其中有文件正在使用", "Files on it are still open"),
        3 => ("有应用阻止推出", "An app refused"),
        4 => ("有后台服务阻止推出", "A background service refused"),
        7 | 1 | 11 => ("驱动程序阻止推出", "Its driver refused"),
        12 => ("需要管理员才能推出", "Only an administrator can eject it"),
        _ => ("系统未说明原因", "No reason was given"),
    };
    if zh { cn } else { en }
}
/// 系统日志里“谁拦住了推出”那一条（Kernel-PnP 225）：进程号和程序名。
pub fn blocker(xml: &str) -> Option<(u32, String)> {
    let page = roxmltree::Document::parse(xml).ok()?;
    let read = |name: &str| page.descendants().find(|one| one.tag_name().name() == "Data" && one.attribute("Name") == Some(name)).and_then(|one| one.text()).map(str::trim);
    let pid = read("ProcessId")?.parse().ok()?;
    let name = read("ProcessName").unwrap_or_default();
    Some((pid, name.rsplit('\\').next().unwrap_or_default().to_owned()))
}

// MARK: 应用

/// 不是商店应用的编号，和 `atlas-native` 的 `ax::program` 一样。
pub fn exe_id(path: &str) -> String {
    path.rsplit('\\').next().unwrap_or_default().to_lowercase()
}
/// 系统记“谁用过麦克风”时，把程序位置里的斜线换成了 `#`。
pub fn consent_key(path: &str) -> String {
    path.replace('\\', "#").to_lowercase()
}
/// 开始过、没有结束，就是正在用。
pub fn in_use(start: Option<u64>, stop: Option<u64>) -> bool {
    start.is_some_and(|at| at != 0) && stop == Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_the_battery_says() {
        assert_eq!(battery(0, 1, 63, 7260), json!({ "percent": 63, "plugged": false, "charging": false, "minutesLeft": 121 }));
        assert_eq!(battery(1, 8, 40, u32::MAX), json!({ "percent": 40, "plugged": true, "charging": true }));
        assert_eq!(battery(0, 0, 90, u32::MAX), json!({ "percent": 90, "plugged": false, "charging": false }), "刚拔掉，还没算好");
        for (flag, percent) in [(128, 255), (255, 255), (1, 255)] {
            assert_eq!(battery(1, flag, percent, 0), Value::Null, "没有电池、不知道");
        }
    }

    #[test]
    fn reads_and_writes_the_proxy_the_windows_way() {
        let at = |host: &str, port| Some((host.to_owned(), port));
        assert_eq!(ways("127.0.0.1:7890"), [at("127.0.0.1", 7890), at("127.0.0.1", 7890), None], "不分协议的不管 SOCKS");
        assert_eq!(ways("http=a:1;https=b:2;ftp=c:3;socks=d:4"), [at("a", 1), at("b", 2), at("d", 4)]);
        assert_eq!(ways("HTTP=http://a:1/"), [at("a", 1), None, None]);
        assert_eq!(ways("proxy"), [at("proxy", 80), at("proxy", 80), None]);
        assert_eq!(ways("[::1]:8080")[0], at("::1", 8080));
        assert_eq!(ways("::1")[0], at("::1", 80));
        assert_eq!(ways(""), [None, None, None]);
        assert_eq!(ways("a:99999"), [None, None, None]);
        assert_eq!((server("h", 1, 0), server("h", 0, 2)), ("h:1".into(), "socks=h:2".into()));
        for (host, http, socks) in [("h", 1, 0), ("h", 0, 2), ("h", 1, 2), ("::1", 1, 2)] {
            let some = |port: u16| (port > 0).then(|| (host.to_owned(), port));
            assert_eq!(ways(&server(host, http, socks)), [some(http), some(http), some(socks)], "写下去再读回来一样");
        }
        assert!(good_host("127.0.0.1") && good_host("::1") && good_host("proxy.lan"));
        for bad in ["", "-x", "a b", "a;b", "a=b", "http://a"] {
            assert!(!good_host(bad), "{bad}");
        }
    }

    #[test]
    fn writes_the_exceptions_with_stars() {
        let of = |all: &[&str]| bypass(&all.iter().map(|one| (*one).to_owned()).collect::<Vec<_>>());
        assert_eq!(of(&["localhost", "127.0.0.1", "*.local", "169.254/16", "192.168.0.0/16", "10.0.0.0/8"]), "localhost;127.0.0.1;*.local;169.254.*;192.168.*;10.*");
        assert_eq!(of(&["172.16.0.0/14", "1.2.3.4/32", "1.2.3.6/31"]), "172.16.*;172.17.*;172.18.*;172.19.*;1.2.3.4;1.2.3.6;1.2.3.7");
        assert_eq!(of(&[".corp", "<local>", " ", "-x", "a;b", "a", "a", "x/y", "1.2.3.4/33"]), "*.corp;<local>;a;x/y;1.2.3.4/33");
        assert_eq!(skips("a; b;;<local>"), ["a", "b", "<local>"]);
        assert!(skips("").is_empty());
    }

    #[test]
    fn knows_a_display_by_what_it_says_about_itself() {
        let mut edid = vec![0u8; 128];
        edid[..8].copy_from_slice(&[0, 255, 255, 255, 255, 255, 255, 0]);
        edid[8..16].copy_from_slice(&[0x10, 0xac, 0xa9, 0x40, 0x4c, 0x01, 0x02, 0x00]);
        assert_eq!(screen_key(&edid).as_deref(), Some("DEL-40A9-0002014C"));
        edid[72..77].copy_from_slice(&[0, 0, 0, 255, 0]);
        edid[77..85].copy_from_slice(b"AB 12\n  ");
        assert_eq!(screen_key(&edid).as_deref(), Some("DEL-40A9-0002014C-AB12"));
        assert_eq!((screen_key(&edid[..100]), screen_key(&[1; 128])), (None, None));
        assert_eq!(distinct(["a", "b", "a", "a"].map(str::to_owned).to_vec()), ["a", "b", "a#2", "a#3"]);
    }

    #[test]
    fn full_screen_means_the_whole_screen_and_no_title_bar() {
        let left = [-1920, 0, 0, 1080];
        assert!(fills(left, left, false), "左边那块屏的坐标是负的");
        assert!(!fills([-1920, 0, 0, 1040], left, false), "任务栏露着");
        assert!(!fills([-1928, -8, 8, 1088], left, true), "只是最大化");
        assert!(changing(r"C:\Users\a\AppData\Local\Packages\X\LocalCache\Microsoft\IrisService\1\a.jpg") && !changing(r"C:\Users\a\Pictures\a.jpg"));
    }

    #[test]
    fn ejects_only_what_can_be_unplugged() {
        assert_eq!(ejects(Drive::Removable, 7, false), Some(How::Device), "U 盘");
        assert_eq!(ejects(Drive::Fixed, 7, false), Some(How::Device), "移动硬盘");
        assert_eq!(ejects(Drive::Removable, 12, false), Some(How::Media), "SD 卡");
        assert_eq!(ejects(Drive::Disc, 3, false), Some(How::Media));
        assert_eq!(ejects(Drive::Fixed, 17, false), None, "里面的硬盘");
        assert_eq!(ejects(Drive::Fixed, 13, false), None, "焊在主板上的");
        assert_eq!(ejects(Drive::Fixed, 7, true), None, "从 U 盘启动的，不能推自己");
        assert_ne!(veto(5, true), veto(5, false));
        assert_eq!(veto(99, false), "No reason was given");
    }

    #[test]
    fn finds_who_blocked_it_in_the_log() {
        let xml = r"<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'><System><EventID>225</EventID></System><EventData><Data Name='ProcessId'>4312</Data><Data Name='ProcessNameLength'>51</Data><Data Name='ProcessName'>\Device\HarddiskVolume3\Program Files\VLC\vlc.exe</Data></EventData></Event>";
        assert_eq!(blocker(xml), Some((4312, "vlc.exe".into())));
        assert_eq!(blocker("<Event><EventData/></Event>"), None);
        assert_eq!(blocker("不是 XML"), None);
    }

    #[test]
    fn names_programs_the_way_atlas_does() {
        assert_eq!(exe_id(r"C:\Program Files\Microsoft Office\OUTLOOK.EXE"), "outlook.exe");
        assert_eq!(consent_key(r"C:\Program Files\Zoom\Zoom.exe"), "c:#program files#zoom#zoom.exe");
        assert!(in_use(Some(1), Some(0)));
        for (start, stop) in [(Some(1), Some(2)), (Some(0), Some(0)), (None, Some(0)), (Some(1), None)] {
            assert!(!in_use(start, stop));
        }
    }
}
