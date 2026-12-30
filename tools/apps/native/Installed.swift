// 两个程序都要用的：装了哪些应用，是谁签的名，是不是 Homebrew 装的，Homebrew 的公开清单里怎么写它。
import AppKit
import Security

let files = FileManager.default
/// 自检时换成假的文件夹，平时不动。
var home = NSHomeDirectory()
var root = ""

func here(_ path: String) -> Bool { (try? files.attributesOfItem(atPath: path)) != nil }
func names(in folder: String) -> [String] { ((try? files.contentsOfDirectory(atPath: folder)) ?? []).filter { !$0.hasPrefix(".") } }
/// 不用 `Bundle`，它会记住旧的。最后一种是装在 Mac 上的 iPhone 应用。
func plist(_ bundle: URL) -> [String: Any] {
    ["Contents/Info.plist", "Info.plist", "WrappedBundle/Info.plist"].lazy.compactMap { NSDictionary(contentsOf: bundle.appendingPathComponent($0)) as? [String: Any] }.first ?? [:]
}
func bundleID(_ bundle: URL) -> String? { plist(bundle)["CFBundleIdentifier"] as? String }

func installed() -> [URL] {
    ["\(root)/Applications", "\(root)/Applications/Utilities", home + "/Applications"].flatMap { folder in
        names(in: folder).flatMap { name -> [URL] in
            let url = URL(fileURLWithPath: folder).appendingPathComponent(name)
            if name.hasSuffix(".app") { return [url] }
            // 有的应用放在自己的文件夹里
            var folder: ObjCBool = false
            guard name != "Utilities", files.fileExists(atPath: url.path, isDirectory: &folder), folder.boolValue else { return [] }
            return names(in: url.path).filter { $0.hasSuffix(".app") }.map { url.appendingPathComponent($0) }
        }
    }.filter { !$0.resolvingSymlinksInPath().path.hasPrefix("/System/") }
}
/// 签名里写的开发者编号，它跟别的应用共用的文件夹，和它能不能开虚拟机。
func signature(_ url: URL) -> (team: String?, groups: [String], machines: Bool) {
    var code: SecStaticCode?
    var info: CFDictionary?
    guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code, SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess, let d = info as? [String: Any] else { return (nil, [], false) }
    let rights = d[kSecCodeInfoEntitlementsDict as String] as? [String: Any]
    let machines = ["com.apple.security.virtualization", "com.apple.security.hypervisor"].contains { rights?[$0] as? Bool == true }
    return (d[kSecCodeInfoTeamIdentifier as String] as? String, rights?["com.apple.security.application-groups"] as? [String] ?? [], machines)
}

// MARK: Homebrew 装的

enum Brewed: Equatable {
    case no
    /// `command` 是让用户自己到终端里运行的。
    case yes(token: String, command: String)
    case unclear(String)
}
private let brewRooms = ["/opt/homebrew", "/usr/local"]
/// 每个 cask 说自己装了哪些应用。只看 Caskroom 里的记录，不运行 brew。
struct Claims {
    /// 应用在哪，对应哪几个 cask。
    var sure: [String: Set<String>] = [:]
    /// 只对得上文件名的。
    var maybe: [String: Set<String>] = [:]
    var broken = false

