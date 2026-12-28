//! Atlas 界面要用的本机能力。TypeScript 的类型由这里生成到 `.nsh/types/atlas-native.d.ts`。
//! 算法和规则两个系统共用；和系统打交道的，Mac 的写在各自的文件里，Windows 的在 `win/`。

#[cfg_attr(windows, path = "win/apps.rs")]
mod apps;
mod calc;
mod clipboard;
#[cfg(target_os = "macos")]
mod controls;
mod data;
mod dates;
mod dialogs;
mod expand;
#[cfg_attr(windows, path = "win/files.rs")]
mod files;
#[cfg(windows)]
#[path = "win/hooks.rs"]
mod hooks;
#[cfg(windows)]
#[path = "win/images.rs"]
mod images;
mod money;
mod program;
mod queue;
mod search;
mod secrets;
mod selection;
mod sync;
mod syncing;
mod tools;
mod typing;
mod windows;

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use nsh_core::{JsonValue, prelude::*};
use search::{Entry, Usage};
use tools::{permissions::Decision, store::{Installed, Source}};

#[native_module("atlas-native")]
fn native(registry: &mut Registry) {
    registry.module::<Search>().module::<Shell>().module::<Tools>();
}

#[cfg(target_os = "macos")]
#[native_components(macos)]
fn components(components: &nsh_platform_macos::Components) {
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
}

/// 工具的一条命令，来自工具的清单。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CommandName {
    pub id: String,
    pub title: String,
    /// 其他能搜到它的词。
    pub keywords: Vec<String>,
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
    usage: Usage,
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
    Hit { id, kind: kind.into(), title, path }
}

fn file_roots() -> Vec<PathBuf> {
    std::env::home_dir().into_iter().chain(with_index(|i| i.folders.clone())).collect()
}
fn file_hit(path: PathBuf) -> Hit {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let path = path.to_string_lossy().into_owned();
    hit(path.clone(), "file", name, path)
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
                let mut names = vec![app.name.as_str()];
                names.extend(app.aliases.iter().map(String::as_str));
                Entry::new(path.clone(), &names, hit(path.clone(), "app", app.name.clone(), path))
            });
            apps.collect::<Vec<_>>()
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
            let mut names = vec![c.title.as_str()];
            names.extend(c.keywords.iter().map(String::as_str));
            Entry::new(c.id.clone(), &names, hit(c.id.clone(), "command", c.title.clone(), String::new()))
        });
        let entries = entries.collect();
        with_index(|i| i.commands = entries);
        Ok(())
    }

    /// 应用和命令，好的在前。
    pub fn find(sys: System, text: String, limit: u32) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        Ok(with_index(|i| {
            let limit = limit as usize;
            let (apps, commands) = (&i.apps, &i.commands);
            search::rank(commands.iter().chain(apps), &text, &i.usage, now(), limit).into_iter().map(|e| e.item.clone()).collect()
        }))
    }

    /// 文件，好的在前。比 `find` 慢，单独等。
    pub async fn files(sys: System, text: String, limit: u32) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        let found = off_thread(move || {
            let entries: Vec<_> = files::find(&search::clean_query(&text), &file_roots())
                .into_iter()
                .map(|p| {
                    let one = file_hit(p);
                    Entry::new(one.id.clone(), &[one.title.clone().as_str()], one)
                })
                .collect();
            let usage = with_index(|i| i.usage.clone());
            search::rank(&entries, &text, &usage, now(), limit as usize).into_iter().map(|e| e.item.clone()).collect()
        });
        Ok(found.await)
    }

    /// 最近打开过的文件，刚打开的在前。
    pub async fn recent_files(sys: System, limit: u32) -> Result<Vec<Hit>, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || files::recent(&file_roots(), limit as usize).into_iter().map(file_hit).collect()).await)
    }

    /// 除了个人文件夹，还在哪些文件夹里找文件。
    pub fn set_folders(sys: System, folders: Vec<String>) -> Result<(), String> {
        atlas_only(&sys)?;
        with_index(|i| i.folders = folders.into_iter().map(PathBuf::from).collect());
        Ok(())
    }

    /// 算式、换算、货币或日子的答案，不是就为空。`today` 是 `2026-12-25` 这样的。还没有汇率时 `text` 是空的。
    pub fn answer(sys: System, text: String, today: String, chinese: bool) -> Result<Option<Answer>, String> {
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
        if let Some(found) = money::convert(&text, chinese) {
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

    /// 请求控制其他应用，并打开系统设置里的那一页。
    pub async fn ask_accessibility(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
        off_thread(windows::ax::request).await;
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
        Ok(off_thread(move || apps::reveal(&PathBuf::from(path))).await)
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
    pub async fn copy_file(sys: System, path: String) -> Result<bool, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || apps::copy_file(&PathBuf::from(path))).await)
    }

    /// 打开面板时换成英文键盘，关上时换回来。
    pub fn english_keyboard(sys: System, on: bool) -> Result<(), String> {
        atlas_only(&sys)?;
        typing::english(on);
        Ok(())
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
    pub fn list(sys: System, chinese: bool) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        tools::with_store(|s| s.all().iter().map(|(id, tool)| tools::describe(id, tool, chinese)).collect())
    }

    /// 文件夹里是什么工具，不安装。
    pub async fn inspect(sys: System, folder: String, chinese: bool) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        Ok(off_thread(move || tools::inspect(&PathBuf::from(folder), chinese)).await)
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
        let source = if tools::official().contains(&folder) { Source::Official } else { Source::Folder };
        let id = tools::with_store(|s| if s.source_of(&folder).is_some() { s.install_package(&folder) } else { s.install(&folder, source) })?
            .map_err(|p| p.to_string())?;
        if apps::screen_reader() {
            // 旁白自己用 ⌃⌥，新工具建议的这类快捷键先不设，由用户自己选
            tools::change(&id, |t| t.drop_default_hotkeys("ctrl+alt+"))?;
        }
        tools::stop(&id);
        Ok(id)
    }

    /// 市场现在有什么，类型见 `src/market.ts`。
    pub fn market(sys: System, chinese: bool) -> Result<JsonValue, String> {
        atlas_only(&sys)?;
        tools::market(chinese)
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
        tools::change(&id, |t| _ = t.hotkeys.insert(command, keys))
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

    /// Atlas 退出前要收拾的。
    pub async fn leave(sys: System) -> Result<(), String> {
        atlas_only(&sys)?;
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
        tools::runner::send(id, name, data);
        Ok(())
    }

    /// 停掉引擎。
    pub fn stop(sys: System, id: String) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::stop(&id);
        Ok(())
    }

    /// 语言和主题颜色，工具启动时能读到，换了也会收到。
    pub fn set_look(sys: System, look: HashMap<String, JsonValue>) -> Result<(), String> {
        atlas_only(&sys)?;
        tools::runner::set_look(look.into_iter().collect());
        Ok(())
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
        Ok(program::busy(&tool))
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
