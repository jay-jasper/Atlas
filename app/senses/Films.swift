// 视频：压小成 MP4、只留声音、剪一段变成动图。都另开一个自己做，见 `Apart.swift`。
import AVFoundation
import AppKit
import ImageIO
import UniformTypeIdentifiers
import VideoToolbox

enum Films {
    static func info(_ job: Job) throws -> Any? {
        let asset = AVURLAsset(url: try job.given("path"))
        let (pictures, sounds, length) = try wait { (try await asset.loadTracks(withMediaType: .video), try await asset.loadTracks(withMediaType: .audio), try await asset.load(.duration).seconds) }
        var found: [String: Any] = ["seconds": length.isFinite ? length : 0, "sound": !sounds.isEmpty]
        if let track = pictures.first {
            let (natural, turn) = try wait { (try await track.load(.naturalSize), try await track.load(.preferredTransform)) }
            let turned = natural.applying(turn)
            (found["width"], found["height"]) = (Double(abs(turned.width)), Double(abs(turned.height)))
        }
        return found
    }
    static func convert(_ job: Job) throws -> Any? {
        switch job.data["as"] as? String {
        case "gif": try Animation.make(job)
        case "m4a": try sound(job)
        case "mp4": try Shrinking.make(job)
        default: throw Trouble("failed:as")
        }
    }
    static func guess(_ job: Job) throws -> Any? { try Animation.guess(job) }

    private static func sound(_ job: Job) throws -> Any? {
        let (asset, place, step) = (AVURLAsset(url: try job.given("path")), try Place(job), job.steps())
        guard try wait({ try await !asset.loadTracks(withMediaType: .audio).isEmpty }), let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { throw Trouble("failed:noSound") }
        let file = try place.draft("m4a")
        (export.outputURL, export.outputFileType) = (file, .m4a)
        let timer = DispatchSource.makeTimerSource()
        timer.schedule(deadline: .now(), repeating: 0.2)
        timer.setEventHandler { step(Double(export.progress)) }
        timer.resume()
        defer { timer.cancel() }
        try wait { await export.export() }
        if let error = export.error { throw error }
        return made(try place.keep(file, "m4a"))
    }
}

