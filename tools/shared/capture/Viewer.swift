// 做完一张图以后给用户看：放在原来的位置，下面几个按钮。
import AppKit

final class Viewer: NSObject, NSWindowDelegate {
    let window: NSPanel
    let picture: PictureView
    private let bar = NSStackView()
    var closed: () -> Void = { exit(0) }
    /// `at` 是原来在屏幕上的位置，左上角起。
    init(_ image: CGImage, scale: CGFloat, title: String, at: CGRect? = nil) {
        let screen = mouseScreen.visibleFrame
        let size = CGSize(width: CGFloat(image.width) / scale, height: CGFloat(image.height) / scale)
        let fit = min(1, screen.width * 0.85 / size.width, (screen.height * 0.85 - 44) / size.height)
        picture = PictureView(image)
        window = NSPanel(contentRect: CGRect(x: 0, y: 0, width: max(360, size.width * fit), height: max(120, size.height * fit) + 44), styleMask: [.titled, .closable, .resizable, .nonactivatingPanel, .utilityWindow], backing: .buffered, defer: false)
        super.init()
        (window.title, window.level, window.isReleasedWhenClosed, window.hidesOnDeactivate, window.delegate) = (title, .floating, false, false, self)
        bar.edgeInsets = NSEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        let stack = NSStackView(views: [picture, bar])
        (stack.orientation, stack.spacing) = (.vertical, 0)
        window.contentView = stack
        if let at { window.setFrameTopLeftPoint(NSPoint(x: min(at.minX, screen.maxX - window.frame.width), y: max(flip(at).maxY + 28, screen.minY + window.frame.height))) } else { window.center() }
    }
    func show(_ buttons: [NSView]) {
        for view in [NSView()] + buttons { bar.addArrangedSubview(view); (view as? NSButton)?.refusesFirstResponder = true }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(picture)
    }
    func windowWillClose(_: Notification) { closed() }
}
final class PictureView: NSView {
    var image: CGImage { didSet { needsDisplay = true } }
    /// 叠在图上画的，坐标是图的像素，左上角起。
    var over: () -> Void = {}
    var click: (CGPoint) -> Void = { _ in }
    var drag: (CGRect, Bool) -> Void = { _, _ in }
    var escape: () -> Void = { exit(0) }
    private var from: CGPoint?
    init(_ image: CGImage) {
        self.image = image
        super.init(frame: .zero)
        for way in [NSLayoutConstraint.Orientation.vertical, .horizontal] { setContentHuggingPriority(.init(1), for: way) }
    }
    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    private var fit: (scale: CGFloat, x: CGFloat, y: CGFloat) {
        let s = min(bounds.width / CGFloat(image.width), bounds.height / CGFloat(image.height))
        return (s, (bounds.width - CGFloat(image.width) * s) / 2, (bounds.height - CGFloat(image.height) * s) / 2)
    }
    override func draw(_: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        let f = fit
        context.saveGState()
        context.translateBy(x: f.x, y: f.y)
        context.scaleBy(x: f.scale, y: f.scale)
        NSImage(cgImage: image, size: CGSize(width: image.width, height: image.height)).draw(in: CGRect(x: 0, y: 0, width: image.width, height: image.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
        over()
        context.restoreGState()
    }
    private func at(_ event: NSEvent) -> CGPoint {
        let (p, f) = (convert(event.locationInWindow, from: nil), fit)
        return CGPoint(x: (p.x - f.x) / f.scale, y: (p.y - f.y) / f.scale)
    }
    private func box(_ a: CGPoint, _ b: CGPoint) -> CGRect { CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y)).intersection(CGRect(x: 0, y: 0, width: image.width, height: image.height)) }
    override func mouseDown(with event: NSEvent) { from = at(event) }
    override func mouseDragged(with event: NSEvent) { if let from { drag(box(from, at(event)), false) } }
    override func mouseUp(with event: NSEvent) {
        guard let from else { return }
        let to = at(event)
        self.from = nil
        if hypot(to.x - from.x, to.y - from.y) < 6 { click(to) } else { drag(box(from, to), true) }
    }
    override func keyDown(with event: NSEvent) { event.keyCode == 53 ? escape() : super.keyDown(with: event) }
}
/// 在图上画：给一个左上角起的画布，画完拿回新图。
func paint(_ image: CGImage, _ draw: () -> Void) throws -> CGImage {
    let space = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
    guard let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("图片太大", "The image is too large") }
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    context.translateBy(x: 0, y: CGFloat(image.height))
    context.scaleBy(x: 1, y: -1)
    let before = NSGraphicsContext.current
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
    draw()
    NSGraphicsContext.current = before
    guard let made = context.makeImage() else { throw Problem("无法生成图片", "Couldn’t create the image") }
    return made
}
/// 截图交来的位置。
func placeFrom(_ text: String?) -> CGRect? {
    guard let text, let f = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [Double], f.count == 4 else { return nil }
    return CGRect(x: f[0], y: f[1], width: f[2], height: f[3])
}
/// 没给图片就让用户在屏幕上框一块。
func given(_ path: String?) throws -> (image: CGImage, scale: CGFloat)? {
    if let path, !path.isEmpty {
        let url = URL(fileURLWithPath: path)
        return (try Picture(url).image(), scaleOf(url))
    }
    let scale = mouseScreen.backingScaleFactor
    return try capture().map { (try bitmap($0), scale) }
}
