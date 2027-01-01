// 卸载：把应用和它留下的移到废纸篓，记下来，能放回去。
import AppKit

enum Removing {
    struct Moved: Codable { var from: String, to: String, admin: Bool, size: Int64? }
    /// 一次卸载。
    struct Past: Codable { var id: String, app: String, name: String, icon: String?, at: Double, items: [Moved] }

    /// 记录只有一份，一次只做一件，免得互相盖掉。
    static let turn = NSLock()
    static func journal(_ job: Job) -> URL { URL(fileURLWithPath: job.data["home"] as? String ?? NSTemporaryDirectory()).appendingPathComponent("removed.json") }
    /// 读不出来和没有是两回事：读不出来就停下，不拿空的盖掉它。
    static func history(_ file: URL) throws -> [Past] {
        guard Disk.here(file.path) else { return [] }
        guard let data = try? Data(contentsOf: file), let all = try? JSONDecoder().decode([Past].self, from: data) else { throw Trouble("failed:history") }
        return all
    }
    static func write(_ all: [Past], _ file: URL) throws {
        try Disk.files.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(all).write(to: file, options: .atomic)
    }
    /// 看不了的当作还在。
    static func inTrash(_ one: Moved) -> Bool {
        var s = stat()
        return lstat(one.to, &s) == 0 || errno != ENOENT
    }
    private static func quit(_ url: URL) throws {
        let id = Installed.id(url)
        let running = { NSWorkspace.shared.runningApplications.filter { $0.bundleURL?.path == url.path || id != nil && $0.bundleIdentifier == id } }
        running().forEach { $0.terminate() }
        for _ in 0..<60 where !running().isEmpty { usleep(100_000) }
        guard running().isEmpty else { throw Trouble("failed:open \(appTitle(url))") }
    }
    private static func fresh(_ path: String) -> String {
        let base = Disk.home + "/.Trash/" + (path as NSString).lastPathComponent
        guard Disk.here(base) else { return base }
        let (stem, ext) = ((base as NSString).deletingPathExtension, (base as NSString).pathExtension)
        return (2...).lazy.map { "\(stem) \($0)" + (ext.isEmpty ? "" : ".\(ext)") }.first { !Disk.here($0) }!
    }
    private static func toTrash(_ path: String) throws -> String {
        // 自检里不碰真的废纸篓
        guard Disk.root.isEmpty else { let to = fresh(path); try Disk.files.moveItem(atPath: path, toPath: to); return to }
        var to: NSURL?
        try Disk.files.trashItem(at: URL(fileURLWithPath: path), resultingItemURL: &to)
        return (to! as URL).path
    }
    static func why(_ error: Error) -> String {
        [NSFileWriteNoPermissionError, NSFileReadNoPermissionError].contains((error as NSError).code) ? "denied:appManagement" : codeOf(error)
    }

