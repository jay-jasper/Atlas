import AppKit

/// 每块屏幕铺一层暗色，紧贴在最前面那个窗口的后面。
var layers: [Cover] = []
var dark = 0.45
var on = false
var last: CGWindowID = 0

func topWindow() -> CGWindowID? {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier
    return list.first { one in
        guard one[kCGWindowLayer as String] as? Int == 0, one[kCGWindowOwnerPID as String] as? pid_t == pid, let box = one[kCGWindowBounds as String] as? [String: CGFloat] else { return false }
        return box["Width"]! > 80 && box["Height"]! > 60
    }?[kCGWindowNumber as String] as? CGWindowID
}
func build() {
    layers.forEach { $0.orderOut(nil) }
    layers = !on ? [] : NSScreen.screens.map { screen in
        let layer = Cover(screen.frame, level: .normal)
        (layer.backgroundColor, layer.ignoresMouseEvents, layer.alphaValue) = (.black, true, 0)
        layer.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenNone]
        return layer
    }
    last = 0
    follow()
}
func follow() {
    guard on, let window = topWindow() else {
        // 桌面在前面时不用压暗
        for layer in layers { layer.animator().alphaValue = 0 }
        last = 0
        return
    }
    guard window != last || layers.contains(where: { $0.alphaValue == 0 }) else { return }
    last = window
    for layer in layers {
        layer.order(.below, relativeTo: Int(window))
        NSAnimationContext.runAnimationGroup { context in
            context.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.2
            layer.animator().alphaValue = dark
        }
    }
}
front.changed.append { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: follow) }
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in build() }
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { _ in follow() }
// 同一个应用里换窗口没有通知，不要权限的办法就是看一眼。关着就不看
var looking: Timer?
func watch() {
    guard on != (looking != nil) else { return }
    looking?.invalidate()
    looking = on ? .scheduledTimer(withTimeInterval: 0.3, repeats: true) { _ in follow() } : nil
    looking?.tolerance = 0.05
}
listen { message in
    let was = dark
    (on, dark) = (message["on"] as? Bool ?? false, message["dark"] as? Double ?? 0.45)
    if was != dark { last = 0 }
    watch()
    build()
}
stay()
