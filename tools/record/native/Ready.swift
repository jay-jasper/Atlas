// 开录前：屏幕上先摆好要录的那块，下边一条能换录什么、哪个麦克风、哪个摄像头。按 ↩ 才开始。
import AVFoundation
import AppKit

enum Scope: String, CaseIterable {
    case area, window, screen
    var name: String { self == .area ? say("区域", "Area") : self == .window ? say("窗口", "Window") : say("屏幕", "Screen") }
    var symbol: String { self == .area ? "rectangle.dashed" : self == .window ? "macwindow" : "display" }
}
/// 要录的那块。`area` 是屏幕坐标，左下角起；录窗口时是它现在在的地方。
struct Target {
    var kind: Scope, area: CGRect, window: CGWindowID = 0
    var screen: NSScreen { NSScreen.screens.max { $0.frame.intersection(area).area < $1.frame.intersection(area).area } ?? mouseScreen }
}
struct OpenWindow { let id: CGWindowID, frame: CGRect, name: String }
/// 现在开着的窗口，前面的在前。
func openWindows() -> [OpenWindow] {
    (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).compactMap { one in
        guard one[kCGWindowLayer as String] as? Int == 0, one[kCGWindowOwnerPID as String] as? pid_t != getpid(), let id = one[kCGWindowNumber as String] as? CGWindowID,
              let b = one[kCGWindowBounds as String] as? [String: CGFloat], let w = b["Width"], let h = b["Height"], w > 60, h > 60 else { return nil }
        return OpenWindow(id: id, frame: flip(CGRect(x: b["X"]!, y: b["Y"]!, width: w, height: h)), name: one[kCGWindowOwnerName as String] as? String ?? "")
    }
}
/// 拖住框的哪里。`x`、`y` 是 -1、0、1，都是 0 就是整个挪。
struct Grip: Equatable { var x: Int, y: Int }
func grip(_ p: CGPoint, _ box: CGRect, reach: CGFloat = 9) -> Grip? {
    guard box.insetBy(dx: -reach, dy: -reach).contains(p) else { return nil }
    let near = { (v: CGFloat, low: CGFloat, high: CGFloat) in abs(v - low) <= reach ? -1 : abs(v - high) <= reach ? 1 : 0 }
    return Grip(x: near(p.x, box.minX, box.maxX), y: near(p.y, box.minY, box.maxY))
}
let smallest: CGFloat = 60
/// 拖了 `by` 以后的框：不出屏幕，不小于最小。
func dragged(_ box: CGRect, _ hold: Grip, _ by: CGSize, in room: CGRect) -> CGRect {
    if hold == Grip(x: 0, y: 0) {
        return CGRect(x: min(max(box.minX + by.width, room.minX), room.maxX - box.width), y: min(max(box.minY + by.height, room.minY), room.maxY - box.height), width: box.width, height: box.height)
    }
    var (l, r, b, t) = (box.minX, box.maxX, box.minY, box.maxY)
    if hold.x < 0 { l = min(max(l + by.width, room.minX), r - smallest) } else if hold.x > 0 { r = max(min(r + by.width, room.maxX), l + smallest) }
    if hold.y < 0 { b = min(max(b + by.height, room.minY), t - smallest) } else if hold.y > 0 { t = max(min(t + by.height, room.maxY), b + smallest) }
    return CGRect(x: l, y: b, width: r - l, height: t - b)
}
/// 换成想要的大小，中心不动，放不下就往里挪。
func sized(_ box: CGRect, _ size: CGSize, in room: CGRect) -> CGRect {
    let size = CGSize(width: min(size.width, room.width), height: min(size.height, room.height))
    return CGRect(x: min(max(box.midX - size.width / 2, room.minX), room.maxX - size.width), y: min(max(box.midY - size.height / 2, room.minY), room.maxY - size.height), width: size.width, height: size.height).integral
}

