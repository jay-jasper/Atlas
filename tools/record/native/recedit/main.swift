import AVFoundation
import AppKit
import CoreImage

func readJSON(_ url: URL) throws -> [String: Any] {
    guard FileManager.default.fileExists(atPath: url.path) else { return [:] }
    guard let d = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] else { throw Problem("数据已损坏：\(url.lastPathComponent)", "Damaged data: \(url.lastPathComponent)") }
    return d
}

/// 一段录像和要怎么改它。预览一帧和导出整段用同一份。
final class Film {
    let asset: AVURLAsset, track: AVAssetTrack, size: CGSize, length: Double, fps: Double
    let style: Style, camera: Camera, cursor: Track, canvasSize: CGSize, place: CGRect
    private let clicks: [[Double]], keys: [(Double, String)], shapes: [[Any]], images: [CIImage], back: CIImage, mask: CIImage, shadow: CIImage
    private let (dot, showKeys, points): (Double, Bool, CGFloat)
    let cuts: Cuts
    /// 摄像头那一轨，没录就没有。
    let face: AVAssetTrack?
    private let faceAsset: AVURLAsset?, faceLook: FaceLook, facePath: FacePath, faceEnd: Double, masks: [Mask]
    /// 声音，和每条是什么。
    let voices: [(track: AVAssetTrack, kind: String)]
    var loud: Loud
    let context = CIContext(options: [.cacheIntermediates: false])
    let space = CGColorSpace(name: CGColorSpace.itur_709)!

