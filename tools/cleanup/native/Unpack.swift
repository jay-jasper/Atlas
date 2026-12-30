// 拆开“系统数据”：认得出的一项项量，剩下的大文件夹兜底。只看大小和时间，不读内容，不动任何东西。
import AppKit

/// 多大才单独列一行。
var big: Int64 = 500_000_000
/// 问系统的两件事，自检时换成编好的回答。
var volumesAnswer: () -> Data? = { (try? run("/usr/sbin/diskutil", ["apfs", "list", "-plist"])).map { Data($0.out.utf8) } }
var snapshotsAnswer: () -> String? = { (try? run("/usr/bin/tmutil", ["listlocalsnapshots", "/"])).flatMap { $0.code == 0 ? $0.out : nil } }
/// `/System/Volumes/Data` 是哪个卷。
var dataVolume: () -> String = {
    var s = statfs()
    guard statfs("/System/Volumes/Data", &s) == 0 else { return "" }
    return withUnsafeBytes(of: s.f_mntfromname) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }.replacingOccurrences(of: "/dev/", with: "")
}

/// 一项结果。没有 `size` 就是量不到，`why` 写原因。
func story(_ spot: Spot, _ weight: Weight?, paths: [String], why: String? = nil) -> [String: Any] {
    var one: [String: Any] = ["id": spot.id, "kind": spot.kind.rawValue, "level": spot.level.rawValue, "name": spot.name, "what": spot.what, "how": spot.how, "paths": paths]
    if let weight {
        one["size"] = weight.size
        (one["own"], one["shut"]) = (weight.own, weight.shut)
        if weight.touched > 0 { one["touched"] = weight.touched * 1000 }
        if weight.shut > 0 { one["more"] = true }
        one["parts"] = weight.parts.filter { $0.value > 1_000_000 }.sorted { $0.value > $1.value }.prefix(5).map { ["path": $0.key, "size": $0.value] as [String: Any] }
    }
    if let why { one["why"] = why }
    if let command = spot.command { one["command"] = command }
    if let clean = spot.clean { one["clean"] = clean }
    return one
}
private let noAccess = say("没有“完全磁盘访问权限”，看不到", "Not visible without Full Disk Access")
private let onlySystem = say("只有系统自己能看", "Only macOS itself can see this")

/// 系统单独放的几个卷，普通程序进不去，但系统肯说有多大。
func volumes() -> [[String: Any]] {
    guard let data = volumesAnswer(), let all = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] else { return [] }
    let mine = dataVolume()
    let volumes = (all["Containers"] as? [[String: Any]] ?? []).map { $0["Volumes"] as? [[String: Any]] ?? [] }.first { $0.contains { $0["DeviceIdentifier"] as? String == mine } } ?? []
    let known: [(String, String, String, String)] = [
        ("VM", say("内存不够时借用的空间", "Space borrowed when memory runs out"), say("开着的东西越多越大", "Grows with how much you have open"), say("退出占内存的应用，或者重新启动", "Quit apps that use a lot of memory, or restart")),
        ("Preboot", say("开机要用的文件", "Startup files"), say("系统启动和登录前用的", "Used while starting up, before you log in"), say("没有它开不了机", "Your Mac can’t start without them")),
        ("Recovery", say("恢复系统用的工具", "Recovery tools"), say("系统坏了靠它重装", "Used to reinstall macOS if something breaks"), say("留着救急", "Keep it for emergencies")),
        ("Update", say("系统更新留下的文件", "System update files"), say("下载好等着装的，或者刚装完还没收走的", "Waiting to install, or not cleared yet after installing"), say("装完更新，系统会收走", "macOS clears them once the update is done")),
    ]
    return known.compactMap { role, name, what, how in
        guard let one = volumes.first(where: { ($0["Roles"] as? [String])?.contains(role) == true }), let size = (one["CapacityInUse"] as? NSNumber)?.int64Value else { return nil }
        return story(Spot(id: "volume." + role, kind: .system, level: .keep, name: name, what: what, how: how, paths: []), Weight(size: size, own: size), paths: [])
    }
}
func snapshots() -> [String: Any]? {
    guard let text = snapshotsAnswer() else { return nil }
    let count = text.split(separator: "\n").filter { $0.contains("com.apple.") }.count
    guard count > 0 else { return nil }
    return story(Spot(id: "snapshots", kind: .system, level: .keep, name: say("本机快照 \(count) 个", "\(count) local snapshots"), what: say("时间机器和系统更新前拍下的，用来退回去", "Taken by Time Machine and before updates, so you can go back"), how: say("空间不够时系统会自己删。想现在就看，命令只列出来，不删", "macOS deletes them when space runs low. The command only lists them"), paths: [], command: "tmutil listlocalsnapshots /"), nil, paths: [], why: say("系统不说占了多大", "macOS doesn’t say how much they take"))
}

