//! 装了哪些工具。每个工具一个文件夹，记录写在 `tools.json`。

use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    time::SystemTime,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    manifest::{Command, Manifest, Problem, is_inside, is_name, parse, problem},
    permissions::{Decision, Grants, Level, level},
};

/// 连续几次刚启动就崩溃，之后不再自动运行工具。
const CRASHES: u32 = 2;
/// 一个工具里用户最多自己做几条命令。
const MAX_CUSTOM: usize = 100;

/// 从哪来的。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// 随 Atlas 一起来的官方工具。
    Official,
    /// 开发者模式选的本地文件夹。
    Folder,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Installed {
    pub source: Source,
    /// 清单和脚本所在的文件夹。
    pub folder: PathBuf,
    pub enabled: bool,
    #[serde(default)]
    pub grants: Grants,
    /// 用户改过的设置。
    #[serde(default)]
    pub settings: BTreeMap<String, Value>,
    /// 用户改过的快捷键；空字符串是不要快捷键。
    #[serde(default)]
    pub hotkeys: BTreeMap<String, String>,
    /// 用同步文件夹和别的电脑同步。
    #[serde(default)]
    pub sync: bool,
    /// 最近一次打开同步是什么时候；从没开过是 0。
    #[serde(default)]
    pub synced_from: i64,
    /// 用户用这个工具做的命令，和清单里的一样能搜到、能设快捷键。
    #[serde(default)]
    pub custom: Vec<Command>,
    #[serde(skip)]
    pub manifest: Option<Manifest>,
    /// 清单为什么读不了。
    #[serde(skip)]
    pub problem: Option<(String, String)>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Saved {
    tools: BTreeMap<String, Installed>,
    /// 连续几次启动没撑过 10 秒。
    #[serde(default)]
    early_exits: u32,
    /// 上次在运行的工具。
    #[serde(default)]
    running: Vec<String>,
    /// 同步文件夹；没开就是空的。
    #[serde(default)]
    sync: Option<SyncPlace>,
    /// 这台电脑在同步文件夹里叫什么。
    #[serde(default)]
    device: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SyncPlace {
    pub folder: PathBuf,
    /// 设密码时的盐。和文件夹里的不一样，就是别的电脑换了密码。
    pub salt: String,
    /// 什么时候设的。重新设过就从头同步。
    #[serde(default)]
    pub since: i64,
}

pub struct Store {
    root: PathBuf,
    saved: Saved,
    /// 本地文件夹里的文件上次看到时的修改时间。
    seen: BTreeMap<String, SystemTime>,
    /// 前两次都崩了，这次先不运行。
    pub safe_mode: bool,
}

impl Store {
    /// 打开记录，并记下"正在启动"。撑过 10 秒后要调 `settled`。
    pub fn open(root: &Path) -> io::Result<Store> {
        fs::create_dir_all(root)?;
        let file = root.join("tools.json");
        let mut saved: Saved = match fs::read_to_string(&file) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|error| {
                // 坏了的留一份，不直接盖掉
                eprintln!("tools.json 读不了：{error}");
                let _ = fs::rename(&file, root.join("tools.broken.json"));
                Saved::default()
            }),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Saved::default(),
            Err(error) => return Err(error),
        };
        for tool in saved.tools.values_mut() {
            tool.reload();
        }
        let safe_mode = saved.early_exits >= CRASHES;
        saved.early_exits = saved.early_exits.saturating_add(1);
        let store = Store { root: root.to_owned(), saved, seen: BTreeMap::new(), safe_mode };
        store.save()?;
        Ok(store)
    }

    fn save(&self) -> io::Result<()> {
        let part = self.root.join("tools.json.part");
        fs::write(&part, serde_json::to_vec_pretty(&self.saved)?)?;
        fs::rename(part, self.root.join("tools.json"))
    }

    /// 这次启动正常，或者用户正常退出。
    pub fn settled(&mut self) -> io::Result<()> {
        self.saved.early_exits = 0;
        self.save()
    }

    pub fn all(&self) -> &BTreeMap<String, Installed> {
        &self.saved.tools
    }

    pub fn get(&self, id: &str) -> Option<&Installed> {
        self.saved.tools.get(id)
    }

    pub fn last_running(&self) -> &[String] {
        &self.saved.running
    }

    pub fn set_running(&mut self, ids: Vec<String>) -> io::Result<()> {
        self.saved.running = ids;
        self.save()
    }

    pub fn sync_place(&self) -> Option<&SyncPlace> {
        self.saved.sync.as_ref()
    }

    pub fn set_sync_place(&mut self, place: Option<SyncPlace>) -> io::Result<()> {
        self.saved.sync = place;
        self.save()
    }

    /// 这台电脑的编号，第一次用时定下来。
    pub fn device(&mut self) -> io::Result<String> {
        if self.saved.device.is_empty() {
            let mut bytes = [0u8; 6];
            getrandom::fill(&mut bytes).map_err(io::Error::other)?;
            self.saved.device = bytes.iter().map(|b| format!("{b:02x}")).collect();
            self.save()?;
        }
        Ok(self.saved.device.clone())
    }

    /// 工具自己的数据放哪。
    pub fn data_dir(&self, id: &str) -> PathBuf {
        self.root.join("data").join(id)
    }

    /// 看看文件夹里是什么，不安装。
    pub fn inspect(folder: &Path) -> Result<Manifest, Problem> {
        let read = |name: &str| fs::read_to_string(folder.join(name)).or_else(|_| problem("manifest.missing", name));
        let manifest = parse(&read("atlas.json")?)?;
        read("bundle.js")?;
        Ok(manifest)
    }

    /// 装上。普通权限就在这一步同意；换掉同一个工具时，旧的授权只留下清单里还有的。
    pub fn install(&mut self, folder: &Path, source: Source) -> Result<String, Problem> {
        let manifest = Self::inspect(folder)?;
        let id = manifest.id.clone();
        // `atlas.` 只留给官方工具，不然能读到它们存的数据
        if id.starts_with("atlas.") && source != Source::Official {
            return problem("manifest.reserved", id);
        }
        let old = self.saved.tools.remove(&id);
        let mut grants: Grants = BTreeMap::new();
        for name in manifest.permissions.keys() {
            let before = old.as_ref().filter(|o| o.source == source).and_then(|o| o.grants.get(name)).copied();
            let decision = before.or_else(|| (level(name) == Some(Level::Normal)).then_some(Decision::Allowed));
            grants.extend(decision.map(|d| (name.clone(), d)));
        }
        let (settings, hotkeys, custom, sync, synced_from) = old.map(|o| (o.settings, o.hotkeys, o.custom, o.sync, o.synced_from)).unwrap_or_default();
        let folder = folder.canonicalize().or_else(|e| problem("manifest.missing", e.to_string()))?;
        let tool =
            Installed { source, folder, enabled: true, grants, settings, hotkeys, custom, sync, synced_from, manifest: Some(manifest), problem: None };
        self.saved.tools.insert(id.clone(), tool);
        self.save().or_else(|e| problem("store.write", e.to_string()))?;
        Ok(id)
    }

    /// Atlas 换了位置或更新过，随它来的工具也在新的地方。新版多要的权限不自动给。
    pub fn follow_official(&mut self, folders: &[PathBuf]) -> io::Result<()> {
        for folder in folders {
            let Ok(manifest) = Store::inspect(folder) else { continue };
            let Some(tool) = self.saved.tools.get_mut(&manifest.id).filter(|t| t.source == Source::Official) else { continue };
            if tool.folder != *folder {
                tool.folder.clone_from(folder);
                tool.reload();
                self.save()?;
            }
        }
        Ok(())
    }

    /// 本地文件夹里的工具，从上次问到现在改过的。第一次问只记下来。
    pub fn changed(&mut self) -> Vec<String> {
        let mut changed = vec![];
        for (id, tool) in self.saved.tools.iter().filter(|(_, t)| t.source == Source::Folder) {
            let time = |name: &str| fs::metadata(tool.folder.join(name)).and_then(|m| m.modified()).ok();
            // 正在重新生成时文件会短暂不在，等它回来再说
            let Some(newest) = time("atlas.json").zip(time("bundle.js")).map(|(a, b)| a.max(b)) else { continue };
            if self.seen.insert(id.clone(), newest).is_some_and(|before| before != newest) {
                changed.push(id.clone());
            }
        }
        changed
    }

    /// 改一个工具的记录。没有这个工具返回 `false`。
    pub fn change(&mut self, id: &str, f: impl FnOnce(&mut Installed)) -> io::Result<bool> {
        let Some(tool) = self.saved.tools.get_mut(id) else { return Ok(false) };
        f(tool);
        self.save()?;
        Ok(true)
    }

    /// 卸载。本地文件夹是用户自己的，不碰。
    pub fn uninstall(&mut self, id: &str, delete_data: bool) -> io::Result<()> {
        if self.saved.tools.remove(id).is_none() {
            return Ok(());
        }
        self.save()?;
        let data = self.data_dir(id);
        if delete_data && data.exists() { fs::remove_dir_all(data) } else { Ok(()) }
    }
}