    init(_ url: URL, _ edit: [String: Any]) throws {
        asset = AVURLAsset(url: screenOnly(url))
        guard let track = asset.tracks(withMediaType: .video).first else { throw Problem("这个文件里没有画面", "There’s no video in this file") }
        self.track = track
        (size, length, fps) = (CGSize(width: abs(track.naturalSize.applying(track.preferredTransform).width), height: abs(track.naturalSize.applying(track.preferredTransform).height)), asset.duration.seconds, Double(min(max(track.nominalFrameRate, 24), 60)))
        let trace = try readJSON(traceFile(url))
        // 没合过的屏幕不在了，看得见的那份里已经有摄像头，不能再画一个
        let twin = there(faceFile(url)) && (there(screenFile(url)) || !hasFace(url)) ? AVURLAsset(url: faceFile(url)) : nil
        (faceAsset, face, faceEnd) = (twin, twin?.tracks(withMediaType: .video).first, twin?.duration.seconds ?? 0)
        faceLook = FaceLook(edit["face"] as? [String: Any] ?? [:])
        facePath = FacePath(trace["faces"] as? [[Double]] ?? [])
        masks = (edit["masks"] as? [[String: Any]] ?? []).compactMap(Mask.init)
        let heard = asset.tracks(withMediaType: .audio)
        let kinds = soundKinds(trace["sounds"] as? [String], channels: heard.map { ($0.formatDescriptions.first as! CMAudioFormatDescription?)?.audioStreamBasicDescription.map { Int($0.mChannelsPerFrame) } ?? 2 })
        voices = Array(zip(heard, kinds)).map { ($0, $1) }
        loud = Loud(edit["sound"])
        var style = Style(edit["style"] as? [String: Any] ?? [:])
        style.balance = false
        self.style = style
        cuts = Cuts(edit["parts"], length: length)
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
        // 太大的缩回 4K 以内；挑了大小的，短边照挑的来
        let short = edit["size"] as? Double ?? 0
        let shrink = min(1, 3840 / max(whole.width, whole.height), short > 0 ? short / min(whole.width, whole.height) : 1)
        (whole, place) = (CGSize(width: (whole.width * shrink / 2).rounded(.down) * 2, height: (whole.height * shrink / 2).rounded(.down) * 2), CGRect(x: place.minX * shrink, y: place.minY * shrink, width: place.width * shrink, height: place.height * shrink))
        (canvasSize, self.place) = (whole, place)
        let maker = AVAssetImageGenerator(asset: asset)
        (maker.maximumSize, maker.appliesPreferredTrackTransform) = (CGSize(width: 400, height: 400), true)
        let sample = try maker.copyCGImage(at: CMTime(seconds: cuts.parts[0].from, preferredTimescale: 600), actualTime: nil)
        let bitmap = { (color: CGColorSpace, draw: (CGContext) -> Void) throws -> CIImage in
            guard let c = CGContext(data: nil, width: Int(whole.width), height: Int(whole.height), bitsPerComponent: 8, bytesPerRow: 0, space: color, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("画面太大", "The picture is too large") }
            draw(c)
            return CIImage(cgImage: c.makeImage()!)
        }
        let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
        back = try bitmap(srgb) { backdrop($0, whole, style, sample: sample) }
        let edge = min(place.width, place.height)
        let shape = CGPath(roundedRect: place, cornerWidth: edge * style.radius, cornerHeight: edge * style.radius, transform: nil)
        mask = try bitmap(srgb) { $0.setFillColor(.white); $0.addPath(shape); $0.fillPath() }
        shadow = style.shadow > 0 ? try bitmap(srgb) {
            $0.setShadow(offset: CGSize(width: 0, height: -edge * 0.015), blur: edge * 0.07 * style.shadow, color: CGColor(gray: 0, alpha: 0.6 * style.shadow + 0.1))
            $0.setFillColor(.black); $0.addPath(shape); $0.fillPath()
        } : CIImage.empty()
    }
    /// 录像里第 `t` 秒那一帧，变成成品的样子。`twin` 是同一刻的摄像头。
    func dressed(_ frame: CIImage, _ t: Double, face twin: CIImage? = nil) -> CIImage {
        let (c, w, h) = (camera.at(t), size.width, size.height)
        var picture = frame.transformed(by: CGAffineTransform(translationX: -frame.extent.minX, y: -frame.extent.minY))
        // 最先遮：后面放大、画光标，用的都是遮过的
        for mask in masks where mask.covers(t) { picture = covered(picture, mask) }
        if let p = cursor.at(t), (0...1).contains(p.x), (0...1).contains(p.y) { picture = pointer(picture, t, CGPoint(x: p.x * w, y: (1 - p.y) * h)) } else { picture = ripples(picture, t) }
        // 先放大，再搬到画布上的位置
        let k = place.width / w
        // 铺满又没放大的，不用搬，也没有背景要垫：合摄像头时每帧都这样，快一截
        let bare = c.scale < 1.0001 && place.size == size && canvasSize == size && style.radius == 0
        let move = bare ? .identity : CGAffineTransform(translationX: -c.x * w, y: -(1 - c.y) * h)
            .concatenating(CGAffineTransform(scaleX: c.scale * k, y: c.scale * k))
            .concatenating(CGAffineTransform(translationX: place.midX, y: place.midY))
        let shown = picture.transformed(by: move, highQualityDownsample: false).cropped(to: place)
        var out = bare ? shown : shown.applyingFilter("CIBlendWithAlphaMask", parameters: [kCIInputBackgroundImageKey: shadow.composited(over: back), kCIInputMaskImageKey: mask])
        if let twin { out = bubble(twin, t, over: out) }
        if showKeys, let key = keys.last(where: { $0.0 <= t && t < $0.0 + 1.4 }), let label = badge(key.1) {
            let fade = min(1, (key.0 + 1.4 - t) / 0.25)
            out = label.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: fade)]).transformed(by: CGAffineTransform(translationX: place.midX - label.extent.width / 2, y: place.minY + place.height * 0.05)).composited(over: out)
        }
        return out.cropped(to: CGRect(origin: .zero, size: canvasSize))
    }
    /// 里面的画面不留下来：实色是一块颜色，模糊只剩几个平均色再糊开。
    private func covered(_ picture: CIImage, _ mask: Mask) -> CIImage {
        let box = mask.box(size)
        guard box.width >= 1, box.height >= 1 else { return picture }
        if let color = ink(mask.fill) { return CIImage(color: CIColor(cgColor: color.cgColor)).cropped(to: box).composited(over: picture) }
        let (across, down) = blots(box.size)
        let (wide, high) = (box.width / CGFloat(across), box.height / CGFloat(down))
        var small = CIImage.empty()
        for n in 0..<(across * down) {
            let cell = CGRect(x: box.minX + CGFloat(n % across) * wide, y: box.minY + CGFloat(n / across) * high, width: wide, height: high)
            small = picture.applyingFilter("CIAreaAverage", parameters: [kCIInputExtentKey: CIVector(cgRect: cell)]).transformed(by: CGAffineTransform(translationX: CGFloat(n % across), y: CGFloat(n / across))).composited(over: small)
        }
        let soft = small.applyingFilter("CIColorPosterize", parameters: ["inputLevels": 32]).clampedToExtent().samplingLinear()
        return soft.transformed(by: CGAffineTransform(scaleX: wide, y: high).concatenating(CGAffineTransform(translationX: box.minX, y: box.minY))).cropped(to: box).composited(over: picture)
    }
    /// 摄像头这一刻在画布上的哪里、什么形状。藏着、没有就是空的。
    func faceNow(_ t: Double) -> (box: CGRect, shape: String)? { face != nil && t <= faceEnd + 0.05 && faceLook.seen(t) > 0 ? faceBox(faceLook, facePath.at(t), canvas: canvasSize, place: place) : nil }
    private func bubble(_ frame: CIImage, _ t: Double, over below: CIImage) -> CIImage {
        guard let (box, shape) = faceNow(t) else { return below }
        // 填满，多的裁掉
        let k = max(box.width / frame.extent.width, box.height / frame.extent.height)
        let picture = frame.transformed(by: CGAffineTransform(translationX: -frame.extent.midX, y: -frame.extent.midY).concatenating(CGAffineTransform(scaleX: k, y: k)).concatenating(CGAffineTransform(translationX: box.midX, y: box.midY)), highQualityDownsample: true).cropped(to: box)
        let round = { (color: CIColor) in CIFilter(name: "CIRoundedRectangleGenerator", parameters: [kCIInputExtentKey: CIVector(cgRect: box), "inputRadius": shape == "circle" ? box.width / 2 : shape == "square" ? box.width * 0.2 : box.height * 0.14, "inputColor": color])!.outputImage! }
        let lift = box.height * 0.03
        let shade = round(CIColor(red: 0, green: 0, blue: 0, alpha: 0.4)).applyingGaussianBlur(sigma: lift * 1.4).transformed(by: CGAffineTransform(translationX: 0, y: -lift))
        let whole = picture.applyingFilter("CIBlendWithAlphaMask", parameters: [kCIInputBackgroundImageKey: CIImage.empty(), kCIInputMaskImageKey: round(.white)]).composited(over: shade)
        let seen = min(1, faceLook.seen(t))
        return (seen < 1 ? whole.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: seen)]) : whole).composited(over: below)
    }
    /// 工具要在画面上摆框，得知道录像和摄像头现在在哪：都按占画布的比例，左上角起。
    func layout(_ t: Double) -> [String: Any] {
        let (c, w, h) = (camera.at(t), canvasSize.width, canvasSize.height)
        let share = { (box: CGRect) in [box.minX / w, 1 - box.maxY / h, box.width / w, box.height / h].map { Double($0) } }
        return ["size": [w, h], "place": share(place), "lens": [c.x, c.y, c.scale], "face": faceNow(t).map { share($0.box) } as Any? ?? NSNull(), "shape": faceNow(t)?.shape ?? ""]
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
        var twin: CIImage?
        if let faceAsset, faceNow(t) != nil {
            let maker = AVAssetImageGenerator(asset: faceAsset)
            (maker.requestedTimeToleranceBefore, maker.requestedTimeToleranceAfter) = (.zero, CMTime(value: 1, timescale: 30))
            twin = try CIImage(cgImage: maker.copyCGImage(at: CMTime(seconds: min(t, max(0, faceEnd - 0.05)), preferredTimescale: 600), actualTime: nil))
        }
        let whole = dressed(CIImage(cgImage: image), t, face: twin)
        let k = min(1, longest / max(canvasSize.width, canvasSize.height))
        let small = whole.transformed(by: CGAffineTransform(scaleX: k, y: k), highQualityDownsample: true)
        guard let data = context.jpegRepresentation(of: small, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.85]) else { throw Problem("无法绘制画面", "Couldn’t draw the picture") }
        return data
    }
    /// 点了预览上的哪里，是录像里的哪里。都用占的比例，左上角起。
    func spot(_ x: Double, _ y: Double, _ t: Double) -> [Double] {
        let c = camera.at(t)
        let (dx, dy) = ((x * canvasSize.width - place.midX) / place.width / c.scale, (y * canvasSize.height - (canvasSize.height - place.midY)) / place.height / c.scale)
        return [min(max(c.x + dx, 0), 1), min(max(c.y + dy, 0), 1)]
    }
    /// 照留下的几段拼好。声音、变速都交给系统，预览听到的和导出的是同一份。
    func cut(_ tracks: [AVAssetTrack]) throws -> AVMutableComposition {
        let made = AVMutableComposition()
        let time = { (s: Double) in CMTime(seconds: s, preferredTimescale: 48000) }
        for track in tracks {
            guard let into = made.addMutableTrack(withMediaType: track.mediaType, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw Problem("无法拼接片段", "Couldn’t join the parts") }
            into.preferredTransform = track.preferredTransform
            for (part, start) in zip(cuts.parts, cuts.starts) {
                // 声音常常比画面晚一点开始、早一点结束，空着的那截照样占着时间
                let there = CMTimeRange(start: time(part.from), end: time(part.to)).intersection(track.timeRange)
                guard there.duration > .zero else { continue }
                let at = time(start + (there.start.seconds - part.from) / part.speed)
                if at > into.timeRange.end { into.insertEmptyTimeRange(CMTimeRange(start: into.timeRange.end, end: at)) }
                try into.insertTimeRange(there, of: track, at: at)
                if part.speed != 1 { into.scaleTimeRange(CMTimeRange(start: at, duration: there.duration), toDuration: time(there.duration.seconds / part.speed)) }
            }
        }
        return made
    }
    /// 每路声音多大。`joined` 是用 `given` 这几条拼的，先后一样。
    func mixing(_ joined: AVAsset, _ given: [String]) -> AVAudioMix {
        let mix = AVMutableAudioMix()
        mix.inputParameters = zip(joined.tracks(withMediaType: .audio), given).map { track, kind in
            let one = AVMutableAudioMixInputParameters(track: track)
            one.setVolume(loud.of(kind), at: .zero)
            one.audioTimePitchAlgorithm = .spectral // 快放不变调
            return one
        }
        return mix
    }
    func export(to out: URL, chapters: [(at: Double, title: String)], _ step: @escaping (Double) -> Void) throws {
        let (reader, writer) = (try AVAssetReader(asset: asset), try AVAssetWriter(outputURL: out, fileType: .mp4))
        let end = CMTime(seconds: cuts.total, preferredTimescale: 600)
        // 从头读起：屏幕没动时，那一帧在更早的地方
        reader.timeRange = CMTimeRange(start: .zero, end: CMTime(seconds: cuts.parts.last!.to, preferredTimescale: 600))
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
        // 静音的不写进去
        let voices = voices.filter { loud.of($0.kind) > 0 }
        var sound: (AVAssetReader, AVAssetReaderOutput, AVAssetWriterInput)?
        if !voices.isEmpty {
            let joined = try cut(voices.map(\.track))
            let hear = try AVAssetReader(asset: joined)
            let mix = AVAssetReaderAudioMixOutput(audioTracks: joined.tracks(withMediaType: .audio), audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false])
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000])
            mix.audioTimePitchAlgorithm = .spectral
            mix.audioMix = mixing(joined, voices.map(\.kind))
            hear.add(mix)
            writer.add(input)
            guard hear.startReading() else { throw hear.error! }
            sound = (hear, mix, input)
        }
        // 摄像头另外读，照同一个时间取
        var faces: (AVAssetReader, AVAssetReaderTrackOutput)?
        if let faceAsset, let face, faceLook.show {
            let one = try AVAssetReader(asset: faceAsset)
            let from = AVAssetReaderTrackOutput(track: face, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
            from.alwaysCopiesSampleData = false
            one.add(from)
            guard one.startReading() else { throw one.error ?? Problem("无法读取摄像头轨道", "Couldn’t read the camera track") }
            faces = (one, from)
        }
        guard reader.startReading(), writer.startWriting() else { throw reader.error ?? writer.error ?? Problem("未能开始导出", "Couldn’t start the export") }
        writer.startSession(atSourceTime: .zero)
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
        var twin: CIImage?
        var nextTwin = faces?.1.copyNextSampleBuffer()
        let count = max(1, Int((cuts.total * fps).rounded()))
        for n in 0..<count {
            try autoreleasepool {
                let t = cuts.source(Double(n) / fps)
                while let buffer = next, held == nil || CMSampleBufferGetPresentationTimeStamp(buffer).seconds <= t + 0.001 {
                    if let pixels = CMSampleBufferGetImageBuffer(buffer) { held = CIImage(cvPixelBuffer: pixels) }
                    next = frames.copyNextSampleBuffer()
                }
                while let buffer = nextTwin, twin == nil || CMSampleBufferGetPresentationTimeStamp(buffer).seconds <= t + 0.001 {
                    if let pixels = CMSampleBufferGetImageBuffer(buffer) { twin = CIImage(cvPixelBuffer: pixels) }
                    nextTwin = faces?.1.copyNextSampleBuffer()
                }
                guard let held else { throw Problem("无法读取画面", "Couldn’t read the video") }
                while !picture.isReadyForMoreMediaData { if writer.status == .failed { throw writer.error! }; Thread.sleep(forTimeInterval: 0.002) }
                var made: CVPixelBuffer?
                CVPixelBufferPoolCreatePixelBuffer(nil, into.pixelBufferPool!, &made)
                guard let made else { throw Problem("内存不够", "Not enough memory") }
                context.render(dressed(held, t, face: twin), to: made, bounds: CGRect(origin: .zero, size: canvasSize), colorSpace: space)
                guard into.append(made, withPresentationTime: CMTime(seconds: Double(n) / fps, preferredTimescale: 6000)) else { throw writer.error ?? Problem("未能写入文件", "Couldn’t write the file") }
                step(Double(n) / Double(count))
            }
        }
        reader.cancelReading()
        faces?.0.cancelReading()
        picture.markAsFinished()
        group.wait()
        writer.endSession(atSourceTime: end)
        let done = DispatchSemaphore(value: 0)
        writer.finishWriting { done.signal() }
        done.wait()
        guard writer.status == .completed else { throw writer.error ?? Problem("未能写入文件", "Couldn’t write the file") }
        let kept = chapters.filter { cuts.has($0.at) }.map { (at: cuts.out($0.at), title: $0.title) }
        if !kept.isEmpty { try addChapters(out, kept) }
    }
}

