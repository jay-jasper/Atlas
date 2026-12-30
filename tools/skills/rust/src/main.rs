//! 读 Claude Code、Codex、Grok Build 的技能和 MCP 设置，只读，不联网，不运行里面的任何东西。
//!
//! - `scan`：标准输入是 `{"folders": [项目…], "extra": [{"agent", "path"}…]}`，给出全部。
//! - `read <路径>`、`open <路径>`：看原文、用默认的应用打开，只认上一次 `scan` 给过的。

mod mcp;
mod places;
mod skill;

use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    path::{Path, PathBuf},
    sync::{Mutex, atomic::{AtomicUsize, Ordering}},
    thread,
};

use mcp::{Codex, Rule, Server, Settings, Trouble};
use places::{AGENTS, How, Place, at};
use serde_json::{Value, json};
use tool::{Problem, Result};

/// 往下找几层分类文件夹。
const DEEP: usize = 5;

fn main() {
    tool::once(&[
        ("scan", |_| {
            let home = env::home_dir().ok_or_else(|| Problem::new("找不到你的用户文件夹", "Couldn’t find your home folder"))?;
            let (all, pages) = scan(&home, Path::new("/etc"), &serde_json::from_str(&tool::given()?)?);
            fs::create_dir_all(tool::data_folder())?;
            fs::write(list(), serde_json::to_vec(&pages)?)?;
            Ok(all)
        }),
        ("read", |args| {
            let (text, more) = read(&known(args)?)?;
            Ok(json!({ "text": text, "more": more }))
        }),
        ("open", |args| Ok(json!(tool::open_file(&known(args)?)?))),
    ])
}
fn list() -> PathBuf {
    tool::data_folder().join("pages.json")
}
/// 只认上次给过界面的，不然界面能拿它读任意文件。
fn known(args: &[String]) -> Result<PathBuf> {
    let pages: BTreeSet<String> = fs::read(list()).ok().and_then(|data| serde_json::from_slice(&data).ok()).unwrap_or_default();
    args.first().filter(|path| pages.contains(*path)).map(PathBuf::from).filter(|path| skill::is_page(path)).ok_or_else(|| Problem::new("这个文件不在刚才的列表里，刷新一下再试", "This file isn’t in the list anymore. Refresh and try again"))
}
fn read(path: &Path) -> Result<(String, bool)> {
    const MOST: usize = 200_000;
    let data = fs::read(path)?;
    let text = String::from_utf8_lossy(&data);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let cut = text.char_indices().nth(MOST).map(|(at, _)| at);
    Ok((text[..cut.unwrap_or(text.len())].into(), cut.is_some()))
}

/// 在一处找到的一个。
struct Spot {
    place: usize,
    /// 技能的文件夹，或者命令文件。
    path: PathBuf,
    main: Option<PathBuf>,
    link: bool,
    /// 放在分类文件夹里，Claude 看不到。
    deep: bool,
}
/// 一层层找。`root` 下面直接放的，里面没有 `SKILL.md` 也算一个，那是坏的。
fn find(place: usize, one: &Place) -> Vec<Spot> {
    let mut all = vec![];
    if one.commands { commands(place, &one.path, 0, &mut all) } else { skills(place, one, &one.path, 0, &mut vec![], &mut all) }
    all.sort_by(|a, b| a.path.cmp(&b.path));
    all
}
fn entries(folder: &Path) -> impl Iterator<Item = (String, PathBuf)> {
    fs::read_dir(folder).into_iter().flatten().flatten().map(|one| (one.file_name().to_string_lossy().into_owned(), one.path())).filter(|(name, _)| !name.starts_with('.') && name != "node_modules")
}
fn commands(place: usize, folder: &Path, depth: usize, all: &mut Vec<Spot>) {
    for (_, path) in entries(folder) {
        let link = path.is_symlink();
        if path.is_dir() {
            if depth < DEEP && !link {
                commands(place, &path, depth + 1, all);
            }
        } else if path.extension().is_some_and(|end| end.eq_ignore_ascii_case("md")) {
            all.push(Spot { place, main: skill::is_page(&path).then(|| path.clone()), path, link, deep: false });
        }
    }
}
fn skills(place: usize, about: &Place, folder: &Path, depth: usize, been: &mut Vec<PathBuf>, all: &mut Vec<Spot>) {
    for (name, path) in entries(folder) {
        // 同步来的单独算一处
        if depth == 0 && name.eq_ignore_ascii_case("synced") && about.path.ends_with(at(Path::new(""), ".claude/skills")) {
            continue;
        }
        let link = path.is_symlink();
        let Ok(real) = fs::canonicalize(&path) else {
            all.push(Spot { place, path, main: None, link, deep: depth > 0 });
            continue;
        };
        if !real.is_dir() || been.contains(&real) {
            continue;
        }
        been.push(real);
        if let Some(main) = skill::main_file(&path) {
            all.push(Spot { place, path, main: skill::is_page(&main).then_some(main), link, deep: depth > 0 });
            continue;
        }
        let before = all.len();
        if depth < DEEP {
            skills(place, about, &path, depth + 1, been, all);
        }
        if all.len() == before && depth == 0 && about.scope != "synced" {
            all.push(Spot { place, path, main: None, link, deep: false });
        }
    }
}

