// 装着的应用有没有新版本：问 App Store、应用自己的更新地址、GitHub 和 Homebrew 的清单。只问，不装。
import AppKit

enum Web {
    /// `failed` 是没问成：没有网、对方太忙。和没有是两回事。
    enum Got { case data(Data), nothing, failed }
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        (c.timeoutIntervalForRequest, c.timeoutIntervalForResource) = (12, 60)
        c.httpAdditionalHeaders = ["User-Agent": "Mozilla/5.0 (Macintosh)"]
        return URLSession(configuration: c)
    }()
    static func get(_ address: String) async -> Got {
        guard let url = URL(string: address), ["http", "https"].contains(url.scheme) else { return .nothing }
        guard let (data, answer) = try? await session.data(from: url), let code = (answer as? HTTPURLResponse)?.statusCode else { return .failed }
        return code == 200 ? .data(data) : [404, 410].contains(code) ? .nothing : .failed
    }
    /// 大的先存成文件再看，不全放进内存。`use` 完就删。
    static func file<T>(_ address: String, _ use: (Data) -> T?) async -> T? {
        guard let url = URL(string: address), let (file, answer) = try? await session.download(from: url) else { return nil }
        defer { try? FileManager.default.removeItem(at: file) }
        guard (answer as? HTTPURLResponse)?.statusCode == 200, let data = try? Data(contentsOf: file, options: .alwaysMapped) else { return nil }
        return use(data)
    }
}
/// 在后面的线程上等一件要联网的事；工具不要了就停。
func waiting<T>(_ job: Job, _ work: @escaping () async -> T) -> T {
    let done = DispatchSemaphore(value: 0)
    var got: T?
    let task = Task { got = await work(); done.signal() }
    job.onStop = { task.cancel() }
    if job.stopped { task.cancel() }
    done.wait()
    return got!
}

enum Updates {
    /// 查到的版本和装着的比：`unlike` 是编号方式不同，比不出来，不能说有新版。
    enum Verdict: String { case newer, same, unlike }
    /// `from` 是从哪查到的：`store`、`feed`、`github`、`site`、`homebrew`。
    struct Found { var (version, from, go): (String, String, [String: String]); var verdict: Verdict }
    enum Answer { case found(Found), none, failed }

    // MARK: 比版本

