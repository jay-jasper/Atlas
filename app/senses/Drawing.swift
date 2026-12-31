// 在屏幕上画，或者定住屏幕放大了画。画完按 Esc 收起，什么都不存。
import AppKit

/// 画着的这一次。屏幕只有一个，再开一次就把上一次收掉。
final class Drawing {
    private static var now: Drawing?
    private let job: Job
    private let hint = Hint(size: 15)
    private var covers: [Cover] = []

    /// `zoom` 是先把屏幕定住。截的图只在这里，不给工具。
    static func open(_ job: Job, zoom: Bool) throws {
        if zoom { guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else { throw Trouble("system:screen") } }
        now?.close()
        let mine = Drawing(job)
        now = mine
        job.onStop = { [weak mine] in mine?.putAway() }
        guard zoom else { return mine.lay(NSScreen.screens.map { ($0, nil) }) }
        Task { @MainActor in
            do {
                let all = try await shots()
                if !job.stopped { mine.lay(all.map { ($0.screen, $0.shot.image) }) }
            } catch { job.fail(codeOf(error)) }
        }
    }
    init(_ job: Job) { self.job = job }
    private func lay(_ all: [(NSScreen, CGImage?)]) {
        for (screen, image) in all {
            let cover = Cover(screen.frame, level: .floating)
            let board = Board(screen.frame.size, image: image, self)
            cover.contentView = board
            cover.orderFrontRegardless()
            covers.append(cover)
            if screen == mouseScreen { cover.makeKey(); cover.makeFirstResponder(board); board.start(zoom: 2) }
        }
        help(4)
    }
    private func putAway() {
        if Drawing.now === self { Drawing.now = nil }
        hint.hide()
        let old = covers
        covers = []
        // 可能正在处理它的按键，等这一下完了再收
        DispatchQueue.main.async { old.forEach { $0.close() } }
    }
    /// 用户自己收起来的。
    func close() { job.fail("failed:closed") }

    func words(_ zh: String, _ en: String) -> String { job.words(zh, en) }
    func say(_ text: String, seconds: Double = 1) { hint.show(text, seconds: seconds) }
    func help(_ seconds: Double) {
        let area = mouseScreen.visibleFrame
        hint.show(words("P 画笔　H 荧光笔　A 箭头　L 直线　R 方框　O 圆　T 文字　N 编号\n1–6 换颜色　+ − 粗细　⌘Z 撤销　⌫ 全清　? 再看一次　Esc 退出", "P Pen   H Highlighter   A Arrow   L Line   R Box   O Ellipse   T Text   N Number\n1–6 Color   + − Width   ⌘Z Undo   ⌫ Clear   ? Help   Esc Quit"),
                  center: NSPoint(x: area.midX, y: area.minY + 60), seconds: seconds)
    }
}

/// 一块屏幕上的画板。`image` 有的话是定住的一张，还能放大。
final class Board: NSView, NSTextFieldDelegate {
    private var (kind, color, width) = (Kind.pen, NSColor.systemRed, CGFloat(4))
    private(set) var marks: [Mark] = []
    private var undone: [Mark] = []
    private var now: Mark?
    private let image: NSImage?
    private var (zoom, offset) = (CGFloat(1), CGPoint.zero)
    private var field: NSTextField?
    weak var owner: Drawing?
    init(_ size: CGSize, image: CGImage?, _ owner: Drawing?) {
        self.image = image.map { NSImage(cgImage: $0, size: size) }
        self.owner = owner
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
        // 正在打字时松开鼠标，不算画完
        guard field == nil else { return }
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
    /// `Kind.name` 用的是整个程序的语言，这里要照工具的。
    private static let kinds: [String: (Kind, String, String)] = ["p": (.pen, "画笔", "Pen"), "h": (.light, "荧光笔", "Highlighter"), "a": (.arrow, "箭头", "Arrow"), "l": (.line, "直线", "Line"), "r": (.box, "方框", "Rectangle"), "o": (.oval, "圆", "Ellipse"), "t": (.text, "文字", "Text"), "n": (.number, "编号", "Number")]
    private static let colors: [String: (NSColor, String, String)] = ["1": (.systemRed, "红", "Red"), "2": (.systemYellow, "黄", "Yellow"), "3": (.systemGreen, "绿", "Green"), "4": (.systemBlue, "蓝", "Blue"), "5": (.white, "白", "White"), "6": (.black, "黑", "Black")]
    override func keyDown(with event: NSEvent) {
        switch event.keyCode {
        case 53: owner?.close(); return
        case 51, 117: (marks, undone, needsDisplay) = ([], [], true); return
        default: break
        }
        guard let owner, let key = event.charactersIgnoringModifiers?.lowercased(), event.modifierFlags.intersection([.command, .control, .option]).isEmpty else { return super.keyDown(with: event) }
        if let (next, zh, en) = Board.kinds[key] { kind = next; owner.say(owner.words(zh, en)) } else if let (next, zh, en) = Board.colors[key] { color = next; owner.say(owner.words(zh, en)) } else if key == "?" || key == "/" { owner.help(6) }
        else if key == "=" || key == "+" { width = min(20, width + 1) } else if key == "-" { width = max(1, width - 1) }
    }
}
