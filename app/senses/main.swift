// 替工具用苹果自带的能力：电源、接口、媒体、应用……平时不开，有活才启动，见 `ext/atlas-native/src/helper.rs`。
// 能不能做由 Atlas 判断，这里只管做。
import AppKit

/// 做一次的，在后面的线程上，做完就答。
let once: [String: (Job) throws -> Any?] = [
    "apps.running": { try running($0) }, "apps.quit": { try quit($0) }, "apps.hideOthers": { _ in hideOthers() }, "apps.hide": { try hide($0) },
    "system.connected": { _ in DispatchQueue.main.sync(execute: Around.now) }, "audio.volume": { _ in Around.volume() }, "audio.setVolume": { try Around.setVolume($0) },
    "system.wallpaper": { _ in DispatchQueue.main.sync(execute: Around.wallpaper) }, "system.setWallpaper": { job in try DispatchQueue.main.sync { try Around.setWallpaper(job) }; return nil },
    "apps.installed": { try installedApps($0) }, "apps.details": { try appDetails($0) }, "apps.info": { try appInfo($0) }, "apps.updates": { try appUpdates($0) },
    "apps.leftovers": { try leftovers($0) }, "apps.remove": { try removeApp($0) }, "apps.removed": { try Removing.pasts(Removing.journal($0)) }, "apps.putBack": { try putAppBack($0) },
    "apps.verify": { try verifyApp($0) }, "apps.install": { try installApp($0) }, "apps.eject": { try ejectImage($0) },
    "apps.inTerminal": { try Terminals.watching($0) }, "apps.focusTerminal": { try Terminals.focus($0) },
    "apps.all": { _ in appList() },
    "displays.list": { try DisplayDesk.list($0) }, "displays.set": { try DisplayDesk.set($0) },
    "spaces.list": { try Spaces.list($0) }, "spaces.go": { try Spaces.go($0) },
    "sounds.names": { _ in try soundNames() }, "sounds.play": { try playSound($0) },
    "system.busy": { _ in busy() }, "system.focus": { _ in focused() },
    "overlay.hint": { try showHint($0) },
    "shelf.add": { job in try DropShelf.with(job) { $0.put(job.data) } }, "shelf.toggle": { try DropShelf.with($0) { $0.toggle() } }, "shelf.clear": { try DropShelf.with($0) { $0.clear() } },
    "island.toggle": { try Island.with($0) { $0.change { $0.toggle() } } },
    "elements.menus": { try Elements.list($0) }, "elements.trays": { try Elements.trays($0) }, "elements.press": { try Elements.press($0) }, "elements.shortcuts": { Elements.shortcuts($0) }, "elements.pressShortcut": { try Elements.pressShortcut($0) },
    "elements.look": { try Reading.look($0) }, "elements.click": { try Handling.click($0) }, "elements.fill": { try Handling.fill($0) }, "elements.scrollTo": { try Handling.scrollTo($0) },
    "windows.all": { try PaneJobs.all($0) }, "windows.go": { try PaneJobs.go($0) }, "windows.close": { try PaneJobs.close($0) },
    "screen.access": { _ in CGPreflightScreenCaptureAccess() }, "screen.allow": { _ in CGRequestScreenCaptureAccess() },
    "input.sources": { _ in keyboards() }, "input.use": { try useKeyboard($0) },
    "links.look": { try linksNow($0) }, "links.save": { try saveLinks($0) }, "links.handle": { try handleLinks($0) }, "links.release": { try releaseLinks($0) },
    "system.battery": { _ in battery() },
    "system.lock": { _ in try lockScreen(); return nil }, "system.sleep": { _ in try must("/usr/bin/pmset", ["sleepnow"]); return nil }, "system.displayOff": { _ in try must("/usr/bin/pmset", ["displaysleepnow"]); return nil }, "system.screenSaver": { _ in try must("/usr/bin/open", ["-a", "ScreenSaverEngine"]); return nil },
    "system.logOut": { _ in try request("System Events", "log out"); return nil }, "system.restart": { _ in try request("System Events", "restart"); return nil }, "system.shutDown": { _ in try request("System Events", "shut down"); return nil },
    "system.trashCount": { _ in try trashCount() }, "system.emptyTrash": { _ in try request("Finder", "empty trash"); return nil },
    "system.volumes": { _ in Volumes.list() }, "system.eject": { try ejectVolumes($0) },
    "system.switches": { allSwitches($0) }, "system.setSwitch": { try setSwitch($0) },
    "system.pages": { try settingsPages($0) }, "system.openPage": { try openSettingsPage($0) },
    "system.proxy": { _ in try proxy(service()) }, "system.setProxy": { try setProxy($0) },
    "net.probe": { try probe($0) },
    "calendar.access": { _ in Almanac.access(.event) }, "calendar.allow": { _ in Almanac.allow(.event) }, "calendar.week": { _ in ["first": Calendar.current.firstWeekday, "least": Calendar.current.minimumDaysInFirstWeek] },
    "calendar.lists": { _ in try Almanac.on(.event) { Almanac.lists(.event) } }, "calendar.between": { try Calendars.between($0) }, "calendar.search": { try Calendars.search($0) },
    "calendar.save": { try Calendars.save($0) }, "calendar.remove": { try Calendars.remove($0) }, "calendar.undo": { try Calendars.undo($0) }, "calendar.show": { try Calendars.show($0) }, "calendar.join": { try Calendars.join($0) },
    "reminders.access": { _ in Almanac.access(.reminder) }, "reminders.allow": { _ in Almanac.allow(.reminder) },
    "reminders.lists": { _ in try Almanac.on(.reminder) { Almanac.lists(.reminder) } }, "reminders.left": { try Reminders.left($0) },
    "reminders.save": { try Reminders.save($0) }, "reminders.remove": { try Reminders.remove($0) }, "reminders.undo": { try Reminders.undo($0) },
    "system.kinds": { _ in Gauge.readable() }, "system.batteryHealth": { _ in try Gauge.health() }, "system.devices": { _ in gadgets() },
    "net.speed": { try Reach.speed($0) }, "net.hosts": { try hosts($0) },
    "processes.quit": { try Programs.quit($0) }, "processes.slow": { try Programs.slow($0) },
    "browser.tab": { try browserTab($0) },
    "media.press": { try press($0) },
    "screen.shot": { try takeShot($0) }, "screen.scroll": { try scrollShot($0) }, "screen.recover": { try recoverFilms($0) },
    "screen.pick": { try pickArea($0) }, "screen.pickColor": { try pickColor($0) }, "screen.measure": { try measure($0) },
    "system.unstage": { try Staging.close($0) }, "system.stageReady": { _ in Staging.ready() }, "system.recover": { job in
        let folder = URL(fileURLWithPath: try job.text("folder"))
        ChangeNote.recover(folder)
        DispatchQueue.main.sync { Dim.recover(folder) }
        return try Staging.recover(job)
    },
    "input.mice": { _ in pluggedMice() }, "input.fnKeys": { _ in try FnKeys.now() }, "input.setFnKeys": { try FnKeys.set($0) },
    "camera.list": { _ in listCameras() },
    "vision.codes": { try readCodes($0) }, "vision.text": { try readText($0) },
    "audio.mics": { _ in Mic.list }, "audio.apps": { _ in audibleApps() },
    "audio.setDevice": { try setDevice($0) }, "audio.muteMics": { _ in muteMics() },
    "audio.recover": { try recoverSound($0) },
    "language.detect": { languageOf(try $0.text("text")) }, "language.sentences": { spokenLines(try $0.text("text"), chinese: $0.language.hasPrefix("zh")) }, "language.define": { defined(try $0.text("word")) },
    "image.write": { try writeOver($0) }, "files.tags": { tagsOf($0) }, "files.setTags": { try setTags($0) },
    "image.cutout": { try cutout($0) }, "image.colors": { try imageColors($0) }, "image.thumb": { try smallImage($0) }, "image.info": { try imageInfo($0) },
]
/// 一直听的，和要开很久、自己说做完了（`job.finish`）的，在主线程上开。
let stays: [String: (Job) throws -> Void] = [
    "apps.onChange": { try appChanges.add($0) }, "apps.mount": { try mountImage($0) }, "apps.onImage": { hearImages($0) },
    "system.onVolumes": { try volumeChanges.add($0) },
    "system.awake": { try stayAwake($0) },
    "system.onBattery": { try powerChanges.add($0) }, "system.onConnected": { try Around.changes.add($0) }, "system.onWake": { try Around.wakes.add($0) },
    "system.onPorts": { try portChanges.add($0) },
    "system.onSensors": { try sensorChanges.add($0) },
    "input.onSource": { try keyboardChanges.add($0) },
    "input.rules": { try KeyDesk.open($0) }, "input.keyboard": { try KeyDesk.board($0) }, "input.mouse": { try MouseDesk.open($0) }, "input.lock": { try InputLock.open($0) },
    "shelf.open": { try DropShelf.open($0) }, "island.open": { Island.open($0) },
    "overlay.wall": { showWalls($0) },
    "windows.switcher": { Switcher.open($0) }, "windows.dock": { DockPeek.open($0) }, "overlay.shortcuts": { ShortcutHints.open($0) },
    "displays.open": { try DisplayDesk.open($0) }, "spaces.onChanged": { try Spaces.changes.add($0) }, "sounds.keys": { try KeySounds.open($0) },
    "overlay.dim": { Dimmer.open($0) }, "overlay.pointer": { showPointer($0) }, "overlay.draw": { try Drawing.open($0, zoom: false) },
    "screen.record": { try ScreenFilm.open($0) },
    "screen.zoom": { try Drawing.open($0, zoom: true) }, "screen.guides": { try showGuides($0) },
    "input.show": { showKeys($0) }, "camera.show": { showCamera($0) }, "system.stage": { try Staging.open($0) },
    "media.compare": { Comparing.open($0) }, "files.print": { try printFile($0) },
    "media.onNow": { try nowPlaying.add($0) },
    "audio.allowMic": { allowMic($0) }, "audio.levels": { try measureSound($0) }, "audio.record": { try Recorder.open($0) },
    "audio.onDevices": { DeviceWatch.open($0) }, "audio.mixer": { AppMixer.open($0) },
    "speech.dictate": { Talk.open($0) },
    "speech.say": { try speak($0) }, "speech.listen": { try listenTo($0) },
    "speech.languages": { spokenLanguages($0) }, "speech.ready": { hearingReady($0) }, "speech.fetch": { fetchLanguage($0) },
    "language.translate": { try translateLines($0) },
    "overlay.captions": { try Captions.open($0) }, "overlay.prompter": { Prompt.open($0) }, "overlay.picture": { try PictureWindow.open($0) },
    "calendar.onChanged": { try calendarChanges.add($0) }, "reminders.onChanged": { try reminderChanges.add($0) },
    "system.stats": { try Gauge.listen($0) }, "net.onCheck": { try reachChanges.add($0) }, "net.onUsage": { try trafficChanges.add($0) },
]

