//! Atlas 界面要用的本机能力。TypeScript 的类型由这里生成到 `.nsh/types/atlas-native.d.ts`。
//! 算法和规则两个系统共用；和系统打交道的，Mac 的写在各自的文件里，Windows 的在 `win/`。

mod ai;
#[cfg_attr(windows, path = "win/apps.rs")]
mod apps;
mod bar;
mod calc;
#[cfg(target_os = "macos")]
#[path = "carry_mac.rs"]
mod carry;
mod clipboard;
#[cfg(target_os = "macos")]
mod controls;
mod data;
mod dates;
mod dialogs;
mod expand;
#[cfg_attr(target_os = "macos", path = "float_mac.rs")]
#[cfg_attr(windows, path = "win/float.rs")]
mod float;
#[cfg_attr(windows, path = "win/files.rs")]
mod files;
#[cfg(target_os = "macos")]
#[path = "lights_mac.rs"]
mod lights;
#[cfg(windows)]
#[path = "win/hooks.rs"]
mod hooks;
#[cfg(windows)]
#[path = "win/images.rs"]
mod images;
#[cfg(all(test, not(windows)))]
#[path = "win/imports_rules.rs"]
mod imports_rules;
mod guard;
mod helper;
mod money;
mod program;
mod queue;
mod search;
mod secrets;
mod selection;
mod sync;
mod syncing;
#[cfg(target_os = "macos")]
mod tap;
#[cfg(target_os = "macos")]
mod twice;
mod tools;
mod typing;
mod veil;
mod windows;

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use nsh_core::{JsonValue, prelude::*};
use search::{Entry, Learned, Usage};
use tools::{permissions::Decision, store::{Installed, Source}};

#[native_module("atlas-native")]
fn native(registry: &mut Registry) {
    registry.module::<Search>().module::<Shell>().module::<Tools>().module::<Ai>().module::<Door>();
}

#[cfg(target_os = "macos")]
#[native_components(macos)]
fn components(components: &nsh_platform_macos::Components) {
    program::allow_more_files();
    tools::runner::register(components);
    controls::register(|name, factory| components.register(name, factory));
}

#[cfg(windows)]
#[native_components(windows)]
fn components(components: &nsh_platform_windows::Components) {
    tools::runner::register(components);
}

/// 工具也能引用这个模块，所以每个函数先查是不是 Atlas 自己在用。工具的引擎永远没有 `application` 能力。
fn atlas_only(sys: &System) -> Result<(), String> {
    if sys.access.allows_application() { Ok(()) } else { Err("refused: only Atlas may use this module".into()) }
}

/// 一条搜索结果。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Hit {
    /// 不会变的编号，记常用程度用它。
    pub id: String,
    /// `app`、`file` 或 `command`。
    pub kind: String,
    pub title: String,
    /// 应用和文件的位置；命令为空。
    pub path: String,
    /// 靠哪个写法找到的，例如关键词；显示的名字自己对得上就为空。
    pub via: Option<String>,
    /// 文件多大，和最后一次改是什么时候（1970 年以来的秒数）。
    pub size: Option<f64>,
    pub changed: Option<f64>,
}

/// 找文件时名字以外的条件。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Only {
    /// 后缀，不带点。
    pub ends: Vec<String>,
    /// 字节。
    pub over: Option<f64>,
    pub under: Option<f64>,
    /// 1970 年以来的秒数。
    pub since: Option<f64>,
    pub until: Option<f64>,
    pub folders: bool,
}
impl Only {
    /// 后缀会拼进给系统的问句里，只留字母和数字的。
    fn clean(mut self) -> Self {
        self.ends.retain(|end| !end.is_empty() && end.chars().all(char::is_alphanumeric));
        self
    }
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// 工具的一条命令，来自工具的清单。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CommandName {
    pub id: String,
    pub title: String,
    /// 用户起的别名，没有就为空。
    pub alias: String,
    /// 在各种语言里叫什么。
    pub names: Vec<String>,
    /// 其他能搜到它的词。
    pub keywords: Vec<String>,
    /// 所属的工具叫什么。
    pub tool: String,
}

/// 算式或换算的答案。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Answer {
    /// 给人看的，带千分位和单位。
    pub text: String,
    /// 复制出去的，只有答案，没有单位和千分位。
    pub value: String,
    /// 汇率是哪天的。
    pub rates: Option<String>,
}

/// 一条东西用过几次、最后一次是什么时候。
#[derive(Debug, Clone, Copy, PartialEq, JsObject)]
pub struct Use {
    pub count: u32,
    /// 1970 年以来的秒数。
    pub last: f64,
}

/// 打了什么字以后选了一条，选过几次。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Picked {
    pub typed: String,
    pub count: u32,
    pub last: f64,
}

/// 屏幕上的一点。
#[derive(Debug, Clone, Copy, PartialEq, JsObject)]
pub struct Point {
    pub x: f64,
    pub y: f64,
    /// 从第几块屏的左上角算起；`-1` 是从主屏算起。
    pub screen: i32,
}

/// 屏幕上的一块地方，从主屏左上角算起。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Place {
    /// `caret` 是光标，`window` 是用户正在用的窗口。
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// 从第几块屏的左上角算起；`-1` 是从主屏算起。
    pub screen: i32,
}

#[derive(Default)]
struct Index {
    apps: Vec<Entry<Hit>>,
    commands: Vec<Entry<Hit>>,
    /// 应用市场里的工具，单独找，不和装着的混在一起排。
    offers: Vec<Entry<String>>,
    usage: Usage,
    learned: Learned,
    folders: Vec<PathBuf>,
}

static INDEX: Mutex<Option<Index>> = Mutex::new(None);

