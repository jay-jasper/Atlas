import AVFoundation
import AppKit
import CoreImage

func traceFile(_ url: URL) -> URL { url.deletingLastPathComponent().appendingPathComponent(".\(url.deletingPathExtension().lastPathComponent).atlas.json") }
/// 编辑器的改动，另存一份，录像本身不动。
func projectFile(_ url: URL) -> URL { url.deletingLastPathComponent().appendingPathComponent(".\(url.deletingPathExtension().lastPathComponent).edit.json") }
func readJSON(_ url: URL) throws -> [String: Any] {
    guard FileManager.default.fileExists(atPath: url.path) else { return [:] }
    guard let d = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] else { throw Problem("数据坏了：\(url.lastPathComponent)", "Damaged data: \(url.lastPathComponent)") }
    return d
}

/// 一段录像和要怎么改它。预览一帧和导出整段用同一份。
final class Film {
    let asset: AVURLAsset, track: AVAssetTrack, size: CGSize, length: Double, fps: Double
    let style: Style, camera: Camera, cursor: Track, canvasSize: CGSize, place: CGRect
    private let clicks: [[Double]], keys: [(Double, String)], shapes: [[Any]], images: [CIImage], back: CIImage, mask: CIImage, shadow: CIImage
    private let (dot, showKeys, points): (Double, Bool, CGFloat)
    let from: Double, to: Double
    let context = CIContext(options: [.cacheIntermediates: false])
    let space = CGColorSpace(name: CGColorSpace.itur_709)!

