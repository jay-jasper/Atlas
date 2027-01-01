// 在屏幕上量：两样东西隔多远，一块有多大。定住屏幕，盖一层，用户在上面点。
import AppKit

/// 量好的一段，按像素记，换单位时一起变。
struct Measured {
    /// 空当是两条线的四头，框是四条边。右和下不含。
    let area: CGRect
    /// 点的是哪里；框没有。
    let point: CGPoint?
}

/// 用户量的这一次。每块屏幕各画各的，留下的编号连着排，单位和灵敏度是同一个。
final class Measuring {
    var points: Bool
    /// 颜色差多少以内算一样，滚轮调。
    var slack = 6
    var rulers: [Ruler] = []
    /// 留在屏幕上的，照先后。
    var kept: [(on: Ruler, mark: Measured)] = []
    let words: (String, String) -> String
    let done: ([String: Any]?) -> Void
    /// 正量着的那一次。屏幕只有一个，再来一次就把上一次收掉。
    static weak var now: Measuring?

    init(points: Bool, words: @escaping (String, String) -> String, done: @escaping ([String: Any]?) -> Void) {
        (self.points, self.words, self.done) = (points, words, done)
    }
    func redraw() { rulers.forEach { $0.needsDisplay = true } }
    func size(_ one: CGSize, _ scale: CGFloat) -> CGSize { points ? CGSize(width: one.width / scale, height: one.height / scale) : one }
    func text(_ one: CGSize, _ scale: CGFloat) -> String {
        let write = { (n: CGFloat) in n == n.rounded() ? String(Int(n)) : String(format: "%.1f", n) }
        let one = size(one, scale)
        return "\(write(one.width)) × \(write(one.height))"
    }
    /// 全部留着的，用现在的单位。
    var answer: [String: Any] {
        ["unit": points ? "points" : "pixels", "sizes": kept.map { one in
            let size = self.size(one.mark.area.size, one.on.shot.scale)
            return ["width": size.width, "height": size.height]
        }]
    }
    func keep(_ mark: Measured, on ruler: Ruler) {
        kept.append((ruler, mark))
        redraw()
    }
    func finish() { done(answer) }
    /// 界面和它互相拿着，用完要松开。
    func letGo() { (rulers, kept) = ([], []) }
}

final class Ruler: Frozen {
    private let now: Measuring
    private var from: CGPoint?
    private var box: CGRect?
    private var rolled: CGFloat = 0

    init(_ shot: Shot, _ size: CGSize, _ now: Measuring) {
        self.now = now
        super.init(shot, size)
        now.rulers.append(self)
    }
    required init?(coder: NSCoder) { nil }

    /// 现在指着的空当。
    func gap(_ point: CGPoint) -> Measured {
        let gap = shot.gap(Int(point.x), Int(point.y), slack: now.slack)
        return Measured(area: CGRect(x: gap.left, y: gap.top, width: gap.right - gap.left, height: gap.bottom - gap.top), point: point)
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
        if let box, box.width > 4 || box.height > 4 { return now.keep(Measured(area: shot.shrink(box, slack: now.slack), point: nil), on: self) }
        // 双击的第一下已经留好了
        if event.clickCount > 1, !now.kept.isEmpty { return now.finish() }
        now.keep(gap(at(event)), on: self)
    }
    /// 回车：复制留着的；还没留过，就是现在指着的这一段。
    override func choose(_ point: CGPoint) {
        if now.kept.isEmpty { now.keep(gap(point), on: self) }
        now.finish()
    }
    override func typed(_ text: String) {
        if text == "p" { now.points.toggle() }
        if text == "\u{7f}" { _ = now.kept.popLast() }
        now.redraw()
    }
    /// 先一下全清掉，再按才退出。
    override func finish() {
        if from != nil { (from, box, needsDisplay) = (nil, nil, true) } else if !now.kept.isEmpty {
            now.kept = []
            now.redraw()
        } else { now.done(nil) }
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
        now.slack = min(max(now.slack + steps, 0), 60)
        now.redraw()
    }

    private func line(_ a: CGPoint, _ b: CGPoint, _ ink: NSColor) {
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
    private func paint(_ mark: Measured, _ ink: NSColor) {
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
    private func place(_ mark: Measured) -> CGPoint? { mark.point.map { CGPoint(x: ($0.x + 0.5) / shot.scale, y: ($0.y + 0.5) / shot.scale) } }
    private func write(_ mark: Measured, number: Int? = nil) {
        let words = "\(number.map { "\($0)   " } ?? "")\(now.text(mark.area.size, shot.scale)) \(now.points ? now.words("点", "pt") : now.words("像素", "px"))"
        label(words, near: place(mark) ?? CGPoint(x: mark.area.maxX / shot.scale - 8, y: mark.area.maxY / shot.scale - 8))
    }
    override func draw(_ rect: NSRect) {
        super.draw(rect)
        let mine = now.kept.enumerated().filter { $0.element.on === self }
        mine.forEach { paint($0.element.mark, .systemBlue) }
        // 刚留下的那一段还指着，不在上面再叠一份
        let near = now.kept.last.flatMap { $0.on === self ? $0.mark.point : nil }
        let live = mouse.flatMap { mouse -> Measured? in
            if let box { return Measured(area: box, point: nil) }
            return near.map { hypot($0.x - mouse.x, $0.y - mouse.y) < 8 * shot.scale } == true ? nil : gap(mouse)
        }
        if let live { paint(live, .systemRed) }
        mine.forEach { write($0.element.mark, number: now.kept.count > 1 ? $0.offset + 1 : nil) }
        if let live { write(live) }
        if let mouse { help(away: mouse.y / shot.scale) }
    }
    /// 底下一条说明，鼠标过来就让到上面去。
    private func help(away y: CGFloat) {
        let say = now.words
        let keys: [(String, String)] = [
            (say("点", "Click"), say("保留此段", "keep it")), (say("拖", "Drag"), say("测量区域", "an area")), (say("滚轮", "Scroll"), say("灵敏 \(60 - now.slack)", "sensitivity \(60 - now.slack)")), ("P", say("切换单位", "units")),
        ] + (now.kept.isEmpty ? [("↩", say("复制", "copy")), ("esc", say("退出", "quit"))]
            : [("⌫", say("移除上一段", "remove last")), ("esc", say("全部清除", "clear all")), (say("双击或 ↩", "Double-click or ↩"), say("复制并收起", "copy and close"))])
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

/// 截的图只在这里，工具只拿到量出来的数。一段都没留就退出是空的。
func measure(_ job: Job) throws -> Any? {
    guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else { throw Trouble("system:screen") }
    return try onScreen(job) { (done: @escaping (Result<[String: Any]?, Error>) -> Void) in
        Measuring.now?.done(nil)
        let now = Measuring(points: job.data["unit"] as? String != "pixels", words: job.words) { done(.success($0)) }
        Measuring.now = now
        var covers: [Cover] = []
        let task = Task { @MainActor in
            do {
                let all = try await shots()
                guard !Task.isCancelled else { return }
                covers = freeze(all) { Ruler($0, $1, now) }
            } catch { done(.failure(error)) }
        }
        return { task.cancel(); covers.forEach { $0.close() }; covers = []; now.letGo() }
    }
}
