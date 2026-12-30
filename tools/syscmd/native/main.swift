import AppKit
import IOKit

/// 用户自己开着的应用，不算访达和 Atlas。
func apps() -> [NSRunningApplication] {
    let atlas = getppid()
    return NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy == .regular && $0.bundleIdentifier != "com.apple.finder" && $0.processIdentifier != atlas
    }
}
struct Disk {
    let url: URL
    /// 在哪块盘上，例如 `disk4`。一块盘分了几个区的，推一个就全推了。
    let whole: String
    var name: String { (try? url.resourceValues(forKeys: [.volumeLocalizedNameKey]))?.volumeLocalizedName ?? url.lastPathComponent }
}
/// 从分区往上找到最外面那块盘。APFS 的分区在一块虚拟的盘上，还要再往上。
func whole(_ url: URL) -> String {
    var about = statfs()
    guard statfs(url.path, &about) == 0 else { return url.path }
    let from = withUnsafeBytes(of: about.f_mntfromname) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    guard from.hasPrefix("/dev/") else { return from }
    var found = String(from.dropFirst(5))
    var one = IOServiceGetMatchingService(kIOMainPortDefault, IOBSDNameMatching(kIOMainPortDefault, 0, found))
    while one != 0 {
        let read = { (key: String) in IORegistryEntryCreateCFProperty(one, key as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() }
        if read("Whole") as? Bool == true, let name = read("BSD Name") as? String { found = name }
        var up: io_registry_entry_t = 0
        if IORegistryEntryGetParentEntry(one, kIOServicePlane, &up) != KERN_SUCCESS { up = 0 }
        IOObjectRelease(one)
        one = up
    }
    return found
}
func disks() -> [Disk] {
    let keys: [URLResourceKey] = [.volumeIsEjectableKey, .volumeIsRemovableKey, .volumeIsInternalKey, .volumeIsLocalKey]
    let all = FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: keys, options: .skipHiddenVolumes) ?? []
    return all.filter { url in
        guard let v = try? url.resourceValues(forKeys: Set(keys)) else { return false }
        return v.volumeIsEjectable == true || v.volumeIsRemovable == true || (v.volumeIsInternal == false && v.volumeIsLocal == true)
    }.map { Disk(url: $0, whole: whole($0)) }
}
/// 谁开着这块盘上的东西。没有管理员权限，系统和别的用户的程序看不到。
func users(_ path: String, volume: Bool = true) -> [pid_t] {
    let how = UInt32(volume ? PROC_LISTPIDSPATH_PATH_IS_VOLUME | PROC_LISTPIDSPATH_EXCLUDE_EVTONLY : PROC_LISTPIDSPATH_EXCLUDE_EVTONLY)
    let room = proc_listpidspath(UInt32(PROC_ALL_PIDS), 0, path, how, nil, 0)
    guard room > 0 else { return [] }
    var pids = [pid_t](repeating: 0, count: Int(room) / MemoryLayout<pid_t>.size + 32)
    let used = proc_listpidspath(UInt32(PROC_ALL_PIDS), 0, path, how, &pids, Int32(pids.count * MemoryLayout<pid_t>.size))
    return used > 0 ? Array(pids.prefix(Int(used) / MemoryLayout<pid_t>.size)).filter { $0 > 0 } : []
}
/// 给用户看的名字：是哪个应用的就写哪个应用，不是应用的写程序名。能请它退出的带上 `key`。
func named(_ pids: [pid_t]) -> [[String: Any]] {
    let mine = Set(apps().map(key))
    var seen = Set<String>()
    return pids.compactMap { pid in
        let app = owner(pid)
        let program = URL(fileURLWithPath: path(pid)).lastPathComponent
        let name = app?.localizedName ?? (program == "/" ? "" : program)
        guard !name.isEmpty, seen.insert(name).inserted else { return nil }
        return app.map(key).flatMap { mine.contains($0) ? ["name": name, "key": $0] : nil } ?? ["name": name]
    }
}
/// 等一件事，最多几秒。这期间主线程照样收系统的消息。
func wait(_ seconds: Double, until done: () -> Bool) {
    let end = Date().addingTimeInterval(seconds)
    while !done(), Date() < end { RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.05)) }
}
/// 推出一块盘，连上面的几个分区一起。成功是空的。
func eject(_ disk: Disk) -> [String: Any]? {
    var (over, failed) = (false, Error?.none)
    FileManager.default.unmountVolume(at: disk.url, options: [.allPartitionsAndEjectDisk, .withoutUI]) { error in DispatchQueue.main.async { (over, failed) = (true, error) } }
    wait(60) { over }
    guard over else { return ["name": disk.name, "why": say("等了一分钟还没推出来", "It’s still not out after a minute"), "by": [Any]()] }
    guard let failed else { return nil }
    let blocker = (failed as NSError).userInfo[NSFileManagerUnmountDissentingProcessIdentifierErrorKey] as? pid_t
    // 占着的可能是同一块盘上的另一个分区
    let all = disks().filter { $0.whole == disk.whole }.flatMap { users($0.url.path) }
    return ["name": disk.name, "why": failed.localizedDescription, "by": named([blocker].compactMap { $0 } + all)]
}
/// 应用是哪个：编号会给别的程序重用，加上应用的编号才认得准。
func key(_ app: NSRunningApplication) -> String { "\(app.processIdentifier)/\(app.bundleIdentifier ?? "")" }

