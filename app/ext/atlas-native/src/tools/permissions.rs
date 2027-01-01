//! 权限表。工具能用的每个函数都写在这里，没写的一律没有。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::manifest::Manifest;

/// 要不要单独问用户。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    /// 点安装就是同意。
    Normal,
    /// 第一次用到时问。
    Sensitive,
}

/// 用户的决定。没有记录就是还没问。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Decision {
    Allowed,
    Denied,
}

pub type Grants = BTreeMap<String, Decision>;

/// 不认识就是 `None`。
pub fn level(name: &str) -> Option<Level> {
    match name {
        "notifications" | "clipboard.write" | "network.custom" | "activity.read" | "tools.open" | "links.open" | "rates.read" | "apps.read" | "apps.open" | "overlay" | "overlay.cover" | "displays.control" | "processes.read" | "system.awake" | "system.read" | "input.sources" | "audio.control" | "schedule" => Some(Level::Normal),
        "clipboard.read" | "text.insert" | "text.triggers" | "windows.control" | "selection.read" | "tools.run" | "program" | "ai.ask" | "shell.script" | "shortcuts.run" | "input.sound" | "agents.hooks" | "menus.finder" | "apps.terminal" | "apps.control" | "apps.updates" | "apps.remove" | "apps.install" | "processes.end" | "system.hosts" | "system.proxy" | "calendar.read" | "calendar.write" | "reminders.read" | "reminders.write" | "browser.tab" | "system.power" | "system.disks" | "system.switches" | "system.trash" | "media.control" | "network.any" | "network.share" | "files.scan" | "files.tidy" | "caches.clear" | "browser.bookmarks" | "browser.history" | "messages.codes" | "shell.env" | "links.handle" | "links.visit" | "elements.read" | "elements.press" | "elements.control" | "windows.switcher" | "windows.dock" | "overlay.shortcuts" | "screen.capture" | "screen.background" | "input.show" | "input.keyboard" | "input.mouse" | "input.lock" | "camera" | "system.stage" | "microphone" | "audio.system" | "audio.mix" => Some(Level::Sensitive),
        _ if let Some(folder) = name.strip_prefix("files.read:").or_else(|| name.strip_prefix("files.write:")) => super::scopes::folder(folder).map(|_| Level::Sensitive),
        _ if let Some(program) = name.strip_prefix("shell:") => super::runs::may_run(program).then_some(Level::Sensitive),
        _ => name.strip_prefix("network:").filter(|host| is_host(host)).map(|_| Level::Normal),
    }
}

/// 用户自己填的地址里的主机。可以是局域网里的机器，所以比清单里的宽一点，但还是不收通配符。
pub fn host_of(address: &str) -> Option<String> {
    let rest = address.trim();
    let rest = rest.split_once("://").map_or(rest, |(_, rest)| rest);
    let host = rest.split(['/', '?', '#']).next()?.rsplit('@').next()?;
    let host = host.rsplit_once(':').map_or(host, |(host, port)| if port.parse::<u16>().is_ok() { host } else { "" }).to_ascii_lowercase();
    let ok = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '.';
    (!host.is_empty() && host.len() <= 253 && host.chars().all(ok) && !host.starts_with(['-', '.'])).then_some(host)
}

