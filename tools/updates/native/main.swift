import AppKit

struct Found { var (version, from, go): (String, String, [String: String]); var newer: Bool }
let net: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    (c.timeoutIntervalForRequest, c.timeoutIntervalForResource) = (12, 60)
    c.httpAdditionalHeaders = ["User-Agent": "Mozilla/5.0 (Macintosh)"]
    return URLSession(configuration: c)
}()
func get(_ address: String) async -> Data? {
    guard let url = URL(string: address), ["http", "https"].contains(url.scheme), let (data, answer) = try? await net.data(from: url), (answer as? HTTPURLResponse)?.statusCode == 200 else { return nil }
    return data
}
/// 一段一段比数字。1.10 比 1.9 新，1.2 和 1.2.0 一样。
func isNewer(_ a: String, than b: String) -> Bool {
    let split = { (s: String) in s.trimmingCharacters(in: CharacterSet(charactersIn: "vV ")).split(whereSeparator: { ".-_+ ()".contains($0) }).map(String.init) }
    let (x, y) = (split(a), split(b))
    for n in 0..<max(x.count, y.count) {
        let (l, r) = (n < x.count ? x[n] : "0", n < y.count ? y[n] : "0")
        if l == r { continue }
        if let l = Int(l), let r = Int(r) { if l != r { return l > r } else { continue } }
        // 1.2-beta 比 1.2 旧
        if Int(l) == nil, n >= y.count { return false }
        if Int(r) == nil, n >= x.count { return true }
        return l.compare(r, options: .numeric) == .orderedDescending
    }
    return false
}
struct App {
    let url: URL, id: String, name: String, version: String, build: String, feed: String?, store: Bool
    init?(_ url: URL) {
        guard let b = Bundle(url: url), let id = b.bundleIdentifier, !id.hasPrefix("com.apple.") else { return nil }
        let info = b.infoDictionary ?? [:]
        (self.url, self.id, name) = (url, id, appTitle(url))
        build = info["CFBundleVersion"] as? String ?? ""
        version = info["CFBundleShortVersionString"] as? String ?? build
        feed = info["SUFeedURL"] as? String ?? UserDefaults(suiteName: id)?.string(forKey: "SUFeedURL")
        store = FileManager.default.fileExists(atPath: url.path + "/Contents/_MASReceipt/receipt")
    }
}
func appStore(_ app: App) async -> Found? {
    let place = Locale.current.region?.identifier.lowercased() ?? "us"
    for country in place == "us" ? ["us"] : [place, "us"] {
        guard let data = await get("https://itunes.apple.com/lookup?bundleId=\(app.id)&country=\(country)&entity=macSoftware"), let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let one = (d["results"] as? [[String: Any]])?.first(where: { $0["bundleId"] as? String == app.id }), let version = one["version"] as? String else { continue }
        let page = (one["trackViewUrl"] as? String ?? "").replacingOccurrences(of: "https://", with: "macappstore://")
        return Found(version: version, from: "App Store", go: ["open": page], newer: isNewer(version, than: app.version))
    }
    return nil
}
/// Sparkle 的更新单：很多应用自己就照着它更新。
final class Feed: NSObject, XMLParserDelegate {
    struct Item { var (build, short, channel, least, windows): (String, String, String, String, Bool) = ("", "", "", "", false) }
    var (items, now, text): ([Item], Item?, String) = ([], nil, "")
    static func read(_ data: Data) -> [Item] {
        let (parser, me) = (XMLParser(data: data), Feed())
        parser.delegate = me
        parser.parse()
        return me.items
    }
    func parser(_: XMLParser, didStartElement name: String, namespaceURI _: String?, qualifiedName _: String?, attributes a: [String: String]) {
        text = ""
        if name == "item" { now = Item() }
        guard name == "enclosure", now != nil else { return }
        if let v = a["sparkle:version"] { now!.build = v }
        if let v = a["sparkle:shortVersionString"] { now!.short = v }
        now!.windows = now!.windows || a["sparkle:os"]?.lowercased().hasPrefix("win") == true
    }
    func parser(_: XMLParser, foundCharacters s: String) { text += s }
    func parser(_: XMLParser, didEndElement name: String, namespaceURI _: String?, qualifiedName _: String?) {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch name {
        case "sparkle:version": now?.build = s
        case "sparkle:shortVersionString": now?.short = s
        case "sparkle:channel": now?.channel = s
        case "sparkle:minimumSystemVersion": now?.least = s
        case "item": if let now { items.append(now) }; now = nil
        default: break
        }
    }
}
func best(_ items: [Feed.Item]) -> Feed.Item? {
    let v = ProcessInfo.processInfo.operatingSystemVersion
    return items.filter { $0.channel.isEmpty && !$0.windows && !($0.build + $0.short).isEmpty && ($0.least.isEmpty || !isNewer($0.least, than: "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)")) }
        .reduce(nil as Feed.Item?) { a, b in a.map { isNewer(b.build.isEmpty ? b.short : b.build, than: $0.build.isEmpty ? $0.short : $0.build) ? b : $0 } ?? b }
}
func sparkle(_ app: App) async -> Found? {
    guard let feed = app.feed, let data = await get(feed), let one = best(Feed.read(data)) else { return nil }
    let newer = one.build.isEmpty || app.build.isEmpty ? isNewer(one.short, than: app.version) : isNewer(one.build, than: app.build)
    return Found(version: one.short.isEmpty ? one.build : one.short, from: say("它自己的更新单", "The app’s own update feed"), go: ["launch": app.url.path], newer: newer)
}
func electron(_ app: App) async -> Found? {
    guard let text = try? String(contentsOf: app.url.appendingPathComponent("Contents/Resources/app-update.yml"), encoding: .utf8) else { return nil }
    var d: [String: String] = [:]
    for line in text.split(separator: "\n") { if let at = line.firstIndex(of: ":") { d[line[..<at].trimmingCharacters(in: .whitespaces)] = line[line.index(after: at)...].trimmingCharacters(in: CharacterSet(charactersIn: " '\"")) } }
    let base = d["provider"] == "github" ? d["owner"].flatMap { o in d["repo"].map { "https://github.com/\(o)/\($0)/releases/latest/download" } } : d["provider"] == "generic" ? d["url"]?.trimmingCharacters(in: CharacterSet(charactersIn: "/")) : nil
    guard let base, let data = await get(base + "/latest-mac.yml"), let line = String(decoding: data, as: UTF8.self).split(separator: "\n").first(where: { $0.hasPrefix("version:") }) else { return nil }
    let version = line.dropFirst(8).trimmingCharacters(in: CharacterSet(charactersIn: " '\""))
    return Found(version: version, from: d["provider"] == "github" ? "GitHub" : say("它自己的更新地址", "The app’s own update address"), go: ["launch": app.url.path], newer: isNewer(version, than: app.version))
}
/// Homebrew 的清单是整份下载，不会告诉它你装了什么。一天下一次。
func casks() async -> [String: [[String: Any]]] {
    let file = dataFolder.appendingPathComponent("cask.json")
    let age = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
    var data = age.map { Date().timeIntervalSince($0) < 86400 } == true ? try? Data(contentsOf: file) : nil
    if data == nil, let fresh = await get("https://formulae.brew.sh/api/cask.json") { try? FileManager.default.createDirectory(at: dataFolder, withIntermediateDirectories: true); try? fresh.write(to: file); data = fresh }
    guard let data = data ?? (try? Data(contentsOf: file)), let all = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [:] }
    var out: [String: [[String: Any]]] = [:]
    for one in all {
        for part in one["artifacts"] as? [[String: Any]] ?? [] { for name in part["app"] as? [Any] ?? [] { if let name = name as? String { out[(name as NSString).lastPathComponent.lowercased(), default: []].append(one) } } }
    }
    return out
}
let brew = ["/opt/homebrew", "/usr/local"].first { FileManager.default.isExecutableFile(atPath: $0 + "/bin/brew") }
func cask(_ app: App, _ all: [String: [[String: Any]]]) -> Found? {
    // 名字一样的可能是另一个应用：清单里提到同一个编号才算
    let some = (all[app.url.lastPathComponent.lowercased()] ?? []).filter { one in (try? JSONSerialization.data(withJSONObject: one["artifacts"] ?? [])).map { String(decoding: $0, as: UTF8.self).contains(app.id) } ?? false }
    guard let one = some.first(where: { !($0["token"] as? String ?? "@").contains("@") }), let token = one["token"] as? String, let version = (one["version"] as? String)?.split(separator: ",").first.map(String.init), version != "latest" else { return nil }
    let mine = brew.map { FileManager.default.fileExists(atPath: "\($0)/Caskroom/\(token)") } ?? false
    return Found(version: version, from: "Homebrew", go: mine ? ["copy": "brew upgrade --cask \(token)"] : one["auto_updates"] as? Bool == true ? ["launch": app.url.path] : ["open": one["homepage"] as? String ?? ""], newer: isNewer(version, than: app.version))
}
func formulae() {
    guard let brew else { return }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: brew + "/bin/brew")
    p.arguments = ["outdated", "--formula", "--json=v2"]
    p.environment = ProcessInfo.processInfo.environment.merging(["HOMEBREW_NO_AUTO_UPDATE": "1", "HOMEBREW_NO_ANALYTICS": "1", "PATH": brew + "/bin:/usr/bin:/bin"]) { $1 }
    let pipe = Pipe()
    (p.standardOutput, p.standardError, p.standardInput) = (pipe, FileHandle.nullDevice, FileHandle.nullDevice)
    guard (try? p.run()) != nil, let d = try? JSONSerialization.jsonObject(with: pipe.fileHandleForReading.readDataToEndOfFile()) as? [String: Any] else { return }
    for one in d["formulae"] as? [[String: Any]] ?? [] {
        guard let name = one["name"] as? String, one["pinned"] as? Bool != true else { continue }
        tell(["app": ["path": "brew:" + name, "name": name, "version": (one["installed_versions"] as? [String])?.last ?? "", "found": one["current_version"] as? String ?? "", "from": say("Homebrew，按它上次更新的清单", "Homebrew, as of its last update"), "newer": true, "go": ["copy": "brew upgrade \(name)"]] as [String: Any]])
    }
}
switch CommandLine.arguments.dropFirst().first {
case "check":
    let xml = "<rss xmlns:sparkle='x'><channel><item><sparkle:version>200</sparkle:version><sparkle:shortVersionString>2.0</sparkle:shortVersionString><sparkle:channel>beta</sparkle:channel></item><item><enclosure sparkle:version='150' sparkle:shortVersionString='1.10'/></item><item><sparkle:version>300</sparkle:version><sparkle:minimumSystemVersion>99.0</sparkle:minimumSystemVersion></item><item><enclosure sparkle:version='90' sparkle:shortVersionString='1.9'/></item></channel></rss>"
    tell([best(Feed.read(Data(xml.utf8)))?.short ?? "", isNewer("1.10", than: "1.9"), !isNewer("1.2.0", than: "1.2"), !isNewer("1.2-beta", than: "1.2"), isNewer("1.2", than: "1.2-beta"), isNewer("v2.0", than: "1.99.9"), !isNewer("1.2", than: "1.2.1")] as [Any])
    exit(0)
case "open":
    let (how, what) = (CommandLine.arguments[2], CommandLine.arguments[3])
    if how == "launch" { NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: what), configuration: .init()) { _, _ in exit(0) }; RunLoop.main.run(until: Date().addingTimeInterval(10)) }
    else if let url = URL(string: what), ["https", "http", "macappstore"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    tell(true)
    exit(0)
default: break
}
final class Left {
    private let lock = NSLock()
    private var apps: [App]
    init(_ apps: [App]) { self.apps = apps }
    func next() -> App? { lock.withLock { apps.popLast() } }
}
let folders = ["/Applications", NSHomeDirectory() + "/Applications"]
let apps = folders.flatMap { f in ((try? FileManager.default.contentsOfDirectory(atPath: f)) ?? []).filter { $0.hasSuffix(".app") }.compactMap { App(URL(fileURLWithPath: f).appendingPathComponent($0)) } }
tell(["count": apps.count])
Task {
    let list = Task { await casks() }
    let brewing = Task.detached { formulae() }
    let left = Left(apps)
    await withTaskGroup(of: Void.self) { group in
        for _ in 0..<10 {
            group.addTask {
                while let app = left.next() {
                    var found = app.store ? await appStore(app) : nil
                    if found == nil, !app.store { found = await sparkle(app) }
                    if found == nil, !app.store { found = await electron(app) }
                    if found == nil, !app.store { found = cask(app, await list.value) }
                    var one: [String: Any] = ["path": app.url.path, "name": app.name, "version": app.version, "newer": found?.newer ?? false]
                    if let found { (one["found"], one["from"], one["go"]) = (found.version, found.from, found.go) }
                    tell(["app": one])
                }
            }
        }
    }
    _ = await brewing.value
    tell(["done": true])
    exit(0)
}
RunLoop.main.run()
