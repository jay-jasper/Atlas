import AppKit

// MARK: 量大小，顺便看看里面是什么

/// 里面可能有用户自己的东西，编号对得上也不预先勾。
enum Dear {
    case game, machine, model, browser
    var text: String {
        switch self {
        case .game: say("可能有游戏和存档", "may hold games and saves")
        case .machine: say("可能有虚拟机", "may hold virtual machines")
        case .model: say("可能有下载的模型", "may hold downloaded models")
        case .browser: say("有浏览器的书签、密码和历史", "holds browser bookmarks, passwords and history")
        }
    }
    static func named(_ file: String) -> Dear? {
        let low = file.lowercased()
        switch (low as NSString).pathExtension {
        case "gguf", "ggml", "safetensors", "ckpt": return .model
        case "pvm", "utm", "vmwarevm", "vmdk", "qcow2", "vdi", "vhdx", "hdd": return .machine
        default: break
        }
        if ["steamapps", "drive_c"].contains(low) { return .game }
        return ["login data", "places.sqlite", "logins.json"].contains(low) ? .browser : nil
    }
}
/// 没有“完全磁盘访问”时，看别的应用的容器系统会弹窗，也量不出来，就不去看。只试着打开，不读内容。
var fullAccess: Bool = {
    let file = open(home + "/Library/Application Support/com.apple.TCC/TCC.db", O_RDONLY)
    if file >= 0 { close(file) }
    return file >= 0
}()
func closedOff(_ path: String) -> Bool { !fullAccess && ["/Containers/", "/Group Containers/"].contains { path.hasPrefix(home + "/Library" + $0) } }
/// 量不到是空的，不写 0。
func measure(_ path: String) -> (size: Int64?, dear: Dear?) {
    var s = stat()
    guard !closedOff(path), lstat(path, &s) == 0 else { return (nil, nil) }
    var dear = Dear.named((path as NSString).lastPathComponent)
    guard s.st_mode & S_IFMT == S_IFDIR else { return (Int64(s.st_blocks) * 512, dear) }
    guard let list = fts_open([strdup(path), nil], FTS_PHYSICAL | FTS_NOCHDIR | FTS_XDEV, nil) else { return (nil, dear) }
    defer { fts_close(list) }
    var total: Int64 = 0
    while let one = fts_read(list) {
        if one.pointee.fts_info == FTS_DNR, one.pointee.fts_level == 0 { return (nil, dear) }
        guard one.pointee.fts_info != FTS_DP, let s = one.pointee.fts_statp else { continue }
        total += Int64(s.pointee.st_blocks) * 512
        if dear == nil { dear = Dear.named((String(cString: one.pointee.fts_path) as NSString).lastPathComponent) }
    }
    return (total, dear)
}

// MARK: 找它留下的东西

