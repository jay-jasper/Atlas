// 别的应用的窗口：有哪些、叫到前面、小图。
import AppKit
import ScreenCaptureKit

@_silgen_name("_AXUIElementGetWindow") private func windowID(_: AXUIElement, _: UnsafeMutablePointer<CGWindowID>) -> AXError

struct AppWindow {
    let id: CGWindowID
    let app: NSRunningApplication
    let title: String
    let frame: CGRect
    let minimized: Bool
    let element: AXUIElement

    /// 叫到前面，准确到这一个窗口。
    func raise() {
        if app.isHidden { app.unhide() }
        if minimized { element.set(kAXMinimizedAttribute, kCFBooleanFalse) }
        element.set(kAXMainAttribute, kCFBooleanTrue)
        element.act(kAXRaiseAction)
        // 从后台直接 activate 会被系统拒绝，这样不会
        AXUIElement.of(app).set(kAXFrontmostAttribute, kCFBooleanTrue)
        app.activate()
    }
    func close() { element.element(kAXCloseButtonAttribute)?.act(kAXPressAction) }
    func minimize() { element.set(kAXMinimizedAttribute, kCFBooleanTrue) }
}
/// 用来找的字：原文、全拼、首字母，都是小写。“备忘录”能用 `beiwang` 和 `bwl` 找到。
func searchable(_ text: String) -> String {
    let latin = NSMutableString(string: text)
    CFStringTransform(latin, nil, kCFStringTransformMandarinLatin, false)
    CFStringTransform(latin, nil, kCFStringTransformStripCombiningMarks, false)
    let words = (latin as String).lowercased().split { !$0.isLetter && !$0.isNumber }
    return "\(text.lowercased())\n\(words.joined())\n\(words.compactMap(\.first).map(String.init).joined())"
}
func number(_ element: AXUIElement) -> CGWindowID {
    var id = CGWindowID(0)
    return windowID(element, &id) == .success ? id : 0
}
/// 一个应用的窗口，不算工具条、弹窗那些小的。
func windows(of app: NSRunningApplication) -> [AppWindow] {
    let list: [AXUIElement] = AXUIElement.of(app).read(kAXWindowsAttribute) ?? []
    return list.compactMap { one in
        let v = one.many([kAXTitleAttribute, kAXSubroleAttribute, kAXMinimizedAttribute])
        guard let frame = one.frame, frame.width > 80, frame.height > 60, [kAXStandardWindowSubrole, kAXDialogSubrole].contains(v[1] as? String ?? "") else { return nil }
        let id = number(one)
        guard id != 0 else { return nil }
        return AppWindow(id: id, app: app, title: v[0] as? String ?? "", frame: frame, minimized: v[2] as? Bool ?? false, element: one)
    }
}
/// 所有窗口，最近用过的在前。最小化的排最后。
func allWindows() -> [AppWindow] {
    let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    let order = Dictionary(info.enumerated().compactMap { n, one in (one[kCGWindowNumber as String] as? CGWindowID).map { ($0, n) } }, uniquingKeysWith: { a, _ in a })
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    var found: [AppWindow] = []
    let lock = NSLock()
    DispatchQueue.concurrentPerform(iterations: apps.count) { n in
        let mine = windows(of: apps[n])
        lock.withLock { found += mine }
    }
    return found.sorted { (order[$0.id] ?? .max, $0.id) < (order[$1.id] ?? .max, $1.id) }
}
/// 窗口的小图。没有录屏权限、最小化了，都没有图。
func shots(_ ids: [CGWindowID], longest: CGFloat, _ each: @escaping (CGWindowID, CGImage) -> Void) {
    guard CGPreflightScreenCaptureAccess(), !ids.isEmpty else { return }
    Task.detached {
        guard let content = try? await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false) else { return }
        await withTaskGroup(of: Void.self) { group in
            for window in content.windows where ids.contains(window.windowID) {
                group.addTask {
                    let scale = min(1, longest / max(window.frame.width, window.frame.height, 1)) * 2
                    let wanted = SCStreamConfiguration()
                    (wanted.width, wanted.height, wanted.showsCursor) = (max(1, Int(window.frame.width * scale)), max(1, Int(window.frame.height * scale)), false)
                    guard let image = try? await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: wanted) else { return }
                    await MainActor.run { each(window.windowID, image) }
                }
            }
        }
    }
}