    /// `app` 是这份清单属于哪个应用。只清数据时它也要先退出，不然边写边被移走。`allowed` 是找出来给用户看过的，别的不动。
    /// 移一项说一项，也记一项：中途断了，移走的照样能放回去。返回应用是不是没了。
    static func remove(_ app: String, _ paths: [String], allowed: Set<String>, journal: URL, why reason: String, stopped: () -> Bool = { false }, say: ([String: Any]) -> Void) throws -> Bool {
        turn.lock()
        defer { turn.unlock() }
        let url = URL(fileURLWithPath: app)
        guard !paths.isEmpty else { throw Trouble("failed:paths") }
        guard app.hasSuffix(".app"), !Installed.isAtlas(url), (paths + [app]).allSatisfy({ Leftovers.safe($0) && allowed.contains($0) }) else { throw Trouble("denied:app") }
        // Homebrew 装的由它自己卸，查不清的不硬删
        if paths.contains(app), brewed(url, Claims()) != .no { throw Trouble("failed:homebrew") }
        var all = try history(journal)
        all.removeAll { !$0.items.contains(where: inTrash) }
        try quit(url)
        let icon = Disk.root.isEmpty ? picture(NSWorkspace.shared.icon(forFile: app), 56) : nil
        all.insert(Past(id: UUID().uuidString, app: app, name: appTitle(url), icon: icon, at: Date().timeIntervalSince1970 * 1000, items: []), at: 0)
        try write(all, journal) // 写不进记录就不动手
        func note(_ one: Moved) { all[0].items.append(one); try? write(all, journal); say(["moved": one.from]) }
        let open = Disk.open()
        var later: [String] = []
        for path in paths where Disk.here(path) && !stopped() {
            if Disk.root.isEmpty, path.contains("/LaunchAgents/") { _ = try? run("/bin/launchctl", ["bootout", "gui/\(getuid())", path]) }
            let size = Disk.measure(path, open: open)
            do { note(Moved(from: path, to: try toTrash(path), admin: false, size: size)) }
            catch { if path.hasPrefix(Disk.home + "/") { say(["failed": path, "why": why(error)]) } else { later.append(path) } }
        }
        // 要管理员的放到一起，只问一次密码
        if !later.isEmpty, !stopped() {
            say(["asking": true])
            let plan = later.map { Moved(from: $0, to: fresh($0), admin: true, size: Disk.measure($0, open: open)) }
            let before = all
            all[0].items += plan
            try write(all, journal)
            all = before
            let stop = later.filter { $0.contains("/LaunchDaemons/") }.map { "/bin/launchctl bootout system \(quoted($0)) 2>/dev/null; " }.joined()
            var trouble = "failed:refused"
            do { try admin(stop + plan.map { "/bin/mv \(quoted($0.from)) \(quoted($0.to))" }.joined(separator: "; ") + "; true", why: reason) } catch { trouble = codeOf(error) }
            // 真的没了才算
            for one in plan { if Disk.here(one.from) { say(["failed": one.from, "why": trouble]) } else { note(one) } }
        }
        if all[0].items.isEmpty { all.removeFirst() }
        try write(all, journal)
        return !Disk.here(app)
    }
    /// 废纸篓清空了的不再列出来。
    static func pasts(_ journal: URL) throws -> [[String: Any]] {
        try history(journal).compactMap { past in
            let left = past.items.filter(inTrash)
            guard !left.isEmpty else { return nil }
            return ["id": past.id, "name": past.name, "icon": past.icon ?? "", "at": past.at, "all": past.items.count, "left": left.count, "size": left.reduce(0) { $0 + ($1.size ?? 0) }, "unknown": left.contains { $0.size == nil }]
        }
    }
    /// 放回原来的地方。原来的位置有了新东西就不盖，那一项留在废纸篓里。
    static func putBack(_ id: String, journal: URL, why reason: String) throws -> [String: Any] {
        turn.lock()
        defer { turn.unlock() }
        var all = try history(journal)
        guard let at = all.firstIndex(where: { $0.id == id }) else { throw Trouble("gone:undo") }
        var (back, lost, taken, stuck): (Int, Int, Int, Int) = (0, 0, 0, 0)
        var (keep, later): ([Moved], [Moved]) = ([], [])
        for one in all[at].items {
            if !inTrash(one) { lost += 1; continue }
            if Disk.here(one.from) { taken += 1; keep.append(one); continue }
            if one.admin { later.append(one); continue }
            do {
                try Disk.files.createDirectory(atPath: (one.from as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
                try Disk.files.moveItem(atPath: one.to, toPath: one.from)
                back += 1
            } catch { stuck += 1; keep.append(one) }
        }
        if !later.isEmpty {
            try? admin(later.map { "/bin/mv -n \(quoted($0.to)) \(quoted($0.from))" }.joined(separator: "; ") + "; true", why: reason)
            for one in later { if Disk.here(one.from) { back += 1 } else { stuck += 1; keep.append(one) } }
        }
        if keep.isEmpty { all.remove(at: at) } else { all[at].items = keep }
        try write(all, journal)
        return ["back": back, "lost": lost, "taken": taken, "stuck": stuck]
    }
}

/// `{app, paths}`：移一项说一项 `{moved}` 或 `{failed, why}`，要密码时先说 `{asking}`。
func removeApp(_ job: Job) throws -> Any {
    let app = try job.text("app")
    let allowed = try Leftovers.allowed(job.tool, app, casks: Recipes.file(job))
    return try Removing.remove(app, job.data["paths"] as? [String] ?? [], allowed: allowed, journal: Removing.journal(job), why: job.words("Atlas 要卸载应用", "Atlas wants to uninstall an app"), stopped: { job.stopped }) { job.say($0) }
}
func putAppBack(_ job: Job) throws -> Any {
    try Removing.putBack(job.text("id"), journal: Removing.journal(job), why: job.words("Atlas 要恢复已卸载的应用", "Atlas wants to put back what was uninstalled"))
}
