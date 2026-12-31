// 把图上的字换掉，和给用户看一张图的小窗：截图翻译用。
import AppKit

/// 一块要换的字。`box` 是图上的像素，左上角起；`line` 是原来一行多高。
private struct Block { let box: CGRect, line: CGFloat, text: String }

/// 在原来的位置写上新的字。底色取周围的，字色取底色的反面。
func writeOver(_ job: Job) throws -> Any? {
    let given = try Given(job)
    let (width, height) = (CGFloat(given.image.width), CGFloat(given.image.height))
    let blocks = (job.data["blocks"] as? [[String: Any]] ?? []).prefix(500).compactMap { one -> Block? in
        guard let x = one["x"] as? Double, let y = one["y"] as? Double, let w = one["width"] as? Double, let h = one["height"] as? Double, let line = one["line"] as? Double, let text = one["text"] as? String, w > 0, h > 0, line > 0 else { return nil }
        return Block(box: CGRect(x: x * width, y: y * height, width: w * width, height: h * height), line: line * height, text: text)
    }
    let shot = try Shot(given.image, scale: 1)
    guard let context = CGContext(data: nil, width: given.image.width, height: given.image.height, bitsPerComponent: 8, bytesPerRow: 0, space: shot.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Trouble("limit:image") }
    context.draw(given.image, in: CGRect(x: 0, y: 0, width: width, height: height))
    context.translateBy(x: 0, y: height)
    context.scaleBy(x: 1, y: -1)
    let before = NSGraphicsContext.current
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
    defer { NSGraphicsContext.current = before }
    for one in blocks {
        if job.stopped { throw Trouble("failed:stopped") }
        let box = one.box.insetBy(dx: -one.line * 0.12, dy: -one.line * 0.08)
        // 四周取一圈，出现最多的就是底色
        var seen: [Int: (Int, NSColor)] = [:]
        for n in 0..<24 {
            let t = CGFloat(n % 12) / 12
            let p = n < 12 ? CGPoint(x: box.minX + box.width * t, y: box.minY - 1) : CGPoint(x: box.minX + box.width * t, y: box.maxY + 1)
            let c = shot.pixel(Int(p.x), Int(p.y))
            let key = c.r / 12 * 10000 + c.g / 12 * 100 + c.b / 12
            seen[key] = ((seen[key]?.0 ?? 0) + 1, shot.color(Int(p.x), Int(p.y)))
        }
        let back = seen.values.max { $0.0 < $1.0 }!.1.usingColorSpace(.sRGB) ?? .white
        back.setFill()
        box.fill()
        let dark = back.redComponent * 0.3 + back.greenComponent * 0.59 + back.blueComponent * 0.11 < 0.55
        // 字号从原来的开始往小试，直到放得下
        var size = one.line * 0.82
        var words = NSAttributedString()
        while size > 6 {
            words = NSAttributedString(string: one.text, attributes: [.font: NSFont.systemFont(ofSize: size), .foregroundColor: dark ? NSColor.white : .black])
            if words.boundingRect(with: CGSize(width: box.width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin]).height <= box.height + 1 { break }
            size *= 0.93
        }
        words.draw(with: box, options: [.usesLineFragmentOrigin])
    }
    guard let made = context.makeImage() else { throw Trouble("failed:write") }
    return try hold(made, job, dpi: given.dpi)
}

/// 一张图的小窗，浮在别的窗口上面，不抢走正在用的应用。`other` 是能换着看的另一张。
final class PictureWindow: NSObject, NSWindowDelegate {
    private let job: Job
    private let window: NSPanel
    private let views: [NSImageView]
    private let swap = NSButton()
    static func open(_ job: Job) throws {
        let paths = [try job.text("path")] + [job.data["other"] as? String].compactMap { $0 }
        let images = try paths.map { path -> (CGImage, Double) in
            guard let picture = try? Picture(URL(fileURLWithPath: path)), let image = try? picture.image() else { throw Trouble("failed:notImage") }
            return (image, picture.info[kCGImagePropertyDPIWidth] as? Double ?? 72)
        }
        let one = PictureWindow(job, images)
        job.onStop = { one.close() }
        one.show()
    }
    private init(_ job: Job, _ images: [(image: CGImage, dpi: Double)]) {
        self.job = job
        let scale = images[0].dpi >= 143 ? (images[0].dpi / 72).rounded() : 1
        let size = CGSize(width: Double(images[0].image.width) / scale, height: Double(images[0].image.height) / scale)
        let screen = mouseScreen.visibleFrame
        let fit = min(1, screen.width * 0.85 / size.width, (screen.height * 0.85 - 44) / size.height)
        views = images.map { NSImageView(image: NSImage(cgImage: $0.image, size: size)) }
        window = NSPanel(contentRect: CGRect(x: 0, y: 0, width: max(360, size.width * fit), height: max(120, size.height * fit) + 44), styleMask: [.titled, .closable, .resizable, .nonactivatingPanel, .utilityWindow], backing: .buffered, defer: false)
        super.init()
        (window.title, window.level, window.isReleasedWhenClosed, window.hidesOnDeactivate, window.delegate) = (job.data["title"] as? String ?? "", .floating, false, false, self)
        for (n, view) in views.enumerated() {
            (view.imageScaling, view.isHidden) = (.scaleProportionallyUpOrDown, n > 0)
            for way in [NSLayoutConstraint.Orientation.vertical, .horizontal] { view.setContentHuggingPriority(.init(1), for: way); view.setContentCompressionResistancePriority(.init(1), for: way) }
        }
        let bar = NSStackView(views: [NSView()] + buttons())
        bar.edgeInsets = NSEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        let stack = NSStackView(views: views + [bar])
        (stack.orientation, stack.spacing) = (.vertical, 0)
        window.contentView = stack
        // `at` 是原来在屏幕上的位置，左上角起：盖回原处
        if let at = job.data["at"] as? [Double], at.count == 4 {
            let place = flip(CGRect(x: at[0], y: at[1], width: at[2], height: at[3]))
            window.setFrameTopLeftPoint(NSPoint(x: min(place.minX, screen.maxX - window.frame.width), y: max(place.maxY + 28, screen.minY + window.frame.height)))
        } else { window.center() }
    }
    private func buttons() -> [NSButton] {
        var all: [NSButton] = []
        if views.count > 1 {
            (swap.title, swap.bezelStyle, swap.target, swap.action) = (word("other"), .rounded, self, #selector(turn))
            all.append(swap)
        }
        for (n, title) in (job.data["buttons"] as? [String] ?? []).prefix(5).enumerated() {
            let button = NSButton(title: title, target: self, action: #selector(pressed))
            button.tag = n
            all.append(button)
        }
        all.forEach { $0.refusesFirstResponder = true }
        return all
    }
    private func word(_ name: String) -> String { (job.data["words"] as? [String: String])?[name] ?? "" }
    @objc private func turn() {
        views.forEach { $0.isHidden.toggle() }
        swap.title = word(views[0].isHidden ? "back" : "other")
    }
    @objc private func pressed(_ button: NSButton) { job.say(["pressed": button.tag]) }
    private func show() {
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(nil)
        keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.window === window, event.keyCode == 53 else { return event }
            window.close()
            return nil
        }
    }
    private var keys: Any?
    private func close() {
        if let keys { NSEvent.removeMonitor(keys) }
        keys = nil
        window.delegate = nil
        window.close()
    }
    func windowWillClose(_: Notification) { job.finish() }
}
