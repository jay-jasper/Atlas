// 滚动截图：地方由截图那边框好，这里连着拍，再接成一张。
import AppKit
import ScreenCaptureKit

/// 一帧，留着灰度的行，用来找重叠。
struct Page {
    let image: CGImage
    let (width, height): (Int, Int)
    /// 每行取 `Page.columns` 个亮度。
    let rows: [UInt8]
    static let columns = 96
    init?(_ image: CGImage) {
        (self.image, width, height) = (image, image.width, image.height)
        // 横向压成 96 格，纵向不动：比起来快，小字也还分得开
        var small = [UInt8](repeating: 0, count: Page.columns * image.height)
        guard let context = CGContext(data: &small, width: Page.columns, height: image.height, bitsPerComponent: 8, bytesPerRow: Page.columns, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
        context.interpolationQuality = .low
        context.draw(image, in: CGRect(x: 0, y: 0, width: Page.columns, height: image.height))
        rows = small
    }
    /// 两行差多少，平均每格。
    func differ(_ y: Int, _ other: Page, _ z: Int) -> Int {
        var sum = 0
        let (a, b) = (y * Page.columns, z * Page.columns)
        for n in 0..<Page.columns { sum += abs(Int(rows[a + n]) - Int(other.rows[b + n])) }
        return sum / Page.columns
    }
    /// 一行里有没有东西。空白行到处都一样，不能拿来对。
    func busy(_ y: Int) -> Bool {
        let row = rows[(y * Page.columns)..<((y + 1) * Page.columns)]
        return Int(row.max()!) - Int(row.min()!) > 12
    }
}
enum Match { case same, moved(Int), lost }
/// 从 `old` 到 `new`，内容往上走了几行。`top`、`bottom` 是不动的头和尾有多高。
func compare(_ old: Page, _ new: Page, top: Int, bottom: Int) -> Match {
    let (from, to) = (top, old.height - bottom)
    let marks = stride(from: from, to: to, by: max(1, (to - from) / 160)).filter { new.busy($0) || old.busy($0) }
    guard marks.count > 4 else { return .same }
    if marks.allSatisfy({ old.differ($0, new, $0) < 4 }) { return .same }
    var best = (score: Double.infinity, by: 0)
    // 至少要有八分之一重叠，不然对上了也可能是碰巧
    let most = (to - from) * 7 / 8
    for by in -most...most where by != 0 {
        // 新图第 y 行，应该是旧图第 y+by 行
        let low = max(from, from - by), high = min(to, to - by)
        let step = max(1, (high - low) / 90)
        var (sum, count, y) = (0, 0, low)
        while y < high {
            if new.busy(y) || old.busy(y + by) { sum += min(60, new.differ(y, old, y + by)); count += 1 }
            y += step
            // 已经比最好的差很多，不用算完
            if count == 24, Double(sum) / 24 > best.score * 2 + 8 { break }
        }
        guard count >= 8 else { continue }
        let score = Double(sum) / Double(count) + Double(abs(by)) * 0.0005
        if score < best.score { best = (score, by) }
    }
    return best.score < 6 ? .moved(best.by) : .lost
}
/// 头尾多少行一直不动：滚了以后同一位置还一样。
func fixed(_ old: Page, _ new: Page) -> (top: Int, bottom: Int) {
    let h = old.height
    var (top, bottom) = (0, 0)
    while top < h / 3, old.differ(top, new, top) < 3 { top += 1 }
    while bottom < h / 3, old.differ(h - 1 - bottom, new, h - 1 - bottom) < 3 { bottom += 1 }
    // 只是空白对上了，不算固定的头
    if !(0..<top).contains(where: new.busy) { top = 0 }
    if !((h - bottom)..<h).contains(where: new.busy) { bottom = 0 }
    return (top, bottom)
}

/// 边滚边接。往回滚就接着对，不重复加。
final class Joiner {
    private(set) var pieces: [(image: CGImage, height: Int)] = []
    private var last: Page?
    private var edges: (top: Int, bottom: Int)?
    /// 最后一帧的下边在长图的哪里，最远到过哪里。
    private var (at, far) = (0, 0)
    var height: Int { far + (edges?.bottom ?? 0) }
    private(set) var lost = false
    var width: Int { last?.width ?? 0 }

