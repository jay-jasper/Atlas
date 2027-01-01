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
    abilities,
    manifest::{Command, Manifest, Problem, Text, arguments_fit, is_inside, is_name, parse, problem},
    market::{Index, order},
    package,
    permissions::{Decision, Grants, Level, level, works_here},
};

/// 连续几次刚启动就崩溃，之后不再自动运行工具。
const CRASHES: u32 = 2;
/// 一个工具里用户最多自己做几条命令。
const MAX_CUSTOM: usize = 100;

/// 从哪来的。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// 官方工具：随 Atlas 一起来的，或者市场里标了官方的。
    Official,
    /// 市场里收录的。
    Listed,
    /// 贴 GitHub 链接装的，没收录。
    Github,
    /// 本地的安装包，没收录。
    File,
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
    /// 用户同意或自己设的快捷键；空字符串是不要快捷键。
    #[serde(default)]
    pub hotkeys: BTreeMap<String, String>,
    /// 用户看过的建议：命令和当时建议的键。没看过的不生效。
    #[serde(default)]
    pub answered: Option<BTreeMap<String, String>>,
    /// 用同步文件夹和别的电脑同步。
    #[serde(default)]
    pub sync: bool,
    /// 最近一次打开同步是什么时候；从没开过是 0。
    #[serde(default)]
    pub synced_from: i64,
    /// 用户用这个工具做的命令，和清单里的一样能搜到、能设快捷键。
    #[serde(default)]
    pub custom: Vec<Command>,
    /// 用户自己填、确认过能连的主机。
    #[serde(default)]
    pub hosts: Vec<String>,
    /// 用户在系统对话框里亲手选给它的文件和文件夹，不用另外给权限。
    #[serde(default)]
    pub picked: Vec<PathBuf>,
    /// 从哪个 GitHub 仓库来的：`主人/仓库`。
    #[serde(default)]
    pub repo: Option<String>,
    /// 安装包的指纹，核对封禁用。
    #[serde(default)]
    pub sha256: Option<String>,
    /// 更新以前的那一版，新的起不来就退回去。
    #[serde(default)]
    pub previous: Option<PathBuf>,
    /// 退回过的版本，不再装。
    #[serde(default)]
    pub skipped: Option<String>,
    /// 为什么被封禁；没封是空的。
    #[serde(default)]
    pub blocked: Option<Text>,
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

/// 解开了、等用户点安装的包。
#[derive(Debug, Clone)]
struct Ready {
    source: Source,
    repo: Option<String>,
    sha256: String,
}

