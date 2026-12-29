import AVFoundation
import AppKit
import ImageIO
import UniformTypeIdentifiers

struct Plan {
    let url: URL, asset: AVURLAsset, length: Double, size: CGSize
    var from: Double, to: Double, fps: Double, width: Int, speed: Double, crop: CGRect
    init(_ url: URL, _ d: [String: Any]) throws {
        self.url = url
        asset = AVURLAsset(url: url)
        guard let track = asset.tracks(withMediaType: .video).first else { throw Problem("这个文件里没有画面", "There’s no video in this file") }
        let turned = track.naturalSize.applying(track.preferredTransform)
        (length, size) = (asset.duration.seconds, CGSize(width: abs(turned.width), height: abs(turned.height)))
        from = min(max(d["from"] as? Double ?? 0, 0), length)
        to = min(max(d["to"] as? Double ?? length, from + 0.1), length)
        (fps, speed) = (min(max(d["fps"] as? Double ?? 12, 1), 50), min(max(d["speed"] as? Double ?? 1, 0.25), 8))
        // 裁剪写占画面的比例
        let c = d["crop"] as? [Double] ?? []
        crop = c.count == 4 ? CGRect(x: c[0], y: c[1], width: c[2], height: c[3]).intersection(CGRect(x: 0, y: 0, width: 1, height: 1)) : CGRect(x: 0, y: 0, width: 1, height: 1)
        if crop.isNull || crop.width < 0.01 || crop.height < 0.01 { throw Problem("裁剪的范围不对", "The crop area isn’t valid") }
        width = min(d["width"] as? Int ?? 640, Int(size.width * crop.width))
    }
    /// GIF 的一格只能是百分之一秒的整数倍。
    var delay: Double { max(2, (100 / fps).rounded()) / 100 }
    var count: Int { max(1, Int(((to - from) / speed / delay).rounded())) }
    func times(_ all: [Int]) -> [CMTime] { all.map { CMTime(seconds: from + Double($0) * delay * speed, preferredTimescale: 6000) } }
}
func frames(_ plan: Plan, _ which: [Int], _ use: (CGImage) throws -> Void) throws {
    let maker = AVAssetImageGenerator(asset: plan.asset)
    let whole = Double(plan.width) / plan.crop.width
    (maker.appliesPreferredTrackTransform, maker.maximumSize) = (true, CGSize(width: whole, height: whole * 4))
    (maker.requestedTimeToleranceBefore, maker.requestedTimeToleranceAfter) = (CMTime(seconds: plan.delay / 2, preferredTimescale: 6000), CMTime(seconds: plan.delay / 2, preferredTimescale: 6000))
    for time in plan.times(which) {
        try autoreleasepool {
            // 最后一格可能正好在结尾外面一点
            let image = try maker.copyCGImage(at: min(time, CMTime(seconds: max(0, plan.length - 0.05), preferredTimescale: 6000)), actualTime: nil)
            let box = CGRect(x: plan.crop.minX * Double(image.width), y: plan.crop.minY * Double(image.height), width: plan.crop.width * Double(image.width), height: plan.crop.height * Double(image.height)).integral
            try use(image.cropping(to: box) ?? image)
        }
    }
}
func write(_ plan: Plan, _ which: [Int], to out: URL, _ step: (Double) -> Void = { _ in }) throws {
    guard let gif = CGImageDestinationCreateWithURL(out as CFURL, UTType.gif.identifier as CFString, which.count, nil) else { throw Problem("写不了这个位置", "Can’t write there") }
    CGImageDestinationSetProperties(gif, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
    var n = 0
    try frames(plan, which) { image in
        CGImageDestinationAddImage(gif, image, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: plan.delay, kCGImagePropertyGIFUnclampedDelayTime: plan.delay]] as CFDictionary)
        n += 1
        step(Double(n) / Double(which.count))
    }
    guard CGImageDestinationFinalize(gif) else { throw Problem("GIF 没有写成，看看磁盘是不是满了", "Couldn’t write the GIF. Check that the disk isn’t full") }
}
/// 先做几小段连着的，按每格多大估整张。
func guess(_ plan: Plan) throws -> Int {
    let runs = plan.count <= 12 ? [Array(0..<plan.count)] : [0.1, 0.5, 0.85].map { at in let s = Int(Double(plan.count) * at); return Array(s..<min(s + 4, plan.count)) }
    var (bytes, n) = (0, 0)
    for run in runs {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).gif")
        defer { try? FileManager.default.removeItem(at: file) }
        try write(plan, run, to: file)
        (bytes, n) = (bytes + size(file), n + run.count)
    }
    return bytes / max(n, 1) * plan.count
}
filesTool([
    "open": { args in
        let plan = try Plan(URL(fileURLWithPath: args[0]), [:])
        return ["seconds": plan.length, "size": [plan.size.width, plan.size.height]]
    },
    "guess": { _ in
        guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: Any], let file = d["file"] as? String else { throw Problem("没有选视频", "No video chosen") }
        let plan = try Plan(URL(fileURLWithPath: file), d)
        var picture = ""
        try frames(plan, [0]) { image in picture = "data:image/png;base64," + (png(image) ?? Data()).base64EncodedString() }
        return ["bytes": try guess(plan), "count": plan.count, "width": plan.width, "image": picture]
    },
]) { files, input in
    each(files, { url, input, step in
        var plan = try Plan(url, input)
        let most = (input["most"] as? Double).map { Int($0 * 1_000_000) } ?? 0
        // 限了大小：先按估的缩一次，做出来还大就再缩，最多四次
        if most > 0 {
            let about = try guess(plan)
            if about > most { plan.width = max(80, Int(Double(plan.width) * sqrt(Double(most) / Double(about)) * 0.97)) }
        }
        for turn in 0..<5 {
            let file = temporary(beside: url, "gif")
            try write(plan, Array(0..<plan.count), to: file, step)
            let made = size(file)
            if most == 0 || made <= most {
                let out = try keep(file, as: url.deletingPathExtension().appendingPathExtension("gif"))
                return Made(out: out, note: "\(sizeText(made))，\(plan.width) px")
            }
            try? FileManager.default.removeItem(at: file)
            if turn == 4 || plan.width <= 80 { break }
            plan.width = max(80, Int(Double(plan.width) * sqrt(Double(most) / Double(made)) * 0.95))
        }
        throw Problem("压不到这么小。剪短一点，或者降低帧率", "Can’t get it that small. Trim it or lower the frame rate")
    }, input)
}
