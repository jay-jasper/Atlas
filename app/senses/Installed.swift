// 装了哪些应用：在哪、谁签的名、多大、是不是 Homebrew 装的，和 Homebrew 的公开清单里怎么写它。
import AppKit
import Security

enum Disk {
    /// 自检时换成假的文件夹，平时不动。
    static var home = NSHomeDirectory()
    static var root = ""
    static var files: FileManager { .default }

    static func here(_ path: String) -> Bool { (try? files.attributesOfItem(atPath: path)) != nil }
    static func names(in folder: String) -> [String] { ((try? files.contentsOfDirectory(atPath: folder)) ?? []).filter { !$0.hasPrefix(".") } }
    /// 没有“完全磁盘访问”时，看别的应用的容器系统会弹窗，也量不出来，就不去看。只试着打开，不读内容。
    static var open = {
        let file = Darwin.open(home + "/Library/Application Support/com.apple.TCC/TCC.db", O_RDONLY)
        if file >= 0 { close(file) }
        return file >= 0
    }
    /// 占多大，顺便让 `each` 看每个名字。量不到是空的，不写 0。
    static func measure(_ path: String, open: Bool, stopped: () -> Bool = { false }, each: (String) -> Void = { _ in }) -> Int64? {
        var s = stat()
        let shut = !open && ["/Containers/", "/Group Containers/"].contains { path.hasPrefix(home + "/Library" + $0) }
        guard !shut, lstat(path, &s) == 0 else { return nil }
        each((path as NSString).lastPathComponent)
        guard s.st_mode & S_IFMT == S_IFDIR else { return Int64(s.st_blocks) * 512 }
        let start = strdup(path)
        defer { free(start) }
        guard let list = fts_open([start, nil], FTS_PHYSICAL | FTS_NOCHDIR | FTS_XDEV, nil) else { return nil }
        defer { fts_close(list) }
        var total: Int64 = 0
        while let one = fts_read(list) {
            if one.pointee.fts_info == FTS_DNR, one.pointee.fts_level == 0 { return nil }
            guard one.pointee.fts_info != FTS_DP, let s = one.pointee.fts_statp else { continue }
            if one.pointee.fts_info == FTS_D, stopped() { return nil }
            total += Int64(s.pointee.st_blocks) * 512
            each((String(cString: one.pointee.fts_path) as NSString).lastPathComponent)
        }
        return total
    }
}

enum Installed {
    /// 不用 `Bundle`，它会记住旧的。最后一种是装在 Mac 上的 iPhone 应用。
    static func plist(_ bundle: URL) -> [String: Any] {
        ["Contents/Info.plist", "Info.plist", "WrappedBundle/Info.plist"].lazy.compactMap { NSDictionary(contentsOf: bundle.appendingPathComponent($0)) as? [String: Any] }.first ?? [:]
    }
    static func id(_ bundle: URL) -> String? { plist(bundle)["CFBundleIdentifier"] as? String }
    /// Atlas 自己不在这里卸，也不替它找新版本。
    static func isAtlas(_ url: URL) -> Bool { id(url)?.hasPrefix("dev.atlas.app") == true }

