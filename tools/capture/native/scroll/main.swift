// 滚动截图：地方由截图那边框好，这里连着拍，再接成一张。
import AppKit
import ScreenCaptureKit

let arguments = Array(CommandLine.arguments.dropFirst())
let options = arguments.first.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? [:]
if arguments.first == "check" { once(["check": { args in try check(args.first) }]) }

/// 框外面压暗一点，框里面照常能滚。
final class Outline: NSView {
    var hole = CGRect.zero
    var color = NSColor.white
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
/// 框旁边的小窗：接到哪了，自动滚，做完去哪。
final class Panel: NSVisualEffectView {
    static let width: CGFloat = 240
    let (preview, words) = (NSImageView(), NSTextField(wrappingLabelWithString: ""))
    private var auto: NSButton!
    init(auto run: @escaping () -> Void, cancel: @escaping () -> Void, edit: @escaping () -> Void, done: @escaping () -> Void) {
        super.init(frame: .zero)
        (material, state, wantsLayer) = (.hudWindow, .active, true)
        layer?.cornerRadius = 12
        layer?.masksToBounds = true
        (words.font, words.maximumNumberOfLines, words.preferredMaxLayoutWidth, words.alignment, words.isSelectable) = (.systemFont(ofSize: 12), 4, Panel.width - 24, .center, false)
        (preview.imageScaling, preview.imageAlignment) = (.scaleProportionallyUpOrDown, .alignBottom)
        for way in [NSLayoutConstraint.Orientation.vertical, .horizontal] { preview.setContentCompressionResistancePriority(.init(1), for: way); preview.setContentHuggingPriority(.init(1), for: way) }
        let made = { (name: String, run: @escaping () -> Void) -> NSButton in
            let button = Press(run)
            (button.title, button.bezelStyle, button.refusesFirstResponder) = (name, .rounded, true)
            return button
        }
        auto = made("", run)
        auto.imagePosition = .imageLeading
        let row = NSStackView(views: [made(say("取消", "Cancel"), cancel), made(say("标注", "Annotate"), edit), made(say("完成", "Done"), done)])
        (row.spacing, row.distribution) = (6, .fillProportionally)
        let stack = NSStackView(views: [preview, words, auto, row])
        (stack.orientation, stack.spacing) = (.vertical, 8)
        stack.edgeInsets = NSEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: topAnchor), stack.bottomAnchor.constraint(equalTo: bottomAnchor), stack.leadingAnchor.constraint(equalTo: leadingAnchor), stack.trailingAnchor.constraint(equalTo: trailingAnchor)])
        for wide in [words, auto!, row] { wide.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -24).isActive = true }
        running(false)
    }
    required init?(coder: NSCoder) { nil }
    func running(_ on: Bool) {
        auto.title = on ? say("停止", "Stop") : say("自动滚动", "Scroll automatically")
        auto.image = NSImage(systemSymbolName: on ? "pause.fill" : "arrow.down.to.line", accessibilityDescription: nil)
        auto.toolTip = say("也可以按空格键", "Or press Space")
    }
}
final class Press: NSButton {
    private var run: () -> Void = {}
    convenience init(_ run: @escaping () -> Void) {
        self.init(title: "", target: nil, action: nil)
        self.run = run
        (target, action) = (self, #selector(go))
    }
    @objc private func go() { run() }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
}
/// 接不上时说为什么，和怎么办。
func explain(_ why: Why) -> String {
    switch why {
    case .fast: say("滚动幅度过大，请往回滚动一点", "Scrolled too far. Scroll back a little")
    case .blank: say("空白区域无法拼接。请往回滚动一点，再慢慢滚动。", "There was nothing to match on that blank part. Scroll back a little, then go slowly.")
    case .restless: say("画面一直在变化，无法拼接。请等画面静止，或往回滚动一点。", "The page keeps changing. Wait for it to settle, or scroll back a little.")
    }
}
func explain(_ end: Auto.End) -> String {
    switch end {
    case .bottom: say("已到底部。请检查预览，再按“完成”。", "Reached the end. Check the preview, then press Done.")
    case .stuck: say("此处无法自动滚动，请手动滚动，仍可拼接", "Couldn’t scroll this automatically. Scroll it yourself and it still works")
    case .lost(let why): explain(why)
    }
}

final class Session: NSObject {
    let joiner = Joiner()
    let screen: NSScreen
    /// 框在屏幕上的位置，左下角起。
    let area: CGRect
    let (cover, outline) = (Cover(.zero, level: .statusBar), Outline())
    let panel = Cover(.zero, level: .statusBar)
    private var view: Panel!
    private var busy = false
    private var ours: [SCWindow] = []
    private var display: SCDisplay?
    private var timer: Timer?
    private var auto: Auto?
    /// 自动停下时说的话，自己接着滚就换掉。
    private var ended: String?
    /// 自动滚时鼠标该在哪，被挪开了就是用户要接手。
    private var parked = NSPoint.zero
    /// 点了“自动滚”，在等用户给权限。
    private var asking = false

