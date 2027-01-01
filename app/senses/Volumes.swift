// 接着的磁盘：能推出的有哪些、推出、推不出来时谁占着，接上和拔掉时说一声。
import AppKit
import IOKit

struct Volume {
    let url: URL
    /// 在哪块盘上，例如 `disk4`。一块盘分了几个区的，推一个就全推了。
    let whole: String
    var name: String { (try? url.resourceValues(forKeys: [.volumeLocalizedNameKey]))?.volumeLocalizedName ?? url.lastPathComponent }
}
enum Volumes {
    /// 从分区往上找到最外面那块盘。APFS 的分区在一块虚拟的盘上，还要再往上。
    static func whole(_ url: URL) -> String {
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
    static func all() -> [Volume] {
        let keys: [URLResourceKey] = [.volumeIsEjectableKey, .volumeIsRemovableKey, .volumeIsInternalKey, .volumeIsLocalKey]
        let all = FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: keys, options: .skipHiddenVolumes) ?? []
        return all.filter { url in
            guard let v = try? url.resourceValues(forKeys: Set(keys)) else { return false }
            return v.volumeIsEjectable == true || v.volumeIsRemovable == true || (v.volumeIsInternal == false && v.volumeIsLocal == true)
        }.map { Volume(url: $0, whole: whole($0)) }
    }
    static func list() -> [[String: Any]] {
        let all = Self.all()
        return all.map { one in
            let v = try? one.url.resourceValues(forKeys: [.volumeTotalCapacityKey, .volumeAvailableCapacityKey])
            return ["path": one.url.path, "name": one.name, "size": v?.volumeTotalCapacity ?? 0, "free": v?.volumeAvailableCapacity ?? 0, "icon": picture(NSWorkspace.shared.icon(forFile: one.url.path), 64) ?? "", "with": all.filter { $0.whole == one.whole && $0.url != one.url }.map(\.name)]
        }
    }
    /// 谁开着这块盘上的东西。没有管理员权限，系统和别的用户的程序看不到。
    static func users(_ path: String, volume: Bool = true) -> [pid_t] {
        let how = UInt32(volume ? PROC_LISTPIDSPATH_PATH_IS_VOLUME | PROC_LISTPIDSPATH_EXCLUDE_EVTONLY : PROC_LISTPIDSPATH_EXCLUDE_EVTONLY)
        let room = proc_listpidspath(UInt32(PROC_ALL_PIDS), 0, path, how, nil, 0)
        guard room > 0 else { return [] }
        var pids = [pid_t](repeating: 0, count: Int(room) / MemoryLayout<pid_t>.size + 32)
        let used = proc_listpidspath(UInt32(PROC_ALL_PIDS), 0, path, how, &pids, Int32(pids.count * MemoryLayout<pid_t>.size))
        return used > 0 ? Array(pids.prefix(Int(used) / MemoryLayout<pid_t>.size)).filter { $0 > 0 } : []
    }
    /// 给用户看的名字：是哪个应用的就写哪个应用，不是应用的写程序名。能请它退出的带上 `app`，给 `apps.quit`。
    static func named(_ pids: [pid_t]) -> [[String: Any]] {
        let mine = Set(quittable().map(\.processIdentifier))
        var seen = Set<String>()
        return pids.compactMap { pid in
            let app = owner(pid)
            let program = URL(fileURLWithPath: path(pid)).lastPathComponent
            let name = app?.localizedName ?? (program == "/" ? "" : program)
            guard !name.isEmpty, seen.insert(name).inserted else { return nil }
            guard let app, mine.contains(app.processIdentifier) else { return ["name": name] }
            return ["name": name, "app": ["pid": app.processIdentifier, "id": app.bundleIdentifier ?? ""] as [String: Any]]
        }
    }
    /// 推出一块盘，连上面的几个分区一起。成功是空的。
    static func eject(_ one: Volume) -> [String: Any]? {
        let done = DispatchSemaphore(value: 0)
        var failed: Error?
        FileManager.default.unmountVolume(at: one.url, options: [.allPartitionsAndEjectDisk, .withoutUI]) { failed = $0; done.signal() }
        guard done.wait(timeout: .now() + 60) == .success else { return ["name": one.name, "late": true, "why": "", "by": [Any]()] }
        guard let failed else { return nil }
        let blocker = (failed as NSError).userInfo[NSFileManagerUnmountDissentingProcessIdentifierErrorKey] as? pid_t
        // 占着的可能是同一块盘上的另一个分区
        let holders = all().filter { $0.whole == one.whole }.flatMap { users($0.url.path) }
        return ["name": one.name, "why": failed.localizedDescription, "by": named([blocker].compactMap { $0 } + holders)]
    }
}
/// `paths` 是推哪几块，不写就是全部。只推列得出来的，写别的位置不会动。
func ejectVolumes(_ job: Job) throws -> Any {
    let paths = job.data["paths"] as? [String]
    var (done, failed, tried) = ([String](), [[String: Any]](), Set<String>())
    for one in Volumes.all() where paths?.contains(one.url.path) ?? true {
        if job.stopped { break }
        // 同一块盘上的，刚才一起推过了
        guard tried.insert(one.whole).inserted else { continue }
        let name = one.name
        if let why = Volumes.eject(one) { failed.append(why) } else { done.append(name) }
    }
    return ["done": done, "failed": failed]
}
/// 接上、推出、改名时说一次全部。
let volumeChanges = Source { source in
    let center = NSWorkspace.shared.notificationCenter
    // 断了的网络盘会让人等很久，不在主线程上看
    let line = DispatchQueue(label: "volumes", qos: .userInitiated)
    let look = { line.async { let all = Volumes.list(); DispatchQueue.main.async { source.say(all) } } }
    let heard = [NSWorkspace.didMountNotification, NSWorkspace.didUnmountNotification, NSWorkspace.didRenameVolumeNotification].map { center.addObserver(forName: $0, object: nil, queue: .main) { _ in look() } }
    look()
    return { heard.forEach(center.removeObserver) }
}

/// 用户打开了一个安装包就说一次里面有什么。以前打开的不说，免得又装一遍；别的程序自己悄悄用的也不说。
func hearImages(_ job: Job) {
    let center = NSWorkspace.shared.notificationCenter
    let line = DispatchQueue(label: "images", qos: .userInitiated)
    let heard = center.addObserver(forName: NSWorkspace.didMountNotification, object: nil, queue: .main) { note in
        guard let volume = note.userInfo?[NSWorkspace.volumeURLUserInfoKey] as? URL else { return }
        line.async {
            guard let (about, _, already) = try? Images.open(volume.path), already, about["hidden"] as? Bool == false else { return }
            DispatchQueue.main.async { job.say(about) }
        }
    }
    job.onStop = { center.removeObserver(heard) }
}
