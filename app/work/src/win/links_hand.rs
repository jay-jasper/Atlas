//! 装了哪些浏览器，和把链接交给它。`atlas-work` 和接链接的小程序 `atlas-links` 两边都用。

use std::{collections::HashSet, path::{Path, PathBuf}, process::Command};

use winreg::{RegKey, enums::*};

use super::links_rules;

/// 登记用的名字。
pub const NAME: &str = "AtlasLinks";
pub const TYPE: &str = "AtlasLinks.Url";
pub const CLIENTS: &str = r"Software\Clients\StartMenuInternet";

pub struct Browser {
    /// 小写的程序文件名，例如 `msedge.exe`，和别处的应用编号一样。
    pub id: String,
    pub name: String,
    pub exe: PathBuf,
    /// 它登记的链接类型，用来认现在的默认浏览器。
    pub types: Vec<String>,
    /// 文件夹和名字；只有一份的是空的。
    pub profiles: Vec<(String, String)>,
}
fn var(name: &str) -> String {
    std::env::var(name).unwrap_or_default()
}
/// 登记过自己是浏览器的。商店版的浏览器不在这里登记，列不出来。
pub fn browsers() -> Vec<Browser> {
    let (mut seen, mut all) = (HashSet::new(), vec![]);
    for (root, view) in [(HKEY_CURRENT_USER, 0), (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY), (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY)] {
        let Ok(list) = RegKey::predef(root).open_subkey_with_flags(CLIENTS, KEY_READ | view) else { continue };
        for key in list.enum_keys().flatten().filter(|key| key != NAME) {
            let read = |path: &str, name: &str| list.open_subkey_with_flags(format!("{key}\\{path}"), KEY_READ | view).ok()?.get_value::<String, _>(name).ok();
            let Some(command) = read(r"shell\open\command", "") else { continue };
            let exe = PathBuf::from(command.trim().trim_matches('"'));
            let id = exe.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
            // IE 只会转去开 Edge
            if !exe.is_file() || id == "iexplore.exe" || !seen.insert(id.clone()) {
                continue;
            }
            let name = read("Capabilities", "ApplicationName").filter(|name| !name.starts_with('@')).or_else(|| read("", "")).filter(|name| !name.is_empty()).unwrap_or_else(|| key.clone());
            let types = ["https", "http"].iter().filter_map(|kind| read(r"Capabilities\URLAssociations", kind)).collect();
            all.push(Browser { profiles: profiles(&exe), id, name, exe, types });
        }
    }
    all
}
fn profiles(exe: &Path) -> Vec<(String, String)> {
    let roots = ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"].map(var);
    let state = links_rules::data_folder(&exe.to_string_lossy(), &roots).and_then(|folder| std::fs::read(PathBuf::from(var("LOCALAPPDATA")).join(folder).join("Local State")).ok());
    state.and_then(|state| serde_json::from_slice(&state).ok()).map(|state| links_rules::profiles(&state)).unwrap_or_default()
}
/// 交给选好的浏览器。它卸载了就依次用以前的、Edge、随便一个，链接不能丢。`there` 是有没有这个文件。
#[allow(dead_code)] // 只有 `atlas-links` 用
pub fn hand(link: &str, to: &str, profile: Option<&str>, before: Option<&str>) -> bool {
    let all = browsers();
    let find = |id: &str| all.iter().find(|one| one.id == id);
    let Some(one) = find(to).or_else(|| find(before?)).or_else(|| find("msedge.exe")).or(all.first()) else { return false };
    // 换了浏览器，用户配置就对不上了；不是 Chromium 系的也不认这个参数
    let profile = profile.filter(|name| one.id == to && one.profiles.iter().any(|(folder, _)| folder == name));
    let Some(words) = links_rules::arguments(link, profile, |path| Path::new(path).is_file()) else { return false };
    Command::new(&one.exe).args(words).spawn().is_ok()
}
