// 框一块、就地标注、按一个字母决定去向。截图用它，改已有的图片也用它。
import AppKit

/// 完成后做什么。字母就是按键。
struct Goal {
    let key: String, symbol: String, name: String
}
let goals: [Goal] = [
    Goal(key: "c", symbol: "doc.on.doc", name: say("复制", "Copy")),
    Goal(key: "s", symbol: "square.and.arrow.down", name: say("保存", "Save")),
    Goal(key: "p", symbol: "pin", name: say("贴在屏幕上", "Pin to screen")),
    Goal(key: "t", symbol: "text.viewfinder", name: say("认出文字", "Read text")),
    Goal(key: "l", symbol: "character.bubble", name: say("翻译", "Translate")),
    Goal(key: "x", symbol: "eye.slash", name: say("自动打码", "Redact")),
    Goal(key: "b", symbol: "photo.artframe", name: say("美化", "Beautify")),
    Goal(key: "u", symbol: "icloud.and.arrow.up", name: say("上传", "Upload")),
    Goal(key: "w", symbol: "arrow.up.and.down.text.horizontal", name: say("滚动截图", "Scrolling capture")),
]
let inks: [NSColor] = [.systemRed, .systemOrange, .systemYellow, .systemGreen, .systemBlue, .black, .white]

final class Editor: NSView, NSTextViewDelegate {
    static var all: [Editor] = []
    static var allow: Set<String> = ["c", "s"]
    /// 做完：去向、成品、一点几个像素、在屏幕上的位置（左上角起）。
    static var done: (String, CGImage, CGFloat, CGRect) -> Void = { _, _, _, _ in }
    static var cancel: () -> Void = { exit(0) }
    /// 还没框的时候按了 ⌘C，要的是鼠标下面的颜色。
    static var color: (String) -> Void = { _ in exit(0) }
    private static let penFile = dataFolder.appendingPathComponent("pen.json")
    /// 上次用的颜色和粗细。
    private static func pen() -> (NSColor, CGFloat) {
        guard let data = try? Data(contentsOf: penFile), let last = try? JSONSerialization.jsonObject(with: data) as? [Int], last.count == 2, inks.indices.contains(last[0]), [2, 3, 6].contains(last[1]) else { return (.systemRed, 3) }
        return (inks[last[0]], CGFloat(last[1]))
    }

    let image: CGImage
    /// 屏幕的像素，放大镜用。改已有的图片时没有。
    let shot: Shot?
    /// 图画在哪，一点几个像素。截屏时就是整块屏幕。
    let place: CGRect
    let scale: CGFloat
    /// 能吸附的窗口，前面的在前。
    var snaps: [CGRect] = []
    let whole: Bool
    var chosen: CGRect? { didSet { arrange() } }
    var marks: [Mark] = []
    private var undone: [[Mark]] = []
    private var past: [[Mark]] = []
    private var tool: Kind? { didSet { bar?.show(tool, ink, width); window?.invalidateCursorRects(for: self) } }
    private var (ink, width): (NSColor, CGFloat) = Editor.pen()
    private var active: Mark?
    private var picked: Mark? { didSet { needsDisplay = true } }
    private enum Drag { case new(CGPoint), move(CGPoint), edge(Int), draw, mark(CGPoint, Bool), end(Int) }
    private var drag: Drag?
    private var mouse: CGPoint?
    /// 放大镜看哪里：找位置和拖边的时候才有。
    private var looking: CGPoint?
    /// 拖着框时按住空格，整块挪。
    private var holding = false
    private var typing: NSTextView?
    private var bar: Bar?

