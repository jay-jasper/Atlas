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
    private let (cell, gap, pad): (CGSize, CGFloat, CGFloat) = (CGSize(width: 200, height: 158), 8, 14)
    private var columns = 1
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    /// 一行放不下就换行。
    func size(_ most: CGFloat) -> CGSize {
        columns = max(1, min(cards.count, Int((most - pad * 2 + gap) / (cell.width + gap))))
        let rows = (cards.count + columns - 1) / columns
        return CGSize(width: CGFloat(columns) * (cell.width + gap) - gap + pad * 2, height: CGFloat(rows) * (cell.height + gap) - gap + pad * 2)
    }
    func box(_ n: Int) -> CGRect { CGRect(x: pad + CGFloat(n % columns) * (cell.width + gap), y: pad + CGFloat(n / columns) * (cell.height + gap), width: cell.width, height: cell.height) }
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
        }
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
    override func mouseUp(with event: NSEvent) { if let n = at(event) { pick(n) } }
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
    /// `place` 按大小算出左下角放哪。
    func show(_ windows: [AppWindow], chosen: Int?, most: CGFloat, place: (CGSize) -> CGPoint) {
        strip.cards = windows.map { .init(window: $0) }
        strip.chosen = chosen
        let size = strip.size(most)
        window.setFrame(CGRect(origin: place(size), size: size), display: true)
        strip.frame = window.contentView!.bounds
        strip.needsDisplay = true
        window.orderFrontRegardless()
        shots(windows.map(\.id), longest: 180) { [weak self] id, image in
            guard let strip = self?.strip, let n = strip.cards.firstIndex(where: { $0.window.id == id }) else { return }
            strip.cards[n].image = image
            strip.needsDisplay = true
        }
    }
    func hide() { window.orderOut(nil) }
}
