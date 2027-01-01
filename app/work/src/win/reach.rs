//! 网络好不好：信号、到路由器、到外面，各量一次；测速；一个应用连着哪些地址；一个端口通不通。
//! 不读 Wi-Fi 的名字（Windows 11 24H2 起要定位权限），地址只在 `net.hosts` 里说。
//! 每个应用用了多少网（`net.onUsage`）做不了：按连接数字节的两种办法（ETW、`SetPerTcpConnectionEStats`）都要管理员，进程自己的读写数里混着别的，不准。

use std::{
    collections::HashMap,
    io::Read,
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, ToSocketAddrs},
    sync::{Arc, atomic::{AtomicBool, AtomicU64, Ordering}, mpsc::{RecvTimeoutError, channel}},
    thread::{self, sleep},
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use tool::net::reqwest::{blocking::{Body, Client}, redirect::Policy};
use windows::{
    Networking::Connectivity::{NetworkCostType, NetworkInformation},
    Win32::{
        Foundation::HANDLE,
        NetworkManagement::{
            IpHelper::*,
            Ndis::IfOperStatusUp,
            WiFi::*,
        },
        Networking::WinSock::{AF_INET, AF_INET6, GetNameInfoW, IN6_ADDR, IN6_ADDR_0, NI_NAMEREQD, SOCKADDR, SOCKADDR_IN, SOCKADDR_IN6, WSADATA, WSAStartup, socklen_t},
    },
    core::GUID,
};

use super::{
    Job,
    monitor_rules::{self, Card},
    once,
    programs::{self, Family, trouble},
    stays,
    who::{self, Com},
};
use crate::{Done, Work};

/// 另开一条线去问，问的时候也听得见“不要了”。不要了、问的那条崩了是空的；那条自己会做完。
fn aside<T: Send + 'static>(work: &Work, ask: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (say, heard) = channel();
    thread::spawn(move || _ = say.send(ask()));
    loop {
        match heard.recv_timeout(Duration::from_millis(50)) {
            Ok(found) => return Some(found),
            Err(RecvTimeoutError::Timeout) if !work.stopped() => {}
            _ => return None,
        }
    }
}

// ---- 网卡 ----

/// 系统的网卡表。每块是不是真的硬件、收发了多少字节。
fn rows() -> Vec<(u32, bool, u64, u64)> {
    let mut table = std::ptr::null_mut();
    // SAFETY: 成功才有表，个数是它自己写的，读完就放
    unsafe {
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return vec![];
        }
        let all = std::slice::from_raw_parts((&raw const (*table).Table).cast::<MIB_IF_ROW2>(), (*table).NumEntries as usize);
        // 第一位是真的硬件，第二位是夹在中间的过滤层，数字和硬件的重复
        let found = all.iter().map(|one| (one.InterfaceIndex, one.InterfaceAndOperStatusFlags._bitfield & 0b11 == 0b01, one.InOctets, one.OutOctets)).collect();
        FreeMibTable(table.cast());
        found
    }
}
/// 开机以来一共收、发了多少。只算真的网卡；VPN 的流量也从这里走，再加就重了。
pub fn traffic() -> (u64, u64) {
    rows().iter().filter(|(_, real, ..)| *real).fold((0, 0), |all, (.., down, up)| (all.0.wrapping_add(*down), all.1.wrapping_add(*up)))
}
/// 连着的网卡，和它在无线那边的编号。
fn cards() -> Vec<(Card, GUID)> {
    let real: HashMap<u32, bool> = rows().into_iter().map(|(index, real, ..)| (index, real)).collect();
    let mut size = 32 * 1024u32;
    let mut buffer = vec![];
    for _ in 0..4 {
        buffer = vec![0u64; size as usize / 8 + 1];
        // SAFETY: 大小照实给，不够时系统说要多大
        let code = unsafe { GetAdaptersAddresses(u32::from(AF_INET.0), GAA_FLAG_INCLUDE_GATEWAYS | GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER, None, Some(buffer.as_mut_ptr().cast()), &mut size) };
        match code {
            0 => break,
            111 => buffer.clear(), // 又多了几块，照新的大小再问
            _ => return vec![],
        }
    }
    let mut at = if buffer.is_empty() { std::ptr::null() } else { buffer.as_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>() };
    let v4 = |place: *const SOCKADDR| {
        // SAFETY: 只问了 IPv4，看过种类才按它读
        (!place.is_null() && unsafe { (*place).sa_family } == AF_INET).then(|| Ipv4Addr::from(u32::from_be(unsafe { (*place.cast::<SOCKADDR_IN>()).sin_addr.S_un.S_addr })))
    };
    let mut all = vec![];
    while !at.is_null() {
        // SAFETY: 链上每一个都在 `buffer` 里
        unsafe {
            let one = &*at;
            // 24 是电脑自己，131 是隧道
            if one.OperStatus == IfOperStatusUp && ![24, 131].contains(&one.IfType) {
                let index = one.Anonymous1.Anonymous.IfIndex;
                let mut guid = GUID::zeroed();
                _ = ConvertInterfaceLuidToGuid(&one.Luid, &mut guid);
                let address = (!one.FirstUnicastAddress.is_null()).then(|| v4((*one.FirstUnicastAddress).Address.lpSockaddr)).flatten();
                let router = (!one.FirstGatewayAddress.is_null()).then(|| v4((*one.FirstGatewayAddress).Address.lpSockaddr)).flatten().filter(|ip| !ip.is_unspecified());
                all.push((Card { index, real: real.get(&index) == Some(&true), wifi: one.IfType == 71, metric: one.Ipv4Metric, address, router }, guid));
            }
            at = one.Next;
        }
    }
    all
}
fn card() -> Option<(Card, GUID)> {
    let all = cards();
    let one = monitor_rules::physical(&all.iter().map(|(card, _)| card.clone()).collect::<Vec<_>>())?.clone();
    all.into_iter().find(|(card, _)| *card == one)
}
/// 这台电脑在自己家网络里的地址。
pub fn address() -> Option<String> {
    let all = cards();
    let near = |ip: &Ipv4Addr| !ip.is_link_local() && !ip.is_loopback();
    card().and_then(|(card, _)| card.address).filter(near).or_else(|| all.into_iter().filter(|(card, _)| card.real).find_map(|(card, _)| card.address.filter(near))).map(|ip| ip.to_string())
}

