//! 量电脑、量网络里只算不碰系统的部分。和 `app/senses` 的 `Gauge.swift`、`Reach.swift`、`Programs.swift` 算得一样。

use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value, json};

/// 开机以来的总数，两次相减才有意思。
#[derive(Clone, Debug, Default)]
pub struct Raw {
    /// 什么时候量的，秒。
    pub at: f64,
    /// 每个核心忙了多久、一共多久。
    pub cores: Vec<(u64, u64)>,
    /// 读、写了多少字节。
    pub disk: (u64, u64),
    /// 收、发了多少字节。
    pub network: (u64, u64),
}
/// 从上次到现在每秒多少。`most` 是隔多久就不算了，例如刚睡醒。
pub fn spent(old: &Raw, new: &Raw, kinds: &HashSet<String>, most: f64) -> Option<Map<String, Value>> {
    let seconds = new.at - old.at;
    if seconds <= 0.2 || seconds >= most {
        return None;
    }
    let speed = |new: u64, old: u64| new.saturating_sub(old) as f64 / seconds;
    let mut out = Map::new();
    if kinds.contains("cpu") {
        let cores: Vec<f64> = if new.cores.len() == old.cores.len() { new.cores.iter().zip(&old.cores).map(|(new, old)| share(*new, *old)).collect() } else { vec![0.0; new.cores.len()] };
        out.insert("cpu".into(), json!({ "all": cores.iter().sum::<f64>() / cores.len().max(1) as f64, "cores": cores }));
    }
    if kinds.contains("disk") {
        out.insert("disk".into(), json!({ "read": speed(new.disk.0, old.disk.0), "write": speed(new.disk.1, old.disk.1) }));
    }
    if kinds.contains("network") {
        out.insert("network".into(), json!({ "down": speed(new.network.0, old.network.0), "up": speed(new.network.1, old.network.1) }));
    }
    Some(out)
}
fn share(new: (u64, u64), old: (u64, u64)) -> f64 {
    let (busy, all) = (new.0.saturating_sub(old.0) as f64, new.1.saturating_sub(old.1) as f64);
    if all > 0.0 { (100.0 * busy / all).clamp(0.0, 100.0) } else { 0.0 }
}

/// 屏幕黑着、锁着只留十秒一次；没人碰、省电时，没开窗口的也别量那么勤。
pub fn paced(every: f64, dark: bool, idle: bool, saving: bool) -> f64 {
    if dark || idle && every >= 2.0 { every.max(10.0) } else if saving && every >= 2.0 { every.max(5.0) } else { every }
}

/// Windows 不说“压力”，只有快没内存时的一声。`low` 是那一声；别的看还剩多少，和答应出去的有没有超过内存加虚拟内存。
/// 虚拟内存会自己变大，所以光是答应得多不算很紧。
pub fn pressure(low: bool, free: u64, all: u64, promised: u64, limit: u64) -> u8 {
    let (free, promised) = (free as f64 / all.max(1) as f64, promised as f64 / limit.max(1) as f64);
    if low || promised >= 0.95 && free < 0.1 { 4 } else if free < 0.1 || promised >= 0.9 { 2 } else { 1 }
}

/// 显卡：一种引擎的各个进程加起来，取最忙的那种，和任务管理器一样。名字像 `pid_12_luid_0x0_0x1_phys_0_eng_3_engtype_3D`。
pub fn busiest_engine(all: &[(String, f64)]) -> Option<f64> {
    let mut sums = HashMap::<&str, f64>::new();
    for (name, use_) in all {
        *sums.entry(name.find("luid_").map_or(name.as_str(), |at| &name[at..])).or_default() += use_;
    }
    sums.into_values().reduce(f64::max).map(|most| most.clamp(0.0, 100.0))
}

