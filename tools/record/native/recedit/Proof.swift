// 自检用：拿 `record twins` 写的两轨真的导出一遍，再把成片读回来量。全在文件里，不出声。
import AVFoundation
import AppKit
import CoreImage

/// 成片里的一帧，能按比例取颜色，左上角起。
private struct Shown {
    let bits: NSBitmapImageRep
    init(_ url: URL, _ t: Double) throws {
        let maker = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        (maker.requestedTimeToleranceBefore, maker.requestedTimeToleranceAfter) = (.zero, .zero)
        bits = NSBitmapImageRep(cgImage: try maker.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 6000), actualTime: nil))
    }
    func color(_ x: Double, _ y: Double) -> [Double] {
        var one = [Int](repeating: 0, count: 5)
        bits.getPixel(&one, atX: min(max(Int(x * Double(bits.pixelsWide)), 0), bits.pixelsWide - 1), y: min(max(Int(y * Double(bits.pixelsHigh)), 0), bits.pixelsHigh - 1))
        return one.prefix(3).map { Double($0) / 255 }
    }
    /// 这一行从左到右，第一处不再满足的地方。
    func edge(_ y: Double, from: Double, to: Double, _ lit: ([Double]) -> Bool) -> Double {
        let step = 1 / Double(bits.pixelsWide)
        return stride(from: from + step, to: to, by: step).first { !lit(color($0, y)) } ?? to
    }
}
/// 某个频率有多响。
private func strength(_ url: URL, _ hertz: Double) throws -> Double {
    let asset = AVURLAsset(url: url)
    let tracks = asset.tracks(withMediaType: .audio)
    guard !tracks.isEmpty else { return 0 }
    let reader = try AVAssetReader(asset: asset)
    let from = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false])
    reader.add(from)
    guard reader.startReading() else { throw reader.error! }
    var (a, b, n) = (0.0, 0.0, 0)
    while let buffer = from.copyNextSampleBuffer(), n < 48000 {
        guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
        var samples = [Float](repeating: 0, count: CMBlockBufferGetDataLength(block) / 4)
        CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: samples.count * 4, destination: &samples)
        for one in samples {
            // 开头半秒不算，编码器还没稳
            if n >= 24000 { a += Double(one) * cos(Double(n) * hertz * 2 * .pi / 48000); b += Double(one) * sin(Double(n) * hertz * 2 * .pi / 48000) }
            n += 1
        }
    }
    reader.cancelReading()
    return hypot(a, b) * 2 / Double(max(n - 24000, 1))
}
func proof(_ url: URL) throws -> Any {
    var wrong: [String] = []
    func near(_ got: Double, _ want: Double, _ by: Double, _ what: String) { if !(abs(got - want) <= by) { wrong.append("\(what)：是 \(got)，该是 \(want)") } }
    // 只算数的
    let (canvas, place) = (CGSize(width: 1000, height: 800), CGRect(x: 100, y: 100, width: 800, height: 600))
    let was = (x: 0.9, y: 0.1, wide: 0.25, round: true)
    if faceBox(FaceLook(), was, canvas: canvas, place: place).box != CGRect(x: 700, y: 500, width: 200, height: 200) { wrong.append("跟着录的位置，靠边收住") }
    if faceBox(FaceLook(["spot": "own", "x": 0.0, "y": 1.0, "size": 0.25, "shape": "square"]), was, canvas: canvas, place: place).box != CGRect(x: 0, y: 0, width: 200, height: 200) { wrong.append("自己拖的，不出画布") }
    let corner = faceBox(FaceLook(["spot": "tl", "size": 0.25, "shape": "wide"]), nil, canvas: canvas, place: place).box
    for (got, want) in [(corner.minX, 28), (corner.minY, 614.5), (corner.width, 280), (corner.height, 157.5)] { near(got, want, 0.001, "左上角") }
    let hidden = FaceLook(["hides": [["from": 2.0, "to": 4.0]]])
    if [0.0, 2, 3.99, 6].map({ min(1, hidden.seen($0)) }) != [1, 0, 0, 1] || abs(hidden.seen(1.9) - 0.5) > 0.001 { wrong.append("藏起来的一段") }
    let mask = Mask(["from": 1.0, "to": 2.0, "x": 0.25, "y": 0.25, "w": 0.5, "h": 0.25])!
    if mask.box(canvas) != CGRect(x: 248, y: 398, width: 504, height: 204) || !mask.covers(0.98) || mask.covers(0.95) || !mask.covers(2.02) || mask.covers(2.04) { wrong.append("遮住的位置和时间") }
    if blots(CGSize(width: 600, height: 40)) != (4, 1) || blots(CGSize(width: 300, height: 300)) != (4, 4) { wrong.append("色块") }
    if soundKinds(nil, channels: [2, 1]) != ["system", "mic"] || soundKinds(["mic"], channels: [1]) != ["mic"] || soundKinds(["system", "mic"], channels: [2]) != ["both"] { wrong.append("声音是哪一路") }

    let folder = url.deletingLastPathComponent()
    let file = { (name: String) -> URL in let one = folder.appendingPathComponent("proof-\(name).mp4"); try? FileManager.default.removeItem(at: one); return one }
    let plain: [String: Any] = ["pad": 0.0, "radius": 0.0, "shadow": 0.0, "back": "#1E1F22"]
    let square: [String: Any] = ["spot": "br", "size": 0.3, "shape": "square"]
    // 录像里第几秒，是主机时钟的第几秒：停过的两秒跳过去
    let host = { (t: Double) in t + 0.5 + (t >= 2.5 ? 2 : 0) }
    let (white, red) = ({ (c: [Double]) in c[1] > 0.6 }, { (c: [Double]) in c[0] > 0.5 })
    // 两轨各写着自己的时间，都要和算出来的一样
    let parts = [["from": 1.0, "to": 4.0, "speed": 1.0], ["from": 6.0, "to": 10.0, "speed": 2.0]]
    let film = try Film(url, ["style": plain, "zooms": [], "parts": parts, "face": square])
    let one = file("sync")
    var began = Date()
    try film.export(to: one, chapters: []) { _ in }
    let quick = Double(Int(film.cuts.total * film.fps)) / Date().timeIntervalSince(began)
    near(AVURLAsset(url: one).duration.seconds, 5, 0.1, "剪过的长度")
    var gaps: [Double] = []
    for out in [0.3, 1.2, 1.8, 2.6, 3.2, 4.1, 4.8] {
        let shown = try Shown(one, out)
        let t = film.cuts.source(out)
        let screen = shown.edge(0.05, from: 0, to: 1, white) * 20
        let box = film.faceNow(t)!.box
        let (left, wide) = (box.minX / film.canvasSize.width, box.width / film.canvasSize.width)
        // 方的只露出 16:9 中间那块
        let shift = (1 - 9.0 / 16) / 2
        let y = 1 - box.midY / film.canvasSize.height
        let lit = red(shown.color(left + wide * 0.02, y))
        let face = lit ? (shift + (shown.edge(y, from: left + wide * 0.02, to: left + wide * 0.98, red) - left) / wide * 9 / 16) * 20 : 0
        near(screen, host(t), 0.06, "成片 \(out) 秒的屏幕")
        if host(t) > 5.2, host(t) < 13.8 { near(face, host(t), 0.12, "成片 \(out) 秒的摄像头"); gaps.append(face - screen) } else if lit { wrong.append("成片 \(out) 秒的摄像头太早了") }
    }
    // 遮住一块，加上剪、变速、放大：遮的地方跟着放大走，里面不剩原来的画面
    for fill in ["#FF00FF", "blur"] {
        let made = file(fill == "blur" ? "blur" : "solid")
        let zoom: [String: Any] = ["from": 5.0, "to": 11.0, "x": 0.4, "y": 0.4, "scale": 2.0]
        let film = try Film(url, ["style": ["pad": 0.08, "radius": 0.0, "shadow": 0.0, "back": "#1E1F22"], "zooms": [zoom], "parts": parts, "face": ["show": false], "masks": [["from": 7.0, "to": 9.0, "x": 0.3, "y": 0.3, "w": 0.2, "h": 0.2, "fill": fill]]])
        try film.export(to: made, chapters: []) { _ in }
        // 录像 6 到 7 秒是成片 3 到 3.5 秒，7 到 9 秒是 3.5 到 4.5 秒
        for (out, on) in [(3.4, false), (3.52, true), (4.0, true), (4.46, true), (4.6, false)] {
            let (shown, t) = (try Shown(made, out), film.cuts.source(out))
            let c = film.camera.at(t)
            let on2 = { (x: Double, y: Double) in
                (Double(film.place.midX + (x - c.x) * c.scale * film.place.width) / film.canvasSize.width, 1 - Double(film.place.midY - (y - c.y) * c.scale * film.place.height) / film.canvasSize.height)
            }
            let pink = { (c: [Double]) in c[0] > 0.8 && c[1] < 0.3 && c[2] > 0.8 }
            for (x, y, within) in [(0.31, 0.31, true), (0.49, 0.49, true), (0.31, 0.49, true), (0.285, 0.4, false), (0.4, 0.52, false)] {
                let p = on2(x, y)
                if fill != "blur", pink(shown.color(p.0, p.1)) != (on && within) { wrong.append("实色 \(out) 秒 \(x),\(y)：\(shown.color(p.0, p.1))") }
            }
            // 原来有一道白和蓝的分界，遮了以后一格一格都是慢慢变的
            if fill == "blur" {
                let row = stride(from: 0.31, to: 0.49, by: 0.001).map { x in let p = on2(x, 0.4); return shown.color(p.0, p.1)[1] }
                let jump = zip(row, row.dropFirst()).map { abs($0 - $1) }.max()!
                if on != (jump < 0.06), out < 4.5 { wrong.append("模糊 \(out) 秒，边的落差 \(jump)") }
            }
        }
    }
    // 声音：两路各调，静音的不写进去
    var levels: [String: [Double]] = [:]
    for (name, sound) in [("plain", [:]), ("mic", ["system": ["off": true]]), ("loud", ["system": ["loud": 0.25], "mic": ["loud": 2.0]]), ("none", ["system": ["off": true], "mic": ["off": true, "loud": 2.0]])] as [(String, [String: Any])] {
        let made = file("sound-\(name)")
        try Film(url, ["style": plain, "zooms": [], "parts": [["from": 0.0, "to": 2.0, "speed": 1.0]], "face": ["show": false], "sound": sound]).export(to: made, chapters: []) { _ in }
        levels[name] = [try strength(made, 440), try strength(made, 1200)]
        if name == "none", !AVURLAsset(url: made).tracks(withMediaType: .audio).isEmpty { wrong.append("全静音还有声音") }
    }
    let base = levels["plain"]!
    if base[0] < 0.05 || base[1] < 0.05 { wrong.append("原来的两路都该有声音：\(base)") }
    near(levels["mic"]![0], 0, 0.002, "关了电脑的声音")
    near(levels["mic"]![1] / base[1], 1, 0.1, "麦克风没动")
    near(levels["loud"]![0] / base[0], 0.25, 0.05, "电脑的声音小了")
    near(levels["loud"]![1] / base[1], 2, 0.2, "麦克风大了")
    // 合进看得见的那个文件，和剪辑台用的两份
    began = Date()
    _ = try join(url)
    let took = Date().timeIntervalSince(began)
    if !hasFace(url) || !there(screenFile(url)) || needsFace(url) { wrong.append("没有合好") }
    let whole = try Film(url, ["face": square])
    if whole.face == nil || whole.asset.url != screenFile(url) || whole.voices.count != 2 { wrong.append("合好以后，剪辑台用的不是分开的两份") }
    let first = try Shown(url, 9), later = first.color(0.2, 0.26)
    if !red(later) { wrong.append("合好的文件里，挪过以后的摄像头不在那：\(later)") }
    let still = folder.appendingPathComponent("proof-still.jpg")
    try Film(url, ["face": ["shape": "circle"], "masks": [["from": 0.0, "to": 11.0, "x": 0.2, "y": 0.5, "w": 0.4, "h": 0.3]]]).still(8, longest: 1200).write(to: still)
    return ["wrong": wrong, "apart": gaps.map(abs).max() ?? -1, "framesPerSecond": quick, "joinSeconds": took, "levels": levels, "length": AVURLAsset(url: url).duration.seconds, "faceLength": AVURLAsset(url: faceFile(url)).duration.seconds]
}