struct Item {
    enum Sort: String { case own, maybe, shared }
    let path: String
    /// 是什么，例如“设置”。
    let what: String
    let sort: Sort
    /// 凭什么说是它的。
    let proof: String
    /// 不看里面就知道不能替用户勾的。
    var dear: Dear?
    /// 缓存、日志这些，丢了也不心疼；只看里面有没有模型和虚拟机。
    var light = false
    var story: [String: Any] {
        let (size, found) = measure(path)
        let dear = dear ?? found
        var one: [String: Any] = ["path": path, "what": what, "sort": sort.rawValue, "proof": proof, "admin": !path.hasPrefix(home) && !files.isDeletableFile(atPath: path)]
        if let size { one["size"] = size }
        let app = path.hasSuffix(".app")
        if let dear, !app { one["dear"] = dear.text }
        // 没看过里面的也不勾：里面有什么说不准
        one["sure"] = sort == .own && (app || dear == nil && size != nil)
        return one
    }
}
/// Atlas 自己不在这里卸，会卸到一半把自己关掉。
let isAtlas = { (url: URL) in bundleID(url)?.hasPrefix("dev.atlas.app") == true }
/// 整个应用就是干这个的，它的数据一律不预先勾。
func dear(_ url: URL, _ id: String, machines: Bool) -> Dear? {
    let (info, low) = (plist(url), id.lowercased())
    let starts = { (all: [String]) in all.contains { low.hasPrefix($0) } }
    if (info["LSApplicationCategoryType"] as? String)?.contains("game") == true || starts(["com.valvesoftware.", "com.epicgames.", "com.gog.", "net.battle.", "com.blizzard.", "com.riotgames.", "com.ea.", "com.ubisoft.", "com.heroicgameslauncher.", "com.codeweavers.", "com.isaacmarovitz.whisky", "io.playcover.", "org.prismlauncher.", "com.mojang.", "net.minecraft", "com.roblox.", "io.itch."]) { return .game }
    if machines || starts(["com.parallels.", "com.vmware.", "com.utmapp.", "org.virtualbox.", "com.docker.", "dev.kdrag0n.", "dev.orbstack", "io.podman"]) { return .machine }
    if starts(["com.electron.ollama", "com.ollama", "ai.ollama", "ai.elementlabs.", "com.lmstudio", "jan.ai.", "ai.jan.", "io.gpt4all", "ai.gpt4all", "com.liuliu.draw-things", "com.diffusionbee", "app.msty"]) { return .model }
    let opens = (info["CFBundleURLTypes"] as? [[String: Any]] ?? []).flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }
    return opens.contains("https") && opens.contains("http") ? .browser : nil
}
/// 应用包里内嵌的程序：登录项、扩展、后台助手。只要编号，不要名字。
func embedded(_ app: URL) -> [String: String] {
    var out: [String: String] = [:]
    // 很多应用都带着同一个的，不能算谁的
    let common = ["com.apple.", "org.sparkle-project.", "com.github.", "org.chromium.", "org.electronjs.", "com.google.keystone", "com.microsoft.autoupdate", "com.microsoft.update"]
    func note(_ id: String?, _ what: String) {
        guard let low = id?.lowercased(), low.split(separator: ".").count >= 3, low.wholeMatch(of: #/[a-z0-9._-]+/#) != nil, !common.contains(where: low.hasPrefix) else { return }
        if out[low] == nil { out[low] = what }
    }
    func look(_ bundle: URL, _ depth: Int) {
        let inside = FileManager.default.fileExists(atPath: bundle.path + "/Contents") ? bundle.appendingPathComponent("Contents") : bundle
        let places = [("PlugIns", say("扩展", "extension")), ("Extensions", say("扩展", "extension")), ("Library/SystemExtensions", say("扩展", "extension")), ("Library/QuickLook", say("扩展", "extension")), ("Library/Spotlight", say("扩展", "extension")), ("Library/LoginItems", say("登录项", "login item")), ("XPCServices", say("辅助程序", "helper")), ("Helpers", say("辅助程序", "helper")), ("MacOS", say("辅助程序", "helper")), ("Resources", say("辅助程序", "helper")), ("Frameworks", say("辅助程序", "helper"))]
        for (place, what) in places {
            let folder = inside.appendingPathComponent(place)
            for name in names(in: folder.path) {
                let one = folder.appendingPathComponent(name)
                switch one.pathExtension {
                case "app", "appex", "xpc", "systemextension", "qlgenerator", "mdimporter", "bundle":
                    if one.pathExtension != "bundle" || place != "Resources" { note(bundleID(one), what) }
                    if depth > 0 { look(one, depth - 1) }
                case "framework": if depth > 0 { look(one.appendingPathComponent("Versions/Current"), depth - 1) }
                default: break
                }
            }
        }
        for folder in ["Library/LaunchAgents", "Library/LaunchDaemons"] {
            for name in names(in: inside.path + "/" + folder) where name.hasSuffix(".plist") { note(NSDictionary(contentsOfFile: "\(inside.path)/\(folder)/\(name)")?["Label"] as? String, say("后台助手", "background helper")) }
        }
        // 这里放的是光秃秃的程序，文件名就是编号
        for name in names(in: inside.path + "/Library/LaunchServices") { note(name, say("后台助手", "background helper")) }
    }
    look(app, 2)
    return out
}
/// 清单里写的能放心给用户看的：主目录里点开头的只认一层，放密钥、终端设置和大家公用的不碰。
func safeDot(_ path: String) -> Bool {
    guard path.hasPrefix(home + "/.") else { return false }
    let parts = path.dropFirst(home.count + 1).split(separator: "/").map { $0.lowercased() }
    let (first, second) = (parts[0], parts.count > 1 ? parts[1] : "")
    if [".config", ".cache"].contains(first) { return !second.isEmpty && second != "." }
    if first == ".local" { return ["share", "state"].contains(second) && parts.count > 2 }
    let off = [".ssh", ".gnupg", ".aws", ".azure", ".kube", ".trash", ".netrc", ".npmrc", ".npm", ".cfusertextencoding", ".ds_store", ".password-store", ".docker", ".cargo", ".rustup", ".gradle", ".m2", ".android", ".gem", ".vim", ".oh-my-zsh", ".profile", ".claude", ".codex", ".gemini", ".git"]
    return first.count > 2 && !off.contains(first) && ![".zsh", ".bash", ".git", ".claude."].contains { first.hasPrefix($0) }
}
/// 只许动这些地方，别的一律不碰。
func safe(_ path: String) -> Bool {
    let parts = path.split(separator: "/")
    guard path.hasPrefix("/"), !parts.contains(".."), !parts.contains(".") else { return false }
    if path.hasSuffix(".app") { return path.hasPrefix(root + "/Applications/") || path.hasPrefix(home + "/Applications/") }
    if path.hasPrefix(home + "/Library/") { return path.dropFirst(home.count).split(separator: "/").count >= 3 }
    return path.hasPrefix(root + "/Library/") && path.dropFirst(root.count).split(separator: "/").count >= 3 || safeDot(path)
}
func leftovers(_ url: URL, others: [URL], book: [String: [[String: Any]]]?) -> [Item] {
    guard let id = bundleID(url), id.contains("."), !id.hasPrefix("com.apple.") else { return [] }
    let title = appTitle(url)
    let plain = url.deletingPathExtension().lastPathComponent
    let rest = others.filter { $0.path != url.path }.compactMap { app in bundleID(app).map { (id: $0.lowercased(), url: app) } }
    let low = id.lowercased()
    // 装了两份，数据是一起用的
    let copy = rest.contains { $0.id == low }
    let base = { (file: String) -> String in
        let base = file.lowercased()
        return [".plist", ".savedstate", ".binarycookies", ".app", ".lockfile"].first { base.hasSuffix($0) }.map { String(base.dropLast($0.count)) } ?? base
    }
    // 编号在它下面的另一个应用，例如测试版，不算它的
    let mine = { (file: String) -> Bool in
        let base = base(file)
        guard base == low || base.hasPrefix(low + ".") || base.hasSuffix("." + low) && base.contains("group") else { return false }
        return !rest.contains { $0.id.hasPrefix(low + ".") && (base == $0.id || base.hasPrefix($0.id + ".")) }
    }
    let (team, groups, machines) = signature(url)
    let kind = dear(url, id, machines: machines)
    let helpers = embedded(url).filter { one in one.key != low && !rest.contains { $0.id == one.key } }
    /// 别的应用里也带着同一个的；对上了才去查，免得每次都翻遍。
    var users: [String: String?] = [:]
    func user(_ helper: String) -> String? {
        if let known = users[helper] { return known }
        let one = rest.first { embedded($0.url)[helper] != nil }.map { appTitle($0.url) }
        users[helper] = .some(one)
        return one
    }

    var out: [Item] = []
    var seen = Set<String>()
    func add(_ path: String, _ what: String, _ sort: Item.Sort, _ proof: String, light: Bool = false) {
        guard safe(path), seen.insert(path).inserted else { return }
        let shared = copy && sort != .shared
        out.append(Item(path: path, what: what, sort: shared ? .shared : sort, proof: shared ? say("这个应用装了两份，另一份还在用", "You have two copies of this app and the other one still uses it") : proof, dear: light ? nil : kind, light: light))
    }
    let (data, cache, logs) = (say("数据", "Data"), say("缓存", "Cache"), say("日志", "Logs"))
    let (login, helper) = (say("登录时启动", "Starts at login"), say("后台助手", "Background helper"))
    let folders: [(String, String, Bool)] = [
        ("Application Support", data, false), ("Containers", data, false), ("Application Scripts", say("脚本", "Scripts"), true), ("Preferences", say("设置", "Settings"), true), ("Preferences/ByHost", say("设置", "Settings"), true),
        ("Caches", cache, true), ("HTTPStorages", cache, true), ("WebKit", say("网页数据", "Web data"), false), ("Cookies", say("网页数据", "Web data"), false), ("Logs", logs, true), ("Logs/DiagnosticReports", logs, true),
        ("Saved Application State", say("窗口状态", "Window state"), true), ("LaunchAgents", login, true), ("LaunchDaemons", helper, true), ("PrivilegedHelperTools", helper, true),
    ]
    for library in [home + "/Library", root + "/Library"] {
        for (folder, what, light) in folders {
            for file in (try? files.contentsOfDirectory(atPath: "\(library)/\(folder)")) ?? [] {
                let path = "\(library)/\(folder)/\(file)"
                if mine(file) { add(path, what, .own, base(file) == low ? say("名字就是它的编号", "Named exactly like its app ID") : say("名字里带着它的编号", "Its app ID is in the name"), light: light) }
                else if let inner = helpers[base(file)] {
                    if let other = user(base(file)) { add(path, what, .shared, say("“\(other)”里也有同一个\(inner)", "“\(other)” contains the same \(inner)"), light: light) }
                    else { add(path, what, .maybe, say("编号和它里面的\(inner)一样", "Same ID as a \(inner) inside the app"), light: light) }
                } else if ["Application Support", "Caches", "Logs"].contains(folder), file.count > 2, [title, plain].contains(where: { $0.lowercased() == file.lowercased() }) {
                    add(path, what, .maybe, say("只有名字一样，先看看是不是它的", "Only the name matches, so check it first"), light: light)
                } else if folder == "LaunchAgents" || folder == "LaunchDaemons", let job = NSDictionary(contentsOfFile: path) {
                    // 名字看不出来，但启动的就是这个应用里的东西
                    let program = (job["Program"] as? String) ?? (job["ProgramArguments"] as? [String])?.first ?? ""
                    if program.hasPrefix(url.path + "/") { add(path, what, .own, say("启动的就是这个应用", "It launches this very app"), light: true) }
                }
            }
        }
    }
    // 查签名一个要两三百毫秒，有共用文件夹时才查，一起查
    var shared: [String: String] = [:]
    if team != nil, !groups.isEmpty {
        let lock = NSLock()
        DispatchQueue.concurrentPerform(iterations: rest.count) { n in
            let one = signature(rest[n].url)
            if one.team == team { lock.withLock { for group in one.groups { shared[group] = appTitle(rest[n].url) } } }
        }
    }
    for group in groups where here("\(home)/Library/Group Containers/\(group)") {
        let path = "\(home)/Library/Group Containers/\(group)"
        if let other = shared[group] { add(path, data, .shared, say("“\(other)”也在用", "“\(other)” uses it too")) } else { add(path, data, .own, say("它的签名里写着这个文件夹", "Listed in the app’s own signature")) }
    }
    // Homebrew 的公开清单是第二个证人，只当线索
    if let book {
        var theirs: [(path: String, name: String)] = []
        for one in rest { for path in recipes(one.url, one.id, book).flatMap(swept) { theirs.append((path, appTitle(one.url))) } }
        for pattern in recipes(url, id, book).flatMap(swept) {
            for path in spread(pattern) where safe(path) && !path.hasSuffix(".app") {
                let light = ["/Caches/", "/Logs/", "/Preferences/", "/Saved Application State/", "/HTTPStorages/"].contains(where: path.contains)
                let what = path.contains("/Caches/") ? cache : path.contains("/Logs/") ? logs : path.contains("/Preferences/") ? say("设置", "Settings") : data
                let other = theirs.first { one in one.path == pattern || one.path.hasPrefix(path + "/") || path.hasPrefix(one.path + "/") }
                if let other { add(path, what, .shared, say("Homebrew 的清单里，“\(other.name)”也用它", "Homebrew’s list says “\(other.name)” uses it too"), light: light) }
                else { add(path, what, .maybe, say("Homebrew 的清单里写着是它的", "Homebrew’s list says it belongs to this app"), light: light) }
            }
        }
    }
    return out
}
/// 带 `*` 的展开成一个个真的在的。
func spread(_ pattern: String) -> [String] {
    guard pattern.contains(where: { "*?[".contains($0) }) else { return here(pattern) ? [pattern] : [] }
    var found = glob_t()
    defer { globfree(&found) }
    guard glob(pattern, GLOB_NOSORT, nil, &found) == 0 else { return [] }
    return (0..<Int(found.gl_pathc)).compactMap { found.gl_pathv[$0].map { String(cString: $0) } }
}
func plan(_ url: URL) throws -> [String: Any] {
    guard safe(url.path), !isAtlas(url), here(url.path) else { throw Problem("这个不能卸载", "This can’t be uninstalled") }
    let book = files.contents(atPath: caskFile.path).flatMap(caskBook)
    let app = Item(path: url.path, what: say("应用", "App"), sort: .own, proof: "")
    var out: [String: Any] = ["items": ([app] + leftovers(url, others: installed(), book: book)).map(\.story), "list": book != nil]
    switch brewed(url, Claims()) {
    case .no: break
    case .yes(let token, let command): out["brew"] = ["token": token, "command": command]
    case .unclear(let why): out["brew"] = ["why": why, "command": "brew list --cask"]
    }
    return out
}

// MARK: 移走，记下来，放回去

struct Moved: Codable { var from: String, to: String, admin: Bool, size: Int64? }
/// 一次卸载。
struct Past: Codable { var id: String, app: String, name: String, icon: String?, at: Double, items: [Moved] }
let journal = { dataFolder.appendingPathComponent("history.json") }
/// 读不出来和没有是两回事：读不出来就停下，不拿空的盖掉它。
func history() throws -> [Past] {
    guard here(journal().path) else { return [] }
    guard let data = try? Data(contentsOf: journal()), let all = try? JSONDecoder().decode([Past].self, from: data) else { throw Problem("以前的卸载记录读不出来，先停下，免得把它盖掉", "Your uninstall history couldn’t be read. Stopping here so it isn’t overwritten") }
    return all
}
func write(_ all: [Past]) throws {
    try files.createDirectory(at: dataFolder, withIntermediateDirectories: true)
    try JSONEncoder().encode(all).write(to: journal(), options: .atomic)
}
/// 看不了的当作还在。
func inTrash(_ one: Moved) -> Bool {
    var s = stat()
    return lstat(one.to, &s) == 0 || errno != ENOENT
}
func quit(_ url: URL) throws {
    let id = bundleID(url)
    let running = { NSWorkspace.shared.runningApplications.filter { $0.bundleURL?.path == url.path || id != nil && $0.bundleIdentifier == id } }
    running().forEach { $0.terminate() }
    for _ in 0..<60 where !running().isEmpty { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
    guard running().isEmpty else { throw Problem("“\(appTitle(url))”还开着，可能在等你保存。先退出它再卸", "“\(appTitle(url))” is still open and may be waiting for you to save. Quit it first") }
}
func fresh(_ path: String) -> String {
    let base = home + "/.Trash/" + (path as NSString).lastPathComponent
    guard here(base) else { return base }
    let (stem, ext) = ((base as NSString).deletingPathExtension, (base as NSString).pathExtension)
    return (2...).lazy.map { "\(stem) \($0)" + (ext.isEmpty ? "" : ".\(ext)") }.first { !here($0) }!
}
func toTrash(_ path: String) throws -> String {
    // 自检里不碰真的废纸篓
    guard root.isEmpty else { let to = fresh(path); try files.moveItem(atPath: path, toPath: to); return to }
    var to: NSURL?
    try files.trashItem(at: URL(fileURLWithPath: path), resultingItemURL: &to)
    return (to! as URL).path
}
func why(_ error: Error) -> String {
    let code = (error as NSError).code
    guard code == NSFileWriteNoPermissionError || code == NSFileReadNoPermissionError else { return explain(error) }
    return say("系统不让动。到“系统设置 › 隐私与安全性 › App 管理”里允许 Atlas，再试一次", "macOS blocked it. Allow Atlas in System Settings › Privacy & Security › App Management, then try again")
}
/// `app` 是这份清单属于哪个应用。只清数据时它也要先退出，不然边写边被移走。
/// 移一项说一项，也记一项：中途断了，移走的照样能放回去。
func remove(_ app: String, _ paths: [String], say tellIt: ([String: Any]) -> Void) throws {
    let url = URL(fileURLWithPath: app)
    guard !paths.isEmpty else { throw Problem("没有选东西", "Nothing selected") }
    guard app.hasSuffix(".app"), !isAtlas(url), (paths + [app]).allSatisfy(safe) else { throw Problem("有一项不在能动的地方", "One of the items is somewhere that must not be touched") }
    // Homebrew 装的由它自己卸，查不清的不硬删
    if paths.contains(app), brewed(url, Claims()) != .no { throw Problem("它可能是 Homebrew 装的，要用 Homebrew 卸", "Homebrew may have installed this, so uninstall it with Homebrew") }
    var all = try history()
    all.removeAll { !$0.items.contains(where: inTrash) }
    try quit(url)
    let icon = root.isEmpty ? picture(NSWorkspace.shared.icon(forFile: app), 56) : nil
    all.insert(Past(id: UUID().uuidString, app: app, name: appTitle(url), icon: icon, at: Date().timeIntervalSince1970 * 1000, items: []), at: 0)
    try write(all) // 写不进记录就不动手
    func note(_ one: Moved) { all[0].items.append(one); try? write(all); tellIt(["moved": one.from]) }
    var later: [String] = []
    for path in paths where here(path) {
        if root.isEmpty, path.contains("/LaunchAgents/") { _ = try? run("/bin/launchctl", ["bootout", "gui/\(getuid())", path]) }
        let size = measure(path).size
        do { note(Moved(from: path, to: try toTrash(path), admin: false, size: size)) }
        catch { if path.hasPrefix(home + "/") { tellIt(["failed": path, "why": why(error)]) } else { later.append(path) } }
    }
    // 要管理员的放到一起，只问一次密码
    if !later.isEmpty {
        tellIt(["asking": true])
        let plan = later.map { Moved(from: $0, to: fresh($0), admin: true, size: measure($0).size) }
        let before = all
        all[0].items += plan
        try write(all)
        all = before
        let stop = later.filter { $0.contains("/LaunchDaemons/") }.map { "/bin/launchctl bootout system \(quoted($0)) 2>/dev/null; " }.joined()
        var reason = say("系统不让动", "macOS blocked it")
        do { try asAdmin(stop + plan.map { "/bin/mv \(quoted($0.from)) \(quoted($0.to))" }.joined(separator: "; ") + "; true", why: say("卸载要管理员密码", "Uninstalling needs an admin password")) } catch { reason = explain(error) }
        // 真的没了才算
        for one in plan { if here(one.from) { tellIt(["failed": one.from, "why": reason]) } else { note(one) } }
    }
    if all[0].items.isEmpty { all.removeFirst() }
    try write(all)
    tellIt(["done": true, "gone": !here(app)])
}
/// 废纸篓清空了的不再列出来。
func pasts() throws -> [[String: Any]] {
    try history().compactMap { past in
        let left = past.items.filter(inTrash)
        guard !left.isEmpty else { return nil }
        return ["id": past.id, "name": past.name, "icon": past.icon ?? "", "at": past.at, "all": past.items.count, "left": left.count, "size": left.reduce(0) { $0 + ($1.size ?? 0) }, "unknown": left.contains { $0.size == nil }]
    }
}
/// 放回原来的地方。原来的位置有了新东西就不盖，那一项留在废纸篓里。
func restore(_ id: String) throws -> [String: Any] {
    var all = try history()
    guard let at = all.firstIndex(where: { $0.id == id }) else { throw Problem("没有这次卸载的记录", "No record of that uninstall") }
    var (back, lost, taken, stuck): (Int, Int, Int, Int) = (0, 0, 0, 0)
    var (keep, admin): ([Moved], [Moved]) = ([], [])
    for one in all[at].items {
        if !inTrash(one) { lost += 1; continue }
        if here(one.from) { taken += 1; keep.append(one); continue }
        if one.admin { admin.append(one); continue }
        do {
            try files.createDirectory(atPath: (one.from as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
            try files.moveItem(atPath: one.to, toPath: one.from)
            back += 1
        } catch { stuck += 1; keep.append(one) }
    }
    if !admin.isEmpty {
        _ = try? asAdmin(admin.map { "/bin/mv -n \(quoted($0.to)) \(quoted($0.from))" }.joined(separator: "; ") + "; true", why: say("放回去要管理员密码", "Putting it back needs an admin password"))
        for one in admin { if here(one.from) { back += 1 } else { stuck += 1; keep.append(one) } }
    }
    if keep.isEmpty { all.remove(at: at) } else { all[at].items = keep }
    try write(all)
    return ["back": back, "lost": lost, "taken": taken, "stuck": stuck]
}

// MARK: 列应用

/// 先给名字，大小和图标一个个来。
func list() -> Never {
    let running = Set(NSWorkspace.shared.runningApplications.compactMap { $0.bundleURL?.path })
    let all = installed().filter { !isAtlas($0) && !(bundleID($0) ?? "com.apple.").hasPrefix("com.apple.") }
    let claims = Claims()
    tell(["apps": all.map { url -> [String: Any] in
        let info = plist(url)
        var one: [String: Any] = ["path": url.path, "id": info["CFBundleIdentifier"] as? String ?? "", "name": appTitle(url), "find": searchable(appTitle(url)), "running": running.contains(url.path), "version": info["CFBundleShortVersionString"] as? String ?? info["CFBundleVersion"] as? String ?? ""]
        if let used = NSMetadataItem(url: url)?.value(forAttribute: "kMDItemLastUsedDate") as? Date { one["used"] = used.timeIntervalSince1970 * 1000 }
        if here(url.path + "/Contents/_MASReceipt/receipt") { one["by"] = "store" } else if case .yes = brewed(url, claims) { one["by"] = "brew" }
        return one
    }])
    let sizing = DispatchGroup()
    DispatchQueue.global(qos: .userInitiated).async(group: sizing) {
        DispatchQueue.concurrentPerform(iterations: all.count) { n in
            var one: [String: Any] = ["path": all[n].path]
            one["size"] = measure(all[n].path).size
            tell(one)
        }
    }
    for url in all { tell(["path": url.path, "icon": picture(NSWorkspace.shared.icon(forFile: url.path), 56) ?? ""]) }
    sizing.wait()
    tell(["done": true])
    exit(0)
}
switch CommandLine.arguments.dropFirst().first {
case "apps": list()
case "remove":
    do {
        guard CommandLine.arguments.count > 2, let line = readLine(), let paths = try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: [String]] else { give(up: "input") }
        try remove(CommandLine.arguments[2], paths["paths"] ?? [], say: tell)
        exit(0)
    } catch { give(up: explain(error)) }
default:
    once([
        "icon": { args in picture(NSWorkspace.shared.icon(forFile: args[0]), 128) ?? "" },
        "plan": { args in try plan(URL(fileURLWithPath: args[0])) },
        "history": { _ in try pasts() },
        "restore": { args in try restore(args[0]) },
        // 自检：在给的空文件夹里搭一套假的，真的应用和废纸篓都不碰
        "check": { args in try check(args[0]) },
    ])
}