fn with_index<R>(f: impl FnOnce(&mut Index) -> R) -> R {
    // 出过错也接着用：里面只有能重新算出来的东西。
    let mut index = INDEX.lock().unwrap_or_else(|e| e.into_inner());
    f(index.get_or_insert_default())
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn hit(id: String, kind: &str, title: String, path: String) -> Hit {
    Hit { id, kind: kind.into(), title, path, via: None, size: None, changed: None }
}

fn shown(found: search::Found<Hit>) -> Hit {
    Hit { via: found.via.map(str::to_owned), ..found.entry.item.clone() }
}

fn file_roots() -> Vec<PathBuf> {
    std::env::home_dir().into_iter().chain(with_index(|i| i.folders.clone())).collect()
}
/// 最近打开过的文件，一分钟里只问一次系统：每打一个字都要用。
fn lately(roots: &[PathBuf]) -> Vec<PathBuf> {
    static LAST: std::sync::Mutex<Option<(std::time::Instant, Vec<PathBuf>)>> = std::sync::Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if last.as_ref().is_none_or(|(at, _)| at.elapsed() > std::time::Duration::from_secs(60)) {
        *last = Some((std::time::Instant::now(), files::recent(roots, 1000)));
    }
    last.as_ref().map(|(_, all)| all.clone()).unwrap_or_default()
}

fn file_hit(path: PathBuf) -> Hit {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let path = path.to_string_lossy().into_owned();
    hit(path.clone(), "file", name, path)
}

/// 补上多大、什么时候改的。
fn measured(mut one: Hit) -> Hit {
    if let Ok(about) = std::fs::metadata(&one.path) {
        one.size = about.is_file().then_some(about.len() as f64);
        one.changed = about.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs_f64());
    }
    one
}
fn sort_files(all: &mut [Hit], sort: &str) {
    let by = |f: fn(&Hit) -> Option<f64>| move |a: &Hit, b: &Hit| f(b).unwrap_or(-1.0).total_cmp(&f(a).unwrap_or(-1.0));
    match sort {
        "new" => all.sort_by(by(|h| h.changed)),
        "big" => all.sort_by(by(|h| h.size)),
        _ => {}
    }
}

/// `~/Doc` 这样打到一半的位置，下面有什么：文件夹在前，按名字排。藏起来的要打了点才列。
fn inside(typed: &str) -> Vec<Hit> {
    let slash = |c| c == '/' || cfg!(windows) && c == '\\';
    let full = match typed.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(slash) => std::env::home_dir().unwrap_or_default().join(rest.trim_start_matches(slash)),
        _ => PathBuf::from(typed),
    };
    if !full.is_absolute() {
        return vec![];
    }
    let (folder, start) = if typed.ends_with(slash) || typed == "~" { (full, String::new()) } else {
        (full.parent().map_or_else(|| full.clone(), PathBuf::from), full.file_name().unwrap_or_default().to_string_lossy().to_lowercase())
    };
    let mut found: Vec<Hit> = std::fs::read_dir(folder).into_iter().flatten().flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_lowercase();
            name.starts_with(&start) && (!name.starts_with('.') || start.starts_with('.'))
        })
        .map(|e| {
            let folder = e.path().is_dir() && e.path().extension().is_none_or(|x| x != "app");
            Hit { kind: if folder { "folder" } else { "file" }.into(), ..file_hit(e.path()) }
        })
        .collect();
    found.sort_by_key(|h| (h.kind != "folder", h.title.to_lowercase()));
    found.truncate(200);
    found
}

/// 在别的线程上做慢事。出错时记下来，按"什么都没有"处理。
async fn off_thread<T: Default + Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    blocking(work).await.unwrap_or_else(|error| {
        eprintln!("后台任务出错：{error}");
        T::default()
    })
}

/// 搜索应用、命令和文件，以及计算。
#[module]
pub struct Search;

#[module]
impl Search {
    /// 重新扫描应用，返回找到几个。`chinese` 决定显示中文名还是英文名。
    pub async fn load_apps(sys: System, chinese: bool) -> Result<u32, String> {
        atlas_only(&sys)?;
        let entries = off_thread(move || {
            let apps = apps::scan(&apps::roots(), chinese).into_iter().map(|app| {
                let path = app.path.to_string_lossy().into_owned();
                let names = std::iter::once((app.name.as_str(), search::TITLE)).chain(app.aliases.iter().map(|a| (a.as_str(), search::REAL)));
                Entry::new(path.clone(), names, hit(path.clone(), "app", app.name.clone(), path.clone())).app()
            });
            // 系统设置：整页按名字找，一页里的一处排在后面
            let settings = apps::settings(chinese).into_iter().map(|one| {
                let first = if one.page.is_empty() { search::TITLE } else { search::OTHER };
                let names = std::iter::once((one.name.as_str(), first)).chain(one.aliases.iter().map(|a| (a.as_str(), search::REAL)));
                Entry::new(one.link.clone(), names, hit(one.link.clone(), "system", one.name.clone(), one.page.clone()))
            });
            apps.chain(settings).collect::<Vec<_>>()
        })
        .await;
        Ok(with_index(|i| {
            i.apps = entries;
            i.apps.len() as u32
        }))
    }

    /// 换掉全部工具命令。
    pub fn set_commands(sys: System, commands: Vec<CommandName>) -> Result<(), String> {
        atlas_only(&sys)?;
        let entries = commands.into_iter().map(|c| {
            let names = std::iter::once((&c.title, search::TITLE))
                .chain(c.names.iter().filter(|n| **n != c.title).map(|n| (n, search::OTHER)))
                .chain(c.keywords.iter().map(|k| (k, search::KEYWORD)))
                .chain([(&c.tool, search::TOOL)]);
            Entry::new(c.id.clone(), names.map(|(n, w)| (n.as_str(), w)), hit(c.id.clone(), "command", c.title.clone(), String::new())).alias(&c.alias)
        });
        let entries = entries.collect();
        with_index(|i| i.commands = entries);
        Ok(())
    }

