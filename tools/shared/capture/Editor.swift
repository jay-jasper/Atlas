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
    Goal(key: "q", symbol: "bubble.left.and.text.bubble.right", name: say("拿它问 AI", "Ask AI about it")),
    Goal(key: "w", symbol: "arrow.up.and.down.text.horizontal", name: say("滚动截图", "Scrolling capture")),
]
let inks: [NSColor] = [.systemRed, .systemOrange, .systemYellow, .systemGreen, .systemBlue, .black, .white]

final class Editor: NSView, NSTextViewDelegate {
    static var all: [Editor] = []
    static var allow: Set<String> = ["c", "s"]
    /// 做完：去向、成品、一点几个像素、在屏幕上的位置（左上角起），还能再改的标注。
    static var done: (String, CGImage, CGFloat, CGRect, Layers?) -> Void = { _, _, _, _, _ in }
    /// 单独的命令先定好的去向：框完直接去，不出工具条。
    static var preset: Goal?
    static var cancel: () -> Void = { exit(0) }
    /// 还没框的时候按了 ⌘C，要的是鼠标下面的颜色。
    static var color: (String) -> Void = { _ in exit(0) }
    /// 点窗口就单独拍那个窗口，不带挡住它的。不是这样也能按 O 切换。
    static var single = false
    /// 单独拍一个窗口，拿不到是空的。
    static var grab: (CGWindowID, @escaping (CGImage?) -> Void) -> Void = { $1(nil) }
    /// 以前框过的地方，新的在前，整个桌面的坐标，左上角起。
    static var regions: [CGRect] = []
    private static var turn = -1
    private static let penFile = dataFolder.appendingPathComponent("pen.json")
    /// 上次用的颜色和粗细。
    private static func pen() -> (NSColor, CGFloat) {
        guard let data = try? Data(contentsOf: penFile), let last = try? JSONSerialization.jsonObject(with: data) as? [Int], last.count == 2, inks.indices.contains(last[0]), (1...20).contains(last[1]) else { return (.systemRed, 3) }
        return (inks[last[0]], CGFloat(last[1]))
    }

