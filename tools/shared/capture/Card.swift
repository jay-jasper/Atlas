// 做完以后在屏幕角上留一张小图：能拖进别的应用；鼠标停上去，按上面写的键就能复制、标注、贴住。
// 从不抢焦点：窗口当不了键盘窗口，键是鼠标停着时临时登记的，一离开就还回去。
import AppKit
import Carbon.HIToolbox

struct CardShot {
    var file: URL
    /// 已经留在库里了；不是的话只是一张临时图。
    var kept: Bool
    /// 原来在屏幕上的位置，交给贴图用。
    var frame: [Double]
    /// 角上写的一句话，例如“已复制”。
    var said: String
}
/// 卡片放哪，新的最靠角，旧的往里推。左下角起算；放不下的不给位置。
func cardPlaces(_ sizes: [CGSize], corner: String, in area: CGRect) -> [CGRect] {
    let (edge, gap, top) = (CGFloat(16), CGFloat(10), corner.hasPrefix("t"))
    var used = edge
    var places: [CGRect] = []
    for size in sizes {
        guard places.isEmpty || used + size.height <= area.height - edge else { break }
        places.append(CGRect(x: corner.hasSuffix("l") ? area.minX + edge : area.maxX - edge - size.width, y: top ? area.maxY - used - size.height : area.minY + used, width: size.width, height: size.height))
        used += size.height + gap
    }
    return places
}
/// 卡片宽度固定，高度跟着图走，太长太扁的留边。
func cardSize(_ image: CGImage) -> CGSize { CGSize(width: 224, height: min(max(224 * CGFloat(image.height) / CGFloat(max(image.width, 1)), 112), 168).rounded()) }

private final class CardPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func constrainFrameRect(_ frame: NSRect, to _: NSScreen?) -> NSRect { frame }
}

final class CardView: NSView, NSDraggingSource {
    let image: CGImage
    var said: String { didSet { needsDisplay = true; describe() } }
    var wrong = false
    /// 鼠标停在上面，按钮才出来。
    var aimed = false { didSet { (row.isHidden, close.isHidden, needsDisplay) = (!aimed, !aimed, true) } }
    var file: () -> URL
    var moved: () -> Void = {}
    var left: () -> Void = {}
    var dragging: (Bool, Bool) -> Void = { _, _ in }
    private let row = NSStackView()
    private var close = NSButton()
    private var names: [(String, () -> Void)] = []
    private var from: NSEvent?