    /// 换掉市场里的工具名单。
    pub fn set_offers(sys: System, offers: Vec<CommandName>) -> Result<(), String> {
        atlas_only(&sys)?;
        let entries = offers.into_iter().map(|o| {
            let names = std::iter::once((o.title.as_str(), search::TITLE)).chain(o.names.iter().filter(|n| **n != o.title).map(|n| (n.as_str(), search::OTHER)));
            Entry::new(o.id.clone(), names, o.id.clone())
        });
        let entries = entries.collect();
        with_index(|i| i.offers = entries);
        Ok(())
    }
    /// 市场里名字对得上的，编号，好的在前。认拼音。
    pub fn offers(sys: System, text: String, limit: u32) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        Ok(with_index(|i| search::rank(&i.offers, &text, &i.usage, &Learned::new(), now(), limit as usize).into_iter().map(|f| f.entry.item.clone()).collect()))
    }

    /// 应用和命令，好的在前。
    pub fn find(sys: System, text: String, limit: u32) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        Ok(with_index(|i| {
            let limit = limit as usize;
            let (apps, commands) = (&i.apps, &i.commands);
            search::rank(commands.iter().chain(apps), &text, &i.usage, &i.learned, now(), limit).into_iter().map(shown).collect()
        }))
    }

    /// 搜得多宽：`loose`、`usual`、`strict`，和认不认拼音。换了拼音要重新放一遍应用和命令。
    pub fn set_options(sys: System, care: String, pinyin: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        search::choose(match care.as_str() { "loose" => search::Care::Loose, "strict" => search::Care::Strict, _ => search::Care::Usual }, pinyin);
        Ok(())
    }

    /// 打了一半的位置下面有什么。
    pub async fn inside(sys: System, typed: String) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || inside(&typed)).await)
    }

    /// 文件，好的在前。比 `find` 慢，单独等。`sort` 是 `new` 或 `big` 时按改动时间或大小排。
    pub async fn files(sys: System, text: String, only: Only, sort: String, limit: u32) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        let found = off_thread(move || {
            let only = only.clean();
            let paths = files::find(&search::clean_query(&text), &only, &file_roots());
            let sort = if text.trim().is_empty() && sort.is_empty() { "new".to_owned() } else { sort };
            if !sort.is_empty() {
                let mut all: Vec<_> = paths.into_iter().map(|p| measured(file_hit(p))).collect();
                sort_files(&mut all, &sort);
                all.truncate(limit as usize);
                return all;
            }
            // 系统索引不认拼音：打的是字母，就连最近用过的一起按拼音找
            let letters = only.is_empty() && text.trim().len() > 2 && text.trim().chars().all(|c| c.is_ascii_alphabetic());
            let used = if letters { lately(&file_roots()) } else { vec![] };
            let mut seen = std::collections::HashSet::new();
            let entries: Vec<_> = paths
                .into_iter()
                .chain(used)
                .filter(|p| seen.insert(p.clone()))
                .map(|p| {
                    let one = file_hit(p);
                    Entry::new(one.id.clone(), [(one.title.clone().as_str(), search::TITLE)], one)
                })
                .collect();
            let (usage, learned) = with_index(|i| (i.usage.clone(), i.learned.clone()));
            search::rank(&entries, &text, &usage, &learned, now(), limit as usize).into_iter().map(shown).map(measured).collect()
        });
        Ok(found.await)
    }

    /// 里面写着这几个字的文件，最近改的在前，`sort` 是 `big` 时大的在前。和 `files` 分开：比按名字找慢，用户要了才问。
    /// 只有 Mac 有，Windows 上总是空的，界面上也不提。
    pub async fn files_with(sys: System, text: String, only: Only, sort: String, limit: u32) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        #[cfg(windows)]
        let found = {
            _ = (text, only, sort, limit);
            vec![]
        };
        #[cfg(not(windows))]
        let found = off_thread(move || {
            let mut all: Vec<_> = files::within(&text, &only.clean(), &file_roots()).into_iter().map(file_hit).map(measured).collect();
            sort_files(&mut all, if sort.is_empty() { "new" } else { &sort });
            all.truncate(limit as usize);
            all
        })
        .await;
        Ok(found)
    }

    /// 最近打开过的文件，刚打开的在前。
    pub async fn recent_files(sys: System, limit: u32) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || files::recent(&file_roots(), limit as usize).into_iter().map(file_hit).map(measured).collect()).await)
    }

    /// 除了个人文件夹，还在哪些文件夹里找文件。
    pub fn set_folders(sys: System, folders: Vec<String>) -> Result<(), String> {
        atlas_only(&sys)?;
        with_index(|i| i.folders = folders.into_iter().map(PathBuf::from).collect());
        Ok(())
    }

    /// 算式、换算、货币或日子的答案，不是就为空。`today` 是 `2026-12-25` 这样的。还没有汇率时 `text` 是空的。
    /// `currency` 是用户常用的货币，空的按语言猜；`celsius` 是他看惯摄氏度。
    pub fn answer(sys: System, text: String, today: String, chinese: bool, currency: String, celsius: bool) -> Result<Option<Answer>, String> {
        atlas_only(&sys)?;
        if let Some(found) = dates::answer(&text, &today) {
            let (text, value) = dates::shown(&found, chinese);
            return Ok(Some(Answer { text, value, rates: None }));
        }
        let plain = |(value, unit): (calc::Value, String), rates| {
            let shown = calc::format(value);
            let text = if unit.is_empty() { shown.clone() } else if unit == "%" { format!("{shown}%") } else { format!("{shown} {unit}") };
            Some(Answer { text, value: shown.replace(',', ""), rates })
        };
        if let Some(found) = calc::convert(&text) {
            return Ok(plain(found, None));
        }
        if let Some(found) = calc::degrees(&text, celsius) {
            return Ok(plain(found, None));
        }
        if let Some(found) = money::convert(&text, chinese, &currency) {
            return Ok(match found.value {
                Some(value) => plain((value, found.unit), Some(found.date)),
                None => Some(Answer { text: String::new(), value: String::new(), rates: Some(String::new()) }),
            });
        }
        let found = calc::percent(&text).map(|(value, unit)| (value, unit.to_owned())).or_else(|| Some((calc::evaluate(&text)?, String::new())));
        Ok(found.and_then(|found| plain(found, None)))
    }

    /// 放进新的汇率：公布的日子，和 1 欧元等于多少。
    pub fn set_rates(sys: System, date: String, of: HashMap<String, String>) -> Result<(), String> {
        atlas_only(&sys)?;
        money::set(money::Rates { date, of });
        Ok(())
    }

    /// 启动时把存着的使用记录放进来。
    pub fn set_usage(sys: System, usage: HashMap<String, Use>) -> Result<(), String> {
        atlas_only(&sys)?;
        with_index(|i| i.usage = usage.into_iter().map(|(id, u)| (id, (u.count, u.last as u64))).collect());
        Ok(())
    }

    /// 启动时把"打了什么选了哪条"放进来。
    pub fn set_learned(sys: System, learned: HashMap<String, HashMap<String, Use>>) -> Result<(), String> {
        atlas_only(&sys)?;
        let of = |picks: HashMap<String, Use>| picks.into_iter().map(|(id, u)| (id, (u.count, u.last as u64))).collect();
        with_index(|i| i.learned = learned.into_iter().map(|(text, picks)| (text, of(picks))).collect());
        Ok(())
    }

    /// 记下打这几个字时选了它。返回记在哪几个字下面，和新的记录，由界面存起来。
    pub fn learn(sys: System, text: String, id: String) -> Result<Picked, String> {
        atlas_only(&sys)?;
        let typed = search::typed(&text);
        Ok(with_index(|i| {
            let entry = i.learned.entry(typed.clone()).or_default().entry(id).or_default();
            *entry = (entry.0.saturating_add(1), now());
            Picked { typed, count: entry.0, last: entry.1 as f64 }
        }))
    }

    /// 记一次使用，返回新的记录，由界面存起来。
    pub fn used(sys: System, id: String) -> Result<Use, String> {
        atlas_only(&sys)?;
        Ok(with_index(|i| {
            let entry = i.usage.entry(id).or_default();
            *entry = (entry.0.saturating_add(1), now());
            Use { count: entry.0, last: entry.1 as f64 }
        }))
    }
}

