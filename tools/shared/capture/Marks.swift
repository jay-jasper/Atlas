// 图上的标注：方框、箭头、文字、编号、打码。画在屏幕上和写进图片用的是同一份代码。
import AppKit

enum Kind: Int, CaseIterable {
    case box = 1, oval, arrow, line, pen, light, text, number, hide, mosaic, spot
    var symbol: String { ["rectangle", "circle", "arrow.up.right", "line.diagonal", "pencil.tip", "highlighter", "textformat", "1.circle", "square.fill", "checkerboard.rectangle", "flashlight.on.fill"][rawValue - 1] }
    var name: String {
        [say("方框", "Rectangle"), say("圆", "Ellipse"), say("箭头", "Arrow"), say("直线", "Line"), say("画笔", "Pen"), say("荧光笔", "Highlighter"), say("文字", "Text"), say("编号", "Number"), say("遮住", "Cover up"), say("马赛克，只挡一眼", "Mosaic, hides at a glance only"), say("聚光灯", "Spotlight")][rawValue - 1]
    }
    /// 按哪个键。数字只有九个，后面的用字母。
    var key: String { self == .mosaic ? "m" : self == .spot ? "f" : "\(rawValue)" }
}
/// 标注下面的图和它画在哪，马赛克要看着它画。
struct Ground {
    let image: CGImage, place: CGRect
}
final class Mark {
    let kind: Kind
    /// 图上的坐标，左上角是 0,0，单位是点。
    var points: [CGPoint]
    var color: NSColor
    var width: CGFloat
    var text = ""
    var number = 0
    /// 放大几倍画。再打开以前标过的图，一点对的像素可能变了，字和线要跟着变才对得上。
    var zoom: CGFloat = 1
    init(_ kind: Kind, _ at: CGPoint, _ color: NSColor, _ width: CGFloat) { (self.kind, points, self.color, self.width) = (kind, [at, at], color, width) }
    func copy() -> Mark {
        let made = Mark(kind, .zero, color, width)
        (made.points, made.text, made.number, made.zoom) = (points, text, number, zoom)
        return made
    }

