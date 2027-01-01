//! 现在有哪几块屏、各是多少、用户动了一下以后该做什么。只管想，做的事放进 `acts`，由 `win/` 去做。
//! 和 `native/main.swift` 里同名的几段一条条对着写。

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::{Value, json};
use tool::say;

use crate::rules::{Ground, INSIDE, Level, OUTSIDE, Pair, lost, rescued, settled, shade, speaker, stepped, walked, worth_moving};

/// 系统能直接调的（内建屏），显示器自带通道，都不行就用软件调暗。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum How {
    System,
    Channel,
    Soft,
}
#[derive(Clone, Debug)]
pub struct Display {
    pub key: String,
    pub name: String,
    pub inside: bool,
    pub how: How,
    pub values: BTreeMap<String, f64>,
    /// 显示器有没有单独的静音，现在静着没有。静着时 `values` 里的音量是 0，真的那个在 `loud`。
    pub quiet: Option<bool>,
    pub loud: f64,
}
impl Display {
    fn soft(&self) -> bool {
        self.how == How::Soft
    }
    fn ground(&self) -> Ground {
        if self.inside { INSIDE } else { OUTSIDE }
    }
    fn value(&self, what: &str) -> Option<f64> {
        self.values.get(what).copied()
    }
    fn level(&self) -> Level {
        Level { light: self.value("light").unwrap_or(1.0), dark: self.value("dark").unwrap_or(0.0) }
    }
    fn shade(&self) -> f64 {
        shade(self.level(), self.soft())
    }
    fn put(&mut self, what: &str, value: f64) {
        self.values.insert(what.into(), value);
    }
    fn story(&self) -> Value {
        let how = match self.how {
            How::System => "system",
            How::Channel => "channel",
            How::Soft => "soft",
        };
        let ground = self.ground();
        json!({ "key": self.key, "name": self.name, "inside": self.inside, "how": how, "values": self.values, "bottom": ground.bottom, "low": ground.bottom + ground.slack })
    }
}
pub fn stories(all: &[Display]) -> Value {
    all.iter().map(Display::story).collect()
}

#[derive(Debug, PartialEq)]
pub enum Act {
    /// 告诉显示器。`mute` 是 1 或 0。
    Send { key: String, what: String, value: f64 },
    /// 这块屏的画面乘上多少，1 就是不盖。
    Shade(String, f64),
    /// 全都不盖。
    Clear,
    /// 问系统内建屏现在多亮，回来时把号码带上。
    Ask(u64),
    /// 重新找屏。
    Look { again: bool },
    /// 在哪块屏上写一句，没写就是鼠标在的那块。
    Hint { key: Option<String>, words: String, seconds: u32 },
    Tell(Value),
}
/// 按了哪个音量键。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Sound {
    Up,
    Down,
    Mute,
}

#[derive(Default)]
pub struct Desk {
    pub displays: Vec<Display>,
    pub acts: Vec<Act>,
    /// 音量键归不归我们管。
    pub volume: bool,
    /// 用户在这里调过的，屏幕醒来以后再设一遍：很多显示器会忘。
    chosen: HashMap<String, BTreeMap<String, f64>>,
    /// 每块外接屏从哪里开始跟。用户调过那一块，就从调好的样子重新开始。
    pairs: HashMap<String, Pair>,
    /// 用户要单独调的，不跟着内建屏，也不进“一起调”。
    apart: HashSet<String>,
    follow: bool,
    /// 静音以前多大声。
    before: HashMap<String, f64>,
    /// 等问到现在多亮再走的几格。
    steps: Vec<(String, bool)>,
    /// 内建屏调过几次。问的时候和回来的时候不一样，那次的就是旧的。
    sent: u64,
}
fn percent(value: f64) -> String {
    format!("{}%", (value * 100.0).round())
}
fn numbers(from: &Value) -> BTreeMap<String, f64> {
    from.as_object().into_iter().flatten().filter_map(|(name, value)| Some((name.clone(), value.as_f64()?))).collect()
}

impl Desk {
    fn find(&self, key: &str) -> Option<usize> {
        self.displays.iter().position(|one| one.key == key)
    }
    fn tell_all(&mut self) {
        self.acts.push(Act::Tell(json!({ "displays": stories(&self.displays) })));
    }

