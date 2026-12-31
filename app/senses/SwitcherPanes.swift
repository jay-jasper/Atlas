// 列窗口。每个应用在自己的线上问，总共只等 80 毫秒：没回话的先用上次的，回了再补上；谁卡死了都拖不住按键。
import AppKit

/// 公开的函数，只是 Swift 里没给：它的数组里直接放编号，不是对象。
@_silgen_name("CGWindowListCreate") private func windowNumbers(_: UInt32, _: CGWindowID) -> Unmanaged<CFArray>?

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
extension Panes {
    static func rawWindows() -> [PaneRaw] {
        let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return all.compactMap { one in
            guard let id = one[kCGWindowNumber as String] as? CGWindowID, let pid = one[kCGWindowOwnerPID as String] as? pid_t, let box = one[kCGWindowBounds as String], let frame = CGRect(dictionaryRepresentation: box as! CFDictionary) else { return nil }
            return PaneRaw(id: id, pid: pid, layer: one[kCGWindowLayer as String] as? Int ?? 0, alpha: one[kCGWindowAlpha as String] as? Double ?? 1, frame: frame, title: one[kCGWindowName as String] as? String ?? "", onscreen: one[kCGWindowIsOnscreen as String] as? Bool ?? false)
        }
    }
    /// 现在有哪些窗口，只要编号：换应用时每次都看，不把标题也读一遍。
    static func ids() -> Set<CGWindowID> {
        guard let all = windowNumbers(CGWindowListOption([.optionAll, .excludeDesktopElements]).rawValue, kCGNullWindowID)?.takeRetainedValue() else { return [] }
        return Set((0..<CFArrayGetCount(all)).map { CGWindowID(truncatingIfNeeded: UInt(bitPattern: CFArrayGetValueAtIndex(all, $0))) })
    }
    /// 屏幕上的，从前到后。
    static func onscreen() -> [CGWindowID] {
        let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return all.filter { $0[kCGWindowLayer as String] as? Int == 0 }.compactMap { $0[kCGWindowNumber as String] as? CGWindowID }
    }
    /// 一个应用现在在屏幕上的窗口，不管哪一层：有的虚拟机全屏时把窗口放得很高。
    static func frames(of pid: pid_t) -> [CGRect] {
        let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return all.filter { $0[kCGWindowOwnerPID as String] as? pid_t == pid && $0[kCGWindowAlpha as String] as? Double ?? 1 > 0.1 }.compactMap { ($0[kCGWindowBounds as String]).flatMap { CGRect(dictionaryRepresentation: $0 as! CFDictionary) } }
    }
}
/// 只在主线程上用。
final class PaneLister {
    static let limit = 0.08
    private(set) var places: PanePlaces
    private let queue = DispatchQueue(label: "windows", qos: .userInteractive, attributes: .concurrent)
    /// 每个应用上次报的。
    private var known: [pid_t: [AppWindow]] = [:]
    /// 每个应用上次在前面是什么时候。
    private var used: [pid_t: Date] = [:]
    /// 图标先画成一张图留着。系统给的每次都要重新解，四十个窗口就要五十毫秒，面板会出来得慢。
    private var icons: [pid_t: NSImage] = [:]
    private func icon(_ app: NSRunningApplication) -> NSImage? {
        if let old = icons[app.processIdentifier] { return old }
        guard let image = app.icon, let flat = CGContext(data: nil, width: 192, height: 192, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return app.icon }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: flat, flipped: false)
        image.draw(in: CGRect(x: 0, y: 0, width: 192, height: 192))
        NSGraphicsContext.restoreGraphicsState()
        icons[app.processIdentifier] = flat.makeImage().map { NSImage(cgImage: $0, size: CGSize(width: 96, height: 96)) }
        return icons[app.processIdentifier]
    }
    /// 问了还没回的：卡死的应用不一遍遍地问。
    private var asking = Set<pid_t>()
    private let file: URL? // 记下哪些窗口在别的桌面：这个程序重开以后、只列一次时，都用得上
    private let notices = Notices()
    /// 晚到的那几个补上以后说一声。
    var late: () -> Void = {}
    /// 去问一个应用。自检时换成假的。
    var ask: (NSRunningApplication) -> [AppWindow] = windows(of:)
    /// 系统的窗口列表、只有编号的、屏幕上从前到后有哪些。也能换成假的。
    var system: (raws: () -> [PaneRaw], ids: () -> Set<CGWindowID>, front: () -> [CGWindowID]) = (Panes.rawWindows, Panes.ids, Panes.onscreen)

    /// `file` 是上次记下的；`remember` 是一直开着，换应用、换桌面时接着记。
    init(_ file: URL?, remember: Bool = false) {
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1)
        let old = file.flatMap { try? JSONSerialization.jsonObject(with: Data(contentsOf: $0)) as? [String: [Int]] } ?? [:]
        let ids = { (name: String) in Set((old[name] ?? []).compactMap { CGWindowID(exactly: $0) }) }
        places = PanePlaces(left: ids("left"), gone: ids("gone"))
        self.file = remember ? file : nil
        guard remember else { return }
        notices.onFront { [weak self] in
            if let pid = front.app?.processIdentifier { self?.used[pid] = Date() }
            self?.look()
        }
        notices.on(NSWorkspace.activeSpaceDidChangeNotification) { [weak self] in self?.look(moved: true) }
        look()
    }
    /// 只列一次，别的桌面上有哪些照别人记着的。
    init(places: PanePlaces) { (self.places, file) = (places, nil) }
    /// 不用了。
    func close() { notices.close(); late = {} }
    /// 记一眼屏幕上有哪些。换应用、换桌面时各一次，一次一两毫秒，平时不看。
    func look(moved: Bool = false) {
        let before = (places.left, places.gone)
        places.look(system.front(), exist: system.ids(), moved: moved)
        guard let file, before != (places.left, places.gone) else { return }
        try? JSONSerialization.data(withJSONObject: ["left": places.left.map(Int.init), "gone": places.gone.map(Int.init)]).write(to: file, options: .atomic)
    }
    func missing(_ id: CGWindowID) { places.missing(id) }

    /// 列好了在主线程上给 `done`，最多等 `limit`。`only` 是只要一个应用的；`bare` 是没有窗口的应用也要。
    func list(only: NSRunningApplication? = nil, ignored: [String], away: Bool, bare: Bool = false, limit: Double = PaneLister.limit, done: @escaping ([Pane]) -> Void) {
        let apps = (only.map { [$0] } ?? NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }).filter { !ignored.contains($0.bundleIdentifier ?? "") }
        var waiting = Set(apps.map(\.processIdentifier))
        known = known.filter { pid, _ in only != nil || waiting.contains(pid) }
        icons = icons.filter { pid, _ in only != nil || waiting.contains(pid) }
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
        let raws = system.raws()
        let order = Dictionary(system.front().enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        let exist = Set(raws.map(\.id))
        let byID = Dictionary(apps.map { ($0.processIdentifier, $0) }, uniquingKeysWith: { a, _ in a })
        var out: [Pane] = []
        for app in apps {
            let (pid, stale) = (app.processIdentifier, late.contains(app.processIdentifier))
            func pane(_ id: CGWindowID, _ title: String, _ frame: CGRect, _ window: AppWindow?) -> Pane {
                Pane(id: id, pid: pid, bundle: app.bundleIdentifier ?? "", name: app.localizedName ?? "", title: title, frame: frame, icon: icon(app), stale: stale, window: window, app: app)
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
        let others = away || bare ? Panes.elsewhere(raws, listed: Set(out.map(\.id)), apps: Set(byID.keys), places: places, screens: NSScreen.screens.map(\.frame.size), titles: CGPreflightScreenCaptureAccess()) : []
        if away {
            for (raw, full) in others {
                guard let app = byID[raw.pid], !app.isHidden else { continue }
                out.append(Pane(id: raw.id, pid: raw.pid, bundle: app.bundleIdentifier ?? "", name: app.localizedName ?? "", title: raw.title, frame: raw.frame, spot: full ? .full : .away, icon: icon(app), app: app))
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
        return sorted + Panes.windowless(ready, listed: Set(out.map(\.pid)), away: Set(others.map(\.raw.pid)), late: late.filter { known[$0] == nil }, used: used).compactMap { pid in
            byID[pid].map { Pane(id: Panes.stand(for: pid), pid: pid, bundle: $0.bundleIdentifier ?? "", name: $0.localizedName ?? "", title: "", frame: .zero, spot: .empty, icon: icon($0), app: $0) }
        }
    }
}

// MARK: 切过去
enum PaneArrival { case yes, refused, missing }
extension Panes {
    private static let raising = DispatchQueue(label: "raise", qos: .userInteractive, attributes: .concurrent)
    /// 第几次切。等着看成没成时又切了别的，前一次就不管了。
    private static var turn = 0
    /// 应用的“窗口”菜单里列着它所有桌面上的窗口，点那一条，系统会自己换过去。
    private static func windowMenu(_ app: NSRunningApplication, _ title: String) -> AXUIElement? {
        guard !title.isEmpty, let bar = AXUIElement.of(app).element(kAXMenuBarAttribute) else { return nil }
        for top in bar.kids.dropFirst().reversed() {
            for item in top.kids.first?.kids ?? [] where item.read(kAXIdentifierAttribute, String.self) == "makeKeyAndOrderFront:" && item.read(kAXTitleAttribute, String.self) == title { return item }
        }
        return nil
    }
    /// 切到这个窗口，在主线程上说成没成。`missing` 是应用到了，窗口却没有。
    static func go(_ pane: Pane, done: @escaping (PaneArrival) -> Void) {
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
}