    /// 加一帧，长图变长了是 `true`。
    func add(_ image: CGImage) -> Bool {
        guard let page = Page(image) else { return false }
        guard let old = last else {
            (last, at, far) = (page, page.height, page.height)
            pieces = [(image, page.height)]
            return true
        }
        guard page.width == old.width, page.height == old.height else { return false }
        let e = edges ?? fixed(old, page)
        switch compare(old, page, top: e.top, bottom: e.bottom) {
        case .same: lost = false; return false
        case .lost: lost = true; return false // 留着上一帧，用户往回滚一点就能接上
        case .moved(let by):
            lost = false
            if edges == nil {
                edges = e
                // 第一帧也去掉尾巴，尾巴最后再贴一次
                let keep = old.height - e.bottom
                if e.bottom > 0, let part = old.image.cropping(to: CGRect(x: 0, y: 0, width: old.width, height: keep)) { pieces = [(part, keep)] }
                (at, far) = (keep, keep)
            }
            last = page
            at += by
            guard at > far else { return false }
            let (more, end) = (min(at - far, page.height - e.top - e.bottom), page.height - e.bottom)
            guard let part = page.image.cropping(to: CGRect(x: 0, y: end - more, width: page.width, height: more)) else { return false }
            pieces.append((part, more))
            far = at
            return true
        }
    }
    func image(longest: Int? = nil) -> CGImage? {
        guard let last else { return nil }
        var all = pieces
        if let e = edges, e.bottom > 0, let tail = last.image.cropping(to: CGRect(x: 0, y: last.height - e.bottom, width: last.width, height: e.bottom)) { all.append((tail, e.bottom)) }
        let height = all.reduce(0) { $0 + $1.height }
        let scale = longest.map { min(1, CGFloat($0) / CGFloat(max(height, 1))) } ?? 1
        guard let context = CGContext(data: nil, width: max(1, Int(CGFloat(last.width) * scale)), height: max(1, Int(CGFloat(height) * scale)), bitsPerComponent: 8, bytesPerRow: 0, space: last.image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        var y = height
        for piece in all {
            y -= piece.height
            context.draw(piece.image, in: CGRect(x: 0, y: CGFloat(y) * scale, width: CGFloat(last.width) * scale, height: CGFloat(piece.height) * scale))
        }
        return context.makeImage()
    }
}

/// 自检：做一张有固定头尾的长页面，假装滚动，看接回来是不是一样。
func check() throws -> Any {
    let (w, h, page) = (400, 300, 2000)
    var long = [UInt8](repeating: 255, count: w * page * 4)
    var seed: UInt64 = 7
    for y in 0..<page where (y / 14) % 2 == 0 {
        for x in stride(from: 20, to: 380, by: 6) {
            seed = seed &* 6364136223846793005 &+ 1442695040888963407 &+ UInt64(y / 14)
            if (seed >> 40) % 3 == 0 { for d in 0..<5 { for c in 0..<3 { long[(y * w + x + d) * 4 + c] = 30 } } }
        }
    }
    func frame(_ at: Int) -> CGImage {
        var out = Array(long[(at * w * 4)..<((at + h) * w * 4)])
        for y in 0..<30 { for x in 0..<w { for c in 0..<3 { out[(y * w + x) * 4 + c] = x % 40 < 20 ? 90 : 200 } } }
        for y in (h - 20)..<h { for x in 0..<w { for c in 0..<3 { out[(y * w + x) * 4 + c] = x % 60 < 20 ? 20 : 160 } } }
        let data = CGDataProvider(data: Data(out) as CFData)!
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: data, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    }
    let joiner = Joiner()
    var said: [Bool] = []
    // 往下、停住、往回、再往下、一下跳太远、回来接上
    for at in [0, 60, 60, 170, 120, 260, 900, 330, 480] {
        _ = joiner.add(frame(at))
        said.append(joiner.lost)
    }
    let made = try Shot(joiner.image()!, scale: 1)
    // 去掉头尾，逐个像素比
    var wrong = 0
    for y in 30..<(made.height - 20) { for x in stride(from: 0, to: w, by: 3) where made.pixel(x, y).r != Int(long[(y * w + x) * 4]) { wrong += 1 } }
    return ["height": made.height, "wrong": wrong, "lost": said.filter { $0 }.count]
}

// MARK: 界面

let arguments = Array(CommandLine.arguments.dropFirst())
let options = arguments.first.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? [:]
if arguments.first == "check" { once(["check": { _ in try check() }]) }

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
final class Session: NSObject {
    let joiner = Joiner()
    let screen: NSScreen
    /// 框在屏幕上的位置，左下角起。
    let area: CGRect
    let (cover, outline) = (Cover(.zero, level: .statusBar), Outline())
    let panel = Cover(.zero, level: .statusBar)
    let (preview, words) = (NSImageView(), NSTextField(labelWithString: ""))
    private var busy = false
    private var ours: [SCWindow] = []
    private var display: SCDisplay?
    private var timer: Timer?

