//! 显示器归谁用：有哪几块、各是多少、谁动了一下以后该做什么。几个工具一起用时只有这一份，后说的算。
//! 只管想，做的事放进 `acts`，由 `displays.rs` 去做。和 `app/senses/DisplayDesk.swift` 对着写，工具听到的一样。
//!
//! 压暗记着是谁要的，要过的都走了就马上恢复；只是看着的不算。

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::{Value, json};

use super::displays_rules::{Ground, INSIDE, Level, OUTSIDE, Pair, lost, rescued, settled, shade, speaker, stepped, walked, worth_moving};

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
    fn dimmed(&self) -> bool {
        self.shade() < 0.999
    }
    fn put(&mut self, what: &str, value: f64) {
        self.values.insert(what.into(), value);
    }
    pub fn about(&self) -> Value {
        let how = match self.how {
            How::System => "system",
            How::Channel => "channel",
            How::Soft => "soft",
        };
        let ground = self.ground();
        json!({ "key": self.key, "name": self.name, "inside": self.inside, "how": how, "values": self.values, "bottom": ground.bottom, "low": ground.bottom + ground.slack })
    }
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
    Hint { key: Option<String>, words: String, seconds: u64 },
    /// 对哪件活说什么。
    Say(u64, Value),
    /// 停手这么多毫秒以后叫一次 `saved`，再来就重新数。
    Save(u64),
}
/// 按了哪个音量键。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Sound {
    Up,
    Down,
    Mute,
}

/// 一件开着的活。
struct User {
    id: u64,
    /// 哪个工具的。
    tool: String,
    chinese: bool,
    volume: bool,
    follow: bool,
    /// 只是开着界面，要看到内建屏现在多亮。
    watch: bool,
    /// 用户要单独调的，不跟着内建屏。
    apart: HashSet<String>,
}
#[derive(Default)]
pub struct Desk {
    pub displays: Vec<Display>,
    pub acts: Vec<Act>,
    users: Vec<User>,
    /// 要过压暗的那几件活。
    dimmers: HashSet<u64>,
    /// 用户调过的，屏幕醒来以后再设一遍：很多显示器会忘。
    chosen: HashMap<String, BTreeMap<String, f64>>,
    /// 还没告诉工具存下来的。
    unsaved: BTreeMap<String, BTreeMap<String, f64>>,
    /// 每块外接屏从哪里开始跟。用户调过那一块，就从调好的样子重新开始。
    pairs: HashMap<String, Pair>,
    /// 静音以前多大声。
    before: HashMap<String, f64>,
    /// 等问到现在多亮再走的几格，和是谁要走的。
    steps: Vec<(String, bool, u64)>,
    /// 内建屏调过几次。问的时候和回来的时候不一样，那次的就是旧的。
    sent: u64,
}
fn percent(value: f64) -> String {
    format!("{}%", (value * 100.0).round())
}
/// 先亮度后压暗：亮度到底了，压暗才算数。
fn wanted(all: &Value) -> Vec<(&'static str, f64)> {
    ["light", "dark", "contrast", "volume"].into_iter().filter_map(|what| Some((what, all[what].as_f64()?))).collect()
}

impl Desk {
    fn find(&self, key: &str) -> Option<usize> {
        self.displays.iter().position(|one| one.key == key)
    }
    pub fn list(&self) -> Value {
        self.displays.iter().map(Display::about).collect()
    }
    pub fn about(&self, key: &str) -> Value {
        self.find(key).map_or(Value::Null, |n| self.displays[n].about())
    }
    /// 没有工具开着：看到的可能是旧的。
    pub fn idle(&self) -> bool {
        self.users.is_empty()
    }
    fn tell(&mut self, but: Option<u64>) {
        let now = json!({ "displays": self.list() });
        self.acts.extend(self.users.iter().filter(|one| Some(one.id) != but).map(|one| Act::Say(one.id, now.clone())));
    }
    /// 替谁做的，话就用谁的语言。
    fn say(&self, by: &[u64], zh: String, en: String) -> String {
        if self.users.iter().find(|one| by.contains(&one.id)).is_none_or(|one| one.chinese) { zh } else { en }
    }

    // 谁在用