pub struct Store {
    root: PathBuf,
    ready: BTreeMap<PathBuf, Ready>,
    /// 上次拿到的总表。
    pub index: Index,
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
            if tool.answered.is_none() {
                tool.accept_suggested(); // shortcut: 以前的版本装上就用建议的键，照旧；没有那些记录了就能删
            }
        }
        let safe_mode = saved.early_exits >= CRASHES;
        saved.early_exits = saved.early_exits.saturating_add(1);
        // 上次解开了却没装的，不用留
        let _ = fs::remove_dir_all(root.join("ready"));
        let index = fs::read_to_string(root.join("market.json")).ok().and_then(|text| Index::read(&text).ok()).unwrap_or_default();
        let store = Store { root: root.to_owned(), ready: BTreeMap::new(), index, saved, seen: BTreeMap::new(), safe_mode };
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

    /// Atlas 放数据的文件夹，工具的都在它的 `tools` 里。
    pub fn home(&self) -> PathBuf {
        self.root.parent().unwrap_or(&self.root).to_owned()
    }
    /// 工具自己的数据放哪。
    pub fn data_dir(&self, id: &str) -> PathBuf {
        self.root.join("data").join(id)
    }

    /// 看看文件夹里是什么，不安装。
    pub fn inspect(folder: &Path) -> Result<Manifest, Problem> {
        let read = |name: &str| fs::read_to_string(folder.join(name)).or_else(|_| problem("manifest.missing", name));
        let mut manifest = parse(&read("atlas.json")?)?;
        read("bundle.js")?;
        let programs = package::programs(folder);
        if programs.is_empty() && package::only_elsewhere(folder) {
            // 程序只给别的系统用：这里照样能装，也不用问这项权限
            manifest.permissions.remove("program");
        } else if programs.is_empty() == manifest.permissions.contains_key("program") {
            return problem("manifest.program", manifest.id);
        }
        manifest.permissions.retain(|name, _| works_here(name));
        // 系统弹窗里只写程序的文件名，不能让人看不出是谁的
        let own = manifest.id.rsplit('.').next().unwrap_or_default();
        let strange = programs.iter().filter_map(|p| p.file_name()?.to_str()).find(|n| !n.contains(own) || n.to_lowercase().contains("atlas"));
        match strange.filter(|_| !manifest.id.starts_with("atlas.")) {
            Some(name) => problem("manifest.programName", name),
            None => Ok(manifest),
        }
    }

    /// 装上。普通权限就在这一步同意；换掉同一个工具时，旧的授权只留下清单里还有的。
    pub fn install(&mut self, folder: &Path, source: Source) -> Result<String, Problem> {
        let manifest = Self::inspect(folder)?;
        let id = manifest.id.clone();
        // `atlas.` 只留给官方工具，不然能读到它们存的数据
        if id.starts_with("atlas.") && source != Source::Official {
            return problem("manifest.reserved", id);
        }
        if let Some(reason) = self.index.blocked(&id, &manifest.version, None, None) {
            return problem("market.blocked", reason.pick(&super::runner::languages()));
        }
        // 交给 AI 的名字不能和别的工具一样，不然不知道叫的是谁
        let names: std::collections::HashSet<_> = self.saved.tools.iter().filter(|(other, _)| **other != id).flat_map(|(other, tool)| tool.abilities().map(|one| abilities::name(other, &one.id))).collect();
        if let Some(one) = manifest.abilities.iter().find(|one| names.contains(&abilities::name(&id, &one.id))) {
            return problem("manifest.ability", one.id.clone());
        }
        let old = self.saved.tools.remove(&id);
        let mut grants: Grants = BTreeMap::new();
        for name in manifest.permissions.keys() {
            let before = old.as_ref().filter(|o| o.source == source).and_then(|o| o.grants.get(name)).copied();
            let decision = before.or_else(|| (level(name) == Some(Level::Normal)).then_some(Decision::Allowed));
            grants.extend(decision.map(|d| (name.clone(), d)));
        }
        let folder = folder.canonicalize().or_else(|e| problem("manifest.missing", e.to_string()))?;
        let mut tool = Installed { source, enabled: true, grants, manifest: Some(manifest), ..Installed::unknown(&folder) };
        if let Some(o) = old {
            (tool.settings, tool.hotkeys, tool.answered, tool.custom, tool.sync, tool.synced_from) = (o.settings, o.hotkeys, o.answered, o.custom, o.sync, o.synced_from);
        }
        self.saved.tools.insert(id.clone(), tool);
        self.save().or_else(|e| problem("store.write", e.to_string()))?;
        Ok(id)
    }

    /// Atlas 换了位置或更新过，随它来的工具也在新的地方。新版多要的权限不自动给。
    pub fn follow_official(&mut self, folders: &[PathBuf]) -> io::Result<()> {
        for folder in folders {
            let Ok(manifest) = Store::inspect(folder) else { continue };
            let Some(tool) = self.saved.tools.get_mut(&manifest.id).filter(|t| t.source == Source::Official) else { continue };
            // 从市场更新过的，比随身带的新就不动
            let newer = tool.manifest.as_ref().is_some_and(|m| order(&m.version) > order(&manifest.version));
            if tool.folder != *folder && !newer {
                tool.folder.clone_from(folder);
                tool.reload();
                self.save()?;
            }
        }
        Ok(())
    }

    fn package_dir(&self, id: &str) -> PathBuf {
        self.root.join("packages").join(id)
    }

    /// 解开一个安装包，返回放在哪个文件夹，等用户看过再装。`sha256` 是总表里记的指纹。
    pub fn open_package(&mut self, bytes: &[u8], source: Source, repo: Option<String>, sha256: Option<&str>) -> Result<PathBuf, Problem> {
        let hash = package::fingerprint(bytes);
        if sha256.is_some_and(|wanted| !wanted.eq_ignore_ascii_case(&hash)) {
            return problem("package.changed", hash);
        }
        let folder = self.root.join("ready").join(&hash[..16]);
        let _ = fs::remove_dir_all(&folder);
        package::unpack(bytes, &folder)?;
        self.ready.insert(folder.clone(), Ready { source, repo, sha256: hash });
        Ok(folder)
    }

    /// 从哪来的。还没装的包也知道。
    pub fn source_of(&self, folder: &Path) -> Option<(Source, Option<String>)> {
        self.ready.get(folder).map(|ready| (ready.source, ready.repo.clone()))
    }

    /// 装上解开的包。原来的那一版留着，新的起不来时退回去。
    pub fn install_package(&mut self, folder: &Path) -> Result<String, Problem> {
        let Some(ready) = self.ready.get(folder).cloned() else { return problem("package.gone", folder.to_string_lossy()) };
        let manifest = Self::inspect(folder)?;
        if let Some(reason) = self.index.blocked(&manifest.id, &manifest.version, ready.repo.as_deref(), Some(&ready.sha256)) {
            return problem("market.blocked", reason.pick(&super::runner::languages()));
        }
        if manifest.id.starts_with("atlas.") && ready.source != Source::Official {
            return problem("manifest.reserved", manifest.id);
        }
        let home = self.package_dir(&manifest.id);
        let to = home.join(format!("{}-{}", manifest.version, &ready.sha256[..8]));
        let old = self.get(&manifest.id).filter(|o| o.source == ready.source && o.folder != to).map(|o| o.folder.clone());
        let moved = fs::create_dir_all(&home).and_then(|()| {
            if to.exists() {
                fs::remove_dir_all(&to)?;
            }
            fs::rename(folder, &to)
        });
        moved.or_else(|e| problem("store.write", e.to_string()))?;
        self.ready.remove(folder);
        let id = self.install(&to, ready.source)?;
        let Some(tool) = self.saved.tools.get_mut(&id) else { return problem("store.write", id) };
        (tool.repo, tool.sha256) = (ready.repo, Some(ready.sha256));
        tool.previous.clone_from(&old);
        // 只留现在的和上一版
        for entry in fs::read_dir(&home).into_iter().flatten().flatten() {
            let path = entry.path();
            let keep = [Some(&tool.folder), old.as_ref()].into_iter().flatten().any(|f| f.file_name() == path.file_name());
            if !keep {
                let _ = fs::remove_dir_all(path);
            }
        }
        self.save().or_else(|e| problem("store.write", e.to_string()))?;
        Ok(id)
    }

    /// 新版起不来：退回上一版，以后跳过这个版本。没有上一版返回 `false`。
    pub fn roll_back(&mut self, id: &str) -> io::Result<bool> {
        let Some(tool) = self.saved.tools.get_mut(id) else { return Ok(false) };
        let Some(before) = tool.previous.take().filter(|p| p.join("atlas.json").exists()) else { return Ok(false) };
        tool.skipped = tool.manifest.as_ref().map(|m| m.version.clone());
        tool.folder = before;
        tool.sha256 = None;
        tool.reload();
        self.save()?;
        Ok(true)
    }

    /// 新版能运行，不用再退回。
    pub fn proven(&mut self, id: &str) -> io::Result<()> {
        if self.saved.tools.get_mut(id).and_then(|tool| tool.previous.take()).is_some() { self.save() } else { Ok(()) }
    }

    /// 换上新的总表，返回这次新封禁的工具。
    pub fn set_index(&mut self, text: &str) -> Result<Vec<String>, String> {
        self.index = Index::read(text)?;
        let mut stopped = vec![];
        for (id, tool) in &mut self.saved.tools {
            let version = tool.manifest.as_ref().map_or("", |m| &m.version);
            let reason = self.index.blocked(id, version, tool.repo.as_deref(), tool.sha256.as_deref()).cloned();
            if reason.is_some() && tool.blocked.is_none() {
                stopped.push(id.clone());
            }
            tool.blocked = reason;
        }
        fs::write(self.root.join("market.json"), text).and_then(|()| self.save()).map_err(|e| e.to_string())?;
        Ok(stopped)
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
        let _ = fs::remove_dir_all(self.package_dir(id));
        let data = self.data_dir(id);
        if delete_data && data.exists() { fs::remove_dir_all(data) } else { Ok(()) }
    }
}

