//! `atlas-menu.exe`：右键菜单点了以后运行的小程序。做一件就退出，不带黑窗口，所以不能是 `atlas-work` 自己。没在真机上跑过。
//!
//! `do <做什么> <路径>`：写在注册表里的那一行，见 `context_rules.rs`。
//! `clear`：把每个工具放的都去掉，卸载 Atlas 时由安装程序运行。
#![cfg_attr(windows, windows_subsystem = "windows")]

// 这两个和 `atlas-work` 共用，各用一半
#[cfg(windows)]
#[allow(dead_code)]
mod context_rules;
#[cfg(windows)]
#[allow(dead_code)]
mod menu_keys;

#[cfg(windows)]
fn main() {
    let all: Vec<String> = std::env::args_os().skip(1).map(|one| one.to_string_lossy().into_owned()).collect();
    match all.split_first() {
        Some((what, rest)) if what == "do" => run::start(rest),
        Some((what, _)) if what == "clear" => run::clear(),
        _ => {}
    }
}
#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
mod run {
    use std::{os::windows::process::CommandExt, path::Path, process::Command, thread, time::Duration};

    use windows::{
        Win32::{
            Foundation::{GlobalFree, HANDLE},
            System::{
                Com::{CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree},
                DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
                Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock},
                Ole::CF_UNICODETEXT,
                Threading::CREATE_NEW_CONSOLE,
            },
            UI::{
                Shell::{ApplicationActivationManager, Common::ITEMIDLIST, IApplicationActivationManager, SHCreateShellItemArrayFromIDLists, SHOpenFolderAndSelectItems, SHParseDisplayName},
                WindowsAndMessaging::{MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, MessageBoxW},
            },
        },
        core::{HSTRING, Result, w},
    };
    use winreg::{RegKey, enums::{HKEY_CURRENT_USER, KEY_READ}};

    use crate::{context_rules::{Action, Does, LONGEST, arguments, copied, create, folders, gather, given, link, unpacked}, menu_keys};

    pub fn clear() {
        let Ok(root) = menu_keys::root() else { return };
        let all = menu_keys::mine(&root, None);
        all.iter().for_each(|one| _ = menu_keys::remove(&root, one));
        if !all.is_empty() {
            menu_keys::refresh();
        }
    }
    pub fn start(rest: &[String]) {
        let Some((text, files)) = rest.split_first() else { return };
        let Some(does) = unpacked(text) else { return };
        let files: Vec<String> = files.iter().map(|file| given(file)).filter(|file| !file.is_empty()).collect();
        // 同一项的收在一起。收不了（临时文件夹写不进去）就只做自己这个
        let key: String = format!("{:016x}", text.bytes().fold(0xcbf2_9ce4_8422_2325u64, |all, byte| (all ^ u64::from(byte)).wrapping_mul(0x100_0000_01b3)));
        let all = match gather(&std::env::temp_dir().join("atlas-menu"), &key, &files, Duration::from_millis(250)) {
            Ok(Some(all)) => all,
            Ok(None) => return,
            Err(_) => files,
        };
        // SAFETY: 只有这一条线程，做完就退出
        _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        if let Err(problem) = run(&does, &all) {
            // SAFETY: 字都以零结尾
            unsafe { MessageBoxW(None, &HSTRING::from(problem), w!("Atlas"), MB_OK | MB_ICONWARNING | MB_SETFOREGROUND) };
        }
    }
    fn run(does: &Does, files: &[String]) -> std::result::Result<(), String> {
        let say = |zh: &str, en: &str| if does.zh { zh.to_owned() } else { en.to_owned() };
        match &does.action {
            Action::Copy { copy: what } => copy(&copied(*what, files)).map_err(|_| say("剪贴板正被其他程序使用，请重试", "Another program is using the clipboard. Try again")),
            Action::Create { create: end, name } => {
                let Some(folder) = folders(files, &|file| Path::new(file).is_dir()).into_iter().next() else { return Ok(()) };
                let made = create(Path::new(&folder), name, end).map_err(|error| if error.kind() == std::io::ErrorKind::PermissionDenied { say("无法在此文件夹中新建文件", "You can’t create files in this folder") } else { error.to_string() })?;
                _ = show(&made);
                Ok(())
            }
            Action::Command { command } => {
                let link = link(command, files);
                if link.len() > LONGEST {
                    return Err(say("选择的文件过多，请减少后重试", "Too many files. Select fewer and try again"));
                }
                // 直接运行 Atlas，不经过系统打开网址那一步：那里最多只收两千个字
                let atlas = atlas().ok_or_else(|| say("找不到 Atlas，请先打开一次", "Atlas can’t be found. Open it once first"))?;
                Command::new(atlas).arg(link).spawn().map(|_| ()).map_err(|error| error.to_string())
            }
            Action::Open { open, folder } => {
                let there = || say("无法打开此应用，它可能已被卸载", "That app can’t be opened. It may have been uninstalled");
                let Some(program) = &does.program else { return activate(open, files).map_err(|_| there()) };
                if !folder {
                    return Command::new(program).args(files).spawn().map(|_| ()).map_err(|_| there());
                }
                for folder in folders(files, &|file| Path::new(file).is_dir()) {
                    // 命令行的终端要自己的窗口，不然看不见
                    Command::new(program).args(arguments(program, &folder)).current_dir(&folder).creation_flags(CREATE_NEW_CONSOLE.0).spawn().map_err(|_| there())?;
                }
                Ok(())
            }
        }
    }
    /// Atlas 每次打开都会登记自己在哪，见 NSH 的 `linking.rs`。
    fn atlas() -> Option<String> {
        let line: String = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(r"Software\Classes\atlas\shell\open\command", KEY_READ).ok()?.get_value("").ok()?;
        let path = match line.trim().strip_prefix('"') {
            Some(rest) => rest.split('"').next()?,
            None => line.split(' ').next()?,
        };
        Path::new(path).exists().then(|| path.to_owned())
    }
    /// 别的程序可能正占着剪贴板，等它一下。
    fn copy(text: &str) -> Result<()> {
        let text: Vec<u16> = text.encode_utf16().chain([0]).collect();
        // SAFETY: 申请的大小就是抄进去的大小；交给剪贴板以后归系统，没交成自己放
        unsafe {
            let mut tries = 0;
            while let Err(error) = OpenClipboard(None) {
                tries += 1;
                if tries > 20 {
                    return Err(error);
                }
                thread::sleep(Duration::from_millis(50));
            }
            let done = EmptyClipboard().and_then(|()| GlobalAlloc(GMEM_MOVEABLE, text.len() * 2)).and_then(|memory| {
                let to = GlobalLock(memory).cast::<u16>();
                if !to.is_null() {
                    to.copy_from_nonoverlapping(text.as_ptr(), text.len());
                    _ = GlobalUnlock(memory);
                }
                SetClipboardData(CF_UNICODETEXT.0.into(), Some(HANDLE(memory.0))).map(|_| ()).inspect_err(|_| _ = GlobalFree(Some(memory)))
            });
            _ = CloseClipboard();
            done
        }
    }
    /// 系统给的几个编号，用完放掉。
    fn with_ids<T>(files: &[String], use_them: impl FnOnce(&[*const ITEMIDLIST]) -> Result<T>) -> Result<T> {
        let mut ids: Vec<*const ITEMIDLIST> = vec![];
        // SAFETY: 名字以零结尾；拿到的每个只放一次
        unsafe {
            let done = files.iter().try_for_each(|file| {
                let mut id = std::ptr::null_mut();
                SHParseDisplayName(&HSTRING::from(file), None, &mut id, 0, None)?;
                ids.push(id);
                Ok(())
            }).and_then(|()| use_them(&ids));
            ids.iter().for_each(|id| CoTaskMemFree(Some(id.cast())));
            done
        }
    }
    /// 在资源管理器里选中。那个文件夹已经开着就用那个窗口。
    fn show(path: &Path) -> Result<()> {
        // SAFETY: 编号还活着；一个都不列时，指的就是它自己
        with_ids(&[path.to_string_lossy().into_owned()], |ids| unsafe { SHOpenFolderAndSelectItems(ids[0], None, 0) })
    }
    /// 商店应用按编号打开文件。
    fn activate(id: &str, files: &[String]) -> Result<()> {
        // SAFETY: 编号还活着，系统自己另抄一份
        with_ids(files, |ids| unsafe {
            let all = SHCreateShellItemArrayFromIDLists(ids)?;
            let system: IApplicationActivationManager = CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_ALL)?;
            system.ActivateForFile(&HSTRING::from(id), &all, w!("open")).map(|_| ())
        })
    }
}
