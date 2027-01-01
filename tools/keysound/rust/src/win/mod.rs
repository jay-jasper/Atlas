//! Windows 那边的手脚：主线程收设置，听键盘、放声音、看密码框各一条线。

mod player;
mod secret;
mod stream;

use std::{env, path::PathBuf, time::Instant};

use serde_json::{Value, json};
use tool::{Problem, keys::Keys, say, tell};

use crate::{
    keys::{Held, Which},
    sound::Bank,
};
use player::{Door, Player, Say};

/// 程序在 `bin/windows-x86_64/`，声音在 `assets/sounds/`。
fn folder() -> PathBuf {
    env::current_exe().unwrap_or_default().parent().map(|here| here.join("../../assets/sounds")).unwrap_or_default()
}
pub fn main() {
    let player = Player::open().unwrap_or_else(|error| tool::give_up(&Problem(error.message())));
    let mut now = Now { door: player.door.clone(), pack: String::new(), ears: None };
    tool::listen(|line| now.hear(&line));
}

struct Now {
    door: Door,
    pack: String,
    /// 开着时才听键盘、看密码框。
    ears: Option<(Keys, secret::Watch)>,
}
impl Now {
    fn hear(&mut self, line: &Value) {
        let pack = line["pack"].as_str().unwrap_or("mxbrown");
        if pack != self.pack {
            // 名字只能是一个文件夹，不能带路径
            let found = if pack.chars().all(|c| c.is_ascii_alphanumeric()) { Bank::load(&folder().join(pack)) } else { Err(Problem::new("没有这种音色", "There’s no such sound")) };
            match found {
                Ok(bank) => {
                    self.pack = pack.into();
                    self.door.say(Say::Pack(bank));
                }
                Err(problem) => tell(&json!({ "problem": problem.0 })),
            }
        }
        self.door.say(Say::Set { volume: line["volume"].as_f64().unwrap_or(0.6).clamp(0.0, 1.0) as f32, release: line["release"].as_bool().unwrap_or(true) });
        let on = line["on"].as_bool().unwrap_or(false);
        if !on {
            self.ears = None;
        } else if self.ears.is_none() {
            self.ears = listen(self.door.clone()).map(|keys| (keys, secret::watch()));
            tell(&if self.ears.is_some() { json!({ "ready": true }) } else { json!({ "problem": say("没法听键盘，关掉再打开试试", "Couldn’t listen to the keyboard. Turn it off and on again") }) });
        }
        // 换了音色让他听一下
        if !line["sample"].is_null() {
            self.door.say(Say::Sample);
        }
    }
}
/// 只听不拦。告诉放声音的那条线的只有“哪一排、按下还是抬起”。
fn listen(door: Door) -> Option<Keys> {
    let mut held = Held::default();
    tool::keys::listen(move |key| {
        // 右 Alt 会顺带冒出一个假的 Ctrl，数字区也会冒出假的 Shift，它们的位置都超过 255
        if key.scan > 0xFF {
            return false;
        }
        // 别的程序发的键可能没写位置，用编号分开
        let one = if key.scan == 0 { 0x1000 | u32::from(key.code) } else { key.scan | u32::from(key.extended) << 8 };
        let new = if key.down { held.press(one, Instant::now()) } else { held.lift(one) };
        if new && !secret::typing() {
            door.say(Say::Key(Which::of(key.scan, key.extended), key.down));
        }
        false
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 没有声卡、没有桌面也不能卡住、不能崩。不放声音。
    #[test]
    fn opens_and_closes_without_a_speaker() {
        let player = Player::open().unwrap();
        player.door.say(Say::Set { volume: 0.0, release: true });
        player.door.say(Say::Moved);
        drop(player);
        drop(secret::watch());
        assert!(!secret::typing());
    }
}
