// 滚动截图：用户框一块再往下滚，连着拍，接成一张长图。怎么接在 `Join.swift`，自动滚怎么拿主意在 `Auto.swift`。
import AppKit
import ScreenCaptureKit

/// 定住屏幕框一块。点一下是指着的那个窗口。
private final class AreaPick: Frozen {
    var done: ((CGRect?) -> Void)?
    var hint = ""
    /// 这块屏上的窗口，像素，前面的在前。
    var windows: [CGRect] = []
    private var (from, box): (CGPoint?, CGRect?)
    private var under: CGRect? { mouse.flatMap { p in windows.first { $0.contains(p) } } }
    override func mouseDown(with event: NSEvent) { (from, box) = (at(event), nil) }
    override func mouseDragged(with event: NSEvent) {
        guard let from else { return }
        let to = at(event)
        mouse = to
        let all = CGRect(x: 0, y: 0, width: shot.width, height: shot.height)
        box = CGRect(x: min(from.x, to.x), y: min(from.y, to.y), width: abs(to.x - from.x), height: abs(to.y - from.y)).intersection(all)
        needsDisplay = true
    }
    override func mouseUp(with _: NSEvent) {
        defer { (from, box, needsDisplay) = (nil, nil, true) }
        let least = 60 * shot.scale
        // 手抖了一下也算点
        if let box, box.width > 8 || box.height > 8 { if box.width >= least, box.height >= least { done?(box) } } else if let under { done?(under) }
    }
    override func choose(_: CGPoint) { if let under { done?(under) } }
    override func finish() { if from != nil { (from, box, needsDisplay) = (nil, nil, true) } else { done?(nil) } }
    override func draw(_ rect: NSRect) {
        super.draw(rect)
        let hole = (box ?? under).map { CGRect(x: $0.minX / shot.scale, y: $0.minY / shot.scale, width: $0.width / shot.scale, height: $0.height / shot.scale) }
        let shade = NSBezierPath(rect: bounds)
        if let hole { shade.append(NSBezierPath(rect: hole)) }
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.35).setFill()
        shade.fill()
        if let hole {
            NSColor.white.setStroke()
            NSBezierPath(rect: hole.insetBy(dx: -0.5, dy: -0.5)).stroke()
        }
        guard let mouse else { return }
        let text = box == nil ? hint : hole.map { "\(Int($0.width)) × \(Int($0.height))" } ?? ""
        label(text, near: CGPoint(x: mouse.x / shot.scale, y: mouse.y / shot.scale))
    }
}
/// 返回框好的，左上角起的点。
private func pickScrollArea(_ job: Job) throws -> CGRect? {
    try onScreen(job) { (done: @escaping (Result<CGRect?, Error>) -> Void) in
        var covers: [Cover] = []
        let task = Task { @MainActor in
            do {
                let seen = seenWindows()
                let all = try await shots(hiding: seen.filter(\.hides).map(\.id))
                guard !Task.isCancelled else { return }
                covers = freeze(all) { shot, size in
                    let view = AreaPick(shot, size)
                    let origin = all.first { $0.shot.image === shot.image }.map { flip($0.screen.frame).origin } ?? .zero
                    let pixels = { (box: CGRect) in CGRect(x: (box.minX - origin.x) * shot.scale, y: (box.minY - origin.y) * shot.scale, width: box.width * shot.scale, height: box.height * shot.scale) }
                    let whole = CGRect(x: 0, y: 0, width: shot.width, height: shot.height)
                    view.windows = seen.filter { $0.layer == 0 && !$0.hides }.map { pixels($0.box).intersection(whole) }.filter { !$0.isNull && $0.width >= 60 * shot.scale && $0.height >= 60 * shot.scale }
                    view.hint = job.words("拖动以选择要滚动的区域，或点击一个窗口", "Drag over the part that scrolls, or click a window")
                    view.done = { box in done(.success(box.map { CGRect(x: origin.x + $0.minX / shot.scale, y: origin.y + $0.minY / shot.scale, width: $0.width / shot.scale, height: $0.height / shot.scale) })) }
                    return view
                }
            } catch { done(.failure(Trouble(screenCode(error)))) }
        }
        return { task.cancel(); covers.forEach { $0.close() }; covers = [] }
    }
}