/// 一块电池自己报的。没报的是空的。电量是毫瓦时，功率是毫瓦，正的是充进去。
#[derive(Clone, Debug, Default)]
pub struct Pack {
    pub first: Option<u32>,
    pub full: Option<u32>,
    pub now: Option<u32>,
    pub cycles: u32,
    pub rate: Option<i32>,
    /// 十分之一开尔文。
    pub heat: Option<u32>,
    pub charging: bool,
}
fn sum(all: &[Pack], of: impl Fn(&Pack) -> Option<u32>) -> Option<f64> {
    all.iter().map(|one| of(one).map(f64::from)).sum()
}
/// 两块电池的笔记本合成一块说。`left` 是系统估计还能用几秒；充满要多久系统不说，按现在的快慢算。
/// 容量只有毫瓦时，没有标称电压就换不成 mAh，所以不给 `full`、`first`，见 `health`。
pub fn battery(all: &[Pack], level: Option<u8>, plugged: bool, left: Option<u32>) -> Value {
    let charging = all.iter().any(|one| one.charging);
    let watts = all.iter().filter_map(|one| one.rate).map(f64::from).sum::<f64>() / 1000.0;
    let mut out = json!({ "cycles": all.iter().map(|one| one.cycles).max().unwrap_or(0), "watts": watts, "plugged": plugged, "charging": charging });
    if let Some(heat) = all.iter().filter_map(|one| one.heat).max() {
        out["heat"] = json!((f64::from(heat) / 10.0 - 273.15).max(-50.0));
    }
    if let Some(level) = level {
        out["level"] = json!(level);
    }
    let minutes = if charging {
        sum(all, |one| one.full).zip(sum(all, |one| one.now)).filter(|_| watts > 0.5).map(|(full, now)| (full - now).max(0.0) / 1000.0 / watts * 60.0)
    } else { left.filter(|_| !plugged).map(|left| f64::from(left) / 60.0) };
    if let Some(minutes) = minutes.map(f64::round).filter(|minutes| (1.0..6000.0).contains(minutes)) {
        out["left"] = json!(minutes as u32);
    }
    out
}
/// 现在充满是新的时候的百分之几。Windows 不判断要不要换，所以没有 `state`。
pub fn health(all: &[Pack]) -> Value {
    let percent = sum(all, |one| one.full).zip(sum(all, |one| one.first)).filter(|(full, first)| *full > 0.0 && *first > 0.0).map(|(full, first)| (100.0 * full / first).round().min(100.0));
    percent.map_or(json!({}), |percent| json!({ "percent": percent as u32 }))
}

/// 外面通不通。`page` 是网页内容，没打开就是空的；`dns` 是名字没查到；`far` 是绕开网址直接问，有没有回。
pub fn outer(page: Option<&str>, dns: bool, far: bool) -> &'static str {
    match page {
        Some(page) if page.contains("Microsoft Connect Test") => "ok",
        Some(_) => "login",
        None if !far => "down",
        None if dns => "dns",
        None => "web",
    }
}
/// 一块连着的网卡。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Card {
    pub index: u32,
    /// 真的硬件，不是 VPN、虚拟机的。
    pub real: bool,
    pub wifi: bool,
    pub metric: u32,
    pub address: Option<std::net::Ipv4Addr>,
    pub router: Option<std::net::Ipv4Addr>,
}
/// 真正连着外面的那块。开了虚拟机的网桥，地址会挪到虚拟的那块上，这时也只能看它。
pub fn physical(all: &[Card]) -> Option<&Card> {
    all.iter().filter(|one| one.router.is_some()).min_by_key(|one| (!one.real, one.metric, one.index))
}

/// 中间那个。
pub fn middle(mut all: Vec<f64>) -> Option<f64> {
    all.sort_by(f64::total_cmp);
    all.get(all.len() / 2).copied()
}
/// 苹果的测速清单里写的三个网址：小文件、大文件、上传。只认苹果自己的。
pub fn places(config: &Value) -> Option<[String; 3]> {
    let one = |name: &str| config["urls"][name].as_str().filter(|url| url.strip_prefix("https://").and_then(|rest| rest.split('/').next()).is_some_and(|host| host == "mensura.cdn-apple.com" || host.ends_with(".apple.com"))).map(str::to_owned);
    Some([one("small_https_download_url")?, one("large_https_download_url")?, one("https_upload_url")?])
}

/// 一个进程的上一级和什么时候启动的。
pub type Above = HashMap<u32, (u32, u64)>;
/// 从自己往上每一级。编号会重用，所以“上一级”比它还晚启动的不算。
pub fn chain(pid: u32, all: &Above) -> Vec<u32> {
    let (mut out, mut at) = (vec![], pid);
    while let Some((parent, born)) = all.get(&at) {
        out.push(at);
        if out.len() >= 20 || *parent == 0 || out.contains(parent) || all.get(parent).is_none_or(|(_, theirs)| theirs > born) {
            break;
        }
        at = *parent;
    }
    out
}
/// 替哪个应用干活：自己或上面最近的一个有窗口的；没有是 0。`shell` 是资源管理器，什么都由它打开，只算它自己。
pub fn boss(pid: u32, all: &Above, faces: &HashSet<u32>, shell: &HashSet<u32>) -> u32 {
    chain(pid, all).into_iter().find(|one| faces.contains(one) && (*one == pid || !shell.contains(one))).unwrap_or(0)
}

