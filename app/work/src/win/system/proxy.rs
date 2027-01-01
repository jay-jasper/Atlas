//! 系统的代理设置。用系统自己的接口读写，不直接改注册表：它另外还存了一份，只改一边会对不上。
//! Windows 不分网络，一份设置管全部；VPN 和拨号有自己的，不动。

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{GlobalFree, HGLOBAL},
        Networking::WinInet::*,
    },
    core::{HSTRING, PWSTR},
};

use super::{super::system_rules::{self as rules, Way}, chinese};
use crate::{Done, Trouble, Work};

struct Setup {
    flags: u32,
    server: String,
    skip: String,
    pac: String,
}
fn words(value: PWSTR) -> String {
    if value.is_null() {
        return String::new();
    }
    // SAFETY: 系统给的一段文字，抄出来就还给它，只还一次
    unsafe {
        let text = value.to_string().unwrap_or_default();
        _ = GlobalFree(Some(HGLOBAL(value.0.cast())));
        text
    }
}
fn whole(options: &mut [INTERNET_PER_CONN_OPTIONW]) -> INTERNET_PER_CONN_OPTION_LISTW {
    INTERNET_PER_CONN_OPTION_LISTW { dwSize: size_of::<INTERNET_PER_CONN_OPTION_LISTW>() as u32, pszConnection: PWSTR::null(), dwOptionCount: options.len() as u32, dwOptionError: 0, pOptions: options.as_mut_ptr() }
}
fn now() -> Result<Setup, Trouble> {
    let mut options = [INTERNET_PER_CONN_FLAGS, INTERNET_PER_CONN_PROXY_SERVER, INTERNET_PER_CONN_PROXY_BYPASS, INTERNET_PER_CONN_AUTOCONFIG_URL].map(|what| INTERNET_PER_CONN_OPTIONW { dwOption: what, ..Default::default() });
    let mut all = whole(&mut options);
    let mut size = all.dwSize;
    // SAFETY: 名单和里面的几项都还在，大小照实写了
    unsafe { InternetQueryOptionW(None, INTERNET_OPTION_PER_CONNECTION_OPTION, Some((&raw mut all).cast()), &mut size) }.map_err(super::failed)?;
    // SAFETY: 第一项是数，后三项是文字，和上面问的一样
    unsafe { Ok(Setup { flags: options[0].Value.dwValue, server: words(options[1].Value.pszValue), skip: words(options[2].Value.pszValue), pac: words(options[3].Value.pszValue) }) }
}
/// 没写的不动。
fn put(flags: u32, server: Option<String>, skip: Option<String>, pac: Option<String>) -> Result<(), Trouble> {
    let texts: Vec<(INTERNET_PER_CONN, HSTRING)> = [(INTERNET_PER_CONN_PROXY_SERVER, server), (INTERNET_PER_CONN_PROXY_BYPASS, skip), (INTERNET_PER_CONN_AUTOCONFIG_URL, pac)].into_iter().filter_map(|(what, text)| Some((what, HSTRING::from(text?)))).collect();
    let mut options = vec![INTERNET_PER_CONN_OPTIONW { dwOption: INTERNET_PER_CONN_FLAGS, Value: INTERNET_PER_CONN_OPTIONW_0 { dwValue: flags } }];
    options.extend(texts.iter().map(|(what, text)| INTERNET_PER_CONN_OPTIONW { dwOption: *what, Value: INTERNET_PER_CONN_OPTIONW_0 { pszValue: PWSTR(text.as_ptr().cast_mut()) } }));
    let all = whole(&mut options);
    // SAFETY: 名单和文字都还在，系统只读不改；后两句是让开着的程序马上照新的来
    unsafe {
        InternetSetOptionW(None, INTERNET_OPTION_PER_CONNECTION_OPTION, Some((&raw const all).cast()), all.dwSize).map_err(super::failed)?;
        _ = InternetSetOptionW(None, INTERNET_OPTION_SETTINGS_CHANGED, None, 0);
        _ = InternetSetOptionW(None, INTERNET_OPTION_REFRESH, None, 0);
    }
    Ok(())
}
fn told(setup: &Setup, zh: bool) -> Value {
    let on = setup.flags & PROXY_TYPE_PROXY != 0;
    let part = |way: &Way| json!({ "on": on && way.is_some(), "host": way.as_ref().map_or("", |way| &way.0), "port": way.as_ref().map_or(0, |way| way.1) });
    let [http, https, socks] = rules::ways(&setup.server);
    json!({
        "service": if zh { "所有网络" } else { "All networks" },
        "http": part(&http), "https": part(&https), "socks": part(&socks),
        "pac": { "on": setup.flags & PROXY_TYPE_AUTO_PROXY_URL != 0, "url": setup.pac },
        "skip": rules::skips(&setup.skip),
    })
}
pub fn read(data: &Value, _: &Work) -> Done {
    Ok(told(&now()?, chinese(data)))
}

