//! 权限表。工具能用的每个函数都写在这里，没写的一律没有。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::manifest::Manifest;

/// 要不要单独问用户。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    /// 点安装就是同意。
    Normal,
    /// 第一次用到时问。
    Sensitive,
}

/// 用户的决定。没有记录就是还没问。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Decision {
    Allowed,
    Denied,
}

pub type Grants = BTreeMap<String, Decision>;

/// 不认识就是 `None`。
pub fn level(name: &str) -> Option<Level> {
    match name {
        "notifications" | "clipboard.write" | "network.custom" | "activity.read" | "tools.open" | "links.open" | "rates.read" => Some(Level::Normal),
        "clipboard.read" | "text.insert" | "text.triggers" | "windows.control" | "selection.read" | "tools.run" | "program" | "ai.ask" => Some(Level::Sensitive),
        _ => name.strip_prefix("network:").filter(|host| is_host(host)).map(|_| Level::Normal),
    }
}

/// 用户自己填的地址里的主机。可以是局域网里的机器，所以比清单里的宽一点，但还是不收通配符。
pub fn host_of(address: &str) -> Option<String> {
    let rest = address.trim();
    let rest = rest.split_once("://").map_or(rest, |(_, rest)| rest);
    let host = rest.split(['/', '?', '#']).next()?.rsplit('@').next()?;
    let host = host.rsplit_once(':').map_or(host, |(host, port)| if port.parse::<u16>().is_ok() { host } else { "" }).to_ascii_lowercase();
    let ok = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '.';
    (!host.is_empty() && host.len() <= 253 && host.chars().all(ok) && !host.starts_with(['-', '.'])).then_some(host)
}