/// 框外面压暗一点，框里面照常能滚。
private final class ScrollFrame: NSView {
    var hole = CGRect.zero
    var color = NSColor.white { didSet { if color != oldValue { needsDisplay = true } } }
    override func draw(_: NSRect) {
        let shade = NSBezierPath(rect: bounds)
        shade.append(NSBezierPath(rect: hole))
        shade.windingRule = .evenOdd
        NSColor.black.withAlphaComponent(0.3).setFill()
        shade.fill()
        color.setStroke()
        let edge = NSBezierPath(rect: hole.insetBy(dx: -1.5, dy: -1.5))
        edge.lineWidth = 2
        edge.stroke()
    }
}
private final class ScrollKey: NSButton {
    private var run: () -> Void = {}
    convenience init(_ title: String, _ run: @escaping () -> Void) {
        self.init(title: title, target: nil, action: nil)
        self.run = run
        (target, action, bezelStyle, refusesFirstResponder) = (self, #selector(go), .rounded, true)
    }
    @objc private func go() { run() }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
}
/// 框旁边的小窗：接到哪了，自动滚，做完。
private final class ScrollPanel: NSVisualEffectView {
    static let width: CGFloat = 240
    let (preview, words) = (NSImageView(), NSTextField(wrappingLabelWithString: ""))
    private let (auto, say): (ScrollKey, (String, String) -> String)
    init(_ say: @escaping (String, String) -> String, auto run: @escaping () -> Void, cancel: @escaping () -> Void, done: @escaping () -> Void) {
        (auto, self.say) = (ScrollKey("", run), say)
        super.init(frame: .zero)
        (material, state, wantsLayer) = (.hudWindow, .active, true)
        layer?.cornerRadius = 12
        layer?.masksToBounds = true
        (words.font, words.maximumNumberOfLines, words.preferredMaxLayoutWidth, words.alignment, words.isSelectable) = (.systemFont(ofSize: 12), 4, Self.width - 24, .center, false)
        (preview.imageScaling, preview.imageAlignment, auto.imagePosition) = (.scaleProportionallyUpOrDown, .alignBottom, .imageLeading)
        for way in [NSLayoutConstraint.Orientation.vertical, .horizontal] { preview.setContentCompressionResistancePriority(.init(1), for: way); preview.setContentHuggingPriority(.init(1), for: way) }
        let row = NSStackView(views: [ScrollKey(say("取消", "Cancel"), cancel), ScrollKey(say("完成", "Done"), done)])
        (row.spacing, row.distribution) = (6, .fillEqually)
        let stack = NSStackView(views: [preview, words, auto, row])
        (stack.orientation, stack.spacing, stack.edgeInsets) = (.vertical, 8, NSEdgeInsets(top: 12, left: 12, bottom: 12, right: 12))
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: topAnchor), stack.bottomAnchor.constraint(equalTo: bottomAnchor), stack.leadingAnchor.constraint(equalTo: leadingAnchor), stack.trailingAnchor.constraint(equalTo: trailingAnchor)])
        for wide in [words, auto, row] { wide.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -24).isActive = true }
        running(false)
    }
    required init?(coder: NSCoder) { nil }
    func running(_ on: Bool) {
        auto.title = on ? say("停止", "Stop") : say("自动滚动", "Scroll automatically")
        auto.image = NSImage(systemSymbolName: on ? "pause.fill" : "arrow.down.to.line", accessibilityDescription: nil)
        auto.toolTip = say("也可以按空格键", "Or press Space")
    }
}

private final class ScrollSession {
    private let (joiner, aim): (Joiner, ScreenAim)
    private let say: (String, String) -> String
    private let done: (Result<(CGImage, CGFloat)?, Error>) -> Void
    private let (cover, outline, panel) = (Cover(.zero, level: .statusBar), ScrollFrame(), Cover(.zero, level: .statusBar))
    private var view: ScrollPanel!
    private var filter: SCContentFilter?
    private var (busy, over) = (false, false)
    private var timer: Timer?
    private var watching: [Any?] = []
    private var auto: Auto?
    /// 自动停下时说的话，自己接着滚就换掉。
    private var ended: String?
    /// 自动滚时鼠标该在哪，被挪开了就是用户要接手。
    private var parked = NSPoint.zero
    private var moved = Date.distantPast
    /// 点了“自动滚动”，在等用户给权限。
    private var asking = false

