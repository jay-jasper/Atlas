//! 按名字找文件。系统的索引不一定开着，所以自己记一份名单，在后台更新。

use std::{
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use windows::{
    Win32::{
        Storage::FileSystem::{FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_SYSTEM},
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, IPersistFile, STGM_READ},
        UI::Shell::{IShellLinkW, SIIGBF_RESIZETOFIT, SIIGBF_THUMBNAILONLY, ShellLink},
    },
    core::{HSTRING, Interface},
};

use crate::images::{com, picture};

/// 不想看到的地方：程序自己的文件、依赖和编译结果。
const SKIP: &[&str] = &["appdata", "node_modules", "target", "build", "dist", "pods", "$recycle.bin"];
/// shortcut: 最多记这么多个，再多占内存也慢；不够用时改问系统的索引。
const MOST: usize = 200_000;
const DEEP: usize = 12;
const FRESH: Duration = Duration::from_secs(120);

struct Names {
    roots: Vec<PathBuf>,
    made: Instant,
    /// 文件，和小写的名字。
    files: Vec<(PathBuf, String)>,
}
static NAMES: Mutex<Option<Names>> = Mutex::new(None);

fn walk(folder: &Path, deep: usize, out: &mut Vec<(PathBuf, String)>) {
    // 编译工具和浏览器会在自己的缓存里放一个 `CACHEDIR.TAG`
    if deep == 0 || folder.join("CACHEDIR.TAG").exists() {
        return;
    }
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        if out.len() >= MOST {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_lowercase();
        let Ok(about) = entry.metadata() else { continue };
        let is = |what: u32| about.file_attributes() & what != 0;
        if name.starts_with('.') || is(FILE_ATTRIBUTE_HIDDEN.0) || is(FILE_ATTRIBUTE_SYSTEM.0) {
            continue;
        }
        let path = entry.path();
        // 链接到别处的文件夹会绕回来；云盘的占位也带这个标记，但它不是链接
        let link = is(FILE_ATTRIBUTE_REPARSE_POINT.0) && about.file_type().is_symlink();
        if about.is_dir() && !link && !SKIP.contains(&&*name) {
            walk(&path, deep - 1, out);
        }
        out.push((path, name));
    }
}

fn make(roots: Vec<PathBuf>) -> Names {
    let mut files = vec![];
    roots.iter().for_each(|root| walk(root, DEEP, &mut files));
    Names { roots, made: Instant::now(), files }
}

/// 至少两个字符才找。最多看 400 条，够挑出最好的几条。
pub fn find(query: &str, roots: &[PathBuf]) -> Vec<PathBuf> {
    static MAKING: AtomicBool = AtomicBool::new(false);
    let query = query.trim().to_lowercase();
    if query.chars().count() < 2 {
        return vec![];
    }
    let mut names = NAMES.lock().unwrap_or_else(|e| e.into_inner());
    let known = names.take().filter(|n| n.roots == roots).unwrap_or_else(|| make(roots.to_vec()));
    // 旧了也先用着，后台再做一份新的
    if known.made.elapsed() > FRESH && !MAKING.swap(true, Ordering::AcqRel) {
        let roots = known.roots.clone();
        std::thread::spawn(move || {
            let new = make(roots);
            *NAMES.lock().unwrap_or_else(|e| e.into_inner()) = Some(new);
            MAKING.store(false, Ordering::Release);
        });
    }
    let found = known.files.iter().filter(|(_, name)| name.contains(&query)).map(|(path, _)| path.clone()).take(400).collect();
    *names = Some(known);
    found
}

/// 最近打开过的文件，刚打开的在前。系统给每个都留了一个快捷方式。
pub fn recent(_: &[PathBuf], limit: usize) -> Vec<PathBuf> {
    com();
    let Some(folder) = std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("Microsoft\\Windows\\Recent")) else { return vec![] };
    let mut links: Vec<_> = fs::read_dir(folder).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "lnk")).filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
    links.sort_by(|a, b| b.0.cmp(&a.0));
    // 网络上的位置可能要等很久，不看
    links.into_iter().filter_map(|(_, link)| target(&link)).filter(|p| !p.to_string_lossy().starts_with("\\\\") && p.is_file()).take(limit).collect()
}

fn target(link: &Path) -> Option<PathBuf> {
    unsafe {
        let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        shell.cast::<IPersistFile>().ok()?.Load(&HSTRING::from(link), STGM_READ).ok()?;
        let mut path = vec![0; 1024];
        shell.GetPath(&mut path, std::ptr::null_mut(), 0).ok()?;
        let length = path.iter().position(|c| *c == 0).filter(|n| *n > 0)?;
        Some(String::from_utf16_lossy(&path[..length]).into())
    }
}

/// 系统画出来的第一页，存成 PNG，返回位置。没法预览的为空。
pub fn thumbnail(path: &Path, cache: &Path) -> Option<PathBuf> {
    picture(path, cache, 520, SIIGBF_RESIZETOFIT | SIIGBF_THUMBNAILONLY)
}

/// Windows 没有快速查看，界面上也没有这个动作。
pub fn look(_: &Path) -> bool {
    false
}