/// 和管无线的服务说话。没有无线网卡的电脑上它可能没开。
struct Wifi(HANDLE);
impl Wifi {
    fn new() -> Option<Self> {
        let (mut version, mut line) = (0, HANDLE::default());
        // SAFETY: 成功才有，关在 `drop` 里
        (unsafe { WlanOpenHandle(2, None, &mut version, &mut line) } == 0).then_some(Self(line))
    }
    fn ask<T: Copy>(&self, card: &GUID, what: WLAN_INTF_OPCODE) -> Option<T> {
        let (mut size, mut data) = (0, std::ptr::null_mut());
        // SAFETY: 大小够才读，读完就放
        unsafe {
            if WlanQueryInterface(self.0, card, what, None, &mut size, &mut data, None) != 0 || data.is_null() {
                return None;
            }
            let found = (size as usize >= size_of::<T>()).then(|| data.cast::<T>().read_unaligned());
            WlanFreeMemory(data);
            found
        }
    }
    /// 有一块开着就算开着。
    fn on(&self) -> bool {
        let mut list = std::ptr::null_mut();
        // SAFETY: 成功才有，个数是它自己写的，读完就放
        let all: Vec<GUID> = unsafe {
            if WlanEnumInterfaces(self.0, None, &mut list) != 0 || list.is_null() {
                return false;
            }
            let all = std::slice::from_raw_parts((&raw const (*list).InterfaceInfo).cast::<WLAN_INTERFACE_INFO>(), (*list).dwNumberOfItems as usize).iter().map(|one| one.InterfaceGuid).collect();
            WlanFreeMemory(list.cast());
            all
        };
        all.iter().filter_map(|card| self.ask::<WLAN_RADIO_STATE>(card, wlan_intf_opcode_radio_state)).any(|state| state.PhyRadioState.iter().take(state.dwNumberOfPhys as usize).any(|one| one.dot11SoftwareRadioState == dot11_radio_state_on && one.dot11HardwareRadioState == dot11_radio_state_on))
    }
}
impl Drop for Wifi {
    fn drop(&mut self) {
        // SAFETY: 只关这一次
        unsafe { WlanCloseHandle(self.0, None) };
    }
}

// ---- 好不好 ----

