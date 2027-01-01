//! 工具存的密钥。只能放、不能读：用的时候由这里填进请求，而且只填给存的时候写明的那一家。
//! 放在哪见 `secrets.rs`；不进数据库、备份、同步和日志。

use std::{collections::BTreeMap, path::Path, sync::Mutex};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::permissions::host_of;
use crate::secrets;

const MOST: usize = 100;
const LONGEST: usize = 16 << 10;

#[derive(Serialize, Deserialize)]
struct Kept {
    host: String,
    /// 存的时候写的是 `https://`：就不在没加密的连接上填。
    tls: bool,
    value: String,
    /// 还能给这几家：登录得来的令牌，同一个网站常有好几台主机。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    also: Vec<String>,
    /// 登录得来的，快过期时拿它换新的。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    login: Option<Login>,
}
#[derive(Serialize, Deserialize, Clone)]
#[cfg_attr(test, derive(Debug, PartialEq))]
pub struct Login {
    /// 换令牌的网址。
    url: String,
    client: String,
    #[serde(default)]
    client_secret: String,
    refresh: String,
    /// 到什么时候，秒；0 是不过期。
    until: u64,
}
impl Login {
    /// 交给 `atlas-work` 的 `net.renew`。
    pub fn asks(&self) -> Value {
        json!({ "url": self.url, "client": self.client, "clientSecret": self.client_secret, "refresh": self.refresh })
    }
}
fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |at| at.as_secs())
}
type All = BTreeMap<String, Kept>;

/// 读出来、改了、写回去，中间不能插进别的。
static TURN: Mutex<()> = Mutex::new(());

fn load(tool: &str, folder: &Path) -> Result<All, String> {
    secrets::read(tool, folder)?.map_or_else(|| Ok(All::new()), |all| serde_json::from_slice(&all).map_err(|_| "data:locked".into()))
}
fn save(tool: &str, folder: &Path, all: &All) -> Result<(), String> {
    let bytes = serde_json::to_vec(all).map_err(|_| "failed:secret")?;
    secrets::write(tool, folder, (!all.is_empty()).then_some(&bytes))
}
/// 工具删掉了，连同它的数据。
pub fn forget(tool: &str, folder: &Path) {
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    if let Err(error) = secrets::write(tool, folder, None) {
        eprintln!("没删掉 {tool} 的密钥：{error}");
    }
}

pub fn call(tool: &str, folder: &Path, call: &str, data: &Value) -> Result<Value, String> {
    let word = |name: &str| data[name].as_str().unwrap_or_default();
    let name = word("name");
    if name.is_empty() || name.len() > 100 {
        return Err("failed:secret".into());
    }
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = load(tool, folder)?;
    match call {
        "secrets.set" => {
            let (value, home) = (word("value"), word("for"));
            let host = host_of(home).ok_or("failed:address")?;
            if value.is_empty() || value.len() > LONGEST || (all.len() >= MOST && !all.contains_key(name)) {
                return Err("limit:secret".into());
            }
            all.insert(name.into(), Kept { host, tls: home.trim().starts_with("https://"), value: value.into(), also: vec![], login: None });
            save(tool, folder, &all)?;
            Ok(Value::Null)
        }
        // 写了 `for` 的，换了地址就不算有：旧密钥不会发到新地方去，要重填
        "secrets.has" => Ok(json!(all.get(name).is_some_and(|kept| data["for"].is_null() || host_of(word("for")).as_ref() == Some(&kept.host)))),
        "secrets.remove" => {
            if all.remove(name).is_some() {
                save(tool, folder, &all)?;
            }
            Ok(Value::Null)
        }
        // OBS 的登录：对方给两段随机的字，拿密码算一个只能用一次的答案
        "secrets.answer" => {
            let hash = |text: String| STANDARD.encode(Sha256::digest(text));
            let kept = all.get(name).ok_or("gone:secret")?;
            if host_of(word("for")).as_ref() != Some(&kept.host) {
                return Err("denied:secret".into());
            }
            Ok(json!(hash(hash(format!("{}{}", kept.value, word("salt"))) + word("challenge"))))
        }
        _ => Err(format!("unknown:{call}")),
    }
}