/// 要改成什么：开哪几样、代理写什么、PAC 写什么。
fn plan(data: &Value, flags: u32) -> Result<(u32, Option<String>, Option<String>), Trouble> {
    let text = |name: &str| data[name].as_str().unwrap_or_default();
    let port = |name: &str| u16::try_from(data[name].as_u64().unwrap_or(0)).map_err(|_| Trouble("failed:port".into()));
    let (host, pac, http, socks) = (text("host"), text("pac"), port("http")?, port("socks")?);
    // “自动检测设置”不归这里管，原来开着就留着
    let base = flags & PROXY_TYPE_AUTO_DETECT | PROXY_TYPE_DIRECT;
    if !pac.is_empty() {
        let good = ["http://", "https://", "file://"].iter().any(|start| pac.get(..start.len()).is_some_and(|head| head.eq_ignore_ascii_case(start)) && pac.len() > start.len()) && !pac.contains(char::is_whitespace);
        return if good { Ok((base | PROXY_TYPE_AUTO_PROXY_URL, None, Some(pac.to_owned()))) } else { Err(Trouble("failed:pac".into())) };
    }
    if http == 0 && socks == 0 {
        return Ok((base, None, None));
    }
    if !rules::good_host(host) {
        return Err(Trouble("failed:host".into()));
    }
    Ok((base | PROXY_TYPE_PROXY, Some(rules::server(host, http, socks)), None))
}
/// `{host, http, socks, skip}` 或者 `{pac}`；都不写就是关掉。改完读回来对得上才算成。
pub fn set(data: &Value, _: &Work) -> Done {
    let (flags, server, pac) = plan(data, now()?.flags)?;
    let skip = data["skip"].as_array().map(|all| rules::bypass(&all.iter().filter_map(Value::as_str).map(str::to_owned).collect::<Vec<_>>()));
    put(flags, server.clone(), skip, pac.clone())?;
    let after = now()?;
    let kinds = PROXY_TYPE_PROXY | PROXY_TYPE_AUTO_PROXY_URL;
    if after.flags & kinds != flags & kinds || server.is_some_and(|server| rules::ways(&server) != rules::ways(&after.server)) || pac.is_some_and(|pac| pac != after.pac) {
        return Err(Trouble("failed:notApplied".into()));
    }
    Ok(told(&after, chinese(data)))
}

// 只读，不改
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_whole_setup() {
        let now = read(&json!({ "language": "zh" }), &crate::tests::idle()).unwrap();
        assert!(now["service"] == "所有网络" && now["pac"]["on"].is_boolean() && now["skip"].is_array());
        for name in ["http", "https", "socks"] {
            assert!(now[name]["on"].is_boolean() && now[name]["host"].is_string() && now[name]["port"].is_u64());
        }
    }

    #[test]
    fn plans_before_touching_anything() {
        let of = |data: Value| plan(&data, PROXY_TYPE_DIRECT | PROXY_TYPE_AUTO_DETECT | PROXY_TYPE_PROXY);
        let base = PROXY_TYPE_DIRECT | PROXY_TYPE_AUTO_DETECT;
        assert_eq!(of(json!({})), Ok((base, None, None)), "全关，自动检测留着");
        assert_eq!(of(json!({ "host": "h", "http": 1, "pac": "" })), Ok((base | PROXY_TYPE_PROXY, Some("h:1".into()), None)));
        assert_eq!(of(json!({ "host": "h", "http": 1, "pac": "https://a/p.pac" })), Ok((base | PROXY_TYPE_AUTO_PROXY_URL, None, Some("https://a/p.pac".into()))));
        for (data, why) in [(json!({ "pac": "ftp://a" }), "pac"), (json!({ "pac": "http://" }), "pac"), (json!({ "http": 1 }), "host"), (json!({ "host": "a;b", "http": 1 }), "host"), (json!({ "host": "h", "http": 70000 }), "port")] {
            assert_eq!(of(data), Err(Trouble(format!("failed:{why}"))));
        }
    }
}