    init(_ image: CGImage, place: CGRect, scale: CGFloat, size: CGSize, whole: Bool, shot: Shot? = nil) {
        self.shot = shot
        (self.image, self.place, self.scale, self.whole) = (image, place, scale, whole)
        super.init(frame: CGRect(origin: .zero, size: size))
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
        if whole { chosen = place }
    }
    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: tool == .text ? .iBeam : .crosshair) }

    // MARK: 画

    private func backing() -> [CGRect] {
        guard let c = chosen else { return [] }
        return [CGPoint(x: c.minX, y: c.minY), CGPoint(x: c.midX, y: c.minY), CGPoint(x: c.maxX, y: c.minY), CGPoint(x: c.maxX, y: c.midY), CGPoint(x: c.maxX, y: c.maxY), CGPoint(x: c.midX, y: c.maxY), CGPoint(x: c.minX, y: c.maxY), CGPoint(x: c.minX, y: c.midY)]
            .map { CGRect(x: $0.x - 4, y: $0.y - 4, width: 8, height: 8) }
    }
    private var hover: CGRect? { mouse.flatMap { p in snaps.first { $0.contains(p) } } }
    override func draw(_: NSRect) {
        let light = chosen ?? hover
        let shade = NSBezierPath(rect: bounds)
        if let light { shade.append(NSBezierPath(rect: light)) }
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(whole ? 0 : 0.38).setFill()
        shade.fill()
        defer { magnify() }
        guard let light else { return }
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect: light).addClip()
        for mark in marks + (active.map { [$0] } ?? []) where mark !== editing { mark.draw() }
        NSGraphicsContext.restoreGraphicsState()
        if !whole {
            NSColor.white.setStroke()
            let edge = NSBezierPath(rect: light.insetBy(dx: -0.5, dy: -0.5))
            edge.lineWidth = 1
            edge.stroke()
            if chosen != nil, tool == nil { for box in backing() { NSColor.white.setFill(); NSBezierPath(ovalIn: box).fill(); NSColor.controlAccentColor.setStroke(); NSBezierPath(ovalIn: box).stroke() } }
        }
        if let picked {
            NSColor.controlAccentColor.setStroke()
            let ring = NSBezierPath(rect: picked.bounds.insetBy(dx: -3, dy: -3))
            ring.setLineDash([4, 3], count: 2, phase: 0)
            ring.stroke()
        }
        if active == nil || chosen == nil { size(light) }
    }
    private func pixel(_ p: CGPoint) -> (Int, Int) { (Int((p.x - place.minX) * scale), Int((p.y - place.minY) * scale)) }
    private func magnify() {
        guard let shot, let p = looking else { return }
        let (x, y) = pixel(p)
        // 放在鼠标右下，靠边就换到另一侧，不挡住要看的地方
        let far: CGFloat = 94
        let center = CGPoint(x: p.x + far + 70 > bounds.maxX ? p.x - far : p.x + far, y: p.y + far + 104 > bounds.maxY ? p.y - far : p.y + far)
        let box = lens(shot, x, y, center: center)
        label(shot.hex(x, y), near: CGPoint(x: box.midX - 62, y: box.maxY - 10), swatch: shot.color(x, y))
    }
    private func size(_ box: CGRect) {
        let words = NSAttributedString(string: "\(Int((box.width * scale).rounded())) × \(Int((box.height * scale).rounded()))", attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor.white])
        let size = words.size()
        let y = box.minY - size.height - 14 > 0 ? box.minY - size.height - 14 : box.minY + 6
        let back = CGRect(x: max(4, box.minX), y: y, width: size.width + 14, height: size.height + 8)
        NSColor(white: 0.1, alpha: 0.85).setFill()
        NSBezierPath(roundedRect: back, xRadius: 6, yRadius: 6).fill()
        words.draw(at: CGPoint(x: back.minX + 7, y: back.minY + 4))
    }
    private func arrange() {
        needsDisplay = true
        guard let chosen, !isDragging else { bar?.isHidden = true; return }
        if bar == nil {
            let made = Bar(Editor.allow, whole: whole) { [weak self] in self?.pressed($0) }
            bar = made
            addSubview(made)
            made.show(tool, ink, width)
        }
        guard let bar else { return }
        bar.isHidden = false
        let size = bar.fittingSize
        // 放下面，放不下就放上面，再放不下就放里面
        var y = chosen.maxY + 10
        if y + size.height > bounds.maxY - 6 { y = chosen.minY - size.height - 10 }
        if y < 6 { y = min(chosen.maxY, bounds.maxY) - size.height - 12 }
        bar.frame = CGRect(x: min(max(8, chosen.maxX - size.width), bounds.maxX - size.width - 8), y: y, width: size.width, height: size.height)
    }
    private var isDragging: Bool {
        switch drag { case .new, .move, .edge: true; default: false }
    }

    // MARK: 鼠标

    override func mouseMoved(with event: NSEvent) { if chosen == nil { let p = convert(event.locationInWindow, from: nil); (mouse, looking, needsDisplay) = (p, inside(p), true) } }
    override func mouseEntered(with _: NSEvent) { if chosen == nil, Editor.all.allSatisfy({ $0.chosen == nil }) { focus() } }
    override func mouseExited(with _: NSEvent) { if drag == nil { (mouse, looking, needsDisplay) = (nil, nil, true) } }
    func focus() {
        window?.makeKeyAndOrderFront(nil)
        window?.makeFirstResponder(self)
    }
    private func inside(_ p: CGPoint) -> CGPoint { CGPoint(x: min(max(p.x, place.minX), place.maxX), y: min(max(p.y, place.minY), place.maxY)) }

    override func mouseDown(with event: NSEvent) {
        let p = inside(convert(event.locationInWindow, from: nil))
        finishTyping()
        focus()
        for other in Editor.all where other !== self { other.reset() }
        if chosen == nil { drag = .new(p); return }
        if let tool, chosen!.contains(p) {
            remember()
            if tool == .text {
                let mark = marks.last { $0.kind == .text && $0.hit(p) } ?? Mark(.text, CGPoint(x: p.x, y: p.y - (10 + width * 3.2) * 0.6), ink, width)
                return type(mark)
            }
            let mark = Mark(tool, p, ink, width)
            if tool == .number { mark.number = (marks.filter { $0.kind == .number }.map(\.number).max() ?? 0) + 1 }
            (active, drag) = (mark, .draw)
            needsDisplay = true
            return
        }
        if let picked, [.box, .oval, .arrow, .line, .hide].contains(picked.kind), let n = picked.points.firstIndex(where: { hypot($0.x - p.x, $0.y - p.y) < 9 }) {
            remember()
            drag = .end(n)
            return
        }
        if let mark = marks.last(where: { $0.hit(p) }) {
            if event.clickCount == 2, mark.kind == .text { remember(); return type(mark) }
            (picked, drag) = (mark, .mark(p, false))
            return
        }
        picked = nil
        guard !whole else { return }
        if event.clickCount == 2, chosen!.contains(p) { return finish("c") }
        if let edge = backing().firstIndex(where: { $0.insetBy(dx: -6, dy: -6).contains(p) }) { drag = .edge(edge) } else if chosen!.contains(p) { drag = .move(p) } else { drag = .new(p) }
        arrange()
    }
    override func mouseDragged(with event: NSEvent) {
        let p = inside(convert(event.locationInWindow, from: nil))
        let shift = event.modifierFlags.contains(.shift)
        let was = looking ?? p
        switch drag { case .new, .edge: looking = p; default: looking = nil }
        switch drag {
        case .new(var from):
            if holding {
                from = inside(CGPoint(x: from.x + p.x - was.x, y: from.y + p.y - was.y))
                drag = .new(from)
            }
            if chosen == nil, hypot(p.x - from.x, p.y - from.y) < 4 { return }
            var to = p
            if shift { let side = max(abs(p.x - from.x), abs(p.y - from.y)); to = inside(CGPoint(x: from.x + (p.x < from.x ? -side : side), y: from.y + (p.y < from.y ? -side : side))) }
            chosen = snap(CGRect(x: min(from.x, to.x), y: min(from.y, to.y), width: abs(to.x - from.x), height: abs(to.y - from.y)))
        case .move(let from):
            guard var box = chosen else { return }
            box.origin.x = min(max(place.minX, box.minX + p.x - from.x), place.maxX - box.width)
            box.origin.y = min(max(place.minY, box.minY + p.y - from.y), place.maxY - box.height)
            (drag, chosen) = (.move(p), snap(box))
        case .edge(let n):
            guard let box = chosen else { return }
            var (x0, y0, x1, y1) = (box.minX, box.minY, box.maxX, box.maxY)
            if [0, 6, 7].contains(n) { x0 = min(p.x, x1 - 4) }
            if [2, 3, 4].contains(n) { x1 = max(p.x, x0 + 4) }
            if [0, 1, 2].contains(n) { y0 = min(p.y, y1 - 4) }
            if [4, 5, 6].contains(n) { y1 = max(p.y, y0 + 4) }
            chosen = snap(CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0))
        case .draw:
            guard let active else { return }
            if active.kind == .pen || active.kind == .light {
                // 按着 ⇧ 是直线
                if shift { active.points = [active.points[0], active.points[0], p] } else { active.points.append(p) }
            } else if active.kind == .number { active.points = [p, p] } else { active.points[1] = straight(active, p, shift) }
        case .mark(let from, let moved):
            if !moved { remember() }
            picked?.move(p.x - from.x, p.y - from.y)
            drag = .mark(p, true)
        case .end(let n):
            picked?.points[n] = p
        case nil: return
        }
        needsDisplay = true
    }
    private func straight(_ mark: Mark, _ p: CGPoint, _ shift: Bool) -> CGPoint {
        guard shift else { return p }
        let a = mark.points[0]
        let (dx, dy) = (p.x - a.x, p.y - a.y)
        if mark.kind == .arrow || mark.kind == .line {
            let (angle, length) = ((atan2(dy, dx) / (.pi / 4)).rounded() * (.pi / 4), hypot(dx, dy))
            return CGPoint(x: a.x + cos(angle) * length, y: a.y + sin(angle) * length)
        }
        let side = max(abs(dx), abs(dy))
        return CGPoint(x: a.x + (dx < 0 ? -side : side), y: a.y + (dy < 0 ? -side : side))
    }
    /// 落在整像素上，边才不糊。
    private func snap(_ r: CGRect) -> CGRect {
        let f = { (v: CGFloat) in (v * self.scale).rounded() / self.scale }
        return CGRect(x: f(r.minX), y: f(r.minY), width: f(r.maxX) - f(r.minX), height: f(r.maxY) - f(r.minY))
    }
    override func mouseUp(with _: NSEvent) {
        let was = drag
        (drag, looking, holding) = (nil, nil, false)
        switch was {
        case .new:
            // 没有拖，就是要鼠标下面那个窗口；没有窗口就是整块屏幕
            if chosen == nil { chosen = (hover ?? place).intersection(place) }
        case .draw:
            if let active, !active.empty { marks.append(active) } else { past.removeLast() }
            active = nil
        default: break
        }
        arrange()
    }
    override func rightMouseDown(with _: NSEvent) { escape() }

    // MARK: 打字

    private var editing: Mark?
    private func type(_ mark: Mark) {
        editing = mark
        let box = NSTextView(frame: CGRect(x: mark.points[0].x, y: mark.points[0].y, width: max(40, bounds.maxX - mark.points[0].x - 10), height: mark.font.pointSize * 1.6))
        (box.font, box.textColor, box.insertionPointColor, box.drawsBackground, box.isRichText) = (mark.font, mark.color, mark.color, false, false)
        (box.textContainerInset, box.textContainer!.lineFragmentPadding, box.string, box.delegate, box.allowsUndo) = (.zero, 0, mark.text, self, true)
        box.isVerticallyResizable = true
        addSubview(box)
        window?.makeFirstResponder(box)
        typing = box
        needsDisplay = true
    }
    func textView(_: NSTextView, doCommandBy command: Selector) -> Bool {
        // 组字时这些键归输入法，走不到这里
        if command == #selector(cancelOperation(_:)) || command == #selector(insertNewline(_:)) && !(NSEvent.modifierFlags.contains(.shift)) {
            finishTyping()
            return true
        }
        return false
    }
    private func finishTyping() {
        guard let box = typing, let mark = editing else { return }
        (typing, editing) = (nil, nil)
        mark.text = box.string
        box.removeFromSuperview()
        marks.removeAll { $0 === mark }
        if mark.empty { if marks.count == past.last?.count { past.removeLast() } } else { marks.append(mark) }
        window?.makeFirstResponder(self)
        needsDisplay = true
    }

    // MARK: 键盘

    /// 存一份现在的样子，撤销时换回来。
    private func remember() {
        past.append(marks.map { one in
            let copy = Mark(one.kind, .zero, one.color, one.width)
            (copy.points, copy.text, copy.number) = (one.points, one.text, one.number)
            return copy
        })
        undone = []
    }
    private func undo(_ back: Bool) {
        let now = marks
        if back { guard let last = past.popLast() else { return }; undone.append(now); marks = last } else { guard let next = undone.popLast() else { return }; past.append(now); marks = next }
        picked = nil
        needsDisplay = true
    }
    func reset() {
        finishTyping()
        (chosen, marks, past, undone, tool, picked, mouse, looking) = (whole ? chosen : nil, [], [], [], nil, nil, nil, nil)
        arrange()
    }
    private func escape() {
        if tool != nil { tool = nil; needsDisplay = true; return }
        if picked != nil { picked = nil; return }
        Editor.cancel()
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard window?.isKeyWindow == true, event.modifierFlags.contains(.command) else { return false }
        if typing != nil { return super.performKeyEquivalent(with: event) }
        switch event.charactersIgnoringModifiers?.lowercased() {
        case "z": undo(!event.modifierFlags.contains(.shift))
        case "c":
            if chosen == nil, let shot, let looking { let (x, y) = pixel(looking); Editor.color(shot.hex(x, y)) } else { finish("c") }
        case "s": finish("s")
        case "a": if chosen == nil { chosen = place }
        default: return false
        }
        return true
    }
    override func keyDown(with event: NSEvent) {
        let step: CGFloat = (event.modifierFlags.contains(.shift) ? 10 : 1)
        switch event.keyCode {
        case 49: if case .new = drag { holding = true }
        case 53: escape()
        case 36, 76: chosen == nil ? (chosen = (hover ?? place).intersection(place)) : finish("c")
        case 51, 117:
            guard let picked else { return }
            remember()
            marks.removeAll { $0 === picked }
            self.picked = nil
        case 123: nudge(-step, 0)
        case 124: nudge(step, 0)
        case 125: nudge(0, step)
        case 126: nudge(0, -step)
        default:
            guard let key = event.charactersIgnoringModifiers?.lowercased(), !key.isEmpty else { return }
            if key == "a", chosen == nil { chosen = place } else { pressed(key) }
        }
    }
    override func keyUp(with event: NSEvent) { if event.keyCode == 49 { holding = false } }
    private func nudge(_ x: CGFloat, _ y: CGFloat) {
        if let picked { remember(); picked.move(x, y); needsDisplay = true } else if !whole, let box = chosen {
            let moved = box.offsetBy(dx: x / scale, dy: y / scale)
            if place.contains(moved) { chosen = moved }
        }
    }
    /// 工具条和键盘说的是同一种话：数字是标注，字母是去向，`ink3`、`width5` 是颜色粗细。
    private func pressed(_ key: String) {
        guard chosen != nil else { return }
        finishTyping()
        if let n = Int(key) {
            tool = n == 0 || tool?.rawValue == n ? nil : Kind(rawValue: n)
            picked = nil
        } else if key.hasPrefix("ink"), let n = Int(key.dropFirst(3)) {
            ink = inks[n]
            try? JSONSerialization.data(withJSONObject: [n, Int(width)]).write(to: Editor.penFile)
            if let picked { remember(); picked.color = ink }
        } else if key.hasPrefix("width"), let n = Int(key.dropFirst(5)) {
            width = CGFloat(n)
            if let picked { remember(); picked.width = width }
            if let at = inks.firstIndex(of: ink) { try? JSONSerialization.data(withJSONObject: [at, Int(width)]).write(to: Editor.penFile) }
        } else if key == "undo" { undo(true) } else if key == "close" { Editor.cancel() } else if Editor.allow.contains(key) { return finish(key) }
        bar?.show(tool, ink, width)
        needsDisplay = true
    }
    private func finish(_ key: String) {
        finishTyping()
        guard let chosen else { return }
        do {
            // 标注的坐标跟着图走
            let moved = marks
            moved.forEach { $0.move(-place.minX, -place.minY) }
            let made = try render(image, scale: scale, crop: chosen.offsetBy(dx: -place.minX, dy: -place.minY), marks: moved)
            let screen = window.map { flip($0.frame).origin } ?? .zero
            Editor.done(key, made, scale, chosen.offsetBy(dx: screen.x, dy: screen.y))
        } catch { give(up: explain(error)) }
    }
}