/// 把摄像头合进看得见的那个文件，光标也画上；没合过的两份藏在旁边，剪辑台还用得着。直接拖走、复制、播放的就是合好的。
func join(_ url: URL) throws -> Made {
    guard needsFace(url) else { return Made(out: url) }
    try keepScreen(url)
    setpriority(PRIO_PROCESS, 0, 10) // 多半在后面做，让着用户正在用的
    let film = try Film(url, ["style": ["pad": 0.0, "radius": 0.0, "shadow": 0.0, "back": "none"], "cursor": 1.0, "smooth": 0.0, "ripple": false])
    // 一到四秒就断电的，摄像头那份可能还是空的
    guard film.face != nil else { markFace(url); return Made(out: url) }
    let file = temporary(beside: url, "mp4")
    try film.export(to: file, chapters: chapters(try readJSON(traceFile(url)))) { progress($0) }
    // 合的时候改了名、删了的，这份就不要了
    guard there(url) else { throw Problem("录像已被移走", "The recording was moved") }
    guard needsFace(url) else { return Made(out: url) } // 别处刚好先合好了
    if isOurs(url) { markOurs(file) }
    markFace(file)
    if let made = try? FileManager.default.attributesOfItem(atPath: url.path)[.creationDate] { try? FileManager.default.setAttributes([.creationDate: made], ofItemAtPath: file.path) }
    // 一下子换过去，中间断了也不会没有
    guard rename(file.path, url.path) == 0 else { throw Problem("无法替换原文件", "Couldn’t replace the original file") }
    return Made(out: url)
}
func chapters(_ d: [String: Any]) -> [(at: Double, title: String)] { (d["chapters"] as? [[Any]] ?? []).compactMap { one in (one.first as? Double).flatMap { t in (one.last as? String).map { (t, $0) } } } }
if CommandLine.arguments.dropFirst().first == "preview" {
    let preview = Preview(tell)
    listen(preview.hear)
    RunLoop.main.run()
}
filesTool([
    "open": { args in
        let url = URL(fileURLWithPath: args[0])
        try keepScreen(url) // 剪着的时候，看得见的那份可能正被换掉
        let trace = try readJSON(traceFile(url))
        let film = try Film(url, [:])
        let marks = chapters(trace)
        return ["seconds": film.length, "size": [film.size.width, film.size.height], "clicks": (trace["clicks"] as? [Any] ?? []).count, "keys": (trace["keys"] as? [Any] ?? []).count, "cursor": !(trace["drawn"] as? Bool ?? true),
                "zooms": autoZooms(trace["clicks"] as? [[Double]] ?? [], length: film.length).map(\.json), "chapters": marks.map { ["at": $0.at, "title": $0.title] as [String: Any] }, "edit": try readJSON(editFile(url)), "face": film.face != nil, "sounds": film.voices.map(\.kind)]
    },
    "save": { args in
        try given().write(to: editFile(URL(fileURLWithPath: args[0])), options: .atomic)
        return true
    },
    "strip": { args in try strip(URL(fileURLWithPath: args[0]), wide: 2400) },
    "proof": { args in try proof(URL(fileURLWithPath: args[0])) },
    // 自检：镜头、光标和剪切的算法
    "check": { _ in
        let zooms = autoZooms([[1, 0.2, 0.2, 0], [2, 0.3, 0.2, 0], [8, 0.9, 0.9, 0]], length: 12)
        let camera = Camera(zooms, cursor: Track([], smooth: 0), length: 12, follow: false)
        let most = camera.frames.map(\.scale).max()!
        let inside = camera.frames.allSatisfy { $0.x - 0.5 / $0.scale >= -0.0001 && $0.x + 0.5 / $0.scale <= 1.0001 && $0.y + 0.5 / $0.scale <= 1.0001 }
        let track = Track((0...100).map { [Double($0) / 60, $0 < 50 ? 0.2 : 0.8, 0.5] }, smooth: 0.06)
        let cuts = Cuts([["from": 1.0, "to": 3.0, "speed": 1.0], ["from": 5.0, "to": 9.0, "speed": 2.0]], length: 8)
        let busy = autoZooms([[1, 0.1, 0.1, 0], [2, 0.9, 0.9, 0]], length: 12)
        let still = stillParts(["moves": [[0.0, 0.5, 0.5], [1.0, 0.6, 0.5], [6.0, 0.6, 0.5], [6.1, 0.9, 0.5]], "keys": [[4.0, "⌘S"]]], loud: [Float](repeating: 0, count: 80), length: 8)
        return ["cuts": [cuts.total, cuts.source(1), cuts.source(2.5), cuts.source(99), cuts.out(4), cuts.out(7)], "whole": Cuts(nil, length: 8).total, "busy": busy.count, "idle": still,
                "zooms": zooms.map { [$0.from, $0.to] }, "most": most, "still": camera.at(0).scale, "end": camera.at(12).scale, "inside": inside, "mid": track.at(49.5 / 60)!.x]
    },
]) { files, input in
    let url = files[0]
    if input["join"] as? Bool == true { return [(url, .success(try join(url)))] }
    let film = try Film(url, input["edit"] as? [String: Any] ?? [:])
    let file = temporary(beside: url, "mp4")
    try film.export(to: file, chapters: chapters(try readJSON(traceFile(url)))) { progress($0) }
    let out = try keep(file, as: url.deletingLastPathComponent().appendingPathComponent(url.deletingPathExtension().lastPathComponent + say(" 成片", " edited") + ".mp4"))
    markOurs(out)
    return [(url, .success(Made(out: out)))]
}