    let image: CGImage
    /// 屏幕的像素，放大镜用。改已有的图片时没有。
    let shot: Shot?
    /// 图画在哪，一点几个像素。截屏时就是整块屏幕。
    let place: CGRect
    let scale: CGFloat
    /// 能吸附的窗口，前面的在前。`box` 可能有一截在屏幕外。
    var snaps: [(box: CGRect, id: CGWindowID)] = []
    /// 这块屏幕的左上角在整个桌面的哪里。
    var origin = CGPoint.zero
    let whole: Bool
    /// 点中的窗口；单独拍到了就有图。框一动就不算了。
    private var under: (box: CGRect, id: CGWindowID)?
    private(set) var alone: CGImage?
    /// 正在单独拍；这时按了去向就等拍到再走，免得把挡在上面的东西发出去。
    private var (waiting, after): (Bool, String?) = (false, nil)
    private var ratio: CGFloat?
    private var sizes: Sizes?
    var chosen: CGRect? { didSet { arrange() } }
    var marks: [Mark] = []
    private var undone: [[Mark]] = []
    private var past: [[Mark]] = []
    private var tool: Kind? { didSet { bar?.show(tool, ink, width); note(tool == .mosaic ? say("马赛克只挡一眼，有办法还原。文字、号码要用实心的“遮住”，按 9", "A mosaic can be undone. For text and numbers use Cover up, press 9") : tool == .hide ? say("存好以后揭不开，被它压住的标注也不能再挪", "Permanent once saved, along with any marks underneath") : nil); window?.invalidateCursorRects(for: self) } }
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
    private var hover: (box: CGRect, id: CGWindowID)? { mouse.flatMap { p in snaps.first { $0.box.contains(p) } } }
    private var ground: Ground { alone.flatMap { image in under.map { Ground(image: image, place: $0.box) } } ?? Ground(image: image, place: place) }
    override func draw(_: NSRect) {
        let light = chosen ?? hover.map { $0.box.intersection(place) }
        let shade = NSBezierPath(rect: bounds)
        if let light, alone == nil { shade.append(NSBezierPath(rect: light)) }
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(whole ? 0 : 0.38).setFill()
        shade.fill()
        defer { magnify() }
        guard let light else { return }
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect: light).addClip()
        if alone != nil {
            // 窗口外面是透明的，后面的画面压暗，看得出不在图里
            NSImage(cgImage: ground.image, size: ground.place.size).draw(in: ground.place, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
        drawMarks((marks + (active.map { [$0] } ?? [])).filter { $0 !== editing }, on: ground)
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
        if sizes?.isHidden != false, active == nil || chosen == nil { size(light) }
    }
    private func pixel(_ p: CGPoint) -> (Int, Int) { (Int((p.x - place.minX) * scale), Int((p.y - place.minY) * scale)) }
    private func magnify() {
        guard let shot, let p = looking else { return }
        let (x, y) = pixel(p)
        // 放在鼠标右下，靠边就换到另一侧，不挡住要看的地方
        let far: CGFloat = 94
        let center = CGPoint(x: p.x + far + 70 > bounds.maxX ? p.x - far : p.x + far, y: p.y + far + 104 > bounds.maxY ? p.y - far : p.y + far)
        let box = lens(shot, x, y, center: center)
        if let goal = Editor.preset { label(goal.name, near: CGPoint(x: box.midX - 62, y: box.maxY - 10)); return }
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
        guard let chosen, !isDragging else { bar?.isHidden = true; sizes?.isHidden = true; return }
        if bar == nil {
            let made = Bar(Editor.allow, whole: whole) { [weak self] in self?.pressed($0) }
            bar = made
            addSubview(made)
            made.show(tool, ink, width)
        }
        guard let bar else { return }
        bar.isHidden = false
        bar.show(only: under == nil ? nil : alone != nil)
        if !whole, sizes == nil {
            let made = Sizes { [weak self] in self?.resize($0) } lock: { [weak self] in self?.lock($0) } done: { [weak self] in self?.focus() }
            sizes = made
            addSubview(made)
        }
        sizes?.isHidden = whole || alone != nil
        sizes?.show(CGSize(width: (chosen.width * scale).rounded(), height: (chosen.height * scale).rounded()), ratio)
        let spots = barPlaces(chosen, in: bounds, bar: bar.fittingSize, sizes: sizes?.isHidden == false ? sizes!.fittingSize : .zero)
        bar.frame = spots.bar
        sizes?.frame = spots.sizes
    }
    /// 工具条里的一句话。
    private func note(_ text: String?) {
        guard let bar else { return }
        bar.note(text)
        arrange()
    }
    private var isDragging: Bool {
        switch drag { case .new, .move, .edge: true; default: false }
    }

    // MARK: 鼠标

    override func mouseMoved(with event: NSEvent) { if chosen == nil { let p = convert(event.locationInWindow, from: nil); (mouse, looking, needsDisplay) = (p, inside(p), true) } }
    override func mouseEntered(with _: NSEvent) { if chosen == nil, Editor.all.allSatisfy({ $0.chosen == nil }) { focus() } }
    override func mouseExited(with _: NSEvent) { if drag == nil { (mouse, looking, needsDisplay) = (nil, nil, true) } }
    /// 还没放出来的窗口不去抢焦点，自检里就是这样。
    func focus() {
        guard let window, window.isVisible else { return }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(self)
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
            if tool == .number { mark.number = nextNumber }
            (active, drag) = (mark, .draw)
            needsDisplay = true
            return
        }
        if let picked, [.box, .oval, .arrow, .line, .hide, .mosaic, .spot].contains(picked.kind), let n = picked.points.firstIndex(where: { hypot($0.x - p.x, $0.y - p.y) < 9 }) {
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
            leave()
            if let ratio = shift ? 1 : ratio { chosen = snap(locked(from, p, ratio, in: place)) } else { chosen = snap(CGRect(x: min(from.x, p.x), y: min(from.y, p.y), width: abs(p.x - from.x), height: abs(p.y - from.y))) }
        case .move(let from):
            leave()
            guard var box = chosen else { return }
            box.origin.x = min(max(place.minX, box.minX + p.x - from.x), place.maxX - box.width)
            box.origin.y = min(max(place.minY, box.minY + p.y - from.y), place.maxY - box.height)
            (drag, chosen) = (.move(p), snap(box))
        case .edge(let n):
            leave()
            guard let box = chosen else { return }
            if let ratio = shift ? 1 : ratio {
                // 不动的那个角，和往哪边长
                let (left, up) = ([0, 6, 7].contains(n), [0, 1, 2].contains(n))
                let still = CGPoint(x: left ? box.maxX : box.minX, y: up ? box.maxY : box.minY)
                chosen = snap(locked(still, CGPoint(x: left ? min(p.x, still.x) : max(p.x, still.x), y: up ? min(p.y, still.y) : max(p.y, still.y)), ratio, in: place, wide: [3, 7].contains(n) ? true : [1, 5].contains(n) ? false : nil, way: CGPoint(x: left ? -1 : 1, y: up ? -1 : 1)))
                return
            }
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
            if !moved {
                remember()
                // 按着 ⌥ 是复制一个，原来的留在那里
                if event.modifierFlags.contains(.option), let one = picked?.copy() {
                    if one.kind == .number { one.number = nextNumber }
                    marks.append(one)
                    picked = one
                }
            }
            picked?.move(p.x - from.x, p.y - from.y)
            drag = .mark(p, true)
        case .end(let n):
            picked?.points[n] = p
        case nil: return
        }
        needsDisplay = true
    }
    private var nextNumber: Int { (marks.filter { $0.kind == .number }.map(\.number).max() ?? 0) + 1 }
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
            if chosen == nil { take(hover) }
            go()
        case .draw:
            if let active, !active.empty { marks.append(active) } else { past.removeLast() }
            active = nil
        default: break
        }
        arrange()
    }
    override func rightMouseDown(with _: NSEvent) { escape() }

    // MARK: 选区

    /// 框一动，就不再是那一个窗口了。
    private func leave() {
        if alone != nil { chosen = chosen?.intersection(place) }
        (under, alone, waiting, after) = (nil, nil, false, nil)
    }
    /// 选中一个窗口；没有就是整块屏幕。
    private func take(_ window: (box: CGRect, id: CGWindowID)?) {
        leave()
        under = window
        chosen = (window?.box ?? place).intersection(place)
        if window != nil, Editor.single { single() }
    }
    /// 在“照屏幕上的样子”和“只有这个窗口”之间换。
    private func single() {
        guard let under else { return }
        if alone != nil { alone = nil; chosen = under.box.intersection(place); return }
        waiting = true
        Editor.grab(under.id) { [weak self] image in
            guard let self, self.waiting, self.under?.id == under.id else { return }
            let next = self.after
            (self.waiting, self.after) = (false, nil)
            guard let image else { return self.note(say("单独拍不到这个窗口，先照屏幕上的样子截", "Couldn’t capture this window by itself, so it’s shown as on screen")) }
            self.alone = image
            self.chosen = under.box
            if let next { self.finish(next) }
        }
    }
    /// 换到以前框过的地方，`by` 是往前还是往回。
    func recall(_ by: Int) {
        guard !whole, !Editor.regions.isEmpty else { return }
        finishTyping()
        Editor.turn = Editor.turn < 0 ? (by > 0 ? 0 : Editor.regions.count - 1) : (Editor.turn + by + Editor.regions.count) % Editor.regions.count
        let next = Editor.regions[Editor.turn]
        guard let one = (Editor.all.isEmpty ? [self] : Editor.all).first(where: { CGRect(origin: $0.origin, size: $0.bounds.size).contains(CGPoint(x: next.midX, y: next.midY)) }) else { return }
        for other in Editor.all where other !== one { other.reset() }
        one.leave()
        one.looking = nil
        one.chosen = one.snap(next.offsetBy(dx: -one.origin.x, dy: -one.origin.y).intersection(one.place))
        one.focus()
        one.go()
    }
    /// 去向早就定好的，框完就走。太小的是手滑，接着框。
    private func go() {
        guard let goal = Editor.preset, let box = chosen else { return }
        let least: CGFloat = goal.key == "w" ? 60 : 8
        if min(box.width, box.height) < least { reset() } else { finish(goal.key) }
    }
    /// 输入的宽高，像素。放不下就往回挪，再放不下就缩。
    func resize(_ to: CGSize) {
        leave()
        guard let box = chosen else { return }
        var (w, h) = (min(max(to.width / scale, 4), place.width), min(max(to.height / scale, 4), place.height))
        if let ratio { if to.width.rounded() != (box.width * scale).rounded() { h = w / ratio } else { w = h * ratio }; let fit = min(1, place.width / w, place.height / h); (w, h) = (w * fit, h * fit) }
        chosen = snap(CGRect(x: min(box.minX, place.maxX - w), y: min(box.minY, place.maxY - h), width: w, height: h))
    }
    func lock(_ to: CGFloat?) {
        ratio = to
        leave()
        guard let to, let box = chosen else { return arrange() }
        chosen = snap(locked(box.origin, CGPoint(x: box.maxX, y: box.maxY), to, in: place, wide: true))
    }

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
        past.append(marks.map { $0.copy() })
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
        leave()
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
        if typing != nil || window?.firstResponder is NSText { return super.performKeyEquivalent(with: event) }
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
        case 36, 76:
            if chosen == nil { take(hover) } else if Editor.preset == nil { finish("c") }
            go()
        case 48: if chosen != nil { sizes?.begin() }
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
            if key == "a", chosen == nil { chosen = place; go() } else if key == "r" { recall(event.modifierFlags.contains(.shift) ? -1 : 1) } else { pressed(key) }
        }
    }
    override func keyUp(with event: NSEvent) { if event.keyCode == 49 { holding = false } }
    private func nudge(_ x: CGFloat, _ y: CGFloat) {
        if let picked { remember(); picked.move(x, y); needsDisplay = true } else if !whole, let box = chosen {
            let moved = box.offsetBy(dx: x / scale, dy: y / scale)
            if place.contains(moved) { leave(); chosen = moved }
        }
    }
    /// 工具条和键盘说的是同一种话：数字、M、F 是标注，别的字母是去向，`ink3`、`width5` 是颜色粗细。
    func pressed(_ key: String) {
        guard chosen != nil else { return }
        finishTyping()
        if window?.firstResponder is NSText { window?.makeFirstResponder(self) }
        if key == "0" || Kind.allCases.contains(where: { $0.key == key }) {
            let next = Kind.allCases.first { $0.key == key }
            tool = tool == next ? nil : next
            picked = nil
        } else if key.hasPrefix("ink"), let n = Int(key.dropFirst(3)) {
            ink = inks[n]
            try? JSONSerialization.data(withJSONObject: [n, Int(width)]).write(to: Editor.penFile)
            if let picked { remember(); picked.color = ink }
        } else if key == "o" { return single()
        } else if let n = key == "[" ? Int(width) - 1 : key == "]" ? Int(width) + 1 : key.hasPrefix("width") ? Int(key.dropFirst(5)) : nil {
            width = CGFloat(min(max(n, 1), 20))
            if let picked { remember(); picked.width = width }
            if let at = inks.firstIndex(of: ink) { try? JSONSerialization.data(withJSONObject: [at, Int(width)]).write(to: Editor.penFile) }
        } else if key == "undo" { undo(true) } else if key == "close" { Editor.cancel() } else if Editor.allow.contains(key) { return finish(key) }
        bar?.show(tool, ink, width)
        needsDisplay = true
    }
    private func finish(_ key: String) {
        finishTyping()
        guard let chosen else { return }
        if key == "w", min(chosen.width, chosen.height) < 60 { return note(say("滚动截图要框大一点", "Select a larger area for a scrolling capture")) }
        if waiting { after = key; return }
        do {
            // 标注的坐标跟着图走
            let ground = ground
            let moved = marks.map { $0.copy() }
            moved.forEach { $0.move(-ground.place.minX, -ground.place.minY) }
            let dots = CGFloat(ground.image.width) / ground.place.width
            let crop = alone == nil ? chosen.offsetBy(dx: -place.minX, dy: -place.minY) : CGRect(origin: .zero, size: ground.place.size)
            let made = try render(ground.image, scale: dots, crop: crop, marks: moved)
            let (baked, loose) = settled(moved, in: crop)
            let layers = loose.isEmpty ? nil : Layers(base: try render(ground.image, scale: dots, crop: crop, marks: baked), marks: loose, scale: dots, corner: crop.origin)
            Editor.done(key, made, alone == nil ? scale : dots, chosen.offsetBy(dx: origin.x, dy: origin.y), layers)
        } catch { give(up: explain(error)) }
    }
}

