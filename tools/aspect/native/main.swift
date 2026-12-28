import AppKit

/// 画在屏幕上的框。鼠标穿过去，录屏和截图里没有它。
final class Guide: NSView {
    var ratio = 16.0 / 9
    var lines = "none"
    override func draw(_: NSRect) {
        let area = bounds
        var size = CGSize(width: area.width, height: area.width / ratio)
        if size.height > area.height { size = CGSize(width: area.height * ratio, height: area.height) }
        let box = CGRect(x: area.midX - size.width / 2, y: area.midY - size.height / 2, width: size.width, height: size.height)
        let shade = NSBezierPath(rect: area)
        shade.append(NSBezierPath(rect: box))
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.45).setFill()
        shade.fill()
        // 白线底下垫黑边，浅色深色画面上都看得见
        let draw = { (path: NSBezierPath) in
            for (color, width) in [(NSColor.black.withAlphaComponent(0.4), CGFloat(3)), (.white, 1)] {
                color.setStroke()
                path.lineWidth = width
                path.stroke()
            }
        }
        draw(NSBezierPath(rect: box.insetBy(dx: 1, dy: 1)))
        let inner = NSBezierPath()
        let cut = { (x: CGFloat, y: CGFloat) in
            if x > 0 { inner.move(to: CGPoint(x: box.minX + box.width * x, y: box.minY)); inner.line(to: CGPoint(x: box.minX + box.width * x, y: box.maxY)) }
            if y > 0 { inner.move(to: CGPoint(x: box.minX, y: box.minY + box.height * y)); inner.line(to: CGPoint(x: box.maxX, y: box.minY + box.height * y)) }
        }
        switch lines {
        case "thirds": for n in [1.0 / 3, 2.0 / 3] { cut(n, n) }
        case "center": cut(0.5, 0.5)
        case "safe": inner.appendRect(box.insetBy(dx: box.width * 0.05, dy: box.height * 0.05))
        default: return
        }
        draw(inner)
    }
}
let guide = Guide()
let window = Cover(.zero, level: .statusBar)
window.contentView = guide
window.ignoresMouseEvents = true
window.sharingType = .none
listen { message in
    (guide.ratio, guide.lines) = (message["ratio"] as? Double ?? 0, message["lines"] as? String ?? "none")
    guard guide.ratio > 0 else { return window.orderOut(nil) }
    window.setFrame(mouseScreen.frame, display: true)
    guide.needsDisplay = true
    window.orderFrontRegardless()
}
stay()
