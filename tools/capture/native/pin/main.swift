// 贴在屏幕上的图。一张都没有就退出，要用时工具再开。
import AppKit

/// 贴着的图记在哪：`pins/编号.png`，和一份清单。关掉的留最近 20 张，能找回。
struct Note: Codable {
    var id: String
    /// 屏幕上的位置，左下角起。
    var x, y, width, height: CGFloat
    var alpha: CGFloat = 1
    var closed: Date?
    /// 缩成小块时，还原以后的位置。没缩是空的。
    var full: CGRect?

    var frame: CGRect {
        get { CGRect(x: x, y: y, width: width, height: height) }
        // 小块挪到哪，还原就在哪
        set {
            full = full?.offsetBy(dx: newValue.midX - frame.midX, dy: newValue.midY - frame.midY)
            (x, y, width, height) = (newValue.minX, newValue.minY, newValue.width, newValue.height)
        }
    }
    static let block: CGFloat = 60
    /// 双击：缩成鼠标下面的一小块，再来一次还原。
    mutating func fold(at point: CGPoint) {
        if let open = full { full = nil; frame = open; return }
        let open = frame
        // 小块留在原来的图里面，不会跑到屏幕外
        let inside = { (p: CGFloat, low: CGFloat, high: CGFloat) in high - low <= Note.block ? (low + high) / 2 : min(max(p, low + Note.block / 2), high - Note.block / 2) }
        frame = CGRect(x: inside(point.x, open.minX, open.maxX) - Note.block / 2, y: inside(point.y, open.minY, open.maxY) - Note.block / 2, width: Note.block, height: Note.block)
        full = open
    }
}
let folder = dataFolder.appendingPathComponent("pins")
let listFile = folder.appendingPathComponent("list.json")
func load() throws -> [Note] {
    guard FileManager.default.fileExists(atPath: listFile.path) else { return [] }
    return try JSONDecoder().decode([Note].self, from: Data(contentsOf: listFile))
}
func file(_ id: String) -> URL { folder.appendingPathComponent("\(id).png") }
/// 把三种样子画成图放进 `folder` 看：平常、鼠标停着、小块。窗口不放出来。
func look(_ folder: String?) throws {
    guard let folder, let image = card(say("周三上午十点开会\n带上电脑", "Meeting on Wednesday at ten\nBring the laptop")) else { return }
    let size = CGSize(width: image.width / 2, height: image.height / 2)
    if let ink = inkCard("#3A9188") { try writePNG(ink, URL(fileURLWithPath: folder).appendingPathComponent("pin-ink.png"), scale: 2) }
    for (name, small, aimed) in [("plain", false, false), ("aimed", false, true), ("small", true, true)] {
        var note = Note(id: name, x: 0, y: 0, width: size.width, height: size.height)
        if small { note.fold(at: .zero) }
        let view = Pin(note, NSImage(cgImage: image, size: size)).contentView as! PinView
        view.aimed = aimed
        guard let bits = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
        view.cacheDisplay(in: view.bounds, to: bits)
        if let made = bits.cgImage { try writePNG(made, URL(fileURLWithPath: folder).appendingPathComponent("pin-\(name).png"), scale: 2) }
    }
}
/// 自检：缩成小块、挪走、还原。
func check() -> [String] {
    var wrong: [String] = []
    func same(_ got: CGRect?, _ want: CGRect?, _ what: String) { if got != want { wrong.append("\(what)：是 \(String(describing: got))，该是 \(String(describing: want))") } }
    var note = Note(id: "a", x: 100, y: 200, width: 400, height: 300)
    note.fold(at: CGPoint(x: 110, y: 350))
    same(note.frame, CGRect(x: 100, y: 320, width: 60, height: 60), "缩在鼠标下面，不出原来的图")
    note.frame = note.frame.offsetBy(dx: 50, dy: -20)
    if let data = try? JSONEncoder().encode(note), let read = try? JSONDecoder().decode(Note.self, from: data) { note = read } // 重启以后也一样
    note.fold(at: .zero)
    same(note.frame, CGRect(x: 150, y: 180, width: 400, height: 300), "还原到小块挪去的地方")
    same(note.full, nil, "还原以后")
    note.frame = CGRect(x: 0, y: 0, width: 20, height: 500)
    note.fold(at: CGPoint(x: 0, y: 0))
    same(note.frame, CGRect(x: -20, y: 0, width: 60, height: 60), "比小块还窄的图")
    // 色号才贴成色卡；往右转，左上角的到右上角
    for (text, want) in [("#FF8800", [255, 136, 0]), (" #f80\n", [255, 136, 0]), ("rgb(1, 2,3)", [1, 2, 3]), ("rgb(300,0,0)", nil), ("#ff88", nil), ("123456", nil), ("看 #FF8800", nil)] as [(String, [Int]?)] where inkIn(text) != want { wrong.append("色号认错了：\(text)") }
    let dot = CGContext(data: nil, width: 30, height: 20, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    dot.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1))
    dot.fill(CGRect(x: 0, y: 10, width: 10, height: 10))
    if let image = dot.makeImage(), let right = try? Shot(turned(image, 1), scale: 1), let left = try? Shot(turned(image, -1), scale: 1) {
        if [right.width, right.height, right.pixel(15, 5).r, right.pixel(5, 5).r, left.pixel(5, 25).r] != [20, 30, 255, 0, 255] { wrong.append("转错了方向") }
    } else { wrong.append("转不了") }
    return wrong
}

