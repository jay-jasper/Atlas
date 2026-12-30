// 拦下 ⌘Q、⌘W 时屏幕中下方的提示：键画得很大，一圈走完就真的退；按两次的画两个点。
import AppKit

final class Ask: NSView {
    var keys = "⌘Q", words = "", twice = false
    /// 0 到 1，一圈走了多少。
    var share = 0.0 { didSet { needsDisplay = true } }
    private let ink = NSColor.white
    override func draw(_: NSRect) {
        NSColor(white: 0.1, alpha: 0.92).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 26, yRadius: 26).fill()
        let middle = NSPoint(x: bounds.midX, y: bounds.maxY - 74)
        write(keys, .systemFont(ofSize: 34, weight: .semibold), at: NSPoint(x: middle.x, y: twice ? middle.y + 8 : middle.y))
        if twice {
            for n in 0..<2 {
                let dot = NSBezierPath(ovalIn: NSRect(x: middle.x - 15 + CGFloat(n) * 20, y: middle.y - 38, width: 10, height: 10))
                ink.withAlphaComponent(n == 0 ? 1 : 0.28).setFill()
                dot.fill()
            }
        } else {
            for (end, alpha) in [(1.0, 0.18), (share, 1.0)] where end > 0 {
                let ring = NSBezierPath()
                ring.appendArc(withCenter: middle, radius: 48, startAngle: 90, endAngle: 90 - 360 * end, clockwise: true)
                (ring.lineWidth, ring.lineCapStyle) = (6, .round)
                ink.withAlphaComponent(alpha).setStroke()
                ring.stroke()
            }
        }
        write(words, .systemFont(ofSize: 15, weight: .medium), at: NSPoint(x: bounds.midX, y: 27))
    }
    private func write(_ text: String, _ font: NSFont, at: NSPoint) {
        let line = NSMutableParagraphStyle()
        (line.alignment, line.lineBreakMode) = (.center, .byTruncatingTail)
        let all = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: ink, .paragraphStyle: line])
        let high = all.size().height
        all.draw(in: NSRect(x: 16, y: at.y - high / 2, width: bounds.width - 32, height: high))
    }
    func say(_ what: Guarded, _ how: Keeper.How, app: String) {
        (keys, twice, share) = (what == .quit ? "⌘Q" : "⌘W", how == .twice, 0)
        words = switch (what, how) {
        case (.quit, .hold): Tool.say("按住，退出\(app)", "Hold to quit \(app)")
        case (.quit, _): Tool.say("再按一次，退出\(app)", "Press again to quit \(app)")
        case (.close, .hold): Tool.say("按住，关掉这个窗口", "Hold to close this window")
        default: Tool.say("再按一次，关掉这个窗口", "Press again to close this window")
        }
        let wide = NSAttributedString(string: words, attributes: [.font: NSFont.systemFont(ofSize: 15, weight: .medium)]).size().width
        setFrameSize(NSSize(width: min(max(200, wide + 48), 420), height: 176))
    }
}
final class Card {
    private let window = Cover(.zero, level: .statusBar)
    private let face = Ask()
    private var timer: Timer?
    init() { (window.contentView, window.ignoresMouseEvents) = (face, true) }
    /// 长按的一圈走 `seconds` 秒；按两次的过了 `seconds` 秒自己收起。
    func show(_ what: Guarded, _ how: Keeper.How, app: String, seconds: Double) {
        face.say(what, how, app: app)
        let area = (NSScreen.main ?? mouseScreen).visibleFrame
        window.setFrame(NSRect(x: area.midX - face.frame.width / 2, y: area.minY + area.height * 0.18, width: face.frame.width, height: face.frame.height), display: true)
        window.orderFrontRegardless()
        timer?.invalidate()
        let from = Date()
        let next = Timer(timeInterval: 1 / 60, repeats: true) { [weak self] _ in
            let share = Date().timeIntervalSince(from) / seconds
            if how == .hold { self?.face.share = min(share, 1) }
            if share > (how == .hold ? 1.3 : 1) { self?.hide() }
        }
        RunLoop.main.add(next, forMode: .common)
        timer = next
    }
    func hide() {
        guard timer != nil else { return }
        timer?.invalidate()
        timer = nil
        window.orderOut(nil)
    }
}
/// 离屏画出几种样子，看好不好看。
func faces(_ folder: String) throws -> Int {
    let all: [(Guarded, Keeper.How, String, Double)] = [(.quit, .hold, say("备忘录", "Notes"), 0.6), (.quit, .twice, say("备忘录", "Notes"), 0), (.close, .hold, "", 0.2), (.close, .twice, "", 0), (.quit, .hold, say("一个名字特别特别长的应用要怎么放才好看", "An app with a really long name that never seems to end"), 0.9)]
    for (n, one) in all.enumerated() {
        let view = Ask()
        view.say(one.0, one.1, app: one.2)
        view.share = one.3
        guard let map = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
        view.cacheDisplay(in: view.bounds, to: map)
        try map.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: folder).appendingPathComponent("keymap-card\(n).png"))
    }
    return all.count
}