    init(_ image: CGImage, said: String, file: @escaping () -> URL, press: @escaping (String) -> Void) {
        (self.image, self.said, self.file) = (image, said, file)
        super.init(frame: CGRect(origin: .zero, size: cardSize(image)))
        wantsLayer = true
        layer?.cornerRadius = 12
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        layer?.borderWidth = 1
        layer?.borderColor = NSColor.white.withAlphaComponent(0.22).cgColor
        close = tile("xmark", "", say("收起", "Dismiss")) { press("x") }
        close.translatesAutoresizingMaskIntoConstraints = false
        (row.spacing, row.translatesAutoresizingMaskIntoConstraints) = (2, false)
        for view in [row, close] { addSubview(view); view.isHidden = true }
        close.constraints.first { $0.firstAttribute == .height }?.constant = 24
        NSLayoutConstraint.activate([row.centerXAnchor.constraint(equalTo: centerXAnchor), row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -6), close.topAnchor.constraint(equalTo: topAnchor, constant: 6), close.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6)])
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { nil }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }

    func put(_ buttons: [(key: String, symbol: String, name: String)], _ press: @escaping (String) -> Void) {
        row.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for one in buttons { row.addArrangedSubview(tile(one.symbol, one.key == "d" ? "⌫" : one.key.uppercased(), one.name) { press(one.key) }) }
        names = buttons.map { one in (one.name, { press(one.key) }) } + [(say("收起", "Dismiss"), { press("x") })]
        describe()
    }
    /// 按钮平时藏着，读屏软件从这里拿到同样的几件事。
    private func describe() {
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel(say("刚截的图", "Your capture") + (said.isEmpty ? "" : say("，", ", ") + said))
        setAccessibilityCustomActions(names.map { name, run in NSAccessibilityCustomAction(name: name) { run(); return true } })
    }
    override func draw(_: NSRect) {
        NSColor(white: 0.15, alpha: 1).setFill()
        bounds.fill()
        let scale = min(bounds.width / CGFloat(image.width), bounds.height / CGFloat(image.height))
        let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
        NSImage(cgImage: image, size: size).draw(in: CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
        if aimed {
            NSColor.black.withAlphaComponent(0.3).setFill()
            NSBezierPath(rect: bounds).fill()
            NSGradient(starting: NSColor.black.withAlphaComponent(0.72), ending: .clear)?.draw(in: CGRect(x: 0, y: 0, width: bounds.width, height: 76), angle: 90)
        }
        guard !said.isEmpty else { return }
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byTruncatingTail
        let words = NSAttributedString(string: said, attributes: [.font: NSFont.systemFont(ofSize: 11, weight: .medium), .foregroundColor: NSColor.white, .paragraphStyle: style])
        let wide = min(ceil(words.size().width), bounds.width - 60)
        let chip = CGRect(x: 8, y: bounds.height - 8 - 20, width: wide + 16, height: 20)
        (wrong ? NSColor(red: 0.7, green: 0.1, blue: 0.1, alpha: 0.95) : NSColor(white: 0.08, alpha: 0.82)).setFill()
        NSBezierPath(roundedRect: chip, xRadius: 10, yRadius: 10).fill()
        words.draw(in: CGRect(x: chip.minX + 8, y: chip.minY + 3, width: wide + 1, height: 15))
    }

    // 只认真的动了：卡片自己冒到鼠标下面时，用户正在打的字不能被抢走
    override func mouseMoved(with _: NSEvent) { moved() }
    override func mouseExited(with _: NSEvent) { left() }
    override func mouseDown(with event: NSEvent) { from = event }
    override func mouseDragged(with event: NSEvent) {
        guard let start = from, hypot(event.locationInWindow.x - start.locationInWindow.x, event.locationInWindow.y - start.locationInWindow.y) > 4 else { return }
        from = nil
        let item = NSDraggingItem(pasteboardWriter: file() as NSURL)
        let scale = min(120 / CGFloat(image.width), 90 / CGFloat(image.height))
        let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
        let at = convert(event.locationInWindow, from: nil)
        item.setDraggingFrame(CGRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height), contents: NSImage(cgImage: image, size: size))
        beginDraggingSession(with: [item], event: start, source: self)
        dragging(true, false)
    }
    /// 只给一份，库里的不搬走。
    func draggingSession(_: NSDraggingSession, sourceOperationMaskFor _: NSDraggingContext) -> NSDragOperation { .copy }
    func draggingSession(_: NSDraggingSession, endedAt _: NSPoint, operation: NSDragOperation) { dragging(false, operation != []) }
}