/// 打开东西、取图标。
#[module]
pub struct Shell;

#[module]
impl Shell {
    /// 系统允许 Atlas 控制哪些应用：`all`、`some`、`none`。
    pub fn accessibility(sys: System) -> Result<String, String> {
        atlas_only(&sys)?;
        Ok(windows::ax::allowed().name().into())
    }

    /// 应用的名字和图标，按编号找，例如 `com.apple.Notes`。没装就是空的。
    pub async fn app_of(sys: System, id: String) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        let cache = nsh_core::cache_dir().ok_or("no cache folder")?.join("icons");
        Ok(off_thread(move || apps::by_id(&id, &cache)).await)
    }

    /// 应用文件的编号。
    pub fn app_id(sys: System, path: String) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        Ok(apps::id_of(&PathBuf::from(path)))
    }

    /// 用户正在用的应用叫什么。面板不会抢走它。
    pub fn front_name(sys: System) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        Ok(windows::ax::front().map(|app| app.name))
    }

    /// 用户正在用的就是 Atlas 自己的窗口。面板不算，它不抢走别的应用。
    pub fn in_front(sys: System) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(windows::ax::front().is_some_and(|app| app.pid as u32 == std::process::id()))
    }

    /// 请求控制其他应用，并打开系统设置里的那一页。
    pub async fn ask_accessibility(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        off_thread(windows::ax::request).await;
        Ok(())
    }

    /// 系统设置的窗口在哪：左、上、宽、高，从主屏左上角算。没开着就是空的。
    pub fn settings_window(sys: System) -> Result<Option<Vec<f64>>, String> {
        atlas_only(&sys)?;
        Ok(windows::ax::settings_window().map(|r| vec![r.x, r.y, r.w, r.h]))
    }

    /// 系统设置的权限列表收不收拖进去的应用。macOS 27.3 起不收，只能点加号。
    pub fn takes_drop(sys: System) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(windows::ax::takes_drop())
    }

    /// 用户按住了 Atlas 的图标：把应用本身拖出去。
    pub fn carry_atlas(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        #[cfg(target_os = "macos")]
        tools::runner::on_main(|mtm| {
            carry::app(mtm);
        });
        Ok(())
    }

    /// 所有屏幕能放窗口的部分，主屏第一个：左、上、宽、高。
    pub fn screens(sys: System) -> Result<Vec<Vec<f64>>, String> {
        atlas_only(&sys)?;
        Ok(windows::ax::screens().iter().map(|s| <[f64; 4]>::from(s.area).to_vec()).collect())
    }

    /// 打开应用或文件。已经不在了就返回 `false`。
    pub async fn open(sys: System, path: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::open(&PathBuf::from(path))).await)
    }

    /// 在访达中显示。
    pub async fn reveal(sys: System, path: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::reveal(&[PathBuf::from(path)])).await)
    }

    /// 哪些应用能打开它，系统默认的在前。Windows 上是空的，由系统的小窗挑。
    pub async fn openers(sys: System, path: String) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::openers(&PathBuf::from(path)).into_iter().map(|(app, name)| {
            let app = app.to_string_lossy().into_owned();
            hit(app.clone(), "app", name, app)
        }).collect()).await)
    }

    /// 用这个应用打开它。Windows 上不看 `app`，打开系统的“打开方式”。
    pub async fn open_with(sys: System, path: String, app: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::open_with(&PathBuf::from(path), &PathBuf::from(app))).await)
    }

    /// 应用在最前面就隐藏，不然拿到前面，没开就打开。
    pub async fn toggle_app(sys: System, path: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::toggle(&PathBuf::from(path))).await)
    }

    /// 移到废纸篓。没移成是空的，移成了是它现在在哪；系统不说在哪时是空字，就不能放回去。
    pub async fn trash(sys: System, path: String) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::trash(&PathBuf::from(path))).await.map(|place| place.to_string_lossy().into_owned()))
    }

    /// 从废纸篓放回原处。
    pub async fn put_back(sys: System, from: String, to: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::put_back(&PathBuf::from(from), &PathBuf::from(to))).await)
    }

    /// 把文字贴到用户正在用的应用里，剪贴板还是原来的。没有“辅助功能”权限，或者等的时候用户换了应用，就做不到，返回 `false`。
    pub async fn put_text(sys: System, text: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        if windows::ax::allowed() == windows::ax::Allowed::None {
            return Ok(false);
        }
        Ok(off_thread(move || typing::insert(&clipboard::board::Snapshot::text(&text), true, 0)).await)
    }

    /// 正在运行的应用在哪。
    pub fn running(sys: System) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        Ok(apps::running())
    }

    /// 对运行中的应用做一件事：`quit`、`kill`、`hide`、`restart`。没做成返回 `false`。
    pub async fn control_app(sys: System, path: String, what: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::control(&PathBuf::from(path), &what)).await)
    }

    /// 文件第一页的图。画不出来就是空的。
    pub async fn thumbnail(sys: System, path: String) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        let cache = nsh_core::cache_dir().ok_or("no cache folder")?.join("looks");
        Ok(off_thread(move || Some(files::thumbnail(&PathBuf::from(path), &cache)?.to_string_lossy().into_owned())).await)
    }

    /// 快速查看，和访达里按空格一样。
    pub fn quick_look(sys: System, path: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(files::look(&PathBuf::from(path)))
    }

    /// 把文件放进剪贴板，粘出来是文件本身。
    pub async fn copy_files(sys: System, paths: Vec<String>) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::copy_files(&paths.into_iter().map(PathBuf::from).collect::<Vec<_>>())).await)
    }

    /// 主界面开着时在程序坞里有图标，也能用 ⌘Tab 切过来；关上就只留菜单栏。Windows 的任务栏本来就有。
    pub fn dock_icon(sys: System, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        #[cfg(target_os = "macos")]
        tools::runner::on_main(move |mtm| {
            use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy as Policy};
            NSApplication::sharedApplication(mtm).setActivationPolicy(if on { Policy::Regular } else { Policy::Accessory });
        });
        #[cfg(windows)]
        let _ = on;
        Ok(())
    }

    /// 主界面左上角的红绿灯淡入、淡出，`seconds` 是多久。只有 Mac 上有。
    pub fn traffic_lights(sys: System, title: String, on: bool, seconds: f64) -> Result<(), String> {
        atlas_only(&sys)?;
        #[cfg(target_os = "macos")]
        tools::runner::on_main(move |mtm| lights::show(mtm, &title, on, seconds));
        #[cfg(windows)]
        let _ = (title, on, seconds);
        Ok(())
    }

    /// 让鼠标穿过这个窗口，点到它下面去。只有 Mac 上有。
    pub fn click_through(sys: System, title: String) -> Result<(), String> {
        atlas_only(&sys)?;
        #[cfg(target_os = "macos")]
        tools::runner::on_main(move |mtm| {
            let all = objc2_app_kit::NSApplication::sharedApplication(mtm).windows();
            all.iter().filter(|window| window.title().to_string() == title).for_each(|window| window.setIgnoresMouseEvents(true));
        });
        #[cfg(windows)]
        let _ = title;
        Ok(())
    }

    /// 能选的输入法：编号和名字。
    pub async fn keyboards(sys: System) -> Result<Vec<Vec<String>>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(typing::keyboards).await)
    }

    /// 打开面板时换成这个输入法，`english` 是英文键盘；空的是换回原来的。
    pub fn use_keyboard(sys: System, id: Option<String>) -> Result<(), String> {
        atlas_only(&sys)?;
        typing::switch(id);
        Ok(())
    }

    /// 连按两下 `cmd`、`alt`、`ctrl`、`shift` 时说一声；空的是不听了。
    pub fn watch_twice(sys: System, key: String) -> Result<(), String> {
        atlas_only(&sys)?;
        #[cfg(target_os = "macos")]
        tools::runner::on_main(move |_| twice::set(&key));
        #[cfg(not(target_os = "macos"))]
        drop(key); // 界面上没有这个选择
        Ok(())
    }

    /// 用户正在打字的那块屏是第几块；说不准是 `-1`。
    pub fn typing_screen(sys: System) -> Result<i32, String> {
        atlas_only(&sys)?;
        Ok(windows::ax::typing_screen())
    }

    /// 鼠标指针在哪。Mac 从主屏左下角算起、向上为正；Windows 从所在那块屏的左上角算起。
    pub fn pointer(sys: System) -> Result<Point, String> {
        atlas_only(&sys)?;
        let (x, y, screen) = windows::ax::mouse();
        Ok(Point { x, y, screen })
    }

    /// 用户在别的应用里选中的文字；没选中，或者应用不说，就是空的。
    pub async fn selected_text(sys: System) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(selection::text).await)
    }

    /// 用户在访达里选中的文件。
    pub async fn selected_files(sys: System) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(|| windows::ax::selected_files().iter().map(|p| p.to_string_lossy().into_owned()).collect()).await)
    }

    /// 放一声系统自带的提示音，按名字，例如 `Tink`。
    pub fn sound(sys: System, name: String) -> Result<(), String> {
        atlas_only(&sys)?;
        #[cfg(target_os = "macos")]
        tools::runner::on_main(move |_| {
            if let Some(sound) = objc2_app_kit::NSSound::soundNamed(&objc2_foundation::NSString::from_str(&name)) {
                sound.stop();
                sound.play();
            }
        });
        #[cfg(not(target_os = "macos"))]
        drop(name); // 界面上没有这个选择
        Ok(())
    }

    /// 图标和缩略图的缓存占多大，字节。`clear` 是清掉，返回清掉了多少。
    pub async fn cache(sys: System, clear: bool) -> Result<f64, String> {
        atlas_only(&sys)?;
        let folder = nsh_core::cache_dir().ok_or("no cache folder")?;
        Ok(off_thread(move || {
            let mine = ["icons", "looks"].map(|name| folder.join(name));
            let size: u64 = mine.iter().map(|one| tools::package::size(one)).sum();
            if clear {
                mine.iter().for_each(|one| _ = std::fs::remove_dir_all(one));
            }
            size as f64
        })
        .await)
    }

    /// 日志在哪。
    pub fn log_file(sys: System) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        Ok(nsh_core::data_dir().map(|d| d.join("logs/app.log")).filter(|p| p.exists()).map(|p| p.to_string_lossy().into_owned()))
    }

    /// 用户用鼠标选中文字时说一声，或者不再说。
    pub fn watch_picks(sys: System, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::runner::on_main(move |_| windows::pick::set(on));
        Ok(())
    }

    /// 用户正在打字的地方；取不到光标就给他正在用的窗口。
    pub async fn typing_at(sys: System) -> Result<Option<Place>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(|| {
            let (kind, r) = match windows::ax::typing_at()? {
                windows::ax::Typing::Caret(r) => ("caret", r),
                windows::ax::Typing::Window(r) => ("window", r),
            };
            let (r, screen) = windows::ax::for_window(r);
            Some(Place { kind: kind.into(), x: r.x, y: r.y, width: r.w, height: r.h, screen })
        })
        .await)
    }

    /// 现在按着哪些修饰键；0 是一个都没按。
    pub fn modifiers(sys: System) -> Result<u32, String> {
        atlas_only(&sys)?;
        Ok(typing::modifiers())
    }

    /// 窗口留着，把键盘还给用户正在用的应用。
    pub fn release_keyboard(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        typing::release_keyboard();
        Ok(())
    }

    /// 应用或文件的图标，返回图片文件的位置。
    pub async fn icon(sys: System, path: String) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        let cache = nsh_core::cache_dir().ok_or("no cache folder")?.join("icons");
        Ok(off_thread(move || Some(apps::icon(&PathBuf::from(path), &cache)?.to_string_lossy().into_owned())).await)
    }
}

