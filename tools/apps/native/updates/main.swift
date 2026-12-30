import AppKit

/// 查到的版本和装着的比：`unlike` 是编号方式不同，比不出来，不能说有新版。
enum Verdict: String { case newer, same, unlike }
struct Found { var (version, from, go): (String, String, [String: String]); var verdict: Verdict }
/// `failed` 是没问成：没有网、对方太忙。和没有地方可查是两回事。
enum Answer { case found(Found), none, failed }
let net: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    (c.timeoutIntervalForRequest, c.timeoutIntervalForResource) = (12, 60)
    c.httpAdditionalHeaders = ["User-Agent": "Mozilla/5.0 (Macintosh)"]
    return URLSession(configuration: c)
}()
enum Got { case data(Data), nothing, failed }
func get(_ address: String) async -> Got {
    guard let url = URL(string: address), ["http", "https"].contains(url.scheme) else { return .nothing }
    guard let (data, answer) = try? await net.data(from: url), let code = (answer as? HTTPURLResponse)?.statusCode else { return .failed }
    return code == 200 ? .data(data) : [404, 410].contains(code) ? .nothing : .failed
}

// MARK: 比版本

private let early = ["alpha", "beta", "a", "b", "rc", "pre", "preview", "dev", "nightly", "canary", "insider", "insiders", "eap", "snapshot", "test"]
/// 拆成一段一段：`v1.2-beta.3` 是 1、2、beta、3。`+` 和 `,` 后面是构建的记号，`arm64`、`stable` 这种词不说明新旧，都不算。
func pieces(_ s: String) -> [String] {
    s.lowercased().replacing(#/x86_64|x64|arm64/#, with: "").trimmingCharacters(in: CharacterSet(charactersIn: "v ")).prefix { !"+,".contains($0) }.split { ".-_ ()".contains($0) }.map(String.init)
        .filter { $0.first!.isNumber || early.contains($0.trimmingCharacters(in: .decimalDigits)) }
}
/// 一段一段比数字。1.10 比 1.9 新，1.2 和 1.2.0 一样，1.2-beta 比 1.2 旧。
func order(_ a: String, _ b: String) -> ComparisonResult {
    let (x, y) = (pieces(a), pieces(b))
    for n in 0..<max(x.count, y.count) {
        let (l, r) = (n < x.count ? x[n] : "0", n < y.count ? y[n] : "0")
        if l == r { continue }
        if let l = Int(l), let r = Int(r) { if l != r { return l > r ? .orderedDescending : .orderedAscending } else { continue } }
        if l.first!.isNumber != r.first!.isNumber { return l.first!.isNumber ? .orderedDescending : .orderedAscending }
        return l.compare(r, options: .numeric)
    }
    return .orderedSame
}
func isNewer(_ a: String, than b: String) -> Bool { order(a, b) == .orderedDescending }
/// 查到的 `found` 比装着的新不新。`build` 是装着的构建号，例如 1234。
func compare(_ found: String, _ version: String, _ build: String) -> Verdict {
    let (x, y) = (pieces(found), pieces(version))
    guard let first = x.first, let mine = y.first else { return .unlike }
    if x == y || found == build { return .same }
    guard let a = Int(first), let b = Int(mine) else { return .unlike }
    // 公布的多带了构建号：3.5.1.1234 就是 3.5.1
    if x.count > y.count, Array(x.prefix(y.count)) == y {
        let extra = Array(x.dropFirst(y.count))
        if extra.joined(separator: ".") == build || pieces(build) == x { return .same }
        // 构建号都有好几位；3.5 到 3.5.1 是真的新
        if let more = extra.first(where: { Int($0) != 0 }).flatMap({ Int($0) }), more >= 100 {
            guard extra.count == 1, let own = Int(build), String(own).count == String(more).count else { return .unlike }
            return more > own ? .newer : .same
        }
    }
    if x.count == 1, y.count > 1, let own = Int(build), String(own).count == first.count { return a > own ? .newer : .same }
    // 一个写年份一个不写，或者一个只有构建号：不是一种编号
    let year = { (n: Int) in (2000...2100).contains(n) || (20_000_101...21_001_231).contains(n) }
    if year(a) != year(b) || (x.count == 1) != (y.count == 1) && max(a, b) >= 1000 && min(a, b) * 10 < max(a, b) { return .unlike }
    return isNewer(found, than: version) ? .newer : .same
}
/// 两边的构建号写法一样才比构建号，不然比给人看的那个。
func compareFeed(build: String, short: String, version: String, own: String) -> Verdict {
    let shape = { (s: String) in (pieces(s).count > 1, pieces(s).allSatisfy { Int($0) != nil }) }
    if !build.isEmpty, !own.isEmpty, shape(build) == shape(own), compare(build, own, "") != .unlike { return isNewer(build, than: own) ? .newer : .same }
    return short.isEmpty ? .unlike : compare(short, version, own)
}

struct App {
    let url: URL, id: String, name: String, version: String, build: String, feed: String?, store: Bool
    init?(_ url: URL) {
        let info = plist(url)
        guard let id = info["CFBundleIdentifier"] as? String, !id.hasPrefix("com.apple."), !id.hasPrefix("dev.atlas.app") else { return nil }
        (self.url, self.id, name) = (url, id, appTitle(url))
        build = info["CFBundleVersion"] as? String ?? ""
        version = info["CFBundleShortVersionString"] as? String ?? build
        feed = info["SUFeedURL"] as? String ?? UserDefaults(suiteName: id)?.string(forKey: "SUFeedURL")
        store = here(url.path + "/Contents/_MASReceipt/receipt")
    }
}
/// App Store 一次问一批；苹果写明一分钟约二十次，问不了一批的隔三秒问一个。
func appStore(_ apps: [App], _ give: (App, Answer) -> Void) async {
    let place = Locale.current.region?.identifier.lowercased() ?? "us"
    var left = apps
    var busy = Set<String>()
    func ask(_ query: String, _ some: [App]) async {
        guard case .data(let data) = await get("https://itunes.apple.com/lookup?\(query)&entity=macSoftware"), let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let all = d["results"] as? [[String: Any]] else { return busy.formUnion(some.map(\.id)) }
        for app in some {
            guard let one = all.first(where: { $0["bundleId"] as? String == app.id }), let version = one["version"] as? String else { continue }
            let page = (one["trackViewUrl"] as? String ?? "").replacingOccurrences(of: "https://", with: "macappstore://")
            // 只给了 iPhone 版的，版本号说的不是这一个
            let verdict = one["kind"] as? String == "mac-software" ? compare(version, app.version, app.build) : .unlike
            left.removeAll { $0.url == app.url }
            give(app, .found(Found(version: version, from: "App Store", go: ["open": page], verdict: verdict)))
        }
    }
    let numbers = Dictionary(uniqueKeysWithValues: apps.compactMap { app in (NSMetadataItem(url: app.url)?.value(forAttribute: "kMDItemAppStoreAdamID") as? NSNumber).map { (app.url, $0) } })
    for country in place == "us" ? ["us"] : [place, "us"] {
        let known = left.filter { numbers[$0.url] != nil }
        for start in stride(from: 0, to: known.count, by: 50) {
            let some = Array(known[start..<min(start + 50, known.count)])
            await ask("id=\(some.map { numbers[$0.url]!.stringValue }.joined(separator: ","))&country=\(country)", some)
        }
    }
    for app in left where numbers[app.url] == nil && app.id.wholeMatch(of: #/[A-Za-z0-9._-]+/#) != nil {
        await ask("bundleId=\(app.id)&country=\(place)", [app])
        try? await Task.sleep(for: .seconds(3))
    }
    for app in left { give(app, busy.contains(app.id) ? .failed : .none) }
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
func sparkle(_ app: App) async -> Answer {
    guard let feed = app.feed else { return .none }
    let got = await get(feed)
    if case .failed = got { return .failed }
    guard case .data(let data) = got, let one = best(Feed.read(data)) else { return .none }
    return .found(Found(version: one.short.isEmpty ? one.build : one.short, from: say("它自己的更新单", "The app’s own update feed"), go: ["launch": app.url.path], verdict: compareFeed(build: one.build, short: one.short, version: app.version, own: app.build)))
}
func electron(_ app: App) async -> Answer {
    guard let text = try? String(contentsOf: app.url.appendingPathComponent("Contents/Resources/app-update.yml"), encoding: .utf8) else { return .none }
    var d: [String: String] = [:]
    for line in text.split(separator: "\n") { if let at = line.firstIndex(of: ":") { d[line[..<at].trimmingCharacters(in: .whitespaces)] = line[line.index(after: at)...].trimmingCharacters(in: CharacterSet(charactersIn: " '\"")) } }
    let base = d["provider"] == "github" ? d["owner"].flatMap { o in d["repo"].map { "https://github.com/\(o)/\($0)/releases/latest/download" } } : d["provider"] == "generic" ? d["url"]?.trimmingCharacters(in: CharacterSet(charactersIn: "/")) : nil
    guard let base else { return .none }
    let got = await get(base + "/latest-mac.yml")
    if case .failed = got { return .failed }
    guard case .data(let data) = got, let line = String(decoding: data, as: UTF8.self).split(separator: "\n").first(where: { $0.hasPrefix("version:") }) else { return .none }
    let version = line.dropFirst(8).trimmingCharacters(in: CharacterSet(charactersIn: " '\""))
    return .found(Found(version: version, from: d["provider"] == "github" ? "GitHub" : say("它自己的更新地址", "The app’s own update address"), go: ["launch": app.url.path], verdict: compare(version, app.version, app.build)))
}
/// Homebrew 的清单是整份下载，不会告诉它你装了什么。一天下一次；下不来就用旧的。
func casks() async -> [String: [[String: Any]]]? {
    let age = (try? files.attributesOfItem(atPath: caskFile.path))?[.modificationDate] as? Date
    if age.map({ Date().timeIntervalSince($0) < 86400 }) != true, case .data(let fresh) = await get("https://formulae.brew.sh/api/cask.json"), let book = caskBook(fresh) {
        try? files.createDirectory(at: dataFolder, withIntermediateDirectories: true)
        try? fresh.write(to: caskFile, options: .atomic)
        return book
    }
    return files.contents(atPath: caskFile.path).flatMap(caskBook)
}
let claims = Claims()
func cask(_ app: App, _ book: [String: [[String: Any]]]?) -> Answer {
    guard let book else { return .failed }
    guard let one = recipes(app.url, app.id, book).first(where: { !($0["token"] as? String ?? "@").contains("@") }), let token = one["token"] as? String, let version = (one["version"] as? String)?.split(separator: ",").first.map(String.init), version != "latest" else { return .none }
    var go = one["auto_updates"] as? Bool == true ? ["launch": app.url.path] : ["open": one["homepage"] as? String ?? ""]
    if case .yes(let mine, let command) = brewed(app.url, claims), command.contains("--cask") { go = ["copy": "brew upgrade --cask \(mine)"] }
    // 清单里的版本常带着构建号，和应用自己写的不一样
    return .found(Found(version: version, from: "Homebrew", go: go, verdict: compare(version, app.version, app.build)))
}
/// 用 Homebrew 装的命令行程序。只问，不让它更新自己。
func formulae() -> [[String: Any]] {
    guard let brew = ["/opt/homebrew", "/usr/local"].first(where: { files.isExecutableFile(atPath: $0 + "/bin/brew") }) else { return [] }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: brew + "/bin/brew")
    p.arguments = ["outdated", "--formula", "--json=v2"]
    p.environment = ProcessInfo.processInfo.environment.merging(["HOMEBREW_NO_AUTO_UPDATE": "1", "HOMEBREW_NO_ANALYTICS": "1", "PATH": brew + "/bin:/usr/bin:/bin"]) { $1 }
    let pipe = Pipe()
    (p.standardOutput, p.standardError, p.standardInput) = (pipe, FileHandle.nullDevice, FileHandle.nullDevice)
    guard (try? p.run()) != nil, let d = try? JSONSerialization.jsonObject(with: pipe.fileHandleForReading.readDataToEndOfFile()) as? [String: Any] else { return [] }
    return (d["formulae"] as? [[String: Any]] ?? []).compactMap { one in
        guard let name = one["name"] as? String, one["pinned"] as? Bool != true else { return nil }
        return ["path": "brew:" + name, "name": name, "version": (one["installed_versions"] as? [String])?.last ?? "", "found": one["current_version"] as? String ?? "", "from": say("Homebrew，按它上次更新的清单", "Homebrew, as of its last update"), "state": Verdict.newer.rawValue, "go": ["copy": "brew upgrade \(name)"]]
    }
}

// MARK: 存一天，免得每次都去问

let savedFile = dataFolder.appendingPathComponent("updates.json")
let makersFile = dataFolder.appendingPathComponent("makers.json")
func read(_ file: URL) -> [String: Any] { files.contents(atPath: file.path).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:] }
func save(_ value: [String: Any], _ file: URL) {
    try? files.createDirectory(at: dataFolder, withIntermediateDirectories: true)
    try? JSONSerialization.data(withJSONObject: value).write(to: file, options: .atomic)
}
func check() -> [String] {
    var wrong: [String] = []
    func expect(_ what: String, _ ok: Bool) { if !ok { wrong.append(what) } }
    let xml = "<rss xmlns:sparkle='x'><channel><item><sparkle:version>200</sparkle:version><sparkle:shortVersionString>2.0</sparkle:shortVersionString><sparkle:channel>beta</sparkle:channel></item><item><enclosure sparkle:version='150' sparkle:shortVersionString='1.10'/></item><item><sparkle:version>300</sparkle:version><sparkle:minimumSystemVersion>99.0</sparkle:minimumSystemVersion></item><item><enclosure sparkle:version='90' sparkle:shortVersionString='1.9'/></item></channel></rss>"
    expect("feed", best(Feed.read(Data(xml.utf8)))?.short == "1.10")
    for (found, version, build, verdict) in [
        ("1.10", "1.9", "", Verdict.newer), ("1.2.0", "1.2", "", .same), ("1.2-beta", "1.2", "", .same), ("1.2", "1.2-beta", "", .newer), ("1.2-beta.3", "1.2-beta.2", "", .newer), ("v2.0", "1.99.9", "", .newer), ("1.2", "1.2.1", "", .same), ("3.5.1", "3.5", "", .newer), ("3.5.0.1", "3.5", "20", .newer),
        // 公布的版本多带了构建号
        ("3.5.1.1234", "3.5.1", "1234", .same), ("3.5.1.1234", "3.5.1", "3.5.1.1234", .same), ("3.5.1.1234", "3.5.1", "1200", .newer), ("3.5.1.1234", "3.5.1", "1300", .same), ("3.5.1.1234", "3.5.1", "", .unlike), ("3.5.1.1234", "3.5.1", "7", .unlike), ("3.5.2.1234", "3.5.1", "1200", .newer), ("3.5.1", "3.5.1.1234", "1234", .same), ("6.3.0.44805", "6.3.0 (44805)", "6.3.0.44805", .same),
        // 编号方式不同
        ("2026.12", "12.4", "", .unlike), ("12.4", "2026.12", "", .unlike), ("2027.1", "2026.12", "", .newer), ("20261230", "1.4", "", .unlike), ("4321", "3.5.1", "4321", .same), ("4400", "3.5.1", "4321", .newer), ("4321", "3.5.1", "", .unlike), ("stable", "1.0", "", .unlike), ("1.0", "", "", .unlike),
        // 后缀不说明新旧
        ("1.2.3", "1.2.3-arm64", "", .same), ("1.2.4-arm64", "1.2.3-arm64", "", .newer), ("1.2.3+77", "1.2.3", "", .same), ("1.2.3,77", "1.2.3", "", .same), ("1.2.1", "1.2-universal", "", .newer),
    ] { let got = compare(found, version, build); expect("\(found) / \(version) / \(build): \(got)", got == verdict) }
    expect("feed build", compareFeed(build: "1300", short: "3.5.1", version: "3.5.1", own: "1234") == .newer)
    expect("feed same", compareFeed(build: "1234", short: "3.5.1.1234", version: "3.5.1", own: "1234") == .same)
    expect("feed other shape", compareFeed(build: "3.5.1", short: "3.5.1", version: "3.5.1", own: "1234") == .same)
    return wrong
}
switch CommandLine.arguments.dropFirst().first {
case "check":
    tell(check())
    exit(0)
case "open":
    let (how, what) = (CommandLine.arguments[2], CommandLine.arguments[3])
    if how == "launch" { NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: what), configuration: .init()) { _, _ in exit(0) }; RunLoop.main.run(until: Date().addingTimeInterval(10)) }
    else if let url = URL(string: what), ["https", "http", "macappstore"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    tell(true)
    exit(0)
case "last":
    // 一天以内查过的，不用再问
    let old = read(savedFile)
    let fresh = (old["at"] as? Double).map { Date().timeIntervalSince1970 * 1000 - $0 < 86_400_000 } ?? false
    tell(fresh ? old : [:])
    exit(0)
case "casks":
    Task {
        let ok = await casks() != nil
        if !ok { give(up: say("没下载成，看看网络", "The download failed. Check your connection")) }
        tell(true)
        exit(0)
    }
    RunLoop.main.run()
default: break
}
/// 查完的收在一起，最后存下来。
final class Tally {
    private let lock = NSLock()
    private var (left, done, makers): ([App], [[String: Any]], [String: Any])
    init(_ apps: [App]) { (left, done, makers) = (apps, [], read(makersFile)) }
    func next() -> App? { lock.withLock { left.popLast() } }
    func give(_ app: App, _ answer: Answer) {
        var one: [String: Any] = ["path": app.url.path, "name": app.name, "version": app.version]
        switch answer {
        case .found(let found): (one["found"], one["from"], one["go"], one["state"]) = (found.version, found.from, found.go, found.verdict.rawValue)
        case .none: one["state"] = "none"
        case .failed: one["state"] = "failed"
        }
        // 上次看时是另一个开发者签的名，值得留个心
        let team = signature(app.url).team ?? ""
        lock.withLock {
            if let old = makers[app.id] as? String, !old.isEmpty, old != team { one["signer"] = true }
            makers[app.id] = team
        }
        give(one)
    }
    func give(_ one: [String: Any]) {
        lock.withLock { done.append(one) }
        tell(["app": one])
    }
    func finish() {
        save(makers, makersFile)
        // 一个都没问成（多半没有网），留着上次的
        if done.contains(where: { $0["state"] as? String != "failed" && $0["state"] as? String != "none" }) { save(["at": Date().timeIntervalSince1970 * 1000, "apps": done], savedFile) }
    }
}
let apps = installed().compactMap { App($0) }
tell(["count": apps.count])
Task {
    let list = Task { await casks() }
    let brewing = Task.detached { formulae() }
    let store = apps.filter(\.store)
    let tally = Tally(apps.filter { !$0.store })
    await withTaskGroup(of: Void.self) { group in
        group.addTask { await appStore(store) { tally.give($0, $1) } }
        for _ in 0..<10 {
            group.addTask {
                while let app = tally.next() {
                    var answer = await sparkle(app)
                    var failed = false
                    for more in [electron, { cask($0, await list.value) }] {
                        if case .found = answer { break }
                        if case .failed = answer { failed = true }
                        answer = await more(app)
                    }
                    if case .none = answer, failed { answer = .failed }
                    tally.give(app, answer)
                }
            }
        }
    }
    for one in await brewing.value { tally.give(one) }
    tally.finish()
    tell(["done": true])
    exit(0)
}
RunLoop.main.run()
