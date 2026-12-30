import AppKit

/// 量好的一段，按像素记，换单位时一起变。
struct Mark {
    /// 空当是两条线的四头，框是四条边。右和下不含。
    let area: CGRect
    /// 点的是哪里；框没有。
    let point: CGPoint?
}

final class Ruler: Frozen {
    static var points = !CommandLine.arguments.contains("pixels")
    /// 颜色差多少以内算一样，滚轮调。
    static var slack = 6
    static var rulers: [Ruler] = []
    /// 留在屏幕上的，照先后。每块屏幕各画各的，编号连着排。
    static var kept: [(on: Ruler, mark: Mark)] = []
    var from: CGPoint?
    var box: CGRect?
    private var rolled: CGFloat = 0

    override init(_ shot: Shot, _ size: CGSize) {
        super.init(shot, size)
        Ruler.rulers.append(self)
    }
    required init?(coder: NSCoder) { nil }

    static func redraw() { rulers.forEach { $0.needsDisplay = true } }
    static func length(_ pixels: CGFloat, _ scale: CGFloat) -> String {
        let n = points ? pixels / scale : pixels
        return n == n.rounded() ? String(Int(n)) : String(format: "%.1f", n)
    }
    func text(_ size: CGSize) -> String { "\(Ruler.length(size.width, shot.scale)) × \(Ruler.length(size.height, shot.scale))" }
    /// 全部留着的，一行一段。
    static func all() -> String { kept.map { $0.on.text($0.mark.area.size) }.joined(separator: "\n") }