/// 压小。
private enum Shrinking {
    struct Plan {
        var hevc = false
        /// 短边最多多少像素，0 是不缩。
        var height = 0
        /// 每像素每帧多少位。
        var level = 0.055
        /// 最多多少字节，0 是不限。
        var limit = 0.0
    }
    static func make(_ job: Job) throws -> Any? {
        let (url, place, step) = (try job.given("path"), try Place(job), job.steps())
        let plan = Plan(hevc: job.data["hevc"] as? Bool ?? false, height: job.data["height"] as? Int ?? 0, level: job.data["level"] as? Double ?? 0.055, limit: job.data["under"] as? Double ?? 0)
        let file = try place.draft("mp4")
        var (now, tries) = (plan, 0)
        try shrink(url, now, to: file, step)
        // 硬件编码器有时会超一点，按比例再来一次
        while plan.limit > 0, Double(bytes(file)) > plan.limit, tries < 2 {
            now.limit *= plan.limit / Double(bytes(file)) * 0.95
            tries += 1
            try FileManager.default.removeItem(at: file)
            try shrink(url, now, to: file, step)
        }
        if plan.limit > 0, Double(bytes(file)) > plan.limit { throw Trouble("failed:notSmallEnough") }
        let old = bytes(url)
        // 本来就是 MP4，又没变小，就不多放一份
        guard bytes(file) < old || url.pathExtension.lowercased() != "mp4" else { return nil }
        return made(try place.keep(file, "mp4"), ["old": old])
    }
    static func shrink(_ url: URL, _ plan: Plan, to file: URL, _ step: @escaping (Double) -> Void) throws {
        let asset = AVURLAsset(url: url)
        let (tracks, sounds, duration) = try wait { (try await asset.loadTracks(withMediaType: .video), try await asset.loadTracks(withMediaType: .audio), try await asset.load(.duration).seconds) }
        guard let track = tracks.first, duration > 0 else { throw Trouble("failed:noPicture") }
        let (natural, turn, rate, old, formats) = try wait { (try await track.load(.naturalSize), try await track.load(.preferredTransform), try await track.load(.nominalFrameRate), try await track.load(.estimatedDataRate), try await track.load(.formatDescriptions)) }
        let short = min(natural.width, natural.height)
        var scale = plan.height > 0 ? min(1, CGFloat(plan.height) / short) : 1
        let fps = Double(rate > 0 ? rate : 30)
        let sound = sounds.isEmpty ? 0.0 : 128_000
        var bits = natural.width * scale * natural.height * scale * fps * plan.level * (plan.hevc ? 1 : 1.6)
        if old > 0 { bits = min(bits, Double(old) * 0.9) }
        if plan.limit > 0 {
            // 留 4% 给封装和码率的起伏
            let most = plan.limit * 8 * 0.96 / duration - sound
            guard most > 60_000 else { throw Trouble("failed:tooLong \(Int(duration))") }
            bits = min(bits, most)
            // 每个像素分到的太少就糊，不如缩小
            let enough = 0.03 * (plan.hevc ? 1 : 1.6)
            let need = natural.width * scale * natural.height * scale * fps * enough
            if need > bits { scale *= max(0.2, (bits / need).squareRoot()) }
        }
        let even = { (n: CGFloat) in max(2, Int((n * scale / 2).rounded()) * 2) }
        let hdr = formats.contains { (CMFormatDescriptionGetExtension($0, extensionKey: kCMFormatDescriptionExtension_TransferFunction) as? String).map { [kCMFormatDescriptionTransferFunction_ITU_R_2100_HLG as String, kCMFormatDescriptionTransferFunction_SMPTE_ST_2084_PQ as String].contains($0) } ?? false }

        let reader = try AVAssetReader(asset: asset)
        let writer = try AVAssetWriter(url: file, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        // HDR 的留 10 位；H.264 装不下，读的时候转成普通的
        let deep = hdr && plan.hevc
        let picture = AVAssetReaderTrackOutput(track: track, outputSettings: deep ? [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange] : [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
        ])
        picture.alwaysCopiesSampleData = false
        reader.add(picture)
        var compression: [String: Any] = [AVVideoAverageBitRateKey: Int(bits), AVVideoExpectedSourceFrameRateKey: Int(fps.rounded()), AVVideoMaxKeyFrameIntervalDurationKey: 4]
        compression[AVVideoProfileLevelKey] = deep ? kVTProfileLevel_HEVC_Main10_AutoLevel as String : plan.hevc ? kVTProfileLevel_HEVC_Main_AutoLevel as String : AVVideoProfileLevelH264HighAutoLevel
        let into = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: plan.hevc ? AVVideoCodecType.hevc : .h264, AVVideoWidthKey: even(natural.width), AVVideoHeightKey: even(natural.height), AVVideoCompressionPropertiesKey: compression])
        into.transform = turn
        writer.add(into)
        var pairs: [(AVAssetReaderOutput, AVAssetWriterInput)] = [(picture, into)]
        if !sounds.isEmpty {
            let mix = AVAssetReaderAudioMixOutput(audioTracks: sounds, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM])
            reader.add(mix)
            let out = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVNumberOfChannelsKey: 2, AVSampleRateKey: 48000, AVEncoderBitRateKey: 128_000])
            writer.add(out)
            pairs.append((mix, out))
        }
        guard reader.startReading() else { throw reader.error ?? Trouble("failed:unreadable") }
        guard writer.startWriting() else { throw writer.error ?? Trouble("failed:notWritten") }
        writer.startSession(atSourceTime: .zero)
        let group = DispatchGroup()
        for (n, (output, input)) in pairs.enumerated() {
            group.enter()
            var finished = false
            input.requestMediaDataWhenReady(on: DispatchQueue(label: "track\(n)")) {
                while !finished, input.isReadyForMoreMediaData {
                    guard let sample = output.copyNextSampleBuffer(), input.append(sample) else {
                        finished = true
                        input.markAsFinished()
                        group.leave()
                        return
                    }
                    if n == 0 { step(CMSampleBufferGetPresentationTimeStamp(sample).seconds / duration) }
                }
            }
        }
        group.wait()
        guard reader.status == .completed, writer.status == .writing else { throw reader.error ?? writer.error ?? Trouble("failed:unreadable") }
        try wait { await writer.finishWriting() }
        guard writer.status == .completed else { throw writer.error ?? Trouble("failed:notWritten") }
    }
}