    init(_ url: URL, _ edit: [String: Any]) throws {
        asset = AVURLAsset(url: url)
        guard let track = asset.tracks(withMediaType: .video).first else { throw Problem("这个文件里没有画面", "There’s no video in this file") }
        self.track = track
        (size, length, fps) = (CGSize(width: abs(track.naturalSize.applying(track.preferredTransform).width), height: abs(track.naturalSize.applying(track.preferredTransform).height)), asset.duration.seconds, Double(min(max(track.nominalFrameRate, 24), 60)))
        let trace = try readJSON(traceFile(url))
        var style = Style(edit["style"] as? [String: Any] ?? [:])
        style.balance = false
        self.style = style
        from = min(max(edit["from"] as? Double ?? 0, 0), max(0, length - 0.1))
        to = min(edit["to"] as? Double ?? length, length)
        let drawn = trace["drawn"] as? Bool ?? true
        cursor = Track(drawn ? [] : trace["moves"] as? [[Double]] ?? [], smooth: edit["smooth"] as? Double ?? 0.06)
        clicks = edit["ripple"] as? Bool ?? true ? trace["clicks"] as? [[Double]] ?? [] : []
        keys = (trace["keys"] as? [[Any]] ?? []).compactMap { one in (one.first as? Double).flatMap { t in (one.last as? String).map { (t, $0) } } }
        (dot, showKeys) = (edit["cursor"] as? Double ?? 1.4, edit["keys"] as? Bool ?? false)
        shapes = trace["shapes"] as? [[Any]] ?? []
        images = (trace["images"] as? [String] ?? []).compactMap { Data(base64Encoded: $0).flatMap(CIImage.init(data:)) }
        points = (trace["size"] as? [Double])?.first.map { CGFloat($0) } ?? size.width / 2
        let zooms = (edit["zooms"] as? [[String: Any]])?.compactMap(Zoom.init) ?? []
        camera = Camera(zooms, cursor: Track(trace["moves"] as? [[Double]] ?? [], smooth: 0.15), length: length, follow: true)
        // 背景只画一次
        var (whole, place) = canvas(size, style)
        // 太大的缩回 4K 以内
        let shrink = min(1, 3840 / max(whole.width, whole.height))
        (whole, place) = (CGSize(width: (whole.width * shrink / 2).rounded(.down) * 2, height: (whole.height * shrink / 2).rounded(.down) * 2), CGRect(x: place.minX * shrink, y: place.minY * shrink, width: place.width * shrink, height: place.height * shrink))
        (canvasSize, self.place) = (whole, place)
        let maker = AVAssetImageGenerator(asset: asset)
        (maker.maximumSize, maker.appliesPreferredTrackTransform) = (CGSize(width: 400, height: 400), true)
        let sample = try maker.copyCGImage(at: CMTime(seconds: from, preferredTimescale: 600), actualTime: nil)
        let bitmap = { (color: CGColorSpace, draw: (CGContext) -> Void) throws -> CIImage in
            guard let c = CGContext(data: nil, width: Int(whole.width), height: Int(whole.height), bitsPerComponent: 8, bytesPerRow: 0, space: color, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("画面太大", "The picture is too large") }
            draw(c)
            return CIImage(cgImage: c.makeImage()!)
        }
        let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
        back = try bitmap(srgb) { backdrop($0, whole, style, sample: sample) }
        let short = min(place.width, place.height)
        let shape = CGPath(roundedRect: place, cornerWidth: short * style.radius, cornerHeight: short * style.radius, transform: nil)
        mask = try bitmap(srgb) { $0.setFillColor(.white); $0.addPath(shape); $0.fillPath() }
        shadow = style.shadow > 0 ? try bitmap(srgb) {
            $0.setShadow(offset: CGSize(width: 0, height: -short * 0.015), blur: short * 0.07 * style.shadow, color: CGColor(gray: 0, alpha: 0.6 * style.shadow + 0.1))
            $0.setFillColor(.black); $0.addPath(shape); $0.fillPath()
        } : CIImage.empty()
    }
    /// 录像里第 `t` 秒那一帧，变成成品的样子。
    func dressed(_ frame: CIImage, _ t: Double) -> CIImage {
        let (c, w, h) = (camera.at(t), size.width, size.height)
        var picture = frame.transformed(by: CGAffineTransform(translationX: -frame.extent.minX, y: -frame.extent.minY))
        if let p = cursor.at(t), (0...1).contains(p.x), (0...1).contains(p.y) { picture = pointer(picture, t, CGPoint(x: p.x * w, y: (1 - p.y) * h)) } else { picture = ripples(picture, t) }
        // 先放大，再搬到画布上的位置
        let k = place.width / w
        let move = CGAffineTransform(translationX: -c.x * w, y: -(1 - c.y) * h)
            .concatenating(CGAffineTransform(scaleX: c.scale * k, y: c.scale * k))
            .concatenating(CGAffineTransform(translationX: place.midX, y: place.midY))
        let shown = picture.transformed(by: move, highQualityDownsample: false).cropped(to: place)
        var out = shown.applyingFilter("CIBlendWithAlphaMask", parameters: [kCIInputBackgroundImageKey: shadow.composited(over: back), kCIInputMaskImageKey: mask])
        if showKeys, let key = keys.last(where: { $0.0 <= t && t < $0.0 + 1.4 }), let label = badge(key.1) {
            let fade = min(1, (key.0 + 1.4 - t) / 0.25)
            out = label.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: fade)]).transformed(by: CGAffineTransform(translationX: place.midX - label.extent.width / 2, y: place.minY + place.height * 0.05)).composited(over: out)
        }
        return out.cropped(to: CGRect(origin: .zero, size: canvasSize))
    }
    private func ripples(_ picture: CIImage, _ t: Double) -> CIImage {
        var picture = picture
        for click in clicks where click[0] <= t && t < click[0] + 0.45 {
            let (age, unit) = ((t - click[0]) / 0.45, size.width / points)
            let r = unit * (8 + 22 * age)
            let ring = CIFilter(name: "CIRadialGradient", parameters: ["inputCenter": CIVector(x: click[1] * size.width, y: (1 - click[2]) * size.height), "inputRadius0": r * 0.75, "inputRadius1": r, "inputColor0": CIColor(red: 1, green: 1, blue: 1, alpha: 0.55 * (1 - age)), "inputColor1": CIColor(red: 1, green: 1, blue: 1, alpha: 0)])!.outputImage!
            picture = ring.cropped(to: picture.extent).composited(over: picture)
        }
        return picture
    }
    private func pointer(_ picture: CIImage, _ t: Double, _ p: CGPoint) -> CIImage {
        let below = ripples(picture, t)
        guard let shape = shapes.last(where: { ($0[0] as? Double ?? 0) <= t }) ?? shapes.first, shape.count >= 6, let n = shape[1] as? Int, images.indices.contains(n), let sx = shape[2] as? Double, let sy = shape[3] as? Double, let wide = shape[4] as? Double, let high = shape[5] as? Double else { return below }
        // 按下时缩一点，看得出点了
        let press = clicks.contains { abs($0[0] - t) < 0.09 } ? 0.86 : 1
        let k = size.width / points * dot * press
        let image = images[n]
        let fit = CGAffineTransform(scaleX: wide * k / image.extent.width, y: high * k / image.extent.height)
        return image.transformed(by: fit).transformed(by: CGAffineTransform(translationX: p.x - sx * wide * k, y: p.y - (1 - sy) * high * k)).composited(over: below).cropped(to: picture.extent)
    }
    private var badges: [String: CIImage] = [:]
    private func badge(_ text: String) -> CIImage? {
        if let old = badges[text] { return old }
        let size = place.height * 0.045
        let words = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: size, weight: .semibold), .foregroundColor: NSColor.white])
        let box = CGSize(width: words.size().width + size * 1.2, height: words.size().height + size * 0.6)
        guard let c = CGContext(data: nil, width: Int(box.width), height: Int(box.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        let before = NSGraphicsContext.current
        NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
        NSColor.black.withAlphaComponent(0.72).setFill()
        NSBezierPath(roundedRect: CGRect(origin: .zero, size: box), xRadius: size * 0.4, yRadius: size * 0.4).fill()
        words.draw(at: CGPoint(x: size * 0.6, y: size * 0.3))
        NSGraphicsContext.current = before
        let made = c.makeImage().map { CIImage(cgImage: $0) }
        badges[text] = made
        return made
    }
    /// 预览一帧，JPG。
    func still(_ t: Double, longest: CGFloat) throws -> Data {
        let maker = AVAssetImageGenerator(asset: asset)
        (maker.appliesPreferredTrackTransform, maker.requestedTimeToleranceBefore, maker.requestedTimeToleranceAfter) = (true, .zero, CMTime(value: 1, timescale: 30))
        let image = try maker.copyCGImage(at: CMTime(seconds: min(t, max(0, length - 0.05)), preferredTimescale: 600), actualTime: nil)
        let whole = dressed(CIImage(cgImage: image), t)
        let k = min(1, longest / max(canvasSize.width, canvasSize.height))
        let small = whole.transformed(by: CGAffineTransform(scaleX: k, y: k), highQualityDownsample: true)
        guard let data = context.jpegRepresentation(of: small, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.85]) else { throw Problem("画不出来", "Couldn’t draw it") }
        return data
    }
    func export(to out: URL, chapters: [(at: Double, title: String)], _ step: @escaping (Double) -> Void) throws {
        let (reader, writer) = (try AVAssetReader(asset: asset), try AVAssetWriter(outputURL: out, fileType: .mp4))
        let range = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 600), end: CMTime(seconds: to, preferredTimescale: 600))
        // 多读开头前一点，屏幕没动时那一帧在更早的地方
        reader.timeRange = CMTimeRange(start: .zero, end: range.end)
        let frames = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        frames.alwaysCopiesSampleData = false
        reader.add(frames)
        let picture = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int(canvasSize.width), AVVideoHeightKey: Int(canvasSize.height),
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: min(50_000_000, max(3_000_000, Int(canvasSize.width * canvasSize.height * fps * 0.07))), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel],
        ])
        let into = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: picture, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: Int(canvasSize.width), kCVPixelBufferHeightKey as String: Int(canvasSize.height), kCVPixelBufferIOSurfacePropertiesKey as String: [:]])
        writer.add(picture)
        let voices = asset.tracks(withMediaType: .audio)
        var sound: (AVAssetReader, AVAssetReaderOutput, AVAssetWriterInput)?
        if !voices.isEmpty {
            let hear = try AVAssetReader(asset: asset)
            hear.timeRange = range
            let mix = AVAssetReaderAudioMixOutput(audioTracks: voices, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false])
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000])
            hear.add(mix)
            writer.add(input)
            guard hear.startReading() else { throw hear.error! }
            sound = (hear, mix, input)
        }
        guard reader.startReading(), writer.startWriting() else { throw reader.error ?? writer.error ?? Problem("没能开始导出", "Couldn’t start the export") }
        writer.startSession(atSourceTime: range.start)
        let group = DispatchGroup()
        if let (_, mix, input) = sound {
            group.enter()
            var over = false
            input.requestMediaDataWhenReady(on: DispatchQueue(label: "sound")) {
                while input.isReadyForMoreMediaData, !over { guard let b = mix.copyNextSampleBuffer(), input.append(b) else { over = true; input.markAsFinished(); group.leave(); return } }
            }
        }
        // 录屏没动静时没有帧，成品要每格都画，镜头和光标才走得顺
        var held: CIImage?
        var next = frames.copyNextSampleBuffer()
        let count = Int(((to - from) * fps).rounded())
        for n in 0..<count {
            try autoreleasepool {
                let t = from + Double(n) / fps
                while let buffer = next, held == nil || CMSampleBufferGetPresentationTimeStamp(buffer).seconds <= t + 0.001 {
                    if let pixels = CMSampleBufferGetImageBuffer(buffer) { held = CIImage(cvPixelBuffer: pixels) }
                    next = frames.copyNextSampleBuffer()
                }
                guard let held else { throw Problem("读不到画面", "Couldn’t read the video") }
                while !picture.isReadyForMoreMediaData { if writer.status == .failed { throw writer.error! }; Thread.sleep(forTimeInterval: 0.002) }
                var made: CVPixelBuffer?
                CVPixelBufferPoolCreatePixelBuffer(nil, into.pixelBufferPool!, &made)
                guard let made else { throw Problem("内存不够", "Not enough memory") }
                context.render(dressed(held, t), to: made, bounds: CGRect(origin: .zero, size: canvasSize), colorSpace: space)
                guard into.append(made, withPresentationTime: CMTime(seconds: t, preferredTimescale: 6000)) else { throw writer.error ?? Problem("没有写成", "Couldn’t write the file") }
                step(Double(n) / Double(count))
            }
        }
        reader.cancelReading()
        picture.markAsFinished()
        group.wait()
        writer.endSession(atSourceTime: range.end)
        let done = DispatchSemaphore(value: 0)
        writer.finishWriting { done.signal() }
        done.wait()
        guard writer.status == .completed else { throw writer.error ?? Problem("没有写成", "Couldn’t write the file") }
        let kept = chapters.filter { $0.at >= from && $0.at < to }.map { (at: $0.at - from, title: $0.title) }
        if !kept.isEmpty { try addChapters(out, kept) }
    }
}

