//! 替用户分流链接：登记成浏览器、规则、换回原来的。接链接的是 `link_open.rs` 编出来的 `atlas-links.exe`。
//! Windows 不让程序替用户换默认浏览器，只能登记好、打开系统设置那一页，等用户自己选。

use std::{path::{Path, PathBuf}, thread::sleep, time::{Duration, Instant}};

use serde_json::{Value, json};
use windows::{
    Win32::{
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, COINIT_APARTMENTTHREADED},
        UI::{
            Shell::{AL_EFFECTIVE, ApplicationAssociationRegistration, AT_URLPROTOCOL, IApplicationAssociationRegistration, SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify, ShellExecuteW},
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    },
    core::{HSTRING, w},
};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

use super::{
    Job,
    links_hand::{CLIENTS, NAME, TYPE, browsers},
    links_rules::{self, Rules},
    once,
    programs::{self, trouble},
    who::{Com, take},
};
use crate::{Done, Trouble, Work};

fn home(data: &Value) -> Result<PathBuf, Trouble> {
    data["home"].as_str().filter(|home| !home.is_empty()).map(PathBuf::from).ok_or_else(|| trouble("failed:home"))
}
fn file(data: &Value) -> Result<PathBuf, Trouble> {
    Ok(home(data)?.join("links.json"))
}
/// 现在 `kind`（`http`、`https`）交给谁，写的是登记的类型。
fn current(kind: &str) -> Option<String> {
    let _com = Com::new();
    // SAFETY: 组件在这个函数里用完就放，字由 `take` 放
    unsafe {
        let all: IApplicationAssociationRegistration = CoCreateInstance(&ApplicationAssociationRegistration, None, CLSCTX_INPROC_SERVER).ok()?;
        take(all.QueryCurrentDefault(&HSTRING::from(kind), AT_URLPROTOCOL, AL_EFFECTIVE))
    }
}
fn ours() -> bool {
    ["http", "https"].iter().all(|kind| current(kind).as_deref() == Some(TYPE))
}
fn look(data: &Value, _: &Work) -> Done {
    let rules = links_rules::read(&file(data)?)?;
    let all: Vec<Value> = browsers().into_iter().map(|one| json!({
        "id": one.id, "name": one.name, "icon": programs::icon(&one.exe.to_string_lossy(), 40).unwrap_or_default(),
        "profiles": one.profiles.iter().map(|(folder, name)| json!({ "folder": folder, "name": name })).collect::<Vec<_>>(),
    })).collect();
    Ok(json!({ "on": ours(), "rules": rules, "browsers": all }))
}
fn save(data: &Value, _: &Work) -> Done {
    let rules: Rules = serde_json::from_value(data["rules"].clone())?;
    links_rules::write(&rules, &file(data)?)?;
    Ok(Value::Null)
}

