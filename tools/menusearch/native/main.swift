import AppKit

/// 一个应用最多等多久。没反应的跳过，不让别人跟着等。
let patience: Float = 0.3

/// 问一个应用它在菜单栏右边有哪几个图标。没反应是空的（nil），没有图标是空列表。
func icons(of app: NSRunningApplication) -> [(n: Int, element: AXUIElement, title: String)]? {
    let from = Date()
    /// 有的后台程序本来就不支持，马上就报错；等满了才报错的是卡住了。
    func stuck() -> Bool { Date().timeIntervalSince(from) >= Double(patience) * 0.8 }
    guard let bar = AXUIElement.of(app).patient().element("AXExtrasMenuBar") else { return stuck() ? nil : [] }
    var found: [(Int, AXUIElement, String)] = []
    for (n, item) in bar.patient().kids.enumerated() {
        let names = item.patient().many([kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute])
        found.append((n, item, names.lazy.compactMap { $0 as? String }.first { !$0.isEmpty } ?? ""))
        // 问到一半卡住了：已经拿到的先用
        if Date().timeIntervalSince(from) > 1 { break }
    }
    return found.isEmpty && stuck() ? nil : found
}
extension AXUIElement {
    func patient() -> AXUIElement { AXUIElementSetMessagingTimeout(self, patience); return self }
}

/// 同时问，谁先答就先说谁的，最后说哪几个没回答。`ask` 分开给，好用假的试。
func askAll<T>(_ apps: [T], within: Double, ask: @escaping (T) -> [[String: Any]]?, say: @escaping ([String: Any]) -> Void, name: @escaping (T) -> [String: Any]) {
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
                if !answer.isEmpty { say(["icons": answer]) }
            }
            group.leave()
        }
    }
    _ = group.wait(timeout: .now() + within)
    lock.withLock {
        over = true
        say(["silent": waiting.sorted().map { name(apps[$0]) }])
    }
}
func stream() throws {
    try needAccess()
    let apps = NSWorkspace.shared.runningApplications.filter { $0.processIdentifier != getpid() && !$0.isTerminated }
    askAll(apps, within: 3, ask: { app in
        guard let mine = icons(of: app) else { return nil }
        guard !mine.isEmpty else { return [] }
        let (name, image) = (app.localizedName ?? "", picture(app.icon, 32) ?? "")
        return mine.map { one in
            let titles = one.title.isEmpty || one.title == name ? [name] : [name, one.title]
            return ["pid": app.processIdentifier, "n": one.n, "titles": titles, "find": titles.map(findable), "icon": image]
        }
    }, say: { tell($0) }, name: { ["pid": $0.processIdentifier, "name": $0.localizedName ?? ""] })
}
func check() -> [String: Bool] {
    var said: [[String: Any]] = []
    let from = Date()
    // 0.4 秒那个是卡住的，2 号答得慢，3 号说自己没反应
    askAll([0, 1, 2, 3, 4], within: 0.25, ask: { n in
        usleep([1000, 400_000, 80_000, 1000, 1000][n])
        return n == 3 ? nil : n == 4 ? [] : [["n": n]]
    }, say: { said.append($0) }, name: { ["pid": $0] })
    let took = Date().timeIntervalSince(from)
    let order = said.compactMap { ($0["icons"] as? [[String: Any]])?.first?["n"] as? Int }
    usleep(300_000)
    return ["先答的先出": order == [0, 2], "没回答的说出来": (said.last?["silent"] as? [[String: Any]])?.compactMap { $0["pid"] as? Int } == [1, 3], "不等卡住的": took < 0.35, "说完就不再说": said.count == 3]
}

switch CommandLine.arguments.dropFirst().first {
case "check": tell(check()); exit(0)
case "stream":
    do { try stream(); exit(0) } catch { give(up: explain(error)) }
default:
    once(menuJobs.merging([
        "menus": findableMenus,
        "open": { args in
            try needAccess()
            // 只问这一个应用
            guard args.count == 2, let pid = Int32(args[0]), let app = NSRunningApplication(processIdentifier: pid) else { throw Problem("这个应用退出了", "That app quit") }
            guard let all = icons(of: app) else { throw Problem("\(app.localizedName ?? "这个应用")没反应，等它缓过来再试", "\(app.localizedName ?? "That app") isn’t responding. Try again in a moment") }
            guard let one = all.first(where: { "\($0.n)" == args[1] })?.element else { throw Problem("这个图标不在了", "That icon is gone") }
            // 菜单开着时，有的应用要等菜单收起才回答
            AXUIElementSetMessagingTimeout(one, 1.5)
            let from = Date()
            guard one.act(kAXPressAction) || Date().timeIntervalSince(from) >= 1.4 || one.act(kAXShowMenuAction) else { throw Problem("这个图标点不了", "That icon can’t be clicked") }
            return true
        },
    ]) { $1 })
}