/// 一次扫描要攒的东西。
#[derive(Default)]
struct Found {
    places: Vec<Place>,
    servers: Vec<Value>,
    problems: Vec<Value>,
}
impl Found {
    /// 读不懂的只记在哪个文件第几行。
    fn take<T: Default>(&mut self, path: &Path, got: std::result::Result<Option<T>, Trouble>) -> T {
        got.unwrap_or_else(|trouble| {
            let line = if let Trouble::Line(line) = trouble { json!(line) } else { Value::Null };
            self.problems.push(json!({ "path": text(path), "line": line }));
            None
        }).unwrap_or_default()
    }
    fn server(&mut self, one: Server, about: &Owner) {
        let state = if !one.enabled || about.off.contains(&one.name) { "off" } else if about.agent == "cursor" { "unknown" } else { "on" };
        let off_in: Vec<_> = about.off_in.iter().filter(|(_, names)| names.contains(&one.name)).map(|(project, _)| project).collect();
        self.servers.push(json!({
            "name": if let Some(plugin) = about.plugin { format!("{plugin}:{}", one.name) } else { one.name },
            "agent": about.agent, "scope": about.scope, "root": about.root.map(text), "file": text(about.file),
            "program": one.program, "host": one.host, "args": one.args, "literal": one.literal, "state": state, "offIn": off_in,
            "untyped": one.untyped && about.agent == "claude",
        }));
    }
}
struct Owner<'a> {
    agent: &'a str,
    scope: &'a str,
    root: Option<&'a Path>,
    file: &'a Path,
    plugin: Option<&'a str>,
    off: &'a [String],
    /// 哪个项目里关掉了哪些。
    off_in: &'a [(String, Vec<String>)],
}
fn text(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).into()
}

/// 一个 Claude 配置文件夹：`folder` 是 `~/.claude`，`state` 是 `~/.claude.json`。
fn claude(found: &mut Found, folder: &Path, state: &Path, scope: &'static str, projects: &[PathBuf]) -> (Settings, mcp::Json) {
    let path = folder.join("settings.json");
    let settings: Settings = found.take(&path, mcp::read_settings(&path));
    let file: mcp::Json = found.take(state, mcp::read_json(state));
    (settings.clone(), {
        let path = at(folder, "plugins/installed_plugins.json");
        let plugins = found.take(&path, mcp::read_plugins(&path).map(Some));
        let root = (scope == "extra").then_some(folder);
        for (id, installs) in plugins {
            let name = id.split('@').next().unwrap_or(&id).to_owned();
            for install in installs.iter().map(PathBuf::from).filter(|one| one.is_absolute()) {
                for (inside, commands) in [("skills", false), ("commands", true)] {
                    found.places.push(Place { path: install.join(inside), commands, readers: vec![("claude", How::Own)], scope: "plugin", root: root.map(Into::into), plugin: Some(id.clone()) });
                }
                for path in [install.join(".mcp.json"), at(&install, ".claude-plugin/plugin.json")] {
                    // 插件的说明文件里可以写成别的样子，读不成就算没有
                    let servers = if path.ends_with("plugin.json") { mcp::read_json(&path).ok().flatten().unwrap_or_default().servers } else { found.take(&path, mcp::read_plugin(&path).map(Some)) };
                    for mut one in servers {
                        one.enabled &= settings.plugins.get(&id) != Some(&false);
                        found.server(one, &Owner { agent: "claude", scope: "plugin", root, file: &path, plugin: Some(&name), off: &[], off_in: &[] });
                    }
                }
            }
        }
        let off_in: Vec<_> = projects.iter().filter_map(|folder| Some((text(folder), project_of(&file, folder)?.1.clone()))).collect();
        let mut file = file;
        for one in std::mem::take(&mut file.servers) {
            found.server(one, &Owner { agent: "claude", scope, root, file: state, plugin: None, off: &[], off_in: &off_in });
        }
        file
    })
}
fn project_of<'a>(file: &'a mcp::Json, folder: &Path) -> Option<&'a (Vec<Server>, Vec<String>)> {
    // Windows 上它存的是正斜杠
    file.projects.get(&text(folder)).or_else(|| file.projects.get(&text(folder).replace('\\', "/")))
}