/// 把小程序抄进工具自己的文件夹：Atlas 换了位置、更新时都不影响它。一样的就不动，正在用的盖不掉。
fn place(home: &Path) -> Result<PathBuf, Trouble> {
    let from = std::env::current_exe()?.with_file_name("atlas-links.exe");
    let to = home.join("atlas-links.exe");
    let new = std::fs::read(from).map_err(|_| trouble("failed:atlas-links is missing"))?;
    if std::fs::read(&to).is_ok_and(|old| old == new) {
        return Ok(to);
    }
    std::fs::create_dir_all(home)?;
    // 正在运行的能改名、不能盖
    let old = home.join("atlas-links.old.exe");
    _ = std::fs::remove_file(&old);
    _ = std::fs::rename(&to, &old);
    std::fs::write(&to, new)?;
    Ok(to)
}
/// 登记成一个浏览器，只写在这个用户自己的地方，不用管理员。
/// `chinese` 是工具现在的语言，写在命令后面，按住键弹的单子也用它。
fn register(exe: &Path, chinese: bool) -> std::io::Result<()> {
    let (name, note) = if chinese { ("Atlas 链接分流", "按你设置的规则，用相应的浏览器打开链接") } else { ("Atlas Links", "Opens each link in the browser you chose for it") };
    let (command, icon) = (format!("\"{}\" \"%1\" {}", exe.display(), if chinese { "zh" } else { "en" }), format!("{},0", exe.display()));
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let write = |path: &str, all: &[(&str, &str)]| -> std::io::Result<()> {
        let (key, _) = user.create_subkey(path)?;
        all.iter().try_for_each(|(name, value)| key.set_value(name, value))
    };
    let own = format!("{CLIENTS}\\{NAME}");
    let class = format!("Software\\Classes\\{TYPE}");
    write(&class, &[("", name), ("URL Protocol", "")])?;
    write(&format!("{class}\\DefaultIcon"), &[("", &icon)])?;
    write(&format!("{class}\\shell\\open\\command"), &[("", &command)])?;
    write(&own, &[("", name)])?;
    write(&format!("{own}\\DefaultIcon"), &[("", &icon)])?;
    write(&format!("{own}\\shell\\open\\command"), &[("", &format!("\"{}\"", exe.display()))])?;
    write(&format!("{own}\\Capabilities"), &[("ApplicationName", name), ("ApplicationDescription", note), ("ApplicationIcon", &icon)])?;
    write(&format!("{own}\\Capabilities\\StartMenu"), &[("StartMenuInternet", NAME)])?;
    // 网页文件也要写上，不然系统设置里没有“设为默认浏览器”那个按钮
    write(&format!("{own}\\Capabilities\\URLAssociations"), &[("http", TYPE), ("https", TYPE)])?;
    write(&format!("{own}\\Capabilities\\FileAssociations"), &[(".htm", TYPE), (".html", TYPE)])?;
    write(r"Software\RegisteredApplications", &[(NAME, &format!("{own}\\Capabilities"))])?;
    changed();
    Ok(())
}
fn unregister() {
    let user = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(all) = user.open_subkey_with_flags(r"Software\RegisteredApplications", winreg::enums::KEY_SET_VALUE) {
        _ = all.delete_value(NAME);
    }
    _ = user.delete_subkey_all(format!("{CLIENTS}\\{NAME}"));
    _ = user.delete_subkey_all(format!("Software\\Classes\\{TYPE}"));
    changed();
}
fn changed() {
    // SAFETY: 只是告诉系统“打开方式变了”
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
}
/// 打开“默认应用”。Windows 11 能直接到这个应用那一页，别的停在总的那一页。
fn settings(name: Option<&str>) {
    let link = name.map_or("ms-settings:defaultapps".to_owned(), |name| format!("ms-settings:defaultapps?registeredAppUser={name}"));
    let _com = Com::of(COINIT_APARTMENTTHREADED);
    // SAFETY: 字活到叫完
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(link), None, None, SW_SHOWNORMAL) };
}
/// 等用户选。
fn wait(work: &Work, seconds: u64, until: impl Fn() -> bool) -> Result<bool, Trouble> {
    let end = Instant::now() + Duration::from_secs(seconds);
    let mut look = Instant::now();
    while Instant::now() < end {
        if work.stopped() {
            return Err(trouble("failed:stopped"));
        }
        if Instant::now() >= look {
            if until() {
                return Ok(true);
            }
            look = Instant::now() + Duration::from_secs(1);
        }
        sleep(Duration::from_millis(100));
    }
    Ok(false)
}
fn handle(data: &Value, work: &Work) -> Done {
    let file = file(data)?;
    let mut rules = links_rules::read(&file)?;
    // 记下原来的，停的时候告诉用户换回哪个
    if let Some(now) = current("https").filter(|now| now != TYPE) {
        let id = browsers().into_iter().find(|one| one.types.contains(&now)).map(|one| one.id).unwrap_or_default();
        if rules.fallback.is_empty() {
            (rules.fallback, rules.profile) = (if id.is_empty() { "msedge.exe".into() } else { id.clone() }, None);
        }
        if !id.is_empty() {
            rules.before = Some(id);
        }
    }
    links_rules::write(&rules, &file)?;
    register(&place(&home(data)?)?, data["language"].as_str().is_some_and(|language| language.starts_with("zh"))).map_err(|_| trouble("failed:links.register"))?;
    if ours() {
        return Ok(Value::Null);
    }
    settings(Some(NAME));
    if wait(work, 120, ours)? { Ok(Value::Null) } else { Err(trouble("failed:links.choose")) }
}
/// 换回去也要用户自己选。选好以后才撤掉登记，不然点链接会没有反应。
fn release(data: &Value, work: &Work) -> Done {
    let free = || ["http", "https"].iter().all(|kind| current(kind).as_deref() != Some(TYPE));
    if !free() {
        settings(None);
        // 停用工具以前叫的，Atlas 最多等一分钟
        if !wait(work, 50, free)? {
            return Err(trouble("failed:links.choose"));
        }
    }
    unregister();
    if let Ok(home) = home(data) {
        _ = std::fs::remove_file(home.join("atlas-links.exe"));
        _ = std::fs::remove_file(home.join("atlas-links.old.exe"));
    }
    Ok(Value::Null)
}

pub const JOBS: &[Job] = &[once("links.look", look), once("links.save", save), once("links.handle", handle), once("links.release", release)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{idle, scratch};

    /// 不登记、不打开设置，只看和存自己的文件。
    #[test]
    fn looks_and_saves_without_touching_the_system() {
        let (_keep, base) = scratch("win-links-work");
        let now = look(&json!({ "home": base }), &idle()).unwrap();
        assert_eq!((&now["on"], &now["rules"]["key"]), (&json!(false), &json!("option")));
        assert!(now["browsers"].as_array().unwrap().iter().all(|one| one["id"].as_str().unwrap().ends_with(".exe") && one["id"] != "iexplore.exe"));
        let rules = json!({ "rules": [{ "match": "a.com", "to": "msedge.exe" }], "fallback": "chrome.exe", "key": "" });
        save(&json!({ "home": base, "rules": rules }), &idle()).unwrap();
        assert_eq!(look(&json!({ "home": base }), &idle()).unwrap()["rules"], rules);
        assert!(save(&json!({ "home": base, "rules": { "rules": [{}] } }), &idle()).is_err() && look(&json!({}), &idle()).is_err());
        assert!(browsers().iter().all(|one| one.exe.is_file()));
    }
}
