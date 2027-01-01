//! 交给能力程序做的事：要哪个文件夹的权限，交给谁，进度和变化怎么告诉工具。

use std::{collections::{HashMap, HashSet}, path::{Path, PathBuf}, process::Command, sync::{LazyLock, Mutex}};

use serde_json::{Value, json};

use super::{
    calls::Reply,
    claims, emit,
    manifest::Manifest,
    net,
    permissions::{Grants, Verdict, check},
    runner, runs, safe, scopes, with_store,
};
use crate::helper::{Helper, Wanted, place};

static WORK: LazyLock<Helper> = LazyLock::new(|| Helper::new(work, heard));
fn work() -> Result<Command, String> {
    let mut command = Command::new(place("atlas-work", "work").ok_or("failed:atlas-work is missing")?);
    // 不然 macOS 会替它留着放掉的大块内存，看完大表格也不还
    command.env("MallocLargeCache", "0");
    Ok(command)
}

/// 苹果自带的能力，用 Swift 写。Windows 上做得到的那些在 `app/work/src/win/`，见 `ON_WINDOWS`。
static SENSES: LazyLock<Helper> = LazyLock::new(|| Helper::new(senses, heard));
fn senses() -> Result<Command, String> {
    if cfg!(windows) {
        return Err("unsupported:".into());
    }
    Ok(Command::new(place("atlas-senses", "senses").ok_or("failed:atlas-senses is missing")?))
}
/// Atlas 自己派的活用这个名字；工具的编号都带点，不会重。
const SELF: &str = "atlas";
/// 自己派的活，中途说了什么。
static SAID: Mutex<Vec<(String, Value)>> = Mutex::new(vec![]);
fn said() -> std::sync::MutexGuard<'static, Vec<(String, Value)>> {
    SAID.lock().unwrap_or_else(|e| e.into_inner())
}
/// 主程序自己要做的，不经过哪个工具。等它做完，返回中途说的和最后给的。
pub fn for_atlas(call: &str, data: Value) -> Result<(Vec<Value>, Value), String> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let own = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed).to_string();
    let (helper, _) = who(call).ok_or_else(|| format!("unknown:{call}"))?;
    let language = runner::languages().into_iter().next().unwrap_or_else(|| "en".into());
    let (to, from) = std::sync::mpsc::channel();
    helper.give(Wanted { tool: SELF, own: &own, call, language: &language, data, stays: false }, Box::new(move |done| _ = to.send(done)));
    let done = from.recv().unwrap_or_else(|error| Err(error.to_string()));
    let mut all = said();
    let (mine, rest): (Vec<_>, Vec<_>) = all.drain(..).partition(|(id, _)| *id == own);
    *all = rest;
    done.map(|last| (mine.into_iter().map(|(_, what)| what).collect(), last))
}
fn heard(tool: &str, own: &str, mut what: Value) {
    if tool == SELF {
        return said().push((own.to_owned(), what["say"].take()));
    }
    // 用户拖到暂存架上的，是他亲手交来的。这一项只有暂存架（`Shelf.swift`、`win/shelf.rs`）会说，工具自己放上去的不在里面；别的活不能说 `handed`
    if what["say"]["handed"].is_array() {
        hand(tool, &what["say"]["handed"]);
    }
    // 听键盘、鼠标的停了。它要是崩掉的，大写锁定、指针速度还没还原
    if what.get("ended").is_some() && claims::drop(tool, own) {
        put_back();
    }
    runner::send(tool.to_owned(), "job".into(), json!({ "id": own, "what": what }));
}

