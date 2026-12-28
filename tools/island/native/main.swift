import AppKit

struct Item {
    let id: String, tool: String, title: String, note: String
    let progress: Double?, until: Double?, since: Double?
    let waiting: Bool
    init(_ d: [String: Any]) {
        (id, tool, title, note) = (d["id"] as? String ?? "", d["name"] as? String ?? "", d["title"] as? String ?? "", d["note"] as? String ?? "")
        (progress, until, since, waiting) = (d["progress"] as? Double, d["until"] as? Double, d["since"] as? Double, d["waiting"] as? Bool ?? false)
        source = d["tool"] as? String ?? ""
    }
    let source: String
    /// 右边写的：倒数、正数、百分之几。
    var side: String {
        let now = Date().timeIntervalSince1970 * 1000
        if let until { return clock(max(0, until - now)) }
        if let since { return clock(now - since) }
        if let progress { return "\(Int(progress * 100))%" }
        return ""
    }
    private func clock(_ ms: Double) -> String {
        let s = Int(ms / 1000)
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }
}

/// 黑色的一条。收着时和刘海一样高，两边露出图标和数字；鼠标放上去往下展开，列出全部。
final class Island: NSView {
    var items: [Item] = []
    var open = false { didSet { if open != oldValue { layoutWindow(true) } } }
    var notch: CGRect?
    let line: CGFloat = 44
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    /// 收着时有多高：有刘海就和刘海一样。
    var bar: CGFloat { notch?.height ?? 30 }

    override func draw(_: NSRect) {
        let r: CGFloat = open ? 20 : 11
        NSColor.black.setFill()
        // 贴着屏幕上边，只有下面两个角是圆的
        let shape = NSBezierPath(roundedRect: CGRect(x: 0, y: notch == nil ? 0 : -r * 2, width: bounds.width, height: bounds.height + (notch == nil ? 0 : r * 2)), xRadius: r, yRadius: r)
        shape.fill()
        guard let first = items.first(where: \.waiting) ?? items.last else { return }
        if !open {
            let gap = notch?.width ?? 0
            let side = (bounds.width - gap) / 2
            if notch == nil {
                text(first.title, CGRect(x: 14, y: 6, width: bounds.width - 90, height: 18), 13, .medium, .white)
                text(first.side, CGRect(x: bounds.width - 76, y: 6, width: 62, height: 18), 13, .medium, color(first), .right)
            } else {
                dot(CGPoint(x: side / 2, y: bar / 2), first)
                text(first.side.isEmpty ? "\(items.count)" : first.side, CGRect(x: side + gap, y: bar / 2 - 8, width: side - 6, height: 17), 12, .semibold, color(first), .center)
            }
            return
        }
        for (n, item) in items.enumerated() {
            let y = bar + CGFloat(n) * line
            dot(CGPoint(x: 24, y: y + line / 2 - 4), item)
            text(item.title, CGRect(x: 42, y: y + 3, width: bounds.width - 140, height: 18), 13, .medium, .white)
            text([item.tool, item.note].filter { !$0.isEmpty }.joined(separator: "  "), CGRect(x: 42, y: y + 20, width: bounds.width - 140, height: 16), 11.5, .regular, NSColor(white: 0.68, alpha: 1))
            text(item.side, CGRect(x: bounds.width - 96, y: y + 9, width: 78, height: 20), 14, .semibold, color(item), .right)
        }
    }
    private func color(_ item: Item) -> NSColor { item.waiting ? .systemOrange : .white }
    private func dot(_ at: CGPoint, _ item: Item) {
        let box = CGRect(x: at.x - 7, y: at.y - 7, width: 14, height: 14)
        let ring = NSBezierPath()
        ring.lineWidth = 2.5
        NSColor(white: 0.35, alpha: 1).setStroke()
        ring.appendOval(in: box)
        ring.stroke()
        let arc = NSBezierPath()
        arc.lineWidth = 2.5
        arc.lineCapStyle = .round
        color(item).setStroke()
        arc.appendArc(withCenter: at, radius: 7, startAngle: -90, endAngle: -90 + 360 * (item.progress ?? 1))
        arc.stroke()
    }
    private func text(_ string: String, _ box: CGRect, _ size: CGFloat, _ weight: NSFont.Weight, _ color: NSColor, _ side: NSTextAlignment = .left) {
        let style = NSMutableParagraphStyle()
        (style.lineBreakMode, style.alignment) = (.byTruncatingTail, side)
        (string as NSString).draw(in: box, withAttributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: style])
    }
    override func updateTrackingAreas() {
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with _: NSEvent) { open = true }
    override func mouseExited(with _: NSEvent) { open = false }
    override func mouseUp(with event: NSEvent) {
        let y = convert(event.locationInWindow, from: nil).y
        let n = Int((y - bar) / line)
        let item = open && y > bar && items.indices.contains(n) ? items[n] : items.count == 1 ? items[0] : nil
        guard let item else { return }
        open = false
        tell(["of": item.source, "id": item.id])
    }
    /// 有刘海放刘海上，没有就在屏幕上边中间放一小条。
    func layoutWindow(_ animated: Bool) {
        guard let window, let screen = NSScreen.screens.first(where: { $0.safeAreaInsets.top > 0 }) ?? NSScreen.screens.first else { return }
        let hidden = items.isEmpty || full(screen)
        guard !hidden else { open = false; return window.orderOut(nil) }
        if screen.safeAreaInsets.top > 0, let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea {
            notch = CGRect(x: left.maxX, y: screen.frame.maxY - screen.safeAreaInsets.top, width: right.minX - left.maxX, height: screen.safeAreaInsets.top)
        } else { notch = nil }
        let width = open ? max(360, (notch?.width ?? 0) + 160) : notch.map { $0.width + 116 } ?? 240
        let height = open ? bar * (notch == nil ? 0.3 : 1) + CGFloat(items.count) * line + 10 : bar
        let top = notch == nil ? screen.visibleFrame.maxY - 6 : screen.frame.maxY
        let frame = CGRect(x: (notch?.midX ?? screen.frame.midX) - width / 2, y: top - height, width: width, height: height)
        window.orderFrontRegardless()
        if animated, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.22
                context.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1)
                window.animator().setFrame(frame, display: true)
            }
        } else { window.setFrame(frame, display: true) }
        needsDisplay = true
    }
    /// 有应用全屏时躲开。
    private func full(_ screen: NSScreen) -> Bool {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let wanted = flip(screen.frame)
        return list.contains { one in
            guard one[kCGWindowLayer as String] as? Int == 0, let b = one[kCGWindowBounds as String] as? [String: CGFloat] else { return false }
            return CGRect(x: b["X"]!, y: b["Y"]!, width: b["Width"]!, height: b["Height"]!) == wanted
        }
    }
}
let island = Island()
let window = Cover(.zero, level: .init(NSWindow.Level.mainMenu.rawValue + 2))
window.contentView = island
listen { message in
    island.items = (message["items"] as? [[String: Any]] ?? []).map(Item.init)
    island.layoutWindow(window.isVisible)
}
for name in [NSApplication.didChangeScreenParametersNotification] { NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in island.layoutWindow(false) } }
for name in [NSWorkspace.activeSpaceDidChangeNotification, NSWorkspace.didActivateApplicationNotification] {
    NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: .main) { _ in DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { island.layoutWindow(false) } }
}
// 数字要跟着走。没有东西时什么都不做
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in if window.isVisible { island.needsDisplay = true } }
stay()