/// 后写的算数。`path` 要是 `SKILL.md` 的完整位置，`name` 是文件头里的名字。
fn codex_off(rules: &[Rule], pages: &[PathBuf], name: &str, home: &Path) -> Option<bool> {
    rules.iter().rev().find(|rule| {
        rule.path.as_ref().is_some_and(|path| {
            let path = path.strip_prefix("~/").map_or_else(|| PathBuf::from(path), |rest| at(home, rest));
            pages.contains(&path) || fs::canonicalize(path).is_ok_and(|real| pages.contains(&real))
        }) || rule.path.is_none() && rule.name.as_deref() == Some(name)
    }).map(|rule| !rule.on)
}

/// 给界面的全部，和能打开看的文件。
fn scan(home: &Path, etc: &Path, ask: &Value) -> (Value, BTreeSet<String>) {
    let mut found = Found { places: places::user(home, etc), ..Found::default() };
    let strings = |value: &Value| value.as_array().into_iter().flatten().filter_map(Value::as_str).map(PathBuf::from).collect::<Vec<_>>();
    // 用户文件夹本身不是项目，里面的已经读了
    let mut projects = strings(&ask["folders"]);
    projects.retain(|folder| folder != home);
    let gone: Vec<_> = projects.extract_if(.., |folder| !folder.is_dir()).collect();

    let state = home.join(".claude.json");
    let (user, mut file) = claude(&mut found, &home.join(".claude"), &state, "user", &projects);
    let path = at(home, ".codex/config.toml");
    let codex: Codex = found.take(&path, mcp::read_codex(&path));
    for one in codex.servers {
        found.server(one, &Owner { agent: "codex", scope: "user", root: None, file: &path, plugin: None, off: &[], off_in: &[] });
    }
    let path = at(home, ".cursor/mcp.json");
    for one in found.take(&path, mcp::read_json(&path)).servers {
        found.server(one, &Owner { agent: "cursor", scope: "user", root: None, file: &path, plugin: None, off: &[], off_in: &[] });
    }

    // 终端里的 Grok Build，写法和 Codex 一样
    let path = at(home, ".grok/config.toml");
    for one in found.take(&path, mcp::read_codex(&path)).servers {
        found.server(one, &Owner { agent: "cursor", scope: "user", root: None, file: &path, plugin: None, off: &[], off_in: &[] });
    }

    // 每个项目里：Claude 的设置盖过用户的，本机的又盖过项目的；Codex 的规则接在后面
    let mut settings: BTreeMap<PathBuf, (Settings, Vec<Rule>)> = BTreeMap::new();
    for folder in &projects {
        let mut own = Settings::default();
        for name in ["settings.json", "settings.local.json"] {
            let path = at(folder, ".claude").join(name);
            own = own.over(found.take(&path, mcp::read_settings(&path)));
        }
        let key = [text(folder), text(folder).replace('\\', "/")].into_iter().find(|key| file.projects.contains_key(key));
        let (private, off) = key.and_then(|key| file.projects.remove(&key)).unwrap_or_default();
        let owner = |agent, file, off| Owner { agent, scope: "project", root: Some(folder), file, plugin: None, off, off_in: &[] };
        for one in private {
            found.server(one, &Owner { scope: "local", ..owner("claude", &state, &off) });
        }
        let refused: Vec<_> = off.iter().chain(&user.refused).chain(&own.refused).cloned().collect();
        let path = folder.join(".mcp.json");
        for one in found.take(&path, mcp::read_json(&path)).servers {
            found.server(one, &owner("claude", &path, &refused));
        }
        let path = at(folder, ".codex/config.toml");
        let codex: Codex = found.take(&path, mcp::read_codex(&path));
        for one in codex.servers {
            found.server(one, &owner("codex", &path, &[]));
        }
        let path = at(folder, ".cursor/mcp.json");
        for one in found.take(&path, mcp::read_json(&path)).servers {
            found.server(one, &owner("cursor", &path, &[]));
        }
        let path = at(folder, ".grok/config.toml");
        for one in found.take(&path, mcp::read_codex(&path)).servers {
            found.server(one, &owner("cursor", &path, &[]));
        }
        settings.insert(folder.clone(), (own, codex.rules));
        for one in places::project(folder, home) {
            if !found.places.iter().any(|old| old.path == one.path) {
                found.places.push(one);
            }
        }
    }

    // 另外的配置文件夹各有各的设置
    let mut others: BTreeMap<PathBuf, (Settings, Vec<Rule>)> = BTreeMap::new();
    let mut lost = gone;
    for one in ask["extra"].as_array().into_iter().flatten() {
        let (agent, folder) = (one["agent"].as_str().unwrap_or(""), PathBuf::from(one["path"].as_str().unwrap_or("")));
        if !folder.is_dir() {
            lost.push(folder);
            continue;
        }
        if [".claude", ".codex"].iter().any(|own| folder == home.join(own)) {
            continue;
        }
        found.places.extend(places::extra(agent, &folder));
        let entry = others.entry(folder.clone()).or_default();
        if agent == "claude" {
            entry.0 = claude(&mut found, &folder, &folder.join(".claude.json"), "extra", &[]).0;
        } else {
            let path = folder.join("config.toml");
            let codex: Codex = found.take(&path, mcp::read_codex(&path));
            entry.1 = codex.rules;
            for one in codex.servers {
                found.server(one, &Owner { agent: "codex", scope: "extra", root: Some(&folder), file: &path, plugin: None, off: &[], off_in: &[] });
            }
        }
    }

    let spots: Vec<Spot> = found.places.iter().enumerate().flat_map(|(n, one)| find(n, one)).collect();
    // 几处指着同一份的只看一次
    let mut groups: BTreeMap<PathBuf, Vec<&Spot>> = BTreeMap::new();
    for spot in &spots {
        let key = spot.main.as_ref().and_then(|main| fs::canonicalize(main).ok()).unwrap_or_else(|| spot.path.clone());
        groups.entry(key).or_default().push(spot);
    }
    let groups: Vec<_> = groups.into_iter().collect();
    let (next, made) = (AtomicUsize::new(0), Mutex::new(vec![]));
    let work = || while let Some((n, (real, spots))) = { let n = next.fetch_add(1, Ordering::Relaxed); groups.get(n).map(|one| (n, one)) } {
        let one = copy(real, spots, &found.places, home, (&user, &codex.rules), &settings, &others);
        made.lock().unwrap().push((n, one));
    };
    thread::scope(|scope| for _ in 0..groups.len().min(6) { scope.spawn(work); });
    let mut made = made.into_inner().unwrap();
    made.sort_by_key(|one| one.0);
    let pages = made.iter().flat_map(|(_, one)| one["page"].as_str().map(str::to_owned)).collect();

    let agents: Vec<_> = AGENTS.iter().filter(|(agent, signs)| signs.iter().any(|sign| home.join(sign).exists()) || found.places.iter().any(|place| place.scope == "extra" && place.readers[0].0 == *agent)).map(|(agent, _)| *agent).collect();
    let all = json!({
        "agents": agents,
        "places": found.places.iter().map(|one| json!({
            "path": text(&one.path), "scope": one.scope, "root": one.root.as_deref().map(text), "plugin": one.plugin, "commands": one.commands,
            "readers": one.readers.iter().map(|(agent, how)| (*agent, how.word())).collect::<BTreeMap<_, _>>(),
        })).collect::<Vec<_>>(),
        "copies": made.into_iter().map(|(_, one)| one).collect::<Vec<_>>(),
        "servers": found.servers, "problems": found.problems, "lost": lost.iter().map(|one| text(one)).collect::<Vec<_>>(), "home": text(home),
    });
    (all, pages)
}

