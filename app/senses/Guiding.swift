// 画在屏幕上的比例参考框。鼠标穿过去，录屏和截图里没有它。
import AppKit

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
func showGuides(_ job: Job) throws {
    guard let ratio = job.data["ratio"] as? Double, ratio.isFinite, ratio > 0 else { throw Trouble("failed:ratio") }
    let (window, guide) = (Cover(.zero, level: .statusBar), Guide())
    (window.contentView, window.ignoresMouseEvents, window.sharingType) = (guide, true, .none)
    // 新系统的录屏不理会上面那个，录屏工具靠名字认出它，不录进去
    window.title = "Atlas Guide"
    let set = { (data: [String: Any]) in
        if let ratio = data["ratio"] as? Double, ratio.isFinite, ratio > 0 { guide.ratio = ratio }
        if let lines = data["lines"] as? String { guide.lines = lines }
        window.setFrame(mouseScreen.frame, display: true)
        guide.needsDisplay = true
        window.orderFrontRegardless()
    }
    (job.onTell, job.onStop) = (set, { window.close() })
    set(job.data)
}