    init(_ aim: ScreenAim, _ say: @escaping (String, String) -> String, _ done: @escaping (Result<(CGImage, CGFloat)?, Error>) -> Void) {
        (joiner, self.aim, self.say, self.done) = (Joiner(), aim, say, done)
        let screen = aim.room.screen ?? mouseScreen
        let area = flip(aim.area)
        cover.setFrame(screen.frame, display: false)
        cover.ignoresMouseEvents = true
        outline.hole = area.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY)
        cover.contentView = outline
        cover.orderFrontRegardless()
        view = ScrollPanel(say, auto: { [weak self] in self?.clicked() }, cancel: { [weak self] in self?.end(nil) }, done: { [weak self] in self?.finish() })
        view.words.stringValue = say("慢慢向下滚动，画面会自动拼接", "Scroll down slowly and the image is joined as you go")
        // 放在框旁边，左右都放不下才压在框里
        let size = CGSize(width: ScrollPanel.width, height: min(440, screen.visibleFrame.height - 40))
        let (right, left) = (area.maxX + 14, area.minX - 14 - size.width)
        let x = right + size.width < screen.frame.maxX ? right : left > screen.frame.minX ? left : area.maxX - size.width - 10
        panel.setFrame(CGRect(x: x, y: min(max(area.maxY - size.height, screen.visibleFrame.minY + 10), screen.visibleFrame.maxY - size.height), width: size.width, height: size.height), display: false)
        panel.contentView = view
        panel.orderFrontRegardless()
        panel.makeKey()
        watching = [
            NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, event.window === panel else { return event }
                switch event.keyCode {
                case 53: auto != nil ? rest() : end(nil)
                case 49: toggle()
                case 36, 76: finish()
                default: return event
                }
                return nil
            },
            // 自己动手滚了，就不再替他滚
            NSEvent.addGlobalMonitorForEvents(matching: [.scrollWheel, .leftMouseDown]) { [weak self] event in
                if event.cgEvent?.getIntegerValueField(.eventSourceUserData) != ours { self?.rest() }
            },
        ]
        Task { @MainActor in
            do {
                filter = try await aim.filter().0
                guard !over else { return }
                timer = Timer.scheduledTimer(withTimeInterval: 0.12, repeats: true) { [weak self] _ in self?.look() }
            } catch { end(.failure(Trouble(screenCode(error)))) }
        }
    }
    private func explain(_ why: Why) -> String {
        switch why {
        case .fast: say("滚动幅度过大，请往回滚动一点", "Scrolled too far. Scroll back a little")
        case .blank: say("空白区域无法拼接。请往回滚动一点，再慢慢滚动。", "There was nothing to match on that blank part. Scroll back a little, then go slowly.")
        case .restless: say("画面一直在变化，无法拼接。请等画面静止，或往回滚动一点。", "The page keeps changing. Wait for it to settle, or scroll back a little.")
        }
    }
    private func look() {
        if asking, AXIsProcessTrusted() { asking = false; begin() }
        guard !busy, !over, let filter else { return }
        busy = true
        let (scale, wanted, joiner) = (aim.room.scale, SCStreamConfiguration(), joiner)
        wanted.sourceRect = aim.inside
        (wanted.width, wanted.height, wanted.showsCursor) = (Int(aim.area.width * scale), Int(aim.area.height * scale), false)
        Task.detached { [weak self] in
            let image = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: wanted)
            let grew = image.map(joiner.add) ?? false
            let small = grew ? joiner.image(longest: 900) : nil
            DispatchQueue.main.async { self?.looked(image != nil, grew, small) }
        }
    }
    private func looked(_ got: Bool, _ grew: Bool, _ small: CGImage?) {
        busy = false
        guard !over else { return }
        if let small { view.preview.image = NSImage(cgImage: small, size: .zero) }
        if grew { ended = nil }
        if got { drive() }
        outline.color = joiner.lost ? .systemOrange : .white
        if !asking {
            let far = joiner.grown ? say("当前高度 \(joiner.height) 像素。滚动完成后按“完成”。", "\(joiner.height) px tall so far. Press Done when finished.") : view.words.stringValue
            view.words.stringValue = joiner.why.map(explain) ?? ended ?? far
        }
        // 再长很多应用都打不开了
        if joiner.height > 30000 { finish() }
    }

    // MARK: 自动滚

    private func toggle() { auto != nil ? rest() : begin() }
    /// 鼠标一动就停了，等挪到“停止”上再点，不能又开起来。
    private func clicked() { if auto == nil, Date().timeIntervalSince(moved) < 2 { return }; toggle() }
    /// 只有点了“自动滚动”才要辅助功能权限。不给也能自己滚。
    private func begin() {
        guard AXIsProcessTrusted() else {
            asking = true
            AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
            view.words.stringValue = say("自动滚动需要“辅助功能”权限，为 Atlas 打开后即开始。未允许时也可以手动滚动。", "Automatic scrolling needs Accessibility access for Atlas, and starts once that’s on. Scrolling yourself works without it.")
            return
        }
        // 滚轮发给鼠标下面的窗口，所以先把鼠标放进框里
        let middle = CGPoint(x: aim.area.midX, y: aim.area.midY)
        parked = flip(CGRect(origin: middle, size: .zero)).origin
        CGWarpMouseCursorPosition(middle)
        CGAssociateMouseAndMouseCursorPosition(1)
        (auto, ended) = (Auto(Int(aim.area.height)), nil)
        view.running(true)
    }
    private func rest(_ said: String? = nil) {
        guard auto != nil else { return }
        (auto, ended) = (nil, said)
        view.running(false)
    }
    private func drive() {
        guard auto != nil else { return }
        let mouse = NSEvent.mouseLocation
        if hypot(mouse.x - parked.x, mouse.y - parked.y) > 6 { moved = Date(); return rest(say("已停止。可继续手动滚动，或再按一次空格键。", "Stopped. Keep scrolling yourself, or press Space again.")) }
        switch auto!.next(joiner.seen) {
        case .wait: break
        case .stop(.bottom): rest(say("已到底部。请检查预览，再按“完成”。", "Reached the end. Check the preview, then press Done."))
        case .stop(.stuck): rest(say("此处无法自动滚动，请手动滚动，仍可拼接", "Couldn’t scroll this automatically. Scroll it yourself and it still works"))
        case .stop(.lost(let why)): rest(explain(why))
        case .scroll(let by):
            // 分几下发，像手滚的，页面跟得上
            for n in 0..<8 {
                DispatchQueue.main.asyncAfter(deadline: .now() + Double(n) * 0.012) { [weak self] in
                    guard self?.auto != nil else { return }
                    let part = by * (n + 1) / 8 - by * n / 8
                    let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(-part), wheel2: 0, wheel3: 0)
                    event?.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
                    post(event)
                }
            }
        }
    }

    // MARK: 做完

    private func end(_ answer: Result<(CGImage, CGFloat)?, Error>?) {
        guard !over else { return }
        over = true
        done(answer ?? .success(nil))
    }
    private func finish() {
        timer?.invalidate()
        auto = nil
        // 正在接的那一帧等它接完
        guard !busy else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in if self?.over == false { self?.finish() } }; return }
        end(.success(joiner.image().map { ($0, aim.room.scale) }))
    }
    func close() {
        over = true
        timer?.invalidate()
        watching.compactMap { $0 }.forEach(NSEvent.removeMonitor)
        watching = []
        for one in [cover, panel] { one.orderOut(nil) }
    }
}

/// 框一块，滚着接成一张。写了 `area` 就不用再框。不要了是空的。
func scrollShot(_ job: Job) throws -> Any? {
    try needScreenAccess()
    let given = job.data["area"].map { ["area": $0] }
    let area: CGRect
    if let given { guard case .area(let box) = try ScreenAim.what(given) else { throw Trouble("failed:what") }; area = box } else {
        guard let box = try pickScrollArea(job) else { return nil }
        area = box
    }
    let aim = try DispatchQueue.main.sync { try ScreenAim.find(.area(area.integral), display: nil, rooms: ScreenRoom.all, windows: [], mouse: .zero) }
    guard aim.area.width >= 60, aim.area.height >= 60 else { throw Trouble("failed:area") }
    let made = try onScreen(job) { (done: @escaping (Result<(CGImage, CGFloat)?, Error>) -> Void) in
        let session = ScrollSession(aim, job.words, done)
        return { session.close() }
    }
    return try made.map { try hold($0.0, job, dpi: 72 * $0.1) }
}
