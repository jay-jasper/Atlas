//! 演示时藏起桌面图标，结束就还原。对应 `app/senses/Staging.swift`。勿扰在 Windows 上没有给程序用的开关，做不了。
//! 先记下来再改：工具停了、这个程序崩了、断电了，都能照着记的还原。只还原我们改过的。

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    thread::sleep,
    time::Duration,
};

use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        UI::WindowsAndMessaging::{FindWindowExW, FindWindowW, GWL_STYLE, GetWindowLongW, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_COMMAND, WS_VISIBLE},
    },
    core::w,
};

use super::{front::lock, pointer::keep};
use crate::{Done, Trouble, Work};

/// 正开着的：记在哪个文件，是哪件活。改和还原都拿着它，一件一件来。
static LIVE: Mutex<BTreeMap<PathBuf, u64>> = Mutex::new(BTreeMap::new());

/// 放桌面图标的那一层，和里面的图标。平时在 `Progman` 里，有动态壁纸时在某个 `WorkerW` 里。
fn desktop() -> Option<(HWND, HWND)> {
    // SAFETY: 都是找窗口，没有就答失败
    unsafe {
        let view = |parent: HWND| FindWindowExW(Some(parent), None, w!("SHELLDLL_DefView"), None).ok();
        let mut found = FindWindowW(w!("Progman"), None).ok().and_then(view);
        let mut layer = None;
        while found.is_none() {
            layer = Some(FindWindowExW(None, layer, w!("WorkerW"), None).ok()?);
            found = layer.and_then(view);
        }
        let view = found?;
        Some((view, FindWindowExW(Some(view), None, w!("SysListView32"), None).ok()?))
    }
}
fn hidden() -> Option<bool> {
    let (_, icons) = desktop()?;
    // SAFETY: 只读。看它自己藏没藏，不管上面那层露不露
    Some(unsafe { GetWindowLongW(icons, GWL_STYLE) } as u32 & WS_VISIBLE.0 == 0)
}
/// 和在桌面上点右键、“查看 › 显示桌面图标”是同一下，只有这一个切换。
fn hide(on: bool) -> bool {
    const TOGGLE: usize = 0x7402;
    let Some((view, _)) = desktop() else { return false };
    if hidden() == Some(on) {
        return true;
    }
    // SAFETY: 递一条消息，它卡着就不等
    unsafe { SendMessageTimeoutW(view, WM_COMMAND, WPARAM(TOGGLE), LPARAM(0), SMTO_ABORTIFHUNG, 2000, None) };
    (0..20).any(|_| hidden() == Some(on) || { sleep(Duration::from_millis(50)); false })
}

fn read(note: &Path) -> BTreeSet<String> {
    fs::read(note).ok().and_then(|data| serde_json::from_slice(&data).ok()).unwrap_or_default()
}
fn notes(folder: &Path) -> Vec<PathBuf> {
    fs::read_dir(folder).into_iter().flatten().flatten().map(|one| one.path()).filter(|path| path.extension().is_some_and(|end| end == "json")).collect()
}
/// 别的工具也藏着：先结束的那个不能把它放回来。
fn others(note: &Path) -> bool {
    note.parent().map(notes).unwrap_or_default().iter().any(|one| one != note && read(one).contains("icons"))
}
/// 能力程序重开以后会再走一遍，以前记着的仍然算我们改的。
fn begin(note: &Path, icons: bool, focus: bool, hidden: impl Fn() -> bool, hide: impl Fn(bool) -> bool) -> Value {
    let (mut done, mut failed) = (vec![], vec![]);
    if icons {
        if hidden() && !read(note).contains("icons") && !others(note) {
            done.push("iconsAlready");
        } else if keep(note, &json!(["icons"])).is_ok() && (hidden() || hide(true)) {
            // 记不下来就不改
            done.push("icons");
        } else {
            failed.push("icons");
        }
    }
    if focus {
        failed.push("focusSetup");
    }
    json!({ "done": done, "failed": failed })
}
/// 答没还原成的。
fn restore(note: &Path, hide: impl Fn(bool) -> bool) -> Vec<&'static str> {
    let failed = read(note).contains("icons") && !others(note) && !hide(false);
    _ = fs::remove_file(note);
    if failed { vec!["icons"] } else { vec![] }
}

fn note_of(data: &Value) -> Result<PathBuf, Trouble> {
    data["note"].as_str().filter(|note| !note.is_empty()).map(PathBuf::from).ok_or_else(|| Trouble("failed:note".into()))
}
pub fn open(data: &Value, work: &Work) -> Done {
    let note = note_of(data)?;
    {
        let mut live = lock(&LIVE);
        // 后来的先开了，这份就不用了
        if work.stopped() || live.get(&note).is_some_and(|other| *other > work.id) {
            return Ok(Value::Null);
        }
        live.insert(note.clone(), work.id);
        work.say(begin(&note, data["icons"] == true, data["focus"] == true, || hidden() == Some(true), hide));
    }
    while !work.stopped() {
        sleep(Duration::from_millis(200));
    }
    let mut live = lock(&LIVE);
    if live.get(&note) == Some(&work.id) {
        live.remove(&note);
        restore(&note, hide);
    }
    Ok(Value::Null)
}
pub fn close(data: &Value, _: &Work) -> Done {
    let note = note_of(data)?;
    let mut live = lock(&LIVE);
    live.remove(&note);
    Ok(json!(restore(&note, hide)))
}
/// 上次没来得及还原的。正开着的不动。
pub fn recover(folder: &Path) -> Vec<&'static str> {
    let live = lock(&LIVE);
    notes(folder).iter().filter(|note| !live.contains_key(*note)).flat_map(|note| restore(note, hide)).collect()
}
/// 勿扰开不了，界面上不提。
pub fn ready(_: &Value, _: &Work) -> Done {
    Ok(json!({ "on": false, "off": false }))
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;

    /// 用假的开关，不动真的桌面。
    #[test]
    fn puts_back_only_what_it_changed() {
        let (_kept, base) = crate::tests::scratch("staging");
        let (one, two) = (base.join("a.json"), base.join("b.json"));
        let gone = Cell::new(false);
        let (hidden, hide) = (|| gone.get(), |on: bool| { gone.set(on); true });
        assert_eq!(begin(&one, true, true, hidden, hide), json!({ "done": ["icons"], "failed": ["focusSetup"] }));
        assert_eq!(begin(&two, true, false, hidden, hide)["done"], json!(["icons"]), "别的工具藏的，也算上自己");
        assert!(restore(&one, hide).is_empty() && gone.get(), "还有一个开着");
        assert!(restore(&two, hide).is_empty() && !gone.get());
        gone.set(true);
        assert_eq!(begin(&one, true, false, hidden, hide)["done"], json!(["iconsAlready"]));
        assert!(restore(&one, hide).is_empty() && gone.get(), "用户自己藏的不放回来");
    }
}