/// 从不动的一点拉到 `to`，按比例，不出 `place`。`wide` 是只看宽或只看高，`way` 是往哪边长，不写就看拉到了哪边。
func locked(_ still: CGPoint, _ to: CGPoint, _ ratio: CGFloat, in place: CGRect, wide: Bool? = nil, way: CGPoint? = nil) -> CGRect {
    let (dx, dy) = (abs(to.x - still.x), abs(to.y - still.y))
    let way = way ?? CGPoint(x: to.x < still.x ? -1 : 1, y: to.y < still.y ? -1 : 1)
    let room = CGSize(width: way.x < 0 ? still.x - place.minX : place.maxX - still.x, height: way.y < 0 ? still.y - place.minY : place.maxY - still.y)
    let w = min(max(wide == nil ? max(dx, dy * ratio) : wide! ? dx : dy * ratio, 4), room.width, room.height * ratio)
    return CGRect(x: way.x < 0 ? still.x - w : still.x, y: way.y < 0 ? still.y - w / ratio : still.y, width: w, height: w / ratio)
}
/// 工具条放框下面，放不下就放上面，再放不下就放里面；尺寸条放框上面，碰到就让开。
func barPlaces(_ box: CGRect, in all: CGRect, bar: CGSize, sizes: CGSize) -> (bar: CGRect, sizes: CGRect) {
    let across = { (x: CGFloat, width: CGFloat) in max(8, min(x, all.maxX - width - 8)) }
    var y = box.maxY + 10
    if y + bar.height > all.maxY - 6 { y = box.minY - bar.height - 10 }
    if y < 6 { y = min(box.maxY, all.maxY) - bar.height - 12 }
    let first = CGRect(x: across(box.maxX - bar.width, bar.width), y: y, width: bar.width, height: bar.height)
    guard sizes != .zero else { return (first, .zero) }
    let tries = [box.minY - sizes.height - 8, first.minY - sizes.height - 6, box.minY + 8, first.maxY + 6].map { CGRect(x: across(box.minX, sizes.width), y: $0, width: sizes.width, height: sizes.height) }
    return (first, tries.first { $0.minY >= 6 && $0.maxY <= all.maxY - 6 && !$0.intersects(first) } ?? tries[2])
}

