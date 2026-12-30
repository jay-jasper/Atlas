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
        toolTip = say("点一下，又能拖和点了", "Click to make it clickable again")
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel(say("让这张贴图能点", "Make this pin clickable"))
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
            NSAccessibilityCustomAction(name: say("关掉", "Close")) { [weak self] in self?.pin.dismiss(); return true },
            NSAccessibilityCustomAction(name: say("缩成小块或还原", "Shrink or restore")) { [weak self] in self?.fold(); return true },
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
            tell(["said": say("已存好", "Saved")])
        } catch { tell(["problem": explain(error)]) }
    }
    @objc func through() {
        pin.pass(true)
        tell(["said": say("鼠标会穿过它。点角上的小点就恢复", "Clicks now pass through. Click the dot in the corner to undo")])
    }
    @objc func annotate() { tell(["act": "a", "id": pin.id, "file": file(pin.id).path]) }
    @objc func read() { tell(["act": "t", "id": pin.id, "file": file(pin.id).path]) }
    @objc func fold() { pin.fold(at: middle) }
    @objc func half() { pin.alphaValue = pin.alphaValue < 0.9 ? 1 : 0.5; pin.remember() }
    @objc func dismissAll() { pins.values.forEach { $0.dismiss() } }
    @objc func gone() { pin.dismiss() }
    override func menu(for _: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        for (title, action, key) in [(say("标注", "Annotate"), #selector(annotate), ""), (say("认字", "Read text"), #selector(read), ""), (say("复制", "Copy"), #selector(copyImage), "c"), (say("保存", "Save"), #selector(store), "s"), (pin.small ? say("还原", "Restore") : say("缩成小块", "Shrink to a small block"), #selector(fold), ""), (say("原来的大小", "Actual size"), #selector(actual), ""), (say("半透明", "Half transparent"), #selector(half), ""), (say("让鼠标穿过", "Let clicks pass through"), #selector(through), ""), (say("关掉", "Close"), #selector(gone), "w"), (say("全部关掉", "Close all"), #selector(dismissAll), "")] {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.target = self
            if pin.small, action == #selector(actual) { continue }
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
} catch { give(up: say("贴图的清单读不出来：", "Couldn’t read the list of pins: ") + explain(error)) }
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
            else if let text = board.string(forType: .string), !text.isEmpty, let image = card(text) { try add(image, 2, at: nil) }
            else { throw Problem("剪贴板里没有图片或文字", "There’s no image or text on the clipboard") }
        case "back":
            guard let n = notes.indices.filter({ notes[$0].closed != nil }).max(by: { notes[$0].closed! < notes[$1].closed! }) else { throw Problem("没有关掉的贴图", "No closed pins") }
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
