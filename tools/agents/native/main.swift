import AppKit
import IOKit.ps
import IOKit.pwr_mgt

let events = dataFolder.appendingPathComponent("events")
let hook = dataFolder.appendingPathComponent("hook.sh")
/// 跟着环境变量走，测试时能换成假的家目录。
let home = ProcessInfo.processInfo.environment["HOME"] ?? NSHomeDirectory()
let configs = ["claude": home + "/.claude/settings.json", "codex": home + "/.codex/hooks.json"]

struct Session {
    let id: String
    let note: Note
    let state: String
    let at: Date
    let pid: Int32
    /// 只知道还开着，不知道是哪个进程。
    var lost = false
}
/// 钩子是会话的 shell 叫起来的，往上找到真正的那个进程。
func real(_ pid: Int32, _ who: String) -> Int32 {
    var at = pid
    for _ in 0..<6 where at > 1 {
        guard info(at) != nil else { return 0 }
        // 有自己终端、名字对得上的那个
        if name(at).contains(who) || path(at).contains(who) || name(at) == "node" { return at }
        at = parent(at)
    }
    return info(pid) == nil ? 0 : pid
}
func read() -> [Session] {
    var shared: [(pid: Int32, folder: String)]?
    return ((try? FileManager.default.contentsOfDirectory(atPath: events.path)) ?? []).filter { !$0.hasPrefix(".") }.compactMap { id in
        let file = events.appendingPathComponent(id)
        guard let text = try? String(contentsOf: file, encoding: .utf8), let at = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date, let note = Note(text) else { return nil }
        let now = state(note.event, note.kind)
        var (pid, lost) = (real(note.pid, note.who), false)
        if note.who == "codex", pid != 0, tty(pid) == nil, app(over: pid) == nil {
            shared = shared ?? codexes()
            switch match(note.folder, shared!) {
            case let .one(found): pid = found
            // 终端里一个 codex 都没有了，会话肯定也没了；还有就不敢说
            case .many, .none: (pid, lost) = (shared!.isEmpty ? 0 : pid, true)
            }
        }
        // 会话结束了，或者进程没了
        if now == "gone" || pid == 0 { try? FileManager.default.removeItem(at: file); return nil }
        let busy = note.who == "claude" && ["waiting", "working"].contains(now) && running(children(pid), since: at, now: Date())
        return Session(id: id, note: note, state: settle(now, quiet: Date().timeIntervalSince(at), busy: busy), at: at, pid: pid, lost: lost)
    }
}
/// 装的是哪一版：只看安装的位置和它的 package.json，不运行它，不读它的设置。装了几份就取最旧的。
func installed(_ who: String) -> String? {
    let files = FileManager.default
    var places = ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "\(home)/.claude/local", "\(home)/.bun/bin", "\(home)/.npm-global/bin", "\(home)/Library/pnpm", "\(home)/.volta/bin"]
    for root in ["\(home)/.nvm/versions/node", "\(home)/.local/share/mise/installs/node", "\(home)/.local/share/fnm/node-versions"] {
        places += ((try? files.contentsOfDirectory(atPath: root)) ?? []).flatMap { ["\(root)/\($0)/bin", "\(root)/\($0)/installation/bin"] }
    }
    let found = places.map { "\($0)/\(who)" }.filter(files.fileExists)
    let versions = found.map { place -> String? in
        var at = URL(fileURLWithPath: place).resolvingSymlinksInPath()
        let end = at.path
        for _ in 0..<4 {
            at.deleteLastPathComponent()
            guard let data = try? Data(contentsOf: at.appendingPathComponent("package.json")), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any], (all["name"] as? String)?.contains(who) == true else { continue }
            return all["version"] as? String
        }
        // 位置里 node 自己的版本号不算
        return end.contains("node") ? nil : version(in: end)
    }
    // 有一份看不出来，就当都不知道
    return versions.contains(nil) ? nil : versions.compactMap { $0 }.min(by: older)
}

