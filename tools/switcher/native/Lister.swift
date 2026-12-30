// 列窗口。每个应用在自己的线上问，总共只等 80 毫秒：没回话的先用上次的，回了再补上；谁卡死了都拖不住按键。
import AppKit

struct Pane {
    /// `empty` 是没有窗口的应用。
    enum Spot { case here, hidden, minimized, away, full, empty }
    var id: CGWindowID, pid: pid_t, bundle = "", name: String, title: String, frame: CGRect, spot = Spot.here
    var icon: NSImage?
    /// 应用没回话，这是上次的样子。
    var stale = false
    /// 应用自己报的那个，能叫、能关；别的桌面上的没有。
    var window: AppWindow?
    var app: NSRunningApplication?
}
func rawWindows() -> [Raw] {
    let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.compactMap { one in
        guard let id = one[kCGWindowNumber as String] as? CGWindowID, let pid = one[kCGWindowOwnerPID as String] as? pid_t, let box = one[kCGWindowBounds as String], let frame = CGRect(dictionaryRepresentation: box as! CFDictionary) else { return nil }
        return Raw(id: id, pid: pid, layer: one[kCGWindowLayer as String] as? Int ?? 0, alpha: one[kCGWindowAlpha as String] as? Double ?? 1, frame: frame, title: one[kCGWindowName as String] as? String ?? "", onscreen: one[kCGWindowIsOnscreen as String] as? Bool ?? false)
    }
}
/// 屏幕上的，从前到后。
func onscreen() -> [CGWindowID] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.filter { $0[kCGWindowLayer as String] as? Int == 0 }.compactMap { $0[kCGWindowNumber as String] as? CGWindowID }
}
/// 一个应用现在在屏幕上的窗口，不管哪一层：有的虚拟机全屏时把窗口放得很高。
func frames(of pid: pid_t) -> [CGRect] {
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return all.filter { $0[kCGWindowOwnerPID as String] as? pid_t == pid && $0[kCGWindowAlpha as String] as? Double ?? 1 > 0.1 }.compactMap { ($0[kCGWindowBounds as String]).flatMap { CGRect(dictionaryRepresentation: $0 as! CFDictionary) } }
}

/// 只跑一次的命令里等结果：主线程不能停，结果要从那里来。
func wait<T>(_ seconds: Double, _ job: (@escaping (T) -> Void) -> Void) -> T? {
    var got: T?
    job { got = $0 }
    let end = Date() + seconds
    while got == nil, Date() < end { RunLoop.main.run(until: Date() + 0.01) }
    return got
}
/// 只在主线程上用。
final class Lister {
    static let limit = 0.08
    private(set) var places: Places
    private let queue = DispatchQueue(label: "windows", qos: .userInteractive, attributes: .concurrent)
    /// 每个应用上次报的。
    private var known: [pid_t: [AppWindow]] = [:]
    /// 每个应用上次在前面是什么时候。
    private var used: [pid_t: Date] = [:]
    /// 问了还没回的：卡死的应用不一遍遍地问。
    private var asking = Set<pid_t>()
    private var file: URL? // 记下哪些窗口在别的桌面，“找一个窗口”是另外启动的，也用得上
    /// 晚到的那几个补上以后说一声。
    var late: () -> Void = {}
    /// 去问一个应用。自检时换成假的。
    var ask: (NSRunningApplication) -> [AppWindow] = windows(of:)