/// 工具发来的一件事。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ToolEvent {
    pub tool: String,
    /// `ready`、`alive`、`set`、`close`、`toast`、`ask`、`refused`、`failed`。
    pub name: String,
    pub data: JsonValue,
}

/// 装、卸、授权和运行工具。
#[module]
pub struct Tools;

#[module]
impl Tools {
    /// 装了哪些工具，类型见 `src/tools.ts`。
    pub fn list(sys: System, languages: Vec<String>) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        // 装了、开了、关了、更新了，界面都会重取一遍；连着的 AI 能用的也可能跟着变
        tools::runner::aside(tools::door::refresh);
        // 下面锁着工具库时只看内存里的，先读好
        if let Err(error) = tools::door::load_more() {
            eprintln!("没读到另外加的能力：{error}");
        }
        tools::with_store(|s| s.all().iter().map(|(id, tool)| tools::describe(id, tool, &languages)).collect())
    }

    /// 文件夹里是什么工具，不安装。
    pub async fn inspect(sys: System, folder: String, languages: Vec<String>) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || tools::inspect(&PathBuf::from(folder), &languages)).await)
    }

    /// 随 Atlas 一起来的工具在哪些文件夹里。
    pub fn official(sys: System) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        Ok(tools::official().iter().map(|p| p.to_string_lossy().into_owned()).collect())
    }

    /// 装上，返回它的编号。正在运行的旧版先停掉。
    pub fn install(sys: System, folder: String) -> Result<String, String> {
        atlas_only(&sys)?;
        let folder = PathBuf::from(folder);
        let source = if tools::is_official(&folder) { Source::Official } else { Source::Folder };
        let id = tools::with_store(|s| if s.source_of(&folder).is_some() { s.install_package(&folder) } else { s.install(&folder, source) })?
            .map_err(|p| p.to_string())?;
        tools::stop(&id);
        Ok(id)
    }

    /// 市场现在有什么，类型见 `src/market.ts`。
    pub fn market(sys: System, languages: Vec<String>) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        tools::market(&languages)
    }

    /// 选中的文字能问哪些工具。
    pub fn matching(sys: System, text: String) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        tools::matching(&text)
    }

    /// 用户填的地址里的主机名；看不懂是空的。
    pub fn host_of(sys: System, address: String) -> Result<Option<String>, String> {
        atlas_only(&sys)?;
        Ok(tools::permissions::host_of(&address))
    }

    /// 用户确认了，让工具能连这个主机。工具重新启动以后才生效。
    pub fn add_host(sys: System, id: String, host: String) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::change(&id, |tool| {
            if !tool.hosts.contains(&host) {
                tool.hosts.push(host);
            }
        })
    }

    /// 这台电脑在安装包的文件名里叫什么，例如 `macos-aarch64`。
    pub fn platform(sys: System) -> Result<String, String> {
        atlas_only(&sys)?;
        Ok(tools::package::platform())
    }

    /// 换上新的总表。返回刚被封禁的工具，已经停了。
    pub fn set_index(sys: System, text: String) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        let stopped = tools::with_store(|s| s.set_index(&text))??;
        stopped.iter().for_each(|id| tools::stop(id));
        Ok(stopped)
    }

    /// 解开下载好的包，返回放在哪个文件夹，再用 `inspect` 看、用 `install` 装。
    /// `from` 是 `official`、`listed`、`github`；`sha256` 是总表里记的指纹。
    pub fn open_package(sys: System, bytes: Vec<u8>, from: String, repo: String, sha256: Option<String>) -> Result<String, String> {
        atlas_only(&sys)?;
        let source = match from.as_str() {
            "official" => Source::Official,
            "listed" => Source::Listed,
            _ => Source::Github,
        };
        if source != Source::Github && sha256.is_none() {
            return Err("package.changed: ".into());
        }
        let folder = tools::with_store(|s| s.open_package(&bytes, source, Some(repo), sha256.as_deref()))?.map_err(|p| p.to_string())?;
        Ok(folder.to_string_lossy().into_owned())
    }

    /// 解开用户自己选的安装包。
    pub async fn read_package(sys: System, path: String) -> Result<String, String> {
        atlas_only(&sys)?;
        let read = off_thread(move || -> Option<Result<String, String>> {
            let work = || {
                let path = PathBuf::from(path);
                let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
                if size > tools::package::MAX_BYTES as u64 {
                    return Err("package.broken: too big".to_owned());
                }
                let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
                let folder = tools::with_store(|s| s.open_package(&bytes, Source::File, None, None))?.map_err(|p| p.to_string())?;
                #[cfg(target_os = "macos")]
                tools::package::keep_quarantine(&path, &folder).map_err(|e| e.to_string())?;
                Ok(folder.to_string_lossy().into_owned())
            };
            Some(work())
        });
        read.await.unwrap_or_else(|| Err("package.broken: ".into()))
    }

    /// 新版起不来，退回上一版。没有上一版返回 `false`。
    pub fn roll_back(sys: System, id: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        tools::stop(&id);
        tools::with_store(|s| s.roll_back(&id))?.map_err(|e| e.to_string())
    }

    /// 新版起来了，不用再退回。
    pub fn proven(sys: System, id: String) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::with_store(|s| s.proven(&id))?.map_err(|e| e.to_string())
    }

    /// 卸载。`delete_data` 决定它存的数据删不删。
    pub fn uninstall(sys: System, id: String, delete_data: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::stop(&id);
        data::close(&id);
        tools::door::forget_tool(&id)?;
        if delete_data {
            tools::safe::forget(&id, &tools::with_store(|s| s.data_dir(&id))?);
        }
        tools::with_store(|s| s.uninstall(&id, delete_data))?.map_err(|e| e.to_string())
    }

    /// 开或关。关了就停。
    pub fn enable(sys: System, id: String, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::change(&id, |t| t.enabled = on)?;
        if !on {
            tools::stop(&id);
        }
        Ok(())
    }

    /// 允许或收回一项权限，马上生效。
    pub fn grant(sys: System, id: String, permission: String, allow: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        let decision = if allow { Decision::Allowed } else { Decision::Denied };
        tools::change(&id, |t| _ = t.grants.insert(permission.clone(), decision))?;
        tools::calls::decided(&id, Some(&permission));
        // 收回以后，它登记过的监听都要停。后两种由引擎自己拦，允许了也要重启才换得掉
        if !allow || permission.starts_with("network") || permission == "notifications" {
            tools::stop(&id);
        }
        Ok(())
    }

    /// 改一项设置，正在运行的工具会收到。
    pub fn set_setting(sys: System, id: String, setting: String, value: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::change(&id, |t| _ = t.settings.insert(setting, value))?;
        tools::runner::settings_changed(id);
        Ok(())
    }

    /// 改一条命令的快捷键；空字符串是不要。
    pub fn set_hotkey(sys: System, id: String, command: String, keys: String) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::change(&id, |t| t.set_hotkey(command, keys))
    }

    /// 同步现在怎样：`folder`、`last` 上次什么时候、`error`。没开就是空的。
    pub fn sync_status(sys: System) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        syncing::status()
    }

    /// 这个文件夹已经设过同步密码。
    pub fn sync_used(sys: System, folder: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(sync::salt(&PathBuf::from(folder)).is_some())
    }

    /// 用这个文件夹同步。文件夹已经有密码时必须对上；`renew` 是换成这个密码。
    pub async fn sync_start(sys: System, folder: String, password: String, renew: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        if let Some(error) = off_thread(move || syncing::start(&PathBuf::from(folder), &password, renew).err()).await {
            return Err(error);
        }
        Ok(())
    }

    /// 不再同步。文件夹里的和本机的都留着。
    pub fn sync_stop(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::with_store(|s| s.set_sync_place(None))?.map_err(|e| e.to_string())
    }

    /// 一个工具要不要同步。
    pub fn set_sync(sys: System, id: String, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        let now = sync::now();
        tools::change(&id, |t| {
            t.sync = on;
            if on {
                t.synced_from = now;
            }
        })?;
        syncing::poke();
        Ok(())
    }

    /// 停掉粘贴队列，剪贴板放回排队前的内容。
    pub fn end_queue(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        std::thread::spawn(queue::stop);
        Ok(())
    }
    /// 粘贴队列里接下来的，每条写开头几个字。
    pub async fn queue_list(sys: System) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(queue::list).await)
    }
    /// 改粘贴队列，见 `queue::edit`。
    pub async fn edit_queue(sys: System, what: String, at: u32) -> Result<(), String> {
        atlas_only(&sys)?;
        off_thread(move || Some(queue::edit(&what, at as usize))).await.unwrap_or(Ok(()))
    }

    /// Atlas 退出前要收拾的。
    pub async fn leave(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        // 不收掉的话，Windows 的托盘里要等鼠标划过才没
        tools::runner::on_main(|main| bar::set_all(main, vec![]));
        off_thread(|| {
            queue::stop();
            windows::leave();
        })
        .await;
        Ok(())
    }

    /// 存一条用户自己做的命令，类型和清单里的一样。
    pub fn save_command(sys: System, id: String, command: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        let command = serde_json::from_value(command).map_err(|e| e.to_string())?;
        let mut done = Ok(());
        tools::change(&id, |t| done = t.save_command(command))?;
        done
    }

    /// 删掉一条用户自己做的命令。
    pub fn delete_command(sys: System, id: String, command: String) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::change(&id, |t| t.delete_command(&command))
    }

    /// 重新读清单和脚本，开发时用。
    pub fn reload(sys: System, id: String) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::change(&id, Installed::reload)?;
        tools::stop(&id);
        Ok(())
    }

    /// 回答工具问的问题，或者它请界面做的事；`null` 是关掉了。
    pub fn choose(sys: System, id: String, question: u32, choice: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::calls::chosen(&id, question, choice);
        Ok(())
    }

    /// 从本地文件夹装的工具里，哪些从上次问到现在改过。
    pub fn changed(sys: System) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        tools::with_store(|s| s.changed())
    }

    /// 给工具发一件事，没在运行就先启动。
    pub fn send(sys: System, id: String, name: String, data: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        // 用户拿这几个文件来运行命令，就是把它们交给它了
        if name == "run" && data["handed"] == true {
            tools::works::hand(&id, &data["input"]["files"]);
        }
        tools::runner::send(id, name, data);
        Ok(())
    }

    /// 停掉引擎。
    pub fn stop(sys: System, id: String) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::stop(&id);
        Ok(())
    }

    /// 语言和主题颜色，工具启动时能读到，换了也会收到。`styles` 是每个工具自己不一样的部分。
    pub fn set_look(sys: System, look: HashMap<String, JsonValue>, styles: HashMap<String, JsonValue>) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::runner::set_look(look.into_iter().collect(), styles.into_iter().collect());
        Ok(())
    }

    /// 菜单栏或托盘里放哪些工具的图标，和右键菜单里的几项。
    pub fn bars(sys: System, wanted: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        let wanted = serde_json::from_value(wanted).map_err(|e| e.to_string())?;
        tools::runner::on_main(move |main| bar::set_all(main, wanted));
        Ok(())
    }

    /// 别的应用在菜单栏、托盘里的图标：`{icons, silent}`，`silent` 是没回应的应用。
    pub async fn trays(sys: System) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(|| {
            let (some, silent) = tools::works::for_atlas("elements.trays", serde_json::json!({}))?;
            let own = std::process::id();
            let icons: Vec<_> = some.iter().filter_map(|part| part.as_array()).flatten().filter(|one| one["pid"] != own).cloned().collect();
            Ok(serde_json::json!({ "icons": icons, "silent": silent }).into())
        })
        .await
    }

    /// 替用户点其中一个，写法和 `elements.press` 一样。
    pub async fn press_tray(sys: System, one: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::works::for_atlas("elements.press", one.into()).map(drop)).await
    }

    /// 等工具发来的下一件事。
    pub async fn next(sys: System) -> Result<ToolEvent, String> {
        atlas_only(&sys)?;
        let (tool, name, data) = tools::next_event().await;
        Ok(ToolEvent { tool, name: name.to_owned(), data })
    }

    /// 前两次刚启动就崩了，这次先别自动运行工具。
    pub fn safe_mode(sys: System) -> Result<bool, String> {
        atlas_only(&sys)?;
        tools::with_store(|s| s.safe_mode)
    }

    /// 这个工具还有自己的程序在跑。
    pub fn has_program(sys: System, tool: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(program::busy(&tool) || ai::busy(&tool) || tools::works::busy(&tool) || tools::doing::serving(&tool))
    }

    /// 每个工具占多少：`data` 是存的数据，`memory` 是它自己的程序占的内存，都是字节；`on` 是引擎开着。
    pub async fn footprint(sys: System) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        let work = || {
            let memory = program::memory();
            tools::with_store(|s| {
                let of = |id: &String| serde_json::json!({ "data": tools::package::size(&s.data_dir(id)), "memory": memory.get(id).copied().unwrap_or(0), "on": s.last_running().contains(id) });
                s.all().keys().map(|id| (id.clone(), of(id))).collect::<serde_json::Map<_, _>>()
            })
            .unwrap_or_default()
        };
        Ok(JsonValue::Object(off_thread(work).await))
    }

    /// 上次在运行的工具。
    pub fn last_running(sys: System) -> Result<Vec<String>, String> {
        atlas_only(&sys)?;
        tools::with_store(|s| s.last_running().to_vec())
    }

    /// 启动已经稳了，或者正常退出。
    pub fn settled(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::with_store(|s| s.settled())?.map_err(|e| e.to_string())
    }
}

