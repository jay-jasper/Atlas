//! 收进待办的东西从哪来、怎么回去：最前面是哪个应用和网页；打开、在访达里显示、看文件还在不在。
use std::path::Path;

use serde_json::{Value, json};
use tool::{Problem, Result, given, once, open_file, open_link, reveal};

fn there(path: &str) -> Result<()> {
    if Path::new(path).exists() { Ok(()) } else { Err(Problem::new("文件不在这台电脑上原来的地方了", "The file isn’t where it was on this computer")) }
}
/// 应用编号只有字母、数字、点和横线，不会被当成别的参数。
fn is_app(id: &str) -> bool {
    id.starts_with(|c: char| c.is_ascii_alphanumeric()) && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}
fn open(what: &str) -> Result<Value> {
    if let Some(id) = what.strip_prefix("app:").filter(|id| cfg!(target_os = "macos") && is_app(id)) {
        let done = tool::run("/usr/bin/open", &["-b", id])?.ok;
        return if done { Ok(json!(true)) } else { Err(Problem::new("这个应用不在这台电脑上", "That app isn’t on this computer")) };
    }
    // 带用户去系统设置里打开提醒事项
    #[cfg(target_os = "macos")]
    if what.starts_with("x-apple.systempreferences:") {
        return Ok(json!(tool::run("/usr/bin/open", &[what])?.ok));
    }
    if what.starts_with("https://") || what.starts_with("http://") {
        return open_link(what);
    }
    if Path::new(what).is_absolute() {
        there(what)?;
        return Ok(json!(open_file(Path::new(what))?));
    }
    Err(Problem::new("这个打不开", "This can’t be opened"))
}

#[cfg(any(target_os = "macos", test))]
/// `lsappinfo` 写的：`"名字" ASN:…`，下面几行里有 `bundleID="编号"`。
fn parse(text: &str) -> Option<(String, String)> {
    let id = text.split_once("bundleID=\"")?.1.split_once('"')?.0;
    let name = text.trim_start().strip_prefix('"').and_then(|rest| rest.split_once("\" ASN:")).map_or(id, |(name, _)| name);
    is_app(id).then(|| (id.to_owned(), name.to_owned()))
}
/// 正在用的应用，不用权限。`page` 时再问浏览器开着哪一页，系统会问用户肯不肯。
#[cfg(target_os = "macos")]
fn front(page: bool) -> Result<Value> {
    let ask = |args: &[&str]| -> Result<String> { Ok(tool::run("/usr/bin/lsappinfo", args)?.out) };
    let one = ask(&["front"])?;
    let Some((id, name)) = parse(&ask(&["info", "-only", "bundleid", "-only", "LSDisplayName", one.trim()])?) else { return Ok(Value::Null) };
    if page && let Some(script) = page_script(&id) {
        let out = tool::run("/usr/bin/osascript", &["-e", &script])?;
        if let Some((link, title)) = out.out.trim_end().split_once('\n').filter(|(link, _)| link.starts_with("http")) {
            return Ok(json!({ "source": link, "name": if title.is_empty() { link } else { title } }));
        }
    }
    Ok(json!({ "source": format!("app:{id}"), "name": name }))
}
// shortcut: Windows 上不记是从哪个应用来的，等在真机上能试了再加
#[cfg(not(target_os = "macos"))]
fn front(_page: bool) -> Result<Value> {
    Ok(Value::Null)
}
#[cfg(any(target_os = "macos", test))]
/// 火狐没有给别的程序问网址的办法。
fn page_script(id: &str) -> Option<String> {
    const CHROMES: [&str; 6] = ["com.google.Chrome", "com.microsoft.edgemac", "com.brave.Browser", "com.vivaldi.Vivaldi", "company.thebrowser.Browser", "org.chromium.Chromium"];
    let (tab, title) = if id.starts_with("com.apple.Safari") { ("current tab", "name") } else if CHROMES.iter().any(|one| id.starts_with(one)) { ("active tab", "title") } else { return None };
    Some(format!("tell application id \"{id}\"\nset t to {tab} of front window\nreturn (URL of t) & linefeed & ({title} of t)\nend tell"))
}

fn main() {
    once(&[
        ("front", |args| front(args.first().is_some_and(|how| how == "page"))),
        ("open", |args| open(args.first().map_or("", String::as_str))),
        ("reveal", |args| {
            there(args.first().map_or("", String::as_str))?;
            reveal(&args[..1])
        }),
        // 哪些文件不在了
        ("gone", |_| {
            let all: Value = serde_json::from_str(&given()?)?;
            Ok(json!(all.as_array().into_iter().flatten().filter_map(Value::as_str).filter(|path| !Path::new(path).exists()).collect::<Vec<_>>()))
        }),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_the_front_app() {
        let info = "\"访达\" ASN:0x0-0x38038: (in front) \n    bundleID=\"com.apple.finder\"\n    bundle path=[ NULL ] \n";
        assert_eq!(parse(info), Some(("com.apple.finder".into(), "访达".into())));
        assert_eq!(parse(&info.replace("\"访达\"", "[ NULL ] ")).map(|(_, name)| name).as_deref(), Some("com.apple.finder"));
        assert_eq!(parse("[ NULL ]  ASN:0x0-0x1: \n    bundleID=[ NULL ] \n"), None);
    }
    #[test]
    fn only_opens_what_it_should() {
        assert!(is_app("com.apple.Notes") && !is_app("-a") && !is_app("com.x\" evil") && !is_app(""));
        assert!(open("file:///etc/hosts").is_err() && open("javascript:1").is_err() && open("app:-a Terminal").is_err());
        assert!(page_script("com.google.Chrome").is_some_and(|s| s.contains("active tab")) && page_script("org.mozilla.firefox").is_none());
    }
}
