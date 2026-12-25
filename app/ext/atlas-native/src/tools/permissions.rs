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
        "notifications" | "clipboard.write" => Some(Level::Normal),
        "clipboard.read" | "text.insert" | "text.triggers" | "windows.control" => Some(Level::Sensitive),
        _ => name.strip_prefix("network:").filter(|host| is_host(host)).map(|_| Level::Normal),
    }
}

/// 一个确切的主机名。不收通配符、端口和网址。
fn is_host(host: &str) -> bool {
    let label = |part: &str| {
        !part.is_empty() && !part.starts_with('-') && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    host.contains('.') && host.split('.').all(label)
}

/// 工具能找 Atlas 做的事，和要什么权限。空的是不用权限。
pub const CALLS: &[(&str, &str)] = &[
    ("tool.ready", ""),
    ("tool.alive", ""),
    ("tool.problem", ""),
    ("ui.set", ""),
    ("ui.close", ""),
    ("ui.key", ""),
    ("ui.toast", ""),
    ("settings.all", ""),
    ("widget.set", ""),
    ("ui.ask", ""),
    ("ui.progress", ""),
    ("db.run", ""),
    ("files.open", ""),
    ("files.save", ""),
    ("ui.open", ""),
    ("clipboard.current", "clipboard.read"),
    ("clipboard.recognize", "clipboard.read"),
    ("clipboard.html", "clipboard.read"),
    ("clipboard.save", "clipboard.read"),
    ("queue.start", "text.insert"),
    ("queue.next", "text.insert"),
    ("queue.stop", "text.insert"),
    ("clipboard.files", "clipboard.read"),
    ("clipboard.forget", "clipboard.read"),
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
    ("windows.list", "windows.control"),
    ("windows.minimize", "windows.control"),
    ("windows.move", "windows.control"),
    ("windows.openTiling", "windows.control"),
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
pub fn capabilities(manifest: &Manifest, grants: &Grants) -> Value {
    let allowed = |name: &str| check(manifest, grants, name) == Verdict::Allowed;
    let hosts: Vec<&str> =
        manifest.permissions.keys().filter(|p| allowed(p)).filter_map(|p| p.strip_prefix("network:")).collect();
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
        for name in ["network:*", "network:*.example.com", "network:localhost", "network:a.com:80", "network:https://a.com", "network:", "fs", "program"] {
            assert_eq!(level(name), None, "{name}");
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
        let none = capabilities(&m, &Grants::new());
        assert_eq!(none["network"]["hosts"], json!([]));
        let some = capabilities(&m, &grants(&[("network:api.example.com", Decision::Allowed)]));
        assert_eq!(some["network"]["hosts"], json!(["api.example.com"]));
        for never in ["clipboard", "process", "application", "homeDir", "webview", "fs", "openUrl", "picker"] {
            assert!(some.get(never).is_none(), "{never}");
        }
    }

    #[test]
    fn every_call_names_a_real_permission() {
        for (call, permission) in CALLS {
            assert!(permission.is_empty() || level(permission).is_some(), "{call}");
        }
    }
}
