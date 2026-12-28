import AppKit
import QuartzCore

/// 每块屏幕一层，鼠标穿透。光圈跟着鼠标，点一下荡开一圈，聚光灯把别处压暗。
final class Glow {
    let screen: NSScreen
    private let window: Cover
    private let (halo, shade) = (CAShapeLayer(), CAShapeLayer())
    private let root = CALayer()
    init(_ screen: NSScreen) {
        self.screen = screen
        window = Cover(screen.frame)
        window.ignoresMouseEvents = true
        let view = NSView(frame: CGRect(origin: .zero, size: screen.frame.size))
        (view.layer, view.wantsLayer) = (root, true)
        (shade.fillRule, shade.fillColor, shade.frame) = (.evenOdd, NSColor.black.withAlphaComponent(0.55).cgColor, view.bounds)
        [shade, halo].forEach { root.addSublayer($0) }
        window.contentView = view
        window.orderFrontRegardless()
    }
    func close() { window.orderOut(nil) }
    func look(_ mouse: CGPoint) {
        let here = screen.frame.contains(mouse)
        let p = CGPoint(x: mouse.x - screen.frame.minX, y: mouse.y - screen.frame.minY)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        (halo.isHidden, shade.isHidden) = (!here || !options.halo, !options.spot)
        let r = options.size
        halo.path = CGPath(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2), transform: nil)
        halo.fillColor = options.color.withAlphaComponent(0.35).cgColor
        if options.spot {
            let path = CGMutablePath()
            path.addRect(root.bounds)
            if here { path.addEllipse(in: CGRect(x: p.x - r * 4, y: p.y - r * 4, width: r * 8, height: r * 8)) }
            shade.path = path
        }
        CATransaction.commit()
    }
    func ripple(_ mouse: CGPoint, right: Bool) {
        guard options.ripple, screen.frame.contains(mouse) else { return }
        let (ring, r) = (CAShapeLayer(), options.size)
        ring.path = CGPath(ellipseIn: CGRect(x: -r, y: -r, width: r * 2, height: r * 2), transform: nil)
        (ring.position, ring.fillColor, ring.strokeColor, ring.lineWidth) = (CGPoint(x: mouse.x - screen.frame.minX, y: mouse.y - screen.frame.minY), nil, (right ? NSColor.systemBlue : options.color).cgColor, 3)
        ring.opacity = 0
        root.addSublayer(ring)
        let (grow, fade, both) = (CABasicAnimation(keyPath: "transform.scale"), CABasicAnimation(keyPath: "opacity"), CAAnimationGroup())
        // 系统开了“减弱动态效果”，就只淡出不放大
        (grow.fromValue, grow.toValue) = (NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 1 : 0.4, NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 1 : 1.7)
        (fade.fromValue, fade.toValue) = (1, 0)
        (both.animations, both.duration, both.timingFunction) = ([grow, fade], 0.45, CAMediaTimingFunction(name: .easeOut))
        ring.add(both, forKey: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { ring.removeFromSuperlayer() }
    }
}
struct Options { var (halo, spot, ripple, size, color) = (true, false, true, 24.0, NSColor.systemYellow) }
var options = Options()
var glows: [Glow] = []
func lay() {
    glows.forEach { $0.close() }
    glows = NSScreen.screens.map(Glow.init)
    look()
}
func look() { glows.forEach { $0.look(NSEvent.mouseLocation) } }
listen { message in
    let first = glows.isEmpty
    options = Options(halo: message["halo"] as? Bool ?? true, spot: message["spot"] as? Bool ?? false, ripple: message["ripple"] as? Bool ?? true, size: message["size"] as? Double ?? 24,
                      color: ["yellow": .systemYellow, "red": .systemRed, "blue": .systemBlue, "white": .white][message["color"] as? String ?? ""] ?? .systemYellow)
    first ? lay() : look()
}
let moves: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
let watching = [
    NSEvent.addGlobalMonitorForEvents(matching: moves) { _ in look() },
    NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { event in glows.forEach { $0.ripple(NSEvent.mouseLocation, right: event.type == .rightMouseDown) } },
]
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in lay() }
stay()