    init() {
        for room in brewRooms.map({ root + $0 + "/Caskroom" }) where here(room) {
            guard let tokens = try? files.contentsOfDirectory(atPath: room) else { broken = true; continue }
            for token in tokens where !token.hasPrefix(".") { read(token, "\(room)/\(token)") }
        }
    }
    private mutating func read(_ token: String, _ folder: String) {
        // 装完留在 Caskroom 里的是个替身，指着应用现在的位置
        var linked = false
        for version in names(in: folder) {
            for app in names(in: "\(folder)/\(version)") where app.hasSuffix(".app") {
                if let to = try? files.destinationOfSymbolicLink(atPath: "\(folder)/\(version)/\(app)") { sure[to, default: []].insert(token); linked = true } else { maybe[app.lowercased(), default: []].insert(token) }
            }
        }
        let receipt = "\(folder)/.metadata/INSTALL_RECEIPT.json"
        guard let data = files.contents(atPath: receipt), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return old(token, folder) }
        for one in all["uninstall_artifacts"] as? [[String: Any]] ?? [] {
            for app in appsIn(one) {
                if app.hasPrefix("/") { sure[root + app, default: []].insert(token) } else if !linked { for place in ["\(root)/Applications", home + "/Applications"] where here("\(place)/\(app)") { sure["\(place)/\(app)", default: []].insert(token) } }
            }
        }
    }
    /// 老版本的 Homebrew 不写收据，只留着当时的配方。
    private mutating func old(_ token: String, _ folder: String) {
        guard let all = files.enumerator(atPath: folder + "/.metadata") else { return }
        for case let file as String in all where file.contains("/Casks/") {
            guard let text = try? String(contentsOfFile: "\(folder)/.metadata/\(file)", encoding: .utf8) else { continue }
            for match in text.matches(of: #/["']([^"'/]+\.app)["']/#) { maybe[match.1.lowercased(), default: []].insert(token) }
        }
    }
}
/// 一条配方里写的应用：装进去的，和安装包装好、卸载时要删的。
func appsIn(_ artifact: [String: Any]) -> [String] {
    if let list = artifact["app"] as? [Any] {
        if let target = artifact["target"] as? String { return [target] }
        // 改了名的写成 ["原名.app", {"target": "新名.app"}]
        if let target = list.compactMap({ ($0 as? [String: Any])?["target"] as? String }).first { return [target] }
        return list.compactMap { ($0 as? String).map { ($0 as NSString).lastPathComponent } }
    }
    return (artifact["uninstall"] as? [[String: Any]] ?? []).flatMap { words($0["delete"]) + words($0["trash"]) }.filter { $0.hasPrefix("/Applications/") && $0.hasSuffix(".app") }
}
/// 配方里一项可以是一个，也可以是一串。
func words(_ value: Any?) -> [String] { (value as? String).map { [$0] } ?? value as? [String] ?? [] }

func brewed(_ app: URL, _ claims: Claims) -> Brewed {
    let real = app.resolvingSymlinksInPath().path
    let plain = { (token: String) in token.wholeMatch(of: #/[a-z0-9][a-z0-9@._+-]*/#) != nil } // 要放进命令里，别的字符不认
    for place in brewRooms {
        guard let at = real.range(of: place + "/Cellar/") else { continue }
        let name = String(real[at.upperBound...].prefix { $0 != "/" })
        return plain(name) ? .yes(token: name, command: "brew uninstall \(name)") : .unclear(say("它在 Homebrew 的文件夹里，可是名字认不出来", "It sits in Homebrew’s folder, but its name isn’t readable"))
    }
    if let tokens = claims.sure[app.path] {
        guard tokens.count == 1, let token = tokens.first, plain(token) else { return .unclear(say("Homebrew 里有 \(tokens.count) 份记录都说装了它", "\(tokens.count) Homebrew records claim this app")) }
        return .yes(token: token, command: "brew uninstall --cask \(token)")
    }
    if claims.maybe[app.lastPathComponent.lowercased()] != nil { return .unclear(say("Homebrew 里有一份同名的记录，对不上是不是这一个", "Homebrew has a record with the same name, but it may not be this copy")) }
    if claims.broken { return .unclear(say("这台电脑有 Homebrew，可是它的记录读不出来", "Homebrew is on this Mac, but its records couldn’t be read")) }
    return .no
}

// MARK: Homebrew 的公开清单

/// `updates` 下载，`appclean` 只读。
let caskFile = dataFolder.appendingPathComponent("cask.json")
/// 按应用的文件名找配方。
func caskBook(_ data: Data) -> [String: [[String: Any]]]? {
    guard let all = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return nil }
    var out: [String: [[String: Any]]] = [:]
    for one in all {
        for name in Set((one["artifacts"] as? [[String: Any]] ?? []).flatMap(appsIn).map { ($0 as NSString).lastPathComponent.lowercased() }) { out[name, default: []].append(one) }
    }
    return out
}
/// 名字一样的可能是另一个应用：配方里提到同一个编号才算。
func recipes(_ app: URL, _ id: String, _ book: [String: [[String: Any]]]) -> [[String: Any]] {
    (book[app.lastPathComponent.lowercased()] ?? []).filter { one in
        (try? JSONSerialization.data(withJSONObject: one["artifacts"] ?? [], options: .withoutEscapingSlashes)).map { String(decoding: $0, as: UTF8.self).range(of: "(?<![A-Za-z0-9-])" + NSRegularExpression.escapedPattern(for: id) + "(?![A-Za-z0-9-])", options: [.regularExpression, .caseInsensitive]) != nil } ?? false
    }
}
/// 配方里写的“彻底清理”，只取要移走的，不取“空了就删”的公用文件夹。
func swept(_ recipe: [String: Any]) -> [String] {
    (recipe["artifacts"] as? [[String: Any]] ?? []).flatMap { $0["zap"] as? [[String: Any]] ?? [] }.flatMap { words($0["trash"]) + words($0["delete"]) }
        .map { $0.hasPrefix("~/") ? home + $0.dropFirst() : root + $0 }
}
