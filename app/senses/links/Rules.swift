// 分流链接的规则，和这台电脑上的浏览器。`atlas-senses` 和接链接的小应用两边都用。
import AppKit

/// 小应用的编号。
let linksID = "com.atlas.links"
struct Rule: Codable {
    /// 域名，`*.a.com` 含子域名，也能写 `a.com/path*`；空的就是不管。
    var match: String?
    /// 从哪个应用点的，编号；空的就是不管。
    var from: String?
    /// 用哪个浏览器打开。`profile` 是 Chromium 系的用户配置文件夹。
    var to: String
    var profile: String?
}
struct Rules: Codable {
    var rules: [Rule] = []
    /// 没有规则的用哪个。
    var fallback = ""
    var profile: String?
    /// 按住它再点，就自己选；空的是不用。
    var key = "option"
    /// 分流以前的默认浏览器，停的时候换回去。
    var before: String?
}
/// 没有文件是还没设过；坏了要说，不当成空的写回去。
func readRules(_ file: URL) throws -> Rules { FileManager.default.fileExists(atPath: file.path) ? try JSONDecoder().decode(Rules.self, from: Data(contentsOf: file)) : Rules() }
func writeRules(_ rules: Rules, _ file: URL) throws { try JSONEncoder().encode(rules).write(to: file, options: .atomic) }

/// 按域名的一段一段对，不会把 `notgithub.com` 当成 `github.com`。
private func fits(_ pattern: String, _ url: URL) -> Bool {
    let clean = pattern.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: "^https?://", with: "", options: .regularExpression)
    guard !clean.isEmpty, let host = url.host?.lowercased() else { return false }
    let cut = clean.firstIndex(of: "/") ?? clean.endIndex
    let (name, path) = (String(clean[..<cut]), String(clean[cut...]))
    let domain = name.hasPrefix("*.") ? host == name.dropFirst(2) || host.hasSuffix(name.dropFirst(1)) : host == name || host == "www." + name || "www." + host == name
    guard domain else { return false }
    let want = path.hasSuffix("*") ? String(path.dropLast()) : path
    guard !want.isEmpty, want != "/" else { return true }
    let real = url.path.lowercased()
    return path.hasSuffix("*") ? real.hasPrefix(want) : real == want || real.hasPrefix(want.hasSuffix("/") ? want : want + "/")
}
func target(_ rules: Rules, _ url: URL, from: String?) -> (app: String, profile: String?) {
    let one = rules.rules.first { r in
        let (m, f) = (r.match ?? "", r.from ?? "")
        return !(m.isEmpty && f.isEmpty) && (m.isEmpty || fits(m, url)) && (f.isEmpty || f == from)
    }
    return one.map { ($0.to, $0.profile) } ?? (rules.fallback, rules.profile)
}

struct Browser { let id, name: String; let url: URL; var profiles: [(folder: String, name: String)] = [] }
private let support = NSHomeDirectory() + "/Library/Application Support/"
private let chromium = ["com.google.Chrome": "Google/Chrome", "com.microsoft.edgemac": "Microsoft Edge", "com.brave.Browser": "BraveSoftware/Brave-Browser", "com.vivaldi.Vivaldi": "Vivaldi", "org.chromium.Chromium": "Chromium", "com.google.Chrome.beta": "Google/Chrome Beta", "com.google.Chrome.canary": "Google/Chrome Canary"]
func browsers() -> [Browser] {
    var seen = Set<String>()
    return NSWorkspace.shared.urlsForApplications(toOpen: URL(string: "https://example.com")!).compactMap { url in
        guard let b = Bundle(url: url), let id = b.bundleIdentifier, id != linksID, seen.insert(id).inserted else { return nil }
        var one = Browser(id: id, name: FileManager.default.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: ""), url: url)
        if let folder = chromium[id], let data = try? Data(contentsOf: URL(fileURLWithPath: support + folder + "/Local State")), let all = ((try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["profile"] as? [String: Any])?["info_cache"] as? [String: [String: Any]], all.count > 1 {
            one.profiles = all.map { ($0.key, $0.value["name"] as? String ?? $0.key) }.sorted { $0.name < $1.name }
        }
        return one
    }
}
func hand(_ url: URL, to id: String, profile: String?, _ done: @escaping () -> Void = {}) {
    // 选好的浏览器卸载了就用 Safari，链接不能丢
    let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Safari")!
    if let profile, !profile.isEmpty, chromium[id] != nil, let binary = Bundle(url: app)?.executableURL {
        let p = Process()
        (p.executableURL, p.arguments) = (binary, ["--profile-directory=\(profile)", url.absoluteString])
        (p.standardOutput, p.standardError) = (FileHandle.nullDevice, FileHandle.nullDevice)
        if (try? p.run()) != nil { return done() }
    }
    NSWorkspace.shared.open([url], withApplicationAt: app, configuration: .init()) { _, _ in DispatchQueue.main.async(execute: done) }
}