    /// 现在指着的空当。
    func gap(_ point: CGPoint) -> Mark {
        let gap = shot.gap(Int(point.x), Int(point.y), slack: Ruler.slack)
        return Mark(area: CGRect(x: gap.left, y: gap.top, width: gap.right - gap.left, height: gap.bottom - gap.top), point: point)
    }
    func keep(_ mark: Mark) {
        Ruler.kept.append((self, mark))
        Ruler.redraw()
    }
    static func done() {
        tell(all())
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
    // 框完自动贴紧里面的东西；没拖动就是点了一下。两样都留在屏幕上
    override func mouseUp(with event: NSEvent) {
        defer { (from, box, needsDisplay) = (nil, nil, true) }
        if let box, box.width > 4 || box.height > 4 { return keep(Mark(area: shot.shrink(box, slack: Ruler.slack), point: nil)) }
        // 双击的第一下已经留好了
        if event.clickCount > 1, !Ruler.kept.isEmpty { return Ruler.done() }
        keep(gap(at(event)))
    }
    /// 回车：复制留着的；还没留过，就是现在指着的这一段。
    override func choose(_ point: CGPoint) {
        if Ruler.kept.isEmpty { keep(gap(point)) }
        Ruler.done()
    }
    override func typed(_ text: String) {
        if text == "p" { Ruler.points.toggle() }
        if text == "\u{7f}" { _ = Ruler.kept.popLast() }
        Ruler.redraw()
    }
    /// 先一下全清掉，再按才退出。
    override func finish() {
        if from != nil { (from, box, needsDisplay) = (nil, nil, true) } else if !Ruler.kept.isEmpty {
            Ruler.kept = []
            Ruler.redraw()
        } else {
            tell(NSNull())
            exit(0)
        }
    }
    override func mouseMoved(with event: NSEvent) {
        super.mouseMoved(with: event)
        // 换了一块屏幕，键盘跟过去
        guard let window, !window.isKeyWindow else { return }
        window.makeKey()
        window.makeFirstResponder(self)
    }
    override func scrollWheel(with event: NSEvent) {
        // 触控板一次走很多小步，攒够了才动一格；惯性不算
        guard event.momentumPhase.isEmpty else { return }
        rolled += event.scrollingDeltaY / (event.hasPreciseScrollingDeltas ? 12 : 1)
        let steps = Int(rolled)
        guard steps != 0 else { return }
        rolled -= CGFloat(steps)
        Ruler.slack = min(max(Ruler.slack + steps, 0), 60)
        Ruler.redraw()
    }

    func line(_ a: CGPoint, _ b: CGPoint, _ ink: NSColor) {
        for (color, width) in [(NSColor.white.withAlphaComponent(0.8), CGFloat(3)), (ink, 1)] {
            let path = NSBezierPath()
            path.move(to: a)
            path.line(to: b)
            path.lineWidth = width
            color.setStroke()
            path.stroke()
        }
    }
    /// 留着的是蓝的，正在量的是红的。数字另外写，免得被后面的线划过。
    func paint(_ mark: Mark, _ ink: NSColor) {
        let s = shot.scale
        let shown = CGRect(x: mark.area.minX / s, y: mark.area.minY / s, width: mark.area.width / s, height: mark.area.height / s)
        guard let point = place(mark) else {
            ink.withAlphaComponent(0.12).setFill()
            shown.fill()
            ink.setStroke()
            return NSBezierPath(rect: shown.insetBy(dx: -0.5, dy: -0.5)).stroke()
        }
        line(CGPoint(x: shown.minX, y: point.y), CGPoint(x: shown.maxX, y: point.y), ink)
        line(CGPoint(x: point.x, y: shown.minY), CGPoint(x: point.x, y: shown.maxY), ink)
        for x in [shown.minX, shown.maxX] { line(CGPoint(x: x, y: point.y - 5), CGPoint(x: x, y: point.y + 5), ink) }
        for y in [shown.minY, shown.maxY] { line(CGPoint(x: point.x - 5, y: y), CGPoint(x: point.x + 5, y: y), ink) }
    }
    func place(_ mark: Mark) -> CGPoint? { mark.point.map { CGPoint(x: ($0.x + 0.5) / shot.scale, y: ($0.y + 0.5) / shot.scale) } }
    func write(_ mark: Mark, number: Int? = nil) {
        let words = "\(number.map { "\($0)   " } ?? "")\(text(mark.area.size)) \(Ruler.points ? say("点", "pt") : say("像素", "px"))"
        label(words, near: place(mark) ?? CGPoint(x: mark.area.maxX / shot.scale - 8, y: mark.area.maxY / shot.scale - 8))
    }
    override func draw(_ rect: NSRect) {
        super.draw(rect)
        let mine = Ruler.kept.enumerated().filter { $0.element.on === self }
        mine.forEach { paint($0.element.mark, .systemBlue) }
        // 刚留下的那一段还指着，不在上面再叠一份
        let near = Ruler.kept.last.flatMap { $0.on === self ? $0.mark.point : nil }
        let live = mouse.flatMap { mouse -> Mark? in
            if let box { return Mark(area: box, point: nil) }
            return near.map { hypot($0.x - mouse.x, $0.y - mouse.y) < 8 * shot.scale } == true ? nil : gap(mouse)
        }
        if let live { paint(live, .systemRed) }
        mine.forEach { write($0.element.mark, number: Ruler.kept.count > 1 ? $0.offset + 1 : nil) }
        if let live { write(live) }
        if let mouse { help(away: mouse.y / shot.scale) }
    }
    /// 底下一条说明，鼠标过来就让到上面去。
    func help(away y: CGFloat) {
        let some = !Ruler.kept.isEmpty
        let keys: [(String, String)] = [
            (say("点", "Click"), say("留下这一段", "keep it")), (say("拖", "Drag"), say("量一块", "an area")), (say("滚轮", "Scroll"), say("灵敏 \(60 - Ruler.slack)", "sensitivity \(60 - Ruler.slack)")), ("P", say("换单位", "units")),
        ] + (some ? [("⌫", say("去掉上一段", "remove last")), ("esc", say("全清掉", "clear all")), (say("双击或 ↩", "Double-click or ↩"), say("复制并收起", "copy and close"))] : [("↩", say("复制", "copy")), ("esc", say("退出", "quit"))])
        let words = NSMutableAttributedString()
        for (n, (key, what)) in keys.enumerated() {
            words.append(NSAttributedString(string: (n > 0 ? "      " : "") + key, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: NSColor.white]))
            words.append(NSAttributedString(string: "  " + what, attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: NSColor(white: 1, alpha: 0.72)]))
        }
        let size = words.size()
        var bar = CGRect(x: bounds.midX - size.width / 2 - 18, y: bounds.maxY - 40 - 34, width: size.width + 36, height: 34)
        if y > bar.minY - 60 { bar.origin.y = 48 }
        NSColor(white: 0.1, alpha: 0.92).setFill()
        NSBezierPath(roundedRect: bar, xRadius: 17, yRadius: 17).fill()
        words.draw(at: CGPoint(x: bar.minX + 18, y: bar.midY - size.height / 2))
    }
}