let line = OperationQueue()
(line.maxConcurrentOperationCount, line.qualityOfService) = (8, .userInitiated)

func take(_ message: [String: Any]) {
    if message["ping"] != nil { return tell(["pong": true]) }
    if let id = message["cancel"] as? Int { jobs.removeValue(forKey: id)?.stop(); return }
    if let id = message["tell"] as? Int { jobs[id]?.onTell?(message["data"] as? [String: Any] ?? [:]); return }
    guard let id = message["id"] as? Int, let name = message["do"] as? String else { return }
    let job = Job(id, message)
    jobs[id] = job
    if let open = stays[name] {
        do { try open(job) } catch { return job.fail(codeOf(error)) }
        // 崩了重开的，照最后说过的设置来
        if let now = job.data["now"] as? [String: Any] { job.onTell?(now) }
        return
    }
    // 大活另开一个自己去做，见 `Apart.swift`
    let heavy = apartJobs[name]
    guard let work = once[name] ?? heavy.map({ _ in { try apart($0, name) } }) else { return job.fail("unsupported:") }
    (heavy?.lane ?? line).addOperation {
        let done: [String: Any] = autoreleasepool {
            if job.stopped { return ["id": id, "failed": "failed:stopped"] }
            do { return ["id": id, "done": try work(job) ?? NSNull()] } catch { return ["id": id, "failed": codeOf(error)] }
        }
        tell(done)
        DispatchQueue.main.async { jobs[id] = nil }
    }
}
if CommandLine.arguments.dropFirst().first == "apart" { workApart() }
listen(take, end: { jobs.values.forEach { $0.stop() } })
stay()
