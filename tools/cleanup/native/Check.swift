// 自检：cleanup check <空文件夹>。在里面搭一套假的，只量那里，返回没对上的几条。
import Foundation

func check(_ folder: String) throws -> [String] {
    guard folder.hasPrefix("/"), here(folder), names(in: folder).isEmpty else { throw Problem("check: empty folder") }
    (root, home, fullAccess, big) = (folder, folder + "/Users/me", true, 3_000_000)
    (volumesAnswer, snapshotsAnswer, dataVolume) = ({ nil }, { nil }, { "disk3s5" })
    var wrong: [String] = []
    func expect(_ what: String, _ ok: Bool) { if !ok { wrong.append(what) } }
    func file(_ path: String, _ mb: Int) {
        try? FileManager.default.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        // 要真的占地方，不能是空洞
        try? Data(repeating: 7, count: mb * 1_000_000).write(to: URL(fileURLWithPath: path))
    }
    let library = home + "/Library"
    file(library + "/Caches/Homebrew/a.tar", 4)
    file(library + "/Caches/com.sample.paint/a", 2)
    file(library + "/Developer/Xcode/DerivedData/App/a", 5)
    file(library + "/Developer/Xcode/UserData/a", 2)
    file(library + "/Application Support/com.sample.paint/a", 6)
    file(library + "/Application Support/Mystery/a", 7)
    file(library + "/Application Support/Tiny/a", 1)
    file(library + "/Containers/com.tencent.xinWeChat/a", 8)
    file(library + "/Containers/com.sample.paint/a", 4)
    file(library + "/Mobile Documents/cloud/a", 9)
    file(home + "/.ollama/models/a", 6)
    file(home + "/.mystery/a", 4)
    try FileManager.default.createDirectory(atPath: home + "/.twin", withIntermediateDirectories: true)
    try FileManager.default.linkItem(atPath: home + "/.ollama/models/a", toPath: home + "/.twin/a")
    file(home + "/Documents/mine", 9)
    file(root + "/Library/Logs/a", 2)
    file(library + "/pnpm/store/a", 3)
    try FileManager.default.linkItem(atPath: library + "/pnpm/store/a", toPath: library + "/pnpm/store/b")
    try FileManager.default.createSymbolicLink(atPath: home + "/.mystery/loop", withDestinationPath: home)
    try FileManager.default.createDirectory(atPath: root + "/Applications/Paint.app/Contents", withIntermediateDirectories: true)
    (["CFBundleIdentifier": "com.sample.paint"] as NSDictionary).write(toFile: root + "/Applications/Paint.app/Contents/Info.plist", atomically: true)

    var (minor, blind): ([String: Int64], [String]) = ([:], [])
    func look() -> (items: [String: [String: Any]], count: Int, steps: Int) {
        let lock = NSLock()
        (minor, blind) = ([:], [])
        var (items, count, steps): ([String: [String: Any]], Int, Int) = ([:], 0, 0)
        scan { message in
            lock.withLock {
                if let one = message["item"] as? [String: Any] { items[(one["id"] as! String).replacingOccurrences(of: folder, with: "")] = one }
                if let all = message["count"] as? Int { count = all }
                if message["step"] != nil { steps += 1 }
                if let one = message["minor"] as? [String: Any] { minor[(one["id"] as! String).replacingOccurrences(of: folder, with: "")] = one["own"] as? Int64 }
                if let one = message["blind"] as? String { blind.append(one.replacingOccurrences(of: folder, with: "")) }
            }
        }
        return (items, count, steps)
    }
    let before = try FileManager.default.subpathsOfDirectory(atPath: folder).sorted()
    var (items, count, steps) = look()
    func mb(_ id: String) -> Int { Int((items[id]?["size"] as? Int64) ?? -1) / 1_000_000 }
    // 归别的项算的不重复算；几个名字同一份的只算一次
    for (id, size) in ["brew": 4, "caches": 2, "derived": 5, "xcode": 2, "wechat": 8, "ollama": 6, "syslogs": 2, "pnpm": 3, "at./Users/me/Library/Application Support/com.sample.paint": 6, "at./Users/me/Library/Containers/com.sample.paint": 4, "at./Users/me/Library/Application Support/Mystery": 7, "at./Users/me/.mystery": 4, "rest": 1] { expect("\(id): \(mb(id)), not \(size)", mb(id) == size) }
    // 几项共用一份文件时，各自的 `own` 都算上它，不看谁先量到
    expect("own", (items["ollama"]?["own"] as? Int64 ?? 0) / 1_000_000 == 6 && (minor["at./Users/me/.twin"] ?? 0) / 1_000_000 == 6)
    expect("minor", minor["at./Users/me/Library/Application Support/Tiny"].map { $0 / 1_000_000 } == 1 && blind.isEmpty)
    expect("owner", items["at./Users/me/Library/Application Support/com.sample.paint"]?["kind"] as? String == "app")
    expect("unknown", items["at./Users/me/Library/Application Support/Mystery"]?["kind"] as? String == "other")
    expect("not system data", !items.values.contains { ($0["paths"] as! [String]).contains { $0.contains("/Documents") || $0.contains("Mobile Documents") } })
    expect("steps \(steps) of \(count)", steps == count)
    expect("largest inside", ((items["caches"]?["parts"] as? [[String: Any]])?.first?["path"] as? String)?.hasSuffix("com.sample.paint") == true)
    expect("nothing touched", try FileManager.default.subpathsOfDirectory(atPath: folder).sorted() == before)

    // 没有权限：容器不去看，说一声；锁着的文件夹写“至少”，整个看不了的写原因
    fullAccess = false
    chmod(library + "/Caches/com.sample.paint", 0)
    chmod(root + "/Library/Logs", 0)
    file(library + "/Caches/plain/a", 2)
    file(library + "/Application Support/Shut/a", 4)
    chmod(library + "/Application Support/Shut", 0)
    (items, count, steps) = look()
    chmod(library + "/Caches/com.sample.paint", 0o755)
    chmod(root + "/Library/Logs", 0o755)
    chmod(library + "/Application Support/Shut", 0o755)
    expect("blind", blind == ["at./Users/me/Library/Application Support/Shut"])
    expect("closed containers", items["wechat"] == nil && items["at./Users/me/Library/Containers/com.sample.paint"] == nil && items["containers"]?["size"] == nil && items["containers"]?["why"] != nil)
    expect("at least", items["caches"]?["more"] as? Bool == true)
    expect("unreadable", items["syslogs"]?["size"] == nil && items["syslogs"]?["why"] != nil)

    let volume = { (id: String, role: String, size: Int) in ["DeviceIdentifier": id, "Roles": [role], "CapacityInUse": size] as [String: Any] }
    let plist = ["Containers": [["Volumes": [volume("disk1s1", "Preboot", 1)]], ["Volumes": [volume("disk3s5", "Data", 9), volume("disk3s6", "VM", 2_000_000_000), volume("disk3s2", "Preboot", 7_000_000_000)]]]]
    volumesAnswer = { try? PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0) }
    snapshotsAnswer = { "Snapshots for disk /:\ncom.apple.TimeMachine.2026-12-30-090000.local\ncom.apple.TimeMachine.2026-12-30-100000.local\n" }
    expect("volumes", volumes().map { $0["size"] as! Int64 } == [2_000_000_000, 7_000_000_000])
    expect("snapshots", (snapshots()?["name"] as? String)?.contains("2") == true && snapshots()?["size"] == nil)
    // 每一项都写全了，编号不重复，带去清理页的真的有那一项
    expect("ids", Set(spots.map(\.id)).count == spots.count)
    for spot in spots { expect("words \(spot.id)", !spot.name.isEmpty && !spot.what.isEmpty && !spot.how.isEmpty && !spot.paths.isEmpty && (spot.clean == nil || rules.contains { $0.id == spot.clean && !$0.look })) }
    return wrong
}