    static func all() -> [URL] {
        ["\(Disk.root)/Applications", "\(Disk.root)/Applications/Utilities", Disk.home + "/Applications"].flatMap { folder in
            Disk.names(in: folder).flatMap { name -> [URL] in
                let url = URL(fileURLWithPath: folder).appendingPathComponent(name)
                if name.hasSuffix(".app") { return [url] }
                // 有的应用放在自己的文件夹里
                var folder: ObjCBool = false
                guard name != "Utilities", Disk.files.fileExists(atPath: url.path, isDirectory: &folder), folder.boolValue else { return [] }
                return Disk.names(in: url.path).filter { $0.hasSuffix(".app") }.map { url.appendingPathComponent($0) }
            }
        }.filter { !$0.resolvingSymlinksInPath().path.hasPrefix("/System/") }
    }
    /// 签名里写的开发者编号，它跟别的应用共用的文件夹，和它能不能开虚拟机。只读，不查签名对不对。
    static func signature(_ url: URL) -> (team: String?, groups: [String], machines: Bool) {
        var code: SecStaticCode?
        var info: CFDictionary?
        guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code, SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess, let d = info as? [String: Any] else { return (nil, [], false) }
        let rights = d[kSecCodeInfoEntitlementsDict as String] as? [String: Any]
        let machines = ["com.apple.security.virtualization", "com.apple.security.hypervisor"].contains { rights?[$0] as? Bool == true }
        return (d[kSecCodeInfoTeamIdentifier as String] as? String, rights?["com.apple.security.application-groups"] as? [String] ?? [], machines)
    }
    static func isFromStore(_ url: URL) -> Bool { Disk.here(url.path + "/Contents/_MASReceipt/receipt") }
    /// 用来找的：名字、全拼、首字母。
    static func searchable(_ text: String) -> String {
        let latin = NSMutableString(string: text)
        CFStringTransform(latin, nil, kCFStringTransformMandarinLatin, false)
        CFStringTransform(latin, nil, kCFStringTransformStripCombiningMarks, false)
        let words = (latin as String).lowercased().split { !$0.isLetter && !$0.isNumber }
        return "\(text.lowercased())\n\(words.joined())\n\(words.compactMap(\.first).map(String.init).joined())"
    }
    static func about(_ url: URL, _ claims: Claims) -> [String: Any] {
        let info = plist(url)
        var one: [String: Any] = ["path": url.path, "id": info["CFBundleIdentifier"] as? String ?? "", "name": appTitle(url), "version": info["CFBundleShortVersionString"] as? String ?? info["CFBundleVersion"] as? String ?? ""]
        if let used = NSMetadataItem(url: url)?.value(forAttribute: "kMDItemLastUsedDate") as? Date { one["used"] = used.timeIntervalSince1970 * 1000 }
        if isFromStore(url) { one["by"] = "store" } else if case .yes = brewed(url, claims) { one["by"] = "brew" }
        return one
    }
    /// 工具给的位置得是个应用包。
    static func bundle(_ path: String) throws -> URL {
        let url = URL(fileURLWithPath: path).standardizedFileURL
        guard url.pathExtension == "app", id(url) != nil else { throw Trouble("gone:\(path)") }
        return url
    }
}

/// 自己装的应用，不算系统自带的和 Atlas。大小和图标慢，用 `apps.details` 另外要。
func installedApps(_ job: Job) throws -> Any {
    let running = Set(NSWorkspace.shared.runningApplications.compactMap { $0.bundleURL?.path })
    let claims = Claims()
    return Installed.all().filter { !Installed.isAtlas($0) && !(Installed.id($0) ?? "com.apple.").hasPrefix("com.apple.") }.map { url in
        let one = Installed.about(url, claims)
        return one.merging(["find": Installed.searchable(one["name"] as! String), "running": running.contains(url.path)]) { $1 }
    }
}
/// `{paths, icon, size}`：量好一个、画好一个就说。
func appDetails(_ job: Job) throws -> Any? {
    let all = (job.data["paths"] as? [String] ?? []).filter { $0.hasSuffix(".app") }
    let (side, batch, sizing) = (min(job.data["icon"] as? Double ?? 0, 256), Batch(job), DispatchGroup())
    if job.data["size"] as? Bool == true {
        DispatchQueue.global(qos: .userInitiated).async(group: sizing) {
            DispatchQueue.concurrentPerform(iterations: all.count) { n in
                if !job.stopped, let size = Disk.measure(all[n], open: true, stopped: { job.stopped }) { batch.add(["path": all[n], "size": size]) }
            }
        }
    }
    if side > 0 {
        for path in all where !job.stopped && Disk.here(path) {
            autoreleasepool { if let icon = picture(NSWorkspace.shared.icon(forFile: path), side) { batch.add(["path": path, "icon": icon]) } }
        }
    }
    sizing.wait()
    batch.flush()
    return nil
}
func appInfo(_ job: Job) throws -> Any {
    let url = try Installed.bundle(job.text("path"))
    let (team, _, _) = Installed.signature(url)
    var one = Installed.about(url, Claims())
    one["build"] = Installed.plist(url)["CFBundleVersion"] as? String ?? ""
    if let team { one["team"] = team }
    return one
}

/// 攒一小会儿再一起说，免得一下来几百条。
final class Batch {
    private let job: Job
    private let lock = NSLock()
    private var all: [Any] = []
    init(_ job: Job) { self.job = job }
    func add(_ one: Any) {
        guard lock.withLock({ all.append(one); return all.count == 1 }) else { return }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.12) { self.flush() }
    }
    /// 说的时候也锁着：不然做完了，最后几条还没说出去。
    func flush() {
        lock.withLock {
            if !all.isEmpty { job.say(all) }
            all = []
        }
    }
}

// MARK: Homebrew 装的

