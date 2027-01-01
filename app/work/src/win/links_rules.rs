//! 分流链接的规则，和 `app/senses/links/Rules.swift` 一样。`atlas-work` 和接链接的小程序 `atlas-links` 两边都用。
// 有几个只有 `atlas-links` 用
#![allow(dead_code)]

use std::{fs, io, path::Path};

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
pub struct Rule {
    /// 域名，`*.a.com` 含子域名，也能写 `a.com/path*`；空的就是不管。
    #[serde(default, rename = "match", skip_serializing_if = "Option::is_none")]
    pub site: Option<String>,
    /// 从哪个应用点的，编号；空的就是不管。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    /// 用哪个浏览器打开。`profile` 是 Chromium 系的用户配置文件夹。
    pub to: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
}
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default)]
pub struct Rules {
    pub rules: Vec<Rule>,
    /// 没有规则的用哪个。
    pub fallback: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
    /// 按住它再点，就自己选；空的是不用。
    pub key: String,
    /// 分流以前的默认浏览器，停的时候换回去。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
}
impl Default for Rules {
    fn default() -> Self {
        Self { rules: vec![], fallback: String::new(), profile: None, key: "option".into(), before: None }
    }
}
/// 没有文件是还没设过；坏了要说，不当成空的写回去。
pub fn read(file: &Path) -> io::Result<Rules> {
    match fs::read(file) {
        Ok(data) => Ok(serde_json::from_slice(&data)?),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Rules::default()),
        Err(error) => Err(error),
    }
}
/// 先写到旁边再改名：点链接时可能正好在读。
pub fn write(rules: &Rules, file: &Path) -> io::Result<()> {
    let draft = file.with_extension(format!("{}.part", std::process::id()));
    fs::write(&draft, serde_json::to_vec(rules)?)?;
    fs::rename(&draft, file).inspect_err(|_| _ = fs::remove_file(&draft))
}

/// 网址的主机和后面那段，小写。浏览器把 `\` 当 `/`，这里也一样，不然能骗过规则。
pub fn parts(url: &str) -> Option<(String, String)> {
    let (scheme, rest) = url.split_once("://")?;
    if !["http", "https"].iter().any(|one| scheme.eq_ignore_ascii_case(one)) {
        return None;
    }
    let end = rest.find(['/', '\\', '?', '#']).unwrap_or(rest.len());
    let host = rest[..end].rsplit('@').next().unwrap_or_default();
    let host = if host.starts_with('[') { host.split_inclusive(']').next().unwrap_or_default() } else { host.split(':').next().unwrap_or_default() };
    let path = rest[end..].split(['?', '#']).next().unwrap_or_default();
    (!host.is_empty()).then(|| (host.trim_end_matches('.').to_lowercase(), path.replace('\\', "/").to_lowercase()))
}
/// 按域名的一段一段对，不会把 `notgithub.com` 当成 `github.com`。
fn fits(pattern: &str, url: &str) -> bool {
    let clean = pattern.trim().to_lowercase();
    let clean = clean.strip_prefix("https://").or_else(|| clean.strip_prefix("http://")).unwrap_or(&clean);
    let Some((host, real)) = parts(url).filter(|_| !clean.is_empty()) else { return false };
    let (name, path) = clean.split_at(clean.find('/').unwrap_or(clean.len()));
    let domain = match name.strip_prefix("*.") {
        Some(root) => host == root || host.ends_with(&format!(".{root}")),
        None => host == name || host.strip_prefix("www.") == Some(name) || name.strip_prefix("www.") == Some(&host),
    };
    let open = path.strip_suffix('*');
    let want = open.unwrap_or(path);
    domain && (want.is_empty() || want == "/" || if open.is_some() { real.starts_with(want) } else { real == want || real.starts_with(&format!("{}/", want.trim_end_matches('/'))) })
}
/// 用哪个浏览器、哪份用户配置。
pub fn target<'a>(rules: &'a Rules, url: &str, from: Option<&str>) -> (&'a str, Option<&'a str>) {
    let some = |text: &'a Option<String>| text.as_deref().filter(|text| !text.is_empty());
    let one = rules.rules.iter().find(|rule| {
        let (site, app) = (some(&rule.site), some(&rule.from));
        (site.is_some() || app.is_some()) && site.is_none_or(|site| fits(site, url)) && app.is_none_or(|app| Some(app) == from)
    });
    one.map_or((&rules.fallback, some(&rules.profile)), |rule| (&rule.to, some(&rule.profile)))
}

