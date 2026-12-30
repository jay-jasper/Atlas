import AppKit
import CoreAudio
import EventKit
import IOKit.ps
import UniformTypeIdentifiers

func real(_ path: String) -> URL { URL(fileURLWithPath: (path as NSString).expandingTildeInPath) }
/// `.zip, 截屏`：扩展名或者名字里的字，有一个对上就算。
func matches(_ name: String, _ match: String) -> Bool {
    let parts = match.split(whereSeparator: { ",，、".contains($0) }).map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
    let lower = name.lowercased()
    return parts.isEmpty || parts.contains { $0.hasPrefix(".") ? lower.hasSuffix($0) : lower.contains($0) }
}
/// 还没下载完的、藏起来的不算。
func whole(_ name: String) -> Bool { !name.hasPrefix(".") && !["download", "crdownload", "part", "partial", "tmp", "aria2", "opdownload"].contains((name as NSString).pathExtension.lowercased()) }

// MARK: 就……

func sorted(_ url: URL) -> String {
    let type = UTType(filenameExtension: url.pathExtension) ?? .data
    let kinds: [(UTType, String, String)] = [(.image, "图片", "Images"), (.movie, "视频", "Videos"), (.audio, "音频", "Audio"), (.archive, "压缩包", "Archives"), (.diskImage, "安装包", "Installers"), (.pdf, "文档", "Documents"), (.presentation, "文档", "Documents"), (.spreadsheet, "文档", "Documents"), (.sourceCode, "代码", "Code"), (.text, "文档", "Documents"), (.application, "应用", "Apps")]
    if ["pkg", "dmg", "xip"].contains(url.pathExtension.lowercased()) { return say("安装包", "Installers") }
    if ["doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key", "epub"].contains(url.pathExtension.lowercased()) { return say("文档", "Documents") }
    return kinds.first { type.conforms(to: $0.0) }.map { say($0.1, $0.2) } ?? say("其他", "Other")
}
func place(_ file: URL, in folder: URL, dry: Bool) throws -> String {
    let to = fresh(folder.appendingPathComponent(file.lastPathComponent))
    if !dry {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.moveItem(at: file, to: to)
    }
    return say("\(file.lastPathComponent) 放进“\(folder.lastPathComponent)”", "\(file.lastPathComponent) into \(folder.lastPathComponent)")
}
/// 做一件事，返回做了什么；`dry` 只说会做什么。
func act(_ one: [String: Any], _ given: [String: Any], dry: Bool) throws -> String {
    let text = one["text"] as? String ?? ""
    let file = { () throws -> URL in
        guard let path = given["file"] as? String, FileManager.default.fileExists(atPath: path) else { throw Problem("文件已经不在了", "The file is gone") }
        return URL(fileURLWithPath: path)
    }
    let app = { () -> String in one["app"] as? String == "{app}" ? given["app"] as? String ?? "" : one["app"] as? String ?? "" }
    let running = { () -> [NSRunningApplication] in NSRunningApplication.runningApplications(withBundleIdentifier: app()).filter { $0.activationPolicy == .regular } }
    let title = { () -> String in NSWorkspace.shared.urlForApplication(withBundleIdentifier: app()).map(appTitle) ?? app() }
    switch one["kind"] as? String {
    case "open":
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app()) else { throw Problem("没装 \(app())", "\(app()) isn’t installed") }
        if !dry { try must("/usr/bin/open", [url.path]) }
        return say("打开 \(title())", "Open \(title())")
    case "quit":
        let all = running()
        if all.isEmpty { return say("\(title()) 没开着", "\(title()) isn’t running") }
        // 客气地退出：没保存的它会自己问
        if !dry { all.forEach { $0.terminate() } }
        return say("退出 \(title())", "Quit \(title())")
    case "hide":
        if !dry { running().forEach { $0.hide() } }
        return say("隐藏 \(title())", "Hide \(title())")
    case "url":
        // 填进网址里的先编码，填不出别的东西来
        let fill = { (name: String) in (given[name] as? String ?? "").addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "" }
        let target = text.replacingOccurrences(of: "{text}", with: fill("text")).replacingOccurrences(of: "{file}", with: given["file"] as? String ?? "")
        let url = target.contains("://") || target.hasPrefix("mailto:") ? target : target.hasPrefix("/") || target.hasPrefix("~") ? real(target).path : "https://\(target)"
        if !dry { try must("/usr/bin/open", [url]) }
        return say("打开 \(url)", "Open \(url)")
    case "shortcut":
        let have = try must("/usr/bin/shortcuts", ["list"]).split(separator: "\n").map(String.init)
        guard have.contains(text) else { throw Problem("没有叫“\(text)”的快捷指令", "There’s no shortcut named “\(text)”") }
        if !dry { try must("/usr/bin/shortcuts", ["run", text] + ((given["file"] as? String).map { ["-i", $0] } ?? [])) }
        return say("运行快捷指令“\(text)”", "Run the shortcut “\(text)”")
    case "script":
        if dry { return say("运行脚本，共 \(text.split(separator: "\n").count) 行", "Run a script of \(text.split(separator: "\n").count) lines") }
        // 触发带来的内容走环境变量，不拼进脚本里
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/zsh")
        process.arguments = ["-c", text]
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        process.environment = ProcessInfo.processInfo.environment.merging(["ATLAS_FILE": given["file"] as? String ?? "", "ATLAS_APP": given["app"] as? String ?? "", "ATLAS_TEXT": given["text"] as? String ?? "", "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"]) { $1 }
        let pipe = Pipe()
        (process.standardOutput, process.standardError, process.standardInput) = (pipe, pipe, FileHandle.nullDevice)
        try process.run()
        let said = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        process.waitUntilExit()
        let last = said.split(separator: "\n").last.map(String.init) ?? ""
        guard process.terminationStatus == 0 else { throw Problem(last.isEmpty ? say("脚本出错（\(process.terminationStatus)）", "The script failed (\(process.terminationStatus))") : last) }
        return last.isEmpty ? say("脚本做完了", "Script finished") : String(last.prefix(200))
    case "move": return try place(try file(), in: real(text), dry: dry)
    case "sort":
        let one = try file()
        var folder: ObjCBool = false
        FileManager.default.fileExists(atPath: one.path, isDirectory: &folder)
        if folder.boolValue, one.pathExtension != "app" { return say("\(one.lastPathComponent) 是文件夹，不动", "\(one.lastPathComponent) is a folder. Left alone") }
        return try place(one, in: one.deletingLastPathComponent().appendingPathComponent(sorted(one)), dry: dry)
    case "unzip":
        let one = try file()
        guard one.pathExtension.lowercased() == "zip" else { throw Problem("只会解 ZIP", "Only ZIP archives can be unpacked") }
        let to = fresh(one.deletingPathExtension())
        if !dry {
            // 先放到旁边的临时文件夹，解完整了才换成正式的名字
            let half = temporary(beside: one)
            defer { clean() }
            try must("/usr/bin/ditto", ["-x", "-k", "--sequesterRsrc", one.path, half.path])
            _ = try keep(half, as: to)
        }
        return say("解开到“\(to.lastPathComponent)”", "Unpacked to \(to.lastPathComponent)")
    case "copy":
        let board = NSPasteboard.general
        if !dry { board.clearContents(); board.setString(text, forType: .string); board.setString("", forType: mine) }
        return say("去掉了追踪参数", "Tracking removed")
    default: throw Problem("不认识这件事", "Unknown action")
    }
}
/// 自己写进剪贴板的，不再触发自己。
let mine = NSPasteboard.PasteboardType("com.atlas.automation")

