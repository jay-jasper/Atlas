//! 工具要去的网址归哪项权限。跳转以后去的地方由 `atlas-work` 照这里给的名单再核对，见 `app/work/src/net/`。

use serde_json::{Value, json};

use super::{
    manifest::Manifest,
    permissions::{Grants, Verdict, check, host_of},
};

/// 要去的主机。两边读网址的办法不一样，会被人拿来骗，所以看着含糊的一律不收。
fn host(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    let plain = rest.split(['/', '?', '#']).next()?;
    let clear = !plain.contains(['\\', '@', '%']) && !url.contains(|c: char| c.is_whitespace() || c.is_control());
    clear.then(|| host_of(url))?
}

/// 要哪项权限；`added` 是用户自己加的主机。顺便把能去哪些写进 `data`，工具自己写的盖掉。
pub fn needs(manifest: &Manifest, grants: &Grants, added: &[String], data: &mut Value) -> Result<String, String> {
    let host = host(data["url"].as_str().unwrap_or_default()).ok_or("failed:address")?;
    let allowed = |name: &str| check(manifest, grants, name) == Verdict::Allowed;
    let has = |name: &str| manifest.permissions.contains_key(name);
    let named = format!("network:{host}");
    let need = if has(&named) {
        named
    } else if has("network.custom") && added.contains(&host) {
        "network.custom".into()
    } else if has("network.any") {
        "network.any".into()
    } else {
        // 用户还没加过这个地址，工具该先 `addAddress`
        return Err("denied:address".into());
    };
    data["to"] = json!({
        "host": host,
        "named": manifest.permissions.keys().filter(|name| allowed(name)).filter_map(|name| name.strip_prefix("network:")).collect::<Vec<_>>(),
        "own": if allowed("network.custom") { added } else { &[] },
        "any": allowed("network.any"),
    });
    Ok(need)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::{manifest::{parse, tests::sample}, permissions::Decision};

    #[test]
    fn each_address_needs_its_own_permission() {
        let mut manifest = sample();
        manifest["permissions"] = json!({ "network:api.test.com": "a", "network.custom": "b" });
        let own = ["nas.local".to_owned()];
        let ask = |manifest: &Value, url: &str| {
            let mut data = json!({ "url": url, "to": { "any": true } });
            needs(&parse(&manifest.to_string()).unwrap(), &[("network:api.test.com".to_owned(), Decision::Allowed)].into(), &own, &mut data).map(|need| (need, data["to"].clone()))
        };
        let (need, to) = ask(&manifest, "https://api.test.com/x").unwrap();
        assert_eq!((need.as_str(), to), ("network:api.test.com", json!({ "host": "api.test.com", "named": ["api.test.com"], "own": [], "any": false })));
        assert_eq!(ask(&manifest, "http://nas.local:8080/").unwrap().0, "network.custom");
        assert_eq!(ask(&manifest, "https://other.com/").unwrap_err(), "denied:address");
        for bad in ["https://other.com\\@nas.local/", "https://a@nas.local/", "file:///etc/hosts", "nas.local", "https://nas.local /", "https://nas%2elocal/"] {
            assert_eq!(ask(&manifest, bad).unwrap_err(), "failed:address", "{bad}");
        }
        manifest["permissions"]["network.any"] = json!("c");
        assert_eq!(ask(&manifest, "https://other.com/").unwrap().0, "network.any");
    }
}