/// 一个确切的主机名。不收通配符、端口和网址。
fn is_host(host: &str) -> bool {
    let label = |part: &str| {
        !part.is_empty() && !part.starts_with('-') && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    host.contains('.') && host.split('.').all(label)
}

/// 能交给浏览器、邮件、App Store 和微软商店的网址。别的开头会打开任意应用，不收。
pub fn is_link(link: &str) -> bool {
    let rest = ["https://", "http://", "mailto:", "macappstore://", "ms-windows-store://"].iter().find_map(|start| link.strip_prefix(start));
    rest.is_some_and(|rest| !rest.is_empty() && link.len() <= 8000 && !link.contains(|c: char| c.is_whitespace() || c.is_control()))
}

/// 工具能找 Atlas 做的事，和要什么权限。空的是不用权限。
pub const CALLS: &[(&str, &str)] = &[
    ("tool.ready", ""),
    ("tool.alive", ""),
    ("tool.left", ""),
    // 一项能力做完了，见 `doing.rs`
    ("abilities.done", ""),
    ("tool.problem", ""),
    ("ui.set", ""),
    ("ui.close", ""),
    ("ui.key", ""),
    ("ui.toast", ""),
    ("ui.window", ""),
    ("settings.all", ""),
    ("settings.list", ""),
    ("settings.set", ""),
    ("settings.apps", ""),
    ("settings.addApps", ""),
    ("ui.look", ""),
    ("ui.card", ""),
    ("widget.set", ""),
    // 不涉及用户的东西，但会让 Atlas 去连欧洲央行，所以要写进清单
    ("rates.now", "rates.read"),
    ("menuBar.set", ""),
    ("menuBar.menu", ""),
    ("menuBar.more", ""),
    ("menuBar.place", ""),
    ("ui.ask", ""),
    ("ui.progress", ""),
    ("db.run", ""),
    ("files.open", ""),
    ("files.pick", ""),
    ("files.save", ""),
    ("files.reveal", ""),
    ("files.print", ""),
    ("files.tags", ""),
    ("files.setTags", ""),
    ("table.open", ""),
    ("displays.list", "displays.control"),
    ("displays.set", "displays.control"),
    ("displays.open", "displays.control"),
    ("spaces.list", "windows.control"),
    ("spaces.go", "windows.control"),
    ("spaces.onChanged", "windows.control"),
    ("sounds.keys", "input.sound"),
    ("table.ask", ""),
    // 下面这些按文件夹给权限，`works.rs` 每次看路径
    ("files.read", ""),
    ("files.lines", ""),
    ("files.json", ""),
    ("files.setJson", ""),
    ("files.hash", ""),
    ("files.list", ""),
    ("files.bundles", ""),
    ("files.skim", ""),
    ("files.info", ""),
    ("files.icons", ""),
    ("files.watch", ""),
    ("files.launch", ""),
    ("files.find", ""),
    ("files.write", ""),
    ("files.makeDir", ""),
    ("files.trash", ""),
    ("files.copy", ""),
    ("files.move", ""),
    ("files.undo", ""),
    ("files.unfinished", ""),
    ("files.rename", ""),
    ("files.undoRename", ""),
    ("files.same", ""),
    // 只看名字和大小
    ("files.scan", "files.scan"),
    ("files.inside", "files.scan"),
    ("files.large", "files.scan"),
    ("files.weigh", "files.scan"),
    ("files.space", "files.scan"),
    ("files.enough", ""),
    ("files.tidy", "files.tidy"),
    ("caches.look", "files.scan"),
    ("caches.clear", "caches.clear"),
    // 打开废纸篓、“完全磁盘访问权限”那一页，只有用户刚用过才行
    ("files.showTrash", ""),
    ("files.askAccess", ""),
    ("job.stop", ""),
    // 对自己开着的活说一句：暂停、换设置。要权限的那几样开始时定了，改不了
    ("job.tell", ""),
    // 要 `shell:命令`，看清单里 `runs` 这一条跑的是什么
    ("shell.run", ""),
    ("shell.has", ""),
    ("shell.script", "shell.script"),
    ("shortcuts.list", "shortcuts.run"),
    ("shortcuts.run", "shortcuts.run"),
    // 网址里能夹带数据，所以要写进清单
    ("apps.running", "apps.read"),
    ("apps.onChange", "apps.read"),
    ("apps.open", "apps.open"),
    ("apps.quit", "apps.control"),
    ("apps.hideOthers", "apps.control"),
    ("apps.hide", "apps.control"),
    ("apps.installed", "apps.read"),
    ("apps.details", "apps.read"),
    ("apps.info", "apps.read"),
    ("apps.verify", "apps.read"),
    // 会问每个应用自己写的更新地址，所以单独算
    ("apps.updates", "apps.updates"),
    ("apps.leftovers", "apps.remove"),
    ("apps.remove", "apps.remove"),
    ("apps.putBack", "apps.remove"),
    // 只看它自己卸过的
    ("apps.removed", "apps.read"),
    ("apps.mount", "apps.install"),
    ("apps.onImage", "apps.install"),
    ("apps.eject", "apps.install"),
    ("apps.install", "apps.install"),
    // 去掉自己加的不用问，权限收回以后也要能拆干净
    ("agents.look", "agents.hooks"),
    ("agents.connect", "agents.hooks"),
    ("agents.disconnect", ""),
    ("agents.onSessions", "agents.hooks"),
    ("agents.forget", ""),
    ("menus.list", ""),
    ("menus.install", "menus.finder"),
    ("menus.clear", ""),
    ("apps.inTerminal", "apps.terminal"),
    ("apps.focusTerminal", "apps.terminal"),
    ("processes.list", "processes.read"),
    ("processes.ports", "processes.read"),
    ("processes.end", "processes.end"),
    ("apps.all", "apps.read"),
    ("sounds.names", ""),
    ("sounds.play", ""),
    // 只说多久没动、是不是正忙，不说在用什么
    ("system.idle", ""),
    ("system.busy", ""),
    ("system.focus", ""),
    ("input.sources", "input.sources"),
    ("input.use", "input.sources"),
    ("input.onSource", "input.sources"),
    ("overlay.hint", "overlay"),
    ("overlay.dim", "overlay"),
    // 有网页的还要 `network.any`，见 `works.rs` 的 `hears`
    ("overlay.wall", "overlay"),
    ("shelf.open", "overlay"),
    ("shelf.add", "overlay"),
    ("shelf.toggle", "overlay"),
    ("shelf.clear", "overlay"),
    ("island.open", "overlay"),
    ("island.toggle", "overlay"),
    ("elements.menus", "elements.read"),
    ("elements.trays", "elements.read"),
    ("elements.press", "elements.press"),
    // 系统自己的快捷键有哪些、现在是哪几个键；替用户按其中一个
    ("elements.shortcuts", "elements.read"),
    ("elements.pressShortcut", "elements.press"),
    ("elements.look", "elements.control"),
    ("elements.click", "elements.control"),
    ("elements.fill", "elements.control"),
    ("elements.scrollTo", "elements.control"),
    ("system.about", ""),
    ("system.awake", "system.awake"),
    ("system.lock", "system.power"),
    ("system.sleep", "system.power"),
    ("system.displayOff", "system.power"),
    ("system.screenSaver", "system.power"),
    ("system.logOut", "system.power"),
    ("system.restart", "system.power"),
    ("system.shutDown", "system.power"),
    ("system.volumes", "system.disks"),
    ("system.onVolumes", "system.disks"),
    ("system.eject", "system.disks"),
    ("system.switches", "system.switches"),
    ("system.setSwitch", "system.switches"),
    ("system.wallpaper", "system.switches"),
    ("system.setWallpaper", "system.switches"),
    ("system.connected", "system.read"),
    ("system.onConnected", "system.read"),
    ("system.onWake", ""),
    // 有哪些页每台电脑都一样；打开只能是系统设置里的
    ("system.pages", ""),
    ("system.openPage", ""),
    ("system.trashCount", "system.trash"),
    ("system.emptyTrash", "system.trash"),
    ("system.battery", ""),
    ("system.onBattery", ""),
    ("system.onPorts", "system.read"),
    ("system.onSensors", "system.read"),
    ("system.hosts", "system.hosts"),
    ("system.setHosts", "system.hosts"),
    ("system.restoreHosts", "system.hosts"),
    ("system.proxy", "system.proxy"),
    ("system.setProxy", "system.proxy"),
    ("net.probe", "network.any"),
    ("calendar.access", "calendar.read"),
    // 请系统问用户，只有用户刚用过这个工具才行
    ("calendar.allow", "calendar.read"),
    ("calendar.week", ""),
    ("calendar.lists", "calendar.read"),
    ("calendar.between", "calendar.read"),
    ("calendar.search", "calendar.read"),
    ("calendar.onChanged", "calendar.read"),
    ("calendar.show", "calendar.read"),
    // 只开日程里自己写着的会议链接
    ("calendar.join", "calendar.read"),
    ("calendar.save", "calendar.write"),
    ("calendar.remove", "calendar.write"),
    ("calendar.undo", "calendar.write"),
    ("reminders.access", "reminders.read"),
    ("reminders.allow", "reminders.read"),
    ("reminders.lists", "reminders.read"),
    ("reminders.left", "reminders.read"),
    ("reminders.onChanged", "reminders.read"),
    ("reminders.save", "reminders.write"),
    ("reminders.remove", "reminders.write"),
    ("reminders.undo", "reminders.write"),
    ("system.stats", "system.read"),
    ("system.kinds", "system.read"),
    ("system.batteryHealth", "system.read"),
    ("system.devices", "system.read"),
    ("net.onCheck", "system.read"),
    ("net.onUsage", "system.read"),
    ("net.hosts", "system.read"),
    // 会用掉几百兆流量，只有用户刚用过这个工具才行
    ("net.speed", "system.read"),
    ("processes.quit", "processes.end"),
    ("processes.slow", "processes.end"),
    ("browser.tab", "browser.tab"),
    // 只记用户已经亲手交来的
    ("files.remember", ""),
    // 看去哪个网址，见 `net.rs`
    ("net.send", ""),
    // 要能去换令牌的那一家
    ("net.signIn", ""),
    ("net.page", ""),
    ("net.upload", ""),
    ("net.download", ""),
    // 给出去的文件按路径查；手机传来的只放进“下载”
    ("share.open", "network.share"),
    ("share.offer", "network.share"),
    // 只能放，没有读；用的时候由 `safe.rs` 填
    ("secrets.set", ""),
    ("secrets.has", ""),
    ("secrets.remove", ""),
    ("secrets.answer", ""),
    ("media.onNow", "media.control"),
    ("media.press", "media.control"),
    // 开窗口由引擎管，见 `capabilities`；这几样是引擎做不到的
    // 只动 Atlas 替这个工具拿着的
    ("held.release", ""),
    ("held.keep", ""),
    ("held.store", ""),
    ("vision.makeCode", ""),
    ("vision.codes", ""),
    ("vision.text", ""),
    ("image.cutout", ""),
    ("image.colors", ""),
    ("image.thumb", ""),
    ("image.info", ""),
    ("image.write", ""),
    // 只动工具已经能读的，结果放在旁边，见 `works.rs`
    ("image.make", ""),
    ("image.view", ""),
    ("pdf.info", ""),
    ("pdf.merge", ""),
    ("pdf.split", ""),
    ("pdf.pick", ""),
    ("pdf.rotate", ""),
    ("pdf.shrink", ""),
    ("pdf.toImages", ""),
    ("pdf.fromImages", ""),
    ("pdf.lock", ""),
    ("pdf.unlock", ""),
    ("media.info", ""),
    ("media.guess", ""),
    ("media.convert", ""),
    ("media.clean", ""),
    ("media.compare", ""),
    ("archive.list", ""),
    ("archive.unpack", ""),
    ("archive.pack", ""),
    // 放在用户亲手交来的文件旁边，绝不盖掉别的
    ("files.beside", ""),
    ("audio.mics", ""),
    ("audio.apps", "apps.read"),
    ("audio.allowMic", "microphone"),
    // 听哪里就要哪项：`microphone` 或 `audio.system`，见 `works.rs` 的 `hears`
    ("audio.levels", ""),
    ("audio.record", ""),
    ("audio.recover", ""),
    ("audio.onDevices", "audio.control"),
    ("audio.setDevice", "audio.control"),
    ("audio.volume", "audio.control"),
    ("audio.setVolume", "audio.control"),
    ("audio.muteMics", "audio.control"),
    ("audio.mixer", "audio.mix"),
    ("speech.say", ""),
    ("speech.languages", ""),
    ("speech.ready", ""),
    ("speech.fetch", ""),
    ("speech.listen", ""),
    ("speech.dictate", ""),
    ("language.translate", ""),
    ("language.detect", ""),
    ("language.sentences", ""),
    ("language.define", ""),
    ("language.look", ""),
    ("overlay.captions", ""),
    ("overlay.prompter", ""),
    ("overlay.picture", ""),
    ("screen.pick", "screen.capture"),
    // 只给一个颜色，不给画面
    ("screen.pickColor", ""),
    // 这两样要先定住屏幕，画面留在 Atlas 里，工具拿不到
    ("screen.measure", "screen.capture"),
    ("screen.zoom", "screen.capture"),
    // 只说系统让不让 Atlas 录屏；去问用户，只有刚用过这个工具才行
    ("screen.access", ""),
    // 用户没在用这个工具时另要 `screen.background`，见 `works.rs` 的 `SEES`。录和找回要的写在 `hears`
    ("screen.shot", "screen.capture"),
    ("screen.scroll", "screen.capture"),
    ("screen.record", "screen.capture"),
    ("screen.recover", "screen.capture"),
    ("screen.allow", ""),
    ("screen.guides", "overlay"),
    ("overlay.pointer", "overlay"),
    ("overlay.draw", "overlay.cover"),
    // 按了什么、菜单里有什么都不告诉工具
    ("overlay.shortcuts", "overlay.shortcuts"),
    // 按了什么由 Atlas 画出来，不告诉工具
    ("input.show", "input.show"),
    // 按键在能力程序里当场判断，工具只收到自己登记的编号。有鼠标键的规则要 `input.mouse`，别的要 `input.keyboard`，见 `works.rs` 的 `hears`
    ("input.rules", ""),
    ("input.keyboard", "input.keyboard"),
    ("input.fnKeys", "input.keyboard"),
    ("input.setFnKeys", "input.keyboard"),
    ("input.mouse", "input.mouse"),
    ("input.mice", "input.mouse"),
    // 会盖住屏幕，只有用户刚用过这个工具才行
    ("input.lock", "input.lock"),
    ("camera.list", "camera"),
    ("camera.show", "camera"),
    // 还原不用问：权限收回以后也要能还原
    ("system.stage", "system.stage"),
    ("system.unstage", ""),
    ("system.stageReady", "system.stage"),
    ("overlay.count", "overlay"),
    ("overlay.spot", "overlay"),
    ("overlay.place", "overlay"),
    ("links.open", "links.open"),
    ("links.visit", "links.visit"),
    // 换回去不用问，权限收回以后也要能还原
    ("links.look", "links.handle"),
    ("links.save", "links.handle"),
    ("links.handle", "links.handle"),
    ("links.release", ""),
    ("browser.open", "links.open"),
    ("browser.bookmarks", "browser.bookmarks"),
    ("browser.history", "browser.history"),
    ("messages.codes", "messages.codes"),
    ("messages.onCode", "messages.codes"),
    ("shell.env", "shell.env"),
    ("shell.setEnv", "shell.env"),
    // 原文由 Atlas 给用户看、放进剪贴板，不给工具
    ("shell.showEnv", "shell.env"),
    ("shell.copyEnv", "shell.env"),
    // 打开系统设置里的一页，只能是写死的那几页
    ("system.guide", ""),
    ("ui.open", ""),
    ("selection.current", "selection.read"),
    ("results.set", "selection.read"),
    ("network.add", "network.custom"),
    ("notify.show", "notifications"),
    ("notify.close", "notifications"),
    ("tools.can", "tools.open"),
    ("tools.open", "tools.open"),
    ("tools.list", "tools.run"),
    ("tools.run", "tools.run"),
    ("activity.set", ""),
    ("activity.watch", "activity.read"),
    ("activity.press", "activity.read"),
    ("activity.button", "activity.read"),
    ("activity.outcomes", "activity.read"),
    // 只是带用户去开“辅助功能”，用户刚用过这个工具才有用
    ("ui.guide", ""),
    ("program.run", "program"),
    ("program.start", "program"),
    ("program.write", "program"),
    ("program.stop", "program"),
    ("ai.ask", "ai.ask"),
    ("ai.stop", "ai.ask"),
    ("ai.used", "ai.ask"),
    ("ai.now", "ai.ask"),
    ("ai.links", "ai.ask"),
    ("ai.models", "ai.ask"),
    ("ai.choose", "ai.ask"),
    ("ai.connect", ""),
    ("clipboard.current", "clipboard.read"),
    ("clipboard.recognize", "clipboard.read"),
    ("clipboard.html", "clipboard.read"),
    ("clipboard.save", "clipboard.read"),
    ("queue.start", "text.insert"),
    ("queue.next", "text.insert"),
    ("queue.stop", "text.insert"),
    ("clipboard.drag", "clipboard.read"),
    ("clipboard.files", "clipboard.read"),
    ("clipboard.forget", "clipboard.read"),
    ("clipboard.icons", "clipboard.read"),
    ("clipboard.image", "clipboard.read"),
    ("clipboard.keepOnly", "clipboard.read"),
    ("clipboard.skipNext", "clipboard.read"),
    ("clipboard.status", "clipboard.read"),
    ("clipboard.text", "clipboard.read"),
    ("clipboard.watch", "clipboard.read"),
    ("clipboard.currentImage", "clipboard.read"),
    ("clipboard.write", "clipboard.write"),
    ("text.expand", "text.triggers"),
    ("text.hold", "text.triggers"),
    ("text.insert", "text.insert"),
    ("text.triggers", "text.triggers"),
    // 标题、小图、打的字都留在 Atlas 这边
    ("windows.switcher", "windows.switcher"),
    ("windows.dock", "windows.dock"),
    // 标题交给工具，和 `windows.list` 一样
    ("windows.all", "windows.control"),
    ("windows.go", "windows.control"),
    ("windows.close", "windows.control"),
    ("windows.assist", "windows.control"),
    ("windows.front", "windows.control"),
    ("windows.fullScreen", "windows.control"),
    ("windows.grid", "windows.control"),
    ("windows.icons", "windows.control"),
    ("windows.list", "windows.control"),
    ("windows.minimize", "windows.control"),
    ("windows.onTop", "windows.control"),
    ("windows.move", "windows.control"),
    ("windows.open", "windows.control"),
    ("windows.openTiling", "windows.control"),
    ("windows.raise", "windows.control"),
    ("windows.screens", "windows.control"),
    ("windows.snap", "windows.control"),
    ("windows.stash", "windows.control"),
    ("windows.status", "windows.control"),
    ("windows.unstash", "windows.control"),
    ("sync.follow", ""),
    ("sync.put", ""),
    ("sync.forget", ""),
    ("sync.pull", ""),
    ("sync.applied", ""),
    ("schedule.set", "schedule"),
    ("schedule.done", ""),
    ("commands.save", ""),
    ("abilities.set", ""),
    ("commands.hotkeyList", ""),
    ("commands.setHotkey", ""),
    ("commands.hotkeys", ""),
    ("commands.delete", ""),
];

/// 函数要的权限；不认识的函数是 `None`。
pub fn needs(call: &str) -> Option<&'static str> {
    CALLS.iter().find(|(name, _)| *name == call).map(|(_, permission)| *permission)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Allowed,
    /// 用户还没决定。
    Ask,
    Denied,
    /// 清单里没写，或者没有这个函数。
    Undeclared,
}