/// 全部卡片。`ask` 是要工具去做的：标注、贴住、上传。
final class Cards {
    private final class Card {
        let view: CardView, panel: NSPanel
        var shot: CardShot, screen: NSScreen, timer: Timer?, held = false
        init(_ view: CardView, _ panel: NSPanel, _ shot: CardShot, _ screen: NSScreen) { (self.view, self.panel, self.shot, self.screen) = (view, panel, shot, screen) }
    }
    var corner = "br", seconds = 5.0, buttons = "csad"
    private let ask: (String, CardShot) -> Void
    /// 新的在前。
    private var all: [Card] = []
    private var aimed: Card?
    private var watch: Timer?
    private let keys = LooseKeys()
    private let lastFile = dataFolder.appendingPathComponent("last-card.json")
    init(_ ask: @escaping (String, CardShot) -> Void) {
        self.ask = ask
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in self?.arrange() }
    }

    func add(_ shot: CardShot) throws {
        let image = try Picture(shot.file).image(longest: 640)
        var press: (String) -> Void = { _ in }
        let view = CardView(image, said: shot.said, file: { shot.file }) { press($0) }
        let panel = CardPanel(contentRect: view.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (panel.contentView, panel.isOpaque, panel.backgroundColor, panel.hasShadow, panel.level) = (view, false, .clear, true, .statusBar)
        (panel.hidesOnDeactivate, panel.isReleasedWhenClosed, panel.animationBehavior) = (false, false, .none)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        let card = Card(view, panel, shot, mouseScreen)
        press = { [weak self, weak card] key in if let card { self?.press(key, card) } }
        view.file = { [weak card] in card?.shot.file ?? shot.file }
        view.moved = { [weak self, weak card] in self?.aim(card) }
        view.left = { [weak self, weak card] in if self?.aimed === card { self?.aim(nil) } }
        view.dragging = { [weak self, weak card] on, dropped in
            guard let self, let card else { return }
            card.held = on
            if on { self.aim(nil); card.timer?.invalidate() } else if dropped { self.close(card) } else { self.count(card) }
        }
        dress(card)
        all.insert(card, at: 0)
        remember(shot)
        arrange(new: card)
        count(card)
    }
    /// 刚才那张再放出来；还在就让它多留一会儿。
    func back() throws {
        if !all.isEmpty { return all.forEach(count) }
        guard let data = try? Data(contentsOf: lastFile), let last = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let path = last["file"] as? String, FileManager.default.fileExists(atPath: path) else {
            throw Problem("刚才那张已经不在了", "The last capture is gone")
        }
        try add(CardShot(file: URL(fileURLWithPath: path), kept: last["kept"] as? Bool ?? false, frame: last["frame"] as? [Double] ?? [], said: ""))
    }
    private func remember(_ shot: CardShot?) {
        guard let shot else { try? FileManager.default.removeItem(at: lastFile); return }
        try? JSONSerialization.data(withJSONObject: ["file": shot.file.path, "kept": shot.kept, "frame": shot.frame]).write(to: lastFile)
    }
    private func dress(_ card: Card) {
        let known: [(key: String, symbol: String, name: String)] = [
            ("c", "doc.on.doc", say("复制", "Copy")),
            card.shot.kept ? ("s", "folder", say("在访达显示", "Show in Finder")) : ("s", "square.and.arrow.down", say("保存", "Save")),
            ("a", "pencil.tip.crop.circle", say("标注", "Annotate")), ("p", "pin", say("贴在屏幕上", "Pin to screen")), ("u", "icloud.and.arrow.up", say("上传", "Upload")),
            ("d", "trash", say("移到废纸篓", "Move to Trash")),
        ]
        card.view.put(known.filter { buttons.contains($0.key) }) { [weak self, weak card] key in if let card { self?.press(key, card) } }
    }
    /// 新的一来，旧的往里让；屏幕放不下的收掉最旧的。
    private func arrange(new: Card? = nil) {
        for card in all where !NSScreen.screens.contains(card.screen) { card.screen = mouseScreen }
        let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        for screen in Set(all.map(\.screen)) {
            let mine = all.filter { $0.screen == screen }
            let places = cardPlaces(mine.map(\.view.frame.size), corner: corner, in: screen.visibleFrame)
            for extra in mine.dropFirst(places.count) { close(extra) }
            for (card, place) in zip(mine, places) {
                if card === new {
                    card.panel.alphaValue = 0
                    card.panel.setFrame(calm ? place : place.offsetBy(dx: corner.hasSuffix("l") ? -24 : 24, dy: 0), display: true)
                    card.panel.orderFrontRegardless()
                }
                NSAnimationContext.runAnimationGroup { context in
                    (context.duration, context.timingFunction) = (calm ? 0.12 : 0.24, CAMediaTimingFunction(name: .easeOut))
                    card.panel.animator().alphaValue = 1
                    if calm { card.panel.setFrame(place, display: true) } else { card.panel.animator().setFrame(place, display: true) }
                }
            }
        }
    }
    private func close(_ card: Card) {
        guard let n = all.firstIndex(where: { $0 === card }) else { return }
        all.remove(at: n)
        card.timer?.invalidate()
        if aimed === card { aim(nil) }
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = 0.16
            card.panel.animator().alphaValue = 0
        }, completionHandler: { card.panel.orderOut(nil) })
        arrange()
        leaveSoon()
    }
    /// 没有卡片了，程序也不用留着。
    func leaveSoon() { DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in if self?.all.isEmpty != false { exit(0) } } }
    private func count(_ card: Card) {
        card.timer?.invalidate()
        guard aimed !== card, !card.held else { return }
        card.timer = .scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self, weak card] _ in if let card { self?.close(card) } }
    }
    private func aim(_ card: Card?) {
        guard aimed !== card, card?.held != true else { return }
        let old = aimed
        aimed = card
        old?.view.aimed = false
        if let old { count(old) }
        keys.release()
        watch?.invalidate()
        guard let card else { return }
        card.timer?.invalidate()
        card.view.aimed = true
        keys.hold(buttons.map(String.init)) { [weak self, weak card] key in if let card { self?.press(key, card) } }
        // 离开的消息有时收不到，占着用户的键不行，自己再看一眼
        watch = .scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in if self?.aimed?.panel.frame.contains(NSEvent.mouseLocation) == false { self?.aim(nil) } }
    }
    private func press(_ key: String, _ card: Card) {
        func done(_ text: String, wrong: Bool = false) { (card.view.wrong, card.view.said) = (wrong, text) }
        do {
            let file = card.shot.file
            switch key {
            case "c":
                try copyShot(Picture(file).image(), scale: scaleOf(file), file: file)
                done(say("已复制", "Copied"))
            case "s":
                if card.shot.kept { return NSWorkspace.shared.activateFileViewerSelecting([file]) }
                card.shot.file = try keepShot(Picture(file).image(), scale: scaleOf(file))
                card.shot.kept = true
                remember(card.shot)
                dress(card)
                done(say("已存好", "Saved"))
            case "a", "p", "u":
                close(card)
                ask(key, card.shot)
            case "d":
                if card.shot.kept { try FileManager.default.trashItem(at: file, resultingItemURL: nil) } else { try FileManager.default.removeItem(at: file) }
                remember(nil)
                close(card)
            default: close(card)
            }
        } catch { done(explain(error), wrong: true) }
    }
}

