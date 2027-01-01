// 拼图：几张排成一排或一列，一样高或一样宽，中间留一点空。
import AppKit

struct Collage {
    var files: [URL] = []
    /// 横着排，不然竖着排。
    var across = true
    /// 图和图之间，点。
    var gap = 12.0
    /// 四周也留这么多。
    var around = false
    /// 和美化的背景一样写。
    var back = "#FFFFFF"
    init(_ d: [String: Any]) {
        files = (d["files"] as? [String] ?? []).map { URL(fileURLWithPath: $0) }
        across = d["across"] as? Bool ?? across
        gap = min(max(d["gap"] as? Double ?? gap, 0), 200)
        around = d["around"] as? Bool ?? around
        back = d["back"] as? String ?? back
    }
}
/// 每张多大、放在哪，左上角起，像素。照最小的那张对齐，只缩不放，不会糊。
func collagePlaces(_ sizes: [CGSize], across: Bool, gap: CGFloat, around: Bool) -> (size: CGSize, places: [CGRect]) {
    let side = sizes.map { across ? $0.height : $0.width }.min() ?? 0
    let edge = around ? gap : 0
    var (at, places) = (edge, [CGRect]())
    for size in sizes {
        let long = (across ? size.width * side / size.height : size.height * side / size.width).rounded()
        places.append(across ? CGRect(x: at, y: edge, width: long, height: side) : CGRect(x: edge, y: at, width: side, height: long))
        at += long + gap
    }
    let long = at - gap + edge
    return (across ? CGSize(width: long, height: side + edge * 2) : CGSize(width: side + edge * 2, height: long), places)
}
/// `longest` 是长边最多多少，预览用小的。再长很多应用打不开，存的也不超过三万。
func collage(_ want: Collage, longest: Int = 30000) throws -> (image: CGImage, scale: CGFloat) {
    guard want.files.count > 1 else { throw Problem("请至少选择两张图片", "Choose at least two images") }
    let scale = want.files.map(scaleOf).max()!
    let sizes = try want.files.map { file -> CGSize in
        let (w, h) = shape(file)
        guard w > 0, h > 0 else { throw Problem("无法读取“\(file.lastPathComponent)”", "Couldn’t read “\(file.lastPathComponent)”") }
        return CGSize(width: w, height: h)
    }
    let (size, places) = collagePlaces(sizes, across: want.across, gap: (want.gap * scale).rounded(), around: want.around)
    let by = min(1, CGFloat(longest) / max(size.width, size.height))
    let all = CGSize(width: max(1, (size.width * by).rounded()), height: max(1, (size.height * by).rounded()))
    guard let context = CGContext(data: nil, width: Int(all.width), height: Int(all.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("拼合后的图片过大，请减少图片数量", "The result is too large. Choose fewer images") }
    context.interpolationQuality = .high
    for (n, (file, place)) in zip(want.files, places).enumerated() {
        try autoreleasepool {
            let image = try Picture(file).image(longest: Int((max(place.width, place.height) * by).rounded(.up)))
            if n == 0 { backdrop(context, all, Style(["back": want.back]), sample: image) }
            context.draw(image, in: CGRect(x: place.minX * by, y: all.height - place.maxY * by, width: place.width * by, height: place.height * by))
        }
    }
    guard let made = context.makeImage() else { throw Problem("无法生成图片", "Couldn’t create the image") }
    return (made, scale)
}
private func wanted() throws -> Collage {
    let asked = try JSONSerialization.jsonObject(with: given()) as? [String: Any] ?? [:]
    copyPlain = asked["plain"] as? Bool ?? false
    return Collage(asked)
}
let collaging: [String: ([String]) throws -> Any] = [
    "collage": { _ in
        let made = try collage(wanted(), longest: 1600).image
        return "data:image/png;base64," + (png(made) ?? Data()).base64EncodedString()
    },
    "collage-copy": { _ in let made = try collage(wanted()); try copyShot(made.image, scale: made.scale); return true },
    "collage-save": { _ in let made = try collage(wanted()); return try keepShot(made.image, scale: made.scale, name: say("拼图", "Collage")).path },
    "check": { args in try checkCollage(args.first) },
]
/// 自检：大小不一样的三张，横着竖着排，看位置、颜色、间距。图都是现画的。
private func checkCollage(_ out: String?) throws -> [String] {
    var wrong: [String] = []
    let room = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-check-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: room, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: room) }
    let files = try [(400, 200, 1.0, 0.0), (300, 400, 0.0, 1.0), (200, 200, 0.0, 0.0)].enumerated().map { n, one -> String in
        let c = CGContext(data: nil, width: one.0, height: one.1, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.setFillColor(CGColor(srgbRed: one.2, green: one.3, blue: 0, alpha: 1))
        c.fill(CGRect(x: 0, y: 0, width: one.0, height: one.1))
        let url = room.appendingPathComponent("\(n).png")
        try writePNG(c.makeImage()!, url, scale: 2)
        return url.path
    }
    for (across, around, want) in [(true, false, [798, 200]), (true, true, [846, 248]), (false, false, [200, 615]), (false, true, [248, 663])] {
        let (image, scale) = try collage(Collage(["files": files, "across": across, "around": around, "gap": 12.0]))
        if [image.width, image.height] != want || scale != 2 { wrong.append("横排 \(across) 四周 \(around)：\(image.width) × \(image.height)，该是 \(want)") }
        let shot = try Shot(image, scale: 1), edge = around ? 24 : 0
        let (a, b, c) = across ? ((edge + 5, edge + 5), (edge + 412, edge + 5), (edge + 430, edge + 100)) : ((edge + 5, edge + 5), (edge + 5, edge + 112), (edge + 5, edge + 130))
        let read = [a, b, c].map { p -> [Int] in let q = shot.pixel(p.0, p.1); return [q.r, q.g, q.b] }
        if read != [[255, 0, 0], [255, 255, 255], [0, 255, 0]] { wrong.append("横排 \(across) 四周 \(around)：颜色不对 \(read)") }
        if let out { try writePNG(image, URL(fileURLWithPath: out).appendingPathComponent("collage-\(across)-\(around).png"), scale: 2) }
    }
    if try collage(Collage(["files": files, "gap": 0.0]), longest: 100).image.width != 100 { wrong.append("预览没有缩小") }
    if (try? collage(Collage(["files": [files[0]]]))) != nil { wrong.append("一张也拼了") }
    return wrong
}