/// 麦克风：开录前看有没有声音，录的时候交出去写。
final class Voice: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
    private let session = AVCaptureSession()
    private(set) var level: Float = -160
    /// 到现在最响的一下。一直没有就是麦克风没声音。
    private(set) var most: Float = -160
    private let heard: (CMSampleBuffer) -> Void
    init(_ id: String, _ heard: @escaping (CMSampleBuffer) -> Void = { _ in }) throws {
        self.heard = heard
        guard let device = microphones().first(where: { $0.uniqueID == id }) ?? AVCaptureDevice.default(for: .audio) else { throw Problem("没有找到麦克风", "No microphone found") }
        super.init()
        let (input, output) = (try AVCaptureDeviceInput(device: device), AVCaptureAudioDataOutput())
        guard session.canAddInput(input), session.canAddOutput(output) else { throw Problem("“\(device.localizedName)”目前不可用", "“\(device.localizedName)” isn’t available right now") }
        session.addInput(input)
        output.setSampleBufferDelegate(self, queue: DispatchQueue(label: "voice"))
        session.addOutput(output)
        DispatchQueue.global(qos: .userInitiated).async { [session] in session.startRunning() }
    }
    func captureOutput(_: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        level = connection.audioChannels.map(\.averagePowerLevel).max() ?? -160
        most = max(most, level)
        heard(buffer)
    }
    func stop() { DispatchQueue.global().async { [session] in session.stopRunning() } }
}
/// 0 到 1，说话大概在中间。
func loud(_ level: Float) -> CGFloat { CGFloat(min(max((level + 55) / 50, 0), 1)) }

/// 点了就做一件事的按钮，不抢焦点。
final class Knob: NSButton {
    private var run: (NSView) -> Void = { _ in }
    convenience init(_ symbol: String, _ title: String = "", name: String, _ run: @escaping (NSView) -> Void) {
        self.init(title: title, target: nil, action: nil)
        self.run = run
        (target, action, isBordered, refusesFirstResponder, toolTip, contentTintColor) = (self, #selector(go), false, true, name, .white)
        setAccessibilityLabel(name)
        show(symbol, title)
        heightAnchor.constraint(equalToConstant: 32).isActive = true
    }
    func show(_ symbol: String, _ title: String = "", strong: Bool = false, faint: Bool = false) {
        image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 14, weight: strong ? .semibold : .regular))
        (imagePosition, imageHugsTitle, alphaValue) = (title.isEmpty ? .imageOnly : .imageLeading, true, faint ? 0.6 : 1)
        attributedTitle = NSAttributedString(string: title.isEmpty ? "" : " " + (title.count > 14 ? title.prefix(13) + "…" : title), attributes: [.font: NSFont.systemFont(ofSize: 13, weight: strong ? .semibold : .regular), .foregroundColor: NSColor.white])
    }
    @objc private func go() { run(self) }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
}
/// 音量：几根小条跟着声音亮。
final class Meter: NSView {
    var value: CGFloat = 0 { didSet { if abs(oldValue - value) > 0.02 { needsDisplay = true } } }
    override var intrinsicContentSize: NSSize { NSSize(width: 34, height: 14) }
    override func draw(_: NSRect) {
        for n in 0..<6 {
            (value * 6 > CGFloat(n) + 0.2 ? (n < 5 ? NSColor.systemGreen : .systemOrange) : NSColor.white.withAlphaComponent(0.22)).setFill()
            NSBezierPath(roundedRect: CGRect(x: CGFloat(n) * 6, y: 0, width: 3, height: bounds.height), xRadius: 1.5, yRadius: 1.5).fill()
        }
    }
}
/// 深色玻璃的一条，里面横着排。
func glassBar(_ views: [NSView]) -> (NSVisualEffectView, NSStackView) {
    let glass = NSVisualEffectView()
    (glass.material, glass.state, glass.wantsLayer, glass.appearance) = (.hudWindow, .active, true, NSAppearance(named: .darkAqua))
    glass.layer?.cornerRadius = 14
    glass.layer?.cornerCurve = .continuous
    glass.layer?.masksToBounds = true
    let stack = NSStackView(views: views)
    (stack.spacing, stack.edgeInsets) = (12, NSEdgeInsets(top: 7, left: 16, bottom: 7, right: 10))
    (stack.autoresizingMask, stack.translatesAutoresizingMaskIntoConstraints) = ([.width, .height], true) // 不然它不听给的大小
    glass.addSubview(stack)
    return (glass, stack)
}
func hairline() -> NSView {
    let line = NSView()
    line.wantsLayer = true
    line.layer?.backgroundColor = NSColor.white.withAlphaComponent(0.18).cgColor
    line.widthAnchor.constraint(equalToConstant: 1).isActive = true
    line.heightAnchor.constraint(equalToConstant: 20).isActive = true
    return line
}

