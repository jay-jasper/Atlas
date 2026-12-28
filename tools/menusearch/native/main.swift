import AppKit

/// 菜单栏右边的图标，按应用问，被挡住的也在。
func icons() throws -> [(app: NSRunningApplication, n: Int, element: AXUIElement, title: String)] {
    try needAccess()
    var found: [(NSRunningApplication, Int, AXUIElement, String)] = []
    let lock = NSLock()
    let apps = NSWorkspace.shared.runningApplications
    // 没反应的应用会各拖一秒，一起问
    DispatchQueue.concurrentPerform(iterations: apps.count) { i in
        let app = apps[i]
        guard app.processIdentifier != getpid(), let bar = AXUIElement.of(app).element("AXExtrasMenuBar") else { return }
        for (n, item) in bar.kids.enumerated() {
            let title = [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute].lazy.compactMap { item.read($0, String.self) }.first { !$0.isEmpty } ?? ""
            lock.withLock { found.append((app, n, item, title)) }
        }
    }
    return found.sorted { ($0.0.localizedName ?? "", $0.1) < ($1.0.localizedName ?? "", $1.1) }
}
once(menuJobs.merging([
    "icons": { _ in try icons().map { ["pid": $0.app.processIdentifier, "n": $0.n, "title": $0.title, "app": $0.app.localizedName ?? "", "icon": picture($0.app.icon, 32) ?? ""] as [String: Any] } },
    "open": { args in
        guard args.count == 2, let one = try icons().first(where: { "\($0.app.processIdentifier)" == args[0] && "\($0.n)" == args[1] }) else { throw Problem("这个图标不在了", "That icon is gone") }
        guard one.element.act(kAXPressAction) || one.element.act(kAXShowMenuAction) else { throw Problem("这个图标点不了", "That icon can’t be clicked") }
        return true
    },
]) { a, _ in a })
