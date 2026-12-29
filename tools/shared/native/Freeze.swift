// 把每块屏幕定住，盖一层，让用户在上面看像素、量距离、取颜色。
import AppKit
import ScreenCaptureKit

/// 一块屏幕现在的样子，按像素读。
struct Shot {
    let image: CGImage
    let scale: CGFloat
    let width: Int
    let height: Int
    private let bytes: [UInt8]
    let space: CGColorSpace

    init(_ image: CGImage, scale: CGFloat) throws {
        (self.image, self.scale, width, height) = (image, scale, image.width, image.height)
        space = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        guard let context = CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
            throw Problem("读不到屏幕的像素", "Couldn’t read the screen’s pixels")
        }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        self.bytes = bytes
    }
    /// 左上角是 0,0。
    func pixel(_ x: Int, _ y: Int) -> (r: Int, g: Int, b: Int) {
        let at = (min(max(y, 0), height - 1) * width + min(max(x, 0), width - 1)) * 4
        return (Int(bytes[at]), Int(bytes[at + 1]), Int(bytes[at + 2]))
    }
    func color(_ x: Int, _ y: Int) -> NSColor {
        let p = pixel(x, y)
        let parts = [CGFloat(p.r) / 255, CGFloat(p.g) / 255, CGFloat(p.b) / 255, 1]
        return CGColor(colorSpace: space, components: parts).flatMap(NSColor.init(cgColor:)) ?? .black
    }
    func hex(_ x: Int, _ y: Int) -> String {
        let own = color(x, y)
        let rgb = own.usingColorSpace(.sRGB) ?? own
        return String(format: "#%02X%02X%02X", Int((rgb.redComponent * 255).rounded()), Int((rgb.greenComponent * 255).rounded()), Int((rgb.blueComponent * 255).rounded()))
    }
    private func alike(_ a: (r: Int, g: Int, b: Int), _ b: (r: Int, g: Int, b: Int), _ slack: Int) -> Bool {
        abs(a.r - b.r) <= slack && abs(a.g - b.g) <= slack && abs(a.b - b.b) <= slack
    }
    /// 从这一点往四边走，颜色一变就停。返回这段空当的四条边，右和下不含。
    func gap(_ x: Int, _ y: Int, slack: Int = 6) -> (left: Int, top: Int, right: Int, bottom: Int) {
        let from = pixel(x, y)
        var (left, right, top, bottom) = (x, x + 1, y, y + 1)
        while left > 0, alike(from, pixel(left - 1, y), slack) { left -= 1 }
        while right < width, alike(from, pixel(right, y), slack) { right += 1 }
        while top > 0, alike(from, pixel(x, top - 1), slack) { top -= 1 }
        while bottom < height, alike(from, pixel(x, bottom), slack) { bottom += 1 }
        return (left, top, right, bottom)
    }
    /// 把框收紧到里面的东西：四边和框角颜色一样的都去掉。
    func shrink(_ box: CGRect, slack: Int = 6) -> CGRect {
        var (x0, y0, x1, y1) = (max(0, Int(box.minX)), max(0, Int(box.minY)), min(width, Int(box.maxX)), min(height, Int(box.maxY)))
        guard x1 > x0, y1 > y0 else { return box }
        let back = pixel(x0, y0)
        let row = { y in (x0..<x1).allSatisfy { alike(back, pixel($0, y), slack) } }
        while y0 < y1, row(y0) { y0 += 1 }
        while y1 > y0, row(y1 - 1) { y1 -= 1 }
        let column = { x in (y0..<y1).allSatisfy { alike(back, pixel(x, $0), slack) } }
        while x0 < x1, column(x0) { x0 += 1 }
        while x1 > x0, column(x1 - 1) { x1 -= 1 }
        return x1 > x0 && y1 > y0 ? CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0) : box
    }
}