    pub fn add(&mut self, id: u64, tool: &str, chinese: bool, data: &Value) {
        if !self.idle() && !self.displays.is_empty() {
            self.acts.push(Act::Say(id, json!({ "displays": self.list() })));
        }
        self.users.push(User { id, tool: tool.into(), chinese, volume: false, follow: false, watch: false, apart: HashSet::new() });
        self.settle(id, data);
        // 崩了重开的，照最后说过的设置来
        self.settle(id, &data["now"]);
        self.acts.push(Act::Look { again: true });
    }
    pub fn leave(&mut self, id: u64) {
        self.users.retain(|one| one.id != id);
        self.dimmers.remove(&id);
        if self.dimmers.is_empty() && self.brighten() {
            self.tell(None);
        }
        self.tune();
        if self.idle() {
            (self.chosen, self.unsaved, self.before, self.steps) = Default::default();
        }
    }
    /// 换设置。没写的那几样不动。`keys` 不用看：Windows 不把亮度键告诉别的程序。
    fn settle(&mut self, id: u64, next: &Value) {
        for (key, values) in next["remembered"].as_object().into_iter().flatten() {
            self.chosen.entry(key.clone()).or_default().extend(wanted(values).into_iter().map(|(what, value)| (what.to_owned(), value)));
        }
        let Some(one) = self.users.iter_mut().find(|one| one.id == id) else { return };
        if let Some(on) = next["volume"].as_bool() {
            one.volume = on;
        }
        if let Some(on) = next["follow"].as_bool() {
            one.follow = on;
        }
        if let Some(on) = next["watch"].as_bool() {
            one.watch = on;
        }
        if let Some(keys) = next["apart"].as_array() {
            one.apart = keys.iter().filter_map(Value::as_str).map(Into::into).collect();
        }
        self.tune();
    }
    fn tune(&mut self) {
        let (follow, apart) = (self.follow(), self.apart());
        self.pairs.retain(|key, _| follow && !apart.contains(key));
    }
    fn follow(&self) -> bool {
        self.users.iter().any(|one| one.follow)
    }
    fn apart(&self) -> HashSet<String> {
        self.users.iter().filter(|one| one.follow).flat_map(|one| one.apart.iter().cloned()).collect()
    }
    /// 音量键归不归我们管。
    pub fn volume(&self) -> bool {
        self.users.iter().any(|one| one.volume)
    }

    /// 开着的活又说了一句。`mouse` 是鼠标在哪块屏。
    pub fn hear(&mut self, id: u64, now: &Value, mouse: Option<&str>) {
        self.settle(id, now);
        match now["do"].as_str() {
            // 几块一起调的，一次全设好，跟着内建屏的那边不会看到一半
            Some("change") => {
                for (key, values) in now["all"].as_object().into_iter().flatten() {
                    for (what, value) in wanted(values) {
                        match self.find(key) {
                            Some(n) => self.change(n, what, value, &[id]),
                            None if what != "dark" => _ = self.chosen.entry(key.clone()).or_default().insert(what.into(), value),
                            None => {}
                        }
                    }
                }
                self.tell(Some(id));
            }
            // 命令调的是鼠标所在的那块，内建屏也算
            Some("nudge") => {
                let Some(up) = now["up"].as_bool() else { return };
                if !mouse.and_then(|key| self.find(key)).is_some_and(|n| self.nudge(n, up, id)) {
                    self.acts.push(Act::Say(id, json!({ "none": true })));
                }
            }
            Some("restore") => self.rescue(id),
            Some("look") => {
                // 用户自己要重新找，多半是按过显示器上的按钮，从现在的样子重新跟
                self.pairs.clear();
                self.acts.push(Act::Look { again: false });
            }
            _ => {}
        }
    }
    /// 做一次的：调一块屏。没成就返回代号。
    pub fn set_once(&mut self, tool: &str, key: &str, values: &Value) -> Result<(), String> {
        let n = self.find(key).ok_or("gone:display")?;
        let (one, all) = (&self.displays[n], wanted(values));
        if let Some((what, _)) = all.iter().find(|(what, _)| one.value(what).is_none()) {
            return Err(format!("unsupported:displays.{what}"));
        }
        // 压暗要有人一直开着，才知道什么时候恢复
        let mine: Vec<u64> = self.users.iter().filter(|one| one.tool == tool).map(|one| one.id).collect();
        let darkens = all.iter().any(|(what, value)| *what == "dark" && *value > 0.0 || *what == "light" && one.soft() && *value < 1.0);
        if darkens && mine.is_empty() {
            return Err("failed:displays.open".into());
        }
        for (what, value) in all {
            self.change(n, what, value, &mine);
        }
        self.tell(None);
        Ok(())
    }
    pub fn asks_nothing(values: &Value) -> bool {
        wanted(values).is_empty()
    }