if CommandLine.arguments.dropFirst().first != "stay" { once(["count": { _ in try load().count { $0.closed == nil } }, "check": { args in try look(args.first); return check() }]) }

var notes: [Note] = []
var pins: [String: Pin] = [:]
func save() {
    let gone = notes.filter { $0.closed != nil }.sorted { $0.closed! > $1.closed! }.dropFirst(20).map(\.id)
    notes.removeAll { gone.contains($0.id) }
    gone.forEach { try? FileManager.default.removeItem(at: file($0)) }
    do { try JSONEncoder().encode(notes).write(to: listFile, options: .atomic) } catch { tell(["problem": explain(error)]) }
}

final class Pin: NSPanel {
    let id: String
    let image: NSImage
    let full: CGSize
    /// 鼠标穿过时，角上留一个能点的小点，点了就恢复。
    private var dot: NSPanel?
    /// 缩成了小块。
    private(set) var small: Bool
    override var canBecomeKey: Bool { true }
    init(_ note: Note, _ image: NSImage) {
        (id, self.image, full, small) = (note.id, image, image.size, note.full != nil)
        super.init(contentRect: CGRect(x: note.x, y: note.y, width: note.width, height: note.height), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (level, isOpaque, backgroundColor, hasShadow, hidesOnDeactivate, isReleasedWhenClosed) = (.floating, false, .clear, true, false, false)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        (alphaValue, animationBehavior) = (note.alpha, .none)
        let view = PinView(frame: CGRect(origin: .zero, size: frame.size))
        view.pin = self
        view.describe()
        contentView = view
    }
    override func constrainFrameRect(_ frame: NSRect, to _: NSScreen?) -> NSRect { frame }
    func remember() {
        guard let n = notes.firstIndex(where: { $0.id == id }) else { return }
        (notes[n].frame, notes[n].alpha) = (frame, alphaValue)
        later?.cancel()
        let job = DispatchWorkItem(block: save)
        later = job
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: job)
    }
    func fold(at point: CGPoint) {
        guard let n = notes.firstIndex(where: { $0.id == id }) else { return }
        notes[n].fold(at: point)
        small = notes[n].full != nil
        setFrame(notes[n].frame, display: true)
        contentView?.needsDisplay = true
        remember()
    }
    /// 以 `point` 为中心缩放，指针下面的那一点不动。
    func zoom(_ by: CGFloat, at point: NSPoint) {
        guard !small else { return }
        let ratio = min(max(frame.width * by / full.width, 0.1), 8)
        let width = full.width * ratio
        let real = width / frame.width
        setFrame(CGRect(x: point.x - (point.x - frame.minX) * real, y: point.y - (point.y - frame.minY) * real, width: width, height: full.height * ratio), display: true)
        remember()
    }
    func fade(_ by: CGFloat) {
        alphaValue = min(max(alphaValue + by, 0.15), 1)
        remember()
    }
    func pass(_ on: Bool) {
        ignoresMouseEvents = on
        if let dot { removeChildWindow(dot); dot.orderOut(nil) }
        dot = nil
        guard on else { return }
        let made = NSPanel(contentRect: CGRect(x: frame.maxX - 26, y: frame.maxY - 26, width: 22, height: 22), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (made.isOpaque, made.backgroundColor, made.hasShadow, made.hidesOnDeactivate, made.isReleasedWhenClosed, made.level) = (false, .clear, false, false, false, level)
        made.collectionBehavior = collectionBehavior
        made.contentView = DotView { [weak self] in self?.pass(false) }
        addChildWindow(made, ordered: .above)
        dot = made
    }
    func dismiss() {
        pass(false)
        orderOut(nil)
        pins[id] = nil
        if let n = notes.firstIndex(where: { $0.id == id }) { notes[n].closed = Date() }
        save()
        leaveSoon()
    }
}
final class DotView: NSView {
    private let run: () -> Void
    init(_ run: @escaping () -> Void) {
        self.run = run
        super.init(frame: CGRect(x: 0, y: 0, width: 22, height: 22))
        toolTip = say("点击以恢复拖动和点击", "Click to make it clickable again")
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel(say("恢复这张贴图的点击", "Make this pin clickable"))
    }
    required init?(coder: NSCoder) { nil }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func accessibilityPerformPress() -> Bool { run(); return true }
    override func mouseUp(with _: NSEvent) { run() }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
    override func draw(_: NSRect) {
        NSColor(white: 0.1, alpha: 0.8).setFill()
        NSBezierPath(ovalIn: bounds.insetBy(dx: 1, dy: 1)).fill()
        NSImage(systemSymbolName: "hand.tap", accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 11, weight: .regular).applying(.init(paletteColors: [.white])))?.draw(in: bounds.insetBy(dx: 5, dy: 4.5))
    }
}
/// 一张都没有了，过几秒退出；这几秒里又贴了就留下。
func leaveSoon() { DispatchQueue.main.asyncAfter(deadline: .now() + 5) { if pins.isEmpty { exit(0) } } }
private var later: DispatchWorkItem?

