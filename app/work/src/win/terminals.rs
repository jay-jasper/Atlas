//! 一个程序在哪个终端窗口里：看它是不是正露着，和切过去。
//! 老的控制台窗口一个就是一个会话，能到准确的那个；Windows Terminal 这些带标签页的，没有办法从进程认出是哪一页，只能到窗口。

use std::{thread::sleep, time::Duration};

use serde_json::{Value, json};
use windows::Win32::{
    Foundation::HWND,
    UI::{
        Input::KeyboardAndMouse::{INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY},
        WindowsAndMessaging::{GA_ROOTOWNER, GetAncestor, IsIconic, IsWindowVisible, SW_RESTORE, SetForegroundWindow, ShowWindowAsync},
    },
};

use super::{
    Job, monitor_rules, once,
    programs::{self, Family, trouble},
    who::{self, One},
};
use crate::{Done, Trouble, Work};

/// Atlas 自己发的按键都带着这个，它的快捷键见了不理。和 `ext/atlas-native/src/win/typing.rs` 的 `OURS` 一样。
const OURS: usize = 0xA71A5;

struct Spot {
    window: HWND,
    /// 这个窗口里只有它一个会话。
    exact: bool,
}
/// 从它往上每一级找窗口。系统把控制台的窗口算在里面跑的程序头上；带标签页的终端给每个会话藏着一个假窗口，它的主人就是真的那个。
fn spot(pid: u32, all: &[One]) -> Result<Spot, Trouble> {
    let family = Family::of(all);
    let above = monitor_rules::chain(pid, &family.above);
    if above.is_empty() {
        return Err(trouble("gone:"));
    }
    let mut hidden = false;
    for window in who::windows().into_iter().filter(|window| above.contains(&who::pid_of(*window))) {
        // SAFETY: 都是问一个窗口，没了就答没有
        let shown = |window: HWND| unsafe { IsWindowVisible(window) }.as_bool();
        match &*who::class(window) {
            "ConsoleWindowClass" if shown(window) => return Ok(Spot { window, exact: true }),
            "ConsoleWindowClass" => hidden = true,
            "PseudoConsoleWindow" => {
                // SAFETY: 同上
                let top = unsafe { GetAncestor(window, GA_ROOTOWNER) };
                if !top.is_invalid() && top != window && shown(top) {
                    return Ok(Spot { window: top, exact: false });
                }
            }
            _ => {}
        }
    }
    // 编辑器里的终端、直接开着它的终端：上面最近的一个有窗口的
    let boss = family.boss(pid);
    programs::panes().into_iter().find(|pane| boss > 0 && pane.pid == boss).map(|pane| Spot { window: pane.window, exact: false })
        .ok_or_else(|| trouble(if hidden { "failed:terminal.background" } else { "failed:terminal.unknown" }))
}
fn pid_of(data: &Value) -> Option<u32> {
    data["pid"].as_u64().and_then(|pid| pid.try_into().ok()).filter(|pid| *pid > 4)
}
/// `tab`：正看着它。`app`：那个终端在最前，是不是这一页不知道。空的：没在看。
fn watching(data: &Value, _: &Work) -> Done {
    let now = who::front();
    let spot = pid_of(data).and_then(|pid| spot(pid, &who::table()).ok()).filter(|spot| Some(spot.window) == now);
    Ok(json!(spot.map_or("", |spot| if spot.exact { "tab" } else { "app" })))
}
fn focus(data: &Value, _: &Work) -> Done {
    let all = who::table();
    let spot = spot(pid_of(data).ok_or_else(|| trouble("gone:"))?, &all)?;
    let owner = programs::owner(spot.window).unwrap_or(0);
    let program = all.iter().find(|one| one.pid == owner).and_then(programs::program);
    let app = program.as_ref().map(programs::title).unwrap_or_default();
    raise(spot.window);
    for _ in 0..10 {
        if who::front() == Some(spot.window) {
            return Ok(json!({ "tab": spot.exact, "app": app }));
        }
        sleep(Duration::from_millis(30));
    }
    Err(trouble(format!("failed:cantSwitch {app}")))
}
/// 系统只让刚收到按键的程序换最前面的窗口，所以先给自己按一个没用的键。主程序的 `win/ax.rs` 也这样。
fn raise(window: HWND) {
    let ki = KEYBDINPUT { wVk: VIRTUAL_KEY(0xE8), dwExtraInfo: OURS, ..Default::default() };
    let press = |ki| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki } };
    // SAFETY: 窗口没了就什么也不发生；按键的大小照实给
    unsafe {
        if IsIconic(window).as_bool() {
            _ = ShowWindowAsync(window, SW_RESTORE);
        }
        if !SetForegroundWindow(window).as_bool() {
            SendInput(&[press(ki), press(KEYBDINPUT { dwFlags: KEYEVENTF_KEYUP, ..ki })], size_of::<INPUT>() as i32);
            _ = SetForegroundWindow(window);
        }
    }
}

pub const JOBS: &[Job] = &[once("apps.inTerminal", watching), once("apps.focusTerminal", focus)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn says_nothing_about_what_is_not_there() {
        for data in [json!({ "pid": 0 }), json!({}), json!({ "pid": 4_000_000_001u32 })] {
            assert_eq!(watching(&data, &idle()).unwrap(), "");
            assert_eq!(focus(&data, &idle()).unwrap_err().0, "gone:");
        }
    }
}
