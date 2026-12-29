import AppKit

let view = StripWindow()
var options: [String: Any] = [:]
var watcher: AXObserver?
var dockApp: NSRunningApplication?
var showing: (app: NSRunningApplication, icon: CGRect)?
var wait: DispatchWorkItem?

var ignored: [String] { options["ignore"] as? [String] ?? [] }

/// 程序坞现在指着哪个图标：是哪个应用、图标在哪。
func pointed() -> (NSRunningApplication, CGRect)? {
    guard let dockApp, let list = AXUIElement.of(dockApp).kids.first(where: { $0.read(kAXRoleAttribute, String.self) == kAXListRole }),
          let item = (list.read(kAXSelectedChildrenAttribute, [AXUIElement].self) ?? []).first, item.read(kAXSubroleAttribute, String.self) == "AXApplicationDockItem",
          let url = item.read(kAXURLAttribute, URL.self), let frame = item.frame else { return nil }
    let path = url.resolvingSymlinksInPath().path
    return NSWorkspace.shared.runningApplications.first { $0.bundleURL?.resolvingSymlinksInPath().path == path }.map { ($0, frame) }
}
func inside() -> Bool {
    let mouse = NSEvent.mouseLocation
    guard let showing else { return false }
    return view.window.frame.insetBy(dx: -8, dy: -8).contains(mouse) || flip(showing.icon).insetBy(dx: -6, dy: -14).contains(mouse)
}
func hide() {
    showing = nil
    view.hide()
}
func changed() {
    wait?.cancel()
    guard options["on"] as? Bool ?? false else { return hide() }
    let job = DispatchWorkItem {
        guard let (app, icon) = pointed() else { return inside() ? () : hide() }
        guard showing?.app != app else { return }
        guard !ignored.contains(app.bundleIdentifier ?? "") else { return hide() }
        present(app, icon)
    }
    wait = job
    // 只是路过的不弹；已经弹着就马上换
    DispatchQueue.main.asyncAfter(deadline: .now() + (showing == nil ? 0.35 : 0.08), execute: job)
}
func present(_ app: NSRunningApplication, _ icon: CGRect, without closed: CGWindowID? = nil) {
    let list = windows(of: app).filter { $0.id != closed }
    guard !list.isEmpty else { return hide() }
    showing = (app, icon)
    let (at, screen) = (flip(icon), NSScreen.screens.first { $0.frame.intersects(flip(icon)) } ?? mouseScreen)
    view.show(list, chosen: nil, most: screen.frame.width * 0.85) { size in
        // 程序坞在下面、左边、右边都贴着图标
        let area = screen.frame.insetBy(dx: 8, dy: 8)
        if at.minX < screen.frame.minX + 24, at.width < screen.frame.width / 3, at.minY > screen.frame.minY + 24 { return CGPoint(x: at.maxX + 14, y: min(max(at.midY - size.height / 2, area.minY), area.maxY - size.height)) }
        if at.maxX > screen.frame.maxX - 24, at.minY > screen.frame.minY + 24 { return CGPoint(x: at.minX - 14 - size.width, y: min(max(at.midY - size.height / 2, area.minY), area.maxY - size.height)) }
        return CGPoint(x: min(max(at.midX - size.width / 2, area.minX), area.maxX - size.width), y: at.maxY + 14)
    }
}
view.strip.hover = { n in if view.strip.chosen != n { view.strip.chosen = n; view.strip.needsDisplay = true } }
view.strip.exited = { view.strip.chosen = nil; view.strip.needsDisplay = true }
view.strip.pick = { n in
    let window = view.strip.cards[n].window
    hide()
    window.raise()
}
view.strip.close = { n in
    guard let now = showing, view.strip.cards.indices.contains(n) else { return }
    let window = view.strip.cards[n].window
    window.close()
    present(now.app, now.icon, without: window.id)
    // 有没存的东西时它会先问，窗口还在，就再列出来
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { if showing?.app == now.app { present(now.app, now.icon) } }
}
func watch() {
    guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first, dock != dockApp else { return }
    dockApp = dock
    guard let list = AXUIElement.of(dock).kids.first(where: { $0.read(kAXRoleAttribute, String.self) == kAXListRole }) else { dockApp = nil; return }
    guard AXObserverCreate(dock.processIdentifier, { _, _, _, _ in changed() }, &watcher) == .success, let watcher else { return }
    AXObserverAddNotification(watcher, list, kAXSelectedChildrenChangedNotification as CFString, nil)
    CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(watcher), .commonModes)
}
tell(["ready": true])
listen { message in
    options = message
    if message["on"] as? Bool == false { hide() }
    allowed(watch)
}
Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in if showing != nil, !inside() { hide() } }
Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { _ in if AXIsProcessTrusted() { watch() } } // 程序坞会自己重启
stay()
