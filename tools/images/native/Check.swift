// 自检：编一张图，三件活各做一遍。`images check`，不碰用户的文件。
import AppKit
import ImageIO

func check() throws -> [String] {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-images-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    var said: [String] = []
    func must(_ ok: Bool, _ what: String) throws { if ok { said.append(what) } else { throw Problem("没过：\(what)") } }

    let (w, h) = (1200, 800)
    let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    for n in 0..<2400 {
        context.setFillColor(CGColor(srgbRed: Double(n * 37 % 255) / 255, green: Double(n * 91 % 255) / 255, blue: Double(n * 53 % 255) / 255, alpha: 1))
        context.fill(CGRect(x: n * 131 % w, y: n * 71 % h, width: 60, height: 40))
    }
    let photo = folder.appendingPathComponent("a.jpg")
    // 方向 6：存着是横的，看着是竖的
    try write(context.makeImage()!, to: photo, as: .jpeg, quality: 1, info: [kCGImagePropertyOrientation: 6, kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 30.5, kCGImagePropertyGPSLatitudeRef: "N"]])
    let before = size(photo)

    var done = try convert(photo, ["to": "heic", "resize": "longest", "amount": 600.0, "strip": true], beside: photo) { _ in }
    var made = try Picture(done.file!)
    try must(upright(made) == (400, 600), "转换：长边 600，方向转正")
    try must(made.info[kCGImagePropertyGPSDictionary] == nil, "转换：位置去掉了")
    done = try convert(photo, ["to": "png", "strip": false], beside: photo) { _ in }
    made = try Picture(done.file!)
    try must(made.type == "public.png" && upright(made) == (800, 1200), "转换：PNG，尺寸不变")

    done = try shrink(photo, ["quality": 0.72, "limit": 60.0], beside: photo) { _ in }
    try must(size(done.file!) <= 60_000 && done.name.hasPrefix("a "), "压缩：60 KB 以内，另起名字")
    try must(try Picture(done.file!).info[kCGImagePropertyGPSDictionary] != nil, "压缩：拍摄信息留着")
    try must(try shrink(done.file!, ["quality": 0.85], beside: photo) { _ in }.file == nil, "压缩：压过的不再动")

    done = try watermark(photo, ["kind": "text", "text": "样子", "color": "#FF0000", "size": 0.6, "alpha": 1.0, "place": "center"], beside: photo) { _ in }
    let (a, b) = (NSBitmapImageRep(cgImage: try Picture(photo).image()), NSBitmapImageRep(cgImage: try Picture(done.file!).image()))
    let far = { (x: Int, y: Int) in abs(a.colorAt(x: x, y: y)!.redComponent - b.colorAt(x: x, y: y)!.redComponent) }
    // JPG 边上有噪点，看一片的平均
    let mean = { (xs: Range<Int>, ys: Range<Int>) in stride(from: xs.lowerBound, to: xs.upperBound, by: 4).flatMap { x in stride(from: ys.lowerBound, to: ys.upperBound, by: 4).map { far(x, $0) } }.reduce(0, +) / Double(xs.count * ys.count / 16) }
    try must(mean(200..<600, 500..<700) > 0.1 && mean(0..<800, 0..<200) < 0.03, "水印：只画在正中")
    try must((try? watermark(photo, ["kind": "text", "text": " "], beside: photo) { _ in }) == nil, "水印：没写字不做")

    let sheets = try book([photo, photo], ["to": "pdf"])
    try must(sheets.count == 2 && (try sheets[0].1.get().out)?.pathExtension == "pdf", "PDF：两张两页")
    let pieces = try views(photo, done.file!, at: (0.9, 0.9))
    try must(pieces["before"]!.hasPrefix("data:image/") && size(photo) == before, "预览切得出来，原图没动")
    clean()
    return said
}