/// 框上面的尺寸条：输入宽高，锁比例。点了才有光标，按 Tab 也行。
final class Sizes: NSVisualEffectView, NSTextFieldDelegate {
    private let (across, down) = (NSTextField(), NSTextField())
    private var ways: [(CGFloat?, NSButton)] = []
    private var (now, ratio): (CGSize, CGFloat?) = (.zero, nil)
    private let (set, done): ((CGSize) -> Void, () -> Void)
    init(_ set: @escaping (CGSize) -> Void, lock: @escaping (CGFloat?) -> Void, done: @escaping () -> Void) {
        (self.set, self.done) = (set, done)
        super.init(frame: .zero)
        glass()
        for (field, name) in [(across, say("宽，像素", "Width in pixels")), (down, say("高，像素", "Height in pixels"))] {
            (field.isBordered, field.focusRingType, field.alignment, field.textColor, field.delegate) = (false, .none, .center, .white, self)
            (field.drawsBackground, field.backgroundColor, field.font) = (true, NSColor.white.withAlphaComponent(0.12), .monospacedDigitSystemFont(ofSize: 12, weight: .medium))
            (field.wantsLayer, field.toolTip) = (true, name + "  ⇥")
            field.layer?.cornerRadius = 5
            field.setAccessibilityLabel(name)
            field.widthAnchor.constraint(equalToConstant: 50).isActive = true
        }
        (across.nextKeyView, down.nextKeyView) = (down, across)
        let by = NSTextField(labelWithString: "×")
        by.textColor = NSColor.white.withAlphaComponent(0.7)
        let kinds: [(CGFloat?, String)] = [(nil, say("自由", "Free")), (1, "1:1"), (4 / 3, "4:3"), (3 / 2, "3:2"), (16 / 9, "16:9"), (9 / 16, "9:16")]
        ways = kinds.map { ratio, name -> (CGFloat?, NSButton) in
            let made = Push { lock(ratio) }
            (made.isBordered, made.refusesFirstResponder, made.wantsLayer) = (false, true, true)
            made.attributedTitle = NSAttributedString(string: name, attributes: [.font: NSFont.systemFont(ofSize: 11, weight: .medium), .foregroundColor: NSColor.white])
            made.setAccessibilityLabel(ratio == nil ? say("不锁比例", "Any proportions") : say("比例 \(name)", "Ratio \(name)"))
            made.layer?.cornerRadius = 5
            made.widthAnchor.constraint(equalToConstant: made.attributedTitle.size().width + 12).isActive = true
            made.heightAnchor.constraint(equalToConstant: 22).isActive = true
            return (ratio, made)
        }
        let stack = NSStackView(views: [across, by, down] + ways.map(\.1))
        (stack.orientation, stack.spacing, stack.edgeInsets) = (.horizontal, 3, NSEdgeInsets(top: 4, left: 6, bottom: 4, right: 6))
        stack.setCustomSpacing(9, after: down)
        fill(stack)
    }
    required init?(coder: NSCoder) { nil }
    override func mouseDown(with _: NSEvent) {}
    override func resetCursorRects() { addCursorRect(bounds, cursor: .arrow) }
    func show(_ size: CGSize, _ ratio: CGFloat?) {
        (now, self.ratio) = (size, ratio)
        if across.currentEditor() == nil { across.stringValue = "\(Int(size.width))" }
        if down.currentEditor() == nil { down.stringValue = "\(Int(size.height))" }
        for (one, button) in ways {
            button.layer?.backgroundColor = one == ratio ? NSColor.white.withAlphaComponent(0.24).cgColor : nil
            button.setAccessibilityValue(one == ratio ? say("已选", "Selected") : "")
        }
    }
    func begin() { window?.makeFirstResponder(across) }
    func controlTextDidEndEditing(_: Notification) { show(now, ratio) }
    func control(_: NSControl, textView _: NSTextView, doCommandBy command: Selector) -> Bool {
        guard [#selector(insertNewline(_:)), #selector(cancelOperation(_:))].contains(command) else { return false }
        let typed = [across, down].map { Double($0.stringValue.trimmingCharacters(in: .whitespaces)) }
        done()
        if command == #selector(insertNewline(_:)), let w = typed[0], let h = typed[1], w.isFinite, h.isFinite, w > 0, h > 0 { set(CGSize(width: w, height: h)) } else { show(now, ratio) }
        return true
    }
}
extension NSVisualEffectView {
    fileprivate func glass() {
        (material, state, wantsLayer, appearance) = (.hudWindow, .active, true, NSAppearance(named: .darkAqua))
        layer?.cornerRadius = 12
        layer?.masksToBounds = true
    }
    fileprivate func fill(_ stack: NSView) {
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: topAnchor), stack.bottomAnchor.constraint(equalTo: bottomAnchor), stack.leadingAnchor.constraint(equalTo: leadingAnchor), stack.trailingAnchor.constraint(equalTo: trailingAnchor)])
    }
}

