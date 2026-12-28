import AppKit
import ImageIO
import UniformTypeIdentifiers

/// 动图：每帧缩到这么大，重新写一遍。
func gif(_ picture: Picture, _ longest: Int, _ file: URL, _ step: (Double) -> Void) throws {
    guard let out = CGImageDestinationCreateWithURL(file as CFURL, UTType.gif.identifier as CFString, picture.count, nil) else { throw Problem("动图没有写成", "Couldn’t write the animation") }
    let whole = CGImageSourceCopyProperties(picture.source, nil) as? [CFString: Any]
    CGImageDestinationSetProperties(out, [kCGImagePropertyGIFDictionary: whole?[kCGImagePropertyGIFDictionary] ?? [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
    for n in 0..<picture.count {
        try autoreleasepool {
            let one = CGImageSourceCopyPropertiesAtIndex(picture.source, n, nil) as? [CFString: Any]
            CGImageDestinationAddImage(out, try picture.image(longest: longest, at: n), [kCGImagePropertyGIFDictionary: one?[kCGImagePropertyGIFDictionary] ?? [:]] as CFDictionary)
        }
        step(Double(n) / Double(picture.count))
    }
    guard CGImageDestinationFinalize(out) else { throw Problem("动图没有写成", "Couldn’t write the animation") }
}

filesTool { files, input in
    let limit = (input["limit"] as? Double ?? 0) * 1000 // KB
    let level = input["quality"] as? Double ?? 0.72
    let replacing = input["replace"] as? Bool ?? false
    return each(files, many: 4, { url, _, step in
        let picture = try Picture(url)
        let old = size(url)
        guard let (ext, type) = ["public.jpeg": ("jpg", UTType.jpeg), "public.png": ("png", .png), "public.heic": ("heic", .heic), "public.avif": ("avif", UTType("public.avif")!), "com.compuserve.gif": ("gif", .gif)][picture.type] else {
            throw Problem("系统写不了这种格式，用图片转换换成别的", "macOS can’t write this format. Use Image converter instead")
        }
        let file = temporary(beside: url, ext)
        // 拍摄信息和方向留着，只重新压画面
        func make(_ quality: Double, _ longest: Int) throws -> Int {
            try? FileManager.default.removeItem(at: file)
            if type == .gif { try gif(picture, longest, file, step) }
            else if type == .png {
                let colors = quality > 0.8 ? 256 : quality > 0.6 ? 200 : quality > 0.4 ? 128 : 64
                try smallPNG(picture.image(longest: longest), colors: colors).write(to: file)
            } else {
                var info = picture.info
                info[kCGImagePropertyOrientation] = 1
                if var tiff = info[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
                    tiff[kCGImagePropertyTIFFOrientation] = 1
                    info[kCGImagePropertyTIFFDictionary] = tiff
                }
                try write(picture.image(longest: longest), to: file, as: type, quality: quality, info: info)
            }
            return size(file)
        }
        let full = max(picture.width, picture.height)
        var now = try make(level, full)
        if limit > 0, Double(now) > limit {
            // 先降画质，降到底还不行再缩小
            var (low, high, quality) = (0.3, level, 0.3)
            if type != .gif {
                for _ in 0..<5 {
                    let middle = (low + high) / 2
                    if Double(try make(middle, full)) <= limit { (low, quality) = (middle, middle) } else { high = middle }
                }
                now = try make(quality, full)
            }
            var longest = full
            while Double(now) > limit, longest > 64 {
                longest = Int(Double(longest) * min(0.9, max(0.4, (limit / Double(now)).squareRoot())))
                now = try make(quality, longest)
            }
            if Double(now) > limit { throw Problem("压不到这么小", "Can’t get it that small") }
        }
        // 不到 3% 的不值得换
        guard Double(now) < Double(old) * 0.97 else { return Made(note: say("已经够小，没有动", "Already small, left as it was")) }
        let note = saved(old, now)
        if replacing { return Made(out: try replace(url, with: file, ext: url.pathExtension), note: note) }
        let place = url.deletingPathExtension().lastPathComponent + say(" 小", " small")
        return Made(out: try keep(file, as: url.deletingLastPathComponent().appendingPathComponent("\(place).\(url.pathExtension)")), note: note)
    }, input)
}
