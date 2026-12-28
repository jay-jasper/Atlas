// 读写图片：格式、尺寸、把颜色减到 256 种的 PNG。
import AppKit
import ImageIO
import UniformTypeIdentifiers
import zlib

struct Picture {
    let source: CGImageSource
    let type: String
    let count: Int
    let info: [CFString: Any]

    init(_ url: URL) throws {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), CGImageSourceGetCount(source) > 0, let type = CGImageSourceGetType(source) else {
            throw Problem("不是能打开的图片", "Not an image that can be opened")
        }
        self.source = source
        self.type = type as String
        count = CGImageSourceGetCount(source)
        info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
    }
    var width: Int { info[kCGImagePropertyPixelWidth] as? Int ?? 0 }
    var height: Int { info[kCGImagePropertyPixelHeight] as? Int ?? 0 }
    /// 已经转正的图。`longest` 是长边最多多少像素，只缩不放。
    func image(longest: Int? = nil, at index: Int = 0) throws -> CGImage {
        let full = max(width, height)
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(longest ?? full, full), kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary) else { throw Problem("图片读不出来", "Couldn’t read the image") }
        return image
    }
}
let formats: [String: UTType] = ["jpg": .jpeg, "png": .png, "heic": .heic, "avif": UTType("public.avif") ?? .heic, "gif": .gif, "tiff": .tiff]

/// 写一张图。`info` 是要留下的拍摄信息。
func write(_ image: CGImage, to url: URL, as type: UTType, quality: Double, info: [CFString: Any] = [:]) throws {
    var image = image
    // JPG 没有透明，垫白底，不然变黑
    if type == .jpeg, ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo),
       let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: image.colorSpace?.model == .rgb ? image.colorSpace! : CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) {
        let all = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context.setFillColor(.white)
        context.fill(all)
        context.draw(image, in: all)
        image = context.makeImage() ?? image
    }
    guard let out = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil) else { throw Problem("写不了这种格式", "Can’t write this format") }
    var info = info
    info[kCGImageDestinationLossyCompressionQuality] = quality
    CGImageDestinationAddImage(out, image, info as CFDictionary)
    guard CGImageDestinationFinalize(out) else { throw Problem("图片没有写成", "Couldn’t write the image") }
}

