import AppKit

/// 在屏幕上画。`image` 有的话是定住的一张，还能放大。
final class Board: NSView, NSTextFieldDelegate {
    private var (kind, color, width) = (Kind.pen, NSColor.systemRed, CGFloat(4))
    private var (marks, undone): ([Mark], [Mark]) = ([], [])
    private var now: Mark?
    private let image: NSImage?
    private var (zoom, offset) = (CGFloat(1), CGPoint.zero)
    private var field: NSTextField?
    static var hint = Hint(size: 15)
    init(_ size: CGSize, image: CGImage?) {
        self.image = image.map { NSImage(cgImage: $0, size: size) }
        super.init(frame: CGRect(origin: .zero, size: size))
        if image != nil { addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self)) }
    }
    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .crosshair) }
    override func draw(_: NSRect) {
        // 全透明的地方点不到，留一点点
        NSColor.black.withAlphaComponent(0.004).setFill()
        bounds.fill()
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.translateBy(x: offset.x, y: offset.y)
        context.scaleBy(x: zoom, y: zoom)
        image?.draw(in: bounds, from: .zero, operation: .copy, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
        (marks + [now].compactMap { $0 }).forEach { $0.draw() }
    }
    private func at(_ event: NSEvent) -> CGPoint {
        let p = convert(event.locationInWindow, from: nil)
        return CGPoint(x: (p.x - offset.x) / zoom, y: (p.y - offset.y) / zoom)
    }
    /// 放大时 `p` 下面的那一点不动，也不露出画面外面。
    private func scale(_ to: CGFloat, around p: CGPoint) {
        let next = min(max(to, 1), 10)
        offset = CGPoint(x: p.x - (p.x - offset.x) * next / zoom, y: p.y - (p.y - offset.y) * next / zoom)
        zoom = next
        hold()
    }
    private func hold() {
        offset = CGPoint(x: min(0, max(bounds.width * (1 - zoom), offset.x)), y: min(0, max(bounds.height * (1 - zoom), offset.y)))
        needsDisplay = true
    }
    func start(zoom to: CGFloat) {
        guard image != nil, let window else { return }
        scale(to, around: convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil))
    }
    /// 还没开始画，画面就跟着鼠标走。
    override func mouseMoved(with event: NSEvent) {
        guard image != nil, zoom > 1, marks.isEmpty, field == nil else { return }
        let p = convert(event.locationInWindow, from: nil)
        offset = CGPoint(x: -p.x * (zoom - 1), y: -p.y * (zoom - 1))
        hold()
    }
    override func scrollWheel(with event: NSEvent) {
        let by = event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 0.01 : 0.15)
        if image != nil { scale(zoom * (1 + by), around: convert(event.locationInWindow, from: nil)) } else { width = min(20, max(1, width + by * 6)) }
    }
    override func magnify(with event: NSEvent) { if image != nil { scale(zoom * (1 + event.magnification), around: convert(event.locationInWindow, from: nil)) } }
    override func mouseDown(with event: NSEvent) {
        window?.makeKey()
        window?.makeFirstResponder(self)
        if field != nil { return keep() }
        let p = at(event)
        if kind == .text { return write(p) }
        let mark = Mark(kind, p, color, width)
        if kind == .number { mark.number = (marks.last { $0.kind == .number }?.number ?? 0) + 1 }
        now = mark
    }
    override func mouseDragged(with event: NSEvent) {
        guard let now else { return }
        var p = at(event)
        if now.kind == .pen || now.kind == .light { now.points.append(p) } else if now.kind == .number { now.points = [p, p] } else {
            let (from, square) = (now.points[0], event.modifierFlags.contains(.shift))
            // 按住 ⇧：线只走 45°，框是正的
            if square, now.kind == .line || now.kind == .arrow {
                let (length, step) = (hypot(p.x - from.x, p.y - from.y), CGFloat.pi / 4)
                let angle = (atan2(p.y - from.y, p.x - from.x) / step).rounded() * step
                p = CGPoint(x: from.x + cos(angle) * length, y: from.y + sin(angle) * length)
            } else if square {
                let side = max(abs(p.x - from.x), abs(p.y - from.y))
                p = CGPoint(x: from.x + (p.x < from.x ? -side : side), y: from.y + (p.y < from.y ? -side : side))
            }
            now.points[1] = p
        }
        needsDisplay = true
    }
    override func mouseUp(with _: NSEvent) {
        if let now, !now.empty { marks.append(now); undone = [] }
        (now, needsDisplay) = (nil, true)
    }
    /// 真的输入框，中文输入法才能用。
    private func write(_ p: CGPoint) {
        let mark = Mark(.text, p, color, width)
        let field = NSTextField(frame: CGRect(x: p.x * zoom + offset.x, y: p.y * zoom + offset.y, width: bounds.width - p.x * zoom - offset.x, height: mark.font.pointSize * zoom * 1.4))
        (field.font, field.textColor, field.isBordered, field.drawsBackground, field.focusRingType, field.delegate) = (.systemFont(ofSize: mark.font.pointSize * zoom, weight: .semibold), color, false, false, .none, self)
        addSubview(field)
        window?.makeFirstResponder(field)
        (self.field, now) = (field, mark)
    }
    private func keep() {
        guard let field, let mark = now else { return }
        mark.text = field.stringValue
        (self.field, now) = (nil, nil)
        field.removeFromSuperview()
        if !mark.empty { marks.append(mark); undone = [] }
        window?.makeFirstResponder(self)
        needsDisplay = true
    }
    func control(_: NSControl, textView _: NSTextView, doCommandBy selector: Selector) -> Bool {
        guard [#selector(NSResponder.insertNewline(_:)), #selector(NSResponder.cancelOperation(_:))].contains(selector) else { return false }
        keep()
        return true
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard field == nil, event.modifierFlags.contains(.command), event.charactersIgnoringModifiers?.lowercased() == "z" else { return super.performKeyEquivalent(with: event) }
        if event.modifierFlags.contains(.shift) { if let one = undone.popLast() { marks.append(one) } } else if let one = marks.popLast() { undone.append(one) }
        needsDisplay = true
        return true
    }
    override func keyDown(with event: NSEvent) {
        switch event.keyCode {
        case 53: exit(0)
        case 51, 117: (marks, undone, needsDisplay) = ([], [], true); return
        default: break
        }
        guard let key = event.charactersIgnoringModifiers?.lowercased(), event.modifierFlags.intersection([.command, .control, .option]).isEmpty else { return super.keyDown(with: event) }
        let kinds: [String: Kind] = ["p": .pen, "h": .light, "a": .arrow, "l": .line, "r": .box, "o": .oval, "t": .text, "n": .number]
        let colors: [String: (NSColor, String)] = ["1": (.systemRed, say("红", "Red")), "2": (.systemYellow, say("黄", "Yellow")), "3": (.systemGreen, say("绿", "Green")), "4": (.systemBlue, say("蓝", "Blue")), "5": (.white, say("白", "White")), "6": (.black, say("黑", "Black"))]
        if let next = kinds[key] { kind = next; Board.hint.show(next.name) } else if let next = colors[key] { color = next.0; Board.hint.show(next.1) } else if key == "?" || key == "/" { Board.help(6) }
        else if key == "=" || key == "+" { width = min(20, width + 1) } else if key == "-" { width = max(1, width - 1) }
    }
    static func help(_ seconds: Double) {
        let area = mouseScreen.visibleFrame
        hint.show(say("P 画笔　H 荧光笔　A 箭头　L 直线　R 方框　O 圆　T 文字　N 编号\n1–6 换颜色　+ − 粗细　⌘Z 撤销　⌫ 全清　? 再看一次　Esc 退出", "P Pen   H Highlighter   A Arrow   L Line   R Box   O Ellipse   T Text   N Number\n1–6 Color   + − Width   ⌘Z Undo   ⌫ Clear   ? Help   Esc Quit"),
                  center: NSPoint(x: area.midX, y: area.minY + 60), seconds: seconds)
    }
}
func open(_ all: [(NSScreen, CGImage?)]) {
    for (screen, image) in all {
        let cover = Cover(screen.frame, level: .floating)
        let board = Board(screen.frame.size, image: image)
        cover.contentView = board
        cover.orderFrontRegardless()
        covers.append(cover)
        if screen == mouseScreen { cover.makeKey(); cover.makeFirstResponder(board); board.start(zoom: 2) }
    }
    Board.help(4)
}
var covers: [Cover] = []
NSApplication.shared.setActivationPolicy(.accessory)
switch CommandLine.arguments.dropFirst().first {
case "zoom":
    Task { @MainActor in
        do { open(try await shots().map { ($0.screen, $0.shot.image) }) } catch { give(up: explain(error)) }
    }
default: open(NSScreen.screens.map { ($0, nil) })
}
listen { _ in }
stay()
