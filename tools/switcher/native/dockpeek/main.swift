import AppKit

let view = BoardWindow()
let lister = Lister(remember: false)
let refused = Refused()
var options: [String: Any] = [:]
var watcher: AXObserver?
var dockApp: NSRunningApplication?
var showing: (app: NSRunningApplication, icon: CGRect)?
var coming: DispatchWorkItem?

var ignored: [String] { options["ignore"] as? [String] ?? [] }
var away: Bool { options["away"] as? Bool ?? true }

/// 程序坞上的这个图标是哪个应用，没开着的没有。
func running(_ item: AXUIElement) -> NSRunningApplication? {
    guard item.read(kAXSubroleAttribute, String.self) == "AXApplicationDockItem", let url = item.read(kAXURLAttribute, URL.self) else { return nil }
    let path = url.resolvingSymlinksInPath().path
    return NSWorkspace.shared.runningApplications.first { $0.bundleURL?.resolvingSymlinksInPath().path == path }
}
/// 程序坞现在指着哪个图标：是哪个应用、图标在哪。
func pointed() -> (NSRunningApplication, CGRect)? {
    guard let dockApp, let list = AXUIElement.of(dockApp).kids.first(where: { $0.read(kAXRoleAttribute, String.self) == kAXListRole }),
          let item = (list.read(kAXSelectedChildrenAttribute, [AXUIElement].self) ?? []).first, let app = running(item), let frame = item.frame else { return nil }
    return (app, frame)
}
func inside() -> Bool {
    let mouse = NSEvent.mouseLocation
    guard let showing else { return false }
    return view.window.frame.insetBy(dx: -8, dy: -8).contains(mouse) || flip(showing.icon).insetBy(dx: -6, dy: -14).contains(mouse)
}
/// 只在预览露着的时候看鼠标在哪，平时不醒。正朝预览去的，斜着穿过别的图标也不收；停在外面不动才收。
var ticker: Timer?
var track = CGPoint.zero
var moved = Date()
func follow(_ on: Bool) {
    ticker?.invalidate()
    ticker = nil
    guard on else { return }
    (track, moved) = (NSEvent.mouseLocation, Date())
    let timer = Timer(timeInterval: 0.1, repeats: true) { _ in
        if toward() { moved = Date() }
        track = NSEvent.mouseLocation
        if inside() { moved = Date() } else if -moved.timeIntervalSinceNow > 0.25 { hide() }
    }
    RunLoop.main.add(timer, forMode: .common)
    ticker = timer
}
func toward() -> Bool { showing != nil && heading(track, NSEvent.mouseLocation, view.window.frame.insetBy(dx: -10, dy: -10)) }
func hide() {
    showing = nil
    follow(false)
    view.hide()
}
func changed() {
    coming?.cancel()
    guard options["peek"] as? Bool ?? false else { return hide() }
    let job = DispatchWorkItem {
        guard let (app, icon) = pointed() else { return inside() || toward() ? () : hide() }
        guard showing?.app != app else { return }
        if toward() { // 只是路过这个图标，等停下来再说
            return DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { changed() }
        }
        guard !ignored.contains(app.bundleIdentifier ?? "") else { return hide() }
        present(app, icon)
    }
    coming = job
    // 只是路过的不弹；已经弹着就马上换
    DispatchQueue.main.asyncAfter(deadline: .now() + (showing == nil ? 0.35 : 0.08), execute: job)
}
func present(_ app: NSRunningApplication, _ icon: CGRect, without closed: CGWindowID? = nil) {
    let mine = coming
    lister.list(only: app, ignored: ignored, away: away, limit: 0.3) { panes in
        guard mine === coming else { return } // 等着的时候鼠标又去了别处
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
view.board.hover = { view.board.chosen = $0 }
view.board.exited = { view.board.chosen = nil }
view.board.pick = { n in
    let pane = view.board.cards[n]
    hide()
    go(pane) { how in
        if how == .refused { refused.show(pane.name) }
        if how == .missing { lister.missing(pane.id) }
    }
}
view.board.close = { n in
    guard let now = showing, view.board.cards.indices.contains(n), let window = view.board.cards[n].window else { return }
    DispatchQueue.global(qos: .userInitiated).async { window.close() }
    present(now.app, now.icon, without: window.id)
    // 有没存的东西时它会先问，窗口还在，就再列出来
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { if showing?.app == now.app { present(now.app, now.icon) } }
}
func watch() {
    guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first, dock != dockApp else { return }
    dockApp = dock
    // 程序坞会自己重启。盯着它退出，不用一直看；刚起来时还没摆好，过一会儿再接，没接上再试几次
    let end = DispatchSource.makeProcessSource(identifier: dock.processIdentifier, eventMask: .exit, queue: .main)
    end.setEventHandler {
        end.cancel()
        hide()
        for delay in [1.0, 3, 8, 20] { DispatchQueue.main.asyncAfter(deadline: .now() + delay) { if AXIsProcessTrusted() { watch() } } }
    }
    end.resume()
    guard let list = AXUIElement.of(dock).kids.first(where: { $0.read(kAXRoleAttribute, String.self) == kAXListRole }) else { dockApp = nil; return }
    guard AXObserverCreate(dock.processIdentifier, { _, _, _, _ in changed() }, &watcher) == .success, let watcher else { return }
    AXObserverAddNotification(watcher, list, kAXSelectedChildrenChangedNotification as CFString, nil)
    CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(watcher), .commonModes)
}
// MARK: 再点一次就隐藏
/// 问程序坞要等它回话，不能占着听鼠标的这条线：它一慢，整台电脑的点击都跟着慢。
let asking = DispatchQueue(label: "dock", qos: .userInteractive)
var click = Click()
/// 刚按下的那个图标是不是前面那个应用，它又有窗口露着。只在 `asking` 上读写。
var aimed: pid_t?
func aim(_ at: CGPoint, _ front: pid_t, _ dock: NSRunningApplication) -> pid_t? {
    var item: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElement.of(dock), Float(at.x), Float(at.y), &item) == .success, let item, running(item)?.processIdentifier == front else { return nil }
    // 窗口都收着、都在别处的，点它是要叫出来
    return frames(of: front).contains { $0.width > 80 && $0.height > 60 } ? front : nil
}
let clicks = Tap([.leftMouseDown, .leftMouseUp]) { type, event in
    let (at, now) = (event.location, ProcessInfo.processInfo.systemUptime)
    if type == .leftMouseDown {
        let plain = event.getIntegerValueField(.mouseEventClickState) == 1 && event.flags.isDisjoint(with: [.maskCommand, .maskAlternate, .maskControl, .maskShift])
        if let front = click.press(at, now, front: front.app?.processIdentifier, plain: plain), let dock = dockApp { asking.async { aimed = aim(at, front, dock) } }
    } else if let front = click.lift(at, now) {
        asking.async {
            guard aimed == front else { return }
            aimed = nil
            // 等程序坞自己先处理完这一下
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                guard let app = NSRunningApplication(processIdentifier: front), app.isActive, !app.isHidden else { return }
                hide()
                app.hide()
            }
        }
    }
    return event
}
tell(["ready": true])
listen { message in
    options = message
    view.wear(Skin(message["skin"] as? [String: Any]))
    if message["peek"] as? Bool != true { hide() }
    allowed {
        watch()
        clicks.on = options["again"] as? Bool ?? false
    }
}
stay()