/// 盖在一块屏幕上：要录的亮着，别的暗下去。
final class Aim: NSView {
    private unowned let ready: Ready
    private let place: CGRect
    private var (hold, from, old, moved): (Grip?, CGPoint, CGRect?, Bool) = (nil, .zero, nil, false)
    private lazy var size = Knob("chevron.down", name: say("更改大小", "Change size")) { [unowned self] in self.ready.sizes($0) }
    init(_ ready: Ready, _ place: CGRect) {
        (self.ready, self.place) = (ready, place)
        super.init(frame: CGRect(origin: .zero, size: place.size))
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self))
        size.wantsLayer = true
        size.layer?.cornerRadius = 8
        size.layer?.backgroundColor = NSColor(white: 0.1, alpha: 0.85).cgColor
        size.imagePosition = .imageTrailing
        size.isHidden = true
        addSubview(size)
    }
    required init?(coder: NSCoder) { nil }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    /// 这块屏上亮着的地方。
    private var light: CGRect? { ready.shown.map { $0.intersection(place) }.flatMap { $0.isEmpty ? nil : $0.offsetBy(dx: -place.minX, dy: -place.minY) } }
    func refresh() {
        needsDisplay = true
        window?.invalidateCursorRects(for: self)
        guard ready.kind == .area, let light, let box = ready.shown else { return size.isHidden = true }
        let scale = ready.target.screen.backingScaleFactor
        size.show("chevron.down", "\(Int((box.width * scale).rounded())) × \(Int((box.height * scale).rounded()))")
        size.imagePosition = .imageTrailing
        size.sizeToFit()
        let wide = size.fittingSize.width + 16
        let above = light.maxY + 40 < bounds.height
        size.frame = CGRect(x: min(max(light.minX, 6), bounds.width - wide - 6), y: above ? light.maxY + 6 : light.maxY - 38, width: wide, height: 32)
        size.isHidden = false
    }
    override func resetCursorRects() {
        addCursorRect(bounds, cursor: ready.kind == .area ? .crosshair : .pointingHand)
        guard ready.kind == .area, let light else { return }
        addCursorRect(light.insetBy(dx: 9, dy: 9), cursor: .openHand)
        for x in [-1, 1] { addCursorRect(CGRect(x: (x < 0 ? light.minX : light.maxX) - 9, y: light.minY + 9, width: 18, height: max(1, light.height - 18)), cursor: .resizeLeftRight) }
        for y in [-1, 1] { addCursorRect(CGRect(x: light.minX + 9, y: (y < 0 ? light.minY : light.maxY) - 9, width: max(1, light.width - 18), height: 18), cursor: .resizeUpDown) }
    }
    override func draw(_: NSRect) {
        let shade = NSBezierPath(rect: bounds)
        if let light { shade.append(NSBezierPath(roundedRect: light, xRadius: ready.kind == .window ? 10 : 0, yRadius: ready.kind == .window ? 10 : 0)) }
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.42).setFill()
        shade.fill()
        guard let light else { return words() }
        // 亮着的地方也要接得到鼠标
        NSColor.black.withAlphaComponent(0.004).setFill()
        light.fill()
        NSColor.white.setStroke()
        let edge = NSBezierPath(roundedRect: light.insetBy(dx: ready.kind == .screen ? 1.5 : -0.75, dy: ready.kind == .screen ? 1.5 : -0.75), xRadius: ready.kind == .window ? 10 : 0, yRadius: ready.kind == .window ? 10 : 0)
        edge.lineWidth = ready.kind == .screen ? 3 : 1.5
        edge.stroke()
        guard ready.kind == .area else { return }
        for x in [light.minX, light.midX, light.maxX] {
            for y in [light.minY, light.midY, light.maxY] where !(x == light.midX && y == light.midY) {
                let dot = NSBezierPath(ovalIn: CGRect(x: x - 5, y: y - 5, width: 10, height: 10))
                NSColor.white.setFill()
                dot.fill()
                NSColor.black.withAlphaComponent(0.35).setStroke()
                dot.lineWidth = 0.5
                dot.stroke()
            }
        }
    }
    /// 还没挑好时写一句该怎么做。
    private func words() {
        guard ready.shown == nil, place == ready.home.frame else { return }
        let text = NSAttributedString(string: ready.kind == .window ? say("点击要录制的窗口", "Click the window to record") : say("拖动以选择录制区域", "Drag to select the area to record"), attributes: [.font: NSFont.systemFont(ofSize: 22, weight: .semibold), .foregroundColor: NSColor.white])
        text.draw(at: CGPoint(x: bounds.midX - text.size().width / 2, y: bounds.midY))
    }
    private func at(_ event: NSEvent) -> CGPoint { CGPoint(x: event.locationInWindow.x + place.minX, y: event.locationInWindow.y + place.minY) }
    override func mouseMoved(with event: NSEvent) { ready.hover(at(event)) }
    override func mouseDown(with event: NSEvent) {
        window?.makeKey()
        (from, old, moved) = (at(event), ready.box, false)
        guard ready.kind == .area else { return ready.hover(from) }
        hold = ready.box.flatMap { grip(from, $0) }
        if event.clickCount == 2, hold == Grip(x: 0, y: 0) { ready.go() }
    }
    override func mouseDragged(with event: NSEvent) {
        guard ready.kind == .area else { return }
        let p = at(event)
        moved = moved || hypot(p.x - from.x, p.y - from.y) > 4
        guard moved else { return }
        if let hold, let old { return ready.box = dragged(old, hold, CGSize(width: p.x - from.x, height: p.y - from.y), in: place).integral }
        ready.box = CGRect(x: min(from.x, p.x), y: min(from.y, p.y), width: abs(p.x - from.x), height: abs(p.y - from.y)).intersection(place).integral
    }
    override func mouseUp(with event: NSEvent) {
        if ready.kind != .area { ready.choose(at(event)); if event.clickCount == 2 { ready.go() }; return }
        // 太小的是手抖，原来的框还在
        if moved, let box = ready.box, box.width < smallest || box.height < smallest { ready.box = old }
        (hold, moved) = (nil, false)
    }
    override func keyDown(with event: NSEvent) {
        let far: CGFloat = event.modifierFlags.contains(.shift) ? 10 : 1
        let arrows: [UInt16: CGSize] = [123: CGSize(width: -far, height: 0), 124: CGSize(width: far, height: 0), 125: CGSize(width: 0, height: -far), 126: CGSize(width: 0, height: far)]
        switch event.keyCode {
        case 53: ready.leave()
        case 36, 76: ready.go()
        case 48: ready.kind = Scope.allCases[((Scope.allCases.firstIndex(of: ready.kind) ?? 0) + (event.modifierFlags.contains(.shift) ? 2 : 1)) % 3]
        case let code where arrows[code] != nil:
            guard ready.kind == .area, let box = ready.box else { return }
            let by = arrows[code]!
            // ⌘ 是改大小：右边和下边动
            ready.box = event.modifierFlags.contains(.command) ? dragged(box, Grip(x: by.width != 0 ? 1 : 0, y: by.height != 0 ? -1 : 0), by, in: ready.target.screen.frame) : dragged(box, Grip(x: 0, y: 0), by, in: ready.target.screen.frame)
        default:
            if let n = Int(event.charactersIgnoringModifiers ?? ""), (1...3).contains(n) { ready.kind = Scope.allCases[n - 1] }
        }
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard (123...126).contains(event.keyCode), window?.isKeyWindow == true else { return false }
        keyDown(with: event)
        return true
    }
}