/// 做得久、断了就可惜的 Swift 活，和它归哪一类。每个工具的每一类单独起一个 `atlas-senses`，做完就退：别的活把程序弄崩了，录音不断；它崩了也不连累别人。
/// 要在同一个程序里才接得上的（录和找回、设备和各应用的音量）写成同一类。
const APART: &[(&str, &str)] = &[
    ("audio.record", "record"),
    ("audio.recover", "record"),
    ("audio.levels", "levels"),
    ("audio.onDevices", "sound"),
    ("audio.setDevice", "sound"),
    ("audio.muteMics", "sound"),
    ("audio.mixer", "sound"),
    // 录屏断了最可惜，找回时要知道那份是不是还在录
    ("screen.record", "film"),
    ("screen.recover", "film"),
    ("speech.listen", "listen"),
    // 按键不能等别的活
    ("speech.dictate", "dictate"),
    ("overlay.captions", "listen"),
    ("overlay.prompter", "prompter"),
    // 网页和视频吃内存，关掉就要全还
    ("overlay.wall", "wall"),
    // 要听键盘、一直记着窗口。只列一次的也归在一起：别的桌面上有哪些，开着的那份才知道
    ("windows.switcher", "switcher"),
    ("windows.all", "switcher"),
    ("windows.go", "switcher"),
    ("windows.close", "switcher"),
    ("windows.dock", "dock"),
    ("overlay.shortcuts", "shortcuts"),
    // 打印窗口开着时占住整个程序
    ("files.print", "print"),
    // 每个键、每一下鼠标都要等它放行，别的活再忙也不能拖慢它
    ("input.rules", "keys"),
    ("input.keyboard", "keys"),
    ("input.mouse", "mouse"),
    ("input.lock", "lock"),
];
static OWN: LazyLock<Mutex<HashMap<(String, &'static str), &'static Helper>>> = LazyLock::new(Mutex::default);
/// 这件活自己的程序；不用单独起的是 `None`。
fn apart(tool: &str, call: &str) -> Option<&'static Helper> {
    let (_, kind) = APART.iter().find(|(name, _)| *name == call)?;
    let start = if cfg!(windows) && ON_WINDOWS.contains(&call) { work } else { senses };
    // 一个工具一类只建一次，留着不清，加起来也没几个
    Some(OWN.lock().unwrap_or_else(|e| e.into_inner()).entry((tool.to_owned(), kind)).or_insert_with(|| Box::leak(Box::new(Helper::brief(start, heard)))))
}
/// 可能在替这个工具做事的程序。
fn helpers(tool: &str) -> Vec<&'static Helper> {
    let own = OWN.lock().unwrap_or_else(|e| e.into_inner());
    own.iter().filter(|((name, _), _)| name == tool).map(|(_, helper)| *helper).chain([&*WORK, &*SENSES]).collect()
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    /// 做一次，做完才答。
    Once,
    /// 一直听的：马上答，有事再说，直到工具不要了。
    Stays,
}
use Kind::{Once, Stays};
/// 不动用户指定的路径的活，要哪项权限写在 `permissions.rs`。
const RUST: &[(&str, Kind)] = &[
    ("agents.look", Once),
    ("agents.connect", Once),
    ("agents.disconnect", Once),
    ("agents.onSessions", Stays),
    ("agents.forget", Once),
    ("menus.list", Once),
    ("menus.install", Once),
    ("menus.clear", Once),
    ("processes.list", Once),
    ("processes.ports", Once),
    ("processes.end", Once),
    ("system.hosts", Once),
    ("system.setHosts", Once),
    ("system.restoreHosts", Once),
    ("held.release", Once),
    ("screen.pick", Once),
    ("vision.makeCode", Once),
    // 只看名字和大小，所以不按文件夹问；树和找到的留在 `atlas-work` 里，直到工具不要
    ("files.scan", Stays),
    ("files.inside", Once),
    ("files.large", Stays),
    ("files.enough", Once),
    ("table.open", Stays),
    ("table.ask", Once),
    ("files.tidy", Once),
    ("files.weigh", Once),
    ("files.space", Once),
    // 清哪里写死在 `app/work/src/scan/caches.rs`，工具只说编号
    ("caches.look", Once),
    ("caches.clear", Once),
    ("browser.bookmarks", Once),
    ("browser.history", Once),
    ("browser.open", Once),
    ("messages.codes", Once),
    ("messages.onCode", Stays),
    ("share.open", Stays),
    ("shell.env", Once),
    ("shell.setEnv", Once),
    ("shell.showEnv", Once),
    ("shell.copyEnv", Once),
    ("shortcuts.list", Once),
];
/// Rust 做的，但也只有 Mac 有。
const ONLY_MAC: &[&str] = &["shortcuts.list", "shortcuts.run"];
const SWIFT: &[(&str, Kind)] = &[
    ("displays.list", Once),
    ("displays.set", Once),
    ("displays.open", Stays),
    ("spaces.list", Once),
    ("spaces.go", Once),
    ("spaces.onChanged", Stays),
    ("sounds.keys", Stays),
    ("files.print", Once),
    ("files.tags", Once),
    ("files.setTags", Once),
    ("apps.running", Once),
    ("apps.onChange", Stays),
    ("apps.quit", Once),
    ("apps.hideOthers", Once),
    ("apps.hide", Once),
    ("system.connected", Once),
    ("system.onConnected", Stays),
    ("system.onWake", Stays),
    ("system.wallpaper", Once),
    ("system.setWallpaper", Once),
    ("audio.volume", Once),
    ("audio.setVolume", Once),
    ("apps.installed", Once),
    ("apps.details", Once),
    ("apps.info", Once),
    ("apps.updates", Once),
    ("apps.leftovers", Once),
    ("apps.remove", Once),
    ("apps.removed", Once),
    ("apps.putBack", Once),
    ("apps.verify", Once),
    ("apps.mount", Stays),
    ("apps.onImage", Stays),
    ("apps.eject", Once),
    ("apps.install", Once),
    ("apps.inTerminal", Once),
    ("apps.focusTerminal", Once),
    ("apps.all", Once),
    ("sounds.names", Once),
    ("sounds.play", Once),
    ("system.busy", Once),
    ("system.focus", Once),
    ("overlay.hint", Once),
    ("overlay.wall", Stays),
    ("overlay.dim", Stays),
    ("shelf.open", Stays),
    ("shelf.add", Once),
    ("shelf.toggle", Once),
    ("shelf.clear", Once),
    ("island.open", Stays),
    ("island.toggle", Once),
    ("elements.menus", Once),
    ("elements.trays", Once),
    ("elements.press", Once),
    ("elements.shortcuts", Once),
    ("elements.pressShortcut", Once),
    // 读到的编号记在程序里，不能放进 `APART`
    ("elements.look", Once),
    ("elements.click", Once),
    ("elements.fill", Once),
    ("elements.scrollTo", Once),
    ("windows.switcher", Stays),
    ("windows.dock", Stays),
    ("windows.all", Once),
    ("windows.go", Once),
    ("windows.close", Once),
    ("overlay.shortcuts", Stays),
    ("screen.access", Once),
    ("screen.shot", Once),
    ("screen.scroll", Once),
    ("screen.record", Once),
    ("screen.recover", Once),
    ("screen.allow", Once),
    ("input.sources", Once),
    ("input.use", Once),
    ("input.onSource", Stays),
    ("input.rules", Stays),
    ("input.keyboard", Stays),
    ("input.fnKeys", Once),
    ("input.setFnKeys", Once),
    ("input.mouse", Stays),
    ("input.mice", Once),
    // 登记成做一次的：崩了就是解开了，不能自己再锁一遍
    ("input.lock", Once),
    // 停用工具时也要能换回去，所以 `release` 不看是不是刚用过
    ("links.look", Once),
    ("links.save", Once),
    ("links.handle", Once),
    ("links.release", Once),
    ("system.awake", Stays),
    ("system.lock", Once),
    ("system.sleep", Once),
    ("system.displayOff", Once),
    ("system.screenSaver", Once),
    ("system.logOut", Once),
    ("system.restart", Once),
    ("system.shutDown", Once),
    ("system.volumes", Once),
    ("system.onVolumes", Stays),
    ("system.eject", Once),
    ("system.switches", Once),
    ("system.setSwitch", Once),
    ("system.pages", Once),
    ("system.openPage", Once),
    ("system.trashCount", Once),
    ("system.emptyTrash", Once),
    ("system.battery", Once),
    ("system.onBattery", Stays),
    ("system.onPorts", Stays),
    ("system.onSensors", Stays),
    ("system.proxy", Once),
    ("system.setProxy", Once),
    ("net.probe", Once),
    ("calendar.access", Once),
    ("calendar.allow", Once),
    ("calendar.week", Once),
    ("calendar.lists", Once),
    ("calendar.between", Once),
    ("calendar.search", Once),
    ("calendar.save", Once),
    ("calendar.remove", Once),
    ("calendar.undo", Once),
    ("calendar.show", Once),
    ("calendar.join", Once),
    ("calendar.onChanged", Stays),
    ("reminders.access", Once),
    ("reminders.allow", Once),
    ("reminders.lists", Once),
    ("reminders.left", Once),
    ("reminders.save", Once),
    ("reminders.remove", Once),
    ("reminders.undo", Once),
    ("reminders.onChanged", Stays),
    ("system.stats", Stays),
    ("system.kinds", Once),
    ("system.batteryHealth", Once),
    ("system.devices", Once),
    ("net.onCheck", Stays),
    ("net.onUsage", Stays),
    ("net.hosts", Once),
    ("net.speed", Once),
    ("processes.quit", Once),
    ("processes.slow", Once),
    ("browser.tab", Once),
    ("media.onNow", Stays),
    ("media.press", Once),
    ("screen.pick", Once),
    ("screen.pickColor", Once),
    ("screen.measure", Once),
    ("screen.zoom", Stays),
    ("screen.guides", Stays),
    ("overlay.draw", Stays),
    ("overlay.pointer", Stays),
    ("input.show", Stays),
    ("camera.list", Once),
    ("camera.show", Stays),
    // 改之前先记在 Atlas 的文件夹里，怎么断的都能还原，见 `app/senses/Staging.swift`
    ("system.stage", Stays),
    ("system.unstage", Once),
    ("system.stageReady", Once),
    ("vision.codes", Once),
    ("vision.text", Once),
    ("image.cutout", Once),
    ("image.colors", Once),
    ("image.thumb", Once),
    ("image.info", Once),
    ("image.write", Once),
    ("image.make", Once),
    ("image.view", Once),
    ("pdf.info", Once),
    ("pdf.merge", Once),
    ("pdf.split", Once),
    ("pdf.pick", Once),
    ("pdf.rotate", Once),
    ("pdf.shrink", Once),
    ("pdf.toImages", Once),
    ("pdf.fromImages", Once),
    ("pdf.lock", Once),
    ("pdf.unlock", Once),
    ("media.info", Once),
    ("media.guess", Once),
    ("media.convert", Once),
    ("media.clean", Once),
    ("media.compare", Stays),
    ("audio.mics", Once),
    ("audio.apps", Once),
    ("audio.allowMic", Once),
    ("audio.levels", Stays),
    ("audio.record", Once),
    ("audio.recover", Once),
    ("audio.onDevices", Stays),
    ("audio.setDevice", Once),
    ("audio.muteMics", Once),
    ("audio.mixer", Stays),
    ("speech.say", Once),
    ("speech.languages", Once),
    ("speech.ready", Once),
    ("speech.fetch", Once),
    ("speech.listen", Once),
    ("speech.dictate", Stays),
    ("language.translate", Once),
    ("language.detect", Once),
    ("language.sentences", Once),
    ("language.define", Once),
    ("overlay.captions", Stays),
    ("overlay.prompter", Stays),
    ("overlay.picture", Stays),
];
/// Mac 上用 Swift、Windows 上用 Rust 做的，写在 `app/work/src/win/`。做一次还是一直听，照 `SWIFT` 里写的。
/// 加进来以后，权限和“只有 Mac 有”的提示会自己跟着变；用到它的工具在清单 `platforms` 里加上 `windows`。
#[rustfmt::skip]
const ON_WINDOWS: &[&str] = &[
    "vision.codes",
    "system.awake", "system.battery", "system.onBattery", "system.onWake", "system.busy", "system.focus", "system.connected", "system.onConnected", "system.onSensors",
    "system.lock", "system.sleep", "system.displayOff", "system.screenSaver", "system.logOut", "system.restart", "system.shutDown", "system.trashCount", "system.emptyTrash",
    "system.volumes", "system.onVolumes", "system.eject", "system.switches", "system.setSwitch", "system.pages", "system.openPage", "system.wallpaper", "system.setWallpaper", "system.proxy", "system.setProxy",
    "camera.list", "camera.show",
    "system.devices", "system.stats", "system.kinds", "system.batteryHealth",
    "image.info", "image.thumb", "image.colors", "image.write", "image.view", "image.make",
    "apps.installed", "apps.details", "apps.info", "apps.remove", "apps.updates", "apps.leftovers", "apps.removed", "apps.putBack", "apps.running", "apps.onChange", "apps.quit", "apps.hide", "apps.hideOthers", "apps.all", "apps.inTerminal", "apps.focusTerminal",
    "language.detect", "language.sentences",
    "links.look", "links.save", "links.handle", "links.release",
    "media.info", "media.guess", "media.convert", "media.onNow", "media.press",
    "pdf.info", "pdf.merge", "pdf.split", "pdf.pick", "pdf.rotate", "pdf.shrink", "pdf.toImages", "pdf.fromImages", "pdf.lock", "pdf.unlock",
    "processes.quit", "processes.slow",
    "net.onCheck", "net.speed", "net.hosts", "net.probe",
    "overlay.hint", "overlay.dim", "overlay.pointer", "overlay.shortcuts", "overlay.prompter", "overlay.picture", "overlay.wall", "overlay.draw",
    "input.show",
    "screen.zoom", "screen.guides", "screen.measure", "screen.pickColor",
    "vision.text",
    "input.rules", "input.keyboard", "input.lock", "input.mouse", "input.mice", "input.sources", "input.use", "input.onSource",
    "elements.menus", "elements.trays", "elements.press", "elements.shortcuts", "elements.pressShortcut", "elements.look", "elements.click", "elements.fill", "elements.scrollTo",
    "browser.tab", "system.stage", "system.unstage", "system.stageReady",
    "screen.access", "screen.allow", "screen.shot", "screen.scroll", "screen.record", "screen.recover",
    "windows.all", "windows.go", "windows.close", "windows.switcher",
    "media.clean", "media.compare",
    "shelf.open", "shelf.add", "shelf.toggle", "shelf.clear",
    "audio.mics", "audio.allowMic", "audio.volume", "audio.setVolume", "audio.setDevice", "audio.muteMics", "audio.onDevices", "audio.levels", "audio.apps", "audio.mixer", "audio.record", "audio.recover",
    "sounds.names", "sounds.play",
    "displays.list", "displays.set", "displays.open", "sounds.keys",
    "speech.say", "speech.languages", "speech.ready", "speech.fetch", "speech.listen", "speech.dictate", "overlay.captions", "image.cutout", "language.translate",
];
/// 会盖住屏幕、弹到用户面前的：只有用户刚用过这个工具才做。
pub const LOUD: &[&str] = &["calendar.allow", "reminders.allow", "net.speed", "screen.scroll", "shelf.toggle", "shelf.add", "island.toggle", "system.logOut", "system.restart", "system.shutDown", "system.emptyTrash", "system.openPage", "links.handle", "screen.pick", "screen.pickColor", "screen.measure", "screen.zoom", "screen.allow", "overlay.draw", "input.lock", "camera.show", "files.print"];
/// 看和动别的应用窗口里的东西：用户正在用、刚用过这个工具，或者它正在替“连着做”、用户连接过的 AI 做事，才做。
pub const HANDS: &[&str] = &["elements.look", "elements.click", "elements.fill", "elements.scrollTo"];
/// 用户没在用这个工具时，截屏、录屏另要 `screen.background`。
pub const SEES: &[&str] = &["screen.shot", "screen.record"];
/// 哪个程序做，做一次还是一直听。
fn who(call: &str) -> Option<(&'static Helper, Kind)> {
    let find = |all: &[(&str, Kind)]| all.iter().find(|(name, _)| *name == call).map(|(_, kind)| *kind);
    let swift = || find(SWIFT).map(|kind| (&*SENSES, kind));
    let rust = || find(RUST).map(|kind| (&*WORK, kind));
    // 两边都写了的，Windows 上用 Rust 的
    if cfg!(windows) { rust().or_else(|| find(SWIFT).filter(|_| ON_WINDOWS.contains(&call)).map(|kind| (&*WORK, kind))).or_else(swift) } else { swift().or_else(rust) }
        .or_else(|| mine(call).then_some((&*WORK, if call == "files.watch" || call == "files.same" { Stays } else { Once })))
}
/// 只有 Mac 有的函数：归 `atlas-senses`，Rust 那边没有。
pub fn only_mac(call: &str) -> bool {
    let has = |all: &[(&str, Kind)]| all.iter().any(|(name, _)| *name == call);
    ONLY_MAC.contains(&call) || has(SWIFT) && !has(RUST) && !ON_WINDOWS.contains(&call)
}
/// 交给能力程序，但不动用户指定的路径。
pub fn does(call: &str) -> bool {
    !mine(call) && who(call).is_some()
}