type Own = BTreeMap<PathBuf, (Settings, Vec<Rule>)>;
fn copy(real: &Path, spots: &[&Spot], places: &[Place], home: &Path, user: (&Settings, &[Rule]), projects: &Own, others: &Own) -> Value {
    let first = spots[0];
    let commands = places[first.place].commands;
    let mut one = first.main.as_ref().map(|main| skill::inspect((!commands).then_some(first.path.as_path()), main)).unwrap_or_default();
    let folder = if commands { first.path.file_stem().unwrap_or_default().to_string_lossy().into_owned() } else { tool::name_of(&first.path) };
    // 命令文件里写的 `name` 不算数
    let name = one.name.take().filter(|_| !commands).unwrap_or_else(|| folder.clone());
    let broken = first.main.is_none().then(|| if first.path.exists() { "empty" } else { "link" });
    let target = first.link.then(|| fs::read_link(&first.path).ok()).flatten();
    if let Some(broken) = broken {
        // 断了的指向变了，才算和上次不一样
        one.print = format!("{broken} {}", target.as_deref().map(text).unwrap_or_default());
    }
    let named = |of: &BTreeMap<String, String>| of.get(&name).or_else(|| of.get(&folder)).cloned();
    let nothing = (Settings::default(), vec![]);
    let spots: Vec<_> = spots.iter().map(|spot| {
        let place = &places[spot.place];
        let reads = |agent: &str| place.readers.iter().any(|(one, _)| *one == agent);
        let root = place.root.as_deref();
        let here = root.filter(|_| place.scope == "project").and_then(|root| projects.get(root)).unwrap_or(&nothing);
        // 另外的配置文件夹不看用户这份设置
        let other = root.filter(|_| place.scope != "project").and_then(|root| others.get(root));
        let (base, rules) = other.map_or(user, |(settings, rules)| (settings, rules));
        let pages: Vec<PathBuf> = spot.main.iter().cloned().chain([real.into()]).collect();
        let claude = named(&here.0.skills).or_else(|| named(&base.skills));
        let mut off = vec![];
        if reads("claude") && (claude.as_deref() == Some("off") && place.plugin.is_none() || place.plugin.as_ref().is_some_and(|plugin| base.plugins.get(plugin) == Some(&false))) {
            off.push("claude");
        }
        if reads("codex") && codex_off(&here.1, &pages, &name, home).or_else(|| codex_off(rules, &pages, &name, home)) == Some(true) {
            off.push("codex");
        }
        // 用户自己的，可能只在某个项目里停用：`/skills` 菜单就是写进项目里的
        let off_in: Vec<_> = projects.iter().filter(|_| place.scope == "user" || place.scope == "synced").flat_map(|(root, (settings, rules))| {
            let claude = reads("claude") && !off.contains(&"claude") && named(&settings.skills).as_deref() == Some("off");
            let codex = reads("codex") && !off.contains(&"codex") && codex_off(rules, &pages, &name, home) == Some(true);
            [(claude, "claude"), (codex, "codex")].into_iter().filter(|(yes, _)| *yes).map(|(_, agent)| json!({ "agent": agent, "root": text(root) })).collect::<Vec<_>>()
        }).collect();
        json!({ "place": spot.place, "path": text(&spot.path), "link": spot.link, "deep": spot.deep, "off": off, "offIn": off_in, "limited": claude.filter(|to| reads("claude") && (to == "user-invocable-only" || to == "name-only")) })
    }).collect();
    json!({
        "key": text(real), "name": name, "folder": folder, "page": first.main.as_deref().map(text), "command": commands,
        "about": one.about, "when": one.when, "tools": one.tools, "manual": one.manual, "print": one.print, "files": one.files, "partial": one.partial,
        "marks": one.marks, "broken": broken, "target": target.as_deref().map(text), "spots": spots,
    })
}

#[cfg(test)]
mod tests;
