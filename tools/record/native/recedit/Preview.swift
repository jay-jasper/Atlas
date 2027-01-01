import AVFoundation
import AppKit
import CoreImage

/// 播放时每一格都经过它，画成成片的样子。
private final class Painter: NSObject, AVVideoCompositing {
    final class Order: NSObject, AVVideoCompositionInstructionProtocol {
        let film: Film, timeRange: CMTimeRange, trackID: CMPersistentTrackID, faceID: CMPersistentTrackID?
        let (enablePostProcessing, containsTweening, passthroughTrackID) = (false, true, kCMPersistentTrackID_Invalid)
        var requiredSourceTrackIDs: [NSValue]? { ([trackID] + (faceID.map { [$0] } ?? [])).map { NSNumber(value: $0) } }
        init(_ film: Film, _ range: CMTimeRange, _ ids: [CMPersistentTrackID]) { (self.film, timeRange, trackID, faceID) = (film, range, ids[0], ids.dropFirst().first) }
    }
    let sourcePixelBufferAttributes: [String: any Sendable]? = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    let requiredPixelBufferAttributesForRenderContext: [String: any Sendable] = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    func renderContextChanged(_: AVVideoCompositionRenderContext) {}
    func startRequest(_ request: AVAsynchronousVideoCompositionRequest) {
        guard let order = request.videoCompositionInstruction as? Order, let frame = request.sourceFrame(byTrackID: order.trackID), let made = request.renderContext.newPixelBuffer() else { return request.finish(with: Problem("无法读取画面", "Couldn’t read the video")) }
        let film = order.film
        let size = request.renderContext.size
        let whole = film.dressed(CIImage(cvPixelBuffer: frame), film.cuts.source(request.compositionTime.seconds), face: order.faceID.flatMap(request.sourceFrame(byTrackID:)).map { CIImage(cvPixelBuffer: $0) })
        let small = whole.transformed(by: CGAffineTransform(scaleX: size.width / film.canvasSize.width, y: size.height / film.canvasSize.height))
        film.context.render(small, to: made, bounds: CGRect(origin: .zero, size: size), colorSpace: film.space)
        request.finish(withComposedVideoFrame: made)
    }
}

/// 一直开着的预览。停着时画一张清楚的；放的时候声音归系统放，画面跟着它走，来不及就少几张，声音不停。
final class Preview {
    private var film: Film?
    private let line = DispatchQueue(label: "preview", qos: .userInitiated)
    private var waiting = 0
    private var player: AVPlayer?
    private var output: AVPlayerItemVideoOutput?
    private var clock: DispatchSourceTimer?
    private var over: NSObjectProtocol?
    /// 送出去几张、对方收到了几张。最多压着两张。
    private var (sent, seen) = (0, 0)
    private var quiet = false
    private let speak: ([String: Any]) -> Void
    init(_ speak: @escaping ([String: Any]) -> Void) { self.speak = speak }