    /// 工具说的一行。`mouse` 是鼠标在哪块屏。
    pub fn hear(&mut self, message: &Value, mouse: Option<&str>) {
        if let Some(kept) = message["chosen"].as_object() {
            self.chosen = kept.iter().map(|(key, values)| (key.clone(), numbers(values))).collect();
            self.acts.push(Act::Look { again: true });
        }
        if let Some(on) = message["volume"].as_bool() {
            self.volume = on;
        }
        if let Some(on) = message["follow"].as_bool().filter(|on| *on != self.follow) {
            self.follow = on;
            self.pairs.clear();
        }
        // 命令调的是鼠标所在的那块，内建屏也算
        if let Some(up) = message["nudge"].as_bool()
            && !mouse.and_then(|key| self.find(key)).is_some_and(|n| self.nudge(n, up))
        {
            self.acts.push(Act::Tell(json!({ "problem": say("还没找到显示器，等几秒再试", "No display found yet. Try again in a few seconds") })));
        }
        if !message["restore"].is_null() {
            self.rescue();
        }
        if let Some(keys) = message["apart"].as_array() {
            self.apart = keys.iter().filter_map(Value::as_str).map(Into::into).collect();
            self.pairs.retain(|key, _| !self.apart.contains(key));
        }
        if !message["look"].is_null() {
            // 用户自己要重新找，多半是按过显示器上的按钮，从现在的样子重新跟
            self.pairs.clear();
            self.acts.push(Act::Look { again: false });
        }
        // 几块一起调的，一次全设好，跟着内建屏的那边不会看到一半
        for (key, value) in numbers(&message["all"]) {
            if let Some(n) = self.find(&key) {
                self.change(n, "light", value);
            }
        }
        if let (Some(key), Some(what), Some(value)) = (message["key"].as_str(), message["what"].as_str(), message["value"].as_f64()) {
            match self.find(key) {
                Some(n) => self.change(n, what, value),
                None if what != "dark" => _ = self.chosen.entry(key.into()).or_default().insert(what.into(), value),
                None => {}
            }
        }
    }

    /// 找到了这几块屏。`again` 是用户没动、屏自己醒了或换了：调过的再设一遍。
    pub fn found(&mut self, again: bool, new: Vec<Display>) {
        let old = std::mem::replace(&mut self.displays, new);
        for gone in old.iter().filter(|one| self.displays.iter().all(|new| new.key != one.key)) {
            self.acts.push(Act::Shade(gone.key.clone(), 1.0));
        }
        for n in 0..self.displays.len() {
            let one = &self.displays[n];
            if one.quiet == Some(true) {
                self.before.insert(one.key.clone(), one.loud);
            }
            let kept = if again && !one.soft() { self.chosen.get(&one.key).cloned().unwrap_or_default() } else { BTreeMap::new() };
            for (what, value) in kept {
                let one = &self.displays[n];
                // 在显示器上按了静音的，不替用户打开
                if one.value(&what).is_some_and(|now| (now - value).abs() > 0.01) && !(what == "volume" && one.quiet == Some(true)) {
                    self.set(n, &what, value);
                }
            }
        }
        // 同一块屏的软件压暗接着算：硬件那边问得到，这个只有我们记着
        for was in old {
            let Some(n) = self.find(&was.key) else { continue };
            let one = &mut self.displays[n];
            if one.soft() != was.soft() {
                self.acts.push(Act::Shade(was.key, 1.0));
                continue;
            }
            let what = if one.soft() { "light" } else { "dark" };
            if let Some(value) = was.value(what) {
                one.put(what, value);
            }
            self.dim(n);
        }
        self.tell_all();
    }