    var rect: CGRect { CGRect(x: min(points[0].x, points[1].x), y: min(points[0].y, points[1].y), width: abs(points[1].x - points[0].x), height: abs(points[1].y - points[0].y)) }
    var font: NSFont { .systemFont(ofSize: (10 + width * 3.2) * zoom, weight: .semibold) }
    private var thick: CGFloat { width * zoom }
    private var words: NSAttributedString {
        let shade = NSShadow()
        (shade.shadowColor, shade.shadowBlurRadius) = (NSColor.black.withAlphaComponent(0.35), 2)
        return NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 10 + width * 3.2, weight: .semibold), .foregroundColor: color, .shadow: shade])
    }
    private var radius: CGFloat { (9 + width * 1.5) * zoom }
    /// 占多大地方，选中时画框用。
    var bounds: CGRect {
        switch kind {
        case .text: CGRect(origin: points[0], size: CGSize(width: words.size().width * zoom, height: words.size().height * zoom)).insetBy(dx: -4, dy: -3)
        case .number: CGRect(x: points[0].x - radius, y: points[0].y - radius, width: radius * 2, height: radius * 2)
        case .pen, .light:
            points.dropFirst().reduce(CGRect(origin: points[0], size: .zero)) { $0.union(CGRect(origin: $1, size: .zero)) }.insetBy(dx: -thick, dy: -thick)
        default: rect.insetBy(dx: -thick / 2 - 2, dy: -thick / 2 - 2)
        }
    }
    /// 箭头有多长。它和荧光笔都比 `bounds` 宽，最多宽出这么多。
    private var reach: CGFloat { (8 + width * 3) * zoom }
    /// 画出来碰得到的地方，宁可多算。
    var touch: CGRect { bounds.insetBy(dx: -reach, dy: -reach) }
    /// 太小的是误点，不留。
    var empty: Bool {
        switch kind {
        case .text: text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        case .number: false
        case .pen, .light: points.count < 3
        default: rect.width < 3 && rect.height < 3
        }
    }
    func hit(_ p: CGPoint) -> Bool {
        let slack = max(8, thick)
        guard bounds.insetBy(dx: -slack, dy: -slack).contains(p) else { return false }
        let near = { (a: CGPoint, b: CGPoint) -> Bool in
            let (dx, dy) = (b.x - a.x, b.y - a.y)
            let t = max(0, min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / max(dx * dx + dy * dy, 0.001)))
            return hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= slack
        }
        switch kind {
        case .arrow, .line: return near(points[0], points[1])
        case .pen, .light: return zip(points, points.dropFirst()).contains { near($0, $1) }
        // 空心的只认边，里面还能接着画
        case .box, .oval, .spot: return !rect.insetBy(dx: slack, dy: slack).contains(p) || rect.width < slack * 3
        default: return true
        }
    }
    func move(_ dx: CGFloat, _ dy: CGFloat) { points = points.map { CGPoint(x: $0.x + dx, y: $0.y + dy) } }

    func draw(on ground: Ground? = nil) {
        color.setStroke()
        color.setFill()
        let path = NSBezierPath()
        (path.lineWidth, path.lineCapStyle, path.lineJoinStyle) = (thick, .round, .round)
        switch kind {
        case .box: path.appendRoundedRect(rect, xRadius: 3, yRadius: 3); path.stroke()
        case .oval: path.appendOval(in: rect); path.stroke()
        case .line: path.move(to: points[0]); path.line(to: points[1]); path.stroke()
        case .arrow:
            let (a, b) = (points[0], points[1])
            let (length, angle) = (hypot(b.x - a.x, b.y - a.y), atan2(b.y - a.y, b.x - a.x))
            let head = min(length * 0.6, reach)
            let at = { (back: CGFloat, side: CGFloat) in CGPoint(x: b.x - back * cos(angle) - side * sin(angle), y: b.y - back * sin(angle) + side * cos(angle)) }
            path.move(to: a)
            path.line(to: at(head * 0.8, 0))
            path.stroke()
            let tip = NSBezierPath()
            tip.move(to: b)
            tip.line(to: at(head, head * 0.55))
            tip.line(to: at(head * 0.75, 0))
            tip.line(to: at(head, -head * 0.55))
            tip.close()
            tip.fill()
        case .pen, .light:
            if kind == .light {
                path.lineWidth = (width * 4 + 6) * zoom
                color.withAlphaComponent(0.38).setStroke()
            }
            path.move(to: points[0])
            // 用中点连，线才圆滑
            for (a, b) in zip(points.dropFirst(), points.dropFirst(2)) {
                let mid = CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
                path.curve(to: mid, controlPoint1: a, controlPoint2: a)
            }
            path.line(to: points[points.count - 1])
            path.stroke()
        case .text:
            // 同一个字号整个放大：换成别的字号，系统字体的字距会跟着变，再打开时就和原来差一点
            let context = NSGraphicsContext.current?.cgContext
            context?.saveGState()
            context?.translateBy(x: points[0].x, y: points[0].y)
            context?.scaleBy(x: zoom, y: zoom)
            words.draw(at: .zero)
            context?.restoreGState()
        case .number:
            NSBezierPath(ovalIn: bounds).fill()
            let light = (color.usingColorSpace(.sRGB)?.redComponent ?? 0) * 0.3 + (color.usingColorSpace(.sRGB)?.greenComponent ?? 0) * 0.6 > 0.65
            let digit = NSAttributedString(string: "\(number)", attributes: [.font: NSFont.systemFont(ofSize: radius * 1.15, weight: .bold), .foregroundColor: light ? NSColor.black : .white])
            let size = digit.size()
            digit.draw(at: CGPoint(x: points[0].x - size.width / 2, y: points[0].y - size.height / 2))
        // 实心的，下面的像素不会留在图片里
        case .hide: rect.fill()
        case .mosaic:
            guard let ground, let (small, box) = blocks(ground) else { return }
            NSImage(cgImage: small, size: box.size).draw(in: box, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.none.rawValue])
        case .spot: break // 几块要一起画，见 `drawMarks`
        }
    }
    /// 一格缩成一个像素，再放大画回去。线越粗格子越大。
    private func blocks(_ ground: Ground) -> (CGImage, CGRect)? {
        let scale = CGFloat(ground.image.width) / ground.place.width
        let box = rect.intersection(ground.place)
        guard !box.isEmpty, let part = ground.image.cropping(to: CGRect(x: (box.minX - ground.place.minX) * scale, y: (box.minY - ground.place.minY) * scale, width: box.width * scale, height: box.height * scale)) else { return nil }
        let block = (6 + width * 2) * zoom
        let (w, h) = (max(1, Int((box.width / block).rounded())), max(1, Int((box.height / block).rounded())))
        guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.interpolationQuality = .high
        context.draw(part, in: CGRect(x: 0, y: 0, width: w, height: h))
        return context.makeImage().map { ($0, box) }
    }
}
/// 哪些要画死在底图里，哪些以后还能挪。遮住的和马赛克一定画死；压在它们下面的（例如先写的字又被遮住）也画死，不然能从记录里读出来。
/// 有一截裁在 `crop` 外面的也画死：没进图的那半句字，记录里也不该有。画死的在下、留着的在上，画出来和原来一样。
func settled(_ marks: [Mark], in crop: CGRect) -> (baked: [Mark], loose: [Mark]) {
    let hides = marks.contains { $0.kind == .hide }
    var (baked, loose): ([Mark], [Mark]) = ([], [])
    for mark in marks.reversed() {
        let fixed = switch mark.kind {
        case .hide, .mosaic: true
        // 聚光灯压在所有遮住的下面，留着就会把它们也压暗
        case .spot: hides
        default: !crop.contains(mark.bounds) || baked.contains { $0.kind != .mosaic && $0.kind != .spot && $0.touch.intersects(mark.touch) }
        }
        if fixed { baked.insert(mark, at: 0) } else { loose.insert(mark, at: 0) }
    }
    return (baked, loose)
}
/// 还能再改的：盖好以后的底图，和上面能挪的标注。`corner` 是底图的左上角在标注坐标里的哪里。
struct Layers {
    let base: CGImage, marks: [Mark], scale: CGFloat, corner: CGPoint
}
/// 从下往上：马赛克是图的一部分，聚光灯压暗四周，别的画在最上面。
func drawMarks(_ marks: [Mark], on ground: Ground) {
    marks.filter { $0.kind == .mosaic }.forEach { $0.draw(on: ground) }
    let spots = marks.filter { $0.kind == .spot }
    if !spots.isEmpty, let context = NSGraphicsContext.current?.cgContext {
        // 单独一层，两块叠在一起的地方才不会又变暗
        context.beginTransparencyLayer(in: ground.place, auxiliaryInfo: nil)
        NSColor.black.withAlphaComponent(0.55).setFill()
        context.fill(ground.place)
        context.setBlendMode(.clear)
        for spot in spots { context.addPath(CGPath(roundedRect: spot.rect, cornerWidth: min(8, spot.rect.width / 2), cornerHeight: min(8, spot.rect.height / 2), transform: nil)) ; context.fillPath() }
        context.endTransparencyLayer()
    }
    marks.filter { ![.mosaic, .spot].contains($0.kind) }.forEach { $0.draw() }
}
/// 把图裁到 `crop`（点），叠上标注，按原来的像素写出来。
func render(_ image: CGImage, scale: CGFloat, crop: CGRect, marks: [Mark]) throws -> CGImage {
    let box = CGRect(x: (crop.minX * scale).rounded(), y: (crop.minY * scale).rounded(), width: (crop.width * scale).rounded(), height: (crop.height * scale).rounded())
    guard let part = image.cropping(to: box) else { throw Problem("框的地方不在图里", "The selection is outside the image") }
    guard !marks.isEmpty else { return part }
    let space = part.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
    guard let context = CGContext(data: nil, width: part.width, height: part.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("图片太大", "The image is too large") }
    context.draw(part, in: CGRect(x: 0, y: 0, width: part.width, height: part.height))
    context.translateBy(x: 0, y: CGFloat(part.height))
    context.scaleBy(x: scale, y: -scale)
    context.translateBy(x: -box.minX / scale, y: -box.minY / scale)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
    drawMarks(marks, on: Ground(image: image, place: CGRect(x: 0, y: 0, width: CGFloat(image.width) / scale, height: CGFloat(image.height) / scale)))
    NSGraphicsContext.restoreGraphicsState()
    guard let made = context.makeImage() else { throw Problem("画不出来", "Couldn’t draw it") }
    return made
}