/// 装着的应用，用来认文件夹是谁的。
struct Owners {
    private var ids: [String: String] = [:]
    private var titles: [String: String] = [:]
    init() {
        for folder in ["/Applications", "/Applications/Utilities", "~/Applications"].map(place) {
            for name in names(in: folder) {
                let paths = name.hasSuffix(".app") ? ["\(folder)/\(name)"] : names(in: "\(folder)/\(name)").filter { $0.hasSuffix(".app") }.map { "\(folder)/\(name)/\($0)" }
                for path in paths {
                    guard let info = NSDictionary(contentsOfFile: path + "/Contents/Info.plist") else { continue }
                    let title = root.isEmpty ? FileManager.default.displayName(atPath: path).replacingOccurrences(of: ".app", with: "") : ((path as NSString).lastPathComponent as NSString).deletingPathExtension
                    if let id = info["CFBundleIdentifier"] as? String { ids[id.lowercased()] = title }
                    for name in [title, ((path as NSString).lastPathComponent as NSString).deletingPathExtension, info["CFBundleName"] as? String ?? ""] where name.count > 2 { titles[name.lowercased()] = title }
                }
            }
        }
    }
    /// 名字对不上这些应用，但看得出是谁的。
    private static let makers = ["google": "Google Chrome", "bravesoftware": "Brave", "firefox": "Firefox", "mozilla": "Firefox", "microsoft edge": "Microsoft Edge", "code": "VS Code", "microsoft": "Microsoft", "adobe": "Adobe", "arc": "Arc"]
    func of(_ folder: String) -> String? {
        var low = folder.lowercased()
        if low.hasPrefix(".") { low.removeFirst() }
        if let title = ids[low] ?? titles[low] ?? Self.makers[low] { return title }
        // 共用的文件夹前面带着开发者编号或 group.，扩展的后面多一截
        for (id, title) in ids where low.hasPrefix(id + ".") || low.hasSuffix("." + id) || low.contains("." + id + ".") { return title }
        return low.hasPrefix("com.apple.") || low.contains(".com.apple.") ? "macOS" : nil
    }
}

/// 兜底要翻的地方：里面每个文件夹各算各的。
func sweep() -> [String] {
    let library = home + "/Library"
    let inside = { (folder: String, off: Set<String>) in names(in: folder).filter { !off.contains($0) }.map { "\(folder)/\($0)" } }
    // iCloud 和网盘的文件不算系统数据，去翻还会弹窗、会开始下载
    var out = inside(library, ["Application Support", "Containers", "Group Containers", "Mobile Documents", "CloudStorage", "Calendars", "Reminders", "Daemon Containers"])
    out += inside(library + "/Application Support", ["AddressBook"])
    if fullAccess { for folder in ["Containers", "Group Containers"] { out += inside("\(library)/\(folder)", []) } }
    // 主目录里只看藏起来的，摆在明面上的是用户自己的
    out += names(in: home).filter { $0.hasPrefix(".") && ![".Trash", ".cache", ".config", ".local", ".DS_Store"].contains($0) }.map { "\(home)/\($0)" }
    for folder in [".cache", ".config", ".local/share", ".local/state"] { out += inside("\(home)/\(folder)", []) }
    out += inside(root + "/Library", ["Application Support"]) + inside(root + "/Library/Application Support", []) + inside(root + "/opt", []) + inside(root + "/usr/local", []) + inside(root + "/Users/Shared", [])
    return out
}