final class Ready: NSObject {
    var kind: Scope { didSet { refresh() } }
    /// 要录的一块。记着上次的，下次原样摆出来。
    var box: CGRect? { didSet { refresh() } }
    /// 点过的窗口，和鼠标正指着的。
    private var (picked, pointed): (OpenWindow?, OpenWindow?)
    private var chosenScreen: NSScreen
    /// 开的时候鼠标在哪块屏，提示和下面那条都在那块。
    let home = mouseScreen
    private(set) var options: [String: Any]
    private var covers: [Cover] = []
    private let bar = Cover(.zero, level: .init(92))
    private var kinds: [(Scope, Knob)] = []
    private var mic: Knob!, camera: Knob!, sound: Knob!, start: Knob!
    private let meter = Meter()
    private var (voice, clock): (Voice?, Timer?)
    private let then: (Target, [String: Any]) -> Void
    private let windows: [OpenWindow]

    init(_ kind: Scope, _ options: [String: Any], windows: [OpenWindow] = openWindows(), then: @escaping (Target, [String: Any]) -> Void) {
        (self.kind, self.options, self.then, self.windows, chosenScreen) = (kind, options, then, windows, home)
        if let last = options["area"] as? [Double], last.count == 4 {
            let area = CGRect(x: last[0], y: last[1], width: last[2], height: last[3])
            // 那块屏幕拔掉了，或者变小了，就不用旧的
            if NSScreen.screens.contains(where: { $0.frame.insetBy(dx: -1, dy: -1).contains(area) }), area.width >= smallest, area.height >= smallest { box = area }
        }
        super.init()
    }
    /// 现在亮着哪。
    var shown: CGRect? { kind == .area ? box : kind == .window ? (picked ?? pointed)?.frame : chosenScreen.frame }
    var target: Target { Target(kind: kind, area: shown ?? .zero, window: kind == .window ? (picked?.id ?? 0) : 0) }