impl Installed {
    /// 还没装的工具，只用来看。
    pub fn unknown(folder: &Path) -> Installed {
        let (grants, settings, hotkeys, custom, sync, synced_from) = Default::default();
        Installed { source: Source::Folder, folder: folder.to_owned(), enabled: false, grants, settings, hotkeys, custom, sync, synced_from, manifest: None, problem: None }
    }

    /// 重新读清单。
    pub fn reload(&mut self) {
        match Store::inspect(&self.folder) {
            Ok(manifest) => (self.manifest, self.problem) = (Some(manifest), None),
            Err(p) => (self.manifest, self.problem) = (None, Some((p.key.to_owned(), p.detail))),
        }
    }

    /// 设置现在的值：用户改过的，没改过就是默认的。
    pub fn setting_values(&self) -> BTreeMap<String, Value> {
        let settings = self.manifest.iter().flat_map(|m| &m.settings);
        settings.map(|s| (s.id.clone(), self.settings.get(&s.id).unwrap_or(&s.default).clone())).collect()
    }

    /// 清单里的和用户自己做的。
    pub fn commands(&self) -> impl Iterator<Item = &Command> {
        self.manifest.iter().flat_map(|m| &m.commands).chain(&self.custom)
    }

    /// 存一条用户自己做的命令，编号相同就换掉。
    pub fn save_command(&mut self, command: Command) -> Result<(), String> {
        let named = is_name(&command.id) && !command.title.is_empty() && command.title.all().iter().all(|t| t.chars().count() <= 100);
        let own = self.manifest.iter().flat_map(|m| &m.commands).any(|c| c.id == command.id);
        if !named || own || command.icon.as_deref().is_some_and(|icon| !is_inside(icon)) {
            return Err(format!("command:{}", command.id));
        }
        match self.custom.iter().position(|c| c.id == command.id) {
            Some(at) => self.custom[at] = command,
            None if self.custom.len() >= MAX_CUSTOM => return Err("command:full".into()),
            None => self.custom.push(command),
        }
        Ok(())
    }