/// 有没有录屏权限。没有就申请一次，还没有就说明去哪开。
func needScreen() throws {
    guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else {
        throw Problem("系统没让 Atlas 录制屏幕。到“系统设置 › 隐私与安全性 › 录屏与系统录音”里打开，再重新打开 Atlas", "macOS isn’t letting Atlas record the screen. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording, then reopen Atlas")
    }
}
/// 每块屏幕各拍一张，倍率跟各自的屏幕走。`pointer` 带上鼠标指针，`hiding` 是不拍进去的窗口。
func shots(pointer: Bool = false, hiding: [CGWindowID] = []) async throws -> [(screen: NSScreen, shot: Shot)] {
    try needScreen()
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    let hidden = content.windows.filter { hiding.contains($0.windowID) }
    return try await withThrowingTaskGroup(of: (Int, Shot).self) { group in
        let screens = NSScreen.screens
        for (n, screen) in screens.enumerated() {
            guard let display = content.displays.first(where: { $0.displayID == screen.id }) else { continue }
            let (scale, size) = (screen.backingScaleFactor, screen.frame.size)
            group.addTask {
                let wanted = SCStreamConfiguration()
                (wanted.width, wanted.height, wanted.showsCursor) = (Int(size.width * scale), Int(size.height * scale), pointer)
                let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: display, excludingWindows: hidden), configuration: wanted)
                return (n, try Shot(image, scale: scale))
            }
        }
        var found: [Int: Shot] = [:]
        for try await (n, shot) in group { found[n] = shot }
        guard !found.isEmpty else { throw Problem("没有拍到屏幕", "Couldn’t capture the screen") }
        return found.sorted { $0.key < $1.key }.map { (screens[$0.key], $0.value) }
    }
}
extension NSScreen {
    var id: CGDirectDisplayID { deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID ?? 0 }
}

/// 能收键盘的浮层，不让 Atlas 跑到最前面。
final class Cover: NSPanel {
    override var canBecomeKey: Bool { true }
    override func constrainFrameRect(_ frame: NSRect, to _: NSScreen?) -> NSRect { frame }
    init(_ frame: NSRect, level: NSWindow.Level = .screenSaver) {
        super.init(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        self.level = level
        (isOpaque, backgroundColor, hasShadow, hidesOnDeactivate, isReleasedWhenClosed) = (false, .clear, false, false, false)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        acceptsMouseMovedEvents = true
        animationBehavior = .none
    }
}

/// 定住的一块屏幕。子类在上面画，坐标是像素，左上角是 0,0。
class Frozen: NSView {
    let shot: Shot
    var mouse: CGPoint?
    init(_ shot: Shot, _ size: CGSize) {
        self.shot = shot
        super.init(frame: CGRect(origin: .zero, size: size))
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    func at(_ event: NSEvent) -> CGPoint {
        let p = convert(event.locationInWindow, from: nil)
        return CGPoint(x: (p.x * shot.scale).rounded(.down), y: (p.y * shot.scale).rounded(.down))
    }
    override func mouseMoved(with event: NSEvent) { (mouse, needsDisplay) = (at(event), true) }
    override func mouseExited(with _: NSEvent) { (mouse, needsDisplay) = (nil, true) }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .crosshair) }
    override func keyDown(with event: NSEvent) {
        let step: CGFloat = event.modifierFlags.contains(.shift) ? 10 : 1
        switch event.keyCode {
        case 53: finish()
        case 123: nudge(-step, 0)
        case 124: nudge(step, 0)
        case 125: nudge(0, step)
        case 126: nudge(0, -step)
        case 36, 49, 76: if let mouse { choose(mouse) }
        default: typed(event.charactersIgnoringModifiers ?? "")
        }
    }
    func nudge(_ x: CGFloat, _ y: CGFloat) {
        guard let screen = window?.screen, let mouse else { return }
        let next = CGPoint(x: min(max(mouse.x + x, 0), CGFloat(shot.width - 1)), y: min(max(mouse.y + y, 0), CGFloat(shot.height - 1)))
        let place = CGDisplayBounds(screen.id).origin
        CGWarpMouseCursorPosition(CGPoint(x: place.x + (next.x + 0.5) / shot.scale, y: place.y + (next.y + 0.5) / shot.scale))
        CGAssociateMouseAndMouseCursorPosition(1)
        (self.mouse, needsDisplay) = (next, true)
    }
    /// 按了回车或空格。
    func choose(_: CGPoint) {}
    func typed(_: String) {}
    func finish() { NSApp.terminate(nil) }