    // 找屏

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
        self.tell(None);
    }
    /// 拔了屏：剩下的也不再压着。
    pub fn screens(&mut self, now: &[String]) {
        let before: Vec<String> = self.displays.iter().map(|one| one.key.clone()).collect();
        if !lost(&before, now) {
            return;
        }
        self.dimmers.clear();
        if self.brighten() {
            self.tell(None);
        }
    }
    /// 压暗全收掉。返回刚才有没有压着的。
    fn brighten(&mut self) -> bool {
        if !self.displays.iter().any(Display::dimmed) {
            return false;
        }
        for one in &mut self.displays {
            if one.soft() { one.put("light", 1.0) } else { one.put("dark", 0.0) }
        }
        self.acts.push(Act::Clear);
        true
    }

    // 调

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
    /// 用户调的，不管是按键、命令还是拖的，都从这里过。`by` 是替谁调的。
    fn change(&mut self, n: usize, what: &str, value: f64, by: &[u64]) {
        self.set(n, what, value);
        let one = &self.displays[n];
        if one.dimmed() {
            self.dimmers.extend(by);
        }
        let (key, now) = (one.key.clone(), one.value(what).unwrap_or(value));
        if what == "light" && !one.inside {
            self.pairs.remove(&key);
        }
        // 软件压暗的不记：重新接上、重新打开时都是亮的
        if !one.soft() && what != "dark" {
            self.remember(n, what, now, 400);
        }
    }
    /// 拖着、跟着变的时候一直在来，停了再告诉工具存下来。
    fn remember(&mut self, n: usize, what: &str, value: f64, wait: u64) {
        let one = &self.displays[n];
        self.chosen.entry(one.key.clone()).or_default().insert(what.into(), value);
        // 系统管的自己不会忘，不用存
        if one.how == How::Channel {
            self.unsaved.entry(one.key.clone()).or_default().insert(what.into(), value);
            self.acts.push(Act::Save(wait));
        }
    }
    pub fn saved(&mut self) {
        let all = std::mem::take(&mut self.unsaved);
        if !all.is_empty() {
            self.acts.extend(self.users.iter().map(|one| Act::Say(one.id, json!({ "remember": all }))));
        }
    }
    /// 按键和命令调的：在那块屏上写现在多少。
    fn step(&mut self, n: usize, what: &str, value: f64, words: String, by: &[u64]) {
        self.change(n, what, value, by);
        self.acts.push(Act::Hint { key: Some(self.displays[n].key.clone()), words, seconds: 1 });
        self.tell(None);
    }
    /// 走一格。内建屏的亮度会自己变，先问现在多少，问到了再走。
    fn nudge(&mut self, n: usize, up: bool, id: u64) -> bool {
        let one = &self.displays[n];
        if one.value("light").is_none() {
            return false;
        }
        if one.how == How::System {
            self.steps.push((one.key.clone(), up, id));
            self.acts.push(Act::Ask(self.sent));
        } else {
            self.walk(n, up, id);
        }
        true
    }
    fn walk(&mut self, n: usize, up: bool, id: u64) {
        let (one, by) = (&self.displays[n], [id]);
        let (now, next) = (one.level(), walked(one.level(), up, false, one.ground(), one.soft()));
        let (light, dark) = (percent(next.light), percent(next.dark));
        let bright = self.say(&by, format!("亮度 {light}"), format!("Brightness {light}"));
        if next.dark == now.dark {
            self.step(n, "light", next.light, bright, &by);
        } else {
            let words = if next.dark > 0.0 { self.say(&by, format!("额外调暗 {dark}"), format!("Extra dim {dark}")) } else { bright };
            self.step(n, "dark", next.dark, words, &by);
        }
    }
    /// 马上恢复：压暗全收掉，灯在最低的也抬到看得清。
    fn rescue(&mut self, id: u64) {
        let dimmed: Vec<_> = (0..self.displays.len()).filter(|n| self.displays[*n].dimmed()).collect();
        // 不管记着没有都清一遍，这边记错了也恢复得了
        self.acts.push(Act::Clear);
        for n in &dimmed {
            let light = rescued(self.displays[*n].level(), self.displays[*n].soft()).light;
            self.change(*n, "light", light, &[]);
            self.set(*n, "dark", 0.0);
        }
        self.dimmers.clear();
        self.tell(None);
        let words = if dimmed.is_empty() { ("当前没有调暗", "Nothing is dimmed") } else { ("亮度已恢复", "Brightness restored") };
        self.acts.push(Act::Hint { key: None, words: self.say(&[id], words.0.into(), words.1.into()), seconds: 2 });
    }

    // 跟着内建屏

    /// 要不要每秒问一次内建屏：外接屏跟着它，有界面正显示着，或者它正压着。
    pub fn watching(&self) -> bool {
        self.users.iter().any(|one| one.follow || one.watch) && self.displays.iter().any(|one| one.inside) || self.displays.iter().any(|one| one.how == How::System && one.level().dark > 0.0)
    }
    pub fn ask(&mut self) {
        self.acts.push(Act::Ask(self.sent));
    }
    /// 问到了内建屏现在多亮。
    pub fn heard(&mut self, asked: u64, real: &HashMap<String, f64>) {
        for (key, up, id) in std::mem::take(&mut self.steps) {
            // 要走的那个工具已经停了，走了就没人恢复
            let (Some(n), true) = (self.find(&key), self.users.iter().any(|one| one.id == id)) else { continue };
            // 连着按了几下的，后面几下从刚走到的地方接着走
            if asked == self.sent && let Some(now) = real.get(&key) {
                self.displays[n].put("light", *now);
            }
            self.walk(n, up, id);
        }
        // 问的路上用户又调过，问到的就是旧的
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
        moved |= self.users.iter().any(|one| one.follow || one.watch) && self.catch_up(real);
        if moved {
            self.tell(None);
        }
    }
    fn catch_up(&mut self, real: &HashMap<String, f64>) -> bool {
        let Some(inside) = self.displays.iter_mut().find(|one| one.inside) else { return false };
        let Some(now) = real.get(&inside.key).copied() else { return false };
        let mut moved = (inside.value("light").unwrap_or(now) - now).abs() >= 0.01;
        if moved {
            inside.put("light", now);
        }
        if !self.follow() {
            return moved;
        }
        let apart = self.apart();
        let followers: Vec<u64> = self.users.iter().filter(|one| one.follow).map(|one| one.id).collect();
        for n in 0..self.displays.len() {
            let one = &self.displays[n];
            let Some(mine) = one.value("light").filter(|_| !one.inside && !apart.contains(&one.key)) else { continue };
            let Some(pair) = self.pairs.get(&one.key) else {
                self.pairs.insert(one.key.clone(), Pair { inside: now, outside: mine });
                continue;
            };
            let next = pair.outside(now);
            if !worth_moving(mine, next) {
                continue;
            }
            self.set(n, "light", next);
            if self.displays[n].dimmed() {
                self.dimmers.extend(&followers);
            }
            if !self.displays[n].soft() {
                self.remember(n, "light", next, 2000);
            }
            moved = true;
        }
        moved
    }

    // 音量键

    /// 音量键该调哪块屏。
    pub fn speaker(&self, device: &str, on_display: bool, system_can: bool) -> Option<String> {
        let loud: Vec<_> = self.displays.iter().filter(|one| !one.inside && one.value("volume").is_some()).map(|one| (one.key.clone(), one.name.clone())).collect();
        speaker(device, on_display, system_can, &loud).filter(|_| self.volume())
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
        let by: Vec<u64> = self.users.iter().filter(|one| one.volume).map(|one| one.id).collect();
        let words = if next == 0.0 { self.say(&by, "静音".into(), "Muted".into()) } else { self.say(&by, format!("音量 {}", percent(next)), format!("Volume {}", percent(next))) };
        self.step(n, "volume", next, words, &by);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(key: &str, how: How, values: &[(&str, f64)]) -> Display {
        let values = values.iter().map(|(what, value)| (what.to_string(), *value)).collect();
        Display { key: key.into(), name: key.to_uppercase(), inside: how == How::System, how, values, quiet: None, loud: 0.0 }
    }
    /// 一块内建的，一块能控制的，一块只能软件调的。工具 `a` 开着，是 1 号活。
    fn desk() -> Desk {
        let mut desk = Desk::default();
        desk.add(1, "a", true, &Value::Null);
        assert_eq!(desk.acts, [Act::Look { again: true }]);
        desk.found(true, vec![one("in", How::System, &[("light", 0.5), ("dark", 0.0)]), one("out", How::Channel, &[("light", 0.8), ("dark", 0.0), ("volume", 0.4)]), one("old", How::Soft, &[("light", 1.0)])]);
        desk.acts.clear();
        desk
    }
    fn change(desk: &mut Desk, id: u64, key: &str, what: &str, value: f64) {
        desk.hear(id, &json!({ "do": "change", "all": { key: { what: value } } }), None);
    }
    fn real(light: f64) -> HashMap<String, f64> {
        HashMap::from([("in".to_string(), light)])
    }
    fn sent(desk: &mut Desk) -> Vec<String> {
        desk.acts.drain(..).filter_map(|act| match act {
            Act::Send { key, what, value } => Some(format!("{key} {what} {value:.3}")),
            Act::Shade(key, part) if part < 1.0 => Some(format!("{key} shade {part:.3}")),
            Act::Clear => Some("clear".into()),
            _ => None,
        }).collect()
    }
    /// 这件活听到的。
    fn told(desk: &mut Desk, id: u64) -> Vec<Value> {
        desk.acts.drain(..).filter_map(|act| if let Act::Say(to, what) = act { (to == id).then_some(what) } else { None }).collect()
    }
    fn light(desk: &Desk, n: usize) -> f64 {
        desk.displays[n].level().light
    }

    #[test]
    fn tells_the_tool_what_it_expects() {
        let desk = desk();
        assert_eq!(desk.about("out"), json!({ "key": "out", "name": "OUT", "inside": false, "how": "channel", "values": { "light": 0.8, "dark": 0.0, "volume": 0.4 }, "bottom": 0.0, "low": 0.005 }));
        assert_eq!((&desk.list()[0]["bottom"], &desk.list()[2]["values"]), (&json!(0.0625), &json!({ "light": 1.0 })));
        assert_eq!(desk.about("nope"), Value::Null);
    }
    #[test]
    fn dragging_sets_the_lamp_or_the_picture() {
        let mut desk = desk();
        for (key, what, value) in [("out", "light", 0.0), ("out", "dark", 1.0), ("old", "light", 0.0), ("in", "light", 0.0)] {
            change(&mut desk, 1, key, what, value);
        }
        assert_eq!(sent(&mut desk), ["out light 0.000", "out shade 0.150", "old shade 0.080", "in light 0.062"]);
        change(&mut desk, 1, "out", "light", 0.5);
        assert_eq!((sent(&mut desk), desk.displays[1].level().dark), (vec!["out light 0.500".into()], 0.0));
        change(&mut desk, 1, "nope", "light", 0.5);
        change(&mut desk, 1, "out", "contrast", 0.5);
        assert!(sent(&mut desk).is_empty());
        // 一次写两样，先亮度后压暗
        desk.hear(1, &json!({ "do": "change", "all": { "out": { "dark": 0.5, "light": 0 } } }), None);
        assert_eq!(sent(&mut desk), ["out light 0.000", "out shade 0.575"]);
    }
    #[test]
    fn two_tools_share_one_state_and_the_last_to_dim_restores() {
        let mut desk = desk();
        desk.add(2, "b", false, &Value::Null);
        assert_eq!(told(&mut desk, 2).len(), 1, "后来的马上知道现在怎样");
        change(&mut desk, 1, "old", "light", 0.5);
        assert!(desk.acts.iter().all(|act| !matches!(act, Act::Say(1, _))), "自己调的不再说");
        assert_eq!(told(&mut desk, 2)[0]["displays"][2]["values"]["light"], json!(0.5));
        change(&mut desk, 2, "old", "light", 0.25);
        desk.acts.clear();
        desk.leave(1);
        assert!(sent(&mut desk).is_empty() && light(&desk, 2) == 0.25, "还有人要");
        desk.leave(2);
        assert_eq!((sent(&mut desk), light(&desk, 2), desk.idle()), (vec!["clear".into()], 1.0, true));
    }
    #[test]
    fn someone_only_watching_does_not_keep_it_dark() {
        let mut desk = desk();
        desk.add(2, "b", false, &Value::Null);
        change(&mut desk, 1, "old", "light", 0.5);
        desk.acts.clear();
        desk.leave(1);
        assert_eq!(desk.acts[0], Act::Clear);
        assert_eq!(told(&mut desk, 2)[0]["displays"][2]["values"]["light"], json!(1.0));
    }
    #[test]
    fn setting_once_needs_someone_to_undo_the_dimming() {
        let mut desk = desk();
        let no = |desk: &mut Desk, key: &str, values: Value| desk.set_once("b", key, &values).unwrap_err();
        assert_eq!(no(&mut desk, "old", json!({ "light": 0.5 })), "failed:displays.open");
        assert_eq!(no(&mut desk, "out", json!({ "light": 0, "dark": 0.5 })), "failed:displays.open");
        assert_eq!(no(&mut desk, "nope", json!({ "light": 0.5 })), "gone:display");
        assert_eq!(no(&mut desk, "out", json!({ "contrast": 0.5 })), "unsupported:displays.contrast");
        assert_eq!(no(&mut desk, "old", json!({ "dark": 0.5 })), "unsupported:displays.dark");
        assert!(desk.acts.is_empty(), "没成的什么都不动");
        assert_eq!(desk.set_once("b", "out", &json!({ "light": 1 })), Ok(()), "不压暗的谁都行");
        assert_eq!(desk.set_once("a", "old", &json!({ "light": 0.5 })), Ok(()));
        desk.acts.clear();
        desk.leave(1);
        assert_eq!(sent(&mut desk), ["clear"]);
        assert!(Desk::asks_nothing(&json!({ "key": "x" })) && !Desk::asks_nothing(&json!({ "volume": 0 })));
    }
    #[test]
    fn what_the_user_chose_is_kept_for_next_time() {
        let mut desk = desk();
        change(&mut desk, 1, "out", "light", 0.3);
        change(&mut desk, 1, "out", "volume", 0.2);
        change(&mut desk, 1, "in", "light", 0.3);
        change(&mut desk, 1, "old", "light", 0.3);
        assert_eq!(desk.acts.iter().filter(|act| **act == Act::Save(400)).count(), 2, "系统管的、软件压的不用存");
        desk.acts.clear();
        desk.saved();
        desk.saved();
        assert_eq!(told(&mut desk, 1), [json!({ "remember": { "out": { "light": 0.3, "volume": 0.2 } } })]);
        // 下次一打开就照着设；`now` 是断了以前最后说的
        let mut next = Desk::default();
        next.add(7, "a", true, &json!({ "remembered": { "out": { "light": 0.3, "volume": 0.2 } }, "now": { "remembered": { "out": { "light": 0.6 } } } }));
        next.found(true, vec![one("out", How::Channel, &[("light", 1.0), ("dark", 0.0), ("volume", 0.2)])]);
        assert_eq!(sent(&mut next), ["out light 0.600"]);
    }
    #[test]
    fn external_displays_follow_the_built_in_one_in_proportion() {
        let mut desk = desk();
        desk.hear(1, &json!({ "follow": true, "apart": ["old"] }), None);
        assert!(desk.watching());
        desk.heard(0, &real(0.5));
        desk.heard(0, &real(0.25));
        assert!(desk.acts.contains(&Act::Save(2000)));
        assert_eq!(sent(&mut desk), ["out light 0.400"]);
        desk.heard(0, &real(0.5));
        assert_eq!(sent(&mut desk), ["out light 0.800"]);
        // 单独调过，就从调好的样子接着跟
        change(&mut desk, 1, "out", "light", 0.2);
        desk.heard(0, &real(0.5));
        desk.heard(0, &real(1.0));
        assert_eq!(sent(&mut desk), ["out light 0.200", "out light 1.000"]);
        assert_eq!(light(&desk, 2), 1.0);
        desk.hear(1, &json!({ "follow": false }), None);
        assert!(!desk.watching());
    }
    #[test]
    fn an_open_window_only_sees_the_built_in_one() {
        let mut desk = desk();
        desk.hear(1, &json!({ "watch": true }), None);
        assert!(desk.watching());
        desk.heard(0, &real(0.5));
        desk.heard(0, &real(0.25));
        assert!(sent(&mut desk).is_empty(), "外接屏不跟着动");
        assert_eq!(desk.displays.iter().find(|one| one.inside).unwrap().value("light"), Some(0.25));
        desk.hear(1, &json!({ "watch": false }), None);
        assert!(!desk.watching());
    }
    #[test]
    fn a_soft_display_dimmed_by_following_comes_back_too() {
        let mut desk = desk();
        desk.hear(1, &json!({ "follow": true }), None);
        desk.heard(0, &real(0.5));
        desk.heard(0, &real(0.25));
        assert_eq!(light(&desk, 2), 0.5);
        desk.acts.clear();
        desk.leave(1);
        assert_eq!(sent(&mut desk), ["clear"]);
    }
    #[test]
    fn an_answer_older_than_the_last_change_is_ignored() {
        let mut desk = desk();
        desk.hear(1, &json!({ "follow": true }), None);
        change(&mut desk, 1, "in", "light", 0.9);
        desk.heard(0, &real(0.5));
        assert_eq!(light(&desk, 0), 0.9);
        desk.heard(1, &real(0.7));
        assert_eq!(light(&desk, 0), 0.7);
    }
    #[test]
    fn steps_wait_for_the_real_brightness() {
        let mut desk = desk();
        let nudge = |up: bool| json!({ "do": "nudge", "up": up });
        desk.hear(1, &nudge(false), Some("in"));
        desk.hear(1, &nudge(false), Some("in"));
        assert_eq!(desk.acts, [Act::Ask(0), Act::Ask(0)]);
        desk.heard(0, &real(0.75));
        assert!(desk.acts.contains(&Act::Hint { key: Some("in".into()), words: "亮度 69%".into(), seconds: 1 }));
        assert_eq!(sent(&mut desk), ["in light 0.688", "in light 0.625"]);
        desk.hear(1, &nudge(true), Some("out"));
        assert_eq!(sent(&mut desk), ["out light 0.863"]);
        desk.hear(1, &nudge(true), None);
        assert_eq!(told(&mut desk, 1), [json!({ "none": true })]);
        // 还没问到就停了：不再走
        desk.hear(1, &nudge(false), Some("in"));
        desk.leave(1);
        desk.acts.clear();
        desk.heard(2, &real(0.06));
        assert!(desk.acts.is_empty());
    }
    #[test]
    fn restoring_brings_every_display_back() {
        let mut desk = desk();
        for (key, what, value) in [("out", "light", 0.0), ("out", "dark", 1.0), ("old", "light", 0.0)] {
            change(&mut desk, 1, key, what, value);
        }
        desk.acts.clear();
        desk.hear(1, &json!({ "do": "restore" }), None);
        assert_eq!((light(&desk, 1), light(&desk, 2)), (0.25, 1.0));
        assert_eq!(desk.acts.last(), Some(&Act::Hint { key: None, words: "亮度已恢复".into(), seconds: 2 }));
        assert_eq!(sent(&mut desk), ["clear", "out light 0.250"]);
    }
    #[test]
    fn unplugging_one_lifts_the_darkness_on_the_rest() {
        let mut desk = desk();
        change(&mut desk, 1, "old", "light", 0.0);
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
            change(&mut desk, 1, "out", what, value);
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
            change(&mut desk, 1, "in", what, value);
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
        desk.hear(1, &json!({ "volume": true }), None);
        assert_eq!(desk.speaker("OUT", true, false).as_deref(), Some("out"));
        desk.displays[1].quiet = Some(false);
        for pressed in [Sound::Mute, Sound::Mute, Sound::Up, Sound::Down] {
            desk.sound("out", pressed, false);
        }
        desk.sound("in", Sound::Up, false);
        assert_eq!(sent(&mut desk), ["out volume 0.000", "out mute 1.000", "out volume 0.400", "out mute 0.000", "out volume 0.463", "out volume 0.400"]);
    }
    #[test]
    fn a_display_muted_by_its_own_button_stays_muted() {
        let mut desk = desk();
        change(&mut desk, 1, "out", "volume", 0.4);
        desk.acts.clear();
        let mut muted = one("out", How::Channel, &[("light", 0.8), ("dark", 0.0), ("volume", 0.0)]);
        (muted.quiet, muted.loud) = (Some(true), 0.7);
        desk.found(true, vec![muted]);
        assert!(sent(&mut desk).is_empty());
        desk.sound("out", Sound::Mute, false);
        assert_eq!(sent(&mut desk), ["out volume 0.700", "out mute 0.000"]);
    }
}