    init(remember: Bool) {
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1)
        let url = dataFolder.appendingPathComponent("places.json")
        let old = (try? Data(contentsOf: url)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: [Int]] } ?? [:]
        places = Places(left: Set((old["left"] ?? []).map { CGWindowID($0) }), gone: Set((old["gone"] ?? []).map { CGWindowID($0) }))
        guard remember else { return }
        file = url
        front.changed.append { [weak self] in
            if let pid = front.app?.processIdentifier { self?.used[pid] = Date() }
            self?.look()
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.look(moved: true) }
        look()
    }
    /// 记一眼屏幕上有哪些。换应用、换桌面时各一次，一次一两毫秒，平时不看。
    func look(moved: Bool = false) {
        let before = (places.left, places.gone)
        places.look(onscreen(), exist: Set(rawWindows().map(\.id)), moved: moved)
        guard let file, before != (places.left, places.gone) else { return }
        try? JSONSerialization.data(withJSONObject: ["left": places.left.map(Int.init), "gone": places.gone.map(Int.init)]).write(to: file, options: .atomic)
    }
    func missing(_ id: CGWindowID) { places.missing(id) }

    /// 列好了在主线程上给 `done`，最多等 `limit`。`only` 是只要一个应用的；`bare` 是没有窗口的应用也要。
    func list(only: NSRunningApplication? = nil, ignored: [String], away: Bool, bare: Bool = false, limit: Double = Lister.limit, done: @escaping ([Pane]) -> Void) {
        let apps = (only.map { [$0] } ?? NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }).filter { !ignored.contains($0.bundleIdentifier ?? "") }
        var waiting = Set(apps.map(\.processIdentifier))
        known = known.filter { pid, _ in only != nil || waiting.contains(pid) }
        var over = false
        let finish = { [weak self] in
            guard let self, !over else { return }
            over = true
            done(self.gather(apps, late: self.asking, away: away, bare: bare))
        }
        for app in apps {
            let pid = app.processIdentifier
            guard asking.insert(pid).inserted else { continue } // 上次问的还没回，等它，不另开一条
            queue.async {
                let found = self.ask(app)
                DispatchQueue.main.async {
                    self.asking.remove(pid)
                    self.known[pid] = found
                    waiting.remove(pid)
                    // 上一轮问的，这一轮才回，也算晚到
                    if over { self.late() } else if waiting.isEmpty { finish() }
                }
            }
        }
        if waiting.isEmpty { return finish() }
        let timer = Timer(timeInterval: limit, repeats: false) { _ in finish() }
        RunLoop.main.add(timer, forMode: .common)
    }
    /// 不再问，只按现在知道的重新拼一遍。
    func again(only: NSRunningApplication? = nil, ignored: [String], away: Bool, bare: Bool = false) -> [Pane] {
        gather((only.map { [$0] } ?? NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }).filter { !ignored.contains($0.bundleIdentifier ?? "") }, late: asking, away: away, bare: bare)
    }
    private func gather(_ apps: [NSRunningApplication], late: Set<pid_t>, away: Bool, bare: Bool) -> [Pane] {
        look()
        let raws = rawWindows()
        let order = Dictionary(onscreen().enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        let exist = Set(raws.map(\.id))
        let byID = Dictionary(apps.map { ($0.processIdentifier, $0) }, uniquingKeysWith: { a, _ in a })
        var out: [Pane] = []
        for app in apps {
            let (pid, stale) = (app.processIdentifier, late.contains(app.processIdentifier))
            func pane(_ id: CGWindowID, _ title: String, _ frame: CGRect, _ window: AppWindow?) -> Pane {
                Pane(id: id, pid: pid, bundle: app.bundleIdentifier ?? "", name: app.localizedName ?? "", title: title, frame: frame, icon: app.icon, stale: stale, window: window, app: app)
            }
            if let mine = known[pid] {
                out += mine.filter { !stale || exist.contains($0.id) }.map { one in
                    var it = pane(one.id, one.title, one.frame, one)
                    it.spot = one.minimized ? .minimized : app.isHidden ? .hidden : .here
                    return it
                }
            } else if stale { // 第一次问就没回：照系统的窗口列表列，至少能切到
                out += raws.filter { $0.pid == pid && $0.onscreen && $0.layer == 0 && $0.alpha > 0.1 && $0.frame.width > 80 && $0.frame.height > 60 }.map { pane($0.id, $0.title, $0.frame, nil) }
            }
        }
        let others = away || bare ? elsewhere(raws, listed: Set(out.map(\.id)), apps: Set(byID.keys), places: places, screens: NSScreen.screens.map(\.frame.size), titles: CGPreflightScreenCaptureAccess()) : []
        if away {
            for (raw, full) in others {
                guard let app = byID[raw.pid], !app.isHidden else { continue }
                out.append(Pane(id: raw.id, pid: raw.pid, bundle: app.bundleIdentifier ?? "", name: app.localizedName ?? "", title: raw.title, frame: raw.frame, spot: full ? .full : .away, icon: app.icon, app: app))
            }
        }
        // 屏幕上的照前后；别的桌面的照上次用；藏着的、收着的最后
        func rank(_ one: Pane) -> (Int, Double) {
            if let n = order[one.id] { return (0, Double(n)) }
            let recent = -(places.used[one.id]?.timeIntervalSince1970 ?? 0)
            return (one.spot == .minimized ? 3 : one.spot == .hidden ? 2 : 1, recent)
        }
        let sorted = out.map { ($0, rank($0)) }.sorted { ($0.1.0, $0.1.1, $0.0.id) < ($1.1.0, $1.1.1, $1.0.id) }.map(\.0)
        guard bare else { return sorted }
        used = used.filter { byID[$0.key] != nil }
        let ready = apps.filter { $0.isFinishedLaunching && !$0.isTerminated }.map(\.processIdentifier)
        return sorted + windowless(ready, listed: Set(out.map(\.pid)), away: Set(others.map(\.raw.pid)), late: late.filter { known[$0] == nil }, used: used).compactMap { pid in
            byID[pid].map { Pane(id: stand(for: pid), pid: pid, bundle: $0.bundleIdentifier ?? "", name: $0.localizedName ?? "", title: "", frame: .zero, spot: .empty, icon: $0.icon, app: $0) }
        }
    }
}