func chapters(_ d: [String: Any]) -> [(at: Double, title: String)] { (d["chapters"] as? [[Any]] ?? []).compactMap { one in (one.first as? Double).flatMap { t in (one.last as? String).map { (t, $0) } } } }
/// 一直开着，拖时间轴时不用每次重新打开录像。
func preview() -> Never {
    var film: Film?
    let line = DispatchQueue(label: "preview", qos: .userInitiated)
    var waiting = 0
    listen { message in
        waiting += 1
        let mine = waiting
        line.async {
            // 后面还有更新的，这张就不画了
            guard mine == waiting else { return }
            do {
                let edit = message["edit"] as? [String: Any] ?? [:]
                if message["same"] as? Bool != true || film == nil { film = try Film(URL(fileURLWithPath: message["file"] as? String ?? ""), edit) }
                let data = try film!.still(message["at"] as? Double ?? 0, longest: 900)
                tell(["image": "data:image/jpeg;base64," + data.base64EncodedString(), "at": message["at"] ?? 0])
            } catch { tell(["problem": explain(error)]) }
        }
    }
    dispatchMain()
}
if CommandLine.arguments.dropFirst().first == "preview" { preview() }
filesTool([
    "open": { args in
        let url = URL(fileURLWithPath: args[0])
        let trace = try readJSON(traceFile(url))
        let film = try Film(url, [:])
        let marks = chapters(trace)
        return ["seconds": film.length, "size": [film.size.width, film.size.height], "clicks": (trace["clicks"] as? [Any] ?? []).count, "keys": (trace["keys"] as? [Any] ?? []).count, "cursor": !(trace["drawn"] as? Bool ?? true),
                "zooms": autoZooms(trace["clicks"] as? [[Double]] ?? [], length: film.length).map(\.json), "chapters": marks.map { ["at": $0.at, "title": $0.title] as [String: Any] }, "edit": try readJSON(projectFile(url))]
    },
    "save": { args in
        try given().write(to: projectFile(URL(fileURLWithPath: args[0])), options: .atomic)
        return true
    },
    // 自检：镜头和光标的算法
    "check": { _ in
        let zooms = autoZooms([[1, 0.2, 0.2, 0], [2, 0.3, 0.2, 0], [8, 0.9, 0.9, 0]], length: 12)
        let camera = Camera(zooms, cursor: Track([], smooth: 0), length: 12, follow: false)
        let most = camera.frames.map(\.scale).max()!
        let inside = camera.frames.allSatisfy { $0.x - 0.5 / $0.scale >= -0.0001 && $0.x + 0.5 / $0.scale <= 1.0001 && $0.y + 0.5 / $0.scale <= 1.0001 }
        let track = Track((0...100).map { [Double($0) / 60, $0 < 50 ? 0.2 : 0.8, 0.5] }, smooth: 0.06)
        return ["zooms": zooms.map { [$0.from, $0.to] }, "most": most, "still": camera.at(0).scale, "end": camera.at(12).scale, "inside": inside, "mid": track.at(49.5 / 60)!.x]
    },
]) { files, input in
    let url = files[0]
    let film = try Film(url, input["edit"] as? [String: Any] ?? [:])
    let file = temporary(beside: url, "mp4")
    try film.export(to: file, chapters: chapters(try readJSON(traceFile(url)))) { progress($0) }
    let out = try keep(file, as: url.deletingLastPathComponent().appendingPathComponent(url.deletingPathExtension().lastPathComponent + say(" 成片", " edited") + ".mp4"))
    markOurs(out)
    return [(url, .success(Made(out: out)))]
}
