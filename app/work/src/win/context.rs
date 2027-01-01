//! 资源管理器右键菜单里的几项，和 `src/menus.rs`（访达）对应。规则在 `context_rules.rs`，点了以后运行的是 `menu_main.rs`。没在真机上跑过。

use std::{collections::BTreeSet, path::PathBuf};

use serde_json::{Value, json};
use winreg::{RegKey, enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ}};

use super::{Job, context_rules::{Action, Does, Entry, Item, MOST, entries}, menu_keys, once};
use crate::{Done, Trouble, Work};

/// 谁的。由 Atlas 写进来，不是工具自己说的。
fn owner(data: &Value) -> Result<&str, Trouble> {
    data["tool"].as_str().filter(|tool| !tool.is_empty()).ok_or_else(|| Trouble("unsupported:".into()))
}
fn list(data: &Value, _: &Work) -> Done {
    let all: BTreeSet<String> = menu_keys::mine(&menu_keys::root()?, Some(owner(data)?)).into_iter().map(|one| one.item).collect();
    Ok(json!(all))
}

/// 一个应用的程序在哪。`apps` 是 Atlas 按编号找好的（`{编号: 位置}`）；没给的在系统登记过的里面找。
fn program(data: &Value, id: &str) -> Option<String> {
    if let Some(place) = data["apps"][id].as_str().filter(|place| place.to_lowercase().ends_with(".exe")) {
        return Some(place.to_owned());
    }
    let there = |path: PathBuf| path.exists().then(|| path.to_string_lossy().into_owned());
    let under = |name: &str, rest: &str| std::env::var_os(name).map(|base| PathBuf::from(base).join(rest));
    let id = id.to_lowercase();
    // 终端是商店应用，不收参数；它自带的 `wt.exe` 收
    if id == "wt.exe" || id.starts_with("microsoft.windowsterminal") {
        return under("LOCALAPPDATA", r"Microsoft\WindowsApps\wt.exe").filter(|path| path.symlink_metadata().is_ok()).map(|path| path.to_string_lossy().into_owned());
    }
    match id.as_str() {
        "cmd.exe" => under("SystemRoot", r"System32\cmd.exe").and_then(there),
        "powershell.exe" => under("SystemRoot", r"System32\WindowsPowerShell\v1.0\powershell.exe").and_then(there),
        _ if id.ends_with(".exe") => [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE].into_iter().find_map(|root| {
            let key = RegKey::predef(root).open_subkey_with_flags(format!(r"Software\Microsoft\Windows\CurrentVersion\App Paths\{id}"), KEY_READ).ok()?;
            there(key.get_value::<String, _>("").ok()?.trim_matches('"').into())
        }),
        _ => None,
    }
}
/// 这一项要写的几处。应用没装的那条不放。
fn wanted(data: &Value, tool: &str, item: &Item, runner: &str) -> Vec<Entry> {
    let program = match &item.action {
        Action::Open { open, folder } => match program(data, open) {
            Some(program) => Some(program),
            // 别的商店应用由系统按编号打开文件；打开文件夹它们多半不会
            None if open.contains('!') && !folder => None,
            None => return vec![],
        },
        _ => None,
    };
    let icon = program.clone().unwrap_or_else(|| runner.to_owned());
    entries(tool, item, &Does { action: item.action.clone(), program, zh: data["language"].as_str().is_some_and(|tag| tag.starts_with("zh")) }, runner, &icon)
}
/// 换成这几项，返回有没有变。
fn apply(root: &RegKey, tool: &str, all: &[Entry]) -> Result<bool, Trouble> {
    let old = menu_keys::mine(root, Some(tool));
    let mut changed = false;
    for entry in all {
        changed |= menu_keys::put(root, entry)?;
    }
    for one in old.iter().filter(|one| !all.iter().any(|entry| entry.class == one.class && entry.key == one.key)) {
        menu_keys::remove(root, one)?;
        changed = true;
    }
    Ok(changed)
}
fn install(data: &Value, work: &Work) -> Done {
    let tool = owner(data)?;
    let items: Vec<Item> = serde_json::from_value(data["items"].clone()).map_err(|_| Trouble("failed:menuItem".into()))?;
    if items.len() > MOST {
        return Err(Trouble(format!("limit:{MOST}")));
    }
    if let Some(bad) = items.iter().find(|item| !item.is_fine()) {
        return Err(Trouble(format!("failed:menuItem {}", bad.id)));
    }
    if items.iter().map(|item| item.id.to_lowercase()).collect::<BTreeSet<_>>().len() < items.len() {
        return Err(Trouble("failed:menuItem".into()));
    }
    // 和 `atlas-work.exe` 放在一起
    let runner = std::env::current_exe()?.with_file_name("atlas-menu.exe");
    if !items.is_empty() && !runner.exists() {
        return Err(Trouble("failed:atlas-menu is missing".into()));
    }
    let runner = super::shelf_rules::usual(&runner.to_string_lossy());
    let all: Vec<Entry> = items.iter().flat_map(|item| wanted(data, tool, item, &runner)).collect();
    if apply(&menu_keys::root()?, tool, &all)? {
        menu_keys::refresh();
    }
    list(data, work)
}
fn clear(data: &Value, _: &Work) -> Done {
    if apply(&menu_keys::root()?, owner(data)?, &[])? {
        menu_keys::refresh();
    }
    Ok(Value::Null)
}