    fn set(&mut self, n: usize, what: &str, value: f64) {
        let one = &mut self.displays[n];
        if one.value(what).is_none() || !value.is_finite() {
            return;
        }
        let value = value.clamp(if what == "light" { one.ground().bottom } else { 0.0 }, 1.0);
        one.put(what, value);
        let (key, how) = (one.key.clone(), one.how);
        if what == "light" || what == "dark" {
            self.dim(n);
        }
        if what == "dark" || how == How::Soft {
            return;
        }
        if how == How::System {
            self.sent += 1;
        }
        self.acts.push(Act::Send { key: key.clone(), what: what.into(), value });
        // 有单独静音的，调到 0 就一起静音，调上来就一起打开；不然静着时怎么调都没声
        let one = &mut self.displays[n];
        if what == "volume" && one.quiet.is_some_and(|quiet| quiet != (value == 0.0)) {
            one.quiet = Some(value == 0.0);
            self.acts.push(Act::Send { key, what: "mute".into(), value: f64::from(value == 0.0) });
        }
    }
    /// 照现在的亮度和压暗，把画面压到该有的样子。
    fn dim(&mut self, n: usize) {
        let one = &mut self.displays[n];
        if !one.soft() {
            one.put("dark", settled(one.level(), one.ground()).dark);
        }
        self.acts.push(Act::Shade(one.key.clone(), one.shade()));
    }
    /// 用户调的，不管是按键、命令还是拖的，都从这里过。
    fn change(&mut self, n: usize, what: &str, value: f64) {
        self.set(n, what, value);
        let one = &self.displays[n];
        // 软件压暗的不记：重新接上、重新打开时都是亮的
        if !one.soft() && what != "dark" {
            self.chosen.entry(one.key.clone()).or_default().insert(what.into(), one.value(what).unwrap_or(value));
        }
        if what == "light" && !one.inside {
            self.pairs.remove(&one.key);
        }
    }
    /// 按键和命令调的：在那块屏上写现在多少，也告诉工具记下来。
    fn step(&mut self, n: usize, what: &str, value: f64, words: String) {
        self.change(n, what, value);
        let key = self.displays[n].key.clone();
        self.acts.push(Act::Hint { key: Some(key.clone()), words, seconds: 1 });
        self.acts.push(Act::Tell(json!({ "displays": stories(&self.displays), "set": { "key": key, "what": what, "value": value } })));
    }
    /// 走一格。内建屏的亮度会自己变，先问现在多少，问到了再走。
    fn nudge(&mut self, n: usize, up: bool) -> bool {
        let one = &self.displays[n];
        if one.value("light").is_none() {
            return false;
        }
        if one.how == How::System {
            self.steps.push((one.key.clone(), up));
            self.acts.push(Act::Ask(self.sent));
        } else {
            self.walk(n, up);
        }
        true
    }
    fn walk(&mut self, n: usize, up: bool) {
        let one = &self.displays[n];
        let (now, next) = (one.level(), walked(one.level(), up, false, one.ground(), one.soft()));
        let light = say(format!("亮度 {}", percent(next.light)), format!("Brightness {}", percent(next.light)));
        if next.dark == now.dark {
            self.step(n, "light", next.light, light);
        } else {
            let dark = say(format!("再压暗 {}", percent(next.dark)), format!("Extra dim {}", percent(next.dark)));
            self.step(n, "dark", next.dark, if next.dark > 0.0 { dark } else { light });
        }
    }

    /// 软件压暗全收掉。不管记着没有都清一遍，所以这边记错了也恢复得了。
    fn rescue(&mut self) {
        let dimmed: Vec<_> = (0..self.displays.len()).filter(|n| self.displays[*n].shade() < 0.999).collect();
        self.acts.push(Act::Clear);
        for n in &dimmed {
            let light = rescued(self.displays[*n].level(), self.displays[*n].soft()).light;
            self.change(*n, "light", light);
            self.set(*n, "dark", 0.0);
            self.acts.push(Act::Tell(json!({ "set": { "key": self.displays[*n].key, "what": "light", "value": light } })));
        }
        self.tell_all();
        let words = if dimmed.is_empty() { say("现在没有压暗", "Nothing is dimmed") } else { say("亮度恢复了", "Brightness restored") };
        self.acts.push(Act::Hint { key: None, words, seconds: 2 });
    }
    /// 拔了屏：剩下的也不再压着。
    pub fn screens(&mut self, now: &[String]) {
        let before: Vec<String> = self.displays.iter().map(|one| one.key.clone()).collect();
        if !lost(&before, now) {
            return;
        }
        for one in &mut self.displays {
            if one.soft() { one.put("light", 1.0) } else { one.put("dark", 0.0) }
        }
        self.acts.push(Act::Clear);
        self.tell_all();
    }

