//! 登记成默认浏览器、接链接的小程序 `atlas-links.exe`。系统点链接时打开它，Atlas 没开着也能分流。
//! 它只看规则、把链接交出去就退出，不联网，不留记录。由 `links.rs` 抄进工具自己的文件夹，规则就在它旁边。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
#[allow(dead_code)] // 登记用的几样只有 `atlas-work` 用
mod links_hand;
#[cfg(windows)]
mod links_rules;
#[cfg(windows)]
#[allow(dead_code)] // 和 `atlas-work` 共用，这里只用得到几样
mod who;

#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() {
    // 链接，和登记时工具用的语言
    let mut given = std::env::args().skip(1);
    let Some(link) = given.next() else { return };
    let chinese = given.next().as_deref() == Some("zh");
    let file = std::env::current_exe().unwrap_or_default().with_file_name("links.json");
    // 坏了也要把链接交出去
    let rules = links_rules::read(&file).unwrap_or_default();
    let before = rules.before.as_deref();
    if chooser::held(&rules.key) && let Some((host, _)) = links_rules::parts(&link) {
        let Some(chooser::Choice { to, profile, always }) = chooser::ask(&host, chinese) else { return };
        if always && let Ok(mut rules) = links_rules::read(&file) {
            links_rules::always(&mut rules, &host, &to, profile.as_deref());
            _ = links_rules::write(&rules, &file);
        }
        links_hand::hand(&link, &to, profile.as_deref(), before);
        return;
    }
    let from = chooser::from();
    let (to, profile) = links_rules::target(&rules, &link, from.as_deref());
    links_hand::hand(&link, to, profile, before);
}

/// 从哪个应用点的，和按住键时在鼠标旁边弹的那张单子。
#[cfg(windows)]
mod chooser {
    use windows::{
        Win32::{
            Foundation::POINT,
            UI::{
                HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext},
                Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT},
                WindowsAndMessaging::*,
            },
        },
        core::{HSTRING, w},
    };

    use super::{links_hand::browsers, who};

    /// 替别的应用转交的，不是真的点链接的那个。
    const BETWEEN: [&str; 7] = ["explorer.exe", "svchost.exe", "sihost.exe", "runtimebroker.exe", "openwith.exe", "applicationframehost.exe", "atlas-links.exe"];

    /// 多半就是开着我们的那个；系统转交的，看最前面的窗口是谁的。
    pub fn from() -> Option<String> {
        let all = who::table();
        let parent = all.iter().find(|one| one.pid == std::process::id()).map(|one| one.parent);
        let real = |id: &String| !BETWEEN.contains(&id.as_str());
        parent.and_then(who::program).map(|program| program.id).filter(real).or_else(|| who::program(who::owner(who::front()?)).map(|program| program.id))
    }
    pub fn held(key: &str) -> bool {
        let keys: &[_] = match key { "option" => &[VK_MENU], "shift" => &[VK_SHIFT], "control" => &[VK_CONTROL], "command" => &[VK_LWIN, VK_RWIN], _ => &[] };
        // SAFETY: 只是问键现在按着没有
        keys.iter().any(|key| unsafe { GetAsyncKeyState(i32::from(key.0)) } < 0)
    }
    pub struct Choice {
        pub to: String,
        pub profile: Option<String>,
        pub always: bool,
    }
    /// 上面是这一次用哪个，下面一栏是以后都用哪个。点别处、按 Esc 是不开了。
    pub fn ask(host: &str, chinese: bool) -> Option<Choice> {
        let all: Vec<(String, String, Option<String>)> = browsers().into_iter().flat_map(|one| {
            let (id, name) = (one.id, one.name);
            if one.profiles.is_empty() { vec![(id, name, None)] } else { one.profiles.into_iter().map(|(folder, title)| (id.clone(), format!("{name}  {title}"), Some(folder))).collect() }
        }).collect();
        // `&` 在单子里是“按这个键”的意思，名字里真有的要写两遍
        let plain = |text: &str| text.replace('&', "&&");
        let title = if chinese { format!("始终用以下应用打开 {}", plain(host)) } else { format!("Always open {} in", plain(host)) };
        // SAFETY: 单子和窗口都在这里建、在这里放；字活到叫完
        let picked = unsafe {
            _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let (menu, more) = (CreatePopupMenu().ok()?, CreatePopupMenu().ok()?);
            for (n, (_, name, _)) in all.iter().enumerate() {
                let words = HSTRING::from(if n < 9 { format!("&{}  {}", n + 1, plain(name)) } else { format!("    {}", plain(name)) });
                _ = AppendMenuW(menu, MF_STRING, n + 1, &words);
                _ = AppendMenuW(more, MF_STRING, all.len() + n + 1, &words);
            }
            _ = AppendMenuW(menu, MF_SEPARATOR, 0, None);
            _ = AppendMenuW(menu, MF_POPUP, more.0 as usize, &HSTRING::from(title));
            // 单子要有个窗口收按键；它自己不露面
            let window = CreateWindowExW(WS_EX_TOOLWINDOW, w!("STATIC"), None, WS_POPUP, 0, 0, 0, 0, None, None, None, None).ok()?;
            let mut mouse = POINT::default();
            _ = GetCursorPos(&mut mouse);
            // 不在最前面的话，点别处单子不会收起来
            _ = SetForegroundWindow(window);
            let picked = TrackPopupMenuEx(menu, (TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON).0, mouse.x, mouse.y, window, None).0 as usize;
            _ = DestroyMenu(menu);
            _ = DestroyWindow(window);
            picked
        };
        let n = picked.checked_sub(1)?;
        let (to, _, profile) = all.get(n % all.len().max(1))?.clone();
        Some(Choice { to, profile, always: n >= all.len() })
    }
}