/// 一个确切的主机名。不收通配符、端口和网址。
fn is_host(host: &str) -> bool {
    let label = |part: &str| {
        !part.is_empty() && !part.starts_with('-') && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    host.contains('.') && host.split('.').all(label)
}

/// 能交给浏览器和邮件的网址。别的开头会打开任意应用，不收。
pub fn is_link(link: &str) -> bool {
    let rest = ["https://", "http://", "mailto:"].iter().find_map(|start| link.strip_prefix(start));
    rest.is_some_and(|rest| !rest.is_empty() && link.len() <= 8000 && !link.contains(|c: char| c.is_whitespace() || c.is_control()))
}

/// 工具能找 Atlas 做的事，和要什么权限。空的是不用权限。
pub const CALLS: &[(&str, &str)] = &[
    ("tool.ready", ""),
    ("tool.alive", ""),
    ("tool.left", ""),
    ("tool.problem", ""),
    ("ui.set", ""),
    ("ui.close", ""),
    ("ui.key", ""),
    ("ui.toast", ""),
    ("ui.window", ""),
    ("settings.all", ""),
    ("settings.list", ""),
    ("settings.set", ""),
    ("settings.apps", ""),
    ("settings.addApps", ""),
    ("ui.look", ""),
    ("ui.card", ""),
    ("widget.set", ""),
    // 不涉及用户的东西，但会让 Atlas 去连欧洲央行，所以要写进清单
    ("rates.now", "rates.read"),
    ("menuBar.set", ""),
    ("menuBar.menu", ""),
    ("ui.ask", ""),
    ("ui.progress", ""),
    ("db.run", ""),
    ("files.open", ""),
    ("files.pick", ""),
    ("files.save", ""),
    ("files.reveal", ""),
    // 网址里能夹带数据，所以要写进清单
    ("links.open", "links.open"),
    ("ui.open", ""),
    ("selection.current", "selection.read"),
    ("results.set", "selection.read"),
    ("network.add", "network.custom"),
    ("notify.show", "notifications"),
    ("notify.close", "notifications"),
    ("tools.can", "tools.open"),
    ("tools.open", "tools.open"),
    ("tools.list", "tools.run"),
    ("tools.run", "tools.run"),
    ("activity.set", ""),
    ("activity.watch", "activity.read"),
    ("activity.press", "activity.read"),
    ("activity.button", "activity.read"),
    ("activity.outcomes", "activity.read"),
    ("ui.guide", "program"),
    ("program.run", "program"),
    ("program.start", "program"),
    ("program.write", "program"),
    ("program.stop", "program"),
    ("ai.ask", "ai.ask"),
    ("ai.stop", "ai.ask"),
    ("ai.now", "ai.ask"),
    ("ai.links", "ai.ask"),
    ("ai.models", "ai.ask"),
    ("ai.choose", "ai.ask"),
    ("ai.connect", ""),
    ("clipboard.current", "clipboard.read"),
    ("clipboard.recognize", "clipboard.read"),
    ("clipboard.html", "clipboard.read"),
    ("clipboard.save", "clipboard.read"),
    ("queue.start", "text.insert"),
    ("queue.next", "text.insert"),
    ("queue.stop", "text.insert"),
    ("clipboard.drag", "clipboard.read"),
    ("clipboard.files", "clipboard.read"),
    ("clipboard.forget", "clipboard.read"),
    ("clipboard.icons", "clipboard.read"),
    ("clipboard.image", "clipboard.read"),
    ("clipboard.keepOnly", "clipboard.read"),
    ("clipboard.skipNext", "clipboard.read"),
    ("clipboard.status", "clipboard.read"),
    ("clipboard.text", "clipboard.read"),
    ("clipboard.watch", "clipboard.read"),
    ("clipboard.write", "clipboard.write"),
    ("text.expand", "text.triggers"),
    ("text.hold", "text.triggers"),
    ("text.insert", "text.insert"),
    ("text.triggers", "text.triggers"),
    ("windows.assist", "windows.control"),
    ("windows.front", "windows.control"),
    ("windows.fullScreen", "windows.control"),
    ("windows.grid", "windows.control"),
    ("windows.icons", "windows.control"),
    ("windows.list", "windows.control"),
    ("windows.minimize", "windows.control"),
    ("windows.onTop", "windows.control"),
    ("windows.move", "windows.control"),
    ("windows.open", "windows.control"),
    ("windows.openTiling", "windows.control"),
    ("windows.raise", "windows.control"),
    ("windows.screens", "windows.control"),
    ("windows.snap", "windows.control"),
    ("windows.stash", "windows.control"),
    ("windows.status", "windows.control"),
    ("windows.unstash", "windows.control"),
    ("sync.follow", ""),
    ("sync.put", ""),
    ("sync.forget", ""),
    ("sync.pull", ""),
    ("sync.applied", ""),
    ("commands.save", ""),
    ("commands.hotkeyList", ""),
    ("commands.setHotkey", ""),
    ("commands.hotkeys", ""),
    ("commands.delete", ""),
];

/// 函数要的权限；不认识的函数是 `None`。
pub fn needs(call: &str) -> Option<&'static str> {
    CALLS.iter().find(|(name, _)| *name == call).map(|(_, permission)| *permission)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Allowed,
    /// 用户还没决定。
    Ask,
    Denied,
    /// 清单里没写，或者没有这个函数。
    Undeclared,
}

/// 现在能不能用这项权限。
pub fn check(manifest: &Manifest, grants: &Grants, permission: &str) -> Verdict {
    if permission.is_empty() {
        return Verdict::Allowed;
    }
    if !manifest.permissions.contains_key(permission) {
        return Verdict::Undeclared;
    }
    match (grants.get(permission), level(permission)) {
        (Some(Decision::Denied), _) => Verdict::Denied,
        (Some(Decision::Allowed), Some(_)) => Verdict::Allowed,
        (None, Some(Level::Sensitive)) => Verdict::Ask,
        // 普通权限装的时候就同意了；没有记录，说明是装好以后清单才加的
        (None, Some(Level::Normal)) => Verdict::Ask,
        (_, None) => Verdict::Undeclared,
    }
}