/// 框下面的工具条。上一排标注，下一排去向，按钮上写着按哪个键。
final class Bar: NSVisualEffectView {
    private var tools: [Int: NSButton] = [:]
    private var dots: [NSButton] = []
    private var widths: [Int: NSButton] = [:]
    private let send: (String) -> Void
    private let (thick, words) = (NSTextField(labelWithString: ""), NSTextField(wrappingLabelWithString: ""))
    private var only: NSButton?
    init(_ allow: Set<String>, whole: Bool, _ send: @escaping (String) -> Void) {
        self.send = send
        super.init(frame: .zero)
        glass()
        let first = Kind.allCases.map { kind in
            let made = tile(kind.symbol, kind.key.uppercased(), kind.name) { send(kind.key) }
            tools[kind.rawValue] = made
            return made
        }
        let colors = inks.enumerated().map { n, color in
            let made = tile("circle.fill", "", say("颜色 \(n + 1)", "Color \(n + 1)")) { send("ink\(n)") }
            made.contentTintColor = color
            dots.append(made)
            return made
        }
        let sizes = [(2, "smallcircle.filled.circle", say("细", "Thin")), (3, "circle.circle", say("中", "Medium")), (6, "largecircle.fill.circle", say("粗", "Thick"))].map { n, symbol, name in
            let made = tile(symbol, "", name) { send("width\(n)") }
            widths[n] = made
            return made
        }
        let second = goals.filter { allow.contains($0.key) && !(whole && $0.key == "w") }.map { goal in tile(goal.symbol, goal.key.uppercased(), goal.name) { send(goal.key) } }
        let ends = [tile("arrow.uturn.backward", "", say("撤销", "Undo")) { send("undo") }, tile("xmark", "", say("关掉", "Close")) { send("close") }]
        let single = tile("macwindow", "O", say("只拍这个窗口，不带挡住它的", "This window only, without what covers it")) { send("o") }
        (only, single.isHidden) = (single, true)
        (thick.font, thick.textColor, thick.alignment, thick.toolTip) = (.monospacedDigitSystemFont(ofSize: 11, weight: .medium), NSColor.white.withAlphaComponent(0.8), .center, say("粗细  [ ]", "Thickness  [ ]"))
        thick.widthAnchor.constraint(equalToConstant: 20).isActive = true
        (words.font, words.textColor, words.isHidden) = (.systemFont(ofSize: 12), .white, true)
        let row = { (parts: [NSView]) -> NSStackView in
            let stack = NSStackView(views: parts)
            (stack.orientation, stack.spacing) = (.horizontal, 2)
            return stack
        }
        let gap = { () -> NSView in let v = NSView(); v.widthAnchor.constraint(equalToConstant: 8).isActive = true; return v }
        let stack = NSStackView(views: [row(first + [gap()] + ends), row([single] + second + [gap()] + colors + [gap()] + sizes + [thick]), words])
        (stack.orientation, stack.alignment, stack.spacing) = (.vertical, .leading, 2)
        stack.edgeInsets = NSEdgeInsets(top: 6, left: 8, bottom: 6, right: 8)
        fill(stack)
        words.widthAnchor.constraint(lessThanOrEqualTo: stack.widthAnchor, constant: -16).isActive = true
    }
    required init?(coder: NSCoder) { nil }
    /// 点在工具条空白处，不要落到下面的图上。
    override func mouseDown(with _: NSEvent) {}
    override func resetCursorRects() { addCursorRect(bounds, cursor: .arrow) }

    func note(_ text: String?) { (words.stringValue, words.isHidden) = (text ?? "", text == nil) }
    /// 点中的是一个窗口才有这个按钮，`on` 是正单独拍着它。
    func show(only on: Bool?) {
        guard let only else { return }
        only.isHidden = on == nil
        mark(only, on == true)
    }
    func show(_ tool: Kind?, _ ink: NSColor, _ width: CGFloat) {
        for (n, button) in tools { mark(button, n == tool?.rawValue) }
        for (n, button) in dots.enumerated() { mark(button, inks[n] == ink) }
        thick.stringValue = "\(Int(width))"
        for (n, button) in widths { mark(button, CGFloat(n) == width) }
    }
    private func mark(_ button: NSButton, _ on: Bool) {
        button.layer?.backgroundColor = on ? NSColor.white.withAlphaComponent(0.24).cgColor : nil
        button.setAccessibilityValue(on ? say("已选", "Selected") : "")
    }
}
/// 图标在上、键在下的一个小按钮。工具条和角上的卡片都用。
func tile(_ symbol: String, _ key: String, _ name: String, _ run: @escaping () -> Void) -> NSButton {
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
