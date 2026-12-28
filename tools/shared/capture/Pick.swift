// 在屏幕上选一块：拖一块，或者点一个窗口。返回屏幕坐标，左下角起。
import AppKit

final class Pick: NSView {
    private static var covers: [Cover] = []
    private static var chose: (CGRect) -> Void = { _ in }
    private var from: CGPoint?
    private var box: CGRect?
    private var mouse: CGPoint?
    private var snaps: [CGRect] = []
    /// Esc 就告诉工具没选，退出。
    static func start(_ then: @escaping (CGRect) -> Void) {
        chose = { area in
            covers.forEach { $0.orderOut(nil) }
            covers = []
            then(area)
        }
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let open = list.compactMap { one -> CGRect? in
            guard one[kCGWindowLayer as String] as? Int == 0, one[kCGWindowOwnerPID as String] as? pid_t != getpid(), let b = one[kCGWindowBounds as String] as? [String: CGFloat], b["Width"]! > 60, b["Height"]! > 60 else { return nil }
            return flip(CGRect(x: b["X"]!, y: b["Y"]!, width: b["Width"]!, height: b["Height"]!))
        }
        for screen in NSScreen.screens {
            let cover = Cover(screen.frame)
            let view = Pick()
            view.snaps = open.map { $0.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY) }
            cover.contentView = view
            view.addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: view))
            cover.orderFrontRegardless()
            covers.append(cover)
            if screen == mouseScreen { cover.makeKey(); cover.makeFirstResponder(view) }
        }
    }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .crosshair) }
    private var hover: CGRect? { mouse.flatMap { p in snaps.first { $0.contains(p) } }?.intersection(bounds) }
    override func draw(_: NSRect) {
        let shade = NSBezierPath(rect: bounds)
        let light = box ?? hover
        if let light { shade.append(NSBezierPath(rect: light)) }
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.35).setFill()
        shade.fill()
        guard let light else { return }
        NSColor.white.setStroke()
        NSBezierPath(rect: light.insetBy(dx: -0.5, dy: -0.5)).stroke()
        let words = NSAttributedString(string: "\(Int(light.width)) × \(Int(light.height))", attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .medium), .foregroundColor: NSColor.white])
        words.draw(at: CGPoint(x: light.midX - words.size().width / 2, y: light.midY - words.size().height / 2))
    }
    override func mouseMoved(with event: NSEvent) { (mouse, needsDisplay) = (event.locationInWindow, true) }
    override func mouseDown(with event: NSEvent) { from = event.locationInWindow }
    override func mouseDragged(with event: NSEvent) {
        guard let from else { return }
        let p = event.locationInWindow
        guard box != nil || hypot(p.x - from.x, p.y - from.y) > 4 else { return }
        (box, needsDisplay) = (CGRect(x: min(from.x, p.x), y: min(from.y, p.y), width: abs(p.x - from.x), height: abs(p.y - from.y)).intersection(bounds), true)
    }
    override func mouseUp(with event: NSEvent) {
        mouse = event.locationInWindow
        guard let window, let area = box ?? hover ?? Optional(bounds) else { return }
        // 太小的是手抖
        guard area.width > 60, area.height > 60 else { (box, needsDisplay) = (nil, true); return }
        Pick.chose(area.integral.offsetBy(dx: window.frame.minX, dy: window.frame.minY))
    }
    override func keyDown(with event: NSEvent) { if event.keyCode == 53 { tell(NSNull()); exit(0) } }
}
