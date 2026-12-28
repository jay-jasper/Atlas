import AppKit

/// 水印画好了是一张透明的图，按图宽的比例缩放。
func mark(_ input: [String: Any], width: CGFloat) throws -> CGImage {
    let wide = max(8, width * CGFloat(input["size"] as? Double ?? 0.2))
    if input["kind"] as? String == "image" {
        guard let path = input["logo"] as? String, !path.isEmpty else { throw Problem("先选一张水印图片", "Choose a watermark image first") }
        let image = try Picture(URL(fileURLWithPath: path)).image()
        let size = CGSize(width: wide, height: wide * CGFloat(image.height) / CGFloat(image.width))
        guard let context = CGContext(data: nil, width: Int(size.width), height: max(1, Int(size.height)), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("水印太大", "The watermark is too large") }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(origin: .zero, size: size))
        return context.makeImage()!
    }
    let text = input["text"] as? String ?? ""
    let one = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 100, weight: .semibold)]).size()
    let shade = NSShadow()
    (shade.shadowColor, shade.shadowBlurRadius) = (NSColor.black.withAlphaComponent(0.6), max(2, wide * 0.01))
    let words = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 100 * wide / max(one.width, 1), weight: .semibold), .foregroundColor: ink(input["color"] as? String ?? "#FFFFFF") ?? .white, .shadow: shade])
    let size = words.size()
    guard let context = CGContext(data: nil, width: Int(size.width) + 8, height: Int(size.height) + 8, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("水印太大", "The watermark is too large") }
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    words.draw(at: CGPoint(x: 4, y: 4))
    NSGraphicsContext.current = nil
    return context.makeImage()!
}
func stamp(_ image: CGImage, _ input: [String: Any]) throws -> CGImage {
    let (w, h) = (CGFloat(image.width), CGFloat(image.height))
    let logo = try mark(input, width: w)
    let (lw, lh) = (CGFloat(logo.width), CGFloat(logo.height))
    let (margin, place) = (min(w, h) * 0.03, input["place"] as? String ?? "bottom-right")
    return try paint(image) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.setAlpha(CGFloat(input["alpha"] as? Double ?? 0.6))
        let draw = { (x: CGFloat, y: CGFloat) in
            // 画布是左上角起的，图要翻回来
            context.saveGState()
            context.translateBy(x: x, y: y + lh)
            context.scaleBy(x: 1, y: -1)
            context.draw(logo, in: CGRect(x: 0, y: 0, width: lw, height: lh))
            context.restoreGState()
        }
        if place == "tile" {
            context.translateBy(x: w / 2, y: h / 2)
            context.rotate(by: -.pi / 7)
            let reach = hypot(w, h) / 2
            for y in stride(from: -reach, to: reach, by: lh + w * 0.14) { for x in stride(from: -reach, to: reach, by: lw + w * 0.08) { draw(x, y) } }
        } else {
            draw(place.hasSuffix("left") ? margin : place.hasSuffix("right") ? w - lw - margin : (w - lw) / 2, place.hasPrefix("top") ? margin : place.hasPrefix("bottom") ? h - lh - margin : (h - lh) / 2)
        }
    }
}
func ink(_ hex: String) -> NSColor? {
    Int(hex.dropFirst(), radix: 16).map { NSColor(srgbRed: CGFloat($0 >> 16) / 255, green: CGFloat($0 >> 8 & 255) / 255, blue: CGFloat($0 & 255) / 255, alpha: 1) }
}
filesTool { files, input in
    if input["kind"] as? String != "image", (input["text"] as? String ?? "").trimmingCharacters(in: .whitespaces).isEmpty { throw Problem("先写水印的字", "Enter the watermark text first") }
    return each(files, many: 3, { url, input, _ in
        let picture = try Picture(url)
        let made = try stamp(try picture.image(), input)
        // 格式跟原来的一样；系统写不了的存成 PNG
        let ext = ["jpg": "jpg", "jpeg": "jpg", "heic": "heic", "avif": "avif", "tif": "tiff", "tiff": "tiff"][url.pathExtension.lowercased()] ?? "png"
        let file = temporary(beside: url, ext)
        try write(made, to: file, as: formats[ext]!, quality: 0.93)
        return Made(out: try keep(file, as: url.deletingPathExtension().deletingLastPathComponent().appendingPathComponent(url.deletingPathExtension().lastPathComponent + say(" 水印", " watermarked")).appendingPathExtension(ext)), note: "\(made.width) × \(made.height)")
    }, input)
}
