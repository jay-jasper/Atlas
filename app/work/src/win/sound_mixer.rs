//! 各应用的音量，调的就是系统音量合成器里那一条。没写进 `wants` 的完全不碰。没在真机上跑过。
//! 和 Mac 不一样：系统会一直记着调过的音量，所以改之前先把原来的写进 `mixer.json`，停了照着还原；
//! 被强行结束了，下次开着时再还原。应用没开着的改不了，等它下次出声。

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs, io,
    path::PathBuf,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use super::{
    Job, once,
    sound::{App, Com, Session, Way, icon, sessions, text, trouble},
    sound_rules::{Journal, Kept, Level, Want, mixed},
    stays,
};
use crate::{Done, Trouble, Work};

fn apps(_: &Value, _: &Work) -> Done {
    let _com = Com::new();
    let mut all: BTreeMap<String, (String, bool, bool)> = BTreeMap::new();
    for way in Way::ALL {
        for one in sessions(way) {
            let row = all.entry(one.app.id).or_insert((one.app.name, false, false));
            if way == Way::Out { row.1 |= one.playing } else { row.2 |= one.playing }
        }
    }
    let mut all: Vec<_> = all.into_iter().collect();
    all.sort_by(|a, b| a.1.0.cmp(&b.1.0));
    Ok(all.into_iter().map(|(id, (name, playing, hearing))| json!({ "id": id, "name": name, "playing": playing, "hearing": hearing })).collect())
}