    pub fn delete_command(&mut self, id: &str) {
        self.custom.retain(|c| c.id != id);
        self.hotkeys.remove(id);
    }

    /// 清单建议的、以 `prefix` 开头的快捷键都不设。用户自己定的不动。
    pub fn drop_default_hotkeys(&mut self, prefix: &str) {
        for command in self.manifest.iter().flat_map(|m| &m.commands) {
            if command.hotkey.as_ref().is_some_and(|keys| keys.starts_with(prefix)) {
                self.hotkeys.entry(command.id.clone()).or_default();
            }
        }
    }

    /// 一条命令的快捷键：用户改过的，没改过就是清单建议的。
    pub fn hotkey(&self, command: &str) -> Option<&str> {
        let suggested = || self.commands().find(|c| c.id == command)?.hotkey.as_deref();
        self.hotkeys.get(command).map(String::as_str).or_else(suggested).filter(|keys| !keys.is_empty())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::tools::manifest::tests::sample;

    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Temp {
            let dir = std::env::temp_dir().join(format!("atlas-store-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("tool")).unwrap();
            fs::write(dir.join("tool/bundle.js"), "").unwrap();
            let temp = Temp(dir);
            temp.write(&sample());
            temp
        }
        fn tool(&self) -> PathBuf {
            self.0.join("tool")
        }
        fn write(&self, manifest: &Value) {
            fs::write(self.0.join("tool/atlas.json"), manifest.to_string()).unwrap();
        }
        fn open(&self) -> Store {
            Store::open(&self.0.join("root")).unwrap()
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const ID: &str = "alice.window-tool";

    #[test]
    fn installs_and_remembers() {
        let temp = Temp::new("remember");
        let mut store = temp.open();
        assert_eq!(store.install(&temp.tool(), Source::Folder).unwrap(), ID);
        store.change(ID, |t| _ = t.settings.insert("gap".into(), json!(8))).unwrap();
        let again = temp.open();
        let tool = again.get(ID).unwrap();
        assert_eq!(tool.setting_values()["gap"], json!(8));
        // 普通权限装上就有，敏感的要另外问
        assert_eq!(tool.grants.get("network:api.example.com"), Some(&Decision::Allowed));
        assert_eq!(tool.grants.get("windows.control"), None);
    }

    #[test]
    fn a_changed_manifest_gets_no_new_permission() {
        let temp = Temp::new("changed");
        let mut store = temp.open();
        store.install(&temp.tool(), Source::Folder).unwrap();
        let mut wider = sample();
        wider["permissions"]["network:evil.example.com"] = json!("别的");
        temp.write(&wider);
        store.change(ID, Installed::reload).unwrap();
        let tool = store.get(ID).unwrap();
        let verdict = super::super::permissions::check(tool.manifest.as_ref().unwrap(), &tool.grants, "network:evil.example.com");
        assert_eq!(verdict, super::super::permissions::Verdict::Ask);
    }

    #[test]
    fn a_folder_cannot_take_over_official_grants() {
        let temp = Temp::new("official");
        let mut store = temp.open();
        store.install(&temp.tool(), Source::Official).unwrap();
        store.change(ID, |t| _ = t.grants.insert("windows.control".into(), Decision::Allowed)).unwrap();
        store.install(&temp.tool(), Source::Official).unwrap();
        assert_eq!(store.get(ID).unwrap().grants.get("windows.control"), Some(&Decision::Allowed));
        store.install(&temp.tool(), Source::Folder).unwrap();
        assert_eq!(store.get(ID).unwrap().grants.get("windows.control"), None);
    }

    #[test]
    fn notices_a_changed_folder_once() {
        let temp = Temp::new("notice");
        let mut store = temp.open();
        store.install(&temp.tool(), Source::Folder).unwrap();
        assert!(store.changed().is_empty());
        let later = SystemTime::now() + std::time::Duration::from_secs(5);
        fs::File::options().write(true).open(temp.tool().join("bundle.js")).unwrap().set_modified(later).unwrap();
        assert_eq!(store.changed(), [ID]);
        assert!(store.changed().is_empty());
    }

    #[test]
    fn uninstall_keeps_data_unless_asked() {
        let temp = Temp::new("uninstall");
        let mut store = temp.open();
        for delete in [false, true] {
            store.install(&temp.tool(), Source::Folder).unwrap();
            fs::create_dir_all(store.data_dir(ID)).unwrap();
            store.uninstall(ID, delete).unwrap();
            assert_eq!(store.data_dir(ID).exists(), !delete);
        }
        assert!(temp.tool().join("atlas.json").exists());
    }

    #[test]
    fn stops_running_tools_after_two_early_exits() {
        let temp = Temp::new("crash");
        assert!(!temp.open().safe_mode);
        assert!(!temp.open().safe_mode);
        let mut third = temp.open();
        assert!(third.safe_mode);
        third.settled().unwrap();
        assert!(!temp.open().safe_mode);
    }

    #[test]
    fn a_broken_file_is_kept_aside() {
        let temp = Temp::new("broken");
        fs::create_dir_all(temp.0.join("root")).unwrap();
        fs::write(temp.0.join("root/tools.json"), "{ 坏了").unwrap();
        assert!(temp.open().all().is_empty());
        assert!(temp.0.join("root/tools.broken.json").exists());
    }

    #[test]
    fn a_missing_tool_says_why() {
        let temp = Temp::new("missing");
        let mut store = temp.open();
        store.install(&temp.tool(), Source::Folder).unwrap();
        fs::remove_file(temp.tool().join("bundle.js")).unwrap();
        let again = temp.open();
        let tool = again.get(ID).unwrap();
        assert!(tool.manifest.is_none());
        assert_eq!(tool.problem.as_ref().unwrap(), &("manifest.missing".to_owned(), "bundle.js".to_owned()));
    }

    #[test]
    fn own_commands_survive_updates_and_cannot_replace_the_tools() {
        let temp = Temp::new("custom");
        let mut store = temp.open();
        let id = store.install(&temp.tool(), Source::Folder).unwrap();
        let make = |id: &str, title: &str| serde_json::from_value::<Command>(json!({ "id": id, "title": title })).unwrap();
        let mut tried = vec![];
        store.change(&id, |t| tried = ["mine", "left", "../x"].map(|c| t.save_command(make(c, "写作")).is_ok()).to_vec()).unwrap();
        assert_eq!(tried, [true, false, false]);
        store.change(&id, |t| _ = t.save_command(make("mine", "左窄"))).unwrap();
        store.change(&id, |t| _ = t.hotkeys.insert("mine".into(), "ctrl+alt+w".into())).unwrap();
        store.install(&temp.tool(), Source::Folder).unwrap();
        let mut store = temp.open();
        let tool = store.get(&id).unwrap();
        assert_eq!((tool.custom.len(), tool.custom[0].title.pick(true), tool.hotkey("mine")), (1, "左窄", Some("ctrl+alt+w")));
        store.change(&id, |t| t.delete_command("mine")).unwrap();
        assert_eq!((store.get(&id).unwrap().custom.len(), store.get(&id).unwrap().hotkey("mine")), (0, None));
    }
}