/// 这项权限管的函数是不是只有 Mac 有。是的话，Windows 上不列出来，也不问。
pub fn only_mac(name: &str) -> bool {
    match name {
        // `audio.system` 在函数表里没有，看参数才知道要它；上网、窗口能盖多高也看后两项，不只管那几个函数
        "audio.system" | "network.any" | "overlay.cover" => false,
        // 这两个程序没有 Windows 版
        "shell:brew" | "shell:shortcuts" => true,
        _ => {
            let mut calls = CALLS.iter().filter(|(_, permission)| *permission == name).peekable();
            calls.peek().is_some() && calls.all(|(call, _)| super::works::only_mac(call))
        }
    }
}
pub fn works_here(name: &str) -> bool {
    !cfg!(windows) || !only_mac(name)
}

/// 现在能不能用这项权限。
pub fn check(manifest: &Manifest, grants: &Grants, permission: &str) -> Verdict {
    if permission.is_empty() {
        return Verdict::Allowed;
    }
    if !manifest.permissions.contains_key(permission) {
        return Verdict::Undeclared;
    }
    match (grants.get(permission), level(permission)) {
        (Some(Decision::Denied), _) => Verdict::Denied,
        (Some(Decision::Allowed), Some(_)) => Verdict::Allowed,
        (None, Some(Level::Sensitive)) => Verdict::Ask,
        // 普通权限装的时候就同意了；没有记录，说明是装好以后清单才加的
        (None, Some(Level::Normal)) => Verdict::Ask,
        (_, None) => Verdict::Undeclared,
    }
}