    func open() {
        for screen in NSScreen.screens {
            let cover = Cover(screen.frame, level: .init(90))
            let view = Aim(self, screen.frame)
            cover.contentView = view
            cover.orderFrontRegardless()
            covers.append(cover)
            if screen == home { cover.makeKey(); cover.makeFirstResponder(view) }
        }
        makeBar()
        bar.orderFrontRegardless()
        listenIn()
        see()
        clock = .scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in self?.meter.value = loud(self?.voice?.level ?? -160) }
    }
    /// 下面那条。
    @discardableResult func makeBar() -> NSView {
        kinds = Scope.allCases.enumerated().map { n, one in (one, Knob(one.symbol, one.name, name: "\(one.name)  \(n + 1)") { [weak self] _ in self?.kind = one }) }
        mic = Knob("mic", name: say("麦克风", "Microphone")) { [weak self] in self?.microphones($0) }
        camera = Knob("person.crop.circle", name: say("摄像头", "Camera")) { [weak self] in self?.cameras($0) }
        sound = Knob("speaker.wave.2", name: say("电脑的声音", "Computer audio")) { [weak self] _ in
            guard let self else { return }
            options["sound"] = !(options["sound"] as? Bool ?? true)
            refresh()
        }
        start = Knob("record.circle", say("开始", "Record"), name: say("开始录制  ↩", "Record  ↩")) { [weak self] _ in self?.go() }
        let close = Knob("xmark", name: say("取消  ⎋", "Cancel  ⎋")) { [weak self] _ in self?.leave() }
        let (glass, stack) = glassBar(kinds.map(\.1) + [hairline(), mic, meter, camera, sound, hairline(), start, close])
        bar.contentView = glass
        (bar.hasShadow, bar.isMovableByWindowBackground, bar.becomesKeyOnlyIfNeeded) = (true, true, true)
        self.stack = stack
        refresh()
        return glass
    }
    private weak var stack: NSStackView?
    private func refresh() {
        covers.forEach { ($0.contentView as? Aim)?.refresh() }
        guard let stack else { return }
        for (one, knob) in kinds { knob.show(one.symbol, one.name, strong: one == kind, faint: one != kind) }
        let on = { (key: String) in !(self.options[key] as? String ?? "").isEmpty }
        let name = { (key: String, all: [AVCaptureDevice]) in all.first { $0.uniqueID == self.options[key] as? String }?.localizedName ?? say("所选设备未连接", "Not connected") }
        mic.show(on("mic") ? "mic.fill" : "mic.slash", on("mic") ? name("mic", Tool.microphones()) : say("不录麦克风", "No microphone"), faint: !on("mic"))
        meter.isHidden = !on("mic")
        let bubble = on("camera")
        camera.show(bubble ? "person.crop.circle.fill" : "person.crop.circle", bubble ? name("camera", Tool.cameras()) : say("不录摄像头", "No camera"), faint: !bubble)
        camera.toolTip = bubble ? say("摄像头画面会录制在小窗所在的位置，超出范围时会移到边缘。录制后仍可移动。", "The camera is recorded where the bubble is, and moved to the edge if it’s outside the picture. You can still move it afterwards.") : say("摄像头", "Camera")
        let heard = options["sound"] as? Bool ?? true
        sound.show(heard ? "speaker.wave.2.fill" : "speaker.slash", faint: !heard)
        sound.toolTip = heard ? say("正在录制电脑的声音，点击以关闭", "Recording computer audio. Click to turn off.") : say("未录制电脑的声音，点击以打开", "Computer audio is off. Click to turn on.")
        start.show("record.circle", say("开始", "Record"), strong: true, faint: target.area.isEmpty)
        start.contentTintColor = .systemRed
        let size = stack.fittingSize
        let old = bar.frame
        let mid = old.width > 0 ? CGPoint(x: old.midX, y: old.minY) : CGPoint(x: home.visibleFrame.midX, y: home.visibleFrame.minY + 28)
        bar.setFrame(CGRect(x: (mid.x - size.width / 2).rounded(), y: mid.y, width: size.width, height: size.height), display: true)
        stack.frame = CGRect(origin: .zero, size: size)
    }

    func hover(_ p: CGPoint) {
        if kind == .window, picked == nil {
            let next = windows.first { $0.frame.contains(p) }
            if next?.id != pointed?.id { pointed = next; refresh() }
        }
    }
    func choose(_ p: CGPoint) {
        if kind == .window { picked = windows.first { $0.frame.contains(p) } ?? picked } else if let screen = NSScreen.screens.first(where: { $0.frame.contains(p) }) { chosenScreen = screen }
        refresh()
    }
    private func choices(_ view: NSView, _ rows: [NSMenuItem]) {
        let menu = NSMenu()
        menu.autoenablesItems = false
        rows.forEach(menu.addItem)
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: view.isFlipped ? -8 : view.bounds.height + 8 + menu.size.height), in: view)
    }
    private func devices(_ view: NSView, _ key: String, _ all: [AVCaptureDevice], none: String, symbols: (String, String), _ then: @escaping () -> Void) {
        let now = options[key] as? String ?? ""
        let pick = { [weak self] (id: String) in { () -> Void in
            self?.options[key] = id
            then()
            self?.refresh()
        } }
        choices(view, [Choice(none, symbols.0, on: now.isEmpty, pick("")), .separator()] + all.map { Choice($0.localizedName, symbols.1, on: $0.uniqueID == now, pick($0.uniqueID)) })
    }
    private func microphones(_ view: NSView) { devices(view, "mic", Tool.microphones(), none: say("不录麦克风", "No microphone"), symbols: ("mic.slash", "mic")) { [weak self] in self?.listenIn(asked: true) } }
    private func cameras(_ view: NSView) { devices(view, "camera", Tool.cameras(), none: say("不录摄像头", "No camera"), symbols: ("person.crop.circle", "web.camera")) { [weak self] in self?.see(asked: true) } }
    /// 常用的大小，按录出来的像素写。
    func sizes(_ view: NSView) {
        guard let box else { return }
        let (screen, now) = (target.screen, box)
        let scale = screen.backingScaleFactor
        choices(view, [("16:9", 1920, 1080), ("16:9", 1280, 720), ("4:3", 1440, 1080), ("1:1", 1080, 1080), ("9:16", 1080, 1920)].map { ratio, w, h in
            let size = CGSize(width: CGFloat(w) / scale, height: CGFloat(h) / scale)
            let row = Choice("\(w) × \(h)   \(ratio)", w > h ? "rectangle" : w == h ? "square" : "rectangle.portrait", on: now.size == size) { [weak self] in self?.box = sized(now, size, in: screen.frame) }
            row.isEnabled = size.width <= screen.frame.width && size.height <= screen.frame.height
            return row
        })
    }
    /// 选了才问系统要权限。没给就说一声，换回不录。
    private func listenIn(asked: Bool = false) {
        voice?.stop()
        voice = nil
        guard let id = options["mic"] as? String, !id.isEmpty, asked || AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else { return }
        needDevice(.audio) { [weak self] problem in
            guard let self, clock != nil, options["mic"] as? String == id else { return }
            do { if let problem { throw problem }; voice = try Voice(id) } catch { options["mic"] = ""; refresh(); tell(["problem": explain(error)]) }
        }
    }
    private func see(asked: Bool = false) {
        cameraWindow?.close()
        cameraWindow = nil
        guard let id = options["camera"] as? String, !id.isEmpty, asked || AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return }
        needDevice(.video) { [weak self] problem in
            guard let self, clock != nil, options["camera"] as? String == id else { return }
            do {
                if let problem { throw problem }
                cameraWindow = try FaceWindow(id: id)
                cameraWindow?.window.level = .init(91)
            } catch { options["camera"] = ""; refresh(); tell(["problem": explain(error)]) }
        }
    }
    private func close() {
        clock?.invalidate()
        clock = nil
        voice?.stop()
        covers.forEach { $0.orderOut(nil) }
        bar.orderOut(nil)
        cameraWindow?.window.level = .statusBar
    }
    func leave() {
        close()
        tell(NSNull())
        exit(0)
    }
    func go() {
        let target = target
        guard !target.area.isEmpty, kind != .window || target.window != 0 else { return NSSound.beep() }
        close()
        // 下次照这次的摆
        var chosen: [String: Any] = ["what": kind.rawValue, "mic": options["mic"] ?? "", "camera": options["camera"] ?? "", "sound": options["sound"] ?? true]
        if let box { chosen["area"] = [box.minX, box.minY, box.width, box.height].map { Double($0) } }
        tell(["chose": chosen])
        then(target, options)
    }
}
