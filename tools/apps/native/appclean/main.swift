import AppKit
import Security

let files = FileManager.default
let home = NSHomeDirectory()
/// 上次移走了什么，用来撤销。
let journal = dataFolder.appendingPathComponent("last.json")
struct Moved: Codable { var from: String, to: String, admin: Bool }

func size(_ path: String) -> Int64 {
    var total: Int64 = 0
    var s = stat()
    guard lstat(path, &s) == 0 else { return 0 }
    guard s.st_mode & S_IFMT == S_IFDIR, let list = fts_open([strdup(path), nil], FTS_PHYSICAL | FTS_NOCHDIR | FTS_XDEV, nil) else { return Int64(s.st_blocks) * 512 }
    defer { fts_close(list) }
    while let one = fts_read(list) { if one.pointee.fts_info != FTS_DP, let s = one.pointee.fts_statp { total += Int64(s.pointee.st_blocks) * 512 } }
    return total
}
/// 签名里写的开发者编号，和它跟别的应用共用的文件夹。
func signature(_ url: URL) -> (team: String?, groups: [String]) {
    var code: SecStaticCode?
    var info: CFDictionary?
    guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code, SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess, let d = info as? [String: Any] else { return (nil, []) }
    let rights = d[kSecCodeInfoEntitlementsDict as String] as? [String: Any]
    return (d[kSecCodeInfoTeamIdentifier as String] as? String, rights?["com.apple.security.application-groups"] as? [String] ?? [])
}
func installed() -> [URL] {
    ["/Applications", "/Applications/Utilities", home + "/Applications"].flatMap { folder in
        ((try? files.contentsOfDirectory(atPath: folder)) ?? []).flatMap { name -> [URL] in
            let url = URL(fileURLWithPath: folder).appendingPathComponent(name)
            if name.hasSuffix(".app") { return [url] }
            // 有的应用放在自己的文件夹里
            var folder: ObjCBool = false
            guard !name.hasPrefix("."), name != "Utilities", files.fileExists(atPath: url.path, isDirectory: &folder), folder.boolValue else { return [] }
            return ((try? files.contentsOfDirectory(atPath: url.path)) ?? []).filter { $0.hasSuffix(".app") }.map { url.appendingPathComponent($0) }
        }
    }.filter { !$0.resolvingSymlinksInPath().path.hasPrefix("/System/") }
}
struct Item {
    var (path, why, sure): (String, String, Bool)
    var story: [String: Any] { ["path": path, "why": why, "sure": sure, "size": size(path), "admin": !path.hasPrefix(home) && !files.isDeletableFile(atPath: path)] }
}
/// 按编号认的算准；只按名字认的、和别的应用共用的，默认不勾。
func leftovers(_ url: URL, others: [URL]) -> [Item] {
    guard let id = Bundle(url: url)?.bundleIdentifier, id.contains("."), !id.hasPrefix("com.apple.") else { return [] }
    let name = appTitle(url)
    let plain = url.deletingPathExtension().lastPathComponent
    // 同名的，或编号在它下面的另一个应用，例如测试版
    let rest = others.filter { $0.path != url.path }.compactMap { Bundle(url: $0)?.bundleIdentifier }
    let low = id.lowercased()
    let mine = { (file: String) -> Bool in
        var base = file.lowercased()
        for ext in [".plist", ".savedstate", ".binarycookies", ".app", ".lockfile"] where base.hasSuffix(ext) { base = String(base.dropLast(ext.count)) }
        guard base == low || base.hasPrefix(low + ".") || base.hasSuffix("." + low) && base.contains("group") else { return false }
        return !rest.contains { other in let o = other.lowercased(); return o.hasPrefix(low + ".") && (base == o || base.hasPrefix(o + ".")) }
    }
    var out: [Item] = []
    var seen = Set<String>()
    let add = { (path: String, why: String, sure: Bool) in if seen.insert(path).inserted { out.append(Item(path: path, why: why, sure: sure)) } }
    let folders: [(String, String)] = [
        ("Application Support", say("数据", "Data")), ("Containers", say("数据", "Data")), ("Application Scripts", say("脚本", "Scripts")), ("Preferences", say("设置", "Settings")), ("Preferences/ByHost", say("设置", "Settings")),
        ("Caches", say("缓存", "Cache")), ("HTTPStorages", say("缓存", "Cache")), ("WebKit", say("网页数据", "Web data")), ("Cookies", say("网页数据", "Web data")), ("Logs", say("日志", "Logs")), ("Logs/DiagnosticReports", say("日志", "Logs")),
        ("Saved Application State", say("窗口状态", "Window state")), ("LaunchAgents", say("登录时启动", "Starts at login")), ("LaunchDaemons", say("后台助手", "Background helper")), ("PrivilegedHelperTools", say("后台助手", "Background helper")),
    ]
    for root in [home + "/Library", "/Library"] {
        for (folder, why) in folders {
            for file in (try? files.contentsOfDirectory(atPath: "\(root)/\(folder)")) ?? [] {
                let path = "\(root)/\(folder)/\(file)"
                if mine(file) { add(path, why, true) }
                else if ["Application Support", "Caches", "Logs"].contains(folder), file.count > 2, file.lowercased() == name.lowercased() || file.lowercased() == plain.lowercased() {
                    let twin = others.contains { $0.path != url.path && appTitle($0).lowercased() == file.lowercased() }
                    add(path, why + say("，按名字找到的", ", matched by name"), !twin)
                } else if folder == "LaunchAgents" || folder == "LaunchDaemons", let job = NSDictionary(contentsOfFile: path) {
                    // 名字看不出来，但启动的就是这个应用里的东西
                    let program = (job["Program"] as? String) ?? (job["ProgramArguments"] as? [String])?.first ?? ""
                    if program.hasPrefix(url.path + "/") { add(path, why, true) }
                }
            }
        }
    }
    let (team, groups) = signature(url)
    // 查签名一个要两三百毫秒，有共用文件夹时才查，一起查
    var shared = Set<String>()
    if team != nil, !groups.isEmpty {
        let lock = NSLock()
        DispatchQueue.concurrentPerform(iterations: others.count) { n in
            guard others[n].path != url.path else { return }
            let one = signature(others[n])
            if one.team == team { lock.withLock { shared.formUnion(one.groups) } }
        }
    }
    for group in groups where files.fileExists(atPath: "\(home)/Library/Group Containers/\(group)") {
        let both = shared.contains(group)
        add("\(home)/Library/Group Containers/\(group)", both ? say("和同一家的别的应用共用", "Shared with another app from the same maker") : say("数据", "Data"), !both)
    }
    return out
}
func quit(_ url: URL) throws {
    let id = Bundle(url: url)?.bundleIdentifier
    let running = { NSWorkspace.shared.runningApplications.filter { $0.bundleURL?.path == url.path || id != nil && $0.bundleIdentifier == id } }
    running().forEach { $0.terminate() }
    for _ in 0..<60 where !running().isEmpty { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
    guard running().isEmpty else { throw Problem("\(appTitle(url)) 还开着，可能在等你保存。先退出它再卸", "\(appTitle(url)) is still open and may be waiting for you to save. Quit it first") }
}
func fresh(_ path: String) -> String {
    let base = home + "/.Trash/" + (path as NSString).lastPathComponent
    guard (try? files.attributesOfItem(atPath: base)) != nil else { return base }
    let (stem, ext) = ((base as NSString).deletingPathExtension, (base as NSString).pathExtension)
    return (2...).lazy.map { "\(stem) \($0)" + (ext.isEmpty ? "" : ".\(ext)") }.first { (try? files.attributesOfItem(atPath: $0)) == nil }!
}
/// 只许动这些地方，别的一律不碰。
func safe(_ path: String) -> Bool {
    guard !path.contains("/../"), !path.hasSuffix("/..") else { return false }
    let parts = path.split(separator: "/")
    if path.hasSuffix(".app") { return path.hasPrefix("/Applications/") || path.hasPrefix(home + "/Applications/") }
    return path.hasPrefix(home + "/Library/") && parts.count >= 5 || path.hasPrefix("/Library/") && parts.count >= 3
}
func remove(_ paths: [String]) throws -> [String: Any] {
    guard let app = paths.first(where: { $0.hasSuffix(".app") }) ?? paths.first else { throw Problem("没有选东西", "Nothing selected") }
    guard paths.allSatisfy(safe) else { throw Problem("有一项不在能动的地方", "One of the items is somewhere that must not be touched") }
    if app.hasSuffix(".app") { try quit(URL(fileURLWithPath: app)) }
    var (moved, failed, later): ([Moved], [String], [String]) = ([], [], [])
    for path in paths where files.fileExists(atPath: path) {
        if path.contains("/LaunchAgents/") { _ = try? run("/bin/launchctl", ["bootout", "gui/\(getuid())", path]) }
        var to: NSURL?
        do { try files.trashItem(at: URL(fileURLWithPath: path), resultingItemURL: &to); moved.append(Moved(from: path, to: (to! as URL).path, admin: false)) }
        catch { if path.hasPrefix(home + "/Library/") { failed.append(path) } else { later.append(path) } }
    }
    // 要管理员的放到一起，只问一次密码
    if !later.isEmpty {
        let plan = later.map { Moved(from: $0, to: fresh($0), admin: true) }
        let stop = later.filter { $0.contains("/LaunchDaemons/") }.map { "/bin/launchctl bootout system \(quoted($0)) 2>/dev/null; " }.joined()
        do { try asAdmin(stop + plan.map { "/bin/mv \(quoted($0.from)) \(quoted($0.to))" }.joined(separator: "; ") + "; true", why: say("卸载要管理员密码", "Uninstalling needs an admin password")) } catch {}
        // 真的没了才算
        for one in plan { if files.fileExists(atPath: one.from) { failed.append(one.from) } else { moved.append(one) } }
    }
    // 一样都没移走（例如没输密码），上一次的还能撤销
    if !moved.isEmpty {
        try files.createDirectory(at: dataFolder, withIntermediateDirectories: true)
        try JSONEncoder().encode(moved).write(to: journal)
    }
    return ["moved": moved.map(\.from), "failed": failed, "gone": !files.fileExists(atPath: app)]
}
func undo() throws -> [String: Any] {
    guard let data = try? Data(contentsOf: journal) else { throw Problem("没有能撤销的", "Nothing to undo") }
    let moved = try JSONDecoder().decode([Moved].self, from: data)
    let lost = moved.filter { !files.fileExists(atPath: $0.to) }
    var failed: [String] = lost.map(\.from)
    for one in moved where !one.admin && !lost.contains(where: { $0.from == one.from }) { do { try files.moveItem(atPath: one.to, toPath: one.from) } catch { failed.append(one.from) } }
    let admin = moved.filter { $0.admin && files.fileExists(atPath: $0.to) }
    if !admin.isEmpty {
        try asAdmin(admin.map { "/bin/mv -n \(quoted($0.to)) \(quoted($0.from))" }.joined(separator: "; ") + "; true", why: say("放回去要管理员密码", "Putting it back needs an admin password"))
        failed += admin.filter { !files.fileExists(atPath: $0.from) }.map(\.from)
    }
    if failed.isEmpty { try? files.removeItem(at: journal) }
    return ["back": moved.count - failed.count, "failed": failed]
}
once([
    "apps": { _ in
        let running = Set(NSWorkspace.shared.runningApplications.compactMap { $0.bundleURL?.path })
        let list = installed().filter { !(Bundle(url: $0)?.bundleIdentifier ?? "com.apple.").hasPrefix("com.apple.") }
        var out = [[String: Any]?](repeating: nil, count: list.count)
        let lock = NSLock()
        let icons = list.map { picture(NSWorkspace.shared.icon(forFile: $0.path), 56) ?? "" }
        DispatchQueue.concurrentPerform(iterations: list.count) { n in
            let used = NSMetadataItem(url: list[n])?.value(forAttribute: "kMDItemLastUsedDate") as? Date
            var one: [String: Any] = ["path": list[n].path, "name": appTitle(list[n]), "size": size(list[n].path), "running": running.contains(list[n].path), "version": Bundle(url: list[n])?.infoDictionary?["CFBundleShortVersionString"] as? String ?? "", "icon": icons[n]]
            if let used { one["used"] = used.timeIntervalSince1970 * 1000 }
            lock.withLock { out[n] = one }
        }
        return out.compactMap { $0 }
    },
    "icon": { args in picture(NSWorkspace.shared.icon(forFile: args[0]), 128) ?? "" },
    "plan": { args in
        let url = URL(fileURLWithPath: args[0])
        guard safe(url.path), files.fileExists(atPath: url.path) else { throw Problem("这个不能卸载", "This can’t be uninstalled") }
        return ([Item(path: url.path, why: say("应用", "App"), sure: true)] + leftovers(url, others: installed())).map(\.story)
    },
    "remove": { _ in try remove(try JSONSerialization.jsonObject(with: given()) as? [String] ?? []) },
    "undo": { _ in try undo() },
    "canundo": { _ in files.fileExists(atPath: journal.path) },
])