/// 交给工具引擎的授权。只写允许的，其他全部没有。
/// `added` 是用户自己填的、确认过的地址。
pub fn capabilities(manifest: &Manifest, grants: &Grants, added: &[String]) -> Value {
    let allowed = |name: &str| check(manifest, grants, name) == Verdict::Allowed;
    let mut hosts: Vec<&str> =
        manifest.permissions.keys().filter(|p| allowed(p)).filter_map(|p| p.strip_prefix("network:")).collect();
    if allowed("network.custom") {
        hosts.extend(added.iter().map(String::as_str));
    }
    let calls: Vec<&str> = CALLS
        .iter()
        // 声明过的都能打过来，由 Atlas 每次再查，这样收回和允许都马上生效
        .filter(|(_, p)| p.is_empty() || manifest.permissions.contains_key(*p))
        .map(|(name, _)| *name)
        .collect();
    let (floats, covers) = (allowed("overlay"), allowed("overlay.cover"));
    // `screenSaver` 盖得住菜单栏和别的应用的菜单，要写明才有；写了一个就得全写
    let levels: &[&str] = if covers { &["normal", "floating", "aboveDock", "desktopIcon", "screenSaver"] } else { &["normal", "floating", "aboveDock", "desktopIcon"] };
    json!({
        "network": { "hosts": hosts },
        // 它自己拿着的截图、录音，界面要能直接显示
        "fs": { "read": ["${dataDir}/held"] },
        "notifications": allowed("notifications"),
        "windows": { "kinds": if floats { json!(["normal", "panel", "overlay"]) } else { json!(["normal", "panel"]) }, "levels": levels, "overlay": floats, "max": if floats { 24 } else { 4 } },
        "host": calls,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::manifest::{parse, tests::sample};

    fn grants(all: &[(&str, Decision)]) -> Grants {
        all.iter().map(|(name, d)| (name.to_string(), *d)).collect()
    }

    #[test]
    fn knows_exact_hosts_only() {
        assert_eq!(level("network:api.example.com"), Some(Level::Normal));
        for name in ["network:*", "network:*.example.com", "network:localhost", "network:a.com:80", "network:https://a.com", "network:", "fs"] {
            assert_eq!(level(name), None, "{name}");
        }
    }

    #[test]
    fn reads_the_host_a_person_typed() {
        for (typed, host) in [("https://example.com/feed?x=1", Some("example.com")), ("nas.local:8080", Some("nas.local")), ("http://a@192.168.1.2:80/", Some("192.168.1.2")),
            ("*.com", None), ("", None), ("https://", None), ("a b", None), ("[::1]", None)] {
            assert_eq!(host_of(typed).as_deref(), host, "{typed}");
        }
    }

    #[test]
    fn asks_until_decided() {
        let m = parse(&sample().to_string()).unwrap();
        assert_eq!(check(&m, &Grants::new(), "windows.control"), Verdict::Ask);
        assert_eq!(check(&m, &grants(&[("windows.control", Decision::Allowed)]), "windows.control"), Verdict::Allowed);
        assert_eq!(check(&m, &grants(&[("windows.control", Decision::Denied)]), "windows.control"), Verdict::Denied);
        // 授权记录里有，但清单没写：不算数
        assert_eq!(check(&m, &grants(&[("text.insert", Decision::Allowed)]), "text.insert"), Verdict::Undeclared);
    }

    #[test]
    fn capabilities_hold_only_what_is_allowed() {
        let m = parse(&sample().to_string()).unwrap();
        let none = capabilities(&m, &Grants::new(), &["nas.local".into()]);
        assert_eq!(none["network"]["hosts"], json!([]));
        let some = capabilities(&m, &grants(&[("network:api.example.com", Decision::Allowed)]), &["nas.local".into()]);
        assert_eq!(some["network"]["hosts"], json!(["api.example.com"]));
        for never in ["clipboard", "process", "application", "homeDir", "webview", "openUrl", "picker"] {
            assert!(some.get(never).is_none(), "{never}");
        }
        assert_eq!(some["fs"], json!({ "read": ["${dataDir}/held"] }), "只有 Atlas 替它拿着的");
        assert_eq!((&some["windows"]["overlay"], some["windows"]["levels"].to_string().contains("screenSaver")), (&json!(false), false));
    }

    #[test]
    fn only_web_links_open() {
        for good in ["https://example.com/a?b=1", "http://localhost:3000", "mailto:a@example.com", "macappstore://apps.apple.com/app/id1"] {
            assert!(is_link(good), "{good}");
        }
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "x-apple.systempreferences:", "https://", "example.com", "https://a b"] {
            assert!(!is_link(bad), "{bad}");
        }
    }

    #[test]
    fn rates_must_be_declared() {
        assert_eq!((needs("rates.now"), level("rates.read")), (Some("rates.read"), Some(Level::Normal)));
        let m = parse(&sample().to_string()).unwrap();
        assert_eq!(check(&m, &Grants::new(), "rates.read"), Verdict::Undeclared);
    }

    #[test]
    fn every_call_names_a_real_permission() {
        for (call, permission) in CALLS {
            assert!(permission.is_empty() || level(permission).is_some(), "{call}");
        }
    }

    #[test]
    fn permissions_only_a_mac_can_use() {
        for name in ["calendar.read", "reminders.write", "windows.dock", "shell:brew", "shell:shortcuts", "shortcuts.run"] {
            assert!(only_mac(name), "{name}");
        }
        for name in ["clipboard.read", "camera", "microphone", "audio.system", "media.control", "system.read", "links.handle", "windows.control", "notifications", "network.any", "overlay.cover", "shell:git", "network:a.com", "files.read:~/Downloads", "program", "selection.read"] {
            assert!(!only_mac(name), "{name}");
        }
    }
}