/// 列程序时的一行。
#[derive(Clone, Debug)]
pub struct Busy {
    pub pid: u32,
    pub cpu: f64,
    pub memory: f64,
    pub write: f64,
    pub app: u32,
}
/// 应用的进程全给，别的只给最忙的。
pub fn shown(all: &[Busy]) -> HashSet<u32> {
    let top = |of: fn(&Busy) -> f64, most: usize| {
        let mut all: Vec<_> = all.iter().collect();
        all.sort_by(|a, b| of(b).total_cmp(&of(a)));
        all.into_iter().take(most).filter(|one| of(one) > 0.0).map(|one| one.pid).collect::<Vec<_>>()
    };
    all.iter().filter(|one| one.app > 0).map(|one| one.pid).chain(top(|one| one.cpu, 40)).chain(top(|one| one.memory, 40)).chain(top(|one| one.write, 10)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(all: &[&str]) -> HashSet<String> {
        all.iter().map(|one| (*one).to_owned()).collect()
    }
    #[test]
    fn two_looks_make_a_speed() {
        let old = Raw { at: 10.0, cores: vec![(100, 200), (0, 200)], disk: (1000, 0), network: (5, 5) };
        let new = Raw { at: 12.0, cores: vec![(150, 300), (0, 300)], disk: (3000, 100), network: (1, 25) };
        let all = spent(&old, &new, &kinds(&["cpu", "disk", "network"]), 60.0).unwrap();
        assert_eq!(all["cpu"], json!({ "all": 25.0, "cores": [50.0, 0.0] }));
        assert_eq!(all["disk"], json!({ "read": 1000.0, "write": 50.0 }));
        assert_eq!(all["network"], json!({ "down": 0.0, "up": 10.0 }), "拔掉一块网卡，总数会变小");
        assert_eq!(spent(&old, &new, &kinds(&["disk"]), 60.0).unwrap().len(), 1);
        assert!(spent(&old, &new, &kinds(&["cpu"]), 1.0).is_none() && spent(&new, &new, &kinds(&["cpu"]), 60.0).is_none(), "睡醒以后、隔得太短都不算");
        let more = Raw { cores: vec![(0, 0); 3], ..new };
        assert_eq!(spent(&old, &more, &kinds(&["cpu"]), 60.0).unwrap()["cpu"]["all"], 0.0);
    }

    #[test]
    fn slows_down_when_nobody_looks() {
        assert_eq!([paced(1.0, false, true, true), paced(2.0, false, true, false), paced(1.0, true, false, false), paced(2.0, false, false, true), paced(30.0, true, true, true)], [1.0, 10.0, 10.0, 5.0, 30.0]);
    }

    #[test]
    fn memory_is_tight_only_when_it_is() {
        const G: u64 = 1 << 30;
        assert_eq!(pressure(false, 8 * G, 16 * G, 10 * G, 20 * G), 1);
        assert_eq!(pressure(false, G, 16 * G, 10 * G, 20 * G), 2);
        assert_eq!(pressure(false, 8 * G, 16 * G, 39 * G, 40 * G), 2, "答应得多，可是还空着一半");
        assert_eq!((pressure(false, G, 16 * G, 39 * G, 40 * G), pressure(true, 8 * G, 16 * G, G, 40 * G)), (4, 4));
    }

    #[test]
    fn gpu_is_its_busiest_engine() {
        let one = |pid: u32, engine: &str, use_: f64| (format!("pid_{pid}_luid_0x0_0x1_phys_0_{engine}"), use_);
        assert_eq!(busiest_engine(&[one(1, "eng_0_engtype_3D", 20.0), one(2, "eng_0_engtype_3D", 15.0), one(1, "eng_1_engtype_Copy", 30.0)]), Some(35.0));
        assert_eq!((busiest_engine(&[]), busiest_engine(&[one(1, "eng_0", 130.0)])), (None, Some(100.0)));
    }

    #[test]
    fn two_batteries_are_one() {
        let one = Pack { first: Some(50_000), full: Some(40_000), now: Some(20_000), cycles: 300, rate: Some(-10_000), heat: Some(3032), charging: false };
        let two = Pack { first: Some(30_000), full: Some(30_000), now: Some(30_000), cycles: 12, rate: Some(0), heat: None, charging: false };
        let both = [one.clone(), two.clone()];
        let said = battery(&both, Some(70), false, Some(5400));
        assert_eq!((&said["cycles"], &said["watts"], &said["left"], &said["level"]), (&json!(300), &json!(-10.0), &json!(90), &json!(70)));
        assert!((said["heat"].as_f64().unwrap() - 30.05).abs() < 0.01 && said.get("full").is_none() && said.get("adapter").is_none());
        assert_eq!(health(&both), json!({ "percent": 88 }));
        let filling = Pack { rate: Some(20_000), charging: true, ..one };
        assert_eq!(battery(&[filling], None, true, None)["left"], 60, "还差 20 瓦时，每小时充 20");
        let silent = Pack::default();
        assert_eq!((health(std::slice::from_ref(&silent)), battery(&[silent], None, true, Some(60)).get("left")), (json!({}), None));
    }

    #[test]
    fn says_which_part_is_broken() {
        assert_eq!([outer(Some("Microsoft Connect Test"), false, false), outer(Some("<html>登录"), false, true), outer(None, true, true), outer(None, false, true), outer(None, true, false)], ["ok", "login", "dns", "web", "down"]);
    }

    #[test]
    fn finds_the_card_under_the_vpn() {
        let router = Some("192.168.1.1".parse().unwrap());
        let vpn = Card { index: 9, metric: 1, router, ..Card::default() };
        let cable = Card { index: 3, real: true, metric: 25, router, ..Card::default() };
        let wifi = Card { index: 4, real: true, wifi: true, metric: 35, router, ..Card::default() };
        let idle = Card { index: 1, real: true, metric: 5, ..Card::default() };
        assert_eq!(physical(&[vpn.clone(), wifi, idle.clone(), cable.clone()]), Some(&cable));
        assert_eq!((physical(&[idle.clone(), vpn.clone()]), physical(&[idle])), (Some(&vpn), None));
    }

    #[test]
    fn only_goes_to_apple_to_test() {
        let urls = |host: &str| json!({ "urls": { "small_https_download_url": format!("https://{host}/s"), "large_https_download_url": format!("https://{host}/l"), "https_upload_url": format!("https://{host}/u") } });
        assert_eq!(places(&urls("mensura.cdn-apple.com")).unwrap()[2], "https://mensura.cdn-apple.com/u");
        for bad in ["evil.com", "apple.com.evil.com", "notapple.com", "mensura.cdn-apple.com@evil.com", "mensura.cdn-apple.com:1"] {
            assert_eq!(places(&urls(bad)), None, "{bad}");
        }
        assert_eq!(places(&json!({})), None);
        assert_eq!(middle(vec![9.0, 1.0, 5.0]), Some(5.0));
        assert_eq!(middle(vec![]), None);
    }

    #[test]
    fn knows_who_works_for_whom() {
        // 资源管理器开了浏览器和终端，终端里跑着 node；7 的上一级早没了，编号给了后来的
        let all: Above = [(1, (0, 0)), (2, (1, 10)), (3, (2, 20)), (4, (1, 10)), (5, (4, 11)), (6, (5, 12)), (7, (6, 5)), (8, (1, 30))].into();
        let (faces, shell) = ([1, 2, 4].into(), [1].into());
        assert_eq!([1, 2, 3, 4, 6, 7, 8].map(|pid| boss(pid, &all, &faces, &shell)), [1, 2, 2, 4, 4, 0, 0]);
        assert_eq!(chain(6, &all), [6, 5, 4, 1]);
        let round: Above = [(1, (2, 0)), (2, (1, 0))].into();
        assert_eq!(chain(1, &round), [1, 2]);
    }

    #[test]
    fn lists_apps_whole_and_the_rest_by_how_busy() {
        let mut all: Vec<Busy> = (1..=200).map(|pid| Busy { pid, cpu: f64::from(pid), memory: 0.0, write: 0.0, app: 0 }).collect();
        (all[0].app, all[1].memory, all[2].write) = (1, 5.0, 1.0);
        let some = shown(&all);
        assert!([1, 2, 3, 200, 161].iter().all(|pid| some.contains(pid)) && !some.contains(&160) && some.len() == 43);
    }
}