/// 单子上有哪些地方。单子改了，“其他应用的缓存”这种剩下的项就不是同一回事，和以前的不能比。
let edition: String = {
    let all = spots.map { $0.id + $0.paths.joined() }.joined()
    return String(all.utf8.reduce(UInt64(14_695_981_039_346_656_037)) { ($0 ^ UInt64($1)) &* 1_099_511_628_211 }, radix: 36)
}()
/// 量一项说一项。`give` 哪个线程都会叫。没单独列出来的也说一声多大、哪些没量到，和以前比时要用。
func scan(_ give: @escaping ([String: Any]) -> Void) {
    let once = Once()
    let claimed = Set(spots.flatMap(\.paths).map(place))
    let owners = Owners()
    let queue = OperationQueue()
    // 让着用户正在做的事
    (queue.maxConcurrentOperationCount, queue.qualityOfService) = (3, .utility)
    let folders = sweep().filter { !claimed.contains($0) }
    give(["count": spots.count + folders.count + 1, "edition": edition, "whole": fullAccess])
    queue.addOperation {
        volumes().forEach { give(["item": $0]) }
        if let one = snapshots() { give(["item": one]) }
        if !fullAccess { give(["item": story(Spot(id: "containers", kind: .app, level: .judge, name: say("别的应用收在自己地盘里的数据", "Data apps keep to themselves"), what: say("App Store 装的应用大多放在这里", "Most App Store apps keep their data here"), how: say("到各个应用里清", "Clear it in each app"), paths: []), nil, paths: [], why: noAccess)]) }
        give(["step": true])
    }
    for spot in spots {
        queue.addOperation {
            let paths = spot.paths.map(place).filter { closedOff($0) || here($0) }
            // 一处看得到就算数，看不到的那几处算少量了
            let mine = Once()
            var (total, seen, lost) = (Weight(), false, 0)
            for path in paths {
                if let one = measure(path, skip: claimed.subtracting([path]), once: once, mine: mine) { total.add(one); seen = true } else { lost += 1 }
            }
            total.shut += lost
            if seen, total.size >= 1_000_000 { give(["item": story(spot, total, paths: paths.filter { !closedOff($0) })]) }
            else if seen { give(["minor": ["id": spot.id, "own": total.own, "shut": total.shut] as [String: Any]]) }
            // 容器那边单独说过了，装没装都不知道的不必一个个列
            else if !seen, lost > 0, !paths.allSatisfy(closedOff) { give(["item": story(spot, nil, paths: [], why: !fullAccess && paths.contains { $0.hasPrefix(home) } ? noAccess : onlySystem)]) }
            give(["step": true])
        }
    }
    let lock = NSLock()
    var rest = Weight()
    var count = 0
    for path in folders {
        queue.addOperation {
            defer { give(["step": true]) }
            guard let one = measure(path, skip: claimed, once: once) else { return give(["blind": "at." + path]) }
            let name = (path as NSString).lastPathComponent
            guard one.size >= big else {
                give(["minor": ["id": "at." + path, "own": one.own, "shut": one.shut] as [String: Any]])
                guard one.size > 0 else { return }
                return lock.withLock { rest.add(Weight(size: one.size, touched: one.touched, shut: one.shut, parts: [path: one.size])); count += 1 }
            }
            let owner = owners.of(name)
            let id = "at." + path
            let spot = owner == "macOS"
                ? Spot(id: id, kind: .system, level: .keep, name: name, what: say("macOS 自己的数据", "macOS’s own data"), how: say("系统会管，不用动", "macOS looks after it"), paths: [])
                : owner.map { Spot(id: id, kind: .app, level: .judge, name: say("“\($0)”的数据", "\($0) data"), what: say("它存的东西，可能有你的文件和设置", "What it stores, maybe including your files and settings"), how: say("到它的设置里清，不要直接删文件夹", "Clear it in the app’s settings rather than deleting the folder"), paths: []) }
                ?? Spot(id: id, kind: .other, level: .judge, name: name, what: say("没认出是谁的", "Couldn’t tell whose this is"), how: say("先在访达里看看是什么，认得再动", "Look at it in Finder first, and leave it if you’re not sure"), paths: [])
            give(["item": story(spot, one, paths: [path])])
        }
    }
    queue.waitUntilAllOperationsAreFinished()
    if rest.size > 0 { give(["item": story(Spot(id: "rest", kind: .app, level: .judge, name: say("零零碎碎的 \(count) 个文件夹", "\(count) smaller folders"), what: say("每个都不到 500 MB，加起来这么多", "Each is under 500 MB. This is what they add up to"), how: say("一个个收拾不值当", "Not worth going through one by one"), paths: []), rest, paths: [])]) }
}
func unpack() -> Never {
    // Atlas 退出了就不量了
    Thread.detachNewThread { while readLine() != nil {}; exit(0) }
    let values = try? URL(fileURLWithPath: "/System/Volumes/Data").resourceValues(forKeys: [.volumeTotalCapacityKey, .volumeAvailableCapacityKey])
    if let total = values?.volumeTotalCapacity, let free = values?.volumeAvailableCapacity { tell(["disk": ["total": total, "free": free]]) }
    scan(tell)
    tell(["done": true])
    exit(0)
}
