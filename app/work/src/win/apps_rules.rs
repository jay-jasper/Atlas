//! 认应用、读注册表里那些字的规则，只算不碰系统。

use std::path::{Path, PathBuf};

use pinyin::ToPinyin;

/// 系统文件夹里也有用户自己开着用的，只有这几个能请它退出、能结束；别的结束了桌面、登录会没。
const OPEN: &[&str] = &["notepad.exe", "mspaint.exe", "write.exe", "calc.exe", "cmd.exe", "powershell.exe", "regedit.exe", "mmc.exe", "charmap.exe", "snippingtool.exe", "magnify.exe", "osk.exe", "msinfo32.exe", "resmon.exe", "perfmon.exe", "taskmgr.exe", "systemsettings.exe", "mstsc.exe"];
fn file(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or_default()
}
/// 是不是系统自己的程序。看不到放在哪的，多半也是。
pub fn is_system(path: &str, windows: &str) -> bool {
    let (path, windows) = (path.to_lowercase(), windows.to_lowercase());
    path.is_empty() || path.starts_with(&format!("{}\\", windows.trim_end_matches('\\'))) && !OPEN.contains(&file(&path))
}

/// 系统画的图标是“蓝绿红透明”，颜色按透明度乘过；换成 PNG 要的。老图标没写透明，全当不透明。
pub fn straight(mut pixels: Vec<u8>) -> Vec<u8> {
    let plain = pixels.chunks_exact(4).all(|one| one[3] == 0);
    for one in pixels.chunks_exact_mut(4) {
        one.swap(0, 2);
        if plain {
            one[3] = 255;
        } else if one[3] > 0 {
            let alpha = u16::from(one[3]);
            one[..3].iter_mut().for_each(|c| *c = (u16::from(*c) * 255 / alpha).min(255) as u8);
        }
    }
    pixels
}

/// `%ProgramFiles%\x` 换成真的位置；没有这个变量就原样留着。
pub fn expand(text: &str, get: impl Fn(&str) -> Option<String>) -> String {
    let parts: Vec<&str> = text.split('%').collect();
    let mut out = parts[0].to_owned();
    let mut n = 1;
    while n < parts.len() {
        match get(parts[n]).filter(|_| n + 1 < parts.len() && !parts[n].is_empty()) {
            Some(value) => {
                out += &value;
                out += parts[n + 1];
                n += 2;
            }
            None => {
                out.push('%');
                out += parts[n];
                n += 1;
            }
        }
    }
    out
}
/// 登记的卸载命令拆成程序和后面的参数。很多没加引号，路径里又有空格，所以一段段试到真有这个文件。
pub fn split(line: &str, there: impl Fn(&str) -> bool) -> Option<(String, String)> {
    let line = line.trim();
    if let Some(rest) = line.strip_prefix('"') {
        let (program, rest) = rest.split_once('"')?;
        return (!program.trim().is_empty()).then(|| (program.trim().to_owned(), rest.trim().to_owned()));
    }
    let ends = line.match_indices(' ').map(|(at, _)| at).chain([line.len()]);
    for at in ends {
        let program = line[..at].trim_end();
        if !program.is_empty() && there(program) {
            return Some((program.to_owned(), line[at..].trim().to_owned()));
        }
    }
    // 文件不在，或者只写了名字，例如 `MsiExec.exe /X{…}`
    let first = line.split(' ').next().filter(|one| !one.is_empty())?;
    Some((first.to_owned(), line[first.len()..].trim().to_owned()))
}
/// 系统安装器装的，登记里写的常常是“修改”而不是“卸载”，所以只取编号，自己写成卸载。
pub fn msi_code(line: &str) -> Option<String> {
    let low = line.to_lowercase();
    if !low.contains("msiexec") {
        return None;
    }
    let at = line.find('{')?;
    let code = line.get(at..at + 38)?;
    (code.ends_with('}') && code[1..37].chars().all(|c| c.is_ascii_hexdigit() || c == '-')).then(|| code.to_owned())
}
/// `C:\a.exe,-3`、`"C:\a.exe",0` 里的文件。
pub fn icon_file(text: &str) -> &str {
    let text = text.trim();
    let text = text.rsplit_once(',').filter(|(_, n)| n.trim().parse::<i32>().is_ok()).map_or(text, |(file, _)| file);
    text.trim().trim_matches('"')
}

