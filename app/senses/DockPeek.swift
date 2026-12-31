// 鼠标停在程序坞图标上，列出那个应用的窗口；再点一次前面那个应用的图标就把它藏起来。指着谁、窗口叫什么都不告诉工具。
import AppKit

final class DockPeek {
    private static var now: DockPeek?
    private let job: Job
    private var options: [String: Any] = [:]
    private let view: PaneWindow
    private let refused: PaneRefused
    private let lister: PaneLister
    private lazy var trust = Trust { [weak self] may in
        self?.job.say(["access": may])
        self?.settle()
    }
    private var dock: NSRunningApplication?
    private var watcher: AXObserver?
    private var ending: DispatchSourceProcess?
    private var showing: (app: NSRunningApplication, icon: CGRect)?
    private var coming: DispatchWorkItem?
    /// 只在预览露着的时候看鼠标在哪，平时不醒。
    private var ticker: Timer?
    private var track = CGPoint.zero
    private var moved = Date()

    private var ignored: [String] { options["ignore"] as? [String] ?? [] }
    private var away: Bool { options["away"] as? Bool ?? true }
    private var peek: Bool { options["peek"] as? Bool ?? false }

    static func open(_ job: Job) {
        now?.job.fail("failed:replaced")
        let one = DockPeek(job)
        now = one
        job.onTell = { [weak one] in one?.set($0) }
        job.onStop = { one.close() }
        one.start()
    }
    private init(_ job: Job) {
        self.job = job
        options = job.data["now"] as? [String: Any] ?? [:]
        (view, refused) = (PaneWindow(job.words), PaneRefused(job.words))
        // 换窗口的那份记着哪些窗口在别的桌面
        lister = PaneLister((job.data["home"] as? String).map { URL(fileURLWithPath: $0).appendingPathComponent("places.json") })
    }
    private func start() {
        view.board.hover = { [weak self] in self?.view.board.chosen = $0 }
        view.board.exited = { [weak self] in self?.view.board.chosen = nil }
        view.board.pick = { [weak self] n in
            guard let self, view.board.cards.indices.contains(n) else { return }
            let pane = view.board.cards[n]
            hide()
            Panes.go(pane) { [weak self] how in
                if how == .refused { self?.refused.show(pane.name) }
                if how == .missing { self?.lister.missing(pane.id) }
            }
        }
        view.board.close = { [weak self] n in
            guard let self, let now = showing, view.board.cards.indices.contains(n), let window = view.board.cards[n].window else { return }
            DispatchQueue.global(qos: .userInitiated).async { window.close() }
            present(now.app, now.icon, without: window.id)
            // 有没存的东西时它会先问，窗口还在，就再列出来
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
                if let self, showing?.app == now.app { present(now.app, now.icon) }
            }
        }
        trust.on = true
        job.say(["access": trust.may])
        set([:])
    }
    private func set(_ new: [String: Any]) {
        options.merge(new) { $1 }
        view.wear(PaneSkin(options["skin"] as? [String: Any]))
        if !peek { stop() }
        settle()
    }
    private func settle() {
        if trust.may { watch() } else { stop() }
        let wants = trust.may && options["again"] as? Bool ?? false
        if wants != clicks.on { clicks.on = wants }
    }
    /// 连正要出来的一起。
    private func stop() {
        coming?.cancel()
        coming = nil
        hide()
    }
    private func close() {
        trust.on = false
        settle()
        unwatch()
        OldTaps.keep(clicks)
        lister.close()
        refused.hide()
        if DockPeek.now === self { DockPeek.now = nil }
    }

    // MARK: 程序坞
    /// 程序坞上的这个图标是哪个应用，没开着的没有。
    private static func running(_ item: AXUIElement) -> NSRunningApplication? {
        guard item.read(kAXSubroleAttribute, String.self) == "AXApplicationDockItem", let url = item.read(kAXURLAttribute, URL.self) else { return nil }
        let path = url.resolvingSymlinksInPath().path
        return NSWorkspace.shared.runningApplications.first { $0.bundleURL?.resolvingSymlinksInPath().path == path }
    }
    private static func icons(_ dock: NSRunningApplication) -> AXUIElement? { AXUIElement.of(dock).kids.first { $0.read(kAXRoleAttribute, String.self) == kAXListRole } }
    /// 程序坞现在指着哪个图标：是哪个应用、图标在哪。
    private func pointed() -> (NSRunningApplication, CGRect)? {
        guard let dock, let list = DockPeek.icons(dock), let item = (list.read(kAXSelectedChildrenAttribute, [AXUIElement].self) ?? []).first, let app = DockPeek.running(item), let frame = item.frame else { return nil }
        return (app, frame)
    }
    private func unwatch() {
        ending?.cancel()
        watcher.map { CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource($0), .commonModes) }
        (ending, watcher, dock) = (nil, nil, nil)
    }
    private func watch() {
        guard let found = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first, found != dock else { return }
        unwatch()
        // 程序坞会自己重启。盯着它退出，不用一直看；刚起来时还没摆好，过一会儿再接，没接上再试几次
        let end = DispatchSource.makeProcessSource(identifier: found.processIdentifier, eventMask: .exit, queue: .main)
        end.setEventHandler { [weak self] in
            self?.hide()
            self?.unwatch()
            for delay in [1.0, 3, 8, 20] { DispatchQueue.main.asyncAfter(deadline: .now() + delay) { if let self, self.trust.may { self.watch() } } }
        }
        end.resume()
        ending = end
        guard let list = DockPeek.icons(found) else { return }
        dock = found
        guard AXObserverCreate(found.processIdentifier, { _, _, _, me in Unmanaged<DockPeek>.fromOpaque(me!).takeUnretainedValue().changed() }, &watcher) == .success, let watcher else { return }
        AXObserverAddNotification(watcher, list, kAXSelectedChildrenChangedNotification as CFString, Unmanaged.passUnretained(self).toOpaque())
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(watcher), .commonModes)
    }

    // MARK: 预览
    private func inside() -> Bool {
        guard let showing else { return false }
        let mouse = NSEvent.mouseLocation
        return view.window.frame.insetBy(dx: -8, dy: -8).contains(mouse) || flip(showing.icon).insetBy(dx: -6, dy: -14).contains(mouse)
    }
    private func toward() -> Bool { showing != nil && Panes.heading(track, NSEvent.mouseLocation, view.window.frame.insetBy(dx: -10, dy: -10)) }
    /// 正朝预览去的，斜着穿过别的图标也不收；停在外面不动才收。
    private func follow(_ on: Bool) {
        ticker?.invalidate()
        ticker = nil
        guard on else { return }
        (track, moved) = (NSEvent.mouseLocation, Date())
        let timer = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in
            guard let self else { return }
            if toward() { moved = Date() }
            track = NSEvent.mouseLocation
            if inside() { moved = Date() } else if -moved.timeIntervalSinceNow > 0.25 { hide() }
        }
        RunLoop.main.add(timer, forMode: .common)
        ticker = timer
    }
    private func hide() {
        guard showing != nil else { return }
        showing = nil
        follow(false)
        view.hide()
    }
    private func changed() {
        coming?.cancel()
        guard peek else { return hide() }
        let job = DispatchWorkItem { [weak self] in
            guard let self else { return }
            guard let (app, icon) = pointed() else { return inside() || toward() ? () : hide() }
            guard showing?.app != app else { return }
            if toward() { // 只是路过这个图标，等停下来再说
                return DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in self?.changed() }
            }
            guard !ignored.contains(app.bundleIdentifier ?? "") else { return hide() }
            present(app, icon)
        }
        coming = job
        // 只是路过的不弹；已经弹着就马上换
        DispatchQueue.main.asyncAfter(deadline: .now() + (showing == nil ? 0.35 : 0.08), execute: job)
    }
    private func present(_ app: NSRunningApplication, _ icon: CGRect, without closed: CGWindowID? = nil) {
        let mine = coming
        lister.list(only: app, ignored: ignored, away: away, limit: 0.3) { [weak self] panes in
            guard let self, mine === coming else { return } // 等着的时候鼠标又去了别处
            let list = panes.filter { $0.id != closed }
            guard !list.isEmpty else { return hide() }
            let first = showing == nil
            showing = (app, icon)
            let (at, screen) = (flip(icon), NSScreen.screens.first { $0.frame.intersects(flip(icon)) } ?? mouseScreen)
            view.fill(list, chosen: nil, on: screen) { size in
                // 程序坞在下面、左边、右边都贴着图标
                let area = screen.frame.insetBy(dx: 8, dy: 8)
                if at.minX < screen.frame.minX + 24, at.width < screen.frame.width / 3, at.minY > screen.frame.minY + 24 { return CGPoint(x: at.maxX + 14, y: min(max(at.midY - size.height / 2, area.minY), area.maxY - size.height)) }
                if at.maxX > screen.frame.maxX - 24, at.minY > screen.frame.minY + 24 { return CGPoint(x: at.minX - 14 - size.width, y: min(max(at.midY - size.height / 2, area.minY), area.maxY - size.height)) }
                return CGPoint(x: min(max(at.midX - size.width / 2, area.minX), area.maxX - size.width), y: at.maxY + 14)
            }
            view.show()
            if first { follow(true) }
        }
    }

    // MARK: 再点一次就隐藏
    /// 问程序坞要等它回话，不能占着听鼠标的这条线：它一慢，整台电脑的点击都跟着慢。
    private let asking = DispatchQueue(label: "dock", qos: .userInteractive)
    private var click = DockClick()
    /// 刚按下的那个图标是不是前面那个应用，它又有窗口露着。只在 `asking` 上读写。
    private var aimed: pid_t?
    private static func aim(_ at: CGPoint, _ front: pid_t, _ dock: NSRunningApplication) -> pid_t? {
        var item: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElement.of(dock), Float(at.x), Float(at.y), &item) == .success, let item, running(item)?.processIdentifier == front else { return nil }
        // 窗口都收着、都在别处的，点它是要叫出来
        return Panes.frames(of: front).contains { $0.width > 80 && $0.height > 60 } ? front : nil
    }
    private lazy var clicks = Tap([.leftMouseDown, .leftMouseUp]) { [weak self] type, event in
        self?.clicked(type, event)
        return event
    }
    private func clicked(_ type: CGEventType, _ event: CGEvent) {
        let (at, now) = (event.location, ProcessInfo.processInfo.systemUptime)
        if type == .leftMouseDown {
            let plain = event.getIntegerValueField(.mouseEventClickState) == 1 && event.flags.isDisjoint(with: [.maskCommand, .maskAlternate, .maskControl, .maskShift])
            if let front = click.press(at, now, front: front.app?.processIdentifier, plain: plain), let dock { asking.async { [weak self] in self?.aimed = DockPeek.aim(at, front, dock) } }
        } else if let front = click.lift(at, now) {
            asking.async { [weak self] in
                guard let self, aimed == front else { return }
                aimed = nil
                // 等程序坞自己先处理完这一下
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
                    guard let self, let app = NSRunningApplication(processIdentifier: front), app.isActive, !app.isHidden else { return }
                    hide()
                    app.hide()
                }
            }
        }
    }
}