    init(_ area: CGRect) {
        self.area = area
        screen = NSScreen.screens.max { a, b in a.frame.intersection(area).width * a.frame.intersection(area).height < b.frame.intersection(area).width * b.frame.intersection(area).height }!
        super.init()
        cover.setFrame(screen.frame, display: false)
        cover.ignoresMouseEvents = true
        outline.hole = area.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY)
        cover.contentView = outline
        cover.orderFrontRegardless()
        let glass = NSVisualEffectView()
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 12
        glass.layer?.masksToBounds = true
        words.font = .systemFont(ofSize: 12)
        words.maximumNumberOfLines = 3
        words.preferredMaxLayoutWidth = 170
        words.stringValue = say("慢慢往下滚", "Scroll down slowly")
        preview.imageScaling = .scaleProportionallyUpOrDown
        preview.imageAlignment = .alignBottom
        for way in [NSLayoutConstraint.Orientation.vertical, .horizontal] { preview.setContentCompressionResistancePriority(.init(1), for: way); preview.setContentHuggingPriority(.init(1), for: way) }
        let done = NSButton(title: say("完成", "Done"), target: self, action: #selector(finish))
        let stop = NSButton(title: say("取消", "Cancel"), target: self, action: #selector(cancel))
        for button in [done, stop] { button.refusesFirstResponder = true }
        let stack = NSStackView(views: [preview, words, NSStackView(views: [stop, done])])
        (stack.orientation, stack.spacing) = (.vertical, 8)
        stack.edgeInsets = NSEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
        stack.autoresizingMask = [.width, .height]
        glass.addSubview(stack)
        // 放在框旁边，左右都放不下才压在框里
        let size = CGSize(width: 190, height: min(420, screen.visibleFrame.height - 40))
        let x = area.maxX + 14 + size.width < screen.frame.maxX ? area.maxX + 14 : area.minX - 14 - size.width > screen.frame.minX ? area.minX - 14 - size.width : area.maxX - size.width - 10
        panel.setFrame(CGRect(x: x, y: min(max(area.maxY - size.height, screen.visibleFrame.minY + 10), screen.visibleFrame.maxY - size.height), width: size.width, height: size.height), display: false)
        panel.contentView = glass
        stack.frame = glass.bounds
        panel.orderFrontRegardless()
        panel.makeKey()
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            if event.keyCode == 53 { self?.cancel(); return nil }
            if [36, 76].contains(event.keyCode) { self?.finish(); return nil }
            return event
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
                outline.color = joiner.lost ? .systemOrange : .white
                outline.needsDisplay = true
                words.stringValue = joiner.lost ? say("滚太快了，往回一点", "Too fast. Scroll back a little") : say("已经 \(joiner.height) 像素高。滚完按“完成”", "\(joiner.height) px tall so far. Press Done when finished")
                if let small { preview.image = NSImage(cgImage: small, size: .zero) }
                // 再长很多应用都打不开了
                if joiner.height > 30000 { finish() }
            }
        }
    }
    @objc func cancel() { tell(NSNull()); exit(0) }
    @objc func finish() {
        timer?.invalidate()
        // 正在接的那一帧等它接完
        guard !busy else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.finish() }; return }
        guard let image = joiner.image() else { return cancel() }
        do {
            let scale = screen.backingScaleFactor
            let keep = options["keep"] as? Bool ?? true
            let file = try keep ? keepShot(image, scale: scale, name: say("长截图", "Scrolling capture")) : passShot(image, scale: scale)
            try copyShot(image, scale: scale, file: file)
            report("c", (file, keep), flip(area), more: ["said": say("长图已复制，\(image.height) 像素高", "Copied an image \(image.height) px tall")])
        } catch { give(up: explain(error)) }
    }
}
NSApplication.shared.setActivationPolicy(.accessory)
follow(options)
do { try needScreen() } catch { give(up: explain(error)) }
guard let f = options["frame"] as? [Double], f.count == 4 else { give(up: "frame") }
let session = Session(flip(CGRect(x: f[0], y: f[1], width: f[2], height: f[3])).integral)
withExtendedLifetime(session) { stay() }