    /// 都在主线程上叫。
    func hear(_ message: [String: Any]) {
        if let n = message["seen"] as? Int { seen = max(seen, min(n, sent)); return }
        let at = message["at"] as? Double ?? 0
        if let quiet = message["quiet"] as? Bool { self.quiet = quiet; player?.isMuted = quiet }
        // 放着的时候调音量，不用从头来
        if let sound = message["sound"] {
            let item = player?.currentItem
            line.async { [self] in
                film?.loud = Loud(sound)
                if let film, let item { let mix = film.mixing(item.asset, film.voices.map(\.kind)); DispatchQueue.main.async { item.audioMix = mix } }
            }
        }
        guard message["file"] != nil || message["spot"] != nil else { return }
        if let spot = message["spot"] as? [Double], spot.count == 2 {
            line.async { [self] in if let film { speak(["spot": film.spot(spot[0], spot[1], at)]) } }
            return
        }
        stop()
        waiting += 1
        let mine = waiting
        let play = message["play"] as? Bool == true
        line.async { [self] in
            // 后面还有更新的，这张就不画了
            guard mine == waiting else { return }
            do {
                if message["same"] as? Bool != true || film == nil { film = try Film(URL(fileURLWithPath: message["file"] as? String ?? ""), message["edit"] as? [String: Any] ?? [:]) }
                let film = film!
                if play {
                    let item = try self.item(film)
                    return DispatchQueue.main.async { if mine == self.waiting { self.start(film, item, from: film.cuts.out(at)) } }
                }
                speak(["image": "data:image/jpeg;base64," + (try film.still(at, longest: 1440)).base64EncodedString(), "at": at, "layout": film.layout(at)])
            } catch { speak(["problem": explain(error)]) }
        }
    }
    private func item(_ film: Film) throws -> AVPlayerItem {
        let joined = try film.cut([film.track] + (film.face.map { [$0] } ?? []) + film.voices.map(\.track))
        let item = AVPlayerItem(asset: joined)
        item.audioTimePitchAlgorithm = .spectral
        item.audioMix = film.mixing(joined, film.voices.map(\.kind))
        let dress = AVMutableVideoComposition()
        let k = min(1, 1200 / max(film.canvasSize.width, film.canvasSize.height))
        (dress.renderSize, dress.frameDuration) = (CGSize(width: (film.canvasSize.width * k / 2).rounded() * 2, height: (film.canvasSize.height * k / 2).rounded() * 2), CMTime(value: 1, timescale: 30))
        (dress.colorPrimaries, dress.colorTransferFunction, dress.colorYCbCrMatrix) = (AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrix_ITU_R_709_2)
        dress.customVideoCompositorClass = Painter.self
        dress.instructions = [Painter.Order(film, CMTimeRange(start: .zero, duration: joined.duration), joined.tracks(withMediaType: .video).map(\.trackID))]
        item.videoComposition = dress
        return item
    }
    private func start(_ film: Film, _ item: AVPlayerItem, from: Double) {
        let output = AVPlayerItemVideoOutput(pixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        item.add(output)
        let player = AVPlayer(playerItem: item)
        player.isMuted = quiet
        (self.player, self.output, sent, seen) = (player, output, 0, 0)
        over = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            self?.stop()
            self?.speak(["over": true, "at": film.cuts.parts.last!.to])
        }
        player.seek(to: CMTime(seconds: min(from, max(0, film.cuts.total - 0.05)), preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            guard let self, self.player === player else { return }
            player.play()
        }
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: 1.0 / 30, leeway: .milliseconds(2))
        timer.setEventHandler { [weak self] in
            guard let self, self.player === player else { return }
            if item.status == .failed { stop(); return speak(["problem": item.error.map(explain) ?? say("无法播放", "Couldn’t play the video")]) }
            let now = output.itemTime(forHostTime: CACurrentMediaTime())
            guard sent - seen < 2, output.hasNewPixelBuffer(forItemTime: now) else { return }
            var shown = CMTime.zero
            guard let frame = output.copyPixelBuffer(forItemTime: now, itemTimeForDisplay: &shown) else { return }
            sent += 1
            let n = sent
            line.async { [self] in
                guard let data = film.context.jpegRepresentation(of: CIImage(cvPixelBuffer: frame), colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.72]) else { return }
                self.speak(["image": "data:image/jpeg;base64," + data.base64EncodedString(), "at": film.cuts.source(shown.seconds), "n": n])
            }
        }
        timer.resume()
        clock = timer
    }
    private func stop() {
        waiting += 1 // 还没开始放的也不放了
        clock?.cancel()
        player?.pause()
        over.map(NotificationCenter.default.removeObserver)
        (clock, player, output, over) = (nil, nil, nil, nil)
    }
}

