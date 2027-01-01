//! 把按下的键显示在屏幕上。按了什么只画出来，不告诉工具，也不记。

use std::time::Instant;

use serde_json::{Value, json};
use windows::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId}};

use super::{desk::*, ears::{Ears, Heard, Secret}, hint::Hint, ink::Ink};
use crate::{Done, Trouble, Work, win::screen_rules::{at, keys::*}};

/// 这个键在正在用的键盘布局上打出什么字。`held` 是按着哪些修饰键。
fn letter(code: u16, scan: u32, held: u8) -> String {
    let mut state = [0u8; 256];
    for (bit, key) in [(SHIFT, VK_SHIFT), (CTRL, VK_CONTROL), (ALT, VK_MENU)] {
        if held & bit != 0 {
            state[usize::from(key.0)] = 0x80;
        }
    }
    let mut out = [0u16; 8];
    // SAFETY: 都是本函数里的缓冲区。最后一个 4 是不动系统记着的重音键，用户正打的字不受影响（Windows 10 1607 起）
    let count = unsafe {
        state[usize::from(VK_CAPITAL.0)] = (GetKeyState(VK_CAPITAL.0.into()) & 1) as u8;
        let layout = GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), None));
        ToUnicodeEx(code.into(), scan, &state, &mut out, 4, Some(layout))
    };
    String::from_utf16_lossy(&out[..count.clamp(0, 8) as usize])
}

pub fn show(data: &Value, work: &Work) -> Done {
    let _stage = Stage::open(data);
    let ink = Ink::new()?;
    let (mut hint, secret) = (Hint::new(&ink, 26.0)?, Secret::new());
    let ears = Ears::open(true).ok_or_else(|| Trouble("failed:keyboard".into()))?;
    let (mut all, mut high) = (false, false);
    let mut said = vec![data.clone(), data["now"].clone()];
    // Windows 不用授权
    work.say(json!({ "access": true }));
    let (mut pressed, start) = (Pressed::default(), Instant::now());
    while !work.stopped() {
        for one in std::mem::replace(&mut said, work.told()) {
            all = one["all"].as_bool().unwrap_or(all);
            high = one["place"].as_str().map_or(high, |place| place == "top");
        }
        pump(IDLE);
        for heard in ears.heard.try_iter() {
            let Heard::Key { code, scan, held } = heard else { continue };
            let Some(text) = combo(code, held, &letter(code, scan, held), &letter(code, scan, 0), all) else { continue };
            // 问一次要几毫秒，要显示的才问
            if secret.typing() {
                pressed.forget();
                hint.hide();
                continue;
            }
            let screen = screen_at(mouse());
            let y = if high { screen.work.y + 60.0 * screen.scale } else { screen.work.bottom() - 70.0 * screen.scale };
            hint.show(&pressed.add(&text, all, start.elapsed().as_secs_f64()), Some(at(screen.work.middle().x, y)), 1.6);
        }
        if hint.tick() {
            pressed.forget();
        }
    }
    Ok(json!(null))
}