/// 登录好了，令牌存下来。`data` 是工具开始登录时给的，`made` 是 `atlas-work` 换回来的。工具只知道给了哪些权限。
pub fn sign_in(tool: &str, folder: &Path, data: &Value, made: &Value) -> Result<Value, String> {
    let word = |from: &Value, name: &str| from[name].as_str().unwrap_or_default().to_owned();
    let (name, access) = (word(data, "name"), word(made, "access"));
    let homes: Vec<&str> = data["for"].as_str().into_iter().chain(data["for"].as_array().into_iter().flatten().filter_map(Value::as_str)).collect();
    let hosts = homes.iter().map(|home| host_of(home).ok_or_else(|| "failed:address".to_owned())).collect::<Result<Vec<_>, _>>()?;
    let (host, also) = hosts.split_first().ok_or("failed:address")?;
    if name.is_empty() || name.len() > 100 || access.is_empty() || access.len() > LONGEST {
        return Err("failed:secret".into());
    }
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = load(tool, folder)?;
    if all.len() >= MOST && !all.contains_key(&name) {
        return Err("limit:secret".into());
    }
    let login = Login { url: word(data, "url"), client: word(data, "client"), client_secret: word(data, "clientSecret"), refresh: word(made, "refresh"), until: made["seconds"].as_u64().map_or(0, |seconds| now() + seconds) };
    all.insert(name, Kept { host: host.clone(), tls: homes.iter().all(|home| !home.trim().starts_with("http://")), value: access, also: also.to_vec(), login: Some(login) });
    save(tool, folder, &all)?;
    Ok(json!({ "scope": made["scope"] }))
}
/// 请求里要填的令牌，哪一个快过期了。没有能拿来换的，就照旧发出去，让对方说。
pub fn stale(tool: &str, folder: &Path, data: &Value) -> Result<Option<(String, Login)>, String> {
    let fields = ["headers", "query", "form"].into_iter().filter_map(|part| data[part].as_object()).flat_map(|all| all.values()).chain([&data["sign"]]);
    let names: Vec<&str> = fields.filter_map(|one| one["secret"].as_str()).collect();
    if names.is_empty() {
        return Ok(None);
    }
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let all = load(tool, folder)?;
    Ok(names.into_iter().find_map(|name| {
        let login = all.get(name)?.login.as_ref()?;
        (login.until > 0 && login.until < now() + 90 && !login.refresh.is_empty()).then(|| (name.to_owned(), login.clone()))
    }))
}
/// 换来了新的。对方没给新的换新凭据，就留着旧的；等的时候用户重新登录过，就不盖掉。
pub fn renewed(tool: &str, folder: &Path, name: &str, old: &Login, made: &Value) -> Result<(), String> {
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = load(tool, folder)?;
    let Some(kept) = all.get_mut(name) else { return Ok(()) };
    let Some(login) = kept.login.as_mut().filter(|one| one.refresh == old.refresh) else { return Ok(()) };
    kept.value = made["access"].as_str().unwrap_or_default().into();
    if let Some(fresh) = made["refresh"].as_str().filter(|one| !one.is_empty()) {
        login.refresh = fresh.into();
    }
    login.until = made["seconds"].as_u64().map_or(0, |seconds| now() + seconds);
    save(tool, folder, &all)
}

