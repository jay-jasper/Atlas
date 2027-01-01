// 做图片：换格式、改尺寸、压小、加水印、去掉拍摄信息，和给界面看的那一张。都另开一个自己做，见 `Apart.swift`。
import AppKit
import ImageIO
import UniformTypeIdentifiers

enum Making {
    /// 要去掉的：位置、相机、软件、谁拍的。颜色配置和分辨率留着。
    private static let personal: [CFString] = [kCGImagePropertyGPSDictionary, kCGImagePropertyExifDictionary, kCGImagePropertyExifAuxDictionary, kCGImagePropertyTIFFDictionary, kCGImagePropertyIPTCDictionary, kCGImagePropertyMakerAppleDictionary, "{MakerCanon}" as CFString, "{MakerNikon}" as CFString]

    static func open(_ url: URL) throws -> Picture {
        guard let picture = try? Picture(url), picture.width > 0, picture.height > 0 else { throw Trouble("failed:notImage") }
        return picture
    }
    /// 公用的那份报错只有一种语言，换成代号。
    private static func image(_ picture: Picture, _ longest: Int?, at index: Int = 0) throws -> CGImage {
        guard let image = try? picture.image(longest: longest, at: index) else { throw Trouble("failed:notImage") }
        return image
    }
    static func save(_ image: CGImage, to file: URL, as type: UTType, quality: Double, info: [CFString: Any] = [:]) throws {
        do { try write(image, to: file, as: type, quality: quality, info: info) } catch { throw Trouble("failed:notWritten") }
    }
    /// `resize` 这一步要的长边，没有就是不改。
    static func longest(_ picture: Picture, _ steps: [[String: Any]]) -> Int? {
        guard let step = steps.first(where: { $0["do"] as? String == "resize" }) else { return nil }
        if let most = step["longest"] as? Double { return max(1, Int(most)) }
        return (step["percent"] as? Double).map { max(1, Int(Double(max(picture.width, picture.height)) * $0 / 100)) }
    }
    /// 留下的拍摄信息。图已经转正了，方向也要跟着改，不然又被转一次。
    private static func info(_ picture: Picture, strip: Bool) -> [CFString: Any] {
        var info = picture.info
        for key in strip ? personal : [] { info[key] = nil }
        info[kCGImagePropertyOrientation] = 1
        if var tiff = info[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
            tiff[kCGImagePropertyTIFFOrientation] = 1
            info[kCGImagePropertyTIFFDictionary] = tiff
        }
        return info
    }

