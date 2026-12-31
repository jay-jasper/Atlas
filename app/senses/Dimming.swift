// 跟手的浮层：只让最前面的窗口亮着，和一小条提示。
import AppKit

/// 每块屏幕铺一层暗色，紧贴在最前面那个窗口的后面。同时只有一份，后来的换掉先来的。
final class Dimmer {
    private static var now: Dimmer?
    private let job: Job
    private let dark: Double
    private var layers: [Cover] = []
    private var last: CGWindowID = 0
    private var looking: Timer?
    private var watched: [(NotificationCenter, NSObjectProtocol)] = []

    static func open(_ job: Job) {
        now?.job.fail("failed:replaced")
        now = Dimmer(job)
        job.say(true)
    }
    private init(_ job: Job) {
        (self.job, dark) = (job, min(max(job.data["dark"] as? Double ?? 0.45, 0.05), 0.9))
        job.onStop = { [weak self] in self?.close() }
        let own = NSWorkspace.shared.notificationCenter
        let watch = { (center: NotificationCenter, name: NSNotification.Name, then: @escaping (Dimmer) -> Void) in
            self.watched.append((center, center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self.map(then) }))
        }
        watch(.default, NSApplication.didChangeScreenParametersNotification) { $0.build() }
        watch(own, NSWorkspace.activeSpaceDidChangeNotification) { $0.follow() }
        watch(own, NSWorkspace.didActivateApplicationNotification) { me in DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak me] in me?.follow() } }
        // 同一个应用里换窗口没有通知，不要权限的办法就是看一眼
        looking = .scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak self] _ in self?.follow() }
        looking?.tolerance = 0.05
        build()
    }
    private func close() {
        looking?.invalidate()
        watched.forEach { $0.removeObserver($1) }
        let old = layers
        layers = []
        fade(old, to: 0) { old.forEach { $0.orderOut(nil) } }
        if Dimmer.now === self { Dimmer.now = nil }
    }
    private func fade(_ all: [Cover], to alpha: Double, then: @escaping () -> Void = {}) {
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.2
            all.forEach { $0.animator().alphaValue = alpha }
        }, completionHandler: then)
    }
    private func top() -> CGWindowID? {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier
        return list.first { one in
            guard one[kCGWindowLayer as String] as? Int == 0, one[kCGWindowOwnerPID as String] as? pid_t == pid, let box = one[kCGWindowBounds as String] as? [String: CGFloat] else { return false }
            return box["Width"]! > 80 && box["Height"]! > 60
        }?[kCGWindowNumber as String] as? CGWindowID
    }
    private func build() {
        layers.forEach { $0.orderOut(nil) }
        layers = NSScreen.screens.map { screen in
            let layer = Cover(screen.frame, level: .normal)
            (layer.backgroundColor, layer.ignoresMouseEvents, layer.alphaValue) = (.black, true, 0)
            layer.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenNone]
            return layer
        }
        last = 0
        follow()
    }
    private func follow() {
        guard !layers.isEmpty else { return }
        guard let window = top() else {
            // 桌面在前面时不用压暗
            if last != 0 { fade(layers, to: 0) }
            last = 0
            return
        }
        guard window != last else { return }
        last = window
        layers.forEach { $0.order(.below, relativeTo: Int(window)) }
        fade(layers, to: dark)
    }
}

private var hints: [String: Hint] = [:]
/// 一小条提示，过一会儿自己没。一个工具同时只有一条，再说就换掉上一条。
func showHint(_ job: Job) throws -> Any {
    let (text, at) = (String(try job.text("text").prefix(200)), job.data["at"] as? String ?? "pointer")
    let (size, seconds) = (min(max(job.data["size"] as? Double ?? 15, 11), 60), min(max(job.data["seconds"] as? Double ?? 1, 0.3), 10))
    DispatchQueue.main.sync {
        let key = "\(job.tool) \(size)"
        let hint = hints[key] ?? Hint(size: size)
        hints[key] = hint
        let area = mouseScreen.visibleFrame
        hint.show(text, center: at == "top" ? NSPoint(x: area.midX, y: area.maxY - 60) : at == "bottom" ? NSPoint(x: area.midX, y: area.minY + 70) : nil, seconds: seconds)
    }
    return true
}