/// 用 AI：接了哪几家、谁能用、用了多少。返回的东西里从来没有密钥。
#[module]
pub struct Ai;

/// 慢的放到别的线程上，出错时把原因交给界面。
async fn waited<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    blocking(work).await.map_err(|error| error.to_string())?
}

#[module]
impl Ai {
    /// 接了哪几家、默认用谁、每个工具用谁，和这七天问了几次。
    pub async fn state(sys: System) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(ai::state).await
    }

    /// 装着的命令和开着的本机服务。
    pub async fn find(sys: System) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(ai::find).await
    }

    /// 拿一把还没存的密钥去取模型列表，取到了就是能用。
    pub async fn try_key(sys: System, link: JsonValue, secret: String) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(move || ai::try_key(&link, &secret)).await
    }

    /// 这一家有哪些模型。
    pub async fn models(sys: System, id: String) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(move || ai::models(&id)).await
    }

    /// 存一家，返回编号。没给密钥就不动原来的。
    pub async fn save(sys: System, id: Option<String>, link: JsonValue, secret: Option<String>) -> Result<String, String> {
        atlas_only(&sys)?;
        waited(move || ai::put(id.as_deref(), &link, secret.as_deref())).await
    }

    /// `false` 是没能通知对方作废登录。
    pub async fn remove(sys: System, id: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        waited(move || ai::remove(&id)).await
    }

    /// 全局默认用哪家。
    pub async fn set_main(sys: System, id: String) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || ai::set_main(&id)).await
    }

    /// 默认的用不了时换谁；空的是不换。
    pub async fn set_spare(sys: System, id: Option<String>) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || ai::set_spare(id.as_deref())).await
    }

    /// 发给 AI 前要不要遮住密钥和邮箱。
    pub async fn set_veil(sys: System, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || ai::set_veil(on)).await
    }

    /// 一个工具固定用哪家；空的是跟随默认。
    pub async fn pick(sys: System, tool: String, link: Option<String>) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || ai::set_pick(&tool, link.as_deref())).await
    }

    /// 用户没在用它时，准不准它问。
    pub async fn background(sys: System, tool: String, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || ai::set_background(&tool, on)).await
    }

    /// 在终端里登录一个命令。
    pub async fn sign_in(sys: System, kind: String) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || ai::sign_in(&kind)).await
    }

    /// 在浏览器里登录，最长等五分钟，返回存好的编号。
    pub async fn login(sys: System, id: Option<String>, link: JsonValue) -> Result<String, String> {
        atlas_only(&sys)?;
        waited(move || ai::login(id.as_deref(), &link)).await
    }

    /// 不等了：登录、试一句、取模型都停下。
    pub fn give_up(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        ai::give_up();
        Ok(())
    }

    /// 问一句，返回它说的；没写问什么就问最短的。
    pub async fn try_out(sys: System, id: String, text: Option<String>) -> Result<String, String> {
        atlas_only(&sys)?;
        waited(move || ai::try_out(&id, text.as_deref())).await
    }

    /// 这几天每天用了多少。
    pub async fn usage(sys: System, days: u32) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(move || ai::usage(days)).await
    }

    /// 清空用量。
    pub async fn clear_usage(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(ai::clear_usage).await
    }
}