/// 微软自己看“要不要登录”用的就是这一页，几十个字。
const PAGE: &str = "http://www.msftconnecttest.com/connecttest.txt";
/// 网页打不开时才真的问它一声。
const FARAWAY: Ipv4Addr = Ipv4Addr::new(1, 1, 1, 1);

/// 发一个包，等它回来，多少毫秒。`hops` 是最多走几步；半路的路由器说“到我这里就过期了”也算回了。
fn ping(from: Option<Ipv4Addr>, to: Ipv4Addr, hops: u8, milliseconds: u32) -> Option<f64> {
    let whole = |ip: Ipv4Addr| u32::from_ne_bytes(ip.octets());
    let (how, words, mut answer) = (IP_OPTION_INFORMATION { Ttl: hops, ..Default::default() }, [0x41u8; 24], [0u64; 32]);
    // SAFETY: 大小照实给，至少收到一个回信才读；从真的网卡发，不进 VPN
    unsafe {
        let line = IcmpCreateFile().ok()?;
        let began = Instant::now();
        let count = IcmpSendEcho2Ex(line, None, None, None, from.map_or(0, whole), whole(to), words.as_ptr().cast(), words.len() as u16, Some(&how), answer.as_mut_ptr().cast(), size_of_val(&answer) as u32, milliseconds);
        let took = began.elapsed().as_secs_f64() * 1000.0;
        _ = IcmpCloseHandle(line);
        let said = answer.as_ptr().cast::<ICMP_ECHO_REPLY>().read_unaligned();
        // 0 是到了，11013 是路上过期了
        (count > 0 && [0, 11013].contains(&said.Status)).then_some(took)
    }
}
/// 直接问路由器；有的不理，就发给外面、只准走一步，看它回不回。
fn near(card: &Card) -> Option<f64> {
    ping(card.address, card.router?, 64, 700).or_else(|| ping(card.address, FARAWAY, 1, 700))
}
/// 打开那一页：写了什么、是不是名字没查到、多少毫秒。
fn page(web: &Client) -> (Option<String>, bool, f64) {
    let began = Instant::now();
    match web.get(PAGE).header("cache-control", "no-cache").send() {
        Ok(answer) => {
            let took = began.elapsed().as_secs_f64() * 1000.0;
            let mut text = vec![];
            _ = answer.take(4000).read_to_end(&mut text);
            (Some(String::from_utf8_lossy(&text).into_owned()), false, took)
        }
        Err(error) => {
            let (mut next, mut dns): (Option<&dyn std::error::Error>, _) = (Some(&error), false);
            while let Some(one) = next {
                dns |= one.to_string().contains("dns error");
                next = one.source();
            }
            (None, dns, 0.0)
        }
    }
}
/// 手机热点这类按流量算的。
fn costly() -> bool {
    let _com = Com::new();
    NetworkInformation::GetInternetConnectionProfile().and_then(|one| one.GetConnectionCost()).and_then(|cost| cost.NetworkCostType()).is_ok_and(|kind| kind == NetworkCostType::Fixed || kind == NetworkCostType::Variable)
}
fn look(web: &Client, first: bool) -> Value {
    let wifi = Wifi::new();
    let Some((card, guid)) = card() else { return json!({ "up": false, "radio": wifi.is_some_and(|wifi| wifi.on()) }) };
    let mut out = json!({ "up": true, "costly": costly(), "wifi": card.wifi });
    if card.wifi && let Some(signal) = wifi.and_then(|wifi| wifi.ask::<i32>(&guid, wlan_intf_opcode_rssi)).filter(|signal| (-120..0).contains(signal)) {
        out["signal"] = json!(signal);
    }
    if let Some(near) = near(&card) {
        out["router"] = json!(near);
    }
    // 头一次要先连上，那段时间不算进去；以后用的是同一条连接
    if first {
        page(web);
    }
    let (text, dns, took) = page(web);
    let how = monitor_rules::outer(text.as_deref(), dns, text.is_none() && ping(card.address, FARAWAY, 64, 1500).is_some());
    out["outer"] = json!(how);
    if how == "ok" {
        out["delay"] = json!(took);
    }
    out
}
fn client(seconds: u64) -> Option<Client> {
    tool::net::ready();
    // 跳转是登录页的事，不跟
    Client::builder().redirect(Policy::none()).connect_timeout(Duration::from_secs(4)).timeout(Duration::from_secs(seconds)).build().ok()
}
/// 一边量一边说，隔四秒一次。
fn check(_: &Value, work: &Work) -> Done {
    let web = client(4).ok_or_else(|| trouble("failed:connect"))?;
    let mut first = true;
    while !work.stopped() {
        let (mine, now) = (web.clone(), first);
        match aside(work, move || look(&mine, now)) {
            Some(found) => work.say(found),
            None if work.stopped() => break,
            None => return Err(trouble("failed:broken")),
        }
        first = false;
        for _ in 0..40 {
            if work.stopped() {
                break;
            }
            sleep(Duration::from_millis(100));
        }
    }
    Ok(Value::Null)
}

