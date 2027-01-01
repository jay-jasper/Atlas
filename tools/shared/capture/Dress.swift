// 给截图或录屏垫背景：留白、圆角、阴影、比例。截图美化和录制编辑器用同一套。
import AppKit

struct Style {
    /// 四周留多少，按短边的比例。
    var pad = 0.08
    var radius = 0.015
    var shadow = 0.5
    /// `auto` 从图里取，`none` 透明，`#…` 单色，`#…,#…` 渐变。
    var back = "auto"
    /// 宽除以高，0 是不管。
    var ratio = 0.0
    /// 先去掉图自己多余的空边，内容才居中。
    var balance = true
    init(_ d: [String: Any] = [:]) {
        pad = d["pad"] as? Double ?? pad
        radius = d["radius"] as? Double ?? radius
        shadow = d["shadow"] as? Double ?? shadow
        back = d["back"] as? String ?? back
        ratio = d["ratio"] as? Double ?? ratio
        balance = d["balance"] as? Bool ?? balance
    }
}
func ink(_ hex: String) -> NSColor? {
    guard hex.count == 7, hex.hasPrefix("#"), let n = Int(hex.dropFirst(), radix: 16) else { return nil }
    return NSColor(srgbRed: CGFloat(n >> 16) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
}
/// 图里最显眼的颜色：越鲜艳、占得越多越算数。没有颜色的图给一个安静的灰蓝。
func mainColors(_ image: CGImage) -> (NSColor, NSColor) {
    let side = 40
    var bytes = [UInt8](repeating: 0, count: side * side * 4)
    CGContext(data: &bytes, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?
        .draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
    var weights = [Double](repeating: 0, count: 24)
    for at in stride(from: 0, to: bytes.count, by: 4) {
        let c = NSColor(srgbRed: CGFloat(bytes[at]) / 255, green: CGFloat(bytes[at + 1]) / 255, blue: CGFloat(bytes[at + 2]) / 255, alpha: 1)
        weights[min(23, Int(c.hueComponent * 24))] += Double(c.saturationComponent * c.saturationComponent * c.brightnessComponent)
    }
    let best = weights.indices.max { weights[$0] < weights[$1] }!
    guard weights[best] > 6 else { return (NSColor(srgbRed: 0.62, green: 0.68, blue: 0.76, alpha: 1), NSColor(srgbRed: 0.42, green: 0.48, blue: 0.58, alpha: 1)) }
    let hue = (CGFloat(best) + 0.5) / 24
    return (NSColor(hue: hue, saturation: 0.42, brightness: 0.95, alpha: 1), NSColor(hue: (hue + 0.07).truncatingRemainder(dividingBy: 1), saturation: 0.62, brightness: 0.72, alpha: 1))
}
/// 整张画布多大，图放在哪（左下角起）。录屏每一帧都一样，只算一次。
func canvas(_ content: CGSize, _ style: Style) -> (size: CGSize, place: CGRect) {
    let pad = min(content.width, content.height) * style.pad
    var size = CGSize(width: content.width + pad * 2, height: content.height + pad * 2)
    if style.ratio > 0 { if size.width / size.height < style.ratio { size.width = size.height * style.ratio } else { size.height = size.width / style.ratio } }
    // 视频要双数
    size = CGSize(width: (size.width / 2).rounded() * 2, height: (size.height / 2).rounded() * 2)
    return (size, CGRect(x: ((size.width - content.width) / 2).rounded(), y: ((size.height - content.height) / 2).rounded(), width: content.width, height: content.height))
}
/// 只画背景。`sample` 用来取颜色。
func backdrop(_ context: CGContext, _ size: CGSize, _ style: Style, sample: CGImage) {
    guard style.back != "none" else { return }
    let named = style.back.split(separator: ",").compactMap { ink(String($0)) }
    let two = named.isEmpty ? mainColors(sample) : (named[0], named.last!)
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let blend = CGGradient(colorsSpace: space, colors: [two.0.cgColor, two.1.cgColor] as CFArray, locations: [0, 1])!
    context.drawLinearGradient(blend, start: CGPoint(x: 0, y: size.height), end: CGPoint(x: size.width, y: 0), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
}
func dress(_ image: CGImage, _ style: Style) throws -> CGImage {
    var image = image
    if style.balance {
        let box = try Shot(image, scale: 1).shrink(CGRect(x: 0, y: 0, width: image.width, height: image.height), slack: 3)
        // 每边留一样多，不贴着字切
        let left = min(box.minX, box.minY, CGFloat(image.width) - box.maxX, CGFloat(image.height) - box.maxY)
        let even = box.insetBy(dx: -left, dy: -left).intersection(CGRect(x: 0, y: 0, width: image.width, height: image.height))
        if box.width > 20, box.height > 20, let cut = image.cropping(to: even) { image = cut }
    }
    let (size, place) = canvas(CGSize(width: image.width, height: image.height), style)
    let space = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
    guard let context = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("图片太大", "The image is too large") }
    backdrop(context, size, style, sample: image)
    let short = min(place.width, place.height)
    let shape = CGPath(roundedRect: place, cornerWidth: min(short / 2, short * style.radius), cornerHeight: min(short / 2, short * style.radius), transform: nil)
    if style.shadow > 0, style.back != "none" {
        context.saveGState()
        context.setShadow(offset: CGSize(width: 0, height: -short * 0.015), blur: short * 0.07 * style.shadow, color: CGColor(gray: 0, alpha: 0.6 * style.shadow + 0.1))
        context.addPath(shape)
        context.setFillColor(gray: 1, alpha: 1)
        context.fillPath()
        context.restoreGState()
    }
    context.addPath(shape)
    context.clip()
    context.draw(image, in: place)
    guard let made = context.makeImage() else { throw Problem("无法生成图片", "Couldn’t create the image") }
    return made
}
