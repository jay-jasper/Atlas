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
    /// 录像的封面。有它就是录像：标注换成剪辑，看大图换成播放。
    var film: CGImage?
    /// 跟着它的文件，例如录像旁边记着按键的那份，删的时候一起走。
    var partners: [URL] = []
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
    var said: String { didSet { speak(); describe() } }
    var wrong = false
    var noun = say("刚截的图", "Your capture")
    /// 鼠标停在上面，按钮才出来。
    var aimed = false { didSet { if aimed { fresh = false }; (row.isHidden, close.isHidden, needsDisplay) = (!aimed, !aimed, true) } }
    var file: () -> URL
    var moved: () -> Void = {}
    var left: () -> Void = {}
    var dragging: (Bool, Bool) -> Void = { _, _ in }
    var clicked: () -> Void = {}
    var swiped: (NSEvent) -> Void = { _ in }
    /// 右键的菜单：写什么，算按了哪个键。空的是分隔线。
    var choices: [(name: String, key: String, symbol: String)] = []
    private let press: (String) -> Void
    private let row = NSStackView()
    private var close = NSButton()
    private var names: [(String, () -> Void)] = []
    private var from: NSEvent?
    /// 刚放出来、刚说了新的话：字亮一会儿就收，平时只有图。
    private var fresh = false
    private func speak() {
        fresh = true
        needsDisplay = true
        let now = said
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in if let self, self.said == now { (self.fresh, self.needsDisplay) = (false, true) } }
    }

    init(_ image: CGImage, said: String, file: @escaping () -> URL, press: @escaping (String) -> Void) {
        (self.image, self.said, self.file, self.press) = (image, said, file, press)
        super.init(frame: CGRect(origin: .zero, size: cardSize(image)))
        wantsLayer = true
        layer?.cornerRadius = 12
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        layer?.borderWidth = 1
        layer?.borderColor = NSColor.white.withAlphaComponent(0.22).cgColor
        close = tile("xmark", "", say("收起", "Dismiss")) { press("x") }
        close.translatesAutoresizingMaskIntoConstraints = false
        speak()
        (row.spacing, row.translatesAutoresizingMaskIntoConstraints) = (6, false)
        for view in [row, close] { addSubview(view); view.isHidden = true }
        close.constraints.first { $0.firstAttribute == .height }?.constant = 24
        NSLayoutConstraint.activate([row.centerXAnchor.constraint(equalTo: centerXAnchor), row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -10), close.topAnchor.constraint(equalTo: topAnchor, constant: 6), close.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6)])
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { nil }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }

    func put(_ buttons: [(key: String, symbol: String, name: String)], _ press: @escaping (String) -> Void) {
        row.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for one in buttons { row.addArrangedSubview(knob(one.symbol, one.name, key: one.key == "d" ? "⌫" : one.key.uppercased(), wide: one.key == "a") { press(one.key) }) }
        // 全放上去也不能出小图的边
        let tight = buttons.count > 4
        row.spacing = tight ? 3 : 6
        row.addArrangedSubview(knob("ellipsis", say("更多", "More")) { [weak self] in self?.more() })
        if tight { for one in row.arrangedSubviews { one.constraints.first { $0.firstAttribute == .width && $0.constant == 30 }?.constant = 23 } }
        names = choices.filter { !$0.key.isEmpty }.map { one in (one.name, { press(one.key) }) }
        describe()
    }
    /// 接着画、接着剪的写着字，别的只有图标，停上去说名字和键。
    private func knob(_ symbol: String, _ name: String, key: String = "", wide: Bool = false, _ run: @escaping () -> Void) -> NSButton {
        let made = tile(symbol, "", name, tall: 30, run)
        made.toolTip = key.isEmpty ? name : "\(name)  \(key)"
        made.layer?.cornerRadius = 8
        made.layer?.backgroundColor = (wide ? NSColor.white : NSColor.white.withAlphaComponent(0.24)).cgColor
        var width: CGFloat = 30
        if wide {
            made.attributedTitle = NSAttributedString(string: name, attributes: [.font: NSFont.systemFont(ofSize: 12.5, weight: .semibold), .foregroundColor: NSColor.black])
            made.imagePosition = .noImage
            width = ceil(made.attributedTitle.size().width) + 24
        }
        made.constraints.first { $0.firstAttribute == .width }?.constant = width
        return made
    }
    private func more() {
        guard let event = NSApp.currentEvent, let menu = self.menu(for: event) else { return }
        menu.popUp(positioning: nil, at: CGPoint(x: bounds.midX, y: 44), in: self)
    }
    /// 按钮平时藏着，读屏软件从这里拿到同样的几件事。
    private func describe() {
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel(noun + (said.isEmpty ? "" : say("，", ", ") + said))
        setAccessibilityCustomActions(names.map { name, run in NSAccessibilityCustomAction(name: name) { run(); return true } })
    }
    override func draw(_: NSRect) {
        NSColor(white: 0.15, alpha: 1).setFill()
        bounds.fill()
        let scale = min(bounds.width / CGFloat(image.width), bounds.height / CGFloat(image.height))
        let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
        NSImage(cgImage: image, size: size).draw(in: CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
        if aimed {
            NSColor.black.withAlphaComponent(0.34).setFill()
            NSBezierPath(rect: bounds).fill()
            NSGradient(starting: .clear, ending: NSColor.black.withAlphaComponent(0.6))?.draw(in: CGRect(x: 0, y: bounds.height - 52, width: bounds.width, height: 52), angle: 90)
            NSGradient(starting: NSColor.black.withAlphaComponent(0.72), ending: .clear)?.draw(in: CGRect(x: 0, y: 0, width: bounds.width, height: 76), angle: 90)
        }
        guard !said.isEmpty, aimed || fresh || wrong else { return }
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
    /// 没拖走就是点了一下。
    override func mouseUp(with _: NSEvent) { if from != nil { from = nil; clicked() } }
    /// 只认触控板，鼠标滚轮没有手势，不会误关。
    override func scrollWheel(with event: NSEvent) { if event.phase != [] { swiped(event) } }
    override func menu(for _: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        for one in choices { menu.addItem(one.key.isEmpty ? .separator() : Choice(one.name, one.symbol) { [press] in press(one.key) }) }
        return menu
    }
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
        /// 正划着：手指走了多远，从哪开始。
        var (travel, home) = (CGPoint.zero, CGPoint.zero)
        init(_ view: CardView, _ panel: NSPanel, _ shot: CardShot, _ screen: NSScreen) { (self.view, self.panel, self.shot, self.screen) = (view, panel, shot, screen) }
    }
    var corner = "br", seconds = 5.0, buttons = "aps"
    private let ask: (String, CardShot) -> Void
    /// 新的在前。
    private var all: [Card] = []
    private var aimed: Card?
    private var watch: Timer?
    private let keys = LooseKeys()
    /// 收成一条时，角上只留这个。
    private var strip: NSPanel?
    /// 按空格看的大图。
    private var big: NSPanel?
    private let lastFile = dataFolder.appendingPathComponent("last-card.json")
    init(_ ask: @escaping (String, CardShot) -> Void) {
        self.ask = ask
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in self?.arrange() }
    }

    func add(_ shot: CardShot) throws {
        let image = try shot.film ?? Picture(shot.file).image(longest: 640)
        var press: (String) -> Void = { _ in }
        let view = CardView(image, said: shot.said, file: { shot.file }) { press($0) }
        let panel = CardPanel(contentRect: view.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (panel.contentView, panel.isOpaque, panel.backgroundColor, panel.hasShadow, panel.level) = (view, false, .clear, true, .statusBar)
        (panel.hidesOnDeactivate, panel.isReleasedWhenClosed, panel.animationBehavior) = (false, false, .none)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        let card = Card(view, panel, shot, mouseScreen)
        press = { [weak self, weak card] key in if let card { self?.press(key, card) } }
        if shot.film != nil { view.noun = say("刚录的", "Your recording") }
        view.file = { [weak card] in card?.shot.file ?? shot.file }
        view.moved = { [weak self, weak card] in self?.aim(card) }
        view.left = { [weak self, weak card] in if self?.aimed === card { self?.aim(nil) } }
        view.dragging = { [weak self, weak card] on, dropped in
            guard let self, let card else { return }
            card.held = on
            if on { self.aim(nil); card.timer?.invalidate() } else if dropped { self.close(card) } else { self.count(card) }
        }
        // 点一下就接着画；划走收起，往下划整叠收成一条
        view.clicked = { [weak self, weak card] in if let card { self?.press("a", card) } }
        view.swiped = { [weak self, weak card] event in if let card { self?.swipe(card, event) } }
        dress(card)
        unfold()
        all.insert(card, at: 0)
        if shot.film == nil { remember(shot) }
        arrange(new: card)
        count(card)
    }
    /// 刚才那张再放出来；还在就让它多留一会儿。
    func back() throws {
        if !all.isEmpty { unfold(); return all.forEach(count) }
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
        let film = card.shot.film != nil
        let known: [(key: String, symbol: String, name: String)] = [
            ("c", "doc.on.doc", say("复制", "Copy")),
            card.shot.kept ? ("s", "folder", say("在访达显示", "Show in Finder")) : ("s", "square.and.arrow.down", say("保存", "Save")),
            film ? ("a", "slider.horizontal.below.rectangle", say("剪辑", "Edit")) : ("a", "pencil.tip.crop.circle", say("标注", "Annotate")), ("p", "pin", say("贴在屏幕上", "Pin to screen")), ("u", "icloud.and.arrow.up", say("上传", "Upload")),
            ("d", "trash", say("移到废纸篓", "Move to Trash")),
        ].filter { !film || !"pu".contains($0.0) }
        let more = known.filter { $0.key != "u" || buttons.contains("u") }.map { ($0.name, $0.key, $0.symbol) }
        card.view.choices = more.dropLast() + [film ? (say("播放", "Play"), "v", "play") : (say("看大图", "View larger"), "v", "arrow.up.left.and.arrow.down.right"), ("", "", ""), (say("收起", "Dismiss"), "x", "xmark"), (say("全部收起", "Dismiss all"), "all", "xmark.square"), ("", "", "")] + more.suffix(1)
        card.view.put(buttons.compactMap { key in known.first { $0.key == String(key) } }) { [weak self, weak card] key in if let card { self?.press(key, card) } }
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
    func leaveSoon() { DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in if self?.all.isEmpty != false, self?.big == nil { exit(0) } } }
    private func count(_ card: Card) {
        card.timer?.invalidate()
        guard aimed !== card, !card.held, seconds > 0, strip == nil else { return } // 0 秒是一直留着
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
        shrink()
        guard let card else { return }
        card.timer?.invalidate()
        card.view.aimed = true
        keys.hold(buttons.map(String.init) + [" "]) { [weak self, weak card] key in if let card { self?.press(key, card) } }
        // 离开的消息有时收不到，占着用户的键不行，自己再看一眼
        watch = .scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in if self?.aimed?.panel.frame.contains(NSEvent.mouseLocation) == false { self?.aim(nil) } }
    }
    /// 手指往屏幕边上划是收起；往下划，整叠收成一条。没划够就弹回去。
    private func swipe(_ card: Card, _ event: NSEvent) {
        let way: CGFloat = event.isDirectionInvertedFromDevice ? 1 : -1
        if event.phase.contains(.began) { (card.travel, card.home) = (.zero, card.panel.frame.origin) }
        card.travel.x += event.scrollingDeltaX * way
        card.travel.y += event.scrollingDeltaY * way
        let (x, y) = (card.travel.x * (corner.hasSuffix("l") ? -1 : 1), card.travel.y)
        if event.phase.contains(.changed), x > abs(y) { card.panel.setFrameOrigin(CGPoint(x: card.home.x + card.travel.x, y: card.home.y)) }
        guard event.phase.contains(.ended) || event.phase.contains(.cancelled) else { return }
        switch swipeEnd(x, y, cancelled: event.phase.contains(.cancelled)) {
        case .away: close(card)
        case .down: fold()
        case nil: arrange()
        }
    }
    /// 整叠收成角上的一条，占着的键也还回去。点它就都回来。
    private func fold() {
        guard strip == nil, let screen = all.first?.screen else { return }
        aim(nil)
        let view = StripView(all.count, open: { [weak self] in self?.unfold(); self?.arrange() }, close: { [weak self] in self?.unfold(); self?.all.forEach { self?.close($0) } })
        let panel = CardPanel(contentRect: view.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (panel.contentView, panel.isOpaque, panel.backgroundColor, panel.hasShadow, panel.level, panel.hidesOnDeactivate, panel.isReleasedWhenClosed) = (view, false, .clear, true, .statusBar, false, false)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.setFrameOrigin(cardPlaces([view.frame.size], corner: corner, in: screen.visibleFrame)[0].origin)
        strip = panel
        for card in all { card.timer?.invalidate(); card.panel.orderOut(nil) }
        panel.orderFrontRegardless()
    }
    private func unfold() {
        guard let strip else { return }
        strip.orderOut(nil)
        self.strip = nil
        for card in all { card.panel.orderFrontRegardless(); count(card) }
    }
    /// 放大看一眼：离开小图、再按一次、点它一下，都没了。
    private func enlarge(_ card: Card) throws {
        let image = try Picture(card.shot.file).image(longest: 3000)
        let (room, scale) = (card.screen.visibleFrame, scaleOf(card.shot.file))
        let real = CGSize(width: CGFloat(image.width) / scale, height: CGFloat(image.height) / scale)
        let fit = min(1, room.width * 0.8 / real.width, room.height * 0.86 / real.height)
        let size = CGSize(width: real.width * fit, height: real.height * fit)
        let panel = CardPanel(contentRect: CGRect(x: room.midX - size.width / 2, y: room.midY - size.height / 2, width: size.width, height: size.height), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        (panel.contentView, panel.isOpaque, panel.backgroundColor, panel.hasShadow, panel.isReleasedWhenClosed, panel.hidesOnDeactivate) = (BigView(NSImage(cgImage: image, size: size)) { [weak self] in self?.shrink() }, false, .clear, true, false, false)
        // 比小图低一层，小图还在上面，键还能按
        panel.level = .init(NSWindow.Level.statusBar.rawValue - 1)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.orderFrontRegardless()
        big = panel
    }
    private func shrink() {
        guard let big else { return }
        big.orderOut(nil)
        self.big = nil
        leaveSoon()
    }
    private func press(_ key: String, _ card: Card) {
        func done(_ text: String, wrong: Bool = false) { (card.view.wrong, card.view.said) = (wrong, text) }
        do {
            let file = card.shot.file
            if big != nil { shrink(); if key == " " { return } }
            switch key {
            case " ", "v": if card.shot.film == nil { try enlarge(card) } else { NSWorkspace.shared.open(file) }
            case "all": all.forEach(close)
            case "c" where card.shot.film != nil:
                NSPasteboard.general.clearContents()
                NSPasteboard.general.writeObjects([file as NSURL])
                done(say("已复制", "Copied"))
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
                for one in card.shot.partners where FileManager.default.fileExists(atPath: one.path) { try FileManager.default.trashItem(at: one, resultingItemURL: nil) }
                if card.shot.film == nil { remember(nil) }
                close(card)
            default: close(card)
            }
        } catch { done(explain(error), wrong: true) }
    }
}

private final class BigView: NSImageView {
    private let gone: () -> Void
    init(_ picture: NSImage, _ gone: @escaping () -> Void) {
        self.gone = gone
        super.init(frame: CGRect(origin: .zero, size: picture.size))
        image = picture
    }
    required init?(coder: NSCoder) { nil }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func mouseDown(with _: NSEvent) { gone() }
}
enum Swipe { case away, down }
/// 松手时算什么。`x` 是往屏幕边上走了多远，`y` 是往下。
func swipeEnd(_ x: CGFloat, _ y: CGFloat, cancelled: Bool) -> Swipe? { cancelled ? nil : x > 50 && x > abs(y) ? .away : y > 40 && y > abs(x) ? .down : nil }

/// 收起来的一叠：写着有几张，点了就回来。
final class StripView: NSView {
    private let count: Int, open: () -> Void, close: () -> Void
    init(_ count: Int, open: @escaping () -> Void, close: @escaping () -> Void) {
        (self.count, self.open, self.close) = (count, open, close)
        super.init(frame: CGRect(x: 0, y: 0, width: 116, height: 30))
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel(words)
        toolTip = say("点一下放回来", "Click to bring them back")
    }
    required init?(coder: NSCoder) { nil }
    private var words: String { say("\(count) 张截图", count == 1 ? "1 capture" : "\(count) captures") }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func accessibilityPerformPress() -> Bool { open(); return true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
    override func mouseUp(with _: NSEvent) { open() }
    override func menu(for _: NSEvent) -> NSMenu? {
        let menu = NSMenu()
        menu.addItem(Choice(say("放回来", "Bring back"), "arrow.up.square", open))
        menu.addItem(Choice(say("全部收起", "Dismiss all"), "xmark.square", close))
        return menu
    }
    override func draw(_: NSRect) {
        NSColor(white: 0.15, alpha: 0.96).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 15, yRadius: 15).fill()
        let text = NSAttributedString(string: words, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor.white])
        let icon = NSImage(systemSymbolName: "photo.on.rectangle", accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 12, weight: .regular).applying(.init(paletteColors: [.white])))
        let wide = text.size().width + 22
        icon?.draw(in: CGRect(x: (bounds.width - wide) / 2, y: 8, width: 16, height: 14))
        text.draw(at: CGPoint(x: (bounds.width - wide) / 2 + 22, y: (bounds.height - text.size().height) / 2))
    }
}