switch CommandLine.arguments.dropFirst().first {
case "read":
    // 没有文件是空的；读不了要说，不能当成空的
    let who = CommandLine.arguments[2], file = configs[who]!
    let there = FileManager.default.fileExists(atPath: file)
    do {
        tell(["text": there ? try String(contentsOfFile: file, encoding: .utf8) : "", "home": FileManager.default.fileExists(atPath: (file as NSString).deletingLastPathComponent), "hook": hook.path, "version": installed(who) ?? ""])
        exit(0)
    } catch { give(up: explain(error)) }
case "write":
    // {was, now}：写之前再对一遍，这中间别人改过就不写
    do {
        let file = URL(fileURLWithPath: configs[CommandLine.arguments[2]]!).resolvingSymlinksInPath()
        guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: String], let was = d["was"], let now = d["now"] else { throw Problem("没有给内容", "Nothing to write") }
        let have = FileManager.default.fileExists(atPath: file.path)
        guard have ? try String(contentsOf: file, encoding: .utf8) == was : was.isEmpty else { throw Problem("设置文件刚刚被改过，再试一次", "The settings file just changed. Try again") }
        try FileManager.default.createDirectory(at: events, withIntermediateDirectories: true)
        try Data(body.utf8).write(to: hook)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: hook.path)
        if have { try? FileManager.default.removeItem(at: dataFolder.appendingPathComponent("\(CommandLine.arguments[2]).json.bak")); try FileManager.default.copyItem(at: file, to: dataFolder.appendingPathComponent("\(CommandLine.arguments[2]).json.bak")) }
        let mode = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.posixPermissions]
        try Data(now.utf8).write(to: file, options: .atomic)
        if let mode { try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: file.path) }
        tell(true)
        exit(0)
    } catch { give(up: explain(error)) }
case "jump":
    do {
        guard let one = read().first(where: { $0.id == CommandLine.arguments[2] }) else { throw Problem("这个会话已经结束了", "That session has ended") }
        let said = try jump(one)
        usleep(200_000)
        tell(["said": said])
        exit(0)
    } catch { give(up: explain(error)) }
case "script": print(body); exit(0)
case "check":
    let wrong = check()
    tell(wrong)
    exit(wrong.isEmpty ? 0 : 1)
default: break
}

try? FileManager.default.createDirectory(at: events, withIntermediateDirectories: true)
// 工具更新了，已经连着的也用新的脚本。这是我们自己的文件，不是用户的设置
if let old = try? String(contentsOf: hook, encoding: .utf8), old != body {
    try? Data(body.utf8).write(to: hook, options: .atomic)
    try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: hook.path)
}

/// 用电池时还剩百分之几；插着电是空的。
func battery() -> Int? {
    guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(), IOPSGetProvidingPowerSourceType(info)?.takeUnretainedValue() as String? == kIOPSBatteryPowerValue,
          let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] else { return nil }
    return list.compactMap { (IOPSGetPowerSourceDescription(info, $0)?.takeUnretainedValue() as? [String: Any])?[kIOPSCurrentCapacityKey] as? Int }.first
}
/// 程序没了，系统会自己把请求撤掉，所以不会忘了放开。
final class Awake {
    var wanted = false
    private var id: IOPMAssertionID?
    var on: Bool { id != nil }
    func update(_ states: [String]) {
        let keep = hold(wanted, states, battery: wanted ? battery() : nil)
        if keep, id == nil {
            var new = IOPMAssertionID(0)
            if IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleSystemSleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Atlas: AI is working" as CFString, &new) == kIOReturnSuccess { id = new }
        } else if !keep, let old = id { IOPMAssertionRelease(old); id = nil }
    }
}
let awake = Awake()
var last = Data()
/// 停下来的那一刻，用户是不是正看着。只在停下时和换应用时问，不一直问。
var seen: [String: (at: Date, how: String)] = [:]
func look(again: Bool = false) {
    let all = read().sorted { $0.at > $1.at }
    seen = seen.filter { id, _ in all.contains { $0.id == id } }
    for one in all where ["waiting", "done", "failed"].contains(one.state) && (again || seen[one.id]?.at != one.at) { seen[one.id] = (one.at, watching(one)) }
    awake.update(all.map(\.state))
    let list = all.map { ["id": $0.id, "who": $0.note.who, "state": $0.state, "folder": $0.note.folder, "at": ($0.at.timeIntervalSince1970 * 1000).rounded(), "front": seen[$0.id]?.how ?? ""] as [String: Any] }
    let message: [String: Any] = ["sessions": list, "awake": awake.on]
    guard let now = try? JSONSerialization.data(withJSONObject: message, options: .sortedKeys), now != last else { return }
    last = now
    tell(message)
}
let fd = open(events.path, O_EVTONLY)
let watch = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: .write, queue: .main)
watch.setEventHandler { look() }
watch.resume()
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in look() }
front.changed.append { look(again: true) }
look()
listen { message in
    if let on = message["awake"] as? Bool { awake.wanted = on; look() }
}
stay()