/// 是它自己的文件夹，不是大家共用的那几层。量大小、找程序只在自己的里面。
pub fn own_folder(folder: &str, shared: &[String]) -> bool {
    let plain = |text: &str| text.trim().trim_matches('"').trim_end_matches(['\\', '/']).to_lowercase();
    let folder = plain(folder);
    let deep = folder.as_bytes().get(1) == Some(&b':') && folder.len() > 3 && !folder.contains("\\..");
    deep && !shared.iter().map(|one| plain(one)).any(|one| !one.is_empty() && (one == folder || one.starts_with(&format!("{folder}\\"))))
}
/// 去掉名字后面的版本和括号，例如 `7-Zip 24.08 (x64)`。
pub fn bare(name: &str) -> String {
    let name = name.split(['(', '（']).next().unwrap_or_default().to_lowercase();
    let version = |word: &str| word.trim_start_matches('v').starts_with(|c: char| c.is_ascii_digit()) && word.trim_start_matches('v').chars().all(|c| c.is_ascii_digit() || c == '.');
    let mut words: Vec<&str> = name.split_whitespace().collect();
    while words.len() > 1 && words.last().is_some_and(|word| version(word) || ["-", "x64", "x86", "version"].contains(word)) {
        words.pop();
    }
    words.join(" ")
}
/// 看名字就是用来卸载、安装、更新的。
fn removes(path: &str) -> bool {
    let name = file(path).to_lowercase();
    ["unins", "setup", "install", "msiexec", "rundll32", "update.exe", "updater", "maintenance"].iter().any(|word| name.contains(word))
}
/// 一条卸载登记对应哪个程序。登记里没有直说，所以看开始菜单里哪个在它的文件夹里、哪个和它同名，最后才看图标。
/// `menu` 是开始菜单里的名字和程序。
pub fn program<'a>(name: &str, folder: Option<&str>, icon: &'a str, menu: &'a [(String, String)], windows: &str) -> Option<&'a str> {
    let wanted = bare(name);
    let inside = folder.map(|folder| format!("{}\\", folder.trim_end_matches('\\').to_lowercase()));
    let good = |target: &str| target.to_lowercase().ends_with(".exe") && !removes(target) && !is_system(target, windows);
    let score = |(title, target): &(String, String)| {
        let title = bare(title);
        let near = if title == wanted { 3 } else if wanted.starts_with(&title) || title.starts_with(&wanted) { 2 } else { 0 };
        let mine = inside.as_ref().is_some_and(|folder| target.to_lowercase().starts_with(folder.as_str()));
        if mine { 10 + near } else if near == 3 && inside.is_none() { near } else { 0 }
    };
    let best = menu.iter().filter(|one| good(&one.1)).map(|one| (score(one), one)).filter(|(score, _)| *score > 0).max_by_key(|(score, one)| (*score, std::cmp::Reverse(one.0.len())));
    best.map(|(_, one)| one.1.as_str()).or_else(|| Some(icon_file(icon)).filter(|file| good(file)))
}

/// 系统记着从开始菜单、资源管理器打开过哪些，名字错开十三位写。前面可能有系统文件夹的编号，留后面那段就认得出。
pub fn unscramble(name: &str) -> String {
    let turn = |c: char, first: u8| char::from((c as u8 - first + 13) % 26 + first);
    let text: String = name.chars().map(|c| if c.is_ascii_lowercase() { turn(c, b'a') } else if c.is_ascii_uppercase() { turn(c, b'A') } else { c }).collect();
    let rest = text.strip_prefix('{').and_then(|rest| rest.split_once('}')).map(|(_, rest)| rest.to_owned());
    rest.filter(|rest| rest.starts_with('\\')).unwrap_or(text).to_lowercase()
}
/// 那一条里上次打开的时间，1970 年以来的毫秒；没有是空的。
pub fn opened(data: &[u8]) -> Option<u64> {
    let at = u64::from_le_bytes(data.get(60..68)?.try_into().ok()?);
    (at / 10_000).checked_sub(11_644_473_600_000).filter(|at| *at > 0)
}