/// Chromium 系都把用户配置放在 `%LOCALAPPDATA%\牌子\产品\User Data`，和 `…\牌子\产品\Application\x.exe` 对得上。别的浏览器是空的。
pub fn data_folder(exe: &str, roots: &[String]) -> Option<String> {
    let low = exe.to_lowercase();
    let end = low.rfind("\\application\\")?;
    let root = roots.iter().map(|root| root.trim_end_matches('\\')).find(|root| !root.is_empty() && low.starts_with(&format!("{}\\", root.to_lowercase())))?;
    exe.get(root.len() + 1..end).filter(|part| !part.is_empty()).map(|part| format!("{part}\\User Data"))
}
/// `Local State` 里有哪几份用户配置，按名字排；只有一份的是空的。
pub fn profiles(state: &Value) -> Vec<(String, String)> {
    let mut all: Vec<(String, String)> = state["profile"]["info_cache"].as_object().into_iter().flatten().map(|(folder, about)| (folder.clone(), about["name"].as_str().unwrap_or(folder).to_owned())).collect();
    all.sort_by(|a, b| a.1.cmp(&b.1));
    if all.len() > 1 { all } else { vec![] }
}
/// 给浏览器的参数。用户配置的名字是规则里写的，不能带引号之类；链接只认网址和真有的网页文件，免得被当成别的参数。
pub fn arguments(link: &str, profile: Option<&str>, there: impl Fn(&str) -> bool) -> Option<Vec<String>> {
    let page = [".htm", ".html"].iter().any(|end| link.to_lowercase().ends_with(end));
    let good = parts(link).is_some() || page && link.as_bytes().get(1) == Some(&b':') && there(link);
    let plain = |name: &&str| !name.is_empty() && !name.contains(['"', '\\', '/']);
    good.then(|| profile.filter(plain).map(|name| format!("--profile-directory={name}")).into_iter().chain([link.to_owned()]).collect())
}
/// 用户在小窗里选了“以后都用它”：以前给这个网站定的换掉，新的先看。
pub fn always(rules: &mut Rules, host: &str, to: &str, profile: Option<&str>) {
    rules.rules.retain(|rule| rule.site.as_deref() != Some(host) || rule.from.as_deref().is_some_and(|from| !from.is_empty()));
    rules.rules.insert(0, Rule { site: Some(host.into()), from: None, to: to.into(), profile: profile.map(str::to_owned) });
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn sample() -> Rules {
        serde_json::from_value(json!({ "fallback": "z", "rules": [{ "match": "github.com", "to": "a" }, { "match": "*.corp.com", "to": "b", "profile": "Work" }, { "from": "slack.exe", "to": "c" }, { "match": "x.com/docs*", "to": "d" }, { "match": "https://y.com/a", "to": "e" }, { "to": "never" }] })).unwrap()
    }
    #[test]
    fn sends_each_link_where_it_belongs() {
        let rules = sample();
        for (link, from, want) in [
            ("https://github.com/x", None, "a"), ("https://notgithub.com", None, "z"), ("https://www.github.com", None, "a"), ("https://github.com.evil.com", None, "z"), ("https://a.b.corp.com", None, "b"),
            ("https://corp.com", None, "b"), ("https://q.com", Some("slack.exe"), "c"), ("https://x.com/docs/1", None, "d"), ("https://x.com/other", None, "z"),
            ("HTTPS://u:p@GitHub.com:443?q", None, "a"), ("https://evil.com\\@github.com/", None, "z"), ("https://y.com/a/b", None, "e"), ("https://y.com/ab", None, "z"), (r"C:\a.html", None, "z"),
        ] {
            assert_eq!(target(&rules, link, from).0, want, "{link}");
        }
        assert_eq!(target(&rules, "http://corp.com", None).1, Some("Work"));
    }

    #[test]
    fn keeps_what_the_tool_wrote() {
        let (_keep, base) = crate::tests::scratch("win-links");
        let file = base.join("links.json");
        assert_eq!(read(&file).unwrap(), Rules::default());
        assert_eq!(serde_json::to_value(Rules::default()).unwrap(), json!({ "rules": [], "fallback": "", "key": "option" }));
        let mut rules = sample();
        write(&rules, &file).unwrap();
        assert_eq!(read(&file).unwrap(), rules);
        always(&mut rules, "github.com", "n", Some("P"));
        assert_eq!((rules.rules.len(), target(&rules, "https://github.com", None)), (6, ("n", Some("P"))));
        fs::write(&file, "{").unwrap();
        assert!(read(&file).is_err(), "坏了要说");
        assert_eq!(fs::read_dir(&base).unwrap().count(), 1, "没有剩下写了一半的");
    }

    #[test]
    fn finds_profiles_beside_the_browser() {
        let roots = [r"C:\Program Files (x86)".to_owned(), r"C:\Program Files".into(), r"C:\Users\me\AppData\Local\".into()];
        assert_eq!(data_folder(r"C:\Program Files\Google\Chrome\Application\chrome.exe", &roots).as_deref(), Some(r"Google\Chrome\User Data"));
        assert_eq!(data_folder(r"c:\users\me\appdata\local\Vivaldi\Application\vivaldi.exe", &roots).as_deref(), Some(r"Vivaldi\User Data"));
        assert_eq!((data_folder(r"C:\Program Files\Mozilla Firefox\firefox.exe", &roots), data_folder(r"D:\x\Application\a.exe", &roots)), (None, None));
        let state = |all: Value| profiles(&json!({ "profile": { "info_cache": all } }));
        assert_eq!(state(json!({ "Default": { "name": "私人" }, "Profile 1": { "name": "Work" } })), [("Profile 1".to_owned(), "Work".to_owned()), ("Default".into(), "私人".into())]);
        assert!(state(json!({ "Default": {} })).is_empty() && profiles(&json!({})).is_empty());
    }

    #[test]
    fn a_link_never_becomes_an_option() {
        let ask = |link: &str, profile: Option<&str>| arguments(link, profile, |path| path == r"C:\a.html");
        assert_eq!(ask("https://a.com/?x=\"y", Some("Profile 1")).unwrap(), ["--profile-directory=Profile 1", "https://a.com/?x=\"y"]);
        assert_eq!(ask(r"C:\a.html", Some("..\\x")).unwrap(), [r"C:\a.html"]);
        for bad in ["--load-extension=x", "file:///c:/x", r"C:\没有.html", r"C:\a.exe", "javascript:alert(1)", "https://", ""] {
            assert_eq!(ask(bad, None), None, "{bad}");
        }
    }
}
