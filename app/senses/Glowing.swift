// 跟着鼠标走的光圈和聚光灯。鼠标穿过去。
import AppKit
import QuartzCore

struct Glowing {
    var (halo, spot, ripple, size, color) = (true, false, true, 24.0, NSColor.systemYellow)
    /// 没写的不变。
    mutating func set(_ data: [String: Any]) {
        (halo, spot, ripple) = (data["halo"] as? Bool ?? halo, data["spot"] as? Bool ?? spot, data["ripple"] as? Bool ?? ripple)
        size = min(max(data["size"] as? Double ?? size, 8), 200)
        color = ["yellow": .systemYellow, "red": .systemRed, "blue": .systemBlue, "white": .white][data["color"] as? String ?? ""] ?? color
    }
}
/// 一块屏幕上的一层。光圈跟着鼠标，点一下荡开一圈，聚光灯把别处压暗。
private final class Glow {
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
    func close() { window.close() }
    func look(_ mouse: CGPoint, _ options: Glowing) {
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
    func ripple(_ mouse: CGPoint, right: Bool, _ options: Glowing) {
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
/// 一个工具开着的。
private final class Glows {
    var options = Glowing() { didSet { look() } }
    private var all: [Glow] = []
    private var watching: [Any?] = []
    private var screens: NSObjectProtocol?
    init() {
        let moves: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
        let clicks: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown]
        let heard = { [weak self] (event: NSEvent) in
            guard let self else { return }
            if clicks.contains(.init(rawValue: 1 << event.type.rawValue)) { all.forEach { $0.ripple(NSEvent.mouseLocation, right: event.type == .rightMouseDown, self.options) } } else { look() }
        }
        // 屏幕画笔、标尺也开在这个程序里，点在它们上面的，全局的那个听不到
        watching = [NSEvent.addGlobalMonitorForEvents(matching: moves.union(clicks), handler: heard), NSEvent.addLocalMonitorForEvents(matching: moves.union(clicks)) { heard($0); return $0 }]
        screens = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in self?.lay() }
        lay()
    }
    private func lay() {
        all.forEach { $0.close() }
        all = NSScreen.screens.map(Glow.init)
        look()
    }
    private func look() { all.forEach { $0.look(NSEvent.mouseLocation, options) } }
    func close() {
        watching.compactMap { $0 }.forEach(NSEvent.removeMonitor)
        screens.map(NotificationCenter.default.removeObserver)
        all.forEach { $0.close() }
        (all, watching) = ([], [])
    }
}
func showPointer(_ job: Job) {
    let glows = Glows()
    (job.onTell, job.onStop) = ({ glows.options.set($0) }, { glows.close() })
    glows.options.set(job.data)
}