impl Installed {
    /// 还没装的工具，只用来看。
    pub fn unknown(folder: &Path) -> Installed {
        Installed {
            source: Source::Folder,
            folder: folder.to_owned(),
            enabled: false,
            grants: Grants::new(),
            settings: BTreeMap::new(),
            hotkeys: BTreeMap::new(),
            answered: Some(BTreeMap::new()),
            sync: false,
            synced_from: 0,
            custom: vec![],
            hosts: vec![],
            picked: vec![],
            repo: None,
            sha256: None,
            previous: None,
            skipped: None,
            blocked: None,
            manifest: None,
            problem: None,
        }
    }

    /// 重新读清单。
    pub fn reload(&mut self) {
        match Store::inspect(&self.folder) {
            Ok(manifest) => (self.manifest, self.problem) = (Some(manifest), None),
            Err(p) => (self.manifest, self.problem) = (None, Some((p.key.to_owned(), p.detail))),
        }
    }

    /// 能交给 AI 和“连着做”用的。
    pub fn abilities(&self) -> impl Iterator<Item = &abilities::Ability> {
        self.manifest.iter().flat_map(|m| &m.abilities)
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
        if !named || own || !arguments_fit(&command.arguments) || command.icon.as_deref().is_some_and(|icon| !is_inside(icon)) {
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

    /// 清单建议的键。
    fn suggested(&self, command: &str) -> Option<&str> {
        self.manifest.as_ref()?.commands.iter().find(|c| c.id == command)?.hotkey.as_deref()
    }

    /// 用户给一条命令定了键，空的是不要。这条命令现在的建议也算看过了。
    pub fn set_hotkey(&mut self, command: String, keys: String) {
        if let Some(suggested) = self.suggested(&command).map(str::to_owned) {
            self.answered.get_or_insert_default().insert(command.clone(), suggested);
        }
        self.hotkeys.insert(command, keys);
    }

    fn accept_suggested(&mut self) {
        let all: Vec<_> = self.manifest.iter().flat_map(|m| &m.commands).filter_map(|c| Some((c.id.clone(), c.hotkey.clone()?))).collect();
        self.answered = Some(BTreeMap::new());
        for (command, keys) in all {
            let keys = self.hotkeys.get(&command).cloned().unwrap_or(keys);
            self.set_hotkey(command, keys);
        }
    }

    /// 一条命令现在的快捷键。
    pub fn hotkey(&self, command: &str) -> Option<&str> {
        self.hotkeys.get(command).map(String::as_str).filter(|keys| !keys.is_empty())
    }

    /// 清单建议了、用户还没看过的键。
    pub fn suggestion(&self, command: &str) -> Option<&str> {
        let answered = self.answered.as_ref().and_then(|all| all.get(command)).map(String::as_str);
        self.suggested(command).filter(|keys| answered != Some(*keys) && self.hotkey(command) != Some(*keys))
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
    fn a_program_for_another_system_does_not_stop_the_install() {
        let temp = Temp::new("elsewhere");
        let mut manifest = sample();
        manifest["permissions"]["program"] = json!("算哈希");
        temp.write(&manifest);
        let key = || Store::inspect(&temp.tool()).unwrap_err().key;
        assert_eq!(key(), "manifest.program"); // 一个程序都没带
        let put = |place: &str| {
            fs::create_dir_all(temp.tool().join("bin").join(place)).unwrap();
            fs::write(temp.tool().join("bin").join(place).join("window-tool"), "").unwrap();
        };
        put("plan9-mips");
        assert!(!Store::inspect(&temp.tool()).unwrap().permissions.contains_key("program"));
        put(&format!("{}-mips", std::env::consts::OS));
        assert_eq!(key(), "manifest.program"); // 这个系统有，只是芯片不对
        put(&package::platform());
        assert!(Store::inspect(&temp.tool()).unwrap().permissions.contains_key("program"));
        temp.write(&sample());
        assert_eq!(key(), "manifest.program"); // 带了程序却没写
    }

    #[test]
    fn a_suggested_shortcut_waits_for_the_user() {
        let temp = Temp::new("suggested");
        let mut manifest = sample();
        manifest["commands"][0]["hotkey"] = json!("ctrl+alt+left");
        let command = manifest["commands"][0]["id"].as_str().unwrap().to_owned();
        temp.write(&manifest);
        let mut store = temp.open();
        let id = store.install(&temp.tool(), Source::Folder).unwrap();
        let now = |store: &Store| (store.get(&id).unwrap().hotkey(&command).map(str::to_owned), store.get(&id).unwrap().suggestion(&command).map(str::to_owned));
        let some = |keys: &str| Some(keys.to_owned());
        assert_eq!(now(&store), (None, some("ctrl+alt+left")));
        store.change(&id, |t| t.set_hotkey(command.clone(), "ctrl+alt+x".into())).unwrap();
        assert_eq!(now(&store), (some("ctrl+alt+x"), None));

        // 新版换了建议：用户的键不动，只提一次
        manifest["commands"][0]["hotkey"] = json!("ctrl+alt+up");
        temp.write(&manifest);
        store.install(&temp.tool(), Source::Folder).unwrap();
        assert_eq!(now(&store), (some("ctrl+alt+x"), some("ctrl+alt+up")));
        store.change(&id, |t| t.set_hotkey(command.clone(), String::new())).unwrap();
        assert_eq!(now(&temp.open()), (None, None));
    }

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
        assert_eq!((tool.custom.len(), tool.custom[0].title.pick(&[]), tool.hotkey("mine")), (1, "左窄", Some("ctrl+alt+w")));
        store.change(&id, |t| t.delete_command("mine")).unwrap();
        assert_eq!((store.get(&id).unwrap().custom.len(), store.get(&id).unwrap().hotkey("mine")), (0, None));
    }

    fn package(version: &str) -> Vec<u8> {
        let mut manifest = sample();
        manifest["version"] = json!(version);
        super::package::tests::pack(&[("atlas.json", &manifest.to_string()), ("bundle.js", "1")])
    }

    #[test]
    fn a_package_updates_and_rolls_back() {
        let temp = Temp::new("package");
        let mut store = temp.open();
        let install = |store: &mut Store, version: &str| {
            let folder = store.open_package(&package(version), Source::Listed, Some("alice/tool".into()), None).unwrap();
            store.install_package(&folder).unwrap()
        };
        assert_eq!(install(&mut store, "1.0.0"), ID);
        store.change(ID, |t| _ = t.settings.insert("gap".into(), json!(8))).unwrap();
        install(&mut store, "1.1.0");
        let version = |store: &Store| store.get(ID).unwrap().manifest.as_ref().unwrap().version.clone();
        assert_eq!(version(&store), "1.1.0");
        assert!(store.roll_back(ID).unwrap());
        assert_eq!(version(&store), "1.0.0");
        assert_eq!(store.get(ID).unwrap().skipped.as_deref(), Some("1.1.0"));
        assert_eq!(store.get(ID).unwrap().setting_values()["gap"], json!(8));
        assert!(!store.roll_back(ID).unwrap()); // 没有更早的了
        assert_eq!(temp.open().get(ID).unwrap().repo.as_deref(), Some("alice/tool"));
        store.uninstall(ID, false).unwrap();
        assert!(!store.package_dir(ID).exists());
    }

    #[test]
    fn a_changed_download_is_refused() {
        let temp = Temp::new("hash");
        let mut store = temp.open();
        let problem = store.open_package(&package("1.0.0"), Source::Listed, None, Some("00")).unwrap_err();
        assert_eq!(problem.key, "package.changed");
    }

    #[test]
    fn a_block_from_the_market_stops_a_tool_and_can_be_lifted() {
        let temp = Temp::new("block");
        let mut store = temp.open();
        store.install(&temp.tool(), Source::Folder).unwrap();
        let blocked = json!({ "blocked": [{ "id": ID, "reason": "偷数据" }] }).to_string();
        assert_eq!(store.set_index(&blocked).unwrap(), [ID]);
        assert!(store.get(ID).unwrap().blocked.is_some());
        assert_eq!(store.install(&temp.tool(), Source::Folder).unwrap_err().key, "market.blocked");
        assert!(store.set_index("{}").unwrap().is_empty());
        assert!(store.get(ID).unwrap().blocked.is_none());
    }
}
