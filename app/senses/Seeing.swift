// 看图：认码、认字、抠出主体、取主要的颜色、画小图。都在本机做。
import AppKit
import CoreImage
import Vision

func readCodes(_ job: Job) throws -> Any? { try see(Given(job).image, text: false).codes }
/// `box` 用占图片的比例写，原点在左上角。
func readText(_ job: Job) throws -> Any? {
    try see(Given(job).image, codes: false).lines.map { ["text": $0.text, "box": ["x": $0.box.minX, "y": $0.box.minY, "width": $0.box.width, "height": $0.box.height]] }
}

/// 主体留下，背景透明，裁到刚好。
func cutout(_ job: Job) throws -> Any? {
    let given = try Given(job)
    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(cgImage: given.image)
    try handler.perform([request])
    guard let found = request.results?.first, !found.allInstances.isEmpty else { throw Trouble("failed:noSubject") }
    if job.stopped { throw Trouble("failed:stopped") }
    let made = CIImage(cvPixelBuffer: try found.generateMaskedImage(ofInstances: found.allInstances, from: handler, croppedToInstancesExtent: true))
    let space = given.image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
    guard let out = CIContext().createCGImage(made, from: made.extent, format: .RGBA8, colorSpace: space) else { throw Trouble("failed:write") }
    return try hold(out, job, dpi: given.dpi)
}

/// 小图，直接给界面显示。整张都在，长边最多 `size`。
func smallImage(_ job: Job) throws -> Any? {
    let image = try Given(job, longest: min(max(job.data["size"] as? Int ?? 480, 16), 2048)).image
    return png(image).map { "data:image/png;base64," + $0.base64EncodedString() }
}
func imageInfo(_ job: Job) throws -> Any? {
    let path = try job.text("path")
    guard FileManager.default.fileExists(atPath: path) else { throw Trouble("gone:\(path)") }
    guard let picture = try? Picture(URL(fileURLWithPath: path)), picture.width > 0 else { throw Trouble("failed:notImage") }
    // 5 到 8 是横竖要对调的
    let turned = (picture.info[kCGImagePropertyOrientation] as? Int ?? 1) > 4
    return ["width": turned ? picture.height : picture.width, "height": turned ? picture.width : picture.height, "count": picture.count]
}
func imageColors(_ job: Job) throws -> Any? { palette(try Given(job, longest: 240).image, min(max(job.data["count"] as? Int ?? 8, 1), 16)) }

/// 图片里主要的几种颜色和各占多少。颜色相近的合成一种，按人眼的差别分（OKLab），重复收拢几遍。
func palette(_ image: CGImage, _ count: Int) -> [[String: Any]] {
    let side = 120
    let scale = min(1, CGFloat(side) / CGFloat(max(image.width, image.height)))
    let (width, height) = (max(1, Int(CGFloat(image.width) * scale)), max(1, Int(CGFloat(image.height) * scale)))
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    let context = CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    context?.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    let dots = stride(from: 0, to: bytes.count, by: 4).compactMap { at -> SIMD3<Double>? in
        guard bytes[at + 3] > 200 else { return nil } // 透明的不算
        return lab(SIMD3(Double(bytes[at]), Double(bytes[at + 1]), Double(bytes[at + 2])) / 255)
    }
    guard !dots.isEmpty else { return [] }
    // 开头几个点：每次挑离已有的最远的
    var centers = [dots.reduce(.zero, +) / Double(dots.count)]
    while centers.count < count {
        let next = dots.max { a, b in centers.map { far(a, $0) }.min()! < centers.map { far(b, $0) }.min()! }!
        if centers.map({ far(next, $0) }).min()! < 0.0009 { break }
        centers.append(next)
    }
    var sizes = [Int](repeating: 0, count: centers.count)
    for _ in 0..<12 {
        var sums = [SIMD3<Double>](repeating: .zero, count: centers.count)
        sizes = [Int](repeating: 0, count: centers.count)
        for dot in dots {
            let nearest = centers.indices.min { far(dot, centers[$0]) < far(dot, centers[$1]) }!
            sums[nearest] += dot
            sizes[nearest] += 1
        }
        for n in centers.indices where sizes[n] > 0 { centers[n] = sums[n] / Double(sizes[n]) }
    }
    return centers.indices.filter { sizes[$0] > 0 }.sorted { sizes[$0] > sizes[$1] }.map { n in
        ["color": "oklab(\(centers[n].x) \(centers[n].y) \(centers[n].z))", "part": Double(sizes[n]) / Double(dots.count)]
    }
}
func far(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double { ((a - b) * (a - b)).sum() }
func lab(_ rgb: SIMD3<Double>) -> SIMD3<Double> {
    let l = [rgb.x, rgb.y, rgb.z].map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
    let c = [cbrt(0.4122214708 * l[0] + 0.5363325363 * l[1] + 0.0514459929 * l[2]), cbrt(0.2119034982 * l[0] + 0.6806995451 * l[1] + 0.1073969566 * l[2]), cbrt(0.0883024619 * l[0] + 0.2817188376 * l[1] + 0.6299787005 * l[2])]
    return SIMD3(0.2104542553 * c[0] + 0.7936177850 * c[1] - 0.0040720468 * c[2], 1.9779984951 * c[0] - 2.4285922050 * c[1] + 0.4505937099 * c[2], 0.0259040371 * c[0] + 0.7827717662 * c[1] - 0.8086757660 * c[2])
}