// MARK: 切过去
private let raising = DispatchQueue(label: "raise", qos: .userInteractive, attributes: .concurrent)
/// 第几次切。等着看成没成时又切了别的，前一次就不管了。
private var turn = 0
/// 应用的“窗口”菜单里列着它所有桌面上的窗口，点那一条，系统会自己换过去。
private func windowMenu(_ app: NSRunningApplication, _ title: String) -> AXUIElement? {
    guard !title.isEmpty, let bar = AXUIElement.of(app).element(kAXMenuBarAttribute) else { return nil }
    for top in bar.kids.dropFirst().reversed() {
        for item in top.kids.first?.kids ?? [] where item.read(kAXIdentifierAttribute, String.self) == "makeKeyAndOrderFront:" && item.read(kAXTitleAttribute, String.self) == title { return item }
    }
    return nil
}
/// 切到这个窗口，在主线程上说成没成。`missing` 是应用到了，窗口却没有。
enum Arrived { case yes, refused, missing }
func go(_ pane: Pane, done: @escaping (Arrived) -> Void) {
    let pid = pane.pid
    turn += 1
    let mine = turn
    let isFront = { mine != turn || NSWorkspace.shared.frontmostApplication?.processIdentifier == pid }
    if pane.spot == .empty, let url = pane.app?.bundleURL {
        // 和点程序坞一样：再打开一次，应用自己会开一个新窗口
        let how = NSWorkspace.OpenConfiguration()
        (how.activates, how.addsToRecentItems) = (true, false)
        NSWorkspace.shared.openApplication(at: url, configuration: how)
    }
    raising.async {
        var found = true
        if let window = pane.window { window.raise() } else if pane.spot != .empty, let app = pane.app {
            found = false
            AXUIElement.of(app).set(kAXFrontmostAttribute, kCFBooleanTrue)
            app.activate()
            var asked = false
            for n in 0..<25 { // 换桌面的动画要大半秒，等它把窗口报出来
                usleep(60_000)
                if let real = windows(of: app).first(where: { $0.id == pane.id }) { real.raise(); found = true; break }
                if n >= 6, !asked, let item = windowMenu(app, pane.title) { asked = true; item.act(kAXPressAction) }
            }
        }
        for _ in 0..<15 {
            if DispatchQueue.main.sync(execute: isFront) { return DispatchQueue.main.async { done(found || pane.stale ? .yes : .missing) } }
            usleep(100_000)
        }
        DispatchQueue.main.async { done(.refused) }
    }
}

/// 自检：有一个应用半天不回话时，照样按时列出来，用它上次的；回了再补；没回以前不再去问。只看开着哪些应用，不去碰它们。
func checkLister() -> [String] {
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    guard let stuck = apps.first, apps.count > 1, let real = rawWindows().first(where: \.onscreen) else { return [] }
    var wrong: [String] = []
    func expect(_ name: String, _ ok: Bool) { if !ok { wrong.append(name) } }
    let lister = Lister(remember: false)
    let lock = NSLock()
    var (asked, slow, came) = (0, false, false)
    lister.ask = { app in
        guard app == stuck else { return [] }
        let sleepy = lock.withLock { asked += 1; return slow }
        if sleepy { usleep(600_000) }
        return [AppWindow(id: real.id, app: app, title: sleepy ? "新" : "旧", frame: real.frame, minimized: false, element: AXUIElementCreateSystemWide())]
    }
    lister.late = { came = true }
    func list() -> (panes: [Pane], took: Double) {
        let from = Date()
        let panes: [Pane] = wait(3) { lister.list(ignored: [], away: false, done: $0) } ?? []
        return (panes, -from.timeIntervalSinceNow)
    }
    expect("都回话时不算旧的", list().panes.map(\.stale) == [false])
    lock.withLock { slow = true }
    let second = list()
    expect("按时列出来，用了 \(second.took) 秒", second.took < 0.25)
    expect("用上次的，标成旧的", second.panes.map(\.title) == ["旧"] && second.panes.map(\.stale) == [true])
    _ = list()
    expect("没回以前不再问", lock.withLock { asked } == 2)
    let end = Date() + 2
    while !came, Date() < end { RunLoop.main.run(until: Date() + 0.02) }
    expect("晚到的补上", came && lister.again(ignored: [], away: false).map(\.title) == ["新"])
    return wrong
}
