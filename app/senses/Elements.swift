// 读别的应用的菜单和菜单栏右边的图标，替用户点其中一项。要系统的“辅助功能”。菜单怎么读在 `tools/shared/native/Menus.swift`。
import AppKit

enum Elements {
    /// 问图标时，一个应用最多等多久。没反应的跳过，不让别人跟着等。
    static let patience: Float = 0.3
    /// 读一个应用的菜单，每问一句最多等多久。不设的话系统等六秒。
    private static let calm: Void = { AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1) }()

    private static func need() throws {
        guard AXIsProcessTrusted() else { throw Trouble("system:accessibility") }
        calm
    }
    private static func app(_ job: Job) throws -> NSRunningApplication {
        if let pid = job.data["pid"] as? Int {
            guard let app = Int32(exactly: pid).flatMap(NSRunningApplication.init(processIdentifier:)), !app.isTerminated else { throw Trouble("gone:app") }
            return app
        }
        // 记住的图标：应用重开以后 `pid` 会变，按编号找
        if let id = job.data["app"] as? String {
            guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: id).first(where: { !$0.isTerminated }) else { throw Trouble("gone:app") }
            return app
        }
        guard let app = NSWorkspace.shared.frontmostApplication else { throw Trouble("gone:app") }
        return app
    }
    private static func quiet(_ app: NSRunningApplication) -> Trouble { Trouble("failed:quiet \(app.localizedName ?? "")") }

    // MARK: 菜单
    /// `keys` 是只要有快捷键的。应用没反应就直说，不让人以为它没有菜单。
    static func list(_ job: Job) throws -> Any? {
        try need()
        let (app, from) = (try app(job), Date())
        // 27.3 起能只给几个应用，没给的这里直接拒绝
        var bar: CFTypeRef?
        if AXUIElementCopyAttributeValue(AXUIElement.of(app), kAXMenuBarAttribute as CFString, &bar) == .apiDisabled { throw Trouble("system:accessibility") }
        let list = menus(app, only: job.data["keys"] as? Bool ?? false)
        if list.isEmpty, Date().timeIntervalSince(from) > 0.9 { throw quiet(app) }
        var finder = Finder()
        let items = list.map { one -> [String: Any] in
            ["path": one.path.map(String.init).joined(separator: "."), "titles": one.titles, "find": finder.names(one.titles), "keys": one.keys, "on": one.on, "checked": one.checked]
        }
        return ["pid": app.processIdentifier, "app": app.localizedName ?? "", "id": app.bundleIdentifier ?? "", "icon": picture(app.icon, 32) ?? "", "items": items] as [String: Any]
    }

    // MARK: 菜单栏右边的图标
    /// 问一个应用有哪几个图标。没反应是空的（nil），没有图标是空列表。
    private static func icons(of app: NSRunningApplication) -> [(n: Int, element: AXUIElement, title: String)]? {
        let from = Date()
        /// 有的后台程序本来就不支持，马上就报错；等满了才报错的是卡住了。
        func stuck() -> Bool { Date().timeIntervalSince(from) >= Double(patience) * 0.8 }
        func patient(_ one: AXUIElement) -> AXUIElement { AXUIElementSetMessagingTimeout(one, patience); return one }
        guard let bar = patient(AXUIElement.of(app)).element("AXExtrasMenuBar") else { return stuck() ? nil : [] }
        var found: [(Int, AXUIElement, String)] = []
        for (n, item) in patient(bar).kids.enumerated() {
            let names = patient(item).many([kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute])
            found.append((n, item, names.lazy.compactMap { $0 as? String }.first { !$0.isEmpty } ?? ""))
            // 问到一半卡住了：已经拿到的先用
            if Date().timeIntervalSince(from) > 1 { break }
        }
        return found.isEmpty && stuck() ? nil : found
    }
    /// 同时问，谁先答就先说谁的，返回没回答的。`ask` 分开给，好用假的试。
    static func askAll<T>(_ apps: [T], within: Double, ask: @escaping (T) -> [[String: Any]]?, say: @escaping ([[String: Any]]) -> Void) -> [T] {
        let (lock, group) = (NSLock(), DispatchGroup())
        var (waiting, over) = (Set(apps.indices), false)
        // 卡住的只占住自己那条线，所以线要比应用卡住的可能多
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 24
        queue.qualityOfService = .userInteractive
        for n in apps.indices {
            group.enter()
            queue.addOperation {
                let answer = ask(apps[n])
                lock.withLock {
                    guard !over, let answer else { return }
                    waiting.remove(n)
                    if !answer.isEmpty { say(answer) }
                }
                group.leave()
            }
        }
        _ = group.wait(timeout: .now() + within)
        return lock.withLock {
            over = true
            return waiting.sorted().map { apps[$0] }
        }
    }
    static func trays(_ job: Job) throws -> Any? {
        try need()
        let apps = NSWorkspace.shared.runningApplications.filter { $0.processIdentifier != getpid() && !$0.isTerminated }
        let silent = askAll(apps, within: 3, ask: { app in
            guard !job.stopped else { return [] }
            guard let mine = icons(of: app) else { return nil }
            guard !mine.isEmpty else { return [] }
            let (name, image) = (app.localizedName ?? "", picture(app.icon, 32) ?? "")
            return mine.map { one in
                let titles = one.title.isEmpty || one.title == name ? [name] : [name, one.title]
                return ["pid": app.processIdentifier, "n": one.n, "app": app.bundleIdentifier ?? "", "titles": titles, "find": titles.map(findable), "icon": image]
            }
        }, say: { job.say($0) })
        return silent.map { ["pid": $0.processIdentifier, "name": $0.localizedName ?? ""] as [String: Any] }
    }

    // MARK: 点
    /// 点菜单里的一条（`path` 和 `title`），或者菜单栏右边的第 `n` 个图标。
    static func press(_ job: Job) throws -> Any? {
        try need()
        let app = try Self.app(job)
        if let n = job.data["n"] as? Int {
            guard let all = icons(of: app) else { throw quiet(app) }
            // 应用多放、少放一个，第几个就变了，先按名字认；名字会变的（例如写着数字）再按第几个
            let name = job.data["name"] as? String ?? ""
            guard let one = (all.first { !name.isEmpty && $0.title == name } ?? all.first { $0.n == n })?.element else { throw Trouble("gone:icon") }
            // 菜单开着时，有的应用要等菜单收起才回答
            guard act(one, kAXPressAction, 1.5) || one.act(kAXShowMenuAction) else { throw Trouble("failed:cantPress") }
            return true
        }
        guard let one = menuItem(app, try job.text("path").split(separator: ".").compactMap { Int($0) }, try job.text("title")) else { throw Trouble("failed:menuChanged") }
        // 点出一个要用户回答的窗口时，有的应用要等它关掉才回答
        guard act(one, kAXPressAction, 1) else { throw Trouble("failed:cantPress") }
        return true
    }
    /// 等满了还没回答，是它正忙着做，算点到了。
    private static func act(_ one: AXUIElement, _ name: String, _ wait: Float) -> Bool {
        AXUIElementSetMessagingTimeout(one, wait)
        let from = Date()
        return one.act(name) || Date().timeIntervalSince(from) >= Double(wait) * 0.9
    }

    // MARK: 用拼音和首字母找
    /// 系统把多音字一律念成最常见的那个音，菜单里常见的几个先换成同音字，不然“重做”只能用 zhongzuo 找到。
    private static let sounds: [(NSRegularExpression, String)] = [
        ("重(?=[做新命复置启载排试设组绘])", "虫"), ("长(?=[截度按宽边])", "常"), ("(?<=[延加])长", "常"), ("调(?=[整大小节高低暗亮])", "条"),
        ("行(?=[距高号首尾数间])", "航"), ("(?<=[换多单整空每银])行", "航"), ("还(?=原)", "环"),
    ].map { (try! NSRegularExpression(pattern: $0.0), $0.1) }
    private static let doubtful = CharacterSet(charactersIn: "重长调行还")
    /// 原文、全拼、首字母，一行一样。
    static func findable(_ name: String) -> String {
        guard name.rangeOfCharacter(from: doubtful) != nil else { return Installed.searchable(name) }
        let said = sounds.reduce(name) { text, one in one.0.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: one.1) }
        // 第一行是原文，换过字的那份只取读音
        return ([name.lowercased()] + Installed.searchable(said).split(separator: "\n", omittingEmptySubsequences: false).dropFirst().map(String.init)).joined(separator: "\n")
    }
    /// 菜单一条条的，父级的名字反复出现，算过就记着。
    private struct Finder {
        private var known: [String: String] = [:]
        mutating func names(_ titles: [String]) -> [String] {
            titles.map { title in
                if let old = known[title] { return old }
                let new = findable(title)
                known[title] = new
                return new
            }
        }
    }
}