/// 不带 ⌘ 的键，全局登记一小会儿。不用任何权限，用户在用的应用不会失去焦点。
private final class LooseKeys {
    private var refs: [EventHotKeyRef] = []
    private var names: [String] = []
    private var run: (String) -> Void = { _ in }
    init() {
        var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, me in
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            let keys = Unmanaged<LooseKeys>.fromOpaque(me!).takeUnretainedValue()
            if keys.names.indices.contains(Int(id.id)) { keys.run(keys.names[Int(id.id)]) }
            return noErr
        }, 1, &kind, Unmanaged.passUnretained(self).toOpaque(), nil)
    }
    func hold(_ keys: [String], _ run: @escaping (String) -> Void) {
        release()
        (names, self.run) = (keys, run)
        let codes = letterCodes()
        for (n, key) in keys.enumerated() {
            var ref: EventHotKeyRef?
            guard let code = key == "d" ? UInt32(kVK_Delete) : codes[key], RegisterEventHotKey(code, 0, EventHotKeyID(signature: 0x4154_4C53, id: UInt32(n)), GetApplicationEventTarget(), 0, &ref) == noErr, let ref else { continue }
            refs.append(ref)
        }
    }
    func release() {
        refs.forEach { UnregisterEventHotKey($0) }
        refs = []
    }
}
/// 现在的键盘布局上，哪个键是哪个字母。
func letterCodes() -> [String: UInt32] {
    guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return [:] }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    return data.withUnsafeBytes { bytes in
        var found: [String: UInt32] = [:]
        for code in UInt16(0)..<50 {
            var (dead, count, text) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
            UCKeyTranslate(bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress!, code, UInt16(kUCKeyActionDown), 0, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &count, &text)
            let letter = String(utf16CodeUnits: text, count: count)
            if count == 1, found[letter] == nil { found[letter] = UInt32(code) }
        }
        return found
    }
}