// ---- 测速 ----

/// Windows 没有自带的测速。用苹果给自己系统测速的那几个文件，和 Mac 上连的是同一批服务器，两边测出来能比。
const PLACES: &str = "https://mensura.cdn-apple.com/api/v1/gm/config";
/// 几条连接一起，上下各测多久，前面多久还在加速不算。
const LINES: usize = 4;
const LONG: Duration = Duration::from_millis(5500);
const RAMP: Duration = Duration::from_millis(1500);

/// 往上传的，传到说停为止。内容乱一点，免得路上被压小。
struct Feed {
    noise: Arc<Vec<u8>>,
    count: Arc<AtomicU64>,
    stop: Arc<AtomicBool>,
}
impl Read for Feed {
    fn read(&mut self, to: &mut [u8]) -> std::io::Result<usize> {
        if self.stop.load(Ordering::Relaxed) {
            return Ok(0);
        }
        let size = to.len().min(self.noise.len());
        to[..size].copy_from_slice(&self.noise[..size]);
        self.count.fetch_add(size as u64, Ordering::Relaxed);
        Ok(size)
    }
}
/// 几条线一起做，返回每秒多少比特、一共多少字节。
fn rush(quit: &Arc<AtomicBool>, one: impl Fn(Client, Arc<AtomicU64>, Arc<AtomicBool>) + Clone + Send + 'static) -> (f64, u64) {
    let (count, stop) = (Arc::new(AtomicU64::new(0)), Arc::new(AtomicBool::new(false)));
    for _ in 0..LINES {
        let (one, count, stop) = (one.clone(), count.clone(), stop.clone());
        // 各用各的，才真的是几条连接
        thread::spawn(move || while !stop.load(Ordering::Relaxed) {
            let Some(web) = client(20) else { return };
            one(web, count.clone(), stop.clone());
            sleep(Duration::from_millis(50)); // 对方一直不让，别空转
        });
    }
    let began = Instant::now();
    let mut early = None;
    while began.elapsed() < LONG && !quit.load(Ordering::Relaxed) {
        if early.is_none() && began.elapsed() >= RAMP {
            early = Some((began.elapsed(), count.load(Ordering::Relaxed)));
        }
        sleep(Duration::from_millis(20));
    }
    let (took, all) = (began.elapsed(), count.load(Ordering::Relaxed));
    stop.store(true, Ordering::Relaxed);
    let (from, before) = early.unwrap_or_default();
    ((all - before) as f64 * 8.0 / (took - from).as_secs_f64().max(0.1), all)
}
fn measure(quit: &Arc<AtomicBool>) -> Option<Value> {
    let web = client(5)?;
    let config: Value = serde_json::from_str(&web.get(PLACES).send().ok()?.text().ok()?).ok()?;
    let [small, large, up] = monitor_rules::places(&config)?;
    let delays: Vec<f64> = (0..5).filter_map(|_| {
        let began = Instant::now();
        let answer = web.get(&small).send().ok()?;
        let took = began.elapsed().as_secs_f64() * 1000.0;
        _ = answer.bytes();
        Some(took)
    }).skip(1).collect();
    let (down, got) = rush(quit, move |web, count, stop| {
        let Ok(mut answer) = web.get(&large).send() else { return };
        let mut part = vec![0; 64 * 1024];
        while !stop.load(Ordering::Relaxed) && answer.status().is_success() {
            match answer.read(&mut part) {
                Ok(size @ 1..) => _ = count.fetch_add(size as u64, Ordering::Relaxed),
                _ => return,
            }
        }
    });
    if quit.load(Ordering::Relaxed) || got == 0 {
        return None;
    }
    let mut noise = vec![0; 256 * 1024];
    getrandom::fill(&mut noise).ok()?;
    let noise = Arc::new(noise);
    let (up, sent) = rush(quit, move |web, count, stop| _ = web.post(&up).body(Body::new(Feed { noise: noise.clone(), count, stop })).send());
    let mut out = json!({ "down": down, "up": up, "used": got + sent });
    if let Some(delay) = monitor_rules::middle(delays) {
        out["delay"] = json!(delay);
    }
    Some(out)
}
fn speed(_: &Value, work: &Work) -> Done {
    let quit = Arc::new(AtomicBool::new(false));
    let theirs = quit.clone();
    let found = aside(work, move || measure(&theirs));
    quit.store(true, Ordering::Relaxed);
    if work.stopped() { Err(trouble("failed:stopped")) } else { found.flatten().ok_or_else(|| trouble("failed:speed")) }
}