enum Brewed: Equatable {
    case no
    /// `command` 是让用户自己到终端里运行的。
    case yes(token: String, command: String)
    /// 查不清的缘故：`room` 在它的文件夹里但认不出名字，`many` 好几份记录，`sameName` 只对得上名字，`unreadable` 记录读不出来。
    case unclear(String)
}
/// 每个 cask 说自己装了哪些应用。只看 Caskroom 里的记录，不运行 brew。
struct Claims {
    static let rooms = ["/opt/homebrew", "/usr/local"]
    /// 应用在哪，对应哪几个 cask。
    var sure: [String: Set<String>] = [:]
    /// 只对得上文件名的。
    var maybe: [String: Set<String>] = [:]
    var broken = false

    init() {
        for room in Self.rooms.map({ Disk.root + $0 + "/Caskroom" }) where Disk.here(room) {
            guard let tokens = try? Disk.files.contentsOfDirectory(atPath: room) else { broken = true; continue }
            for token in tokens where !token.hasPrefix(".") { read(token, "\(room)/\(token)") }
        }
    }
    private mutating func read(_ token: String, _ folder: String) {
        // 装完留在 Caskroom 里的是个替身，指着应用现在的位置
        var linked = false
        for version in Disk.names(in: folder) {
            for app in Disk.names(in: "\(folder)/\(version)") where app.hasSuffix(".app") {
                if let to = try? Disk.files.destinationOfSymbolicLink(atPath: "\(folder)/\(version)/\(app)") { sure[to, default: []].insert(token); linked = true } else { maybe[app.lowercased(), default: []].insert(token) }
            }
        }
        let receipt = "\(folder)/.metadata/INSTALL_RECEIPT.json"
        guard let data = Disk.files.contents(atPath: receipt), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return old(token, folder) }
        for one in all["uninstall_artifacts"] as? [[String: Any]] ?? [] {
            for app in Recipes.apps(in: one) {
                if app.hasPrefix("/") { sure[Disk.root + app, default: []].insert(token) } else if !linked { for place in ["\(Disk.root)/Applications", Disk.home + "/Applications"] where Disk.here("\(place)/\(app)") { sure["\(place)/\(app)", default: []].insert(token) } }
            }
        }
    }
    /// 老版本的 Homebrew 不写收据，只留着当时的配方。
    private mutating func old(_ token: String, _ folder: String) {
        guard let all = Disk.files.enumerator(atPath: folder + "/.metadata") else { return }
        for case let file as String in all where file.contains("/Casks/") {
            guard let text = try? String(contentsOfFile: "\(folder)/.metadata/\(file)", encoding: .utf8) else { continue }
            for match in text.matches(of: #/["']([^"'/]+\.app)["']/#) { maybe[match.1.lowercased(), default: []].insert(token) }
        }
    }
}
func brewed(_ app: URL, _ claims: Claims) -> Brewed {
    let real = app.resolvingSymlinksInPath().path
    let plain = { (token: String) in token.wholeMatch(of: #/[a-z0-9][a-z0-9@._+-]*/#) != nil } // 要放进命令里，别的字符不认
    for place in Claims.rooms {
        guard let at = real.range(of: place + "/Cellar/") else { continue }
        let name = String(real[at.upperBound...].prefix { $0 != "/" })
        return plain(name) ? .yes(token: name, command: "brew uninstall \(name)") : .unclear("room")
    }
    if let tokens = claims.sure[app.path] {
        guard tokens.count == 1, let token = tokens.first, plain(token) else { return .unclear("many") }
        return .yes(token: token, command: "brew uninstall --cask \(token)")
    }
    if claims.maybe[app.lastPathComponent.lowercased()] != nil { return .unclear("sameName") }
    return claims.broken ? .unclear("unreadable") : .no
}

// MARK: Homebrew 的公开清单

/// 按应用的文件名找配方。整份 20 MB，下载时只留用得上的几项，一行一条：应用的文件名（小写，`/` 隔开）、制表符、配方。读的时候只拆要看的那几行。
enum Recipes {
    typealias Book = [String: [[String: Any]]]
    static func file(_ job: Job) -> URL { URL(fileURLWithPath: job.data["home"] as? String ?? NSTemporaryDirectory()).appendingPathComponent("casks") }

    /// 一条一条拆：整份一起拆要多占近 100 MB，还不容易还给系统。不是一整个数组就是空的。
    static func trim(_ data: Data) -> Data? {
        var (out, start, depth, quoted, escaped) = (Data(), 0, 0, false, false)
        data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            for (n, c) in bytes.enumerated() {
                if quoted {
                    if escaped { escaped = false } else if c == UInt8(ascii: "\\") { escaped = true } else if c == UInt8(ascii: "\"") { quoted = false }
                    continue
                }
                switch c {
                case UInt8(ascii: "\""): quoted = true
                case UInt8(ascii: "{"), UInt8(ascii: "["):
                    depth += 1
                    if depth == 2 { start = n }
                case UInt8(ascii: "}"), UInt8(ascii: "]"):
                    depth -= 1
                    if depth == 1 { autoreleasepool { out += line(Data(bytes[start...n])) } }
                default: break
                }
            }
        }
        return data.first == UInt8(ascii: "[") && depth == 0 && !out.isEmpty ? out : nil
    }
    private static func line(_ data: Data) -> Data {
        guard let one = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return Data() }
        let names = Set((one["artifacts"] as? [[String: Any]] ?? []).flatMap(apps).map { ($0 as NSString).lastPathComponent.lowercased() })
        let kept = one.filter { ["token", "version", "auto_updates", "homepage", "artifacts"].contains($0.key) }
        guard !names.isEmpty, let line = try? JSONSerialization.data(withJSONObject: kept, options: .withoutEscapingSlashes) else { return Data() }
        return Data((names.joined(separator: "/") + "\t").utf8) + line + [10]
    }
    /// 没下载过是空的。
    static func read(_ file: URL, for apps: [URL]) -> Book? {
        guard let data = try? Data(contentsOf: file, options: .mappedIfSafe) else { return nil }
        let wanted = Set(apps.map { $0.lastPathComponent.lowercased() })
        var out: Book = [:]
        for line in data.split(separator: 10) {
            guard let tab = line.firstIndex(of: 9) else { continue }
            let names = String(decoding: line[..<tab], as: UTF8.self).split(separator: "/").map(String.init).filter(wanted.contains)
            guard !names.isEmpty, let one = try? JSONSerialization.jsonObject(with: line[(tab + 1)...]) as? [String: Any] else { continue }
            for name in names { out[name, default: []].append(one) }
        }
        return out
    }
    /// 整份下载，不会告诉它你装了什么。一天下一次；下不来就用旧的。返回手上有没有。
    static func fetch(_ file: URL) async -> Bool {
        let age = (try? Disk.files.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
        if age.map({ Date().timeIntervalSince($0) < 86400 }) == true { return true }
        if let small = await Web.file("https://formulae.brew.sh/api/cask.json", trim) {
            try? Disk.files.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? small.write(to: file, options: .atomic)
            malloc_zone_pressure_relief(nil, 0) // 用掉的马上还给系统
        }
        return Disk.here(file.path)
    }

    /// 一条配方里写的应用：装进去的，和安装包装好、卸载时要删的。
    static func apps(in artifact: [String: Any]) -> [String] {
        if let list = artifact["app"] as? [Any] {
            if let target = artifact["target"] as? String { return [target] }
            // 改了名的写成 ["原名.app", {"target": "新名.app"}]
            if let target = list.compactMap({ ($0 as? [String: Any])?["target"] as? String }).first { return [target] }
            return list.compactMap { ($0 as? String).map { ($0 as NSString).lastPathComponent } }
        }
        return (artifact["uninstall"] as? [[String: Any]] ?? []).flatMap { words($0["delete"]) + words($0["trash"]) }.filter { $0.hasPrefix("/Applications/") && $0.hasSuffix(".app") }
    }
    /// 配方里一项可以是一个，也可以是一串。
    private static func words(_ value: Any?) -> [String] { (value as? String).map { [$0] } ?? value as? [String] ?? [] }
    /// 名字一样的可能是另一个应用：配方里提到同一个编号才算。
    static func of(_ app: URL, _ id: String, _ book: Book) -> [[String: Any]] {
        (book[app.lastPathComponent.lowercased()] ?? []).filter { one in
            (try? JSONSerialization.data(withJSONObject: one["artifacts"] ?? [], options: .withoutEscapingSlashes)).map { String(decoding: $0, as: UTF8.self).range(of: "(?<![A-Za-z0-9-])" + NSRegularExpression.escapedPattern(for: id) + "(?![A-Za-z0-9-])", options: [.regularExpression, .caseInsensitive]) != nil } ?? false
        }
    }
    /// 配方里写的“彻底清理”，只取要移走的，不取“空了就删”的公用文件夹。
    static func swept(_ recipe: [String: Any]) -> [String] {
        (recipe["artifacts"] as? [[String: Any]] ?? []).flatMap { $0["zap"] as? [[String: Any]] ?? [] }.flatMap { words($0["trash"]) + words($0["delete"]) }
            .map { $0.hasPrefix("~/") ? Disk.home + $0.dropFirst() : Disk.root + $0 }
    }
}