/// 交给工具引擎的授权。只写允许的，其他全部没有。
/// `added` 是用户自己填的、确认过的地址。
pub fn capabilities(manifest: &Manifest, grants: &Grants, added: &[String]) -> Value {
    let allowed = |name: &str| check(manifest, grants, name) == Verdict::Allowed;
    let mut hosts: Vec<&str> =
        manifest.permissions.keys().filter(|p| allowed(p)).filter_map(|p| p.strip_prefix("network:")).collect();
    if allowed("network.custom") {
        hosts.extend(added.iter().map(String::as_str));
    }
    let calls: Vec<&str> = CALLS
        .iter()
        // 声明过的都能打过来，由 Atlas 每次再查，这样收回和允许都马上生效
        .filter(|(_, p)| p.is_empty() || manifest.permissions.contains_key(*p))
        .map(|(name, _)| *name)
        .collect();
    json!({
        "network": { "hosts": hosts },
        "notifications": allowed("notifications"),
        "windows": { "kinds": ["normal", "panel"], "max": 4 },
        "host": calls,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::manifest::{parse, tests::sample};

    fn grants(all: &[(&str, Decision)]) -> Grants {
        all.iter().map(|(name, d)| (name.to_string(), *d)).collect()
    }

    #[test]
    fn knows_exact_hosts_only() {
        assert_eq!(level("network:api.example.com"), Some(Level::Normal));
        for name in ["network:*", "network:*.example.com", "network:localhost", "network:a.com:80", "network:https://a.com", "network:", "fs"] {
            assert_eq!(level(name), None, "{name}");
        }
    }

    #[test]
    fn reads_the_host_a_person_typed() {
        for (typed, host) in [("https://example.com/feed?x=1", Some("example.com")), ("nas.local:8080", Some("nas.local")), ("http://a@192.168.1.2:80/", Some("192.168.1.2")),
            ("*.com", None), ("", None), ("https://", None), ("a b", None), ("[::1]", None)] {
            assert_eq!(host_of(typed).as_deref(), host, "{typed}");
        }
    }

    #[test]
    fn asks_until_decided() {
        let m = parse(&sample().to_string()).unwrap();
        assert_eq!(check(&m, &Grants::new(), "windows.control"), Verdict::Ask);
        assert_eq!(check(&m, &grants(&[("windows.control", Decision::Allowed)]), "windows.control"), Verdict::Allowed);
        assert_eq!(check(&m, &grants(&[("windows.control", Decision::Denied)]), "windows.control"), Verdict::Denied);
        // 授权记录里有，但清单没写：不算数
        assert_eq!(check(&m, &grants(&[("text.insert", Decision::Allowed)]), "text.insert"), Verdict::Undeclared);
    }

    #[test]
    fn capabilities_hold_only_what_is_allowed() {
        let m = parse(&sample().to_string()).unwrap();
        let none = capabilities(&m, &Grants::new(), &["nas.local".into()]);
        assert_eq!(none["network"]["hosts"], json!([]));
        let some = capabilities(&m, &grants(&[("network:api.example.com", Decision::Allowed)]), &["nas.local".into()]);
        assert_eq!(some["network"]["hosts"], json!(["api.example.com"]));
        for never in ["clipboard", "process", "application", "homeDir", "webview", "fs", "openUrl", "picker"] {
            assert!(some.get(never).is_none(), "{never}");
        }
    }

    #[test]
    fn only_web_links_open() {
        for good in ["https://example.com/a?b=1", "http://localhost:3000", "mailto:a@example.com"] {
            assert!(is_link(good), "{good}");
        }
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "x-apple.systempreferences:", "https://", "example.com", "https://a b"] {
            assert!(!is_link(bad), "{bad}");
        }
    }

    #[test]
    fn rates_must_be_declared() {
        assert_eq!((needs("rates.now"), level("rates.read")), (Some("rates.read"), Some(Level::Normal)));
        let m = parse(&sample().to_string()).unwrap();
        assert_eq!(check(&m, &Grants::new(), "rates.read"), Verdict::Undeclared);
    }

    #[test]
    fn every_call_names_a_real_permission() {
        for (call, permission) in CALLS {
            assert!(permission.is_empty() || level(permission).is_some(), "{call}");
        }
    }
}