    /// 要不要每秒问一次内建屏：外接屏跟着它，或者它正压着。
    pub fn watching(&self) -> bool {
        self.follow && self.displays.iter().any(|one| one.inside) || self.displays.iter().any(|one| one.how == How::System && one.level().dark > 0.0)
    }
    pub fn ask(&mut self) {
        self.acts.push(Act::Ask(self.sent));
    }
    /// 问到了内建屏现在多亮。
    pub fn heard(&mut self, asked: u64, real: &HashMap<String, f64>) {
        // 问的路上用户又调过，问到的就是旧的
        let real = if asked == self.sent { real.clone() } else { HashMap::new() };
        for (key, up) in std::mem::take(&mut self.steps) {
            let Some(n) = self.find(&key) else { continue };
            // 连着按了几下的，后面几下从刚走到的地方接着走
            if asked == self.sent && let Some(now) = real.get(&key) {
                self.displays[n].put("light", *now);
            }
            self.walk(n, up);
        }
        if asked != self.sent {
            return;
        }
        let mut moved = false;
        // 压着时用户按了亮度键，或者自动亮度调上去了，就别再压着
        for n in 0..self.displays.len() {
            let one = &mut self.displays[n];
            let Some(now) = real.get(&one.key).filter(|now| one.level().dark > 0.0 && !one.ground().low(**now)) else { continue };
            one.put("light", *now);
            self.dim(n);
            moved = true;
        }
        moved |= self.follow && self.catch_up(&real);
        if moved {
            self.tell_all();
        }
    }
    fn catch_up(&mut self, real: &HashMap<String, f64>) -> bool {
        let Some(inside) = self.displays.iter_mut().find(|one| one.inside) else { return false };
        let Some(now) = real.get(&inside.key).copied() else { return false };
        let mut moved = (inside.value("light").unwrap_or(now) - now).abs() >= 0.01;
        if moved {
            inside.put("light", now);
        }
        for n in 0..self.displays.len() {
            let one = &self.displays[n];
            let Some(mine) = one.value("light").filter(|_| !one.inside && !self.apart.contains(&one.key)) else { continue };
            let (key, soft) = (one.key.clone(), one.soft());
            let Some(pair) = self.pairs.get(&key) else {
                self.pairs.insert(key, Pair { inside: now, outside: mine });
                continue;
            };
            let next = pair.outside(now);
            if !worth_moving(mine, next) {
                continue;
            }
            self.set(n, "light", next);
            if !soft {
                self.chosen.entry(key.clone()).or_default().insert("light".into(), next);
            }
            self.acts.push(Act::Tell(json!({ "set": { "key": key, "what": "light", "value": next } })));
            moved = true;
        }
        moved
    }