    static func make(_ job: Job) throws -> Any? {
        let (url, place, step) = (try job.given("path"), try Place(job), job.steps())
        let (picture, steps) = (try open(url), job.data["steps"] as? [[String: Any]] ?? [])
        let (old, full) = (bytes(url), min(longest(picture, steps) ?? .max, max(picture.width, picture.height)))
        let (smaller, under) = (job.data["smaller"] as? Bool ?? false, job.data["under"] as? Double ?? 0)
        let marks = steps.filter { $0["do"] as? String == "mark" }
        let info = Self.info(picture, strip: steps.contains { $0["do"] as? String == "strip" })
        let ext = try end(job.data["as"] as? String, picture, url, smaller: smaller)
        guard let type = formats[ext] else { throw Trouble("failed:imageKind") }
        let file = try place.draft(ext)
        var size = (0, 0)
        func drawn(_ longest: Int, at index: Int = 0) throws -> CGImage {
            let image = try marks.reduce(Self.image(picture, longest, at: index)) { try Marking.stamp($0, $1, job) }
            size = (image.width, image.height)
            return image
        }
        func write(_ quality: Double, _ longest: Int) throws -> Int {
            try? FileManager.default.removeItem(at: file)
            if type == .gif { try gif(picture, to: file, step) { try drawn(longest, at: $0) } }
            else if smaller, type == .png {
                let colors = quality > 0.8 ? 256 : quality > 0.6 ? 200 : quality > 0.4 ? 128 : 64
                let image = try drawn(longest)
                do { try smallPNG(image, colors: colors).write(to: file) } catch { throw Trouble("failed:notWritten") }
            } else { try save(drawn(longest), to: file, as: type, quality: quality, info: info) }
            return bytes(file)
        }
        let level = job.data["quality"] as? Double ?? 0.85
        var now = try write(level, full)
        if under > 0, Double(now) > under {
            // 先降画质，降到底还不行再缩小
            var (low, high, quality) = (0.3, level, 0.3)
            if type != .gif {
                for _ in 0..<5 {
                    let middle = (low + high) / 2
                    if Double(try write(middle, full)) <= under { (low, quality) = (middle, middle) } else { high = middle }
                }
                now = try write(quality, full)
            }
            var longest = full
            while Double(now) > under, longest > 64 {
                longest = Int(Double(longest) * min(0.9, max(0.4, (under / Double(now)).squareRoot())))
                now = try write(quality, longest)
            }
            if Double(now) > under { throw Trouble("failed:notSmallEnough") }
        }
        // 不到 3% 的不值得换
        if smaller, Double(now) >= Double(old) * 0.97 { return nil }
        // 压小的格式没变，扩展名也照旧，例如 `.JPEG`
        return made(try place.keep(file, smaller && job.data["as"] == nil ? url.pathExtension : ext), ["width": size.0, "height": size.1, "old": old])
    }
    /// 存成哪种。没说就和原来的一样；写不了的，压小时算做不了，别的存成 PNG。
    private static func end(_ wanted: String?, _ picture: Picture, _ url: URL, smaller: Bool) throws -> String {
        if let wanted { return wanted }
        if !smaller { return ["jpg": "jpg", "jpeg": "jpg", "heic": "heic", "avif": "avif", "tif": "tiff", "tiff": "tiff"][url.pathExtension.lowercased()] ?? "png" }
        guard let same = ["public.jpeg": "jpg", "public.png": "png", "public.heic": "heic", "public.avif": "avif", "com.compuserve.gif": "gif"][picture.type] else { throw Trouble("failed:imageKind") }
        return same
    }
    /// 动图：每帧都留着，重新写一遍。
    private static func gif(_ picture: Picture, to file: URL, _ step: (Double) -> Void, _ frame: (Int) throws -> CGImage) throws {
        guard let out = CGImageDestinationCreateWithURL(file as CFURL, UTType.gif.identifier as CFString, picture.count, nil) else { throw Trouble("failed:notWritten") }
        let whole = CGImageSourceCopyProperties(picture.source, nil) as? [CFString: Any]
        CGImageDestinationSetProperties(out, [kCGImagePropertyGIFDictionary: whole?[kCGImagePropertyGIFDictionary] ?? [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
        for n in 0..<picture.count {
            try autoreleasepool {
                let one = CGImageSourceCopyPropertiesAtIndex(picture.source, n, nil) as? [CFString: Any]
                CGImageDestinationAddImage(out, try frame(n), [kCGImagePropertyGIFDictionary: one?[kCGImagePropertyGIFDictionary] ?? [:]] as CFDictionary)
            }
            step(Double(n) / Double(picture.count))
        }
        guard CGImageDestinationFinalize(out) else { throw Trouble("failed:notWritten") }
    }

    /// 给界面看的：整张缩小，或者按原来的像素切一块。`part` 用占图片的比例写。有透明的是 PNG，没有的是 JPG。
    static func view(_ job: Job) throws -> Any? {
        let picture = try open(try job.given("path"))
        var shown = try image(picture, job.data["longest"] as? Int)
        if let part = job.data["part"] as? [String: Double] {
            let (w, h) = (Double(shown.width), Double(shown.height))
            let box = CGRect(x: (part["x"] ?? 0) * w, y: (part["y"] ?? 0) * h, width: (part["width"] ?? 1) * w, height: (part["height"] ?? 1) * h).integral
            guard let piece = shown.cropping(to: box) else { throw Trouble("failed:notImage") }
            shown = piece
        }
        let clear = ![.none, .noneSkipFirst, .noneSkipLast].contains(shown.alphaInfo)
        let file = try heldFile(job, clear ? "png" : "jpg")
        try save(shown, to: file, as: clear ? .png : .jpeg, quality: 0.95)
        return about(file, shown.width, shown.height)
    }
}

/// 水印：文字或图片，按图宽的比例画。
private enum Marking {
    private static func canvas(_ width: Int, _ height: Int) throws -> CGContext {
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Trouble("limit:mark") }
        return context
    }
    /// 水印画好了是一张透明的图。
    private static func mark(_ step: [String: Any], _ job: Job, width: CGFloat) throws -> CGImage {
        let wide = max(8, width * CGFloat(step["size"] as? Double ?? 0.2))
        guard let text = step["text"] as? String else {
            // 图在哪只听 Atlas 看过的那一栏，步骤里写的路径不算
            guard let image = try? Making.open(try job.given("logo")).image() else { throw Trouble("failed:notImage") }
            let size = CGSize(width: wide, height: wide * CGFloat(image.height) / CGFloat(image.width))
            let context = try canvas(Int(size.width), max(1, Int(size.height)))
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(origin: .zero, size: size))
            return context.makeImage()!
        }
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { throw Trouble("failed:markText") }
        let one = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 100, weight: .semibold)]).size()
        let shade = NSShadow()
        (shade.shadowColor, shade.shadowBlurRadius) = (NSColor.black.withAlphaComponent(0.6), max(2, wide * 0.01))
        let words = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 100 * wide / max(one.width, 1), weight: .semibold), .foregroundColor: ink(step["color"] as? String ?? "#FFFFFF") ?? .white, .shadow: shade])
        let size = words.size()
        let context = try canvas(Int(size.width) + 8, Int(size.height) + 8)
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
        words.draw(at: CGPoint(x: 4, y: 4))
        NSGraphicsContext.current = nil
        return context.makeImage()!
    }
    static func stamp(_ image: CGImage, _ step: [String: Any], _ job: Job) throws -> CGImage {
        let (w, h) = (CGFloat(image.width), CGFloat(image.height))
        let logo = try mark(step, job, width: w)
        let (lw, lh) = (CGFloat(logo.width), CGFloat(logo.height))
        let (margin, place) = (min(w, h) * 0.03, step["place"] as? String ?? "bottom-right")
        let space = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
        guard let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Trouble("limit:mark") }
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        // 换成从左上角量
        context.translateBy(x: 0, y: h)
        context.scaleBy(x: 1, y: -1)
        context.setAlpha(CGFloat(step["alpha"] as? Double ?? 0.6))
        let draw = { (x: CGFloat, y: CGFloat) in
            // 图自己是从左下角画的，要翻回来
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
        guard let made = context.makeImage() else { throw Trouble("limit:mark") }
        return made
    }
    private static func ink(_ hex: String) -> NSColor? {
        Int(hex.dropFirst(), radix: 16).map { NSColor(srgbRed: CGFloat($0 >> 16) / 255, green: CGFloat($0 >> 8 & 255) / 255, blue: CGFloat($0 & 255) / 255, alpha: 1) }
    }
}