// ---- 连着谁、通不通 ----

/// 正连着的：哪个进程、对方的地址和端口。
fn links() -> Vec<(u32, SocketAddr)> {
    fn table<Row: Copy>(family: u16) -> Vec<Row> {
        let mut size = 0u32;
        for _ in 0..5 {
            // 行里都是四个字节一格的数字
            let mut buffer = vec![0u32; size as usize / 4 + 1];
            let mut room = (buffer.len() * 4) as u32;
            // SAFETY: 大小照实给，不够时系统只写要多大
            match unsafe { GetExtendedTcpTable(Some(buffer.as_mut_ptr().cast()), &mut room, false, family.into(), TCP_TABLE_OWNER_PID_ALL, 0) } {
                0 => {
                    let count = (buffer[0] as usize).min((buffer.len() - 1) * 4 / size_of::<Row>());
                    // SAFETY: 行从第二格开始，个数不超过装得下的
                    return (0..count).map(|n| unsafe { buffer.as_ptr().add(1).cast::<Row>().add(n).read_unaligned() }).collect();
                }
                122 => size = room + 1024,
                _ => return vec![],
            }
        }
        vec![]
    }
    // 5 是连着的
    let port = |port: u32| u16::from_be(port as u16);
    let four = table::<MIB_TCPROW_OWNER_PID>(AF_INET.0).into_iter().filter(|one| one.dwState == 5).map(|one| (one.dwOwningPid, SocketAddr::from((one.dwRemoteAddr.to_ne_bytes(), port(one.dwRemotePort)))));
    let six = table::<MIB_TCP6ROW_OWNER_PID>(AF_INET6.0).into_iter().filter(|one| one.dwState == 5).map(|one| (one.dwOwningPid, SocketAddr::from((one.ucRemoteAddr, port(one.dwRemotePort)))));
    four.chain(six).collect()
}
/// 地址的名字；没有登记的是空的。
fn reverse(ip: IpAddr) -> Option<String> {
    let mut name = [0u16; 1025];
    // SAFETY: 地址的种类和大小对得上，名字的长度跟着数组走
    let code = unsafe {
        match ip {
            IpAddr::V4(ip) => {
                let mut at = SOCKADDR_IN { sin_family: AF_INET, ..Default::default() };
                at.sin_addr.S_un.S_addr = u32::from_ne_bytes(ip.octets());
                GetNameInfoW((&raw const at).cast(), socklen_t(size_of_val(&at) as i32), Some(&mut name), None, NI_NAMEREQD as i32)
            }
            IpAddr::V6(ip) => {
                let at = SOCKADDR_IN6 { sin6_family: AF_INET6, sin6_addr: IN6_ADDR { u: IN6_ADDR_0 { Byte: ip.octets() } }, ..Default::default() };
                GetNameInfoW((&raw const at).cast(), socklen_t(size_of_val(&at) as i32), Some(&mut name), None, NI_NAMEREQD as i32)
            }
        }
    };
    (code == 0).then(|| who::text(&name)).filter(|name| !name.is_empty())
}
/// 这个应用现在连着哪些地址，能查到名字的写名字。`app` 是应用的名字，不属于应用的是程序的文件名。
fn hosts(data: &Value, work: &Work) -> Done {
    let wanted = data["app"].as_str().filter(|app| !app.is_empty()).ok_or_else(|| trouble("failed:app"))?;
    let all = who::table();
    let family = Family::of(&all);
    let named = |pid: u32| {
        let one = |pid: u32| all.iter().find(|one| one.pid == pid);
        let app = one(family.boss(pid)).and_then(programs::program).map(|program| programs::title(&program));
        app.or_else(|| one(pid).map(|one| one.name.clone()))
    };
    let (mut names, mut count): (HashMap<u32, bool>, HashMap<SocketAddr, u32>) = Default::default();
    for (pid, at) in links() {
        if !at.ip().is_loopback() && *names.entry(pid).or_insert_with(|| named(pid).as_deref() == Some(wanted)) {
            *count.entry(at).or_default() += 1;
        }
    }
    // SAFETY: 说一声要用网络；系统自己数着，程序退出时一起还
    unsafe { WSAStartup(0x202, &mut WSADATA::default()) };
    let (say, heard) = channel();
    for at in count.keys().copied() {
        let say = say.clone();
        thread::spawn(move || _ = say.send((at, reverse(at.ip()))));
    }
    drop(say);
    // 查不到名字、查得太慢的也不会漏
    let (until, mut found) = (Instant::now() + Duration::from_secs(4), HashMap::new());
    while found.len() < count.len() && Instant::now() < until && !work.stopped() {
        if let Ok((at, name)) = heard.recv_timeout(Duration::from_millis(50)) {
            found.insert(at, name);
        }
    }
    Ok(count.into_iter().map(|(at, count)| json!({ "address": at.ip().to_string(), "port": at.port().to_string(), "name": found.remove(&at).flatten().unwrap_or_default(), "count": count })).collect())
}
/// 一个端口通不通。一个名字有几个地址就一起试，有一个通就算。
fn probe(data: &Value, work: &Work) -> Done {
    let host = data["host"].as_str().filter(|host| !host.is_empty()).ok_or_else(|| trouble("failed:host"))?.trim_matches(['[', ']']).to_owned();
    let Some(port) = data["port"].as_u64().and_then(|port| u16::try_from(port).ok()).filter(|port| *port > 0) else { return Ok(json!(false)) };
    let wait = Duration::from_secs_f64(data["seconds"].as_f64().unwrap_or(3.0).clamp(0.1, 30.0));
    let until = Instant::now() + wait;
    let (say, heard) = channel();
    thread::spawn(move || {
        for at in (host.as_str(), port).to_socket_addrs().into_iter().flatten() {
            let say = say.clone();
            thread::spawn(move || if TcpStream::connect_timeout(&at, wait).is_ok() { _ = say.send(()) });
        }
    });
    while Instant::now() < until && !work.stopped() {
        match heard.recv_timeout(Duration::from_millis(50)) {
            Ok(()) => return Ok(json!(true)),
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
    Ok(json!(false))
}

pub const JOBS: &[Job] = &[stays("net.onCheck", check), once("net.speed", speed), once("net.hosts", hosts), once("net.probe", probe)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    /// 只在这台电脑里面连，不出去。
    #[test]
    fn knows_an_open_door_from_a_closed_one() {
        let door = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = door.local_addr().unwrap().port();
        let ask = |port: u16| probe(&json!({ "host": "127.0.0.1", "port": port, "seconds": 1 }), &idle()).unwrap();
        assert_eq!(ask(port), true);
        drop(door);
        assert_eq!((ask(port), ask(0)), (json!(false), json!(false)));
        assert_eq!(probe(&json!({ "port": 1 }), &idle()).unwrap_err().0, "failed:host");
    }

    #[test]
    fn sees_its_own_connection() {
        let door = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let _line = TcpStream::connect(door.local_addr().unwrap()).unwrap();
        assert!(links().contains(&(std::process::id(), door.local_addr().unwrap())));
        assert_eq!(hosts(&json!({ "app": "没有这个应用" }), &idle()).unwrap(), json!([]));
    }

    #[test]
    fn lists_cards_and_asks_itself() {
        let all = cards();
        assert!(all.iter().all(|(card, _)| card.index > 0));
        assert!(address().is_none_or(|ip| ip.parse::<Ipv4Addr>().is_ok()));
        assert!(ping(None, Ipv4Addr::LOCALHOST, 64, 500).is_some());
    }

    #[test]
    fn stops_waiting_when_told() {
        let work = idle();
        work.stop();
        let began = Instant::now();
        assert!(aside(&work, || sleep(Duration::from_secs(2))).is_none() && began.elapsed() < Duration::from_millis(500));
        assert_eq!(aside(&idle(), || 7), Some(7));
    }
}