/// 把请求里的 `{secret: 名字, before?: 前面的字}` 换成真的。填了密钥的请求头和网址参数单放一处：跳转到别处时 `atlas-work` 不带。
/// `host` 是要去的主机，已经和网址对过。
pub fn fill(tool: &str, folder: &Path, host: &str, data: &mut Value) -> Result<(), String> {
    data["private"] = Value::Null;
    data["hidden"] = json!([]);
    let wanted = |value: &Value| value["secret"].is_string();
    let any = ["headers", "query", "form"].iter().any(|part| data[*part].as_object().is_some_and(|all| all.values().any(wanted)));
    if !any && !wanted(&data["sign"]) {
        return Ok(());
    }
    let all = {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        load(tool, folder)?
    };
    let safe = data["url"].as_str().is_some_and(|url| url.starts_with("https://"));
    // 签名里看不出密钥，所以桶名写在域名前面的也算这一家
    let get = |from: &Value, signs: bool| {
        let kept = all.get(from["secret"].as_str().unwrap_or_default()).ok_or("gone:secret")?;
        let same = kept.host == host || kept.also.iter().any(|one| one == host) || signs && host.strip_suffix(&kept.host).is_some_and(|rest| rest.ends_with('.'));
        if same && (safe || !kept.tls) { Ok(&kept.value) } else { Err("denied:secret") }
    };
    let mut hidden = vec![];
    let mut private = Map::new();
    for part in ["headers", "query", "form"] {
        let Some(fields) = data[part].as_object_mut() else { continue };
        let names: Vec<String> = fields.iter().filter(|(_, value)| wanted(value)).map(|(name, _)| name.clone()).collect();
        let mut filled = Map::new();
        for name in names {
            let from = fields.remove(&name).unwrap_or_default();
            let value = get(&from, false)?;
            hidden.push(value.clone());
            filled.insert(name, json!(format!("{}{value}", from["before"].as_str().unwrap_or_default())));
        }
        private.insert(part.into(), filled.into());
    }
    if wanted(&data["sign"]) {
        let value = get(&data["sign"], true)?.clone();
        data["sign"]["secret"] = json!(value);
        hidden.push(value);
    }
    data["private"] = private.into();
    data["hidden"] = json!(hidden);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(name: &str) -> std::path::PathBuf {
        crate::data::tests::temp(name).join("tools/data/a.b")
    }

    #[test]
    fn goes_only_where_it_was_meant_to() {
        let folder = place("safe");
        let ask = |name: &str, data: Value| call("a.b", &folder, name, &data);
        ask("secrets.set", json!({ "name": "t", "value": "tok-123456", "for": "https://api.test/v1" })).unwrap();
        assert_eq!(ask("secrets.has", json!({ "name": "t" })), Ok(json!(true)));
        assert_eq!(ask("secrets.has", json!({ "name": "t", "for": "https://api.test" })), Ok(json!(true)));
        assert_eq!(ask("secrets.has", json!({ "name": "t", "for": "https://evil.test" })), Ok(json!(false)));
        assert!(ask("secrets.get", json!({ "name": "t" })).is_err(), "没有读");

        let try_out = |host: &str, url: &str, more: Value| {
            let mut data = json!({ "url": url, "private": { "headers": { "X": "工具自己写的" } } });
            data.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            fill("a.b", &folder, host, &mut data).map(|()| data)
        };
        let headers = json!({ "headers": { "Authorization": { "secret": "t", "before": "Bearer " }, "Accept": "x" } });
        let done = try_out("api.test", "https://api.test/", headers.clone()).unwrap();
        assert_eq!(done["private"]["headers"], json!({ "Authorization": "Bearer tok-123456" }));
        assert_eq!((&done["headers"], &done["hidden"]), (&json!({ "Accept": "x" }), &json!(["tok-123456"])));
        for (host, url) in [("evil.test", "https://evil.test/"), ("api.test.evil.test", "https://api.test.evil.test/"), ("a.api.test", "https://a.api.test/"), ("api.test", "http://api.test/")] {
            assert_eq!(try_out(host, url, headers.clone()), Err("denied:secret".into()), "{url}");
        }
        assert_eq!(try_out("api.test", "https://api.test/", json!({ "form": { "k": { "secret": "没存过" } } })), Err("gone:secret".into()));
        // 签名不露密钥，桶名在前面的也行
        let sign = json!({ "sign": { "kind": "s3", "key": "k", "secret": "t" } });
        assert_eq!(try_out("bucket.api.test", "https://bucket.api.test/", sign.clone()).unwrap()["sign"]["secret"], "tok-123456");
        assert!(try_out("evilapi.test", "https://evilapi.test/", sign).is_err());
        // 登录得来的：几台主机都能给，快过期的先换
        let given = json!({ "name": "g", "url": "https://login.test/token", "client": "c", "for": ["https://api.g.test", "up.g.test"] });
        assert_eq!(sign_in("a.b", &folder, &given, &json!({ "access": "acc-1", "refresh": "re-1", "seconds": 30, "scope": "r" })), Ok(json!({ "scope": "r" })));
        let uses = json!({ "headers": { "Authorization": { "secret": "g" } } });
        for (host, good) in [("api.g.test", true), ("up.g.test", true), ("login.test", false)] {
            assert_eq!(try_out(host, &format!("https://{host}/"), uses.clone()).is_ok(), good, "{host}");
        }
        let (name, login) = stale("a.b", &folder, &uses).unwrap().unwrap();
        assert_eq!((name.as_str(), login.asks()["refresh"].as_str()), ("g", Some("re-1")));
        renewed("a.b", &folder, "g", &login, &json!({ "access": "acc-2", "seconds": 3600 })).unwrap();
        assert_eq!(stale("a.b", &folder, &uses), Ok(None));
        assert_eq!(try_out("api.g.test", "https://api.g.test/", uses.clone()).unwrap()["hidden"], json!(["acc-2"]));
        // 又登录过一次，迟到的换新不能盖掉它
        sign_in("a.b", &folder, &given, &json!({ "access": "acc-3", "refresh": "re-3" })).unwrap();
        renewed("a.b", &folder, "g", &login, &json!({ "access": "旧的" })).unwrap();
        assert_eq!(try_out("api.g.test", "https://api.g.test/", uses.clone()).unwrap()["hidden"], json!(["acc-3"]));
        assert!(ask("secrets.get", json!({ "name": "g" })).is_err() && stale("a.b", &folder, &headers) == Ok(None));
        ask("secrets.remove", json!({ "name": "g" })).unwrap();
        // 没有密钥的，工具也不能冒充填过
        assert_eq!(try_out("x.test", "https://x.test/", json!({})).unwrap()["private"], Value::Null);

        ask("secrets.remove", json!({ "name": "t" })).unwrap();
        assert_eq!(ask("secrets.has", json!({ "name": "t" })), Ok(json!(false)));
        assert!(!folder.ancestors().nth(2).unwrap().join("dev-secrets/a.b").exists());
        std::fs::remove_dir_all(folder.ancestors().nth(3).unwrap()).unwrap();
    }

    /// OBS 说明文档里的例子。
    #[test]
    fn signs_in_to_obs() {
        let folder = place("safe-obs");
        let ask = |name: &str, data: Value| call("a.b", &folder, name, &data);
        ask("secrets.set", json!({ "name": "p", "value": "supersecretpassword", "for": "127.0.0.1" })).unwrap();
        let given = json!({ "name": "p", "for": "127.0.0.1", "salt": "lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=", "challenge": "+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=" });
        assert_eq!(ask("secrets.answer", json!({ "name": "p", "for": "192.168.1.2" })), Err("denied:secret".into()));
        assert_eq!(ask("secrets.answer", given), Ok(json!("1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=")));
        std::fs::remove_dir_all(folder.ancestors().nth(3).unwrap()).unwrap();
    }
}