// 不用屏幕也能查算法：画一张图，量里面的空当。后面写了文件名，就再画一张样子出来
if let at = CommandLine.arguments.firstIndex(of: "check") {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    func canvas(_ width: Int, _ height: Int, _ draw: (CGContext) -> Void) -> CGImage {
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        draw(context)
        return context.makeImage()!
    }
    let shot = try! Shot(canvas(100, 60) { context in
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        context.fill(CGRect(x: 10, y: 0, width: 5, height: 60))
        context.fill(CGRect(x: 40, y: 0, width: 5, height: 60))
        context.fill(CGRect(x: 60, y: 30, width: 20, height: 10)) // 从下往上算，从上往下是 20 到 30
        context.setFillColor(CGColor(gray: 0.96, alpha: 1)) // 很淡的一条，灵敏时才算边
        context.fill(CGRect(x: 30, y: 0, width: 1, height: 60))
    }, scale: 2)
    let gap = shot.gap(20, 30, slack: 20)
    precondition(gap == (15, 0, 40, 60), "\(gap)")
    precondition(shot.gap(20, 30).right == 30)
    precondition(shot.shrink(CGRect(x: 50, y: 5, width: 40, height: 50)) == CGRect(x: 60, y: 20, width: 20, height: 10))

    // 连着量：留下、换单位、去掉上一段、一下清掉；两块屏幕的排在一起
    let (one, two) = (Ruler(shot, CGSize(width: 50, height: 30)), Ruler(shot, CGSize(width: 50, height: 30)))
    Ruler.points = true
    Ruler.slack = 20
    one.keep(one.gap(CGPoint(x: 20, y: 30)))
    two.keep(Mark(area: CGRect(x: 60, y: 20, width: 20, height: 10), point: nil))
    precondition(Ruler.all() == "12.5 × 30\n10 × 5", Ruler.all())
    one.typed("p")
    precondition(Ruler.all() == "25 × 60\n20 × 10", Ruler.all())
    one.typed("\u{7f}")
    precondition(Ruler.all() == "25 × 60")
    two.finish()
    precondition(Ruler.kept.isEmpty)

    if let file = CommandLine.arguments.dropFirst(at + 1).first {
        (Ruler.points, Ruler.slack) = (true, 6)
        let page = try! Shot(canvas(1800, 1100) { context in
            func block(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ gray: CGFloat) {
                context.setFillColor(CGColor(gray: gray, alpha: 1))
                context.fill(CGRect(x: x, y: 1100 - y - h, width: w, height: h))
            }
            block(0, 0, 360, 1100, 0.93)
            for n in 0..<3 { block(440 + CGFloat(n) * 440, 200, 400, 300, 0.82) }
            block(440, 580, 1280, 90, 0.88)
            block(440, 740, 620, 220, 0.88)
        }, scale: 2)
        let view = Ruler(page, CGSize(width: 900, height: 550))
        view.keep(view.gap(CGPoint(x: 860, y: 350)))
        view.keep(view.gap(CGPoint(x: 700, y: 540)))
        view.keep(Mark(area: CGRect(x: 440, y: 740, width: 620, height: 220), point: nil))
        view.mouse = CGPoint(x: 1300, y: 850)
        let picture = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
        view.cacheDisplay(in: view.bounds, to: picture)
        try! picture.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: file))
    }
    tell("ok")
    exit(0)
}
NSApplication.shared.setActivationPolicy(.accessory)
freeze { Ruler($0, $1) }