    override func draw(_: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState()
        context.interpolationQuality = .none
        context.translateBy(x: 0, y: bounds.height)
        context.scaleBy(x: 1, y: -1)
        context.draw(shot.image, in: bounds)
        context.restoreGState()
    }
}

extension NSView {
    /// 一块说明，放在鼠标旁边，靠边时换到另一侧。
    func label(_ text: String, near point: CGPoint, swatch: NSColor? = nil) {
        let words = NSAttributedString(string: text, attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .medium), .foregroundColor: NSColor.white])
        let size = words.size()
        let extra: CGFloat = swatch == nil ? 0 : 22
        var box = CGRect(x: point.x + 16, y: point.y + 16, width: size.width + 20 + extra, height: size.height + 12)
        if box.maxX > bounds.maxX - 8 { box.origin.x = point.x - 16 - box.width }
        if box.maxY > bounds.maxY - 8 { box.origin.y = point.y - 16 - box.height }
        NSColor(white: 0.1, alpha: 0.92).setFill()
        NSBezierPath(roundedRect: box, xRadius: 8, yRadius: 8).fill()
        if let swatch {
            swatch.setFill()
            NSBezierPath(roundedRect: CGRect(x: box.minX + 10, y: box.midY - 7, width: 14, height: 14), xRadius: 4, yRadius: 4).fill()
        }
        words.draw(at: CGPoint(x: box.minX + 10 + extra, y: box.minY + 6))
    }
    /// 放大镜：一格一个像素，中间那格是 `x`、`y`。返回它占的地方。要在左上角是 0,0 的界面里画。
    @discardableResult
    func lens(_ shot: Shot, _ x: Int, _ y: Int, center: CGPoint) -> CGRect {
        let (cell, count) = (CGFloat(9), 15)
        let side = cell * CGFloat(count)
        let box = CGRect(x: center.x - side / 2, y: center.y - side / 2, width: side, height: side)
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(ovalIn: box).addClip()
        for row in 0..<count {
            for column in 0..<count {
                let (px, py) = (x + column - count / 2, y + row - count / 2)
                let inside = px >= 0 && py >= 0 && px < shot.width && py < shot.height
                (inside ? shot.color(px, py) : .black).setFill()
                CGRect(x: box.minX + CGFloat(column) * cell, y: box.minY + CGFloat(row) * cell, width: cell, height: cell).fill()
            }
        }
        NSGraphicsContext.restoreGraphicsState()
        for (color, width) in [(NSColor.black.withAlphaComponent(0.5), CGFloat(4)), (.white, 2)] {
            color.setStroke()
            let ring = NSBezierPath(ovalIn: box)
            ring.lineWidth = width
            ring.stroke()
            let middle = NSBezierPath(rect: CGRect(x: center.x - cell / 2, y: center.y - cell / 2, width: cell, height: cell))
            middle.lineWidth = width / 2
            middle.stroke()
        }
        return box
    }
}

/// 盖住全部屏幕，焦点给鼠标所在那块。
func freeze(_ make: @escaping (Shot, CGSize) -> Frozen) {
    Task { @MainActor in
        do {
            var covers: [Cover] = []
            for (screen, shot) in try await shots() {
                let cover = Cover(screen.frame)
                let view = make(shot, screen.frame.size)
                cover.contentView = view
                cover.orderFrontRegardless()
                covers.append(cover)
                let mouse = NSEvent.mouseLocation
                guard screen.frame.contains(mouse) else { continue }
                view.mouse = CGPoint(x: ((mouse.x - screen.frame.minX) * shot.scale).rounded(.down), y: ((screen.frame.maxY - mouse.y) * shot.scale).rounded(.down))
                cover.makeKeyAndOrderFront(nil)
                cover.makeFirstResponder(view)
            }
            kept = covers
        } catch { give(up: explain(error)) }
    }
    stay()
}
private var kept: [Cover] = []