/// 颜色减到最多 256 种的 PNG。先按中位数切成格子，再把误差摊给旁边的点。
func smallPNG(_ image: CGImage, colors most: Int = 256) throws -> Data {
    let (w, h) = (image.width, image.height)
    var pixels = [UInt8](repeating: 0, count: w * h * 4)
    guard let context = CGContext(data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("图片太大", "The image is too large") }
    context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    for i in stride(from: 0, to: pixels.count, by: 4) where pixels[i + 3] != 255 && pixels[i + 3] != 0 {
        for c in 0..<3 { pixels[i + c] = UInt8(min(255, Int(pixels[i + c]) * 255 / Int(pixels[i + 3]))) }
    }
    // 每个颜色出现几次。先合到每通道 5 位数，几百万种也不慢
    var counts: [UInt32: (n: Int, sum: SIMD4<Int>)] = [:]
    var exact = Set<UInt32>()
    for i in stride(from: 0, to: pixels.count, by: 4) {
        let p = SIMD4(Int(pixels[i]), Int(pixels[i + 1]), Int(pixels[i + 2]), Int(pixels[i + 3]))
        if exact.count <= most { exact.insert(UInt32(p.x) << 24 | UInt32(p.y) << 16 | UInt32(p.z) << 8 | UInt32(p.w)) }
        let key = UInt32(p.x >> 3) << 15 | UInt32(p.y >> 3) << 10 | UInt32(p.z >> 3) << 5 | UInt32(p.w >> 3)
        let old = counts[key] ?? (0, .zero)
        counts[key] = (old.n + 1, old.sum &+ p)
    }
    var palette: [SIMD4<Int>]
    let dither = exact.count > most
    if !dither {
        palette = exact.sorted().map { SIMD4(Int($0 >> 24), Int($0 >> 16 & 255), Int($0 >> 8 & 255), Int($0 & 255)) }
    } else {
        let all = counts.values.map { (n: $0.n, color: $0.sum / SIMD4(repeating: $0.n)) }
        var boxes = [all]
        func spread(_ box: [(n: Int, color: SIMD4<Int>)]) -> (axis: Int, size: Int) {
            (0..<4).map { a in (a, box.map { $0.color[a] }.max()! - box.map { $0.color[a] }.min()!) }.max { $0.1 < $1.1 }!
        }
        var spreads = [spread(all)]
        var weights = [all.reduce(0) { $0 + $1.n }]
        while boxes.count < most {
            guard let n = boxes.indices.filter({ boxes[$0].count > 1 && spreads[$0].size > 0 }).max(by: { Double(spreads[$0].size) * Double(weights[$0]).squareRoot() < Double(spreads[$1].size) * Double(weights[$1]).squareRoot() }) else { break }
            let axis = spreads[n].axis
            let box = boxes[n].sorted { $0.color[axis] < $1.color[axis] }
            var (half, cut) = (0, 0)
            while cut < box.count - 1, half < weights[n] / 2 { half += box[cut].n; cut += 1 }
            cut = min(max(cut, 1), box.count - 1)
            let two = [Array(box[..<cut]), Array(box[cut...])]
            (boxes[n], spreads[n], weights[n]) = (two[0], spread(two[0]), two[0].reduce(0) { $0 + $1.n })
            boxes.append(two[1]); spreads.append(spread(two[1])); weights.append(two[1].reduce(0) { $0 + $1.n })
        }
        palette = zip(boxes, weights).map { box, weight in box.reduce(SIMD4<Int>.zero) { $0 &+ $1.color &* $1.n } / SIMD4(repeating: weight) }
    }
    palette.sort { $0.w < $1.w } // 透明的放前面，tRNS 可以短一些
    // 每个点找最近的颜色；同一个小格子只找一次
    var near = [Int16](repeating: -1, count: 1 << 20)
    func nearest(_ p: SIMD4<Int>) -> Int {
        let key = (p.x >> 3) << 15 | (p.y >> 3) << 10 | (p.z >> 3) << 5 | p.w >> 3
        if dither, near[key] >= 0 { return Int(near[key]) }
        var (best, least) = (0, Int.max)
        for (n, c) in palette.enumerated() {
            let d = p &- c
            let far = d.x * d.x * 2 + d.y * d.y * 4 + d.z * d.z + d.w * d.w * 3
            if far < least { (best, least) = (n, far) }
        }
        if dither { near[key] = Int16(best) }
        return best
    }
    var raw = [UInt8]()
    raw.reserveCapacity((w + 1) * h)
    var (carry, next) = ([SIMD4<Int>](repeating: .zero, count: w + 2), [SIMD4<Int>](repeating: .zero, count: w + 2))
    let (low, high) = (SIMD4<Int>(repeating: 0), SIMD4<Int>(repeating: 255))
    for y in 0..<h {
        raw.append(0)
        for x in 0..<w {
            let i = (y * w + x) * 4
            var p = SIMD4(Int(pixels[i]), Int(pixels[i + 1]), Int(pixels[i + 2]), Int(pixels[i + 3]))
            if p.w == 0 { p = .zero }
            // 误差只传一多半，平的地方不起沙子
            let want = dither && p.w > 0 ? (p &+ carry[x + 1] / 20).clamped(lowerBound: low, upperBound: high) : p
            let n = nearest(want)
            raw.append(UInt8(n))
            guard dither, p.w > 0 else { continue }
            let miss = want &- palette[n]
            carry[x + 2] &+= miss &* 7
            next[x] &+= miss &* 3
            next[x + 1] &+= miss &* 5
            next[x + 2] &+= miss
        }
        (carry, next) = (next, [SIMD4<Int>](repeating: .zero, count: w + 2))
    }
    var length = compressBound(uLong(raw.count))
    var packed = [UInt8](repeating: 0, count: Int(length))
    guard compress2(&packed, &length, raw, uLong(raw.count), 9) == Z_OK else { throw Problem("图片没有写成", "Couldn’t write the image") }
    var file = Data([137, 80, 78, 71, 13, 10, 26, 10])
    func chunk(_ type: String, _ data: [UInt8]) {
        let body = Array(type.utf8) + data
        for n in [UInt32(data.count)] { withUnsafeBytes(of: n.bigEndian) { file.append(contentsOf: $0) } }
        file.append(contentsOf: body)
        withUnsafeBytes(of: UInt32(crc32(0, body, uInt(body.count))).bigEndian) { file.append(contentsOf: $0) }
    }
    let four = { (n: Int) in withUnsafeBytes(of: UInt32(n).bigEndian, Array.init) }
    chunk("IHDR", four(w) + four(h) + [8, 3, 0, 0, 0])
    chunk("sRGB", [0])
    chunk("PLTE", palette.flatMap { [UInt8($0.x), UInt8($0.y), UInt8($0.z)] })
    let clear = palette.prefix { $0.w < 255 }
    if !clear.isEmpty { chunk("tRNS", clear.map { UInt8($0.w) }) }
    chunk("IDAT", Array(packed.prefix(Int(length))))
    chunk("IEND", [])
    return file
}