/// 时间轴底下垫的那条：上面是每隔一段的画面，下面是声音的高低。顺便找出没动静的地方。
func strip(_ url: URL, wide: Int) throws -> [String: Any] {
    let asset = AVURLAsset(url: screenOnly(url))
    guard let track = asset.tracks(withMediaType: .video).first else { throw Problem("这个文件里没有画面", "There’s no video in this file") }
    let length = asset.duration.seconds
    let size = track.naturalSize.applying(track.preferredTransform)
    let tall = 84
    guard let c = CGContext(data: nil, width: wide, height: tall, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Problem("无法绘制画面", "Couldn’t draw the picture") }
    let maker = AVAssetImageGenerator(asset: asset)
    let loose = CMTime(seconds: max(0.5, length / 80), preferredTimescale: 600)
    (maker.appliesPreferredTrackTransform, maker.maximumSize, maker.requestedTimeToleranceBefore, maker.requestedTimeToleranceAfter) = (true, CGSize(width: 320, height: tall * 2), loose, loose)
    let step = min(max(CGFloat(tall) * abs(size.width / max(abs(size.height), 1)), 40), 220)
    var x = CGFloat(0)
    while x < CGFloat(wide) {
        if let image = try? maker.copyCGImage(at: CMTime(seconds: length * Double((x + step / 2) / CGFloat(wide)), preferredTimescale: 600), actualTime: nil) {
            let k = max(step / CGFloat(image.width), CGFloat(tall) / CGFloat(image.height))
            c.saveGState()
            c.clip(to: CGRect(x: x, y: 0, width: step, height: CGFloat(tall)))
            c.draw(image, in: CGRect(x: x + (step - CGFloat(image.width) * k) / 2, y: (CGFloat(tall) - CGFloat(image.height) * k) / 2, width: CGFloat(image.width) * k, height: CGFloat(image.height) * k))
            c.restoreGState()
        }
        x += step
    }
    let loud = try loudness(asset, length: length)
    if loud.contains(where: { $0 > 0 }) {
        c.setFillColor(CGColor(gray: 0, alpha: 0.42))
        c.fill(CGRect(x: 0, y: 0, width: wide, height: 34))
        c.setFillColor(CGColor(gray: 1, alpha: 0.92))
        for x in stride(from: 0, to: wide, by: 3) {
            let (a, b) = (x * loud.count / wide, max(x * loud.count / wide + 1, (x + 3) * loud.count / wide))
            // 轻的声音也看得出来
            let peak = CGFloat(sqrt(loud[a..<min(b, loud.count)].max() ?? 0))
            c.fill(CGRect(x: CGFloat(x), y: 17 - peak * 14, width: 2, height: max(1, peak * 28)))
        }
    }
    guard let image = c.makeImage(), let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else { throw Problem("无法绘制画面", "Couldn’t draw the picture") }
    return ["image": "data:image/jpeg;base64," + jpeg.base64EncodedString(), "still": stillParts(try readJSON(traceFile(url)), loud: loud, length: length)]
}
/// 每十分之一秒最响有多响，0 到 1。
private let beat = 0.1
func loudness(_ asset: AVAsset, length: Double) throws -> [Float] {
    var peaks = [Float](repeating: 0, count: max(1, Int((length / beat).rounded(.up))))
    let voices = asset.tracks(withMediaType: .audio)
    guard !voices.isEmpty else { return peaks }
    let reader = try AVAssetReader(asset: asset)
    let rate = 8000.0
    let mix = AVAssetReaderAudioMixOutput(audioTracks: voices, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false])
    reader.add(mix)
    guard reader.startReading() else { throw reader.error ?? Problem("无法读取声音", "Couldn’t read the audio") }
    while let buffer = mix.copyNextSampleBuffer() {
        guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
        let start = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
        var samples = [Float](repeating: 0, count: CMBlockBufferGetDataLength(block) / 4)
        CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: samples.count * 4, destination: &samples)
        for (n, one) in samples.enumerated() {
            let at = Int((start + Double(n) / rate) / beat)
            if peaks.indices.contains(at) { peaks[at] = max(peaks[at], min(abs(one), 1)) }
        }
    }
    return peaks
}
/// 没动鼠标、没点、没按键、也没有声音，连着一秒半以上的地方。两头各留一点，剪了不突兀。
func stillParts(_ trace: [String: Any], loud: [Float], length: Double) -> [[Double]] {
    guard let moves = trace["moves"] as? [[Double]], !moves.isEmpty else { return [] }
    var busy = loud.map { $0 > 0.02 }
    let mark = { (t: Double) in let n = Int(t / beat); if busy.indices.contains(n) { busy[n] = true } }
    for (a, b) in zip(moves, moves.dropFirst()) where a.count > 2 && b.count > 2 && abs(a[1] - b[1]) + abs(a[2] - b[2]) > 0.001 { mark(b[0]) }
    (trace["clicks"] as? [[Double]])?.forEach { if let t = $0.first { mark(t) } }
    (trace["keys"] as? [[Any]])?.forEach { if let t = $0.first as? Double { mark(t) } }
    var (out, from): ([[Double]], Int?) = ([], nil)
    for n in 0...busy.count {
        if n < busy.count, !busy[n] { from = from ?? n; continue }
        if let start = from, Double(n - start) * beat >= 1.5 { out.append([Double(start) * beat + 0.3, min(Double(n) * beat, length) - 0.3]) }
        from = nil
    }
    return out
}