    private static let early = ["alpha", "beta", "a", "b", "rc", "pre", "preview", "dev", "nightly", "canary", "insider", "insiders", "eap", "snapshot", "test"]
    /// 拆成一段一段：`v1.2-beta.3` 是 1、2、beta、3。`+` 和 `,` 后面是构建的记号，`arm64`、`stable` 这种词不说明新旧，都不算。
    static func pieces(_ s: String) -> [String] {
        s.lowercased().replacing(#/x86_64|x64|arm64/#, with: "").trimmingCharacters(in: CharacterSet(charactersIn: "v ")).prefix { !"+,".contains($0) }.split { ".-_ ()".contains($0) }.map(String.init)
            .filter { $0.first!.isNumber || early.contains($0.trimmingCharacters(in: .decimalDigits)) }
    }
    /// 一段一段比数字。1.10 比 1.9 新，1.2 和 1.2.0 一样，1.2-beta 比 1.2 旧。
    private static func order(_ a: String, _ b: String) -> ComparisonResult {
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
    static func isNewer(_ a: String, than b: String) -> Bool { order(a, b) == .orderedDescending }
    /// 查到的 `found` 比装着的新不新。`build` 是装着的构建号，例如 1234。
    static func compare(_ found: String, _ version: String, _ build: String) -> Verdict {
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
    static func compareFeed(build: String, short: String, version: String, own: String) -> Verdict {
        let shape = { (s: String) in (pieces(s).count > 1, pieces(s).allSatisfy { Int($0) != nil }) }
        if !build.isEmpty, !own.isEmpty, shape(build) == shape(own), compare(build, own, "") != .unlike { return isNewer(build, than: own) ? .newer : .same }
        return short.isEmpty ? .unlike : compare(short, version, own)
    }

    // MARK: 一处处问

    struct App {
        let url: URL, id: String, name: String, version: String, build: String, feed: String?, store: Bool
        init?(_ url: URL) {
            let info = Installed.plist(url)
            guard let id = info["CFBundleIdentifier"] as? String, !id.hasPrefix("com.apple."), !id.hasPrefix("dev.atlas.app") else { return nil }
            (self.url, self.id, name) = (url, id, appTitle(url))
            build = info["CFBundleVersion"] as? String ?? ""
            version = info["CFBundleShortVersionString"] as? String ?? build
            feed = info["SUFeedURL"] as? String ?? UserDefaults(suiteName: id)?.string(forKey: "SUFeedURL")
            store = Installed.isFromStore(url)
        }
    }
    /// App Store 一次问一批；苹果写明一分钟约二十次，问不了一批的隔三秒问一个。
    static func appStore(_ apps: [App], _ give: (App, Answer) -> Void) async {
        let place = Locale.current.region?.identifier.lowercased() ?? "us"
        var left = apps
        var busy = Set<String>()
        func ask(_ query: String, _ some: [App]) async {
            guard case .data(let data) = await Web.get("https://itunes.apple.com/lookup?\(query)&entity=macSoftware"), let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let all = d["results"] as? [[String: Any]] else { return busy.formUnion(some.map(\.id)) }
            for app in some {
                guard let one = all.first(where: { $0["bundleId"] as? String == app.id }), let version = one["version"] as? String else { continue }
                let page = (one["trackViewUrl"] as? String ?? "").replacingOccurrences(of: "https://", with: "macappstore://")
                // 只给了 iPhone 版的，版本号说的不是这一个
                let verdict = one["kind"] as? String == "mac-software" ? compare(version, app.version, app.build) : .unlike
                left.removeAll { $0.url == app.url }
                give(app, .found(Found(version: version, from: "store", go: ["open": page], verdict: verdict)))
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
        for app in left where !Task.isCancelled && numbers[app.url] == nil && app.id.wholeMatch(of: #/[A-Za-z0-9._-]+/#) != nil {
            await ask("bundleId=\(app.id)&country=\(place)", [app])
            try? await Task.sleep(for: .seconds(3))
        }
        for app in left { give(app, busy.contains(app.id) ? .failed : .none) }
    }
    /// Sparkle 的更新单：很多应用自己就照着它更新。
    final class Feed: NSObject, XMLParserDelegate {
        struct Item { var (build, short, channel, least, windows): (String, String, String, String, Bool) = ("", "", "", "", false) }
        private var (items, now, text): ([Item], Item?, String) = ([], nil, "")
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
    static func best(_ items: [Feed.Item]) -> Feed.Item? {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        return items.filter { $0.channel.isEmpty && !$0.windows && !($0.build + $0.short).isEmpty && ($0.least.isEmpty || !isNewer($0.least, than: "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)")) }
            .reduce(nil as Feed.Item?) { a, b in a.map { isNewer(b.build.isEmpty ? b.short : b.build, than: $0.build.isEmpty ? $0.short : $0.build) ? b : $0 } ?? b }
    }
    private static func sparkle(_ app: App) async -> Answer {
        guard let feed = app.feed else { return .none }
        let got = await Web.get(feed)
        if case .failed = got { return .failed }
        guard case .data(let data) = got, let one = best(Feed.read(data)) else { return .none }
        return .found(Found(version: one.short.isEmpty ? one.build : one.short, from: "feed", go: ["launch": app.url.path], verdict: compareFeed(build: one.build, short: one.short, version: app.version, own: app.build)))
    }
    private static func electron(_ app: App) async -> Answer {
        guard let text = try? String(contentsOf: app.url.appendingPathComponent("Contents/Resources/app-update.yml"), encoding: .utf8) else { return .none }
        var d: [String: String] = [:]
        for line in text.split(separator: "\n") { if let at = line.firstIndex(of: ":") { d[line[..<at].trimmingCharacters(in: .whitespaces)] = line[line.index(after: at)...].trimmingCharacters(in: CharacterSet(charactersIn: " '\"")) } }
        let base = d["provider"] == "github" ? d["owner"].flatMap { o in d["repo"].map { "https://github.com/\(o)/\($0)/releases/latest/download" } } : d["provider"] == "generic" ? d["url"]?.trimmingCharacters(in: CharacterSet(charactersIn: "/")) : nil
        guard let base else { return .none }
        let got = await Web.get(base + "/latest-mac.yml")
        if case .failed = got { return .failed }
        guard case .data(let data) = got, let line = String(decoding: data, as: UTF8.self).split(separator: "\n").first(where: { $0.hasPrefix("version:") }) else { return .none }
        let version = line.dropFirst(8).trimmingCharacters(in: CharacterSet(charactersIn: " '\""))
        return .found(Found(version: version, from: d["provider"] == "github" ? "github" : "site", go: ["launch": app.url.path], verdict: compare(version, app.version, app.build)))
    }
    private static func cask(_ app: App, _ book: Recipes.Book?, _ claims: Claims) -> Answer {
        guard let book else { return .failed }
        guard let one = Recipes.of(app.url, app.id, book).first(where: { !($0["token"] as? String ?? "@").contains("@") }), let version = (one["version"] as? String)?.split(separator: ",").first.map(String.init), version != "latest" else { return .none }
        var go = one["auto_updates"] as? Bool == true ? ["launch": app.url.path] : ["open": one["homepage"] as? String ?? ""]
        if case .yes(let mine, let command) = brewed(app.url, claims), command.contains("--cask") { go = ["copy": "brew upgrade --cask \(mine)"] }
        // 清单里的版本常带着构建号，和应用自己写的不一样
        return .found(Found(version: version, from: "homebrew", go: go, verdict: compare(version, app.version, app.build)))
    }

    /// 分着问，一个个拿。
    private final class Line {
        private let lock = NSLock()
        private var left: [App]
        init(_ apps: [App]) { left = apps }
        func next() -> App? { Task.isCancelled ? nil : lock.withLock { left.popLast() } }
    }
    static func check(_ apps: [App], casks: URL, _ give: @escaping ([String: Any]) -> Void) async {
        let list = Task { await Recipes.fetch(casks) ? Recipes.read(casks, for: apps.map(\.url)) : nil }
        let (claims, line) = (Claims(), Line(apps.filter { !$0.store }))
        let tell = { (app: App, answer: Answer) in
            if Task.isCancelled { return }
            var one: [String: Any] = ["path": app.url.path, "id": app.id, "name": app.name, "version": app.version]
            switch answer {
            case .found(let found): (one["found"], one["from"], one["go"], one["state"]) = (found.version, found.from, found.go, found.verdict.rawValue)
            case .none: one["state"] = "none"
            case .failed: one["state"] = "failed"
            }
            if let team = Installed.signature(app.url).team { one["team"] = team }
            give(one)
        }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await appStore(apps.filter(\.store), tell) }
            for _ in 0..<10 {
                group.addTask {
                    while let app = line.next() {
                        var answer = await sparkle(app)
                        var failed = false
                        for more in [electron, { cask($0, await list.value, claims) }] {
                            if case .found = answer { break }
                            if case .failed = answer { failed = true }
                            answer = await more(app)
                        }
                        if case .none = answer, failed { answer = .failed }
                        tell(app, answer)
                    }
                }
            }
        }
    }
}

/// 先说 `{count, brew}`：一共问几个，这台电脑有没有 Homebrew；再一批批说查到的。
func appUpdates(_ job: Job) throws -> Any? {
    let (apps, batch) = (Installed.all().compactMap { Updates.App($0) }, Batch(job))
    job.say(["count": apps.count, "brew": Claims.rooms.contains { Disk.files.isExecutableFile(atPath: $0 + "/bin/brew") }])
    waiting(job) { await Updates.check(apps, casks: Recipes.file(job)) { batch.add($0) } }
    batch.flush()
    return nil
}