/// 一个函数动哪些路径。
#[derive(Clone, Copy, PartialEq)]
enum Touch {
    Read,
    Write,
    /// 读，密钥先盖住。
    Masked,
    /// 只改里面不会有密钥的那一项。
    MaskedWrite,
    /// 在它旁边放一个新的，不盖掉别的：用户亲手交来的就行，不用给整个文件夹。
    Beside,
    /// 连里面的全部一起读走、搬走。
    ReadAll,
    WriteAll,
}
/// 路径写在哪一栏，要读还是要写。`plan` 是 `[{from, to, into}]`。
const TOUCHES: &[(&str, &[(&str, Touch)])] = &[
    ("files.read", &[("path", Touch::Read)]),
    ("files.lines", &[("path", Touch::Read)]),
    ("files.json", &[("path", Touch::Read)]),
    ("files.setJson", &[("path", Touch::Write)]),
    ("files.hash", &[("path", Touch::Read)]),
    ("files.list", &[("path", Touch::Read)]),
    ("files.bundles", &[("path", Touch::Read)]),
    ("files.skim", &[("paths", Touch::ReadAll)]),
    ("files.info", &[("paths", Touch::Read)]),
    ("files.icons", &[("paths", Touch::Read)]),
    ("files.watch", &[("paths", Touch::Read)]),
    // 比内容找重复，内容不给工具；藏起来的和“资源库”它不进去
    ("files.same", &[("path", Touch::Read)]),
    ("files.launch", &[("paths", Touch::Read)]),
    ("files.find", &[("path", Touch::Read)]),
    ("files.write", &[("path", Touch::Write)]),
    ("files.makeDir", &[("path", Touch::Write)]),
    ("files.print", &[("path", Touch::Read)]),
    ("files.tags", &[("paths", Touch::Read)]),
    ("files.setTags", &[("path", Touch::Write)]),
    ("files.trash", &[("paths", Touch::WriteAll)]),
    ("files.copy", &[("from", Touch::ReadAll), ("to", Touch::Write)]),
    ("files.move", &[("from", Touch::WriteAll), ("to", Touch::Write)]),
    ("sounds.keys", &[("paths", Touch::Read)]),
    ("table.open", &[("path", Touch::Read)]),
    // 只有导出才写
    ("table.ask", &[("folder", Touch::Write)]),
    // 脚本文件；直接给文字的没有
    ("shell.script", &[("file", Touch::Read)]),
    ("shell.run", &[]),
    ("shortcuts.run", &[("files", Touch::Read)]),
    ("shell.has", &[]),
    // 撤销的是它自己做过的，做的时候已经问过
    ("files.undo", &[]),
    ("files.unfinished", &[]),
    // 名字只能换在原来的文件夹里，由 `atlas-work` 看；用户亲手交来的就行，不用给整个文件夹
    ("files.rename", &[("from", Touch::WriteAll)]),
    ("files.undoRename", &[]),
    ("held.keep", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("held.store", &[("paths", Touch::Read)]),
    ("vision.codes", &[("path", Touch::Read)]),
    ("vision.text", &[("path", Touch::Read)]),
    ("image.cutout", &[("path", Touch::Read)]),
    ("image.colors", &[("path", Touch::Read)]),
    ("image.thumb", &[("path", Touch::Read)]),
    ("image.info", &[("path", Touch::Read)]),
    ("image.write", &[("path", Touch::Read)]),
    // 结果放在 `beside` 旁边，或者换掉 `replace`；都没写就由 Atlas 拿着
    ("image.make", &[("path", Touch::Read), ("logo", Touch::Read), ("beside", Touch::Beside), ("replace", Touch::Write)]),
    ("image.view", &[("path", Touch::Read)]),
    ("pdf.info", &[("path", Touch::Read)]),
    ("pdf.merge", &[("paths", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.fromImages", &[("paths", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.split", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.pick", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.rotate", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.shrink", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.toImages", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.lock", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("pdf.unlock", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("media.info", &[("path", Touch::Read)]),
    ("media.guess", &[("path", Touch::Read)]),
    ("media.convert", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("media.clean", &[("path", Touch::Read), ("beside", Touch::Beside)]),
    ("media.compare", &[("path", Touch::Read)]),
    ("archive.list", &[("path", Touch::Read)]),
    ("archive.unpack", &[("path", Touch::Read), ("beside", Touch::Beside), ("into", Touch::Write)]),
    ("archive.pack", &[("paths", Touch::ReadAll), ("beside", Touch::Beside)]),
    ("files.beside", &[("beside", Touch::Beside)]),
    // 听哪里要哪项权限，看 `hears`
    ("audio.record", &[("folder", Touch::Write)]),
    ("screen.record", &[("folder", Touch::Write)]),
    ("screen.recover", &[("folder", Touch::Write)]),
    ("audio.recover", &[("folder", Touch::Write)]),
    ("audio.levels", &[]),
    // 键盘的和鼠标的各要一项，也看 `hears`
    ("input.rules", &[]),
    ("speech.listen", &[("path", Touch::Read)]),
    ("speech.dictate", &[]),
    ("overlay.captions", &[]),
    ("overlay.prompter", &[]),
    ("overlay.picture", &[("path", Touch::Read), ("other", Touch::Read)]),
    ("overlay.wall", &[("walls", Touch::Read)]),
    // 复制图片时由 `calls.rs` 自己问，工具叫不到
    ("clipboard.picture", &[("path", Touch::Read)]),
    ("shelf.add", &[("paths", Touch::Read)]),
    // 去哪个网址要哪项权限，看 `net.rs`
    ("net.send", &[]),
    ("net.signIn", &[]),
    // 换新令牌时由 `calls.rs` 自己问，工具叫不到
    ("net.renew", &[]),
    ("net.page", &[]),
    ("net.upload", &[("path", Touch::Read)]),
    ("net.download", &[("path", Touch::Write)]),
    ("share.offer", &[("paths", Touch::ReadAll)]),
];
/// 归这里管的函数。
pub fn mine(call: &str) -> bool {
    TOUCHES.iter().any(|(name, _)| *name == call)
}

/// 夹着密钥的设置里，这几项能单独看、单独改；别的项连有没有都不说。
const PLAIN: [&str; 2] = ["statusLine", "disableAllHooks"];

/// 工具写的路径换成完整的，并列出动了哪些。
fn touched(call: &str, data: &mut Value) -> Vec<(PathBuf, Touch)> {
    let mut found = vec![];
    let mut take = |value: &mut Value, touch: Touch| {
        if let Some(path) = value.as_str() {
            let path = scopes::full(path);
            *value = json!(path);
            found.push((path, touch));
        }
    };
    for (name, touch) in TOUCHES.iter().find(|(name, _)| *name == call).map_or(&[][..], |(_, all)| all) {
        match *name {
            "paths" => data["paths"].as_array_mut().into_iter().flatten().for_each(|one| take(one, *touch)),
            "walls" => for one in data["walls"].as_array_mut().into_iter().flatten() {
                if let Some(path) = one.get_mut("path") {
                    take(path, *touch);
                }
            },
            "from" | "to" => for one in data["plan"].as_array_mut().into_iter().flatten() {
                for key in if *name == "from" { &["from"][..] } else { &["to", "into"][..] } {
                    if let Some(value) = one.get_mut(*key) {
                        take(value, *touch);
                    }
                }
            },
            one => if let Some(value) = data.get_mut(one) {
                take(value, *touch);
            },
        }
    }
    if call == "files.read" && data["mask"] == true && (data["as"] == "json" || data["as"] == "toml") {
        found.iter_mut().for_each(|(_, touch)| *touch = Touch::Masked);
    }
    let plain = |name: &Value| PLAIN.iter().any(|one| name == one);
    if call == "files.json" && data["pick"].as_array().is_some_and(|all| all.iter().all(plain)) {
        found.iter_mut().for_each(|(_, touch)| *touch = Touch::Masked);
    }
    if call == "files.setJson" && plain(&data["at"][0]) {
        found.iter_mut().for_each(|(_, touch)| *touch = Touch::MaskedWrite);
    }
    found
}

/// 听声音、显示在屏幕上的要哪几项。听文件的不用，看的是那个文件能不能读。
fn hears(call: &str, data: &Value) -> Result<Vec<&'static str>, String> {
    let from = |one: &Value| match one["from"].as_str() {
        Some("mic") => Ok("microphone"),
        Some(other) if !other.is_empty() => Ok("audio.system"),
        _ => Err("failed:from".to_owned()),
    };
    let mut all = match call {
        "audio.record" => data["tracks"].as_array().filter(|all| !all.is_empty()).ok_or("failed:from")?.iter().map(from).collect::<Result<Vec<_>, _>>()?,
        "screen.record" => ["screen.capture"].into_iter().map(Ok).chain(data["tracks"].as_array().into_iter().flatten().map(from)).collect::<Result<Vec<_>, _>>()?,
        "screen.recover" => vec!["screen.capture"],
        "speech.listen" if data["path"].is_string() => vec![],
        "speech.dictate" => vec!["microphone", "text.insert"],
        "sounds.keys" => vec!["input.sound"],
        "input.rules" => {
            let (buttons, keys): (Vec<_>, Vec<_>) = data["rules"].as_array().into_iter().flatten().partition(|rule| !rule["when"]["button"].is_null());
            let keys = (!keys.is_empty() || buttons.is_empty()).then_some("input.keyboard");
            keys.into_iter().chain((!buttons.is_empty()).then_some("input.mouse")).collect()
        }
        "audio.levels" | "speech.listen" | "overlay.captions" => vec![from(data)?],
        // 网页里有什么不回给工具，但网址能夹带数据
        "overlay.wall" if data["walls"].as_array().is_some_and(|all| all.iter().any(|one| !one["url"].is_null())) => vec!["network.any"],
        _ => vec![],
    };
    if call.starts_with("overlay.") {
        all.push("overlay");
    }
    Ok(all)
}
/// 提词器开着以后用户才打开跟读，能不能听由这里说，工具写的不算。
fn may_listen(tool: &str) -> bool {
    with_store(|store| store.get(tool).filter(|tool| tool.enabled).and_then(|tool| Some(check(tool.manifest.as_ref()?, &tool.grants, "microphone") == Verdict::Allowed)).unwrap_or(false)).unwrap_or(false)
}

/// 用户在别的应用里选中、交给工具的文件。只在工具开着时有效。
static HANDED: LazyLock<Mutex<HashMap<String, Vec<PathBuf>>>> = LazyLock::new(Mutex::default);
/// 记这么多，再多就忘掉最早的。选过的要存进硬盘，少记一点。
const KEPT: usize = 1000;
const IN_HAND: usize = 20_000;

/// 交来的是替身，它自己和它指着的都算交来了。
fn paths(all: &Value) -> Vec<PathBuf> {
    all.as_array().into_iter().flatten().filter_map(|path| path.as_str().map(Path::new)).flat_map(|path| {
        let (real, own) = (scopes::real(path), own_place(path));
        let own = own.filter(|own| real.as_ref() != Some(own));
        [real, own].into_iter().flatten()
    }).collect()
}
fn add(kept: &mut Vec<PathBuf>, new: Vec<PathBuf>, most: usize) {
    let known: HashSet<&PathBuf> = new.iter().collect();
    kept.retain(|path| !known.contains(path));
    kept.extend(new);
    kept.drain(..kept.len().saturating_sub(most));
}
/// 它自己放在哪，不跟最后那个替身。
fn own_place(path: &Path) -> Option<PathBuf> {
    path.parent().zip(path.file_name()).and_then(|(folder, name)| Some(scopes::real(folder)?.join(name)))
}
pub fn hand(tool: &str, files: &Value) {
    let new = paths(files);
    if !new.is_empty() {
        add(HANDED.lock().unwrap_or_else(|e| e.into_inner()).entry(tool.to_owned()).or_default(), new, IN_HAND);
    }
}
/// 工具要一直记着的，例如收进待办的文件：重开以后还算。只收用户这次已经亲手交来的，别的不理。
pub fn keep(tool: &str, files: &Value) {
    let handed = HANDED.lock().unwrap_or_else(|e| e.into_inner()).get(tool).cloned().unwrap_or_default();
    let mine: Vec<_> = paths(files).into_iter().filter(|path| handed.iter().any(|root| path.starts_with(root))).collect();
    remember(tool, &json!(mine));
}
/// 用户在系统对话框里选的，重开以后还算。
pub fn remember(tool: &str, picked: &Value) {
    // 一次选了几千个，存不下的这次开着时照样能用
    hand(tool, picked);
    let new = paths(picked);
    if !new.is_empty() && let Err(error) = super::change(tool, |tool| add(&mut tool.picked, new, KEPT)) {
        eprintln!("没记住选的文件：{error}");
    }
}

/// 能不能做。能做就返回这几个路径归在哪几个文件夹里。
#[derive(Debug, PartialEq)]
pub enum May {
    Yes(Vec<PathBuf>),
    /// 要先问用户这几项。
    Ask(Vec<String>),
    /// 哪一项没给；清单里没写、谁都不给的地方是空的。
    No(String),
}
/// `picked` 是用户在系统对话框里亲手选过的，不用另外给权限。
fn may(manifest: &Manifest, grants: &Grants, picked: &[PathBuf], own: &Path, all: &[(PathBuf, Touch)]) -> May {
    let (read, write) = (scopes::declared(manifest.permissions.keys(), false), scopes::declared(manifest.permissions.keys(), true));
    let picked: HashSet<&Path> = picked.iter().map(PathBuf::as_path).collect();
    let (mut roots, mut asks) = (vec![], vec![]);
    for (path, touch) in all {
        // 看它放在哪：移走、删掉一个替身，动的是替身自己。里面的内容由 `atlas-work` 再跟着替身比一次
        let place = own_place(path).or_else(|| scopes::real(path));
        let Some(place) = place else { return May::No(String::new()) };
        let whole = matches!(touch, Touch::ReadAll | Touch::WriteAll);
        if [Some(&place), scopes::real(path).as_ref()].into_iter().flatten().any(|path| scopes::never(path, own) || !matches!(touch, Touch::Masked | Touch::MaskedWrite) && scopes::masked(path) || whole && scopes::holds(path, own)) {
            return May::No(String::new());
        }
        if let Some(root) = place.ancestors().find(|one| picked.contains(one)) {
            roots.push(root.to_owned());
            continue;
        }
        // 能写里面的，不等于能把这个文件夹自己搬走、改名
        if *touch == Touch::WriteAll && write.iter().any(|scope| scope.root == place) {
            return May::No(String::new());
        }
        let covering = scopes::covering(if matches!(touch, Touch::Beside | Touch::Write | Touch::WriteAll | Touch::MaskedWrite) { &write } else { &read }, &place);
        let verdicts: Vec<_> = covering.iter().map(|scope| (*scope, check(manifest, grants, &scope.permission))).collect();
        if let Some((scope, _)) = verdicts.iter().find(|(_, verdict)| *verdict == Verdict::Allowed) {
            roots.push(scope.root.clone());
        } else if let Some((scope, _)) = verdicts.iter().find(|(_, verdict)| *verdict == Verdict::Ask) {
            asks.push(scope.permission.clone());
        } else {
            return May::No(verdicts.first().map(|(scope, _)| scope.permission.clone()).unwrap_or_default());
        }
    }
    if !asks.is_empty() {
        return May::Ask(once(asks));
    }
    roots.sort();
    roots.dedup();
    May::Yes(roots)
}

/// 去掉重复的，先后不变。
fn once(all: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    all.into_iter().filter(|one| seen.insert(one.clone())).collect()
}

/// 替工具拿着的东西：截的图、录的音。工具只有路径，能显示、能读、能抄出来，自己写不进去；停掉就清。
fn held(tool: &str) -> Result<PathBuf, String> {
    let folder = with_store(|store| store.data_dir(tool))?;
    Ok(folder.canonicalize().unwrap_or(folder).join("held"))
}
/// 替工具长久留着的，例如对话里带的图。也只有路径、自己写不进去；重开还在，删掉工具的数据才没。
fn kept(tool: &str) -> Result<PathBuf, String> {
    Ok(held(tool)?.with_file_name("kept"))
}
/// 演示时改过什么，每个工具一个文件。不放工具自己的文件夹：工具删了、不让运行了，也要能还原。
const CHANGED: &str = "changed";
/// 上次没来得及还原的，Atlas 一打开就还原，不等工具。没有就不开能力程序。
pub fn recover(own: &Path) {
    let folder = own.join(CHANGED);
    if std::fs::read_dir(&folder).is_ok_and(|mut all| all.next().is_some()) {
        let done = Box::new(|done| if done != Ok(json!([])) { eprintln!("上次改过的没有全还原：{done:?}") });
        let helper = if cfg!(windows) { &*WORK } else { &*SENSES };
        helper.give(Wanted { tool: "", own: "", call: "system.recover", language: "", data: json!({ "folder": folder }), stays: false }, done);
    }
}
/// 改大写锁定、指针速度的程序没了，它来不及还原的由别的程序还原。还开着的不动，见 `app/senses/Reverting.swift`。
fn put_back() {
    if let Ok(own) = atlas() {
        recover(&own);
    }
}
/// 清掉替它拿着的。上次没清成的，也在开始时清。
pub fn drop_held(tool: &str) {
    if let Ok(folder) = held(tool) && folder.exists() && let Err(error) = std::fs::remove_dir_all(&folder) {
        eprintln!("没清掉替 {tool} 拿着的：{error}");
    }
}

/// Atlas 自己放数据的地方。`nsh_core::data_dir()` 只有主线程问得到，这里在工作线程上。
pub(super) fn atlas() -> Result<PathBuf, String> {
    let own = with_store(|store| store.home())?;
    Ok(own.canonicalize().unwrap_or(own))
}

/// 工具包里自带的写 `assets/…`，换成它真正在哪。返回包里放这些的文件夹，里面的都能读；没用到就是空的。
fn packed(folder: &Path, paths: &mut Value) -> Option<PathBuf> {
    let assets = folder.join("assets").canonicalize().ok()?;
    let mut used = false;
    for one in paths.as_array_mut().into_iter().flatten() {
        let Some(name) = one.as_str().and_then(|path| path.strip_prefix("assets/")) else { continue };
        // 跟着替身、`..` 跑到外面的不换，后面按普通路径拒绝
        if let Some(path) = assets.join(name).canonicalize().ok().filter(|path| path.starts_with(&assets)) {
            *one = json!(path);
            used = true;
        }
    }
    used.then_some(assets)
}

/// 查权限，顺便把允许的文件夹写进 `data`，交给能力程序时再比一次。
pub fn verdict(tool: &str, call: &str, data: &mut Value) -> Result<May, String> {
    let own = atlas()?;
    let held = held(tool)?;
    let mut mine = vec![held, kept(tool)?];
    if call == "sounds.keys" {
        let folder = with_store(|store| store.get(tool).map(|tool| tool.folder.clone()))?.ok_or("off")?;
        mine.extend(packed(&folder, &mut data["paths"]));
    }
    let (held_too, all): (Vec<_>, Vec<_>) = touched(call, data).into_iter().partition(|(path, touch)| !matches!(touch, Touch::Beside | Touch::Write | Touch::WriteAll | Touch::MaskedWrite) && scopes::real(path).is_some_and(|path| mine.iter().any(|folder| path.starts_with(folder))));
    let mut handed = HANDED.lock().unwrap_or_else(|e| e.into_inner()).get(tool).cloned().unwrap_or_default();
    handed.extend(super::doing::files(tool)); // 只在做这一项能力时给的
    let answer = with_store(|store| {
        let tool = store.get(tool).filter(|tool| tool.enabled)?;
        let manifest = tool.manifest.as_ref()?;
        // 除了文件夹，还要不要别的权限
        let more = if call == "shell.script" { call.to_owned() } else if call.starts_with("shell.") {
            match runs::fill(manifest, data, call == "shell.has") {
                Ok(permission) => permission,
                Err(error) => return Some(Err(error)),
            }
        } else if call.starts_with("net.") {
            match net::needs(manifest, &tool.grants, &tool.hosts, data) {
                Ok(permission) => permission,
                Err(error) => return Some(Err(error)),
            }
        } else { String::new() };
        // 要问的先都找出来，一起问；有一项不给就不用问别的了
        let mut asks = vec![];
        for one in [more].into_iter().chain(match hears(call, data) { Ok(all) => all, Err(error) => return Some(Err(error)) }.into_iter().map(str::to_owned)) {
            match check(manifest, &tool.grants, &one) {
                Verdict::Allowed => {}
                Verdict::Ask => asks.push(one),
                _ => return Some(Ok(May::No(one))),
            }
        }
        let picked = [&tool.picked[..], &handed].concat();
        Some(Ok(match may(manifest, &tool.grants, &picked, &own, &all) {
            May::Ask(more) => May::Ask(once([asks, more].concat())),
            May::Yes(_) if !asks.is_empty() => May::Ask(once(asks)),
            other => other,
        }))
    })?.ok_or("off")??;
    if let May::Yes(roots) = &answer {
        if let Some(host) = data["to"]["host"].as_str().map(str::to_owned).filter(|_| call.starts_with("net.")) {
            safe::fill(tool, &with_store(|store| store.data_dir(tool))?, &host, data)?;
        }
        data["roots"] = json!(roots.iter().chain(mine.iter().filter(|_| !held_too.is_empty())).collect::<Vec<_>>());
    }
    // 这台电脑上根本没有的文件夹，不为它问用户
    if let May::Ask(permissions) = &answer
        && let Some(root) = permissions.iter().filter_map(|one| scopes::folder(one.strip_prefix("files.read:")?)).find(|root| !root.exists())
    {
        return Err(format!("gone:{}", root.display()));
    }
    // 替身常常指到另一个也给看了的文件夹
    if call == "files.bundles" && matches!(answer, May::Yes(_)) {
        data["roots"] = json!(with_store(|store| store.get(tool).map(|tool| readable(tool, &handed)))?);
    }
    if call == "overlay.prompter" {
        data["now"]["mayListen"] = json!(may_listen(tool));
    }
    if call == "files.skim" {
        data["never"] = json!(scopes::never_named());
    }
    Ok(answer)
}
/// 能不能读这一个，能就给它真正在哪。
pub fn readable_file(tool: &str, path: &str) -> Result<PathBuf, String> {
    let mut data = json!({ "path": path });
    match verdict(tool, "clipboard.picture", &mut data)? {
        May::Yes(_) => scopes::real(&scopes::full(path)).ok_or_else(|| format!("gone:{path}")),
        _ => Err("denied:files".into()),
    }
}
/// 现在能读的全部文件夹。
fn readable(tool: &super::store::Installed, handed: &[PathBuf]) -> Vec<PathBuf> {
    let Some(manifest) = &tool.manifest else { return vec![] };
    let given = scopes::declared(manifest.permissions.keys(), false).into_iter().filter(|scope| check(manifest, &tool.grants, &scope.permission) == Verdict::Allowed).map(|scope| scope.root);
    given.chain(tool.picked.iter().cloned()).chain(handed.iter().cloned()).collect()
}

/// 双击就会运行的，不替工具打开：文件夹权限不该变成能运行程序。
const RUNS: &[&str] = &["app", "command", "tool", "terminal", "workflow", "action", "pkg", "mpkg", "scpt", "applescript", "sh", "zsh", "jar", "exe", "msi", "bat", "cmd", "ps1", "vbs", "lnk", "com", "scr"];
fn runs(path: &Path) -> bool {
    let end = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    #[cfg(unix)]
    if end.is_empty() && path.metadata().is_ok_and(|about| about.is_file() && std::os::unix::fs::PermissionsExt::mode(&about.permissions()) & 0o111 != 0) {
        return true;
    }
    RUNS.contains(&end.as_str())
}
/// 到了用户定好的时候打开：网址、别的应用的链接、文件和文件夹。用户这时多半没在用工具，所以单独要一项权限；程序和脚本不开。
pub fn visit(data: &Value) -> Result<Value, String> {
    let to = data["to"].as_str().unwrap_or_default();
    let scheme = to.split_once(':').map(|(name, _)| name.to_ascii_lowercase()).filter(|name| name.len() > 1 && name.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)));
    if let Some(scheme) = scheme {
        // 带文件的 `atlas://` 会被当成用户交来的
        let hands = scheme == "atlas" && to.split_once('?').is_some_and(|(_, rest)| rest.split('&').any(|one| one.split('=').next() != Some("text")));
        return if scheme == "file" || scheme == "javascript" || hands { Err("denied:link".into()) } else { Ok(json!(crate::apps::open_link(to))) };
    }
    let path = scopes::full(to);
    if !path.exists() {
        return Err(format!("gone:{}", path.display()));
    }
    if runs(&path.canonicalize().unwrap_or_else(|_| path.clone())) {
        return Err(format!("denied:program {}", path.display()));
    }
    Ok(json!(crate::apps::open(&path)))
}
/// 用应用打开。`app` 是编号或位置。
pub fn launch(data: &Value) -> Result<Value, String> {
    let all: Vec<PathBuf> = data["paths"].as_array().into_iter().flatten().filter_map(|path| Some(path.as_str()?.into())).collect();
    if let Some(gone) = all.iter().find(|path| !path.exists()) {
        return Err(format!("gone:{}", gone.display()));
    }
    if data["app"] == "text-editor" {
        let mut command = if cfg!(windows) { Command::new("notepad") } else { Command::new("/usr/bin/open") };
        if !cfg!(windows) {
            command.arg("-t");
        }
        return Ok(json!(command.args(&all).spawn().is_ok()));
    }
    let app = match data["app"].as_str() {
        Some(app) if Path::new(app).is_absolute() => Some(PathBuf::from(app)),
        Some(app) => Some(crate::apps::place_of(app).ok_or_else(|| format!("gone:{app}"))?),
        None => None,
    };
    if app.is_none() && let Some(program) = all.iter().find(|path| runs(&path.canonicalize().unwrap_or_else(|_| path.to_path_buf()))) {
        return Err(format!("denied:program {}", program.display()));
    }
    Ok(json!(all.iter().all(|path| app.as_ref().map_or_else(|| crate::apps::open(path), |app| crate::apps::open_with(path, app)))))
}

/// 按名字找，名字开头就对上的在前，路径短的在前。
pub fn find(data: &Value) -> Result<Value, String> {
    let (text, root) = (data["text"].as_str().unwrap_or_default(), PathBuf::from(data["path"].as_str().unwrap_or_default()));
    let ends = serde_json::from_value(data["types"].clone()).unwrap_or_default();
    // 一个字也找：中文的文件夹常常就叫“图”“票”
    let only = crate::Only { ends, folders: data["folders"] == true, ..Default::default() }.clean();
    let mut found = crate::files::find(text, &only, &[root]);
    let start = text.trim().to_lowercase();
    found.sort_by_key(|path| {
        let name = path.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
        (!name.starts_with(&start), path.to_string_lossy().chars().count())
    });
    found.truncate(data["limit"].as_u64().unwrap_or(60).min(1000) as usize);
    Ok(json!(found))
}

/// 能不能移到废纸篓。是不是扫描里看到的，由 `atlas-work` 再核对；这里拦住谁都不给的地方，和装着 Atlas 自己数据的那几层。
fn may_tidy(data: &Value, own: &Path) -> Result<(), String> {
    for path in data["paths"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        let place = Path::new(path).parent().zip(Path::new(path).file_name()).and_then(|(folder, name)| Some(scopes::real(folder)?.join(name)));
        if place.is_none_or(|place| scopes::never(&place, own) || own.starts_with(&place)) {
            return Err(format!("denied:files {path}"));
        }
    }
    Ok(())
}

/// Windows 上要用下载到本机的模型的，所有工具共用一份。
const MODELS: &[&str] = &["speech.languages", "speech.ready", "speech.fetch", "speech.listen", "speech.dictate", "overlay.captions", "image.cutout", "language.translate"];

/// 已经允许了，去做。
pub fn call(tool: &str, call: &str, mut data: Value, reply: Reply) {
    data["home"] = match with_store(|store| store.data_dir(tool)) {
        Ok(home) => json!(home),
        Err(error) => return reply(Err(error)),
    };
    if call == "files.tidy" {
        if let Err(error) = atlas().and_then(|own| may_tidy(&data, &own)) {
            return reply(Err(error));
        }
    }
    data["held"] = match held(tool) {
        Ok(folder) => json!(folder),
        Err(error) => return reply(Err(error)),
    };
    // Mac 用系统自带的，不看这一项
    if MODELS.contains(&call) {
        data["models"] = match atlas() {
            Ok(own) => json!(own.join("models")),
            Err(error) => return reply(Err(error)),
        };
    }
    if call.starts_with("held.") {
        data["kept"] = kept(tool).map_or(Value::Null, |folder| json!(folder));
    }
    if call == "system.stage" || call == "system.unstage" {
        data["note"] = match atlas() {
            Ok(own) => json!(own.join(CHANGED).join(format!("{tool}.json"))),
            Err(error) => return reply(Err(error)),
        };
    }
    if let Some(end) = [("input.keyboard", "caps"), ("input.mouse", "pointer"), ("displays.open", "dim")].iter().find(|(name, _)| *name == call).map(|(_, end)| end) {
        data["note"] = match atlas() {
            Ok(own) => json!(own.join(CHANGED).join(format!("{tool}.{end}"))),
            Err(error) => return reply(Err(error)),
        };
    }
    // 找窗口时打过的字加密存。拿不到密钥就只记在内存里
    if call == "windows.switcher" {
        use base64::Engine;
        let key = with_store(|store| store.data_dir(tool)).and_then(|home| crate::data::lock(tool, Path::new(&home), "habits"));
        data["lock"] = key.map_or(Value::Null, |key| json!(base64::engine::general_purpose::STANDARD.encode(key)));
    }
    if call.starts_with("menus.") {
        data["tool"] = json!(tool);
        // 没装的应用，菜单里不放它。Windows 上命令提示符、终端不在应用名单里，由 `win/context.rs` 自己看
        if let Some(items) = data["items"].as_array_mut().filter(|_| !cfg!(windows)) {
            items.retain(|item| item["action"]["open"].as_str().is_none_or(|app| crate::apps::place_of(app).is_some()));
        }
        // Windows 的菜单要写程序在哪，由 Atlas 找，工具说的不算
        let apps: serde_json::Map<_, _> = data["items"].as_array().into_iter().flatten().filter_map(|item| item["action"]["open"].as_str()).filter_map(|app| Some((app.to_owned(), json!(crate::apps::place_of(app)?)))).collect();
        data["apps"] = json!(apps);
    }
    // 提示条、录屏标记上写是谁，工具说的不算
    if HANDS.contains(&call) || call == "screen.record" {
        let language = [runner::language(tool)];
        data["name"] = json!(with_store(|store| store.get(tool).and_then(|tool| Some(tool.manifest.as_ref()?.name.pick(&language).to_owned()))).ok().flatten().unwrap_or_else(|| tool.to_owned()));
    }
    let own = data["job"].as_str().unwrap_or_default().to_owned();
    let language = runner::language(tool);
    // 系统要密码的窗口里写的，不由工具说
    if call.ends_with("Hosts") {
        data["why"] = json!(if language.starts_with("zh") { "Atlas 要修改 Hosts 文件" } else { "Atlas wants to change the hosts file" });
    }
    let Some((helper, kind)) = who(call) else { return reply(Err(format!("unknown:{call}"))) };
    let helper = apart(tool, call).unwrap_or(helper);
    // 中途说的话走主线程，做完的也走：不然可能先到，最后几句就没人听了
    let beside = TOUCHES.iter().any(|(name, all)| *name == call && all.iter().any(|(_, touch)| *touch == Touch::Beside));
    let reply: Reply = if beside {
        // 它自己刚放在旁边的，接着能读
        let tool = tool.to_owned();
        Box::new(move |done| {
            if let Ok(made) = &done {
                hand(&tool, &json!([made, made["path"]]));
            }
            reply(done);
        })
    } else { reply };
    // 系统还没让 Atlas 控制别的应用：带用户去开
    let reply: Reply = if call.starts_with("elements.") || call.starts_with("windows.") || call == "input.lock" || call == "spaces.go" {
        let tool = tool.to_owned();
        Box::new(move |done| {
            if done.as_ref().is_err_and(|error| error == "system:accessibility") {
                emit(&tool, "system", json!({ "missing": "accessibility" }));
            }
            reply(done);
        })
    } else { reply };
    // 别的工具先占着的键去掉，告诉它是谁占着
    refused(tool, &own, claims::take(tool, &own, call, &mut data));
    let mine = (tool.to_owned(), own.clone());
    let reply: Reply = Box::new(move |done| {
        // 没开成，占着的让出来
        if done.is_err() {
            claims::drop(&mine.0, &mine.1);
        }
        runner::on_main(move |_| reply(done));
    });
    helper.give(Wanted { tool, own: &own, call, language: &language, data, stays: kind == Stays }, reply);
}
/// 没生效的几条：键被别的工具先占着了。
fn refused(tool: &str, own: &str, lost: Vec<(String, String)>) {
    if lost.is_empty() {
        return;
    }
    let language = [runner::language(tool)];
    let name = |id: &str| with_store(|store| store.get(id).and_then(|tool| Some(tool.manifest.as_ref()?.name.pick(&language).to_owned()))).ok().flatten();
    let all: Vec<_> = lost.iter().map(|(id, by)| json!({ "id": id, "why": "taken", "by": name(by).unwrap_or_else(|| by.clone()) })).collect();
    runner::send(tool.to_owned(), "job".into(), json!({ "id": own, "what": { "say": { "refused": all } } }));
}
pub fn cancel(tool: &str, own: &str) {
    claims::drop(tool, own);
    helpers(tool).iter().for_each(|one| one.cancel(tool, own));
}
/// 对正在做的活说一句，见 `Helper::say`。返回还在不在做。
pub fn say(tool: &str, own: &str, data: &Value, keep: bool) -> bool {
    let mut data = if data.is_object() { data.clone() } else { json!({}) };
    data["mayListen"] = json!(may_listen(tool));
    refused(tool, own, claims::again(tool, own, &mut data));
    helpers(tool).iter().any(|one| one.say(tool, own, &data, keep))
}
pub fn forget(tool: &str) {
    claims::forget(tool);
    HANDED.lock().unwrap_or_else(|e| e.into_inner()).remove(tool);
    drop_held(tool);
    helpers(tool).iter().for_each(|one| one.forget(tool));
}
/// 有活没做完，或者还在听，工具就不算空闲。
pub fn busy(tool: &str) -> bool {
    helpers(tool).iter().any(|one| one.busy(tool))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::permissions::CALLS;

    #[test]
    fn everything_handed_over_is_in_the_table() {
        for (call, _) in RUST.iter().chain(SWIFT) {
            assert!(CALLS.iter().any(|(name, _)| name == call), "{call}");
        }
    }
    use crate::tools::{manifest::{parse, tests::sample}, permissions::Decision};

    #[test]
    fn long_jobs_get_a_program_of_their_own() {
        let one = |tool: &str, call: &str| apart(tool, call).map(|helper| std::ptr::from_ref(helper));
        assert_eq!(one("a.b", "language.detect"), None);
        assert_eq!(one("a.b", "audio.record"), one("a.b", "audio.recover"), "录和找回在同一个里");
        assert_ne!(one("a.b", "audio.record"), one("a.b", "speech.listen"));
        assert_ne!(one("a.b", "audio.record"), one("c.d", "audio.record"), "别的工具录音崩了不连累这个");
        assert_eq!(helpers("a.b").len(), 4);
        for (call, _) in APART {
            assert!(SWIFT.iter().any(|(name, _)| name == call), "{call}");
        }
    }

    #[test]
    fn only_what_is_inside_the_package_counts_as_packed() {
        let folder = std::env::temp_dir().join(format!("atlas-packed-{}", std::process::id()));
        std::fs::create_dir_all(folder.join("assets/s")).unwrap();
        std::fs::write(folder.join("assets/s/a.mp3"), "a").unwrap();
        std::fs::write(folder.join("atlas.json"), "{}").unwrap();
        let assets = folder.join("assets").canonicalize().unwrap();
        let mut paths = json!(["assets/s/a.mp3", "assets/../atlas.json", "assets/none.mp3", "/etc/hosts"]);
        assert_eq!(packed(&folder, &mut paths), Some(assets.clone()));
        assert_eq!(paths, json!([assets.join("s/a.mp3"), "assets/../atlas.json", "assets/none.mp3", "/etc/hosts"]));
        assert_eq!(packed(&folder, &mut json!(["/etc/hosts"])), None, "没用到就不给");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn listening_needs_what_it_listens_to() {
        let ask = |call: &str, data: Value| hears(call, &data);
        assert_eq!(ask("audio.record", json!({ "tracks": [{ "from": "mic" }, { "from": "com.apple.Music" }] })), Ok(vec!["microphone", "audio.system"]));
        assert_eq!(ask("speech.listen", json!({ "from": "system" })), Ok(vec!["audio.system"]));
        assert_eq!(ask("screen.record", json!({ "tracks": [] })), Ok(vec!["screen.capture"]), "不录声音也要能看屏幕");
        assert_eq!(ask("screen.record", json!({ "tracks": [{ "from": "mic" }, { "from": "system" }] })), Ok(vec!["screen.capture", "microphone", "audio.system"]));
        assert_eq!(ask("speech.dictate", json!({})), Ok(vec!["microphone", "text.insert"]), "又听又打字，两样都要");
        assert_eq!(ask("speech.listen", json!({ "path": "/a", "from": "mic" })), Ok(vec![]), "写了文件就只听文件");
        assert_eq!(ask("overlay.captions", json!({ "from": "mic" })), Ok(vec!["microphone", "overlay"]));
        for bad in [json!({}), json!({ "tracks": [] }), json!({ "tracks": [{}] })] {
            assert!(ask("audio.record", bad).is_err());
        }
        assert!(ask("audio.levels", json!({ "from": "" })).is_err());
        let (key, button) = (json!({ "when": { "tap": "cmd" } }), json!({ "when": { "button": 5 } }));
        for (rules, wanted) in [(json!([key]), vec!["input.keyboard"]), (json!([button]), vec!["input.mouse"]), (json!([button, key]), vec!["input.keyboard", "input.mouse"]), (json!([]), vec!["input.keyboard"])] {
            assert_eq!(ask("input.rules", json!({ "rules": rules })), Ok(wanted), "键盘和鼠标各要一项");
        }
    }

    #[test]
    fn asks_for_the_folder_it_needs_and_nothing_else() {
        let base = crate::data::tests::temp("works").canonicalize().unwrap();
        for folder in ["in", "out", "kept", "other"] {
            std::fs::create_dir_all(base.join(folder)).unwrap();
        }
        // Windows 上真实的位置前面有 `\\?\`，清单里不会这么写
        let written = |name: &str| base.join(name).display().to_string().trim_start_matches(r"\\?\").to_owned();
        let (read, write) = (format!("files.read:{}", written("in")), format!("files.write:{}", written("out")));
        let mut manifest = sample();
        manifest["permissions"] = json!({ read.clone(): "读", write.clone(): "写" });
        let manifest = parse(&manifest.to_string()).unwrap();
        let ask = |grants: &[&String], call: &str, mut data: Value| {
            let grants = grants.iter().map(|name| ((*name).clone(), Decision::Allowed)).collect();
            let all = touched(call, &mut data);
            may(&manifest, &grants, &[base.join("kept")], &base.join("atlas"), &all)
        };
        let path = |rest: &str| json!({ "path": base.join(rest) });
        assert_eq!(ask(&[], "files.read", path("in/a")), May::Ask(vec![read.clone()]));
        assert_eq!(ask(&[&read], "files.read", path("in/a")), May::Yes(vec![base.join("in")]));
        assert_eq!(ask(&[&read], "files.write", path("in/a")), May::No(String::new()), "能读不等于能写");
        assert_eq!(ask(&[&write], "files.read", path("out/a")), May::Yes(vec![base.join("out")]), "能写就能读");
        assert_eq!(ask(&[&read, &write], "files.read", path("other/a")), May::No(String::new()));
        assert_eq!(ask(&[], "files.write", path("kept/a")), May::Yes(vec![base.join("kept")]), "用户亲手选的");
        assert_eq!(ask(&[&read, &write], "files.read", path("in/../other/a")), May::No(String::new()));
        // 搬要两边都能写，抄只要能读那边
        let plan = json!({ "plan": [{ "from": base.join("in/a"), "into": base.join("out") }] });
        assert_eq!(ask(&[&read, &write], "files.move", plan.clone()), May::No(String::new()));
        assert_eq!(ask(&[&read], "files.copy", plan.clone()), May::Ask(vec![write.clone()]));
        assert_eq!(ask(&[], "files.copy", plan.clone()), May::Ask(vec![read.clone(), write.clone()]), "要两项就一起问");
        assert_eq!(ask(&[&read, &write], "files.copy", plan), May::Yes(vec![base.join("in"), base.join("out")]));
        // 改名：交来哪个就能改哪个，旁边的不行；给了写的文件夹，里面的行，它自己不行
        std::fs::write(base.join("other/mine"), "x").unwrap();
        let rename = |grants: &[&String], rest: &str| {
            let mut data = json!({ "plan": [{ "from": base.join(rest), "name": "new" }] });
            let grants = grants.iter().map(|name| ((*name).clone(), Decision::Allowed)).collect();
            may(&manifest, &grants, &[base.join("other/mine")], &base.join("atlas"), &touched("files.rename", &mut data))
        };
        assert_eq!(rename(&[], "other/mine"), May::Yes(vec![base.join("other/mine")]));
        assert_eq!(rename(&[], "other/next"), May::No(String::new()));
        assert_eq!(rename(&[&write], "out/a"), May::Yes(vec![base.join("out")]));
        assert_eq!(rename(&[&write], "out"), May::No(String::new()));
        std::fs::remove_dir_all(base).unwrap();
    }

    /// 选中的是替身：改名动的是它自己，读到的是它指着的，两样都算交来了。
    #[cfg(unix)]
    #[test]
    fn a_link_in_hand_is_both() {
        let base = crate::data::tests::temp("works-hand").canonicalize().unwrap();
        std::fs::write(base.join("real"), "x").unwrap();
        std::os::unix::fs::symlink(base.join("real"), base.join("link")).unwrap();
        std::os::unix::fs::symlink(base.join("gone"), base.join("broken")).unwrap();
        let all = |name: &str| paths(&json!([base.join(name)]));
        assert_eq!((all("real"), all("link"), all("broken")), (vec![base.join("real")], vec![base.join("real"), base.join("link")], vec![base.join("broken")]));
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn makes_new_files_only_beside_what_was_handed_over() {
        let base = crate::data::tests::temp("works-beside").canonicalize().unwrap();
        let (mine, other) = (base.join("a.png"), base.join("b.png"));
        for file in [&mine, &other] {
            std::fs::write(file, "").unwrap();
        }
        let manifest = parse(&sample().to_string()).unwrap();
        let ask = |call: &str, mut data: Value| {
            let all = touched(call, &mut data);
            may(&manifest, &Grants::new(), std::slice::from_ref(&mine), &base.join("atlas"), &all)
        };
        let yes = May::Yes(vec![mine.clone()]);
        assert_eq!(ask("image.make", json!({ "path": mine, "beside": mine })), yes);
        assert_eq!(ask("image.make", json!({ "path": mine, "replace": mine })), yes);
        for data in [json!({ "path": other, "beside": mine }), json!({ "path": mine, "beside": other }), json!({ "path": mine, "replace": other }), json!({ "path": mine, "beside": mine, "logo": other })] {
            assert_eq!(ask("image.make", data), May::No(String::new()));
        }
        assert_eq!(ask("archive.unpack", json!({ "path": mine, "into": base })), May::No(String::new()));
        assert_eq!(ask("archive.pack", json!({ "paths": [mine, other], "beside": mine })), May::No(String::new()));
        assert_eq!(ask("pdf.merge", json!({ "paths": [mine, other], "beside": mine })), May::No(String::new()));
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn some_things_never_go_to_the_trash() {
        let home = std::env::home_dir().unwrap().canonicalize().unwrap();
        let own = home.join("Library/Application Support/dev.atlas");
        let ask = |path: &str| may_tidy(&json!({ "paths": [home.join("Downloads/x"), home.join(path)] }), &own);
        for bad in ["", "Library", "Library/Application Support/dev.atlas/tools", ".ssh", "Library/Keychains/x", "Downloads/../.ssh"] {
            assert!(ask(bad).is_err(), "{bad}");
        }
        assert!(ask("Downloads/旧的").is_ok() && ask("Library/Caches/x").is_ok());
        assert!(may_tidy(&json!({ "paths": ["/"] }), &own).is_err() && may_tidy(&json!({ "paths": ["旧的"] }), &own).is_err());
    }

    /// 有人把 `settings.json` 做成替身，放在自己的配置仓库里。
    #[cfg(unix)]
    #[test]
    fn a_declared_file_may_itself_be_a_link() {
        let base = crate::data::tests::temp("works-link").canonicalize().unwrap();
        for folder in ["app", "repo"] {
            std::fs::create_dir_all(base.join(folder)).unwrap();
        }
        std::fs::write(base.join("repo/settings.json"), "{}").unwrap();
        std::fs::write(base.join("repo/other"), "").unwrap();
        for name in ["settings.json", "other"] {
            std::os::unix::fs::symlink(base.join("repo").join(name), base.join("app").join(name)).unwrap();
        }
        let permission = format!("files.write:{}", base.join("app/settings.json").display());
        let mut manifest = sample();
        manifest["permissions"] = json!({ permission.clone(): "写" });
        let manifest = parse(&manifest.to_string()).unwrap();
        let grants = [(permission, Decision::Allowed)].into();
        let ask = |path: &str| may(&manifest, &grants, &[], &base.join("atlas"), &[(base.join(path), Touch::Write)]);
        assert_eq!(ask("app/settings.json"), May::Yes(vec![base.join("repo/settings.json")]));
        assert_eq!(ask("app/other"), May::No(String::new()));
        assert_eq!(ask("repo/other"), May::No(String::new()));
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn what_windows_can_do_is_written() {
        let home = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/src/win");
        let mut folders = vec![home];
        let mut all = String::new();
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() { folders.push(path) } else { all += &std::fs::read_to_string(path).unwrap() }
            }
        }
        for (n, call) in ON_WINDOWS.iter().enumerate() {
            let kind = SWIFT.iter().find(|(name, _)| name == call).unwrap_or_else(|| panic!("{call} 不在 SWIFT 里")).1;
            assert!(!ON_WINDOWS[..n].contains(call), "{call} 写了两遍");
            // 二维码在 `codes.rs`，两边共用。做一次的也能写成 `stays`：排队时不占名额
            let has = |how: &str| all.contains(&format!("{how}(\"{call}\""));
            assert!(*call == "vision.codes" || has("stays") || kind == Once && has("once"), "{call} 没写");
        }
    }

    #[test]
    fn a_link_to_a_secret_is_still_a_secret() {
        let home = std::env::home_dir().unwrap().canonicalize().unwrap();
        let mut manifest = sample();
        manifest["permissions"] = json!({ "files.read:~": "读" });
        let manifest = parse(&manifest.to_string()).unwrap();
        let grants = [("files.read:~".to_owned(), Decision::Allowed)].into();
        let all = [(home.join(".ssh/config"), Touch::Read)];
        assert_eq!(may(&manifest, &grants, &[], Path::new("/nope"), &all), May::No(String::new()));
        assert_eq!(may(&manifest, &grants, &[], Path::new("/nope"), &[(home.join("Downloads/x"), Touch::Read)]), May::Yes(vec![home.clone()]));
        // 夹着密钥的设置：盖住才给，亲手选的也一样；整个抄走不行
        let ask = |path: &str, touch| may(&manifest, &grants, &[home.join(".claude.json")], Path::new("/nope"), &[(home.join(path), touch)]);
        for (path, touch) in [(".claude.json", Touch::Read), (".claude.json", Touch::Write), ("x/.mcp.json", Touch::Read), (".ssh/config", Touch::Masked), (if cfg!(windows) { "AppData" } else { "Library" }, Touch::ReadAll)] {
            assert_eq!(ask(path, touch), May::No(String::new()), "{path}");
        }
        assert_eq!(ask("x/.mcp.json", Touch::Masked), May::Yes(vec![home.clone()]));
        let kind = |mut data: Value| touched("files.read", &mut data)[0].1 == Touch::Masked;
        assert!(kind(json!({ "path": "~/a", "mask": true, "as": "json" })) && !kind(json!({ "path": "~/a", "mask": true })) && !kind(json!({ "path": "~/a", "as": "json" })));
        // 单独一项：只有不会有密钥的那几项
        let one = |call: &str, mut data: Value| touched(call, &mut data)[0].1;
        assert!(one("files.json", json!({ "path": "~/a", "pick": ["statusLine"] })) == Touch::Masked && one("files.json", json!({ "path": "~/a", "pick": ["statusLine", "env"] })) == Touch::Read);
        assert!(one("files.setJson", json!({ "path": "~/a", "at": ["statusLine", "command"] })) == Touch::MaskedWrite && one("files.setJson", json!({ "path": "~/a", "at": ["env"] })) == Touch::Write);
        assert_eq!(ask(".claude/settings.json", Touch::MaskedWrite), May::No(String::new()), "只能读的不能改");
    }
}