/// 一排窗口：小图、图标、标题。切换器和程序坞预览都用。
final class Strip: NSView {
    struct Card { let window: AppWindow; var image: CGImage? }
    var cards: [Card] = []
    var chosen: Int?
    var pick: (Int) -> Void = { _ in }
    var hover: (Int) -> Void = { _ in }
    /// 写了它，鼠标指着的那张就有关闭按钮，中键也能关。
    var close: ((Int) -> Void)?
    /// 最下面一行字；空着就没有这一行。
    var note = ""
    private let (cell, gap, pad): (CGSize, CGFloat, CGFloat) = (CGSize(width: 200, height: 158), 8, 14)
    private var columns = 1
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    /// 一行放不下就换行。
    func size(_ most: CGFloat) -> CGSize {
        columns = max(1, min(cards.count, Int((most - pad * 2 + gap) / (cell.width + gap))))
        let rows = (max(1, cards.count) + columns - 1) / columns
        return CGSize(width: max(note.isEmpty ? 0 : 420, CGFloat(columns) * (cell.width + gap) - gap + pad * 2), height: CGFloat(rows) * (cell.height + gap) - gap + pad * 2 + (note.isEmpty ? 0 : 26))
    }
    /// 有那一行字时窗口可能比卡片宽，卡片放中间。
    private var left: CGFloat { max(pad, (bounds.width - CGFloat(columns) * (cell.width + gap) + gap) / 2) }
    /// 关闭按钮在图的左上角，和系统窗口一样。
    func cross(_ n: Int) -> CGRect { CGRect(x: box(n).minX + 4, y: box(n).minY + 4, width: 22, height: 22) }
    func box(_ n: Int) -> CGRect { CGRect(x: left + CGFloat(n % columns) * (cell.width + gap), y: pad + CGFloat(n / columns) * (cell.height + gap), width: cell.width, height: cell.height) }
    override func draw(_: NSRect) {
        for (n, card) in cards.enumerated() {
            let box = box(n)
            if n == chosen {
                NSColor.labelColor.withAlphaComponent(0.16).setFill()
                NSBezierPath(roundedRect: box, xRadius: 10, yRadius: 10).fill()
            }
            let area = CGRect(x: box.minX + 10, y: box.minY + 10, width: box.width - 20, height: box.height - 44)
            if let image = card.image, let context = NSGraphicsContext.current {
                let scale = min(area.width / CGFloat(image.width), area.height / CGFloat(image.height))
                let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
                NSImage(cgImage: image, size: size).draw(in: CGRect(x: area.midX - size.width / 2, y: area.midY - size.height / 2, width: size.width, height: size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
                _ = context
            } else { card.window.app.icon?.draw(in: CGRect(x: area.midX - 32, y: area.midY - 32, width: 64, height: 64)) }
            let line = CGRect(x: box.minX + 10, y: box.maxY - 27, width: box.width - 20, height: 18)
            card.window.app.icon?.draw(in: CGRect(x: line.minX, y: line.minY, width: 17, height: 17))
            let style = NSMutableParagraphStyle()
            style.lineBreakMode = .byTruncatingTail
            let title = card.window.title.isEmpty ? card.window.app.localizedName ?? "" : card.window.title
            ((card.window.minimized ? say("（已最小化）", "(Minimized) ") : "") + title as NSString).draw(in: CGRect(x: line.minX + 23, y: line.minY, width: line.width - 23, height: 18), withAttributes: [.font: NSFont.systemFont(ofSize: 12.5), .foregroundColor: NSColor.labelColor, .paragraphStyle: style])
            if close != nil, n == chosen {
                let spot = cross(n)
                NSColor.black.withAlphaComponent(0.62).setFill()
                NSBezierPath(ovalIn: spot).fill()
                let mark = NSBezierPath()
                let inner = spot.insetBy(dx: 7, dy: 7)
                mark.move(to: CGPoint(x: inner.minX, y: inner.minY))
                mark.line(to: CGPoint(x: inner.maxX, y: inner.maxY))
                mark.move(to: CGPoint(x: inner.maxX, y: inner.minY))
                mark.line(to: CGPoint(x: inner.minX, y: inner.maxY))
                (mark.lineWidth, mark.lineCapStyle) = (1.8, .round)
                NSColor.white.setStroke()
                mark.stroke()
            }
        }
        guard !note.isEmpty else { return }
        let center = NSMutableParagraphStyle()
        (center.alignment, center.lineBreakMode) = (.center, .byTruncatingTail)
        (note as NSString).draw(in: CGRect(x: pad, y: bounds.maxY - 31, width: bounds.width - pad * 2, height: 19), withAttributes: [.font: NSFont.systemFont(ofSize: 13, weight: .medium), .foregroundColor: NSColor.labelColor, .paragraphStyle: center])
    }
    private func at(_ event: NSEvent) -> Int? {
        let point = convert(event.locationInWindow, from: nil)
        return cards.indices.first { box($0).contains(point) }
    }
    override func updateTrackingAreas() {
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    var exited: () -> Void = {}
    override func mouseExited(with _: NSEvent) { exited() }
    override func mouseMoved(with event: NSEvent) { if let n = at(event) { hover(n) } }
    override func mouseUp(with event: NSEvent) {
        guard let n = at(event) else { return }
        if let close, cross(n).contains(convert(event.locationInWindow, from: nil)) { close(n) } else { pick(n) }
    }
    override func otherMouseUp(with event: NSEvent) { if event.buttonNumber == 2, let n = at(event) { close?(n) } }
    /// 读屏软件按窗口一个个读，也能直接按。
    override func accessibilityChildren() -> [Any]? {
        cards.indices.map { n in
            let one = CardElement { [weak self] in self?.pick(n) }
            one.setAccessibilityParent(self)
            one.setAccessibilityRole(.button)
            one.setAccessibilityLabel("\(cards[n].window.app.localizedName ?? "") \(cards[n].window.title)")
            let frame = box(n)
            one.setAccessibilityFrameInParentSpace(CGRect(x: frame.minX, y: bounds.height - frame.maxY, width: frame.width, height: frame.height))
            return one
        }
    }
}
private final class CardElement: NSAccessibilityElement {
    private let act: () -> Void
    init(_ act: @escaping () -> Void) { self.act = act }
    override func accessibilityPerformPress() -> Bool { act(); return true }
}
/// 毛玻璃底的小窗，装着上面那一排。
final class StripWindow {
    let strip = Strip()
    let window = Cover(.zero, level: .popUpMenu)
    init() {
        let glass = NSVisualEffectView()
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 18
        glass.layer?.masksToBounds = true
        strip.autoresizingMask = [.width, .height]
        glass.addSubview(strip)
        (window.contentView, window.hasShadow) = (glass, true)
    }
    var shown: Bool { window.isVisible }
    /// 这次打开以后截过的小图，过滤、关掉一个以后接着用。
    private var taken: [CGWindowID: CGImage] = [:]
    /// `place` 按大小算出左下角放哪。
    func show(_ windows: [AppWindow], chosen: Int?, note: String = "", most: CGFloat, place: (CGSize) -> CGPoint) {
        strip.cards = windows.map { .init(window: $0, image: taken[$0.id]) }
        strip.chosen = chosen
        strip.note = note
        let size = strip.size(most)
        window.setFrame(CGRect(origin: place(size), size: size), display: true)
        strip.frame = window.contentView!.bounds
        strip.needsDisplay = true
        window.orderFrontRegardless()
        shots(windows.map(\.id).filter { taken[$0] == nil }, longest: 180) { [weak self] id, image in
            guard let self, shown else { return }
            taken[id] = image
            guard let n = strip.cards.firstIndex(where: { $0.window.id == id }) else { return }
            strip.cards[n].image = image
            strip.needsDisplay = true
        }
    }
    func hide() {
        window.orderOut(nil)
        taken = [:]
    }
}
