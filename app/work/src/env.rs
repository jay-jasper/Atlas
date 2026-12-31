//! 终端里的环境变量和 PATH。Mac 上写进终端的启动文件，Windows 上写进当前用户的注册表。
//! 像密钥的只说名字；要看、要复制原文，由 Atlas 自己给用户，不经过工具。

#[cfg_attr(windows, path = "env/windows.rs")]
#[cfg_attr(not(windows), path = "env/unix.rs")]
mod place;

use std::{
    path::Path,
    sync::{LazyLock, Mutex},
};

use regex::Regex;
use serde_json::{Value, json};

use crate::{Done, Trouble, Work};

type Result<T> = std::result::Result<T, Trouble>;
/// `env …`：由 SDK 写成话。
fn no<T>(why: &str) -> Result<T> {
    Err(Trouble(format!("failed:env {why}")))
}

/// 一次改一件。
enum Change {
    Set(String, String),
    Unset(String),
    Revert(String),
    Front(String),
    Back(String),
    Drop(String),
    Keep(String),
}
fn change(input: &Value) -> Result<Change> {
    if let (Some(name), Some(value)) = (input["set"]["name"].as_str(), input["set"]["value"].as_str()) {
        let good = name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        if !good {
            return no("name");
        }
        if name == "PATH" || cfg!(windows) && name.eq_ignore_ascii_case("PATH") {
            return no("path");
        }
        if value.contains('\0') {
            return no("value");
        }
        return Ok(Change::Set(name.into(), value.into()));
    }
    let one = [("unset", Change::Unset as fn(String) -> Change), ("revert", Change::Revert), ("front", Change::Front), ("back", Change::Back), ("drop", Change::Drop), ("keep", Change::Keep)];
    let Some(change) = one.iter().find_map(|(key, make)| Some(make(input[key].as_str()?.to_owned()))) else { return no("nothing") };
    Ok(match change {
        Change::Front(dir) => Change::Front(place::folder(&dir)?),
        Change::Back(dir) => Change::Back(place::folder(&dir)?),
        other => other,
    })
}

/// 名字里有这些的，值多半是密钥。
const WORDS: [&str; 15] = ["KEY", "KEYS", "APIKEY", "TOKEN", "TOKENS", "SECRET", "SECRETS", "PASSWORD", "PASSWD", "PASSPHRASE", "PASS", "PWD", "PAT", "AUTH", "CREDENTIALS"];
/// 名字看不出来、一看就是密钥的值，和带密码的网址。
static VALUES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{16,}|[srp]k_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abeoprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})|://[^\s/:@]*:[^\s/@]+@").expect("写死的规则")
});
/// 拿不准的算是：多点一下才看得到，好过漏出去。
fn secret(name: &str, value: &str) -> bool {
    if VALUES.is_match(value) {
        return true;
    }
    let name = name.to_ascii_uppercase();
    let named = name.split('_').any(|part| WORDS.contains(&part)) || ["KEY", "TOKEN", "SECRET", "PASSWORD"].iter().any(|end| name.ends_with(end));
    // 开关和文件的位置不是，例如 `SSH_AUTH_SOCK`
    let plain = value.len() < 2 || ["true", "false", "yes", "no", "on", "off"].contains(&value.to_ascii_lowercase().as_str()) || Path::new(value).is_absolute() && Path::new(value).exists();
    named && !plain
}
fn var(name: &str, value: &str, from: &str, mine: bool) -> Value {
    if secret(name, value) {
        json!({ "name": name, "secret": true, "from": from, "mine": mine })
    } else {
        json!({ "name": name, "value": value, "from": from, "mine": mine })
    }
}

/// 改的时候一个一个来，不然后写的会盖掉先写的。
static ONE: Mutex<()> = Mutex::new(());

/// `home` 是工具的数据文件夹。
fn home(data: &Value) -> &Path {
    Path::new(data["home"].as_str().unwrap_or_default())
}
pub fn read(data: &Value, work: &Work) -> Done {
    place::read(home(data), work)
}
pub fn set(data: &Value, work: &Work) -> Done {
    let what = change(&data["change"])?;
    let _one = ONE.lock().unwrap_or_else(|error| error.into_inner());
    place::edit(what, home(data), work)?;
    Ok(json!(true))
}
/// 一个变量的原文。只有 Atlas 自己会要，见 `tools/calls.rs`。
pub fn value(data: &Value, work: &Work) -> Done {
    let name = data["name"].as_str().unwrap_or_default();
    place::value(name, work)?.map_or_else(|| Err(Trouble(format!("gone:{name}"))), |value| Ok(json!(value)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_what_looks_like_a_key() {
        for (name, value) in [
            ("OPENAI_API_KEY", "abc123"), ("GITHUB_TOKEN", "x1"), ("githubtoken", "abcdef"), ("DB_PASS", "hunter2"), ("AWS_SECRET_ACCESS_KEY", "/looks/like/a/path/but/is/not"),
            ("MY_THING", "ghp_abcdefghijklmnopqrstuv0123"), ("DATABASE_URL", "postgres://me:pw@db.test/x"), ("REDIS", "redis://:pw@db.test"), ("CERT", "-----BEGIN RSA PRIVATE KEY-----\nx"),
        ] {
            assert!(secret(name, value), "{name}");
            assert!(!var(name, value, "", false).to_string().contains(value), "{name}");
        }
        for (name, value) in [("LANG", "zh_CN.UTF-8"), ("EDITOR", "vim"), ("HOMEBREW_NO_AUTH", "1"), ("KEYTIMEOUT", "10"), ("DOCS", "https://a.test:80/x@y"), ("USE_TOKEN", "false"), ("EMPTY_KEY", "")] {
            assert!(!secret(name, value), "{name}");
        }
        // 钥匙文件放在哪不是秘密
        assert!(!secret("SSH_AUTH_SOCK", &std::env::temp_dir().to_string_lossy()));
    }
    #[test]
    fn refuses_bad_changes() {
        for (bad, why) in [(json!({ "set": { "name": "1A", "value": "" } }), "name"), (json!({ "set": { "name": "A;rm", "value": "" } }), "name"), (json!({ "set": { "name": "PATH", "value": "" } }), "path"), (json!({ "set": { "name": "A", "value": "\0" } }), "value"), (json!({ "front": "a/b" }), "folder"), (json!({}), "nothing")] {
            assert_eq!(change(&bad).err(), Some(Trouble(format!("failed:env {why}"))), "{bad}");
        }
    }
}
