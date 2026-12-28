import AppKit

/// 贴着的图记在哪：`pins/编号.png`，和一份清单。关掉的留最近 20 张，能找回。
struct Note: Codable {
    var id: String
    /// 屏幕上的位置，左下角起。
    var x, y, width, height: CGFloat
    var alpha: CGFloat = 1
    var closed: Date?
}
let folder = dataFolder.appendingPathComponent("pins")
let listFile = folder.appendingPathComponent("list.json")
func load() throws -> [Note] {
    guard FileManager.default.fileExists(atPath: listFile.path) else { return [] }
    return try JSONDecoder().decode([Note].self, from: Data(contentsOf: listFile))
}
func file(_ id: String) -> URL { folder.appendingPathComponent("\(id).png") }

if CommandLine.arguments.dropFirst().first != "stay" { once(["count": { _ in try load().count { $0.closed == nil } }]) }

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
    private var from: NSPoint?
    override var canBecomeKey: Bool { true }
    init(_ note: Note, _ image: NSImage) {
        (id, self.image, full) = (note.id, image, image.size)
        super.init(contentRect: CGRect(x: note.x, y: note.y, width: note.width, height: note.height), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (level, isOpaque, backgroundColor, hasShadow, hidesOnDeactivate, isReleasedWhenClosed) = (.floating, false, .clear, true, false, false)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        (alphaValue, animationBehavior) = (note.alpha, .none)
        let view = PinView(frame: CGRect(origin: .zero, size: frame.size))
        view.pin = self
        contentView = view
    }
    override func constrainFrameRect(_ frame: NSRect, to _: NSScreen?) -> NSRect { frame }
    func remember() {
        guard let n = notes.firstIndex(where: { $0.id == id }) else { return }
        (notes[n].x, notes[n].y, notes[n].width, notes[n].height, notes[n].alpha) = (frame.minX, frame.minY, frame.width, frame.height, alphaValue)
        later?.cancel()
        let job = DispatchWorkItem(block: save)
        later = job
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: job)
    }
    /// 以 `point` 为中心缩放，指针下面的那一点不动。
    func zoom(_ by: CGFloat, at point: NSPoint) {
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
    func dismiss() {
        orderOut(nil)
        pins[id] = nil
        if let n = notes.firstIndex(where: { $0.id == id }) { notes[n].closed = Date() }
        save()
    }
}
private var later: DispatchWorkItem?

final class PinView: NSView {
    weak var pin: Pin!
    private var from: NSPoint?
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func draw(_: NSRect) {
        let shape = NSBezierPath(roundedRect: bounds, xRadius: 4, yRadius: 4)
        shape.addClip()
        NSGraphicsContext.current?.imageInterpolation = .high
        pin.image.draw(in: bounds)
        NSColor.black.withAlphaComponent(0.2).setStroke()
        shape.stroke()
    }
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { return pin.dismiss() }
        from = event.locationInWindow
        pin.makeKeyAndOrderFront(nil)
    }
    override func mouseDragged(with _: NSEvent) {
        guard let from else { return }
        let mouse = NSEvent.mouseLocation
        pin.setFrameOrigin(NSPoint(x: mouse.x - from.x, y: mouse.y - from.y))
    }
    override func mouseUp(with _: NSEvent) { from = nil; pin.remember() }
    override func scrollWheel(with event: NSEvent) {
        let d = event.hasPreciseScrollingDeltas ? event.scrollingDeltaY / 200 : event.scrollingDeltaY / 12
        event.modifierFlags.contains(.option) ? pin.fade(d) : pin.zoom(exp(d), at: NSEvent.mouseLocation)
    }
    override func magnify(with event: NSEvent) { pin.zoom(1 + event.magnification, at: NSEvent.mouseLocation) }
    private var middle: NSPoint { NSPoint(x: pin.frame.midX, y: pin.frame.midY) }
    override func keyDown(with event: NSEvent) {
        let step: CGFloat = event.modifierFlags.contains(.shift) ? 10 : 1
        switch (event.keyCode, event.charactersIgnoringModifiers ?? "") {
        case (53, _), (51, _): pin.dismiss()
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
            tell(["said": say("已存到 图片/Atlas", "Saved to Pictures/Atlas")])
        } catch { tell(["problem": explain(error)]) }
    }
    @objc func through() {
        pin.ignoresMouseEvents = true
        tell(["said": say("鼠标会穿过它。想再点它，在 Atlas 里运行“让贴图能点”", "Clicks now pass through. Run “Make pins clickable” in Atlas to undo")])
    }
    @objc func half() { pin.alphaValue = pin.alphaValue < 0.9 ? 1 : 0.5; pin.remember() }
    @objc func dismissAll() { pins.values.forEach { $0.dismiss() } }
    @objc func gone() { pin.dismiss() }
    override func menu(for _: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        for (title, action, key) in [(say("复制", "Copy"), #selector(copyImage), "c"), (say("保存", "Save"), #selector(store), "s"), (say("原来的大小", "Actual size"), #selector(actual), ""), (say("半透明", "Half transparent"), #selector(half), ""), (say("让鼠标穿过", "Let clicks pass through"), #selector(through), ""), (say("关掉", "Close"), #selector(gone), "w"), (say("全部关掉", "Close all"), #selector(dismissAll), "")] {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.target = self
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
func add(_ image: CGImage, _ scale: CGFloat, at: [CGFloat]?) throws {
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
            try add(Picture(url).image(), scaleOf(url), at: (message["at"] as? [Double])?.map { CGFloat($0) })
        case "clipboard":
            let board = NSPasteboard.general
            if let url = (board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL])?.first, let picture = try? Picture(url) { try add(picture.image(), scaleOf(url), at: nil) }
            else if let data = board.data(forType: .png) ?? board.data(forType: .tiff) { try add(bitmap(data), NSScreen.main?.backingScaleFactor ?? 2, at: nil) }
            else if let text = board.string(forType: .string), !text.isEmpty, let image = card(text) { try add(image, 2, at: nil) }
            else { throw Problem("剪贴板里没有图片或文字", "There’s no image or text on the clipboard") }
        case "back":
            guard let n = notes.indices.filter({ notes[$0].closed != nil }).max(by: { notes[$0].closed! < notes[$1].closed! }) else { throw Problem("没有关掉的贴图", "No closed pins") }
            notes[n].closed = nil
            save()
            show(notes[n])
        case "click": pins.values.forEach { $0.ignoresMouseEvents = false }
        case "hide":
            let any = pins.values.contains { $0.isVisible }
            pins.values.forEach { any ? $0.orderOut(nil) : $0.orderFrontRegardless() }
        default: break
        }
    } catch { tell(["problem": explain(error)]) }
} end: { save() }
notes.filter { $0.closed == nil }.forEach(show)
stay()