// MARK: 当……

/// 现在的情形，给“只在……才做”用。读不到的写成空的，不猜。
func situation() -> [String: Any] {
    let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue()
    let source = info.flatMap { IOPSGetProvidingPowerSourceType($0)?.takeUnretainedValue() as String? }
    let screens = NSScreen.screens.compactMap { screen -> [String: Any]? in
        guard let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID, let uuid = CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue(), let key = CFUUIDCreateString(nil, uuid) as String? else { return nil }
        return ["id": key, "name": screen.localizedName, "inside": CGDisplayIsBuiltin(id) != 0]
    }
    let running = NSWorkspace.shared.runningApplications.compactMap(\.bundleIdentifier)
    return ["plugged": source.map { $0 != kIOPSBatteryPowerValue } as Any? ?? NSNull(), "displays": screens.isEmpty ? NSNull() : screens, "front": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? NSNull(), "running": running.isEmpty ? NSNull() : running, "network": network() ?? NSNull()]
}
/// `only` 是有附加条件：触发时把情形一起带上，对不对得上由工具判断。
struct Rule { let id: String, when: [String: Any], only: Bool; var kind: String { when["kind"] as? String ?? "" } }
final class Engine {
    var rules: [Rule] = [] { didSet { restart() } }
    private var watch: Watch?
    private var timers: [Timer] = []
    private var folders: [String: Folder] = [:]
    private var (count, plugged, displays, net): (Int, Bool, Int, String?) = (NSPasteboard.general.changeCount, true, 0, nil)
    private var sounds = Set<String>()
    private var lastMinute = -1
    private var low = Set<String>()
    private var idle = Set<String>()
    private var woke = Date.distantPast
    /// 每个应用上次在前面是什么时候。
    private var used: [String: Date] = [:]
    private func fire(_ kind: String, _ given: [String: Any] = [:], _ wanted: (([String: Any]) -> Bool)? = nil) {
        for rule in rules where rule.kind == kind && (wanted?(rule.when) ?? true) { go(rule, given) }
    }
    private func go(_ rule: Rule, _ given: [String: Any] = [:]) {
        var message: [String: Any] = ["fire": rule.id, "with": given]
        if rule.only { message["now"] = situation() }
        tell(message)
    }
    private var meetings: Meetings?
    /// 用户刚存好日历规则，可以问要不要让读日历了。
    func askCalendar() { meetings?.ask() }
    private func has(_ kinds: String...) -> Bool { rules.contains { kinds.contains($0.kind) } }
    private func start() {
        (plugged, displays, net, sounds) = (power().plugged, externalDisplays(), network(), names())
        front.app.flatMap(\.bundleIdentifier).map { used[$0] = Date() }
        watch = Watch { [weak self] what, app in self?.changed(what, app) }
        Property(audioSystem, kAudioHardwarePropertyDevices).watch { [weak self] in DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self?.soundsChanged() } }
    }
    private func names() -> Set<String> {
        Set(Property(audioSystem, kAudioHardwarePropertyDevices).list(AudioObjectID(0)).filter { !Property($0, kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput).list(AudioObjectID(0)).isEmpty }.compactMap { Property($0, kAudioObjectPropertyName).text }.filter { $0 != "Atlas" })
    }
    private func soundsChanged() {
        let now = names()
        for name in now.subtracting(sounds) { fire("sound", ["name": name]) { let d = $0["device"] as? String ?? ""; return d.isEmpty || name.localizedCaseInsensitiveContains(d) } }
        sounds = now
    }
    private func changed(_ what: String, _ app: NSRunningApplication?) {
        let given: [String: Any] = ["app": app?.bundleIdentifier ?? "", "name": app?.localizedName ?? ""]
        let its = { (when: [String: Any]) in (when["apps"] as? [String] ?? []).contains(app?.bundleIdentifier ?? "?") }
        switch what {
        case "launch", "quit": fire(what, given, its)
        case "front":
            if let id = app?.bundleIdentifier { used[id] = Date() }
            fire(what, given, its)
        case "display":
            let now = externalDisplays()
            if now != displays { let on = now > displays; displays = now; fire("display") { ($0["on"] as? Bool ?? true) == on } }
        case "power":
            let now = power()
            if now.plugged != plugged { plugged = now.plugged; fire("power") { ($0["on"] as? Bool ?? true) == now.plugged } }
            for rule in rules where rule.kind == "battery" {
                let line = rule.when["percent"] as? Int ?? 20
                guard let percent = now.percent else { continue }
                if now.plugged || percent > line + 3 { low.remove(rule.id) } else if percent < line, low.insert(rule.id).inserted { go(rule) }
            }
        case "network":
            DispatchQueue.global().async { let now = network(); DispatchQueue.main.async { [self] in if now != net { net = now; if let now { fire("network") { $0["network"] as? String == now } } } } }
        case "wake", "unlock":
            // 唤醒和解锁常常连着来，锁着的时候等解锁，只算一次
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [self] in if !screenLocked, Date().timeIntervalSince(woke) > 20 { woke = Date(); fire("wake") } }
        default: break
        }
    }
    private func every(_ seconds: Double, _ job: @escaping () -> Void) { timers.append(Timer.scheduledTimer(withTimeInterval: seconds, repeats: true) { _ in job() }) }
    private func restart() {
        if watch == nil, !rules.isEmpty { start() }
        timers.forEach { $0.invalidate() }
        timers = []
        low = []
        idle = []
        changed("power", nil)
        if has("time") { every(10) { [self] in
            let now = Date()
            let parts = Calendar.current.dateComponents([.hour, .minute], from: now)
            let at = parts.hour! * 60 + parts.minute!
            guard at != lastMinute else { return }
            lastMinute = at
            fire("time") { minute($0["at"] as? String ?? "") == at && fits($0["days"] as? String ?? "all", now) }
        } }
        if has("clipboard") { count = NSPasteboard.general.changeCount; every(0.7) { [self] in
            let board = NSPasteboard.general
            guard board.changeCount != count else { return }
            count = board.changeCount
            let types = board.types ?? []
            // 密码软件标了保密的不看
            guard !types.contains(mine), !types.contains(where: { $0.rawValue.contains("ConcealedType") || $0.rawValue.contains("TransientType") }), let text = board.string(forType: .string), text.utf8.count < 100_000 else { return }
            fire("clipboard", ["text": text]) { matches(text, $0["match"] as? String ?? "") }
        } }
        if has("idle") { every(5) { [self] in
            let quiet = idleSeconds()
            for rule in rules where rule.kind == "idle" {
                if quiet < 10 { idle.remove(rule.id) } else if quiet >= Double(rule.when["minutes"] as? Int ?? 10) * 60, idle.insert(rule.id).inserted { go(rule) }
            }
        } }
        if has("unused") { every(30) { [self] in
            guard idleSeconds() < 60, !screenLocked else { used = used.mapValues { $0.addingTimeInterval(30) }; return }
            let noisy = Set(soundings().filter { $0.out || $0.into }.compactMap { owner(of: $0)?.bundleIdentifier })
            for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
                guard let id = app.bundleIdentifier, id != "com.apple.finder" else { continue }
                if app.isActive || noisy.contains(id) || used[id] == nil { used[id] = Date(); continue }
                for rule in rules where rule.kind == "unused" && !(rule.when["apps"] as? [String] ?? []).contains(id) && Date().timeIntervalSince(used[id]!) >= Double(rule.when["minutes"] as? Int ?? 30) * 60 {
                    go(rule, ["app": id, "name": app.localizedName ?? id])
                    used[id] = Date()
                }
            }
        } }
        if !has("event") { meetings?.stop(); meetings = nil } else if meetings == nil { meetings = Meetings { [weak self] last, now in
            guard let self, let meetings else { return }
            for rule in rules where rule.kind == "event" { for one in meetings.due(rule.when, last, now) { go(rule, ["name": one.title, "text": one.title]) } }
        } }
        let wanted = Set(rules.filter { $0.kind == "folder" }.compactMap { $0.when["folder"] as? String })
        for (path, one) in folders where !wanted.contains(path) { one.stop(); folders[path] = nil }
        for path in wanted where folders[path] == nil {
            folders[path] = Folder(real(path)) { [weak self] file in
                self?.fire("folder", ["file": file.path, "name": file.lastPathComponent]) { $0["folder"] as? String == path && matches(file.lastPathComponent, $0["match"] as? String ?? "") }
            }
            if folders[path] == nil { tell(["problem": say("看不了文件夹 \(path)", "Can’t watch the folder \(path)")]) }
        }
    }
}
/// 看着一个文件夹，来了新文件、写完整了就说。
final class Folder {
    private let url: URL
    private let source: DispatchSourceFileSystemObject
    private var known: Set<String>
    private var sizes: [String: Int] = [:]
    private var timer: Timer?
    private let came: (URL) -> Void
    init?(_ url: URL, _ came: @escaping (URL) -> Void) {
        let handle = open(url.path, O_EVTONLY)
        guard handle >= 0, let now = try? FileManager.default.contentsOfDirectory(atPath: url.path) else { if handle >= 0 { close(handle) }; return nil }
        (self.url, self.came, known) = (url, came, Set(now))
        source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: handle, eventMask: .write, queue: .main)
        source.setEventHandler { [weak self] in self?.look() }
        source.setCancelHandler { close(handle) }
        source.resume()
    }
    private func look() {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: url.path) else { return }
        let now = Set(names)
        known.formIntersection(now)
        for name in now.subtracting(known) where whole(name) {
            // 一秒半里大小没变，就算写完了
            let size = try? FileManager.default.attributesOfItem(atPath: url.appendingPathComponent(name).path)[.size] as? Int
            if let size, sizes[name] == size { known.insert(name); sizes[name] = nil; came(url.appendingPathComponent(name)) } else { sizes[name] = size ?? -1 }
        }
        sizes = sizes.filter { now.contains($0.key) }
        timer?.invalidate()
        if !sizes.isEmpty { timer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: false) { [weak self] _ in self?.look() } }
    }
    func stop() { timer?.invalidate(); source.cancel() }
}
if CommandLine.arguments.dropFirst().first == "stay" {
    let engine = Engine()
    listen { d in if let all = d["rules"] as? [[String: Any]] { engine.rules = all.map { Rule(id: $0["id"] as? String ?? "", when: $0["when"] as? [String: Any] ?? [:], only: $0["only"] as? Bool ?? false) } }
        if d["ask"] != nil { engine.askCalendar() }
    }
    stay()
}
once([
    "apps": { _ in appList() },
    "network": { _ in network() ?? "" },
    "state": { _ in situation() },
    // 还没问过的不用去系统设置，问句已经弹了
    "privacy": { _ in EKEventStore.authorizationStatus(for: .event) == .notDetermined ? "" : try must("/usr/bin/open", ["x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Calendars"]) },
    "shortcuts": { _ in try must("/usr/bin/shortcuts", ["list"]).split(separator: "\n").map(String.init) },
    // {then, with, dry}
    "act": { _ in
        guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: Any], let one = d["then"] as? [String: Any] else { throw Problem("input") }
        return try act(one, d["with"] as? [String: Any] ?? [:], dry: d["dry"] as? Bool ?? false)
    },
    // 文件夹里现有的，手动运行时用
    "files": { args in
        let folder = real(args[0])
        return try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { whole($0) && matches($0, args[1]) }.sorted().map { folder.appendingPathComponent($0).path }
    },
    "check": { _ in
        var out: [String: Any] = [:]
        out["match"] = [matches("a.ZIP", ".zip, 截屏"), matches("截屏 1.png", ".zip, 截屏"), !matches("b.png", ".zip"), matches("x", ""), !whole("a.crdownload"), !whole(".DS_Store")]
        let day = ISO8601DateFormatter()
        let zone = TimeZone.current.secondsFromGMT()
        let at = { (s: String) in day.date(from: s + "Z")!.addingTimeInterval(-Double(zone)) }
        // 2026-12-25 是周五
        out["time"] = [fits("work", from: "09:00", to: "18:00", at("2026-12-25T09:00:00")), !fits("work", from: "09:00", to: "18:00", at("2026-12-26T10:00:00")), fits("work", from: "22:00", to: "06:00", at("2026-12-26T05:00:00")), !fits("work", from: "22:00", to: "06:00", at("2026-12-27T05:00:00")), minute("24:00") == nil]
        out["sort"] = ["a.png", "b.mp4", "c.dmg", "d.zip", "e.docx", "f.swift", "g.xyz"].map { sorted(URL(fileURLWithPath: "/\($0)")) }
        out["now"] = ["displays": externalDisplays(), "plugged": power().plugged, "idle": idleSeconds() >= 0, "network": network() != nil] as [String: Any]
        out["meetings"] = rehearseMeetings()
        return out
    },
])