struct Mixer {
    file: PathBuf,
    journal: Journal,
    wants: HashMap<String, Want>,
    /// 界面开着，用户在看。
    looking: bool,
    /// 每一份声音上次调成了什么。用户又在系统里自己调的，不跟他抢。
    done: HashMap<String, Level>,
    said: Value,
}
impl Mixer {
    fn new(file: PathBuf) -> Self {
        let journal = fs::read(&file).ok().and_then(|data| serde_json::from_slice(&data).ok()).unwrap_or_default();
        Self { file, journal, wants: HashMap::new(), looking: false, done: HashMap::new(), said: Value::Null }
    }
    fn save(&self) -> Result<(), Trouble> {
        if self.journal.is_empty() {
            return match fs::remove_file(&self.file) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error.into()),
                _ => Ok(()),
            };
        }
        let part = self.file.with_extension("part");
        fs::write(&part, serde_json::to_vec(&self.journal)?)?;
        Ok(fs::rename(part, &self.file)?)
    }
    fn take(&mut self, now: &Value) {
        if let Some(all) = now["wants"].as_object() {
            self.wants = all.iter().map(|(id, want)| (id.clone(), Want::read(want))).filter(|(_, want)| !want.plain()).collect();
        }
        if let Some(looking) = now["looking"].as_bool() {
            self.looking = looking;
            if looking {
                self.said = Value::Null;
            }
        }
    }
    /// 谁开始出声、谁停了要自己去看。有人看着或调过应用时勤快些。
    fn pace(&self) -> Duration {
        Duration::from_secs(if self.looking || !self.wants.is_empty() || !self.journal.is_empty() { 3 } else { 15 })
    }
    /// 照想要的调好。返回没调成的和为什么。
    fn mix(&mut self, all: &[Session]) -> HashMap<String, String> {
        let mut failed = HashMap::new();
        for one in all {
            let Some(want) = self.wants.get(&one.app.id).cloned() else { continue };
            let mut set = || -> Result<Option<&'static str>, Trouble> {
                let now = one.level().map_err(|error| trouble(&error))?;
                let was = self.journal.get(&one.key).map_or(now, |kept| kept.was);
                let (to, missing) = mixed(&was, &want);
                if self.done.get(&one.once) != Some(&to) {
                    // 先记下再改；记不下来就不改
                    let before = self.journal.insert(one.key.clone(), Kept { was, set: to });
                    if let Err(error) = self.save() {
                        match before {
                            Some(kept) => self.journal.insert(one.key.clone(), kept),
                            None => self.journal.remove(&one.key),
                        };
                        return Err(error);
                    }
                    one.set(&to).map_err(|error| trouble(&error))?;
                    self.done.insert(one.once.clone(), to);
                }
                Ok(missing)
            };
            match set() {
                Ok(None) => {}
                Ok(Some(missing)) => _ = failed.insert(one.app.id.clone(), missing.to_owned()),
                Err(Trouble(code)) => _ = failed.insert(one.app.id.clone(), code),
            }
        }
        self.done.retain(|once, _| all.iter().any(|one| one.once == *once));
        failed
    }
    /// 不用再调的还原。用户后来自己在系统里改过的不动。
    fn put_back(&mut self, all: &[Session], every: bool) {
        let mut gone = HashSet::new();
        for one in all.iter().filter(|one| every || !self.wants.contains_key(&one.app.id)) {
            let Some(kept) = self.journal.get(&one.key) else { continue };
            let Ok(now) = one.level() else { continue };
            if !now.near(&kept.set) || one.set(&kept.was).is_ok() {
                gone.insert(one.key.clone());
                self.done.remove(&one.once);
            }
        }
        if !gone.is_empty() {
            self.journal.retain(|key, _| !gone.contains(key));
            _ = self.save();
        }
    }
    fn look(&mut self, work: &Work) {
        let all = sessions(Way::Out);
        self.put_back(&all, false);
        let failed = self.mix(&all);
        let mut rows: BTreeMap<&str, (&App, bool)> = BTreeMap::new();
        for one in &all {
            rows.entry(&one.app.id).or_insert((&one.app, false)).1 |= one.playing;
        }
        let mut rows: Vec<_> = rows.into_values().collect();
        rows.sort_by(|a, b| a.0.name.cmp(&b.0.name));
        let rows: Value = rows
            .into_iter()
            .map(|(app, playing)| {
                let mut row = json!({ "id": app.id, "name": app.name, "icon": icon(app), "playing": playing });
                if let Some(why) = failed.get(&app.id) {
                    row["failed"] = json!(why);
                }
                row
            })
            .collect();
        let now = json!({ "apps": rows });
        if now != self.said {
            work.say(now.clone());
            self.said = now;
        }
    }
}
fn mixer(data: &Value, work: &Work) -> Done {
    let _com = Com::new();
    let mut mixer = Mixer::new(PathBuf::from(text(data, "home")?).join("mixer.json"));
    mixer.take(&data["now"]);
    mixer.look(work);
    let mut looked = Instant::now();
    while !work.stopped() {
        std::thread::sleep(Duration::from_millis(50));
        let told = work.told();
        told.iter().for_each(|now| mixer.take(now));
        if !told.is_empty() || looked.elapsed() >= mixer.pace() {
            mixer.look(work);
            looked = Instant::now();
        }
    }
    mixer.put_back(&sessions(Way::Out), true);
    Ok(Value::Null)
}

pub const JOBS: &[Job] = &[once("audio.apps", apps), stays("audio.mixer", mixer)];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::idle;

    #[test]
    fn lists_apps() {
        assert!(apps(&Value::Null, &idle()).unwrap().is_array());
    }

    #[test]
    fn remembers_what_it_changed() {
        let (_place, base) = crate::tests::scratch("mixer");
        let file = base.join("mixer.json");
        let mut one = Mixer::new(file.clone());
        let level = Level { volume: 0.4, muted: false };
        one.journal.insert("a".into(), Kept { was: level, set: Level { volume: 0.2, muted: true } });
        one.save().unwrap();
        let mut again = Mixer::new(file.clone());
        assert_eq!(again.journal, one.journal);
        again.put_back(&[], true);
        assert!(file.exists(), "应用没开着，留着下次还原");
        again.journal.clear();
        again.save().unwrap();
        again.save().unwrap();
        assert!(!file.exists());
        again.take(&json!({ "wants": { "a.exe": { "volume": 1, "muted": false, "device": "" }, "b.exe": { "volume": 0.5 } }, "looking": false }));
        assert_eq!((again.wants.len(), again.pace()), (1, Duration::from_secs(3)));
    }
}
