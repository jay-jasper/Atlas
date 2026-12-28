import AppKit

final class Ruler: Frozen {
    static var points = !CommandLine.arguments.contains("pixels")
    var from: CGPoint?
    var box: CGRect?

    func length(_ pixels: CGFloat) -> String {
        let n = Ruler.points ? pixels / shot.scale : pixels
        return n == n.rounded() ? String(Int(n)) : String(format: "%.1f", n)
    }
    func text(_ size: CGSize) -> String { "\(length(size.width)) × \(length(size.height))" }
    func done(_ text: String) {
        tell(text)
        exit(0)
    }
    override func mouseDown(with event: NSEvent) { (from, box) = (at(event), nil) }
    override func mouseDragged(with event: NSEvent) {
        guard let from else { return }
        let to = at(event)
        mouse = to
        box = CGRect(x: min(from.x, to.x), y: min(from.y, to.y), width: abs(to.x - from.x) + 1, height: abs(to.y - from.y) + 1)
        needsDisplay = true
    }
    // 框完自动贴紧里面的东西；没拖动就是点了一下，复制现在量到的
    override func mouseUp(with event: NSEvent) {
        defer { from = nil }
        if let box, box.width > 4 || box.height > 4 {
            self.box = shot.shrink(box)
            needsDisplay = true
        } else { choose(at(event)) }
    }
    override func choose(_ point: CGPoint) {
        if let box { return done(text(box.size)) }
        let gap = shot.gap(Int(point.x), Int(point.y))
        done(text(CGSize(width: gap.right - gap.left, height: gap.bottom - gap.top)))
    }
    override func typed(_ text: String) {
        if text == "p" { Ruler.points.toggle() }
        if text == "\u{7f}" { box = nil }
        needsDisplay = true
    }
    override func finish() {
        if box != nil { (box, needsDisplay) = (nil, true) } else {
            tell(NSNull())
            exit(0)
        }
    }
    func line(_ a: CGPoint, _ b: CGPoint) {
        for (color, width) in [(NSColor.white.withAlphaComponent(0.8), CGFloat(3)), (.systemRed, 1)] {
            let path = NSBezierPath()
            path.move(to: a)
            path.line(to: b)
            path.lineWidth = width
            color.setStroke()
            path.stroke()
        }
    }
    override func draw(_ rect: NSRect) {
        super.draw(rect)
        let s = shot.scale
        let unit = Ruler.points ? say("点", "pt") : say("像素", "px")
        if let box {
            let shown = CGRect(x: box.minX / s, y: box.minY / s, width: box.width / s, height: box.height / s)
            NSColor.systemRed.withAlphaComponent(0.12).setFill()
            shown.fill()
            NSColor.systemRed.setStroke()
            NSBezierPath(rect: shown.insetBy(dx: -0.5, dy: -0.5)).stroke()
            return label("\(text(box.size)) \(unit)", near: CGPoint(x: shown.maxX - 8, y: shown.maxY - 8))
        }
        guard let mouse else { return }
        let gap = shot.gap(Int(mouse.x), Int(mouse.y))
        let point = CGPoint(x: (mouse.x + 0.5) / s, y: (mouse.y + 0.5) / s)
        let (left, right, top, bottom) = (CGFloat(gap.left) / s, CGFloat(gap.right) / s, CGFloat(gap.top) / s, CGFloat(gap.bottom) / s)
        line(CGPoint(x: left, y: point.y), CGPoint(x: right, y: point.y))
        line(CGPoint(x: point.x, y: top), CGPoint(x: point.x, y: bottom))
        for x in [left, right] { line(CGPoint(x: x, y: point.y - 5), CGPoint(x: x, y: point.y + 5)) }
        for y in [top, bottom] { line(CGPoint(x: point.x - 5, y: y), CGPoint(x: point.x + 5, y: y)) }
        label("\(text(CGSize(width: gap.right - gap.left, height: gap.bottom - gap.top))) \(unit)", near: point)
    }
}

// 不用屏幕也能查算法：画一张图，量里面的空当
if CommandLine.arguments.contains("check") {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let context = CGContext(data: nil, width: 100, height: 60, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(CGColor(gray: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 100, height: 60))
    context.setFillColor(CGColor(gray: 0, alpha: 1))
    context.fill(CGRect(x: 10, y: 0, width: 5, height: 60))
    context.fill(CGRect(x: 40, y: 0, width: 5, height: 60))
    context.fill(CGRect(x: 60, y: 30, width: 20, height: 10)) // 从下往上算，从上往下是 20 到 30
    let shot = try! Shot(context.makeImage()!, scale: 2)
    let gap = shot.gap(20, 30)
    precondition(gap == (15, 0, 40, 60), "\(gap)")
    precondition(shot.shrink(CGRect(x: 50, y: 5, width: 40, height: 50)) == CGRect(x: 60, y: 20, width: 20, height: 10))
    tell("ok")
    exit(0)
}
NSApplication.shared.setActivationPolicy(.accessory)
freeze { Ruler($0, $1) }