    /// 音量键该调哪块屏。
    pub fn speaker(&self, device: &str, on_display: bool, system_can: bool) -> Option<String> {
        let loud: Vec<_> = self.displays.iter().filter(|one| !one.inside && one.value("volume").is_some()).map(|one| (one.key.clone(), one.name.clone())).collect();
        speaker(device, on_display, system_can, &loud).filter(|_| self.volume)
    }
    pub fn sound(&mut self, key: &str, pressed: Sound, fine: bool) {
        let Some((n, now)) = self.find(key).and_then(|n| Some((n, self.displays[n].value("volume")?))) else { return };
        let next = match pressed {
            Sound::Mute if now > 0.0 => {
                self.before.insert(key.into(), now);
                0.0
            }
            Sound::Mute => self.before.get(key).copied().unwrap_or(0.3),
            _ => stepped(now, pressed == Sound::Up, fine),
        };
        let words = if next == 0.0 { say("静音", "Muted") } else { say(format!("音量 {}", percent(next)), format!("Volume {}", percent(next))) };
        self.step(n, "volume", next, words);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(key: &str, how: How, values: &[(&str, f64)]) -> Display {
        let values = values.iter().map(|(what, value)| (what.to_string(), *value)).collect();
        Display { key: key.into(), name: key.to_uppercase(), inside: how == How::System, how, values, quiet: None, loud: 0.0 }
    }
    /// 一块内建的，一块能控制的，一块只能软件调的。
    fn desk() -> Desk {
        let mut desk = Desk::default();
        desk.found(false, vec![one("in", How::System, &[("light", 0.5), ("dark", 0.0)]), one("out", How::Channel, &[("light", 0.8), ("dark", 0.0), ("volume", 0.4)]), one("old", How::Soft, &[("light", 1.0)])]);
        desk.acts.clear();
        desk
    }
    fn real(light: f64) -> HashMap<String, f64> {
        HashMap::from([("in".to_string(), light)])
    }
    fn sent(desk: &mut Desk) -> Vec<String> {
        desk.acts.drain(..).filter_map(|act| match act {
            Act::Send { key, what, value } => Some(format!("{key} {what} {value:.3}")),
            Act::Shade(key, part) if part < 1.0 => Some(format!("{key} shade {part:.3}")),
            _ => None,
        }).collect()
    }
    fn light(desk: &Desk, n: usize) -> f64 {
        desk.displays[n].level().light
    }

    #[test]
    fn tells_the_tool_what_it_expects() {
        let mut desk = desk();
        desk.tell_all();
        let Some(Act::Tell(said)) = desk.acts.pop() else { panic!() };
        assert_eq!(said["displays"][1], json!({ "key": "out", "name": "OUT", "inside": false, "how": "channel", "values": { "light": 0.8, "dark": 0.0, "volume": 0.4 }, "bottom": 0.0, "low": 0.005 }));
        assert_eq!(said["displays"][0]["bottom"], json!(0.0625));
    }
    #[test]
    fn dragging_sets_the_lamp_or_the_picture() {
        let mut desk = desk();
        desk.hear(&json!({ "key": "out", "what": "light", "value": 0.0 }), None);
        desk.hear(&json!({ "key": "out", "what": "dark", "value": 1.0 }), None);
        desk.hear(&json!({ "key": "old", "what": "light", "value": 0.0 }), None);
        desk.hear(&json!({ "key": "in", "what": "light", "value": 0.0 }), None);
        assert_eq!(sent(&mut desk), ["out light 0.000", "out shade 0.150", "old shade 0.080", "in light 0.062"]);
        desk.hear(&json!({ "key": "out", "what": "light", "value": 0.5 }), None);
        assert_eq!((sent(&mut desk), desk.displays[1].level().dark), (vec!["out light 0.500".into()], 0.0));
        desk.hear(&json!({ "key": "nope", "what": "light", "value": 0.5 }), None);
        desk.hear(&json!({ "key": "out", "what": "contrast", "value": 0.5 }), None);
        assert!(sent(&mut desk).is_empty());
    }
    #[test]
    fn external_displays_follow_the_built_in_one_in_proportion() {
        let mut desk = desk();
        desk.hear(&json!({ "follow": true, "apart": ["old"] }), None);
        assert!(desk.watching());
        desk.heard(0, &real(0.5));
        desk.heard(0, &real(0.25));
        assert_eq!(sent(&mut desk), ["out light 0.400"]);
        desk.heard(0, &real(0.5));
        assert_eq!(sent(&mut desk), ["out light 0.800"]);
        // 单独调过，就从调好的样子接着跟
        desk.hear(&json!({ "key": "out", "what": "light", "value": 0.2 }), None);
        desk.heard(0, &real(0.5));
        desk.heard(0, &real(1.0));
        assert_eq!(sent(&mut desk), ["out light 0.200", "out light 1.000"]);
        assert_eq!(light(&desk, 2), 1.0);
        desk.hear(&json!({ "follow": false }), None);
        assert!(!desk.watching());
    }
    #[test]
    fn an_answer_older_than_the_last_change_is_ignored() {
        let mut desk = desk();
        desk.hear(&json!({ "follow": true }), None);
        desk.hear(&json!({ "key": "in", "what": "light", "value": 0.9 }), None);
        desk.heard(0, &real(0.5));
        assert_eq!(light(&desk, 0), 0.9);
        desk.heard(1, &real(0.7));
        assert_eq!(light(&desk, 0), 0.7);
    }
    #[test]
    fn steps_wait_for_the_real_brightness() {
        let mut desk = desk();
        desk.hear(&json!({ "nudge": false }), Some("in"));
        desk.hear(&json!({ "nudge": false }), Some("in"));
        assert_eq!(desk.acts, [Act::Ask(0), Act::Ask(0)]);
        desk.heard(0, &real(0.75));
        assert_eq!(sent(&mut desk), ["in light 0.688", "in light 0.625"]);
        desk.hear(&json!({ "nudge": true }), Some("out"));
        assert_eq!(sent(&mut desk), ["out light 0.863"]);
        desk.hear(&json!({ "nudge": true }), None);
        assert!(matches!(&desk.acts[..], [Act::Tell(said)] if said["problem"].is_string()));
    }
    #[test]
    fn restoring_brings_every_display_back() {
        let mut desk = desk();
        for (key, what, value) in [("out", "light", 0.0), ("out", "dark", 1.0), ("old", "light", 0.0)] {
            desk.hear(&json!({ "key": key, "what": what, "value": value }), None);
        }
        desk.acts.clear();
        desk.hear(&json!({ "restore": true }), None);
        assert_eq!(desk.acts[0], Act::Clear);
        assert_eq!((light(&desk, 1), light(&desk, 2)), (0.25, 1.0));
        assert_eq!(sent(&mut desk), ["out light 0.250"]);
    }
    #[test]
    fn unplugging_one_lifts_the_darkness_on_the_rest() {
        let mut desk = desk();
        desk.hear(&json!({ "key": "old", "what": "light", "value": 0.0 }), None);
        desk.acts.clear();
        let keys = |all: &[&str]| all.iter().map(|one| one.to_string()).collect::<Vec<_>>();
        desk.screens(&keys(&["in", "out", "old", "new"]));
        assert!(desk.acts.is_empty());
        desk.screens(&keys(&["in", "old"]));
        assert_eq!((&desk.acts[0], light(&desk, 2)), (&Act::Clear, 1.0));
    }
    #[test]
    fn a_display_that_woke_up_gets_its_settings_back() {
        let mut desk = desk();
        for (what, value) in [("light", 0.0), ("dark", 0.5)] {
            desk.hear(&json!({ "key": "out", "what": what, "value": value }), None);
        }
        desk.acts.clear();
        desk.found(true, vec![one("out", How::Channel, &[("light", 1.0), ("dark", 0.0), ("volume", 0.4)])]);
        assert_eq!(sent(&mut desk), ["out light 0.000", "out shade 0.575"]);
        // 用户自己要重新找的，照显示器现在的
        desk.found(false, vec![one("out", How::Channel, &[("light", 0.6), ("dark", 0.0)])]);
        assert_eq!((sent(&mut desk), light(&desk, 0), desk.displays[0].level().dark), (vec![], 0.6, 0.0));
    }
    #[test]
    fn raising_the_lamp_elsewhere_lifts_the_darkness() {
        let mut desk = desk();
        for (what, value) in [("light", 0.0), ("dark", 0.5)] {
            desk.hear(&json!({ "key": "in", "what": what, "value": value }), None);
        }
        assert!(desk.watching());
        desk.heard(1, &real(0.06));
        assert_eq!(desk.displays[0].level().dark, 0.5);
        desk.heard(1, &real(0.4));
        assert_eq!((desk.displays[0].level().dark, desk.watching()), (0.0, false));
    }
    #[test]
    fn volume_keys_mute_and_come_back() {
        let mut desk = desk();
        assert_eq!(desk.speaker("OUT", true, false), None);
        desk.hear(&json!({ "volume": true }), None);
        assert_eq!(desk.speaker("OUT", true, false).as_deref(), Some("out"));
        desk.displays[1].quiet = Some(false);
        desk.sound("out", Sound::Mute, false);
        desk.sound("out", Sound::Mute, false);
        desk.sound("out", Sound::Up, false);
        desk.sound("in", Sound::Up, false);
        assert_eq!(sent(&mut desk), ["out volume 0.000", "out mute 1.000", "out volume 0.400", "out mute 0.000", "out volume 0.463"]);
    }
    #[test]
    fn a_display_muted_by_its_own_button_stays_muted() {
        let mut desk = desk();
        desk.hear(&json!({ "key": "out", "what": "volume", "value": 0.4 }), None);
        desk.acts.clear();
        let mut muted = one("out", How::Channel, &[("light", 0.8), ("dark", 0.0), ("volume", 0.0)]);
        (muted.quiet, muted.loud) = (Some(true), 0.7);
        desk.found(true, vec![muted]);
        assert!(sent(&mut desk).is_empty());
        desk.sound("out", Sound::Mute, false);
        assert_eq!(sent(&mut desk), ["out volume 0.700", "out mute 0.000"]);
    }
}