/// 框下面的工具条。上一排标注，下一排去向，按钮上写着按哪个键。
final class Bar: NSVisualEffectView {
    private var tools: [Int: NSButton] = [:]
    private var dots: [NSButton] = []
    private var widths: [Int: NSButton] = [:]
    private let send: (String) -> Void
    init(_ allow: Set<String>, whole: Bool, _ send: @escaping (String) -> Void) {
        self.send = send
        super.init(frame: .zero)
        (material, state, wantsLayer) = (.hudWindow, .active, true)
        layer?.cornerRadius = 12
        layer?.masksToBounds = true
        appearance = NSAppearance(named: .darkAqua)
        let first = Kind.allCases.map { kind in
            let made = button(kind.symbol, "\(kind.rawValue)", kind.name) { send("\(kind.rawValue)") }
            tools[kind.rawValue] = made
            return made
        }
        let colors = inks.enumerated().map { n, color in
            let made = button("circle.fill", "", say("颜色 \(n + 1)", "Color \(n + 1)")) { send("ink\(n)") }
            made.contentTintColor = color
            dots.append(made)
            return made
        }
        let sizes = [(2, "smallcircle.filled.circle", say("细", "Thin")), (3, "circle.circle", say("中", "Medium")), (6, "largecircle.fill.circle", say("粗", "Thick"))].map { n, symbol, name in
            let made = button(symbol, "", name) { send("width\(n)") }
            widths[n] = made
            return made
        }
        let second = goals.filter { allow.contains($0.key) && !(whole && $0.key == "w") }.map { goal in button(goal.symbol, goal.key.uppercased(), goal.name) { send(goal.key) } }
        let ends = [button("arrow.uturn.backward", "", say("撤销", "Undo")) { send("undo") }, button("xmark", "", say("关掉", "Close")) { send("close") }]
        let row = { (parts: [NSView]) -> NSStackView in
            let stack = NSStackView(views: parts)
            (stack.orientation, stack.spacing) = (.horizontal, 2)
            return stack
        }
        let gap = { () -> NSView in let v = NSView(); v.widthAnchor.constraint(equalToConstant: 8).isActive = true; return v }
        let stack = NSStackView(views: [row(first + [gap()] + ends), row(second + [gap()] + colors + [gap()] + sizes)])
        (stack.orientation, stack.alignment, stack.spacing) = (.vertical, .leading, 2)
        stack.edgeInsets = NSEdgeInsets(top: 6, left: 8, bottom: 6, right: 8)
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: topAnchor), stack.bottomAnchor.constraint(equalTo: bottomAnchor), stack.leadingAnchor.constraint(equalTo: leadingAnchor), stack.trailingAnchor.constraint(equalTo: trailingAnchor)])
    }
    required init?(coder: NSCoder) { nil }
    /// 点在工具条空白处，不要落到下面的图上。
    override func mouseDown(with _: NSEvent) {}
    override func resetCursorRects() { addCursorRect(bounds, cursor: .arrow) }

    func show(_ tool: Kind?, _ ink: NSColor, _ width: CGFloat) {
        for (n, button) in tools { mark(button, n == tool?.rawValue) }
        for (n, button) in dots.enumerated() { mark(button, inks[n] == ink) }
        for (n, button) in widths { mark(button, CGFloat(n) == width) }
    }
    private func mark(_ button: NSButton, _ on: Bool) {
        button.layer?.backgroundColor = on ? NSColor.white.withAlphaComponent(0.24).cgColor : nil
        button.setAccessibilityValue(on ? say("已选", "Selected") : "")
    }
    private func button(_ symbol: String, _ key: String, _ name: String, _ run: @escaping () -> Void) -> NSButton {
        let made = Push(run)
        made.image = NSImage(systemSymbolName: symbol, accessibilityDescription: name)?.withSymbolConfiguration(.init(pointSize: 14, weight: .regular))
        (made.isBordered, made.refusesFirstResponder, made.toolTip, made.contentTintColor, made.wantsLayer) = (false, true, key.isEmpty ? name : "\(name)  \(key)", .white, true)
        made.setAccessibilityLabel(name)
        made.layer?.cornerRadius = 6
        if key.isEmpty { made.imagePosition = .imageOnly } else {
            made.imagePosition = .imageAbove
            made.attributedTitle = NSAttributedString(string: key, attributes: [.font: NSFont.systemFont(ofSize: 9, weight: .medium), .foregroundColor: NSColor.white.withAlphaComponent(0.7)])
        }
        made.widthAnchor.constraint(equalToConstant: key.isEmpty ? 24 : 32).isActive = true
        made.heightAnchor.constraint(equalToConstant: 38).isActive = true
        return made
    }
}
final class Push: NSButton {
    private var run: () -> Void = {}
    convenience init(_ run: @escaping () -> Void) {
        self.init(title: "", target: nil, action: nil)
        self.run = run
        (target, action) = (self, #selector(go))
    }
    @objc private func go() { run() }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
}
/// 垫在下面的图，只交给显卡一次，拖动时不重画。
final class Backdrop: NSView {
    private let image: CGImage
    init(_ image: CGImage, _ frame: CGRect) { self.image = image; super.init(frame: frame); wantsLayer = true }
    required init?(coder: NSCoder) { nil }
    override var wantsUpdateLayer: Bool { true }
    override func updateLayer() {
        layer?.contentsGravity = .resize
        layer?.contents = image
    }
}