final class PinView: NSView {
    weak var pin: Pin!
    private var from: NSPoint?
    /// 鼠标停在上面，角上才有叉。
    fileprivate var aimed = false { didSet { needsDisplay = true } }
    private var cross: CGRect { CGRect(x: bounds.maxX - 24, y: bounds.maxY - 24, width: 18, height: 18) }
    override var acceptsFirstResponder: Bool { true }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with _: NSEvent) { aimed = true }
    override func mouseExited(with _: NSEvent) { aimed = false }
    /// 读屏软件看不见画出来的叉和双击，从这里拿到。
    func describe() {
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
        setAccessibilityLabel(say("贴图", "Pinned image"))
        setAccessibilityCustomActions([
            NSAccessibilityCustomAction(name: say("关闭", "Close")) { [weak self] in self?.pin.dismiss(); return true },
            NSAccessibilityCustomAction(name: say("缩小或还原", "Shrink or restore")) { [weak self] in self?.fold(); return true },
        ])
    }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func draw(_: NSRect) {
        let round: CGFloat = pin.small ? 12 : 4
        let shape = NSBezierPath(roundedRect: bounds, xRadius: round, yRadius: round)
        shape.addClip()
        NSGraphicsContext.current?.imageInterpolation = .high
        if pin.small {
            // 小块里放满中间那部分
            let by = max(bounds.width / pin.full.width, bounds.height / pin.full.height)
            let size = CGSize(width: pin.full.width * by, height: pin.full.height * by)
            pin.image.draw(in: CGRect(x: bounds.midX - size.width / 2, y: bounds.midY - size.height / 2, width: size.width, height: size.height))
        } else { pin.image.draw(in: bounds) }
        NSColor.black.withAlphaComponent(0.2).setStroke()
        shape.stroke()
        guard aimed else { return }
        NSColor(white: 0.1, alpha: 0.8).setFill()
        NSBezierPath(ovalIn: cross).fill()
        let lines = NSBezierPath()
        let arm = cross.insetBy(dx: 5.5, dy: 5.5)
        lines.move(to: CGPoint(x: arm.minX, y: arm.minY)); lines.line(to: CGPoint(x: arm.maxX, y: arm.maxY))
        lines.move(to: CGPoint(x: arm.minX, y: arm.maxY)); lines.line(to: CGPoint(x: arm.maxX, y: arm.minY))
        (lines.lineWidth, lines.lineCapStyle) = (1.5, .round)
        NSColor.white.setStroke()
        lines.stroke()
    }
    override func mouseDown(with event: NSEvent) {
        if cross.contains(convert(event.locationInWindow, from: nil)) { return pin.dismiss() }
        if event.clickCount == 2 { from = nil; return pin.fold(at: NSEvent.mouseLocation) }
        from = event.locationInWindow
        pin.makeKeyAndOrderFront(nil)
    }
    override func mouseDragged(with _: NSEvent) {
        guard let from else { return }
        let mouse = NSEvent.mouseLocation
        pin.setFrameOrigin(NSPoint(x: mouse.x - from.x, y: mouse.y - from.y))
    }
    override func mouseUp(with _: NSEvent) { if from != nil { from = nil; pin.remember() } }
    override func scrollWheel(with event: NSEvent) {
        let d = event.hasPreciseScrollingDeltas ? event.scrollingDeltaY / 200 : event.scrollingDeltaY / 12
        event.modifierFlags.contains(.option) ? pin.fade(d) : pin.zoom(exp(d), at: NSEvent.mouseLocation)
    }
    override func magnify(with event: NSEvent) { pin.zoom(1 + event.magnification, at: NSEvent.mouseLocation) }
    private var middle: NSPoint { NSPoint(x: pin.frame.midX, y: pin.frame.midY) }
    override func keyDown(with event: NSEvent) {
        let step: CGFloat = event.modifierFlags.contains(.shift) ? 10 : 1
        switch (event.keyCode, event.charactersIgnoringModifiers ?? "") {
        case (53, _), (51, _), (_, "x"): pin.dismiss()
        case (49, _): annotate()
        case (_, "1"): turnLeft()
        case (_, "2"): turnRight()
        case (123, _): shift(-step, 0)
        case (124, _): shift(step, 0)
        case (125, _): shift(0, -step)
        case (126, _): shift(0, step)
        case (_, "="), (_, "+"): pin.zoom(1.1, at: middle)
        case (_, "-"): pin.zoom(1 / 1.1, at: middle)
        case (_, "0"): actual()
        case (_, "c"): copyImage()
        default: break
        }
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard pin.isKeyWindow, event.modifierFlags.contains(.command) else { return false }
        switch event.charactersIgnoringModifiers {
        case "c": copyImage()
        case "w": pin.dismiss()
        case "s": store()
        default: return false
        }
        return true
    }
    private func shift(_ x: CGFloat, _ y: CGFloat) { pin.setFrameOrigin(NSPoint(x: pin.frame.minX + x, y: pin.frame.minY + y)); pin.remember() }
    @objc func actual() { pin.zoom(pin.full.width / pin.frame.width, at: middle) }
    @objc func copyImage() {
        guard let data = try? Data(contentsOf: file(pin.id)) else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setData(data, forType: .png)
        tell(["said": say("已复制", "Copied")])
    }
    @objc func store() {
        do {
            try keepShot(try bitmap(Data(contentsOf: file(pin.id))), scale: scaleOf(file(pin.id)))
            tell(["said": say("已保存", "Saved")])
        } catch { tell(["problem": explain(error)]) }
    }
    @objc func through() {
        pin.pass(true)
        tell(["said": say("点击将穿过贴图。点击角上的圆点可恢复。", "Clicks now pass through. Click the dot in the corner to undo.")])
    }
    @objc func annotate() { tell(["act": "a", "id": pin.id, "file": file(pin.id).path]) }
    @objc func read() { tell(["act": "t", "id": pin.id, "file": file(pin.id).path]) }
    @objc func turnLeft() { turn(-1) }
    @objc func turnRight() { turn(1) }
    private func turn(_ way: CGFloat) {
        guard !pin.small, let n = notes.firstIndex(where: { $0.id == pin.id }) else { return }
        do {
            let (url, old) = (file(pin.id), pin.frame)
            try writePNG(turned(bitmap(Data(contentsOf: url)), way), url, scale: scaleOf(url))
            // 绕着中心转
            notes[n].frame = CGRect(x: old.midX - old.height / 2, y: old.midY - old.width / 2, width: old.height, height: old.width)
            save()
            pin.pass(false)
            pin.orderOut(nil)
            show(notes[n])
            pins[notes[n].id]?.makeKey()
        } catch { tell(["problem": explain(error)]) }
    }
    @objc func fold() { pin.fold(at: middle) }
    @objc func half() { pin.alphaValue = pin.alphaValue < 0.9 ? 1 : 0.5; pin.remember() }
    @objc func dismissAll() { pins.values.forEach { $0.dismiss() } }
    @objc func gone() { pin.dismiss() }
    override func menu(for _: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        for (title, action, key, symbol) in [(say("标注", "Annotate"), #selector(annotate), "", "pencil.tip.crop.circle"), (say("识别文字", "Read text"), #selector(read), "", "text.viewfinder"), (say("复制", "Copy"), #selector(copyImage), "c", "doc.on.doc"), (say("保存", "Save"), #selector(store), "s", "square.and.arrow.down"), (pin.small ? say("还原", "Restore") : say("缩小为小块", "Shrink to a small tile"), #selector(fold), "", pin.small ? "arrow.up.left.and.arrow.down.right" : "arrow.down.right.and.arrow.up.left"), (say("实际大小", "Actual size"), #selector(actual), "", "1.magnifyingglass"), (say("向左旋转", "Rotate left"), #selector(turnLeft), "", "rotate.left"), (say("向右旋转", "Rotate right"), #selector(turnRight), "", "rotate.right"), (say("半透明", "Half transparent"), #selector(half), "", "circle.lefthalf.filled"), (say("允许点击穿过", "Let clicks pass through"), #selector(through), "", "cursorarrow.rays"), (say("关闭", "Close"), #selector(gone), "w", "xmark"), (say("全部关闭", "Close all"), #selector(dismissAll), "", "xmark.square")] {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.target = self
            picture(item, symbol)
            if pin.small, [#selector(actual), #selector(turnLeft), #selector(turnRight)].contains(action) { continue }
            menu.addItem(item)
        }
        return menu
    }
}
func show(_ note: Note) {
    guard let image = try? bitmap(Data(contentsOf: file(note.id))) else { return }
    let scale = scaleOf(file(note.id))
    let pin = Pin(note, NSImage(cgImage: image, size: CGSize(width: CGFloat(image.width) / scale, height: CGFloat(image.height) / scale)))
    // 那块屏幕拔掉了，就放回看得见的地方
    if !NSScreen.screens.contains(where: { $0.frame.insetBy(dx: 20, dy: 20).intersects(pin.frame) }) { pin.setFrameOrigin(NSPoint(x: mouseScreen.visibleFrame.midX - pin.frame.width / 2, y: mouseScreen.visibleFrame.midY - pin.frame.height / 2)) }
    pins[note.id] = pin
    pin.orderFrontRegardless()
}
/// `at` 是截下来时在屏幕上的位置，左上角起；没有就放在鼠标旁边。
/// `instead` 是标注完要换掉的那张，放在它现在的地方。
func add(_ image: CGImage, _ scale: CGFloat, at: [CGFloat]?, instead: String? = nil) throws {
    let id = UUID().uuidString
    try writePNG(image, file(id), scale: scale)
    var size = CGSize(width: CGFloat(image.width) / scale, height: CGFloat(image.height) / scale)
    var place: CGRect
    if let at, at.count == 4 { place = flip(CGRect(x: at[0], y: at[1], width: size.width, height: size.height)) } else {
        let (screen, mouse) = (mouseScreen.visibleFrame, NSEvent.mouseLocation)
        let fit = min(1, screen.width * 0.6 / size.width, screen.height * 0.6 / size.height)
        size = CGSize(width: size.width * fit, height: size.height * fit)
        place = CGRect(origin: CGPoint(x: min(max(mouse.x - size.width / 2, screen.minX), screen.maxX - size.width), y: min(max(mouse.y - size.height / 2, screen.minY), screen.maxY - size.height)), size: size)
    }
    if let instead, let old = notes.first(where: { $0.id == instead && $0.closed == nil }) {
        place = old.full ?? old.frame
        if let pin = pins[instead] { pin.dismiss() }
    }
    let note = Note(id: id, x: place.minX, y: place.minY, width: place.width, height: place.height)
    notes.append(note)
    save()
    show(note)
}
/// 转 90 度，1 是往右。
func turned(_ image: CGImage, _ way: CGFloat) throws -> CGImage {
    let (w, h) = (image.height, image.width)
    guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("图片太大", "The image is too large") }
    context.translateBy(x: CGFloat(w) / 2, y: CGFloat(h) / 2)
    context.rotate(by: -way * .pi / 2)
    context.draw(image, in: CGRect(x: -CGFloat(h) / 2, y: -CGFloat(w) / 2, width: CGFloat(h), height: CGFloat(w)))
    guard let made = context.makeImage() else { throw Problem("无法生成图片", "Couldn’t create the image") }
    return made
}
/// 文字只是一个色号：`#RGB`、`#RRGGBB`、`rgb(1, 2, 3)`。
func inkIn(_ text: String) -> [Int]? {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if text.wholeMatch(of: #/#([0-9a-f]{3}|[0-9a-f]{6})/#) != nil {
        let full = text.count == 4 ? text.dropFirst().map { "\($0)\($0)" }.joined() : String(text.dropFirst())
        return Int(full, radix: 16).map { [$0 >> 16, $0 >> 8 & 255, $0 & 255] }
    }
    guard let m = text.wholeMatch(of: #/rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)/#) else { return nil }
    let parts = [m.1, m.2, m.3].compactMap { Int($0) }
    return parts.allSatisfy { $0 < 256 } ? parts : nil
}
/// 色号贴成一张色卡：一大块颜色，下面两种写法。
func inkCard(_ text: String) -> CGImage? {
    guard let c = inkIn(text), let context = CGContext(data: nil, width: 360, height: 320, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    context.scaleBy(x: 2, y: 2)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    NSColor.white.setFill()
    CGRect(x: 0, y: 0, width: 180, height: 160).fill()
    NSColor(srgbRed: CGFloat(c[0]) / 255, green: CGFloat(c[1]) / 255, blue: CGFloat(c[2]) / 255, alpha: 1).setFill()
    CGRect(x: 0, y: 50, width: 180, height: 110).fill()
    NSAttributedString(string: String(format: "#%02X%02X%02X", c[0], c[1], c[2]), attributes: [.font: NSFont.monospacedSystemFont(ofSize: 15, weight: .semibold), .foregroundColor: NSColor.black]).draw(at: CGPoint(x: 12, y: 24))
    NSAttributedString(string: "rgb(\(c[0]), \(c[1]), \(c[2]))", attributes: [.font: NSFont.monospacedSystemFont(ofSize: 11, weight: .regular), .foregroundColor: NSColor(white: 0.4, alpha: 1)]).draw(at: CGPoint(x: 12, y: 8))
    return context.makeImage()
}
/// 文字排成一张卡片。
func card(_ text: String) -> CGImage? {
    let words = NSAttributedString(string: String(text.prefix(4000)), attributes: [.font: NSFont.systemFont(ofSize: 14), .foregroundColor: NSColor.black])
    let box = words.boundingRect(with: CGSize(width: 420, height: 2000), options: [.usesLineFragmentOrigin])
    let size = CGSize(width: ceil(box.width) + 28, height: ceil(box.height) + 24)
    guard let context = CGContext(data: nil, width: Int(size.width * 2), height: Int(size.height * 2), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    context.scaleBy(x: 2, y: 2)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    NSColor(red: 1, green: 0.97, blue: 0.82, alpha: 1).setFill()
    CGRect(origin: .zero, size: size).fill()
    words.draw(with: CGRect(x: 14, y: 12, width: size.width - 28, height: size.height - 24), options: [.usesLineFragmentOrigin])
    return context.makeImage()
}
do {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    notes = try load()
} catch { give(up: say("无法读取贴图列表：", "Couldn’t read the list of pins: ") + explain(error)) }
listen { message in
    do {
        switch message["do"] as? String {
        case "file":
            guard let path = message["file"] as? String else { return }
            let url = URL(fileURLWithPath: path)
            try add(Picture(url).image(), scaleOf(url), at: (message["at"] as? [Double])?.map { CGFloat($0) }, instead: message["instead"] as? String)
            // 只为交过来写的临时图，自己存好一份就不要了
            if message["temporary"] as? Bool == true { dropPass(url) }
        case "clipboard":
            let board = NSPasteboard.general
            if let url = (board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL])?.first, let picture = try? Picture(url) { try add(picture.image(), scaleOf(url), at: nil) }
            else if let data = board.data(forType: .png) ?? board.data(forType: .tiff) { try add(bitmap(data), NSScreen.main?.backingScaleFactor ?? 2, at: nil) }
            else if let text = board.string(forType: .string), !text.isEmpty, let image = inkCard(text) ?? card(text) { try add(image, 2, at: nil) }
            else { throw Problem("剪贴板中没有图片或文字", "There’s no image or text on the clipboard") }
        case "back":
            guard let n = notes.indices.filter({ notes[$0].closed != nil }).max(by: { notes[$0].closed! < notes[$1].closed! }) else { throw Problem("没有已关闭的贴图", "No closed pins") }
            notes[n].closed = nil
            if notes[n].full != nil { notes[n].fold(at: .zero) } // 找回来的不要是小块
            save()
            show(notes[n])
        case "click": pins.values.forEach { $0.pass(false) }
        case "hide":
            let any = pins.values.contains { $0.isVisible }
            pins.values.forEach { pin in
                if any { return pin.orderOut(nil) }
                pin.orderFrontRegardless()
                if pin.ignoresMouseEvents { pin.pass(true) }
            }
        default: break
        }
    } catch { tell(["problem": explain(error)]) }
    if pins.isEmpty { leaveSoon() }
} end: { save() }
notes.filter { $0.closed == nil }.forEach(show)
leaveSoon()
stay()