func lock() throws {
    // 苹果没有公开的锁屏接口，登录窗口自己用的就是它
    guard let library = dlopen("/System/Library/PrivateFrameworks/login.framework/Versions/Current/login", RTLD_LAZY),
          let found = dlsym(library, "SACLockScreenImmediate") else { throw Problem("这个系统版本锁不了屏", "Locking isn’t available on this version of macOS") }
    _ = unsafeBitCast(found, to: (@convention(c) () -> Int32).self)()
}

once([
    "lock": { _ in try lock(); return true },
    "sleep": { _ in try must("/usr/bin/pmset", ["sleepnow"]) },
    "display-off": { _ in try must("/usr/bin/pmset", ["displaysleepnow"]) },
    "screensaver": { _ in try must("/usr/bin/open", ["-a", "ScreenSaverEngine"]) },
    "trash-count": { _ in Int(try script("tell application \"Finder\" to count items of trash").int32Value) },
    "empty-trash": { _ in try script("tell application \"Finder\" to empty trash"); return true },
    "apps": { _ in
        apps().sorted { ($0.localizedName ?? "").localizedStandardCompare($1.localizedName ?? "") == .orderedAscending }
            .map { ["key": key($0), "id": $0.bundleIdentifier ?? "", "name": $0.localizedName ?? "", "icon": picture($0.icon, 64) ?? ""] }
    },
    // 只请它们退出，没保存的由应用自己问。过几秒还在的告诉用户
    "quit": { wanted in
        let all = apps().filter { wanted.contains(key($0)) }
        all.forEach { $0.terminate() }
        wait(4) { all.allSatisfy(\.isTerminated) }
        return all.filter { !$0.isTerminated }.map { $0.localizedName ?? "" }
    },
    "hide-others": { _ in
        let front = NSWorkspace.shared.frontmostApplication
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular && app != front { app.hide() }
        return true
    },
    "disks": { _ in
        let all = disks()
        return all.map { disk -> [String: Any] in
            let v = try? disk.url.resourceValues(forKeys: [.volumeTotalCapacityKey, .volumeAvailableCapacityKey])
            return ["path": disk.url.path, "name": disk.name, "size": v?.volumeTotalCapacity ?? 0, "free": v?.volumeAvailableCapacity ?? 0, "icon": picture(NSWorkspace.shared.icon(forFile: disk.url.path), 64) ?? "", "with": all.filter { $0.whole == disk.whole && $0.url != disk.url }.map(\.name)]
        }
    },
    // 后面写推哪几块，不写就是全部
    "eject": { paths in
        var (done, failed, tried) = ([String](), [[String: Any]](), Set<String>())
        for disk in disks() where paths.isEmpty || paths.contains(disk.url.path) {
            // 同一块盘上的，刚才一起推过了
            guard tried.insert(disk.whole).inserted else { continue }
            let name = disk.name
            if let why = eject(disk) { failed.append(why) } else { done.append(name) }
        }
        return ["done": done, "failed": failed]
    },
    // 只看，不推也不退：自己开着一个临时文件，看查不查得到
    "check": { _ in
        var wrong: [String] = []
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-held-\(UUID().uuidString)")
        FileManager.default.createFile(atPath: file.path, contents: Data("x".utf8))
        defer { try? FileManager.default.removeItem(at: file) }
        let held = try FileHandle(forReadingFrom: file)
        if !users(file.path, volume: false).contains(getpid()) { wrong.append("开着的文件查不到是谁") }
        try held.close()
        if users(file.path, volume: false).contains(getpid()) { wrong.append("关了还算占着") }
        if users("/System/Volumes/Data").isEmpty { wrong.append("查不到谁在用一整块盘") }
        if whole(URL(fileURLWithPath: "/")).range(of: "^disk[0-9]+$", options: .regularExpression) == nil { wrong.append("认不出在哪块盘：\(whole(URL(fileURLWithPath: "/")))") }
        if whole(URL(fileURLWithPath: "/")) != whole(URL(fileURLWithPath: "/System/Volumes/Data")) { wrong.append("同一块盘的两个分区没认出来") }
        if named([getpid()]).isEmpty { wrong.append("写不出名字") }
        return wrong
    },
    "log-out": { _ in try script("tell application \"System Events\" to log out"); return true },
    "restart": { _ in try script("tell application \"System Events\" to restart"); return true },
    "shut-down": { _ in try script("tell application \"System Events\" to shut down"); return true },
])