/// 变成动图。
private enum Animation {
    struct Plan {
        let asset: AVURLAsset, length: Double, size: CGSize
        var from: Double, to: Double, fps: Double, width: Int, speed: Double, crop: CGRect
        init(_ url: URL, _ d: [String: Any]) throws {
            let asset = AVURLAsset(url: url)
            self.asset = asset
            let (tracks, duration) = try wait { (try await asset.loadTracks(withMediaType: .video), try await asset.load(.duration).seconds) }
            guard let track = tracks.first, duration > 0 else { throw Trouble("failed:noPicture") }
            let (natural, turn) = try wait { (try await track.load(.naturalSize), try await track.load(.preferredTransform)) }
            let turned = natural.applying(turn)
            (length, size) = (duration, CGSize(width: abs(turned.width), height: abs(turned.height)))
            from = min(max(d["from"] as? Double ?? 0, 0), length)
            to = min(max(d["to"] as? Double ?? length, from + 0.1), length)
            (fps, speed) = (min(max(d["fps"] as? Double ?? 12, 1), 50), min(max(d["speed"] as? Double ?? 1, 0.25), 8))
            // 裁剪写占画面的比例
            let (c, whole) = (d["crop"] as? [String: Double], CGRect(x: 0, y: 0, width: 1, height: 1))
            crop = c.map { CGRect(x: $0["x"] ?? 0, y: $0["y"] ?? 0, width: $0["width"] ?? 1, height: $0["height"] ?? 1).intersection(whole) } ?? whole
            if crop.isNull || crop.width < 0.01 || crop.height < 0.01 { throw Trouble("failed:crop") }
            width = max(1, min(d["width"] as? Int ?? 640, Int(size.width * crop.width)))
        }
        /// GIF 的一格只能是百分之一秒的整数倍。
        var delay: Double { max(2, (100 / fps).rounded()) / 100 }
        var count: Int { max(1, Int(((to - from) / speed / delay).rounded())) }
        func times(_ all: [Int]) -> [CMTime] { all.map { CMTime(seconds: from + Double($0) * delay * speed, preferredTimescale: 6000) } }
    }
    static func frames(_ plan: Plan, _ which: [Int], _ use: (CGImage) throws -> Void) throws {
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
    static func write(_ plan: Plan, _ which: [Int], to out: URL, _ step: (Double) -> Void = { _ in }) throws {
        guard let gif = CGImageDestinationCreateWithURL(out as CFURL, UTType.gif.identifier as CFString, which.count, nil) else { throw Trouble("failed:notWritten") }
        CGImageDestinationSetProperties(gif, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
        var n = 0
        try frames(plan, which) { image in
            CGImageDestinationAddImage(gif, image, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: plan.delay, kCGImagePropertyGIFUnclampedDelayTime: plan.delay]] as CFDictionary)
            n += 1
            step(Double(n) / Double(which.count))
        }
        guard CGImageDestinationFinalize(gif) else { throw Trouble("failed:notWritten") }
    }
    /// 先做几小段连着的，按每格多大估整张。
    static func size(_ plan: Plan) throws -> Int {
        let runs = plan.count <= 12 ? [Array(0..<plan.count)] : [0.1, 0.5, 0.85].map { at in let s = Int(Double(plan.count) * at); return Array(s..<min(s + 4, plan.count)) }
        var (all, n) = (0, 0)
        for run in runs {
            let file = try Draft.new(in: FileManager.default.temporaryDirectory, "gif")
            defer { try? FileManager.default.removeItem(at: file) }
            try write(plan, run, to: file)
            (all, n) = (all + bytes(file), n + run.count)
        }
        return all / max(n, 1) * plan.count
    }
    static func guess(_ job: Job) throws -> Any? {
        let plan = try Plan(try job.given("path"), job.data)
        // 界面上只画 320 点宽，两倍就够清楚
        var first = plan
        first.width = min(plan.width, 640)
        var picture = ""
        try frames(first, [0]) { image in picture = "data:image/jpeg;base64," + (NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.9]) ?? Data()).base64EncodedString() }
        return ["bytes": try size(plan), "count": plan.count, "width": plan.width, "image": picture]
    }
    static func make(_ job: Job) throws -> Any? {
        let (url, place, step) = (try job.given("path"), try Place(job), job.steps())
        var (plan, most) = (try Plan(url, job.data), Int(job.data["under"] as? Double ?? 0))
        // 限了大小：先按估的缩一次，做出来还大就再缩，最多四次
        if most > 0 {
            let about = try size(plan)
            if about > most { plan.width = max(80, Int(Double(plan.width) * sqrt(Double(most) / Double(about)) * 0.97)) }
        }
        for turn in 0..<5 {
            let file = try place.draft("gif")
            try write(plan, Array(0..<plan.count), to: file, step)
            let now = bytes(file)
            if most == 0 || now <= most { return made(try place.keep(file, "gif"), ["width": plan.width]) }
            try? FileManager.default.removeItem(at: file)
            if turn == 4 || plan.width <= 80 { break }
            plan.width = max(80, Int(Double(plan.width) * sqrt(Double(most) / Double(now)) * 0.95))
        }
        throw Trouble("failed:gifTooBig")
    }
}