/// 让外面的 AI 用 Atlas，见 `tools/door.rs`。
#[module]
pub struct Door;

#[module]
impl Door {
    /// 开始等 AI 来连。系统太旧、做不到的返回 `false`。
    pub async fn begin(sys: System) -> Result<bool, String> {
        atlas_only(&sys)?;
        waited(|| match tools::door::begin() {
            Err(why) if why == "unsupported:" => Ok(false),
            done => done.map(|()| true),
        }).await
    }

    /// 谁连着、开了哪几项、最近用过什么，类型见 `src/abilities.ts`。
    pub async fn state(sys: System) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(tools::door::state).await
    }

    /// 这台电脑上的 AI 应用登记了没有，和给别的应用用的设置。
    pub async fn apps(sys: System) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(tools::door::apps).await
    }

    /// 用它自己的命令登记，或者去掉。
    pub async fn join(sys: System, kind: String, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::door::join(&kind, on)).await
    }

    /// 答应一个 AI 连，或者不答应。
    pub async fn admit(sys: System, guest: String, yes: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::door::admit(&guest, yes)).await
    }

    /// 断开，打开过的都不算了。
    pub async fn remove(sys: System, guest: String) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::door::drop_guest(&guest)).await
    }

    /// 给一个 AI 打开或关掉一项，`key` 是 `工具/能力`。
    pub async fn switch(sys: System, guest: String, key: String, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::door::switch(&guest, &key, on)).await
    }

    /// 选过“以后不问”的，又要问了。
    pub async fn ask_again(sys: System, guest: String, key: String) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::door::ask_again(&guest, &key)).await
    }

    /// 它能直接用哪几个文件夹。
    pub async fn set_folders(sys: System, guest: String, folders: Vec<String>) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::door::set_folders(&guest, &folders)).await
    }

    /// 确认小窗里点了哪个：`yes`、`always`、`no`。
    pub async fn decide(sys: System, ask: u32, choice: String) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || { tools::door::decide(ask.into(), &choice); Ok(()) }).await
    }

    /// 清空最近用过什么。
    pub async fn clear_log(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(tools::door::clear_log).await
    }

    /// 一次会话里做成的几步，给“存成连着做”用。只在内存里。
    pub fn steps(sys: System, session: u32) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        Ok(tools::door::steps(session.into()))
    }

    /// 界面替 AI 做完了一条“连着做”：`{id, value}` 或者 `{id, failed}`。
    pub async fn chain_done(sys: System, done: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::doing::done(tools::doing::CHAINS, &done).map(drop)).await
    }

    /// 哪几条“连着做”能交给 AI，写成能力的样子。
    pub async fn set_chains(sys: System, all: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || tools::door::set_more(tools::doing::CHAINS, &[], &all)).await
    }

    /// 工具运行时加的几项。用户刚用过它，界面才会叫这个。
    pub async fn set_more(sys: System, tool: String, all: JsonValue) -> Result<(), String> {
        atlas_only(&sys)?;
        waited(move || {
            let own: Vec<_> = tools::with_store(|s| s.get(&tool).map(|one| one.abilities().cloned().collect()))?.unwrap_or_default();
            tools::door::set_more(&tool, &own, &all)
        })
        .await
    }

    /// “连着做”叫一项能力，等它做完。
    pub async fn run(sys: System, tool: String, ability: String, input: JsonValue) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        waited(move || {
            let (to, from) = std::sync::mpsc::channel();
            tools::door::run_own(&tool, &ability, &input, Box::new(move |done| _ = to.send(done)));
            from.recv().map_err(|error| error.to_string())?
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    /// 漏查一个函数，任何工具就都能用它。
    #[test]
    fn every_function_checks_the_caller_first() {
        let source = include_str!("lib.rs").split("#[cfg(test)]").next().unwrap();
        let mut checked = 0;
        for module in source.split("#[module").skip(1) {
            for function in module.split("    pub ").skip(1).filter(|f| f.starts_with("fn ") || f.starts_with("async fn ")) {
                let name = function.split('(').next().unwrap();
                let body = function.split_once("{\n").map(|(_, body)| body.trim_start()).unwrap_or_default();
                assert!(body.starts_with("atlas_only(&sys)?;"), "{name}");
                checked += 1;
            }
        }
        assert!(checked >= 25, "只找到 {checked} 个，读源码的写法要改");
    }
}