/// 用来找的：名字、全拼、首字母。
pub fn searchable(text: &str) -> String {
    let spelled: String = text.chars().map(|c| c.to_pinyin().map_or_else(|| c.to_lowercase().collect(), |sound| format!(" {} ", sound.plain()))).collect();
    let words: Vec<&str> = spelled.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty()).collect();
    format!("{}\n{}\n{}", text.to_lowercase(), words.concat(), words.iter().filter_map(|word| word.chars().next()).collect::<String>())
}

/// 一个文件夹占多大。替身不跟着走；工具不要了就停，返回空的。看不了的那几个不算。
pub fn measure(place: &Path, stopped: &dyn Fn() -> bool) -> Option<u64> {
    let about = place.symlink_metadata().ok()?;
    if !about.is_dir() {
        return Some(about.len());
    }
    std::fs::read_dir(place).ok()?;
    let (mut total, mut left): (u64, Vec<PathBuf>) = (0, vec![place.into()]);
    while let Some(folder) = left.pop() {
        if stopped() {
            return None;
        }
        for one in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let Ok(about) = one.metadata() else { continue };
            if about.is_dir() { left.push(one.path()) } else if about.is_file() { total += about.len() }
        }
    }
    Some(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaves_the_system_alone() {
        for bad in ["", r"C:\Windows\System32\csrss.exe", r"c:\windows\explorer.exe", r"C:\WINDOWS\SystemApps\x\StartMenuExperienceHost.exe", r"C:\Windows\System32\conhost.exe"] {
            assert!(is_system(bad, r"C:\Windows"), "{bad}");
        }
        for good in [r"C:\Program Files\a\csrss.exe", r"C:\Windows\System32\notepad.exe", r"C:\WindowsOld\a.exe"] {
            assert!(!is_system(good, r"C:\Windows\"), "{good}");
        }
    }

    #[test]
    fn colors_come_out_right() {
        assert_eq!(straight(vec![0, 0, 128, 128, 10, 20, 30, 255, 0, 0, 0, 0]), [255, 0, 0, 128, 30, 20, 10, 255, 0, 0, 0, 0]);
        assert_eq!(straight(vec![1, 2, 3, 0]), [3, 2, 1, 255], "老图标没写透明");
    }

    #[test]
    fn fills_in_folders() {
        let get = |name: &str| (name == "ProgramFiles").then(|| r"C:\P F".to_owned());
        assert_eq!(expand(r"%ProgramFiles%\a\%x%\100%", get), r"C:\P F\a\%x%\100%");
        assert_eq!((expand("", get), expand("%%", get), expand("a%ProgramFiles", get)), (String::new(), "%%".into(), "a%ProgramFiles".into()));
    }

    #[test]
    fn takes_uninstall_commands_apart() {
        let there = |path: &str| [r"C:\Program Files\A B\unins000.exe", r"C:\x.exe"].contains(&path);
        let ask = |line: &str| split(line, there).map(|(a, b)| format!("{a}|{b}")).unwrap_or_default();
        assert_eq!(ask(r#""C:\Program Files\A B\unins000.exe" /SILENT "x y""#), r#"C:\Program Files\A B\unins000.exe|/SILENT "x y""#);
        assert_eq!(ask(r"C:\Program Files\A B\unins000.exe /x"), r"C:\Program Files\A B\unins000.exe|/x");
        assert_eq!(ask(r"C:\Program Files\A B\unins000.exe"), r"C:\Program Files\A B\unins000.exe|");
        assert_eq!(ask("MsiExec.exe /I{A}"), "MsiExec.exe|/I{A}");
        assert_eq!((ask(""), ask("\"\" /x"), ask("\"C:\\没关上")), (String::new(), String::new(), String::new()));
    }

    #[test]
    fn asks_the_installer_to_remove_not_change() {
        let code = "{90160000-008C-0000-1000-0000000FF1CE}";
        assert_eq!(msi_code(&format!("MsiExec.exe /I{code}")).as_deref(), Some(code));
        for bad in [format!("C:\\a.exe {code}"), "msiexec /x{12}".into(), "msiexec /x a.msi".into(), "msiexec /x{90160000-008C-0000-1000-0000000FF1C& calc}".into(), "msiexec {中文中文中文中文中文中文中文}".into()] {
            assert_eq!(msi_code(&bad), None, "{bad}");
        }
    }

    #[test]
    fn a_shared_folder_belongs_to_nobody() {
        let shared = [r"C:\Program Files".to_owned(), r"C:\Users\me\AppData\Local\Programs".into(), String::new()];
        for bad in ["", r"C:\", "C:", r"C:\Program Files\", r"C:\Users", r"C:\Users\me", r"\\nas\x", r"C:\a\.."] {
            assert!(!own_folder(bad, &shared), "{bad}");
        }
        assert!(own_folder(r#""C:\Program Files\7-Zip\""#, &shared) && own_folder(r"D:\Games", &shared));
    }

    #[test]
    fn finds_the_program_behind_an_entry() {
        let menu: Vec<(String, String)> = [("7-Zip File Manager", r"C:\Program Files\7-Zip\7zFM.exe"), ("7-Zip Help", r"C:\Program Files\7-Zip\7-zip.chm"), ("画图", r"C:\Draw\draw.exe"), ("画图 帮手", r"C:\Draw\help.exe"), ("Uninstall", r"C:\Draw\unins000.exe"), ("Notepad", r"C:\Windows\System32\notepad.exe")].map(|(a, b)| (a.into(), b.into())).into();
        let ask = |name: &str, folder: Option<&str>, icon: &str| program(name, folder, icon, &menu, r"C:\Windows").map(str::to_owned);
        assert_eq!(ask("7-Zip 24.08 (x64)", Some(r"C:\Program Files\7-Zip\"), ""), Some(r"C:\Program Files\7-Zip\7zFM.exe".into()));
        assert_eq!(ask("画图 v3.1", None, ""), Some(r"C:\Draw\draw.exe".into()));
        assert_eq!(ask("画图", Some(r"C:\Draw"), ""), Some(r"C:\Draw\draw.exe".into()));
        assert_eq!(ask("别的", Some(r"C:\Else"), r#""C:\Else\else.exe",0"#), Some(r"C:\Else\else.exe".into()));
        assert_eq!((ask("别的", None, r"C:\Windows\Installer\{1}\a.exe"), ask("别的", None, r"C:\Else\unins000.exe,0"), ask("画图", Some(r"C:\Other"), "")), (None, None, None));
    }

    #[test]
    fn reads_when_it_was_last_opened() {
        assert_eq!(unscramble(r"{6Q809377-6NS0-444O-8957-N3773S02200R}\7-Mvc\7mSZ.rkr"), r"\7-zip\7zfm.exe");
        assert_eq!((unscramble("Zvpebfbsg.K!Ncc"), unscramble(r"P:\n.rkr")), ("microsoft.x!app".into(), r"c:\a.exe".into()));
        let mut data = vec![0; 72];
        assert_eq!((opened(&data), opened(&[1; 8])), (None, None));
        data[60..68].copy_from_slice(&((1_700_000_000_000u64 + 11_644_473_600_000) * 10_000).to_le_bytes());
        assert_eq!(opened(&data), Some(1_700_000_000_000));
    }

    #[test]
    fn can_be_found_by_sound() {
        assert_eq!(searchable("微信 Dev-Tools"), "微信 dev-tools\nweixindevtools\nwxdt");
        assert_eq!((icon_file(r#""C:\a, b.exe",-12"#), icon_file(r"C:\a, b.ico")), (r"C:\a, b.exe", r"C:\a, b.ico"));
    }

    #[test]
    fn weighs_a_folder() {
        let (_keep, base) = crate::tests::scratch("win-weigh");
        std::fs::create_dir_all(base.join("里")).unwrap();
        std::fs::write(base.join("a"), [0; 10]).unwrap();
        std::fs::write(base.join("里/b"), [0; 5]).unwrap();
        assert_eq!((measure(&base, &|| false), measure(&base.join("a"), &|| false), measure(&base, &|| true), measure(&base.join("没有"), &|| false)), (Some(15), Some(10), None, None));
    }
}