/// 不带 ⌘ 的键，全局登记一小会儿。不用任何权限，用户在用的应用不会失去焦点。
final class LooseKeys {
    private var refs: [EventHotKeyRef] = []
    private var names: [String] = []
    private var run: (String) -> Void = { _ in }
    init() {
        var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, me in
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            let keys = Unmanaged<LooseKeys>.fromOpaque(me!).takeUnretainedValue()
            // 一个程序里不止一份，不是自己登记着的就让给别的
            guard !keys.refs.isEmpty, keys.names.indices.contains(Int(id.id)) else { return OSStatus(eventNotHandledErr) }
            keys.run(keys.names[Int(id.id)])
            return noErr
        }, 1, &kind, Unmanaged.passUnretained(self).toOpaque(), nil)
    }
    func hold(_ keys: [String], _ run: @escaping (String) -> Void) {
        release()
        (names, self.run) = (keys, run)
        let codes = letterCodes()
        for (n, key) in keys.enumerated() {
            var ref: EventHotKeyRef?
            guard let code = key == "d" ? UInt32(kVK_Delete) : key == " " ? UInt32(kVK_Space) : key == "esc" ? UInt32(kVK_Escape) : codes[key], RegisterEventHotKey(code, 0, EventHotKeyID(signature: 0x4154_4C53, id: UInt32(n)), GetApplicationEventTarget(), 0, &ref) == noErr, let ref else { continue }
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
