//! 这个地址能不能去。名单由 Atlas 给，见 `ext/atlas-native/src/tools/net.rs`；跳转以后、查到真正的地址以后都要再看一次，免得网站把工具引去本机和局域网。

use std::{
    collections::HashSet,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use hyper_util::client::proxy::matcher::Matcher;
use serde_json::Value;
use tool::net::reqwest::{Client, Url, dns::{Name, Resolve, Resolving}, redirect::Policy};

use crate::Trouble;

/// 本机、局域网和别的到不了外面的地址。`198.18.*` 不算：代理软件拿它当假地址，网站查出来全是它。
fn is_near(ip: IpAddr) -> bool {
    let v4 = |ip: Ipv4Addr| {
        let [a, b, c, _] = ip.octets();
        a == 0 || ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_broadcast() || ip.is_multicast() || (a == 100 && b & 0xc0 == 64) || (a, b, c) == (192, 0, 0)
    };
    match ip {
        IpAddr::V4(ip) => v4(ip),
        IpAddr::V6(ip) => {
            let parts = ip.segments();
            // 里面包着 IPv4 的几种写法
            let inside = matches!(parts, [0, 0, 0, 0, 0, 0 | 0xffff, ..] | [0x64, 0xff9b, 0, 0, 0, 0, ..]).then(|| Ipv4Addr::from((u32::from(parts[6]) << 16) | u32::from(parts[7])));
            inside.is_some_and(v4) || ip.is_loopback() || ip.is_unspecified() || ip.is_unique_local() || ip.is_unicast_link_local() || ip.is_multicast()
        }
    }
}
fn literal(host: &str) -> Option<IpAddr> {
    host.trim_matches(['[', ']']).parse().ok()
}
/// 名字一看就在附近。
fn sounds_near(host: &str) -> bool {
    let host = host.trim_end_matches('.');
    host == "localhost" || [".localhost", ".local"].iter().any(|end| host.ends_with(end))
}

/// 查出来全是附近的地址。
#[derive(Debug)]
pub struct Near;
impl std::fmt::Display for Near {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("near")
    }
}
impl std::error::Error for Near {}

static PROXY: LazyLock<Mutex<(Instant, Matcher)>> = LazyLock::new(|| Mutex::new((Instant::now(), Matcher::from_system())));
/// 代理自己常常就在本机或局域网，查它的地址时不拦。
static VIA: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

/// 查地址时去掉附近的。查和连用的是同一次结果，对方没法中途换。
struct Far;
impl Resolve for Far {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let mut found: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            if !VIA.lock().unwrap().contains(&host) {
                found.retain(|at| !is_near(at.ip()));
                if found.is_empty() {
                    return Err(Near.into());
                }
            }
            Ok(Box::new(found.into_iter()) as _)
        })
    }
}

/// 系统的代理随时会换，所以隔一会儿重做一个；正在用的不受影响。
const FRESH: Duration = Duration::from_secs(30);
struct Clients {
    made: Instant,
    /// 哪都能去的，给写明了的主机用。
    open: Client,
    far: Client,
}
static CLIENTS: Mutex<Option<Clients>> = Mutex::new(None);
fn client(open: bool) -> Client {
    let mut now = CLIENTS.lock().unwrap();
    if now.as_ref().is_none_or(|one| one.made.elapsed() > FRESH) {
        tool::net::ready();
        // 跳转自己跟，每一跳都要核对
        let build = || Client::builder().redirect(Policy::none()).connect_timeout(Duration::from_secs(20));
        *now = Some(Clients { made: Instant::now(), open: build().build().expect("网络"), far: build().dns_resolver(Far).build().expect("网络") });
    }
    let one = now.as_ref().expect("刚做好");
    if open { one.open.clone() } else { one.far.clone() }
}

/// 能去哪些地方。
pub struct Way {
    /// 清单里写明的主机。
    named: Vec<String>,
    /// 用户自己加的，可以在局域网里。
    own: Vec<String>,
    /// 外面的网站都行。
    any: bool,
}
impl Way {
    pub fn of(data: &Value) -> Self {
        let list = |name: &str| data["to"][name].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
        Self { named: list("named"), own: list("own"), any: data["to"]["any"] == true }
    }
    /// 能去就给出用哪个去。
    pub fn go(&self, url: &Url) -> Result<Client, Trouble> {
        let host = url.host_str().filter(|_| matches!(url.scheme(), "http" | "https")).ok_or_else(|| Trouble("failed:address".into()))?;
        let has = |all: &[String]| all.iter().any(|one| one == host);
        // 清单里直接写了地址的，用户装的时候就看见了
        if has(&self.own) || has(&self.named) && literal(host).is_some() {
            return Ok(client(true));
        }
        if !self.any && !has(&self.named) {
            return Err(Trouble("denied:address".into()));
        }
        if sounds_near(host) || literal(host).is_some_and(is_near) {
            return Err(Trouble("denied:near".into()));
        }
        if let Some(via) = via(url) {
            VIA.lock().unwrap().insert(via);
        }
        Ok(client(false))
    }
}
/// 去这里要经过哪个代理。
fn via(url: &Url) -> Option<String> {
    let mut now = PROXY.lock().unwrap();
    if now.0.elapsed() > FRESH {
        *now = (Instant::now(), Matcher::from_system());
    }
    Some(now.1.intercept(&url.as_str().parse().ok()?)?.uri().host()?.to_owned())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn tells_near_from_far() {
        for near in ["127.0.0.1", "127.9.9.9", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::7f00:1", "64:ff9b::a00:1"] {
            assert!(is_near(near.parse().unwrap()), "{near}");
        }
        for far in ["1.1.1.1", "198.18.0.5", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:1.1.1.1"] {
            assert!(!is_near(far.parse().unwrap()), "{far}");
        }
    }

    #[test]
    fn only_goes_where_it_may() {
        let go = |to: Value, url: &str| Way::of(&json!({ "to": to })).go(&Url::parse(url).unwrap()).map(drop).map_err(|trouble| trouble.0);
        let any = || json!({ "any": true, "own": ["192.168.1.9", "nas.local"] });
        assert_eq!(go(any(), "https://example.com/"), Ok(()));
        // 换个写法也是本机
        for url in ["http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://localhost/", "http://a.localhost./", "http://[::1]/", "http://192.168.1.1/", "http://other.local/", "http://169.254.169.254/latest"] {
            assert_eq!(go(any(), url), Err("denied:near".into()), "{url}");
        }
        assert_eq!((go(any(), "http://192.168.1.9:8080/"), go(any(), "http://nas.local/")), (Ok(()), Ok(())));
        let some = || json!({ "named": ["api.test", "127.0.0.1"] });
        assert_eq!((go(some(), "https://api.test/"), go(some(), "http://127.0.0.1:11434/")), (Ok(()), Ok(())));
        assert_eq!(go(some(), "https://example.com/"), Err("denied:address".into()));
        assert_eq!(go(any(), "ftp://example.com/"), Err("failed:address".into()));
    }

    #[test]
    fn a_name_that_points_home_is_refused() {
        // `localhost` 查出来就是本机；真的网站这样骗人时走的是同一条路
        let asked = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(Far.resolve("localhost".parse().unwrap()));
        assert!(asked.err().unwrap().is::<Near>());
    }
}
