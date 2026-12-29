// 三件活共用一个程序：动手做、先拿一张试、给界面看图。
import AppKit
import ImageIO

/// 做好的一张，还是临时文件。`file` 空着是不用动。
struct Done {
    var file: URL?
    var name = "", ext = ""
    var note = ""
    /// 用它换掉原来的，原来的进废纸篓。
    var replacing = false
}
let jobs = ["convert": convert, "shrink": shrink, "watermark": watermark]
func job(_ input: [String: Any]) throws -> (URL, [String: Any], URL, @escaping (Double) -> Void) throws -> Done {
    guard let one = jobs[input["job"] as? String ?? ""] else { throw Problem("unknown job") }
    return one
}

/// 试的那一张放这里，只留最近的。
let trial = dataFolder.appendingPathComponent("preview")
func emptyTrial(except file: URL? = nil) {
    for old in (try? FileManager.default.contentsOfDirectory(at: trial, includingPropertiesForKeys: nil)) ?? [] where old.lastPathComponent != file?.lastPathComponent { try? FileManager.default.removeItem(at: old) }
}
func inline(_ image: CGImage) throws -> String {
    let clear = ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let data = NSMutableData()
    guard let out = CGImageDestinationCreateWithData(data, (clear ? "public.png" : "public.jpeg") as CFString, 1, nil) else { throw Problem("图片读不出来", "Couldn’t read the image") }
    CGImageDestinationAddImage(out, image, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
    guard CGImageDestinationFinalize(out) else { throw Problem("图片读不出来", "Couldn’t read the image") }
    return "data:image/\(clear ? "png" : "jpeg");base64," + (data as Data).base64EncodedString()
}
/// 转正以后的宽和高。
func upright(_ picture: Picture) -> (Int, Int) {
    (picture.info[kCGImagePropertyOrientation] as? Int ?? 1) >= 5 ? (picture.height, picture.width) : (picture.width, picture.height)
}
/// 整张缩到窗口里放得下，或者以 `at` 为中心、按原图像素切一块。两张图切的是同一处。
func views(_ a: URL, _ b: URL, at: (Double, Double)?) throws -> [String: String] {
    let (old, new) = (try Picture(a), try Picture(b))
    guard let at else { return ["before": try inline(old.image(longest: 1600)), "after": try inline(new.image(longest: 1600))] }
    let (w, h) = upright(old)
    let (part, tall) = (min(1, 1200 / Double(w)), min(1, 800 / Double(h)))
    let (x, y) = (min(max(at.0 - part / 2, 0), 1 - part), min(max(at.1 - tall / 2, 0), 1 - tall))
    let cut = { (picture: Picture) throws -> String in
        let image = try picture.image()
        let (w, h) = (Double(image.width), Double(image.height))
        guard let piece = image.cropping(to: CGRect(x: x * w, y: y * h, width: part * w, height: tall * h).integral) else { throw Problem("图片读不出来", "Couldn’t read the image") }
        return try inline(piece)
    }
    return ["before": try cut(old), "after": try cut(new)]
}
/// 只做一张，写在工具自己的文件夹里，不碰用户的。
func attempt(_ input: [String: Any]) throws -> [String: Any] {
    defer { clean() }
    try FileManager.default.createDirectory(at: trial, withIntermediateDirectories: true)
    let url = URL(fileURLWithPath: input["file"] as? String ?? "")
    let done = try job(input)(url, input, trial.appendingPathComponent("x"), { _ in })
    guard let file = done.file else { return ["note": done.note] }
    // 系统的临时名字是点开头的，换成看得见的，清理时才找得到
    let kept = try keep(file, as: trial.appendingPathComponent("\(UUID().uuidString).\(file.pathExtension)"))
    emptyTrial(except: kept)
    let (w, h) = upright(try Picture(kept))
    return ["file": kept.path, "size": size(kept), "width": w, "height": h, "note": done.note]
}
/// 每张多大，一张小图。读不出来的也要说。
func looks(_ paths: [String]) -> [[String: Any]] {
    var all = [[String: Any]](repeating: [:], count: paths.count)
    let lock = NSLock()
    DispatchQueue.concurrentPerform(iterations: paths.count) { n in
        autoreleasepool {
            var one: [String: Any] = ["path": paths[n]]
            do {
                let url = URL(fileURLWithPath: paths[n])
                let picture = try Picture(url)
                let (w, h) = upright(picture)
                one.merge(["size": size(url), "width": w, "height": h, "image": try inline(picture.image(longest: 160))]) { $1 }
            } catch { one["failed"] = explain(error) }
            lock.withLock { all[n] = one }
        }
    }
    return all
}

filesTool([
    "looks": { looks($0) },
    "try": { _ in try attempt(try JSONSerialization.jsonObject(with: given()) as? [String: Any] ?? [:]) },
    "views": { args in try views(URL(fileURLWithPath: args[0]), URL(fileURLWithPath: args[1]), at: args.count > 3 ? (Double(args[2]) ?? 0.5, Double(args[3]) ?? 0.5) : nil) },
    "forget": { _ in emptyTrial(); return true },
    "check": { _ in try check() },
]) { files, input in
    if input["job"] as? String == "convert", input["to"] as? String == "pdf" { return try book(files, input) }
    let one = try job(input)
    return each(files, many: 3, { url, input, step in
        let done = try one(url, input, url, step)
        guard let file = done.file else { return Made(note: done.note) }
        if done.replacing { return Made(out: try replace(url, with: file, ext: done.ext), note: done.note) }
        return Made(out: try keep(file, as: url.deletingLastPathComponent().appendingPathComponent("\(done.name).\(done.ext)")), note: done.note)
    }, input)
}
