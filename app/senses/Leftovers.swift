// 一个应用在电脑里留下了什么，凭什么说是它的。只找，不动。
import AppKit

enum Leftovers {
    /// 里面可能有用户自己的东西，编号对得上也不预先勾。
    enum Dear: String {
        case games, machines, models, browser
        static func named(_ file: String) -> Dear? {
            let low = file.lowercased()
            switch (low as NSString).pathExtension {
            case "gguf", "ggml", "safetensors", "ckpt": return .models
            case "pvm", "utm", "vmwarevm", "vmdk", "qcow2", "vdi", "vhdx", "hdd": return .machines
            default: break
            }
            if ["steamapps", "drive_c"].contains(low) { return .games }
            return ["login data", "places.sqlite", "logins.json"].contains(low) ? .browser : nil
        }
        /// 整个应用就是干这个的，它的数据一律不预先勾。
        static func whole(_ url: URL, _ id: String, machines: Bool) -> Dear? {
            let (info, low) = (Installed.plist(url), id.lowercased())
            let starts = { (all: [String]) in all.contains { low.hasPrefix($0) } }
            if (info["LSApplicationCategoryType"] as? String)?.contains("game") == true || starts(["com.valvesoftware.", "com.epicgames.", "com.gog.", "net.battle.", "com.blizzard.", "com.riotgames.", "com.ea.", "com.ubisoft.", "com.heroicgameslauncher.", "com.codeweavers.", "com.isaacmarovitz.whisky", "io.playcover.", "org.prismlauncher.", "com.mojang.", "net.minecraft", "com.roblox.", "io.itch."]) { return .games }
            if machines || starts(["com.parallels.", "com.vmware.", "com.utmapp.", "org.virtualbox.", "com.docker.", "dev.kdrag0n.", "dev.orbstack", "io.podman"]) { return .machines }
            if starts(["com.electron.ollama", "com.ollama", "ai.ollama", "ai.elementlabs.", "com.lmstudio", "jan.ai.", "ai.jan.", "io.gpt4all", "ai.gpt4all", "com.liuliu.draw-things", "com.diffusionbee", "app.msty"]) { return .models }
            let opens = (info["CFBundleURLTypes"] as? [[String: Any]] ?? []).flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }
            return opens.contains("https") && opens.contains("http") ? .browser : nil
        }
    }
    struct Item {
        enum Sort: String { case own, maybe, shared }
        let path: String
        /// 是什么，例如 `settings`。
        let what: String
        let sort: Sort
        /// 凭什么说是它的：`{kind, by, inner}`，由工具写成话。
        let proof: [String: String]
        /// 不看里面就知道不能替用户勾的。
        var dear: Dear?
        /// 缓存、日志这些，丢了也不心疼；只看里面有没有模型和虚拟机。
        var light = false
        func story(open: Bool, stopped: () -> Bool) -> [String: Any] {
            var found = dear
            let size = Disk.measure(path, open: open, stopped: stopped) { if found == nil { found = Dear.named($0) } }
            let app = path.hasSuffix(".app")
            var one: [String: Any] = ["path": path, "what": what, "sort": sort.rawValue, "proof": proof, "admin": !path.hasPrefix(Disk.home) && !Disk.files.isDeletableFile(atPath: path)]
            if let size { one["size"] = size }
            if let found, !app { one["dear"] = found.rawValue }
            // 没看过里面的也不勾：里面有什么说不准
            one["sure"] = sort == .own && (app || found == nil && size != nil)
            return one
        }
    }

    /// 应用包里内嵌的程序：登录项、扩展、后台助手。只要编号，不要名字。
    static func embedded(_ app: URL) -> [String: String] {
        var out: [String: String] = [:]
        // 很多应用都带着同一个的，不能算谁的
        let common = ["com.apple.", "org.sparkle-project.", "com.github.", "org.chromium.", "org.electronjs.", "com.google.keystone", "com.microsoft.autoupdate", "com.microsoft.update"]
        func note(_ id: String?, _ what: String) {
            guard let low = id?.lowercased(), low.split(separator: ".").count >= 3, low.wholeMatch(of: #/[a-z0-9._-]+/#) != nil, !common.contains(where: low.hasPrefix) else { return }
            if out[low] == nil { out[low] = what }
        }
        func look(_ bundle: URL, _ depth: Int) {
            let inside = Disk.files.fileExists(atPath: bundle.path + "/Contents") ? bundle.appendingPathComponent("Contents") : bundle
            let places = [("PlugIns", "extension"), ("Extensions", "extension"), ("Library/SystemExtensions", "extension"), ("Library/QuickLook", "extension"), ("Library/Spotlight", "extension"), ("Library/LoginItems", "login"), ("XPCServices", "helper"), ("Helpers", "helper"), ("MacOS", "helper"), ("Resources", "helper"), ("Frameworks", "helper")]
            for (place, what) in places {
                let folder = inside.appendingPathComponent(place)
                for name in Disk.names(in: folder.path) {
                    let one = folder.appendingPathComponent(name)
                    switch one.pathExtension {
                    case "app", "appex", "xpc", "systemextension", "qlgenerator", "mdimporter", "bundle":
                        if one.pathExtension != "bundle" || place != "Resources" { note(Installed.id(one), what) }
                        if depth > 0 { look(one, depth - 1) }
                    case "framework": if depth > 0 { look(one.appendingPathComponent("Versions/Current"), depth - 1) }
                    default: break
                    }
                }
            }
            for folder in ["Library/LaunchAgents", "Library/LaunchDaemons"] {
                for name in Disk.names(in: inside.path + "/" + folder) where name.hasSuffix(".plist") { note(NSDictionary(contentsOfFile: "\(inside.path)/\(folder)/\(name)")?["Label"] as? String, "background") }
            }
            // 这里放的是光秃秃的程序，文件名就是编号
            for name in Disk.names(in: inside.path + "/Library/LaunchServices") { note(name, "background") }
        }
        look(app, 2)
        return out
    }
    /// 清单里写的能放心给用户看的：主目录里点开头的只认一层，放密钥、终端设置和大家公用的不碰。
    private static func safeDot(_ path: String) -> Bool {
        guard path.hasPrefix(Disk.home + "/.") else { return false }
        let parts = path.dropFirst(Disk.home.count + 1).split(separator: "/").map { $0.lowercased() }
        let (first, second) = (parts[0], parts.count > 1 ? parts[1] : "")
        if [".config", ".cache"].contains(first) { return !second.isEmpty && second != "." }
        if first == ".local" { return ["share", "state"].contains(second) && parts.count > 2 }
        let off = [".ssh", ".gnupg", ".aws", ".azure", ".kube", ".trash", ".netrc", ".npmrc", ".npm", ".cfusertextencoding", ".ds_store", ".password-store", ".docker", ".cargo", ".rustup", ".gradle", ".m2", ".android", ".gem", ".vim", ".oh-my-zsh", ".profile", ".claude", ".codex", ".gemini", ".git"]
        return first.count > 2 && !off.contains(first) && ![".zsh", ".bash", ".git", ".claude."].contains { first.hasPrefix($0) }
    }
    /// 只许动这些地方，别的一律不碰。
    static func safe(_ path: String) -> Bool {
        let parts = path.split(separator: "/")
        guard path.hasPrefix("/"), !parts.contains(".."), !parts.contains(".") else { return false }
        if path.hasSuffix(".app") { return path.hasPrefix(Disk.root + "/Applications/") || path.hasPrefix(Disk.home + "/Applications/") }
        if path.hasPrefix(Disk.home + "/Library/") { return path.dropFirst(Disk.home.count).split(separator: "/").count >= 3 }
        return path.hasPrefix(Disk.root + "/Library/") && path.dropFirst(Disk.root.count).split(separator: "/").count >= 3 || safeDot(path)
    }

    static func of(_ url: URL, others: [URL], book: Recipes.Book?) -> [Item] {
        guard let id = Installed.id(url), id.contains("."), !id.hasPrefix("com.apple.") else { return [] }
        let title = appTitle(url)
        let plain = url.deletingPathExtension().lastPathComponent
        let rest = others.filter { $0.path != url.path }.compactMap { app in Installed.id(app).map { (id: $0.lowercased(), url: app) } }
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
        let (team, groups, machines) = Installed.signature(url)
        let kind = Dear.whole(url, id, machines: machines)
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
        func add(_ path: String, _ what: String, _ sort: Item.Sort, _ proof: [String: String], light: Bool = false) {
            guard safe(path), seen.insert(path).inserted else { return }
            let shared = copy && sort != .shared
            out.append(Item(path: path, what: what, sort: shared ? .shared : sort, proof: shared ? ["kind": "copy"] : proof, dear: light ? nil : kind, light: light))
        }
        let folders: [(String, String, Bool)] = [
            ("Application Support", "data", false), ("Containers", "data", false), ("Application Scripts", "scripts", true), ("Preferences", "settings", true), ("Preferences/ByHost", "settings", true),
            ("Caches", "cache", true), ("HTTPStorages", "cache", true), ("WebKit", "web", false), ("Cookies", "web", false), ("Logs", "logs", true), ("Logs/DiagnosticReports", "logs", true),
            ("Saved Application State", "window", true), ("LaunchAgents", "login", true), ("LaunchDaemons", "helper", true), ("PrivilegedHelperTools", "helper", true),
        ]
        for library in [Disk.home + "/Library", Disk.root + "/Library"] {
            for (folder, what, light) in folders {
                for file in (try? Disk.files.contentsOfDirectory(atPath: "\(library)/\(folder)")) ?? [] {
                    let path = "\(library)/\(folder)/\(file)"
                    if mine(file) { add(path, what, .own, ["kind": base(file) == low ? "id" : "idIn"], light: light) }
                    else if let inner = helpers[base(file)] {
                        if let other = user(base(file)) { add(path, what, .shared, ["kind": "sameInner", "by": other, "inner": inner], light: light) }
                        else { add(path, what, .maybe, ["kind": "inner", "inner": inner], light: light) }
                    } else if ["Application Support", "Caches", "Logs"].contains(folder), file.count > 2, [title, plain].contains(where: { $0.lowercased() == file.lowercased() }) {
                        add(path, what, .maybe, ["kind": "name"], light: light)
                    } else if folder == "LaunchAgents" || folder == "LaunchDaemons", let job = NSDictionary(contentsOfFile: path) {
                        // 名字看不出来，但启动的就是这个应用里的东西
                        let program = (job["Program"] as? String) ?? (job["ProgramArguments"] as? [String])?.first ?? ""
                        if program.hasPrefix(url.path + "/") { add(path, what, .own, ["kind": "starts"], light: true) }
                    }
                }
            }
        }
        // 查签名一个要两三百毫秒，有共用文件夹时才查，一起查
        var shared: [String: String] = [:]
        if team != nil, !groups.isEmpty {
            let lock = NSLock()
            DispatchQueue.concurrentPerform(iterations: rest.count) { n in
                let one = Installed.signature(rest[n].url)
                if one.team == team { lock.withLock { for group in one.groups { shared[group] = appTitle(rest[n].url) } } }
            }
        }
        for group in groups where Disk.here("\(Disk.home)/Library/Group Containers/\(group)") {
            let path = "\(Disk.home)/Library/Group Containers/\(group)"
            if let other = shared[group] { add(path, "data", .shared, ["kind": "group", "by": other]) } else { add(path, "data", .own, ["kind": "signature"]) }
        }
        // Homebrew 的公开清单是第二个证人，只当线索
        if let book {
            var theirs: [(path: String, name: String)] = []
            for one in rest { for path in Recipes.of(one.url, one.id, book).flatMap(Recipes.swept) { theirs.append((path, appTitle(one.url))) } }
            for pattern in Recipes.of(url, id, book).flatMap(Recipes.swept) {
                for path in spread(pattern) where safe(path) && !path.hasSuffix(".app") {
                    let light = ["/Caches/", "/Logs/", "/Preferences/", "/Saved Application State/", "/HTTPStorages/"].contains(where: path.contains)
                    let what = path.contains("/Caches/") ? "cache" : path.contains("/Logs/") ? "logs" : path.contains("/Preferences/") ? "settings" : "data"
                    let other = theirs.first { one in one.path == pattern || one.path.hasPrefix(path + "/") || path.hasPrefix(one.path + "/") }
                    if let other { add(path, what, .shared, ["kind": "listShared", "by": other.name], light: light) }
                    else { add(path, what, .maybe, ["kind": "list"], light: light) }
                }
            }
        }
        return out
    }
    /// 带 `*` 的展开成一个个真的在的。
    private static func spread(_ pattern: String) -> [String] {
        guard pattern.contains(where: { "*?[".contains($0) }) else { return Disk.here(pattern) ? [pattern] : [] }
        var found = glob_t()
        defer { globfree(&found) }
        guard glob(pattern, GLOB_NOSORT, nil, &found) == 0 else { return [] }
        return (0..<Int(found.gl_pathc)).compactMap { found.gl_pathv[$0].map { String(cString: $0) } }
    }
    /// 应用自己和它留下的。`casks` 是下载好的清单，没有也行。
    static func find(_ app: String, casks: URL) throws -> (items: [Item], listed: Bool) {
        let url = URL(fileURLWithPath: app)
        guard app.hasSuffix(".app"), safe(app), !Installed.isAtlas(url), Installed.id(url)?.hasPrefix("com.apple.") != true else { throw Trouble("denied:app") }
        guard Disk.here(app) else { throw Trouble("gone:\(app)") }
        let others = Installed.all()
        let book = Recipes.read(casks, for: others)
        return ([Item(path: app, what: "app", sort: .own, proof: ["kind": "app"])] + of(url, others: others, book: book), book != nil)
    }

    /// 找出来过的，按工具和应用。移走以前照这个核对：工具只能动给它看过的。
    private static var known: [String: Set<String>] = [:]
    private static let lock = NSLock()
    static func remember(_ tool: String, _ app: String, _ items: [Item]) { lock.withLock { known["\(tool)\n\(app)"] = Set(items.map(\.path)) } }
    /// 程序中间退出过就忘了，重新找一遍。
    static func allowed(_ tool: String, _ app: String, casks: URL) throws -> Set<String> {
        if let all = lock.withLock({ known["\(tool)\n\(app)"] }) { return all }
        let items = try find(app, casks: casks).items
        remember(tool, app, items)
        return Set(items.map(\.path))
    }
}

/// `{app, list}`：`list` 是先下载 Homebrew 的公开清单，认得更准。
func leftovers(_ job: Job) throws -> Any {
    let (app, casks) = (try job.text("app"), Recipes.file(job))
    if job.data["list"] as? Bool == true, !waiting(job, { await Recipes.fetch(casks) }) { throw Trouble("failed:connect") }
    let (items, listed) = try Leftovers.find(app, casks: casks)
    Leftovers.remember(job.tool, app, items)
    let (open, lock) = (Disk.open(), NSLock())
    var stories = [[String: Any]](repeating: [:], count: items.count)
    DispatchQueue.concurrentPerform(iterations: items.count) { n in
        let one = items[n].story(open: open) { job.stopped }
        lock.withLock { stories[n] = one }
    }
    var out: [String: Any] = ["items": stories, "list": listed]
    switch brewed(URL(fileURLWithPath: app), Claims()) {
    case .no: break
    case .yes(let token, let command): out["brew"] = ["token": token, "command": command]
    case .unclear(let why): out["brew"] = ["why": why, "command": "brew list --cask"]
    }
    return out
}