    init(_ area: CGRect) {
        self.area = area
        screen = NSScreen.screens.max { a, b in a.frame.intersection(area).width * a.frame.intersection(area).height < b.frame.intersection(area).width * b.frame.intersection(area).height }!
        super.init()
        cover.setFrame(screen.frame, display: false)
        cover.ignoresMouseEvents = true
        outline.hole = area.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY)
        cover.contentView = outline
        cover.orderFrontRegardless()
        view = Panel(auto: { [weak self] in self?.clicked() }, cancel: { [weak self] in self?.cancel() }, edit: { [weak self] in self?.finish("a") }, done: { [weak self] in self?.finish("c") })
        view.words.stringValue = say("慢慢向下滚动，画面会自动拼接", "Scroll down slowly and the image is joined as you go")
        // 放在框旁边，左右都放不下才压在框里
        let size = CGSize(width: Panel.width, height: min(440, screen.visibleFrame.height - 40))
        let x = area.maxX + 14 + size.width < screen.frame.maxX ? area.maxX + 14 : area.minX - 14 - size.width > screen.frame.minX ? area.minX - 14 - size.width : area.maxX - size.width - 10
        panel.setFrame(CGRect(x: x, y: min(max(area.maxY - size.height, screen.visibleFrame.minY + 10), screen.visibleFrame.maxY - size.height), width: size.width, height: size.height), display: false)
        panel.contentView = view
        panel.orderFrontRegardless()
        panel.makeKey()
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            switch event.keyCode {
            case 53: if self?.auto != nil { self?.rest() } else { self?.leave() }
            case 49: self?.toggle()
            case 36, 76: self?.finish("c")
            default: return event
            }
            return nil
        }
        // 自己动手滚了，就不再替他滚
        NSEvent.addGlobalMonitorForEvents(matching: [.scrollWheel, .leftMouseDown]) { [weak self] event in
            if event.cgEvent?.getIntegerValueField(.eventSourceUserData) != Tool.ours { self?.rest() }
        }
        Task { @MainActor in
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                display = content.displays.first { $0.displayID == screen.id }
                ours = content.windows.filter { $0.owningApplication?.processID == getpid() }
                timer = Timer.scheduledTimer(withTimeInterval: 0.12, repeats: true) { [weak self] _ in self?.look() }
            } catch { give(up: explain(error)) }
        }
    }
    private func look() {
        if asking, AXIsProcessTrusted() { asking = false; begin() }
        guard !busy, let display else { return }
        busy = true
        let (scale, wanted) = (screen.backingScaleFactor, SCStreamConfiguration())
        wanted.sourceRect = CGRect(x: area.minX - screen.frame.minX, y: screen.frame.maxY - area.maxY, width: area.width, height: area.height)
        (wanted.width, wanted.height, wanted.showsCursor) = (Int(area.width * scale), Int(area.height * scale), false)
        Task.detached { [self] in
            let image = try? await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: display, excludingWindows: ours), configuration: wanted)
            let grew = image.map(joiner.add) ?? false
            let small = grew ? joiner.image(longest: 900) : nil
            await MainActor.run { [self] in
                busy = false
                if let small { view.preview.image = NSImage(cgImage: small, size: .zero) }
                if grew { ended = nil }
                if image != nil { drive() }
                outline.color = joiner.lost ? .systemOrange : .white
                outline.needsDisplay = true
                if !asking { view.words.stringValue = joiner.why.map(explain) ?? ended ?? (joiner.grown ? say("当前高度 \(joiner.height) 像素。滚动完成后按“完成”。", "\(joiner.height) px tall so far. Press Done when finished.") : view.words.stringValue) }
                // 再长很多应用都打不开了
                if joiner.height > 30000 { finish("c", said: say("已达到长度上限，已复制高 \(joiner.height) 像素的长图", "Reached the maximum length. Copied \(joiner.height) px")) }
            }
        }
    }

    // MARK: 自动滚

    private func toggle() { if auto != nil { rest() } else { begin() } }
    /// 鼠标一动就停了，等挪到“停下”上再点，不能又开起来。
    private func clicked() { if auto == nil, Date().timeIntervalSince(moved) < 2 { return }; toggle() }
    private var moved = Date.distantPast
    /// 只有点了“自动滚”才要辅助功能权限。不给也能自己滚。
    private func begin() {
        guard AXIsProcessTrusted() else {
            asking = true
            AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
            view.words.stringValue = say("自动滚动需要“辅助功能”权限，为 Atlas 打开后即开始。未允许时也可以手动滚动。", "Automatic scrolling needs Accessibility access for Atlas, and starts once that’s on. Scrolling yourself works without it.")
            return
        }
        // 滚轮发给鼠标下面的窗口，所以先把鼠标放进框里
        parked = NSPoint(x: area.midX, y: area.midY)
        CGWarpMouseCursorPosition(flip(CGRect(origin: parked, size: .zero)).origin)
        CGAssociateMouseAndMouseCursorPosition(1)
        (auto, ended) = (Auto(Int(area.height)), nil)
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
        case .stop(let end): rest(explain(end))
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

    func cancel() { tell(NSNull()); exit(0) }
    /// 接了几段再按 Esc 多半是手快，留一张小图，不白滚。
    private func leave() { joiner.grown ? finish("draft") : cancel() }
    /// `c` 复制，`a` 去标注，`draft` 只留小图。
    func finish(_ to: String, said: String? = nil) {
        timer?.invalidate()
        auto = nil
        // 正在接的那一帧等它接完
        guard !busy else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.finish(to, said: said) }; return }
        guard let image = joiner.image() else { return cancel() }
        do {
            let scale = screen.backingScaleFactor
            shotApp = options["app"] as? String ?? ""
            let keep = to != "draft" && options["keep"] as? Bool ?? true
            let file = try keep ? keepShot(image, scale: scale, name: say("长截图", "Scrolling capture")) : passShot(image, scale: scale)
            if to == "c" { try copyShot(image, scale: scale, file: file) }
            report(to, (file, keep), flip(area), more: ["said": to == "draft" ? say("长图已暂存在这里", "Your long capture is kept here") : said ?? say("长图已复制，高 \(image.height) 像素", "Copied an image \(image.height) px tall")])
        } catch { give(up: explain(error)) }
    }
}
NSApplication.shared.setActivationPolicy(.accessory)
follow(options)
do { try needScreen() } catch { give(up: explain(error)) }
guard let f = options["frame"] as? [Double], f.count == 4 else { give(up: "frame") }
let session = Session(flip(CGRect(x: f[0], y: f[1], width: f[2], height: f[3])).integral)
withExtendedLifetime(session) { stay() }