pub const JOBS: &[Job] = &[once("menus.list", list), once("menus.install", install), once("menus.clear", clear)];

#[cfg(test)]
mod tests {
    use super::*;

    /// 全在自己新建的一个键里，不碰真的菜单，做完整个删掉。
    #[test]
    fn puts_changes_and_takes_away_only_its_own() {
        let name = format!(r"Software\AtlasTest-{}", std::process::id());
        let user = RegKey::predef(HKEY_CURRENT_USER);
        let (root, _) = user.create_subkey(&name).unwrap();
        root.create_subkey(r"*\shell\Atlas.自己加的").unwrap();
        let build = |items: Value| -> Vec<Entry> { serde_json::from_value::<Vec<Item>>(items).unwrap().iter().flat_map(|item| wanted(&json!({ "language": "zh", "apps": { "x.exe": r"C:\x.exe" } }), "atlas.menu", item, r"C:\atlas-menu.exe")).collect() };
        let first = build(json!([{ "id": "terminal", "title": "在终端打开", "action": { "open": "x.exe", "folder": true } }, { "id": "a", "title": "一项", "action": { "copy": "name" } }, { "id": "no", "title": "没装", "action": { "open": "没有.exe" } }]));
        assert_eq!(first.len(), 5, "没装的不放");
        assert!(apply(&root, "atlas.menu", &first).unwrap() && !apply(&root, "atlas.menu", &first).unwrap(), "没变就不动");
        assert!(apply(&root, "x.other", &entries("x.other", &serde_json::from_value(json!({ "id": "b", "title": "别人", "action": { "copy": "path" } })).unwrap(), &Does { action: Action::Create { create: "txt".into(), name: "x".into() }, program: None, zh: true }, "r", "i")).unwrap());
        let ids = |tool: Option<&str>| menu_keys::mine(&root, tool).into_iter().map(|one| one.item).collect::<BTreeSet<_>>().into_iter().collect::<Vec<_>>();
        assert_eq!((ids(Some("atlas.menu")), ids(None)), (vec!["a".to_owned(), "terminal".into()], vec!["a".to_owned(), "b".into(), "terminal".into()]));
        assert!(apply(&root, "atlas.menu", &build(json!([{ "id": "a", "title": "改过", "action": { "copy": "name" } }]))).unwrap());
        assert_eq!(ids(Some("atlas.menu")), ["a"]);
        assert!(apply(&root, "atlas.menu", &[]).unwrap());
        assert_eq!((ids(Some("atlas.menu")).len(), ids(Some("x.other")).len()), (0, 1));
        assert!(root.open_subkey(r"*\shell\Atlas.自己加的").is_ok(), "没有记号的不碰");
        user.delete_subkey_all(&name).unwrap();
    }
}
