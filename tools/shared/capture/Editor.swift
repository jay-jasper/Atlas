// 框一块、就地标注、按一个字母决定去向。截图用它，改已有的图片也用它。
import AppKit

/// 完成后做什么。字母就是按键。
struct Goal {
    let key: String, symbol: String, name: String
}
let goals: [Goal] = [
    Goal(key: "c", symbol: "doc.on.doc", name: say("复制", "Copy")),
    Goal(key: "s", symbol: "square.and.arrow.down", name: say("保存", "Save")),
    Goal(key: "e", symbol: "folder.badge.plus", name: say("另存为…", "Save as…")),
    Goal(key: "p", symbol: "pin", name: say("贴在屏幕上", "Pin to screen")),
    Goal(key: "t", symbol: "text.viewfinder", name: say("识别文字", "Read text")),
    Goal(key: "l", symbol: "character.bubble", name: say("翻译", "Translate")),
    Goal(key: "x", symbol: "eye.slash", name: say("自动打码", "Redact")),
    Goal(key: "b", symbol: "macwindow.on.rectangle", name: say("在窗口中编辑、添加背景", "Edit in a window, add a background")),
    Goal(key: "u", symbol: "icloud.and.arrow.up", name: say("上传", "Upload")),
    Goal(key: "q", symbol: "bubble.left.and.text.bubble.right", name: say("询问 AI", "Ask AI")),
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
    /// 画了东西却没选去处就关掉：交出来存成草稿，不能丢。没人接就直接关。
    static var draft: ((CGImage, CGFloat, CGRect, Layers?) -> Void)?
    /// 框完松手就复制；松手时按着 ⌥ 才停下来标注。
    static var quick = false
    /// 放大镜下面说一句能按什么，见过几次就不再给。
    static var hint = ""
    /// 这个窗口被别的窗口压着，点它时自动单独拍。
    static var covered: Set<CGWindowID> = []
    /// 还没框的时候按了 ⌘C，要的是鼠标下面的颜色。
    static var color: (String) -> Void = { _ in exit(0) }
    /// 点窗口就单独拍那个窗口，不带挡住它的。不是这样也能按 O 切换。
    static var single = false
    /// 单独拍一个窗口，拿不到是空的。
    static var grab: (CGWindowID, @escaping (CGImage?) -> Void) -> Void = { $1(nil) }
    /// 这一点上的界面元素，里面的在前，整个桌面的坐标。没有辅助功能权限就是空的。另一头很慢也不能让这边等。
    static var parts: ((CGPoint, CGWindowID, @escaping ([CGRect]) -> Void) -> Void)?
    /// 以前框过的地方，新的在前，整个桌面的坐标，左上角起。
    static var regions: [CGRect] = []
    /// 还没框的时候能先挑别的做法：延时、录屏，还有先定好去处。单独的命令和借去用的没有。
    static var modes = false
    static var later: () -> Void = {}
    /// 录屏工具装了才有。
    static var record: (() -> Void)?
    private static var turn = -1
    private static let penFile = dataFolder.appendingPathComponent("pens.json")
    private static var pens = (try? Data(contentsOf: penFile)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: [Int]] } ?? [:]
    /// 这样工具上次用的颜色和粗细，各记各的。
    private static func pen(_ kind: Kind?) -> (NSColor, CGFloat) {
        let first = kind == .light ? [2, 6] : kind == .hide ? [5, 3] : [0, 3]
        let last = kind.flatMap { pens[$0.key] } ?? first
        guard last.count >= 2, inks.indices.contains(last[0]), (1...20).contains(last[1]) else { return (inks[first[0]], CGFloat(first[1])) }
        return (inks[last[0]], CGFloat(last[1]))
    }
    static var plate: Bool { (pens[Kind.text.key]?.count ?? 0) > 2 }
    private func keepPen() {
        guard let kind = tool ?? picked?.kind, let at = inks.firstIndex(of: ink) else { return }
        Editor.pens[kind.key] = [at, Int(width)] + (kind == .text && plate ? [1] : [])
        try? JSONSerialization.data(withJSONObject: Editor.pens).write(to: Editor.penFile)
    }

    let image: CGImage
    /// 屏幕的像素，放大镜用。改已有的图片时没有。
    let shot: Shot?
    /// 图画在哪，一点几个像素。截屏时就是整块屏幕；改已有的图时能滚、能放大。
    private(set) var place: CGRect
    private(set) var scale: CGFloat
    /// 图挪了、放大了，垫在下面的那张跟着走。
    var moved: (CGRect) -> Void = { _ in }
    /// 放在编辑窗口里：工具条停在上面不跟着框走，图随窗口大小重新摆。
    var docked = false { didSet { refit() } }
    /// 框或者标注变了。
    var touched: () -> Void = {}
    /// 外面垫着背景，不用再压暗裁掉的。
    var dressed = false { didSet { if dressed != oldValue { needsDisplay = true } } }
    /// 垫上背景以后是图的几倍大，留出地方。
    var spread = CGSize(width: 1, height: 1) { didSet { if spread != oldValue { refit() } } }
    private var top: CGFloat?
    /// 用户自己放大过，就不替他改大小。
    private var zoomed = false
    /// 正在拉边裁。
    var cutting: Bool { isDragging }
    override func setFrameSize(_ size: NSSize) {
        super.setFrameSize(size)
        if docked { refit() }
    }
    private func refit() {
        guard docked, bounds.width > 100, bounds.height > 160, drag == nil else { return }
        // 原来就在最上面的，留着看最上面
        let first = top.map { abs(place.minY - $0) < 1 } ?? true
        defer { if first { pan(0, place.height); top = place.minY } }
        if zoomed { pan(0, 0) } else {
            let (w, h) = (CGFloat(image.width) * spread.width, CGFloat(image.height) * spread.height)
            let across = max(scaleFirst, w / (bounds.width - 80)), all = max(across, h / (bounds.height - 104))
            zoom(to: all > across * 1.6 ? across : all, at: CGPoint(x: bounds.midX, y: 0))
        }
        arrange()
    }
    /// 图里和这一块写着同样的字的地方，都按图的像素。没人接就没有这个按钮。
    static var twins: ((CGImage, CGRect) throws -> [CGRect])?
    /// 找到了、还没遮的，先画出来给用户看。点一下去掉一处。
    private(set) var twins: [CGRect] = [] { didSet { needsDisplay = true } }
    /// 第一下是找，第二下才遮。
    private func echo() {
        guard Editor.twins != nil, let one = covering else { return }
        if !twins.isEmpty {
            remember()
            for box in twins {
                let made = one.copy()
                made.points = [box.origin, CGPoint(x: box.maxX, y: box.maxY)]
                marks.append(made)
            }
            (twins, tool, picked) = ([], nil, nil)
            return note(nil)
        }
        do {
            let ground = ground, dots = CGFloat(ground.image.width) / ground.place.width
            let box = one.rect.offsetBy(dx: -ground.place.minX, dy: -ground.place.minY)
            let found = try Editor.twins?(ground.image, CGRect(x: box.minX * dots, y: box.minY * dots, width: box.width * dots, height: box.height * dots)) ?? []
            twins = found.map { CGRect(x: $0.minX / dots + ground.place.minX, y: $0.minY / dots + ground.place.minY, width: $0.width / dots, height: $0.height / dots) }
                .filter { box in chosen?.intersects(box) == true && !marks.contains { $0.kind == one.kind && $0.rect.insetBy(dx: -2, dy: -2).contains(box) } }
            note(twins.isEmpty ? say("未识别到其他相同的文字，分享前请自行检查", "No other matching text found. Check it yourself before you share") : say("还有 \(twins.count) 处，可能有遗漏，请检查。回车遮盖，点击可排除一处，Esc 取消", "\(twins.count) more. Some may be missed, so check. Return covers them, click one to skip it, Esc to cancel"))
        } catch { note(explain(error)) }
    }
    /// 选中的，或者刚画的那块遮挡。
    private var covering: Mark? { (picked ?? (tool == nil ? nil : marks.last { $0.kind == tool })).flatMap { [.hide, .mosaic].contains($0.kind) ? $0 : nil } }
    /// 编号旁边写的话。撤销时一起回去。
    func write(_ text: String, on mark: Mark) {
        if noting !== mark { remember(); noting = mark }
        mark.text = text
    }
    private var noting: Mark?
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
    private var tool: Kind? { didSet { if let tool { (ink, width) = Editor.pen(tool); plate = Editor.plate }; bar?.show(tool ?? picked?.kind, ink, width, using: tool != nil, plate: plate); note(tool == .mosaic ? say("马赛克可能被还原。文字和号码请用实心的“遮盖”，按 \(Kind.hide.typed)", "A mosaic can be undone. For text and numbers, press \(Kind.hide.typed) to use Cover up") : tool == .hide ? say("保存后无法还原，被遮盖的标注也无法再移动", "Permanent once saved, along with any marks underneath") : nil); window?.invalidateCursorRects(for: self) } }
    private var (ink, width): (NSColor, CGFloat) = Editor.pen(nil)
    private var plate = Editor.plate
    private var active: Mark?
    private var picked: Mark? { didSet {
        needsDisplay = true
        guard picked !== oldValue else { return }
        if let picked { (ink, width) = (inks.first { $0 == picked.color } ?? ink, picked.width); if picked.kind == .text { plate = picked.plate } }
        bar?.show(tool ?? picked?.kind, ink, width, using: tool != nil, plate: plate)
        arrange()
    } }
    /// 画过、改过，关掉会丢。
    private var dirty: Bool { altered || !past.isEmpty && !marks.isEmpty }
    /// 编辑窗口里换过背景。
    var altered = false
    private enum Drag { case new(CGPoint), move(CGPoint), edge(Int), draw, mark(CGPoint, Bool), end(Int) }
    private var drag: Drag?
    private var mouse: CGPoint?
    /// 放大镜看哪里：找位置和拖边的时候才有。
    private var looking: CGPoint?
    /// 按了 Tab：吸附的是界面元素。`chain` 是鼠标下面那几层，里面的在前，`level` 是用到第几层。
    private var (fine, chain, level): (Bool, [CGRect], Int) = (false, [], 0)
    private var asking = false
    private var part: CGRect? { fine && chain.indices.contains(level) && mouse.map(chain[level].contains) == true ? chain[level] : nil }
    /// 拖到屏幕边上，长图自己接着滚。
    private var rolling: Timer?
    /// 拖着框时按住空格，整块挪。
    private var holding = false
    private var typing: NSTextView?
    private var bar: Bar?
    /// 下面那条，只在鼠标所在的屏幕上有。
    private(set) var strip: Ways?
    /// `lift` 是离屏幕底多高，让开程序坞。
    func offer(lift: CGFloat) {
        let made = Ways(Set(["a", "d", "w", "t", "x"] + (Editor.regions.isEmpty ? [] : ["r"]) + (Editor.record == nil ? [] : ["v"]))) { [weak self] in self?.begin($0) }
        let size = made.fittingSize
        made.frame = CGRect(x: (bounds.midX - size.width / 2).rounded(), y: bounds.maxY - lift - size.height, width: size.width, height: size.height)
        addSubview(made)
        strip = made
    }
    private func hint() {
        let all = Editor.all.isEmpty ? [self] : Editor.all
        let idle = all.allSatisfy { $0.chosen == nil && $0.drag == nil }
        for one in all { one.strip?.show(idle, goal: Editor.preset?.key) }
    }
    /// 还没框就按了键，或者点了下面那条。
    @discardableResult private func begin(_ key: String) -> Bool {
        guard chosen == nil else { return false }
        switch key {
        case "a": chosen = place; go()
        case "r": recall(1)
        case "d" where Editor.modes: Editor.later()
        case "v" where Editor.modes: Editor.record?()
        case "t", "w", "x":
            guard Editor.modes, Editor.allow.contains(key) else { return false }
            Editor.preset = Editor.preset?.key == key ? nil : goals.first { $0.key == key }
            needsDisplay = true
            hint()
        default: return false
        }
        return true
    }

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
    /// 改已有的图一打开就有工具条，不用先点一下。
    override func viewDidMoveToWindow() { if whole, window != nil { arrange() } }
    override func resetCursorRects() { addCursorRect(bounds, cursor: tool == .text ? .iBeam : .crosshair) }

    // MARK: 画

    private func backing() -> [CGRect] {
        guard let c = chosen.map({ grown(from: $0) }) else { return [] }
        // 比屏幕还长的，边上中间那个点放在看得见的地方
        let seen = c.intersection(bounds)
        let middle = seen.isNull ? c : seen
        return [CGPoint(x: c.minX, y: c.minY), CGPoint(x: middle.midX, y: c.minY), CGPoint(x: c.maxX, y: c.minY), CGPoint(x: c.maxX, y: middle.midY), CGPoint(x: c.maxX, y: c.maxY), CGPoint(x: middle.midX, y: c.maxY), CGPoint(x: c.minX, y: c.maxY), CGPoint(x: c.minX, y: middle.midY)]
            .map { CGRect(x: $0.x - 4, y: $0.y - 4, width: 8, height: 8) }
    }
    private var hover: (box: CGRect, id: CGWindowID)? { mouse.flatMap { p in snaps.first { $0.box.contains(p) } } }
    private var ground: Ground { alone.flatMap { image in under.map { Ground(image: image, place: $0.box) } } ?? Ground(image: image, place: place) }
    override func draw(_: NSRect) {
        let light = chosen.map { grown(from: $0) } ?? part?.intersection(place) ?? hover.map { $0.box.intersection(place) }
        let shade = NSBezierPath(rect: bounds)
        if let light, alone == nil { shade.append(NSBezierPath(rect: light)) }
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(whole ? cropped && !dressed ? 0.5 : 0 : 0.38).setFill()
        shade.fill()
        if whole, let light, light != chosen {
            // 画到图外的，那几边先把加的边画出来
            let edge = NSBezierPath(rect: light)
            edge.append(NSBezierPath(rect: place))
            edge.windingRule = .evenOdd
            (NSColor(cgColor: rim).map { $0.alphaComponent < 0.5 ? NSColor(white: 0.5, alpha: 0.35) : $0 } ?? .white).setFill()
            edge.fill()
        }
        defer { magnify() }
        if docked { DispatchQueue.main.async { [weak self] in self?.touched() } }
        guard let light else { return }
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect: light).addClip()
        if alone != nil {
            // 窗口外面是透明的，后面的画面压暗，看得出不在图里
            NSImage(cgImage: ground.image, size: ground.place.size).draw(in: ground.place, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
        drawMarks((marks + (active.map { [$0] } ?? [])).filter { $0 !== editing }, on: ground)
        NSGraphicsContext.restoreGraphicsState()
        if !whole || tool == nil {
            NSColor.white.setStroke()
            let edge = NSBezierPath(rect: light.insetBy(dx: -0.5, dy: -0.5))
            edge.lineWidth = 1
            edge.stroke()
            if chosen != nil, tool == nil { for box in backing() { NSColor.white.setFill(); NSBezierPath(ovalIn: box).fill(); NSColor.controlAccentColor.setStroke(); NSBezierPath(ovalIn: box).stroke() } }
        }
        for box in twins {
            NSColor.systemOrange.withAlphaComponent(0.3).setFill()
            box.fill()
            NSColor.systemOrange.setStroke()
            let ring = NSBezierPath(rect: box)
            ring.lineWidth = 1.5
            ring.stroke()
        }
        if let picked {
            NSColor.controlAccentColor.setStroke()
            let ring = NSBezierPath(rect: picked.bounds.insetBy(dx: -3, dy: -3))
            ring.setLineDash([4, 3], count: 2, phase: 0)
            ring.stroke()
        }
        if sizes?.isHidden != false, active == nil || chosen == nil { size(light) }
    }
    private lazy var rim = edgeColor(image)
    /// 改已有的图，裁掉了一些。
    private var cropped: Bool { whole && chosen.map { !(flush($0.minX, place.minX) && flush($0.minY, place.minY) && flush($0.maxX, place.maxX) && flush($0.maxY, place.maxY)) } == true }
    /// 贴着边。框会落到整像素上，和图边差不到一点。
    private func flush(_ a: CGFloat, _ b: CGFloat) -> Bool { abs(a - b) < 1 }
    /// 标注画到了图外面，那几边要加多少。裁过的边不加，超出去的就是不要的。
    func grown(from box: CGRect) -> CGRect {
        guard whole else { return box }
        var (x0, y0, x1, y1) = (box.minX, box.minY, box.maxX, box.maxY)
        for mark in marks + (active.map { [$0] } ?? []) where ![.hide, .mosaic, .spot].contains(mark.kind) {
            let (core, all) = (mark.core, mark.spill)
            if flush(box.minX, place.minX), core.minX < place.minX - 6 { x0 = min(x0, all.minX) }
            if flush(box.minY, place.minY), core.minY < place.minY - 6 { y0 = min(y0, all.minY) }
            if flush(box.maxX, place.maxX), core.maxX > place.maxX + 6 { x1 = max(x1, all.maxX) }
            if flush(box.maxY, place.maxY), core.maxY > place.maxY + 6 { y1 = max(y1, all.maxY) }
        }
        let whole = { (v: CGFloat) in (v * self.scale).rounded(.up) / self.scale }
        return CGRect(x: box.minX - whole(box.minX - x0), y: box.minY - whole(box.minY - y0), width: 0, height: 0).union(CGRect(x: box.maxX + whole(x1 - box.maxX), y: box.maxY + whole(y1 - box.maxY), width: 0, height: 0))
    }
    private func pixel(_ p: CGPoint) -> (Int, Int) { (Int((p.x - place.minX) * scale), Int((p.y - place.minY) * scale)) }
    private func magnify() {
        guard let shot, let p = looking else { return }
        let (x, y) = pixel(p)
        // 放在鼠标右下，靠边就换到另一侧，不挡住要看的地方
        let far: CGFloat = 94
        let center = CGPoint(x: p.x + far + 70 > bounds.maxX ? p.x - far : p.x + far, y: p.y + far + ((told ?? Editor.hint).isEmpty ? 104 : 138) > bounds.maxY ? p.y - far : p.y + far)
        let box = lens(shot, x, y, center: center)
        if let goal = Editor.preset { label(goal.name, near: CGPoint(x: box.midX - 62, y: box.maxY - 10)); return }
        label(shot.hex(x, y), near: CGPoint(x: box.midX - 62, y: box.maxY - 10), swatch: shot.color(x, y))
        let hint = told ?? Editor.hint
        if chosen == nil, drag == nil, !hint.isEmpty { label(hint, near: CGPoint(x: box.midX - 62, y: box.maxY + 24)) }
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
        hint()
        if docked { touched() }
        guard let chosen, !isDragging else { bar?.isHidden = true; sizes?.isHidden = true; return }
        if bar == nil {
            let made = Bar(Editor.allow, whole: whole, changed: { [weak self] in self?.arrange() }) { [weak self] in self?.pressed($0) }
            bar = made
            addSubview(made)
            made.show(tool ?? picked?.kind, ink, width, using: tool != nil, plate: plate)
        }
        guard let bar else { return }
        bar.isHidden = false
        bar.show(only: under == nil ? nil : alone != nil)
        if !whole || cropped, sizes == nil {
            let made = Sizes { [weak self] in self?.resize($0) } lock: { [weak self] in self?.lock($0) } changed: { [weak self] in self?.arrange() } done: { [weak self] in self?.focus() }
            sizes = made
            addSubview(made)
        }
        sizes?.isHidden = whole && !cropped || alone != nil
        sizes?.show(CGSize(width: (chosen.width * scale).rounded(), height: (chosen.height * scale).rounded()), ratio)
        let spots = barPlaces(grown(from: chosen), in: bounds, bar: bar.fittingSize, sizes: sizes?.isHidden == false ? sizes!.fittingSize : .zero)
        bar.frame = docked ? CGRect(x: ((bounds.width - bar.fittingSize.width) / 2).rounded(), y: 10, width: bar.fittingSize.width, height: bar.fittingSize.height) : spots.bar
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

    override func mouseMoved(with event: NSEvent) { if chosen == nil { let p = convert(event.locationInWindow, from: nil); if let strip, strip.on, strip.frame.contains(p) { (mouse, looking, needsDisplay) = (nil, nil, true); return }; (mouse, looking, needsDisplay) = (p, inside(p), true); probe() } }
    override func mouseEntered(with _: NSEvent) { if chosen == nil, Editor.all.allSatisfy({ $0.chosen == nil }) { focus() } }
    override func mouseExited(with _: NSEvent) { if drag == nil { (mouse, looking, needsDisplay) = (nil, nil, true) } }
    /// 还没放出来的窗口不去抢焦点，自检里就是这样。
    func focus() {
        guard let window, window.isVisible else { return }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(self)
    }
    private func inside(_ p: CGPoint) -> CGPoint { CGPoint(x: min(max(p.x, place.minX), place.maxX), y: min(max(p.y, place.minY), place.maxY)) }

    /// 改已有的图时能画到图外面。刚出去一点的多半是想贴着边，拉回来；要遮的东西都在图里，不出去。
    private func free(_ p: CGPoint, _ kind: Kind?) -> CGPoint {
        let near = inside(p)
        guard whole, let kind, ![.hide, .mosaic, .spot].contains(kind) else { return near }
        return CGPoint(x: abs(p.x - near.x) < 10 ? near.x : p.x, y: abs(p.y - near.y) < 10 ? near.y : p.y)
    }

    override func mouseDown(with event: NSEvent) {
        let raw = convert(event.locationInWindow, from: nil)
        let p = tool == nil ? whole ? raw : inside(raw) : free(raw, tool)
        finishTyping()
        if !twins.isEmpty {
            if let n = twins.lastIndex(where: { $0.contains(raw) }) { twins.remove(at: n) } else { twins = [] }
            return note(twins.isEmpty ? nil : say("还有 \(twins.count) 处。回车遮盖，Esc 取消", "\(twins.count) more. Return covers them, Esc to cancel"))
        }
        // 别的屏幕上正画着，点错地方不能把它清掉
        if let other = Editor.all.first(where: { $0 !== self && $0.dirty }) { return other.focus() }
        focus()
        for other in Editor.all where other !== self { other.reset() }
        if chosen == nil { drag = .new(p); hint(); return }
        if let tool, whole && !cropped || chosen!.contains(p) {
            remember()
            if tool == .text {
                let mark = marks.last { $0.kind == .text && $0.hit(p) } ?? Mark(.text, CGPoint(x: p.x, y: p.y - (10 + width * 3.2) * 0.6), ink, width)
                if !marks.contains(where: { $0 === mark }) { mark.plate = plate }
                return type(mark)
            }
            let mark = Mark(tool, p, ink, width)
            if tool == .number { mark.number = numbered() }
            (active, drag) = (mark, .draw)
            needsDisplay = true
            return
        }
        // 编号的头是整个挪，只有箭头那一端能单独拉
        if let picked, [.box, .oval, .arrow, .line, .hide, .mosaic, .spot, .loupe].contains(picked.kind) || picked.tip != nil, let n = picked.points.lastIndex(where: { hypot($0.x - p.x, $0.y - p.y) < 9 }), picked.kind != .number || n == 1 {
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
        let edge = backing().firstIndex(where: { $0.insetBy(dx: -6, dy: -6).contains(p) })
        // 已有的图只能拉边来裁，裁过的能整块挪；点别处不会把裁好的弄没
        guard !whole || edge != nil || cropped && chosen!.contains(p) else { return }
        if !whole, event.clickCount == 2, chosen!.contains(p) { return finish("c") }
        if let edge { drag = .edge(edge) } else if chosen!.contains(p) { drag = .move(p) } else { drag = .new(p) }
        arrange()
    }
    override func mouseDragged(with event: NSEvent) {
        let raw = convert(event.locationInWindow, from: nil)
        dragged(raw, event.modifierFlags)
        roll(raw, event.modifierFlags)
    }
    /// 拖到上下边上：长图接着滚，手不动也一直滚。
    private func roll(_ raw: CGPoint, _ flags: NSEvent.ModifierFlags) {
        let edge: CGFloat = 36
        let by = raw.y < edge ? edge - raw.y : raw.y > bounds.maxY - edge ? bounds.maxY - edge - raw.y : 0
        rolling?.invalidate()
        rolling = nil
        guard whole, drag != nil, by != 0, tall else { return }
        rolling = Timer.scheduledTimer(withTimeInterval: 1 / 60, repeats: true) { [weak self] timer in
            guard let self, self.drag != nil else { return timer.invalidate() }
            self.pan(0, by * 0.5)
            self.dragged(raw, flags)
        }
    }
    private func dragged(_ raw: CGPoint, _ flags: NSEvent.ModifierFlags) {
        let kind: Kind? = switch drag { case .draw: active?.kind; case .mark, .end: picked?.kind; default: nil }
        let p = free(raw, kind)
        let shift = flags.contains(.shift)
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
            } else { active.points[1] = straight(active, p, shift) }
        case .mark(let from, let moved):
            if !moved {
                remember()
                // 按着 ⌥ 是复制一个，原来的留在那里
                if flags.contains(.option), let one = picked?.copy() {
                    if one.kind == .number { one.number = numbered() }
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
    /// 选着一个编号再点“编号”，新的插在它后面。
    private var behind: Int?
    /// 下一个编号。插在中间的，后面的都往后让一个。
    private func numbered() -> Int {
        let last = marks.filter { $0.kind == .number }.map(\.number).max() ?? 0
        guard let at = behind, at < last else { behind = nil; return last + 1 }
        for mark in marks where mark.kind == .number && mark.number > at { mark.number += 1 }
        behind = at + 1
        return at + 1
    }
    /// 删掉一个，后面的补上来。
    private func close(up mark: Mark) {
        guard mark.kind == .number, !marks.contains(where: { $0.kind == .number && $0.number == mark.number }) else { return }
        for one in marks where one.kind == .number && one.number > mark.number { one.number -= 1 }
    }
    func pick(_ mark: Mark) { (tool, picked) = (nil, mark); needsDisplay = true }
    private func straight(_ mark: Mark, _ p: CGPoint, _ shift: Bool) -> CGPoint {
        guard shift else { return p }
        let a = mark.points[0]
        let (dx, dy) = (p.x - a.x, p.y - a.y)
        if [.arrow, .line, .number].contains(mark.kind) {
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
    override func mouseUp(with event: NSEvent) {
        let was = drag
        rolling?.invalidate()
        (drag, looking, holding) = (nil, nil, false)
        switch was {
        case .new:
            // 没有拖，就是要鼠标下面那个窗口；没有窗口就是整块屏幕
            if chosen == nil { aim() }
            go(stay: event.modifierFlags.contains(.option))
        case .draw:
            // 没拖出多远的编号就是单独一个编号
            if let active, active.kind == .number, active.tip == nil { active.points[1] = active.points[0] }
            if let active, !active.empty { marks.append(active) } else { past.removeLast() }
            active = nil
        default: break
        }
        arrange()
    }
    override func scrollWheel(with event: NSEvent) {
        let by = event.hasPreciseScrollingDeltas ? 1 : CGFloat(16)
        if whole {
            if event.modifierFlags.contains(.command) { return magnify(exp(event.scrollingDeltaY * by / 200), at: convert(event.locationInWindow, from: nil)) }
            return pan(event.scrollingDeltaX * by, event.scrollingDeltaY * by)
        }
        // 往上滚换外面一层，往下滚换里面一层
        guard chosen == nil, fine, !chain.isEmpty, abs(event.scrollingDeltaY) > 0 else { return }
        rolled += event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 1 : 24)
        guard abs(rolled) >= 24 else { return }
        level = min(max(level + (rolled > 0 ? 1 : -1), 0), chain.count - 1)
        (rolled, needsDisplay) = (0, true)
    }
    private var rolled: CGFloat = 0
    override func magnify(with event: NSEvent) { if whole { magnify(1 + event.magnification, at: convert(event.locationInWindow, from: nil)) } }
    override func rightMouseDown(with _: NSEvent) { escape(byMouse: true) }

    // MARK: 滚和放大，只有改已有的图时

    private var tall: Bool { place.height > bounds.height - 60 || place.width > bounds.width - 60 }
    /// 整张图连同标注挪一下。上下各留一点空，工具条不会一直压着最后几行。
    private func pan(_ dx: CGFloat, _ dy: CGFloat) {
        let to = held(CGRect(origin: CGPoint(x: place.minX + dx, y: place.minY + dy), size: place.size))
        shift(to.minX - place.minX, to.minY - place.minY)
    }
    private func held(_ box: CGRect) -> CGRect {
        let fit = { (at: CGFloat, size: CGFloat, room: CGFloat, low: CGFloat, high: CGFloat) -> CGFloat in size <= room - low - high ? low + (room - low - high - size) / 2 : min(max(at, room - high - size), low) }
        // 垫的背景也要看得见
        let (dx, dy) = (box.width * (spread.width - 1) / 2, box.height * (spread.height - 1) / 2)
        return CGRect(x: fit(box.minX, box.width, bounds.width, 40 + dx, 40 + dx), y: fit(box.minY, box.height, bounds.height, (docked ? 68 : 44) + dy, (docked ? 36 : 104) + dy), width: box.width, height: box.height)
    }
    private func shift(_ dx: CGFloat, _ dy: CGFloat) {
        guard dx != 0 || dy != 0 else { return moved(place) }
        every { $0.move(dx, dy) }
        if !twins.isEmpty { twins = twins.map { $0.offsetBy(dx: dx, dy: dy) } }
        typing?.setFrameOrigin(CGPoint(x: typing!.frame.minX + dx, y: typing!.frame.minY + dy))
        // 手里拖着的那一点还在鼠标下面
        switch drag {
        case .new(let p): drag = .new(CGPoint(x: p.x + dx, y: p.y + dy))
        case .move(let p): drag = .move(CGPoint(x: p.x + dx, y: p.y + dy))
        case .mark(let p, let on): drag = .mark(CGPoint(x: p.x + dx, y: p.y + dy), on)
        default: break
        }
        place = place.offsetBy(dx: dx, dy: dy)
        chosen = chosen?.offsetBy(dx: dx, dy: dy)
        moved(place)
    }
    /// 图上的和撤销里存着的，每个标注只动一次。
    private func every(_ change: (Mark) -> Void) {
        var seen = Set<ObjectIdentifier>()
        for mark in marks + (past + undone).flatMap({ $0 }) + [active, picked, editing].compactMap({ $0 }) where seen.insert(ObjectIdentifier(mark)).inserted { change(mark) }
    }
    /// 放大缩小，`p` 下面那一点不动。最小是整张都看得见，最大是一个像素三个点。
    private func magnify(_ by: CGFloat, at p: CGPoint) {
        guard drag == nil else { return }
        finishTyping()
        let all = max(CGFloat(image.width) * spread.width / (bounds.width - 80), CGFloat(image.height) * spread.height / (bounds.height - (docked ? 104 : 148)))
        zoomed = true
        zoom(to: min(max(scale / by, 1 / 3), max(all, scaleFirst)), at: p)
    }
    private func zoom(to next: CGFloat, at p: CGPoint) {
        let ratio = scale / next
        guard abs(ratio - 1) > 0.0001 else { return pan(0, 0) }
        let was = place
        let part = chosen.map { CGRect(x: ($0.minX - was.minX) * ratio, y: ($0.minY - was.minY) * ratio, width: $0.width * ratio, height: $0.height * ratio) }
        let uncut = !cropped
        let to = held(CGRect(x: p.x - (p.x - was.minX) * ratio, y: p.y - (p.y - was.minY) * ratio, width: CGFloat(image.width) / next, height: CGFloat(image.height) / next))
        every { mark in
            mark.points = mark.points.map { CGPoint(x: to.minX + ($0.x - was.minX) * ratio, y: to.minY + ($0.y - was.minY) * ratio) }
            mark.zoom *= ratio
        }
        (place, scale) = (to, next)
        chosen = uncut ? place : part?.offsetBy(dx: to.minX, dy: to.minY)
        moved(place)
    }
    /// 图原来的大小。
    private(set) lazy var scaleFirst = scale

    // MARK: 界面元素

    /// 放大镜下面临时说一句。
    private var told: String?
    /// 在“整个窗口”和“窗口里的一块”之间换。
    private func refine() {
        guard Editor.parts != nil else {
            told = say("吸附到按钮和面板需要“辅助功能”权限，请在截图设置中打开", "Snapping to buttons and panes needs Accessibility access. Turn it on in Capture settings")
            needsDisplay = true
            return
        }
        for one in Editor.all.isEmpty ? [self] : Editor.all {
            (one.fine, one.chain, one.level, one.needsDisplay) = (!one.fine, [], 0, true)
            one.told = one.fine ? say("吸附窗口内的区域   滚动调整范围   Tab 切换回窗口", "Snapping inside windows   Scroll for size   Tab for windows") : nil
        }
        probe()
    }
    /// 问鼠标下面有什么。一次只问一句；没答完鼠标又走了，答完接着问。
    private func probe() {
        guard fine, chosen == nil, !asking, let p = mouse, let window = hover else { return }
        asking = true
        Editor.parts?(CGPoint(x: p.x + origin.x, y: p.y + origin.y), window.id) { [weak self] found in
            guard let self else { return }
            asking = false
            let kept = part
            chain = found.map { $0.offsetBy(dx: -self.origin.x, dy: -self.origin.y).intersection(window.box) }.filter { min($0.width, $0.height) >= 8 }.reduce(into: []) { all, one in if all.last != one { all.append(one) } }
            // 滚轮换到的那一层还在就不变
            level = level > 0 ? kept.flatMap { self.chain.firstIndex(of: $0) } ?? 0 : 0
            needsDisplay = true
            if let now = mouse, hypot(now.x - p.x, now.y - p.y) > 1 { probe() }
        }
    }
    /// 没有拖，就是要鼠标下面那一块。
    private func aim() {
        guard let part else { return take(hover) }
        leave()
        chosen = snap(part.intersection(place))
    }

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
        if let window, Editor.single || Editor.covered.contains(window.id) && Editor.preset?.key != "w" { single() }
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
            guard let image else { return self.note(say("无法单独截取这个窗口，将按屏幕显示的内容截取", "Couldn’t capture this window by itself, so it’s captured as shown on screen")) }
            self.alone = image
            self.chosen = under.box
            if let next { self.finish(next) }
        }
    }
    /// 换到以前框过的地方，`by` 是往前还是往回。
    func recall(_ by: Int) {
        finishTyping()
        guard !whole, !dirty, !Editor.regions.isEmpty else { return }
        Editor.turn = Editor.turn < 0 ? (by > 0 ? 0 : Editor.regions.count - 1) : (Editor.turn + by + Editor.regions.count) % Editor.regions.count
        let next = Editor.regions[Editor.turn]
        guard let one = (Editor.all.isEmpty ? [self] : Editor.all).first(where: { CGRect(origin: $0.origin, size: $0.bounds.size).contains(CGPoint(x: next.midX, y: next.midY)) }) else { return }
        for other in Editor.all where other !== one { other.reset() }
        one.leave()
        one.looking = nil
        one.chosen = one.snap(next.offsetBy(dx: -one.origin.x, dy: -one.origin.y).intersection(one.place))
        one.focus()
        one.go(stay: true)
    }
    /// 去向早就定好的，框完就走。太小的是手滑，接着框。
    private func go(stay: Bool = false) {
        guard let key = Editor.preset?.key ?? (Editor.quick && !stay && marks.isEmpty ? "c" : nil), let box = chosen else { return }
        let least: CGFloat = key == "w" ? 60 : 8
        if min(box.width, box.height) < least { reset() } else { finish(key) }
    }
    /// 输入的宽高，像素。放不下就往回挪，再放不下就缩。
    func resize(_ to: CGSize) {
        leave()
        guard let box = chosen else { return }
        var (w, h) = (min(max(to.width / scale, 4), place.width), min(max(to.height / scale, 4), place.height))
        if let ratio { if to.width.rounded() != (box.width * scale).rounded() { h = w / ratio } else { w = h * ratio }; let fit = min(1, place.width / w, place.height / h); (w, h) = (w * fit, h * fit) }
        chosen = snap(CGRect(x: min(box.minX, place.maxX - w), y: min(box.minY, place.maxY - h), width: w, height: h))
    }
    /// ⌘ 加方向键：右边和下边动，一次一个像素。
    private func stretch(_ x: CGFloat, _ y: CGFloat) {
        guard var box = chosen else { return }
        leave()
        box.size = CGSize(width: min(max(box.width + x / scale, 4), place.maxX - box.minX), height: min(max(box.height + y / scale, 4), place.maxY - box.minY))
        chosen = snap(box)
    }
    /// 收紧到里面的东西，四边的空白去掉。
    private func tighten() {
        guard let shot, alone == nil, let box = chosen else { return }
        leave()
        let part = shot.shrink(CGRect(x: (box.minX - place.minX) * scale, y: (box.minY - place.minY) * scale, width: box.width * scale, height: box.height * scale))
        chosen = CGRect(x: place.minX + part.minX / scale, y: place.minY + part.minY / scale, width: part.width / scale, height: part.height / scale)
    }
    /// 还没框的时候用方向键挪光标，一次一个像素。
    private func crawl(_ x: CGFloat, _ y: CGFloat) {
        guard let p = looking ?? mouse else { return }
        let next = inside(CGPoint(x: p.x + x / scale, y: p.y + y / scale))
        (mouse, looking, needsDisplay) = (next, next, true)
        guard window?.isVisible == true else { return }
        CGWarpMouseCursorPosition(CGPoint(x: origin.x + next.x, y: origin.y + next.y))
        CGAssociateMouseAndMouseCursorPosition(1)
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
        if mark.plate { (box.drawsBackground, box.backgroundColor, box.textColor, box.insertionPointColor) = (true, mark.color, mark.inked, mark.inked) }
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
        noting = nil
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
        (fine, chain, level, told) = (false, [], 0, nil)
        (chosen, marks, past, undone, tool, picked, mouse, looking) = (whole ? chosen : nil, [], [], [], nil, nil, nil, nil)
        arrange()
    }
    /// 一层层退：先放下工具，再取消选中，最后才关。右键容易手滑，画了东西就不关。
    private func escape(byMouse: Bool = false) {
        if !twins.isEmpty { twins = []; return note(nil) }
        if tool != nil { tool = nil; needsDisplay = true; return }
        if picked != nil { picked = nil; return }
        if Editor.modes, chosen == nil, Editor.preset != nil { Editor.preset = nil; needsDisplay = true; return hint() }
        if !(byMouse && dirty) { quit() }
    }
    private func quit() {
        finishTyping()
        guard dirty, let draft = Editor.draft else { return Editor.cancel() }
        do { let (made, scale, frame, layers) = try compose(); draft(made, scale, frame, layers) } catch { note(explain(error)) }
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        // 没放出来的窗口也认，自检里就是这样
        guard let window, window.isKeyWindow || !window.isVisible, event.modifierFlags.contains(.command) else { return false }
        if typing != nil || window.firstResponder is NSText { return super.performKeyEquivalent(with: event) }
        let step: CGFloat = event.modifierFlags.contains(.shift) ? 10 : 1
        switch event.keyCode {
        case 123: stretch(-step, 0); return true
        case 124: stretch(step, 0); return true
        case 125: stretch(0, step); return true
        case 126: stretch(0, -step); return true
        default: break
        }
        switch event.charactersIgnoringModifiers?.lowercased() {
        case "z": undo(!event.modifierFlags.contains(.shift))
        case "c":
            if chosen == nil, let shot, let looking { let (x, y) = pixel(looking); Editor.color(shot.hex(x, y)) } else { finish("c") }
        case "s": finish("s")
        case "=", "+": if whole { magnify(1.25, at: CGPoint(x: bounds.midX, y: bounds.midY)) }
        case "-": if whole { magnify(0.8, at: CGPoint(x: bounds.midX, y: bounds.midY)) }
        case "0": if whole { magnify(scale == scaleFirst ? 0.0001 : scale / scaleFirst, at: CGPoint(x: bounds.midX, y: 0)) }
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
            if !twins.isEmpty { return echo() }
            if chosen == nil { aim() } else if Editor.preset == nil { return finish("c") }
            go()
        case 48:
            // 有标注时挑下一个，没有才去填宽高
            guard chosen != nil else { return refine() }
            if marks.isEmpty { if sizes?.isHidden == false { sizes?.begin() }; return }
            tool = nil
            picked = marks[((marks.firstIndex { $0 === picked } ?? -1) + 1) % marks.count]
        case 51, 117:
            guard let picked else { return }
            remember()
            marks.removeAll { $0 === picked }
            close(up: picked)
            self.picked = nil
        case 116 where whole: pan(0, bounds.height * 0.8)
        case 121 where whole: pan(0, -bounds.height * 0.8)
        case 115 where whole: pan(0, place.height)
        case 119 where whole: pan(0, -place.height)
        case 123: nudge(-step, 0)
        case 124: nudge(step, 0)
        case 125: nudge(0, step)
        case 126: nudge(0, -step)
        default:
            if event.modifierFlags.contains(.shift), let n = [18, 19, 20, 21, 23, 22, 26].firstIndex(of: Int(event.keyCode)) { return pressed("ink\(n)") }
            guard let key = event.charactersIgnoringModifiers?.lowercased(), !key.isEmpty else { return }
            if key == "r" { recall(event.modifierFlags.contains(.shift) ? -1 : 1) } else if !begin(key) { pressed(Int(key) == nil || key == "0" ? key : Kind.shown.first { $0.typed == key }?.key ?? "") }
        }
    }
    override func keyUp(with event: NSEvent) { if event.keyCode == 49 { holding = false } }
    private func nudge(_ x: CGFloat, _ y: CGFloat) {
        if chosen == nil { return crawl(x, y) }
        // 刚画完的，不用先选中就能挪
        if picked == nil, tool != nil, let last = marks.last { tool = nil; picked = last }
        if let picked { remember(); picked.move(x, y); arrange() } else if whole, !cropped { pan(-x * 40, -y * 40) } else if let box = chosen {
            let moved = box.offsetBy(dx: x / scale, dy: y / scale)
            if place.contains(moved) { leave(); chosen = moved }
        }
    }
    /// 工具条和键盘说的是同一种话，按下的数字先换成标注自己的编号（见 `Kind.typed`）：数字、M、F 是标注，别的字母是去向，`ink3`、`width5` 是颜色粗细。
    func pressed(_ key: String) {
        guard chosen != nil else { return }
        if key != "v" { twins = [] }
        let written = editing
        finishTyping()
        if window?.firstResponder is NSText { window?.makeFirstResponder(self) }
        if key == "0" || Kind.allCases.contains(where: { $0.key == key }) {
            let next = Kind.allCases.first { $0.key == key }
            tool = tool == next ? nil : next
            behind = next == .number && picked?.kind == .number ? picked?.number : nil
            picked = nil
        } else if key.hasPrefix("ink"), let n = Int(key.dropFirst(3)) {
            ink = inks[n]
            if let picked { remember(); picked.color = ink }
            keepPen()
        } else if key == "d" {
            // 文字垫不垫底色。刚打的字、选中的字马上换
            guard tool == .text || picked?.kind == .text else { return }
            plate.toggle()
            if let mark = picked ?? written, mark.kind == .text, marks.contains(where: { $0 === mark }) { remember(); mark.plate = plate }
            keepPen()
        } else if key == "v" { return echo()
        } else if key == "o" { return single()
        } else if key == "g" { return tighten()
        } else if let n = key == "[" ? Int(width) - 1 : key == "]" ? Int(width) + 1 : key.hasPrefix("width") ? Int(key.dropFirst(5)) : nil {
            width = CGFloat(min(max(n, 1), 20))
            if let picked { remember(); picked.width = width }
            keepPen()
        } else if key == "undo" { undo(true) } else if key == "close" { return quit() } else if Editor.allow.contains(key) { return finish(key) }
        bar?.show(tool ?? picked?.kind, ink, width, using: tool != nil, plate: plate)
        needsDisplay = true
    }
    /// 现在的样子：成品、一点几个像素、在屏幕上的位置、还能再改的标注。
    private func compose() throws -> (CGImage, CGFloat, CGRect, Layers?) {
        let chosen = grown(from: chosen ?? place)
        // 标注的坐标跟着图走
        var ground = ground
        let moved = marks.map { $0.copy() }
        if whole, !place.contains(chosen) {
            let more = { (v: CGFloat) in max(0, Int((v * self.scale).rounded())) }
            let (left, top, right, bottom) = (more(place.minX - chosen.minX), more(place.minY - chosen.minY), more(chosen.maxX - place.maxX), more(chosen.maxY - place.maxY))
            ground = Ground(image: try widened(image, left: left, top: top, right: right, bottom: bottom), place: CGRect(x: place.minX - CGFloat(left) / scale, y: place.minY - CGFloat(top) / scale, width: place.width + CGFloat(left + right) / scale, height: place.height + CGFloat(top + bottom) / scale))
        }
        moved.forEach { $0.move(-ground.place.minX, -ground.place.minY) }
        let dots = CGFloat(ground.image.width) / ground.place.width
        let crop = alone == nil ? chosen.offsetBy(dx: -ground.place.minX, dy: -ground.place.minY) : CGRect(origin: .zero, size: ground.place.size)
        let made = try render(ground.image, scale: dots, crop: crop, marks: moved)
        let (baked, loose) = settled(moved, in: crop)
        let layers = loose.isEmpty ? nil : Layers(base: try render(ground.image, scale: dots, crop: crop, marks: baked), marks: loose, scale: dots, corner: crop.origin)
        return (made, alone == nil ? scale : dots, chosen.offsetBy(dx: origin.x, dy: origin.y), layers)
    }
    private func finish(_ key: String) {
        finishTyping()
        guard let chosen else { return }
        if key == "w", min(chosen.width, chosen.height) < 60 { return note(say("滚动截图需要选取更大的区域", "Select a larger area for a scrolling capture")) }
        if waiting { after = key; return }
        do {
            let (made, scale, frame, layers) = try compose()
            Editor.done(key, made, scale, frame, layers)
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
    /// 平时只露出现在的比例，点了才摊开。
    private var wide = false
    private static let (free, closed) = (say("自由", "Free"), say("比例", "Ratio"))
    private static func words(_ name: String) -> NSAttributedString { NSAttributedString(string: name, attributes: [.font: NSFont.systemFont(ofSize: 11, weight: .medium), .foregroundColor: NSColor.white]) }
    init(_ set: @escaping (CGSize) -> Void, lock: @escaping (CGFloat?) -> Void, changed: @escaping () -> Void, done: @escaping () -> Void) {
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
        let kinds: [(CGFloat?, String)] = [(nil, Sizes.free), (1, "1:1"), (4 / 3, "4:3"), (3 / 2, "3:2"), (16 / 9, "16:9"), (9 / 16, "9:16")]
        ways = kinds.map { ratio, name -> (CGFloat?, NSButton) in
            let made = Push { [weak self] in
                guard let self else { return }
                wide.toggle()
                if !wide { lock(ratio) }
                show(now, self.ratio)
                changed()
            }
            (made.isBordered, made.refusesFirstResponder, made.wantsLayer) = (false, true, true)
            made.attributedTitle = Sizes.words(name)
            made.setAccessibilityLabel(ratio == nil ? say("不锁定比例", "Any proportions") : say("比例 \(name)", "Ratio \(name)"))
            made.layer?.cornerRadius = 5
            made.widthAnchor.constraint(equalToConstant: max(made.attributedTitle.size().width, ratio == nil ? Sizes.words(Sizes.closed).size().width : 0) + 12).isActive = true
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
            button.setAccessibilityValue(one == ratio ? say("已选择", "Selected") : "")
            button.isHidden = !wide && one != ratio
            if one == nil { button.attributedTitle = Sizes.words(wide ? Sizes.free : Sizes.closed) }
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

/// 框下面的工具条。左边标注，右边去处，复制是唯一的亮色按钮。别的收在“更多”里，点开在下面多一排；颜色粗细拿起工具才有。
/// 键不写在图标下面，停上去才说；收起来的，键照样能按。
final class Bar: NSVisualEffectView {
    /// 直接摆出来的标注和去处，用户能换。标注按摆的位置是 1、2、3……，复制总在最右边，不用写。
    static var tools = "31789", front = "ps"
    private enum More { case tools, goals }
    private var open: More? { didSet { show(kind, ink, width, using: using, plate: plate); changed() } }
    private var (kind, ink, width, using, plate): (Kind?, NSColor, CGFloat, Bool, Bool) = (nil, .systemRed, 3, false, false)
    private var kinds: [(kind: Kind, button: NSButton)] = []
    private var dots: [NSButton] = []
    private var widths: [Int: NSButton] = [:]
    private let changed: () -> Void
    private let (thick, words) = (NSTextField(labelWithString: ""), NSTextField(wrappingLabelWithString: ""))
    private var only, moreTools, moreGoals, backed, same: NSButton!
    private var extraTools, extraGoals, colors, sizes, paints: NSStackView!
    private let flag = Flag()
    init(_ allow: Set<String>, whole: Bool, changed: @escaping () -> Void = {}, _ send: @escaping (String) -> Void) {
        self.changed = changed
        super.init(frame: .zero)
        glass()
        let row = { (parts: [NSView]) -> NSStackView in
            let stack = NSStackView(views: parts)
            (stack.orientation, stack.spacing) = (.horizontal, 2)
            return stack
        }
        /// 只有图标的按钮，名字和键停上去才出来。
        let icon = { [weak self] (symbol: String, key: String, name: String, run: @escaping () -> Void) -> Push in
            let made = tile(symbol, "", name, tall: 30, run) as! Push
            made.toolTip = nil
            made.constraints.first { $0.firstAttribute == .width }?.constant = 30
            made.hovered = { [weak self, unowned made] on in self?.tell(on ? made : nil, name, key) }
            return made
        }
        kinds = Kind.shown.map { kind in (kind, icon(kind.symbol, kind.typed.uppercased(), kind.name) { [weak self] in self?.open = nil; send(kind.key) }) }
        let front = kinds.filter { Bar.tools.contains($0.kind.key) }
        extraTools = row(kinds.filter { !Bar.tools.contains($0.kind.key) }.map(\.button))
        let places = goals.filter { $0.key != "c" && allow.contains($0.key) && !(whole && $0.key == "w") }
        let goal = { (one: Goal) in icon(one.symbol, one.key.uppercased(), one.name) { send(one.key) } }
        extraGoals = row(places.filter { !Bar.front.contains($0.key) }.map(goal) + [icon("xmark", "esc", say("关闭", "Close")) { send("close") }])
        moreTools = icon("ellipsis", "", say("更多标注工具", "More annotation tools")) { [weak self] in self?.open = self?.open == .tools ? nil : .tools }
        moreGoals = icon("chevron.down", "", say("更多操作", "More actions")) { [weak self] in self?.open = self?.open == .goals ? nil : .goals }
        only = icon("macwindow", "O", say("仅截取此窗口，不含遮挡它的内容", "This window only, without what covers it")) { send("o") }
        only.isHidden = true
        moreTools.isHidden = extraTools.arrangedSubviews.isEmpty

        dots = inks.enumerated().map { n, color in
            let made = icon("circle.fill", "⇧\(n + 1)", say("颜色 \(n + 1)", "Color \(n + 1)")) { send("ink\(n)") }
            made.contentTintColor = color
            return made
        }
        let steps = [(2, "smallcircle.filled.circle", say("细", "Thin")), (3, "circle.circle", say("中", "Medium")), (6, "largecircle.fill.circle", say("粗", "Thick"))].map { n, symbol, name in
            let made = icon(symbol, "[ ]", name) { send("width\(n)") }
            widths[n] = made
            return made
        }
        for small in dots + steps {
            small.constraints.first { $0.firstAttribute == .width }?.constant = 24
            small.constraints.first { $0.firstAttribute == .height }?.constant = 26
        }
        colors = row(dots)
        (thick.font, thick.textColor, thick.alignment, thick.toolTip) = (.monospacedDigitSystemFont(ofSize: 11, weight: .medium), NSColor.white.withAlphaComponent(0.8), .center, say("粗细  [ ]", "Thickness  [ ]"))
        thick.widthAnchor.constraint(equalToConstant: 20).isActive = true
        sizes = row(steps + [thick])
        backed = icon("a.square.fill", "D", say("文字底色", "Fill behind text")) { send("d") }
        same = icon("text.magnifyingglass", "V", say("遮盖图中相同的文字", "Cover the same text elsewhere")) { send("v") }
        paints = row([colors, sizes, backed, same])
        paints.spacing = 10
        (words.font, words.textColor, words.isHidden) = (.systemFont(ofSize: 12), .white, true)

        let undo = icon("arrow.uturn.backward", "⌘Z", say("撤销", "Undo")) { send("undo") }
        // 一样样加，不写成一长串：旧一点的 Xcode 推不出这么长的式子是什么类型，CI 上编不过
        var parts: [NSView] = front.map(\.button)
        parts += [moreTools, hair(), undo, hair(), only] as [NSView]
        for key in Bar.front { if let place = places.first(where: { $0.key == String(key) }) { parts.append(goal(place)) } }
        parts += [moreGoals, main { send("c") }] as [NSView]
        let first: NSStackView = row(parts)
        first.setCustomSpacing(8, after: moreGoals)
        let stack = NSStackView(views: [first, extraTools, extraGoals, paints, words])
        (stack.orientation, stack.alignment, stack.spacing) = (NSUserInterfaceLayoutOrientation.vertical, NSLayoutConstraint.Attribute.leading, 4)
        stack.edgeInsets = NSEdgeInsets(top: 5, left: 6, bottom: 5, right: 6)
        fill(stack)
        words.widthAnchor.constraint(lessThanOrEqualTo: stack.widthAnchor, constant: -16).isActive = true
        for one in [first, extraTools!, extraGoals!, paints!] { one.trailingAnchor.constraint(lessThanOrEqualTo: stack.trailingAnchor, constant: -6).isActive = true }
        show(nil, ink, width, using: false)
    }
    required init?(coder: NSCoder) { nil }
    /// 点在工具条空白处，不要落到下面的图上。
    override func mouseDown(with _: NSEvent) {}
    override func resetCursorRects() { addCursorRect(bounds, cursor: .arrow) }
    override var isHidden: Bool { didSet { if isHidden { flag.removeFromSuperview() } } }

    /// 复制：最常用，写着字，回车就是它。
    private func main(_ run: @escaping () -> Void) -> NSButton {
        let made = Push(run)
        let title = NSMutableAttributedString(string: say("复制", "Copy"), attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.black])
        title.append(NSAttributedString(string: "  ↩", attributes: [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.black.withAlphaComponent(0.5)]))
        (made.isBordered, made.refusesFirstResponder, made.wantsLayer, made.attributedTitle) = (false, true, true, title)
        made.setAccessibilityLabel(say("复制", "Copy"))
        made.layer?.cornerRadius = 8
        made.layer?.backgroundColor = NSColor.white.cgColor
        made.widthAnchor.constraint(equalToConstant: ceil(title.size().width) + 26).isActive = true
        made.heightAnchor.constraint(equalToConstant: 30).isActive = true
        made.hovered = { [weak self, unowned made] on in self?.tell(on ? made : nil, say("复制", "Copy"), "C  ↩") }
        return made
    }
    /// 停在一个按钮上：旁边写出它的名字和键。放在工具条外面，不挡别的按钮。
    private func tell(_ button: NSView?, _ name: String, _ key: String) {
        guard let button, let room = superview, !isHidden else { return flag.removeFromSuperview() }
        let (at, size) = (button.convert(button.bounds, to: room), flag.show(name, key))
        let below = frame.maxY + 6
        let y = below + size.height < room.bounds.maxY - 4 ? below : frame.minY - size.height - 6
        flag.frame = CGRect(x: min(max(at.midX - size.width / 2, 6), room.bounds.maxX - size.width - 6), y: y, width: size.width, height: size.height)
        room.addSubview(flag)
    }

    func note(_ text: String?) { (words.stringValue, words.isHidden) = (text ?? "", text == nil) }
    /// 点中的是一个窗口才有这个按钮，`on` 是正单独拍着它。
    func show(only on: Bool?) {
        only.isHidden = on == nil
        mark(only, on == true)
    }
    /// `kind` 是手里的工具，或者选中的那个标注；`using` 是手里真拿着。
    func show(_ kind: Kind?, _ ink: NSColor, _ width: CGFloat, using: Bool, plate: Bool = false) {
        (self.kind, self.ink, self.width, self.using, self.plate) = (kind, ink, width, using, plate)
        backed.isHidden = kind != .text
        same.isHidden = Editor.twins == nil || kind != .hide && kind != .mosaic
        mark(backed, plate)
        for one in kinds { mark(one.button, using && one.kind == kind) }
        // 拿的是收起来的那几样，“更多”就换成它的样子
        let away = using ? kind.flatMap { Bar.tools.contains($0.key) ? nil : $0 } : nil
        moreTools.image = NSImage(systemSymbolName: away?.symbol ?? "ellipsis", accessibilityDescription: moreTools.accessibilityLabel())?.withSymbolConfiguration(.init(pointSize: 14, weight: .regular))
        mark(moreTools, open == .tools || away != nil)
        mark(moreGoals, open == .goals)
        for (n, button) in dots.enumerated() { mark(button, inks[n] == ink) }
        thick.stringValue = "\(Int(width))"
        for (n, button) in widths { mark(button, CGFloat(n) == width) }
        extraTools.isHidden = open != .tools
        extraGoals.isHidden = open != .goals
        // 聚光灯没有颜色粗细，马赛克只有格子大小，遮住只有颜色
        colors.isHidden = kind == .mosaic
        sizes.isHidden = kind == .hide
        paints.isHidden = open != nil || kind == nil || kind == .spot
    }
}
extension Kind {
    /// 工具条上的先后：直接摆出来的在前，收起来的在后。
    static var shown: [Kind] { let front = Bar.tools.compactMap { key in allCases.first { $0.key == String(key) } }; return front + allCases.filter { !front.contains($0) } }
    /// 按哪个键：数字跟着摆的位置走，从 1 数起；马赛克、聚光灯、放大镜总是字母。
    var typed: String { Int(key) == nil ? key : "\((Kind.shown.filter { Int($0.key) != nil }.firstIndex(of: self) ?? 0) + 1)" }
}
/// 按钮选中了没有。
private func mark(_ button: NSButton, _ on: Bool) {
    button.layer?.backgroundColor = on ? NSColor.white.withAlphaComponent(0.24).cgColor : nil
    button.setAccessibilityValue(on ? say("已选择", "Selected") : "")
}
private func hair() -> NSView {
    let v = NSView()
    v.wantsLayer = true
    v.layer?.backgroundColor = NSColor.white.withAlphaComponent(0.16).cgColor
    v.widthAnchor.constraint(equalToConstant: 1).isActive = true
    v.heightAnchor.constraint(equalToConstant: 18).isActive = true
    return v
}
/// 停在按钮上时写的那句：名字，后面淡一点的是键。鼠标穿过它。
private final class Flag: NSView {
    private var words = NSAttributedString()
    override var isFlipped: Bool { true }
    override func hitTest(_: NSPoint) -> NSView? { nil }
    func show(_ name: String, _ key: String) -> CGSize {
        let made = NSMutableAttributedString(string: name, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor.white])
        if !key.isEmpty { made.append(NSAttributedString(string: "   " + key, attributes: [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.white.withAlphaComponent(0.65)])) }
        (words, needsDisplay) = (made, true)
        return CGSize(width: ceil(made.size().width) + 18, height: 26)
    }
    override func draw(_: NSRect) {
        NSColor(white: 0.08, alpha: 0.94).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 7, yRadius: 7).fill()
        words.draw(at: CGPoint(x: 9, y: (bounds.height - words.size().height) / 2))
    }
}
/// 还没框的时候，屏幕下面那条：不拖、不点窗口，还能干什么。开始拖就淡出。
final class Ways: NSVisualEffectView {
    private var buttons: [String: NSButton] = [:]
    /// 亮着才接鼠标。
    private(set) var on = true
    /// `keys` 是能用的几样，`v` 是录屏，没有键。
    init(_ keys: Set<String>, _ send: @escaping (String) -> Void) {
        super.init(frame: .zero)
        glass()
        let groups: [[(String, String, String)]] = [
            [("a", "display", say("全屏", "Screen")), ("r", "arrow.counterclockwise", say("上次区域", "Last area")), ("d", "timer", say("延时", "Delay"))],
            [("w", "arrow.up.and.down.text.horizontal", say("长图", "Scrolling")), ("t", "text.viewfinder", say("识别文字", "Read text")), ("x", "eye.slash", say("打码", "Redact"))],
            [("v", "record.circle", say("录屏", "Record"))],
        ]
        var views: [NSView] = []
        for group in groups.map({ $0.filter { keys.contains($0.0) } }) where !group.isEmpty {
            if !views.isEmpty { views.append(hair()) }
            for (key, symbol, name) in group {
                let made = Push { send(key) }
                let title = NSMutableAttributedString(string: " " + name, attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.white])
                if key != "v" { title.append(NSAttributedString(string: "  " + key.uppercased(), attributes: [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.white.withAlphaComponent(0.55)])) }
                made.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 14, weight: .regular))
                (made.isBordered, made.refusesFirstResponder, made.wantsLayer, made.contentTintColor, made.imagePosition, made.imageHugsTitle, made.attributedTitle) = (false, true, true, .white, .imageLeading, true, title)
                made.setAccessibilityLabel(name)
                made.layer?.cornerRadius = 8
                made.widthAnchor.constraint(equalToConstant: ceil(title.size().width) + 42).isActive = true
                made.heightAnchor.constraint(equalToConstant: 32).isActive = true
                buttons[key] = made
                views.append(made)
            }
        }
        let stack = NSStackView(views: views)
        (stack.orientation, stack.spacing, stack.edgeInsets) = (.horizontal, 4, NSEdgeInsets(top: 6, left: 7, bottom: 6, right: 7))
        fill(stack)
    }
    required init?(coder: NSCoder) { nil }
    override func mouseDown(with _: NSEvent) {}
    override func resetCursorRects() { if on { addCursorRect(bounds, cursor: .arrow) } }
    override func hitTest(_ point: NSPoint) -> NSView? { on ? super.hitTest(point) : nil }
    /// `goal` 是先挑好的去处，框完直接去。
    func show(_ on: Bool, goal: String?) {
        for (key, button) in buttons { mark(button, key == goal) }
        guard on != self.on else { return }
        self.on = on
        window?.invalidateCursorRects(for: self)
        NSAnimationContext.runAnimationGroup { $0.duration = 0.14; animator().alphaValue = on ? 1 : 0 }
    }
}
/// 图标在上、键在下的一个小按钮。工具条和角上的卡片都用。
func tile(_ symbol: String, _ key: String, _ name: String, tall: CGFloat = 38, _ run: @escaping () -> Void) -> NSButton {
    let made = Push(run)
    made.image = NSImage(systemSymbolName: symbol, accessibilityDescription: name)?.withSymbolConfiguration(.init(pointSize: 14, weight: .regular))
    (made.isBordered, made.refusesFirstResponder, made.toolTip, made.contentTintColor, made.wantsLayer) = (false, true, key.isEmpty ? name : "\(name)  \(key)", .white, true)
    made.setAccessibilityLabel(name)
    made.layer?.cornerRadius = 6
    if key.isEmpty { made.imagePosition = .imageOnly } else {
        (made.imagePosition, made.imageHugsTitle) = (.imageAbove, true)
        // 图标有高有矮，放进一样高的格子里，下面的字母才在一条线上
        if let icon = made.image {
            let padded = NSImage(size: CGSize(width: icon.size.width, height: 22), flipped: false) { _ in icon.draw(in: CGRect(x: 0, y: 4 + (18 - icon.size.height) / 2, width: icon.size.width, height: icon.size.height)); return true }
            padded.isTemplate = true
            made.image = padded
        }
        made.attributedTitle = NSAttributedString(string: key, attributes: [.font: NSFont.systemFont(ofSize: 9, weight: .medium), .foregroundColor: NSColor.white.withAlphaComponent(0.7)])
    }
    made.widthAnchor.constraint(equalToConstant: key.isEmpty ? 24 : 32).isActive = true
    made.heightAnchor.constraint(equalToConstant: tall).isActive = true
    return made
}
final class Push: NSButton {
    private var run: () -> Void = {}
    /// 鼠标停上来、走开。
    var hovered: ((Bool) -> Void)? { didSet { if oldValue == nil { addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self)) } } }
    /// 系统照图标的大小留边，高矮就不一样了；写多大就是多大。
    override var alignmentRectInsets: NSEdgeInsets { NSEdgeInsetsZero }
    override func mouseEntered(with event: NSEvent) { hovered?(true) }
    override func mouseExited(with event: NSEvent) { hovered?(false) }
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
/// 改已有的图时垫在下面的那张。长图切成几段交给显卡：整张太高，显卡收不下。
final class Paper: NSView {
    private var strips: [(layer: CALayer, from: CGFloat, to: CGFloat)] = []
    init(_ image: CGImage) {
        super.init(frame: .zero)
        layer = CALayer()
        wantsLayer = true
        let (step, tall) = (2048, CGFloat(image.height))
        for y in stride(from: 0, to: image.height, by: step) {
            let height = min(step, image.height - y)
            let one = CALayer()
            (one.contents, one.contentsGravity) = (image.cropping(to: CGRect(x: 0, y: y, width: image.width, height: height)), .resize)
            layer?.addSublayer(one)
            strips.append((one, CGFloat(y) / tall, CGFloat(y + height) / tall))
        }
    }
    required init?(coder: NSCoder) { nil }
    /// 只露出这一块，空的是整张。
    func cut(_ shape: CGPath?) {
        guard let shape else { layer?.mask = nil; return }
        let mask = layer?.mask as? CAShapeLayer ?? CAShapeLayer()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        mask.path = shape
        layer?.mask = mask
        CATransaction.commit()
    }
    /// `place` 从左上角起，`height` 是外面那层有多高。
    func move(to place: CGRect, in height: CGFloat) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        frame = CGRect(x: place.minX, y: height - place.maxY, width: place.width, height: place.height)
        for one in strips { one.layer.frame = CGRect(x: 0, y: place.height * (1 - one.to), width: place.width, height: place.height * (one.to - one.from)) }
        CATransaction.commit()
    }
}
/// 改已有的图时先画多大：能按原来的大小就按原来的。太长的按宽来，上下滚着看，不缩成一条线。
func opening(_ width: Int, _ height: Int, scale: CGFloat, in room: CGSize) -> CGFloat {
    let across = max(scale, CGFloat(width) / (room.width * 0.86)), all = max(across, CGFloat(height) / (room.height * 0.78))
    return all > across * 1.6 ? across : all
}
