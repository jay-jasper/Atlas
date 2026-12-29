import AVFoundation
import AppKit
import VideoToolbox

/// 等异步的做完。这些都不在主线程上。
func wait<T>(_ job: @escaping () async throws -> T) throws -> T {
    let done = DispatchSemaphore(value: 0)
    var result: Result<T, Error>!
    Task.detached {
        do { result = .success(try await job()) } catch { result = .failure(error) }
        done.signal()
    }
    done.wait()
    return try result.get()
}

struct Plan {
    var hevc = true
    /// 短边最多多少像素，0 是不缩。
    var height = 0
    /// 每像素每帧多少位。
    var level = 0.055
    /// 最多多少字节，0 是不限。
    var limit = 0.0
}

func shrink(_ url: URL, _ plan: Plan, to file: URL, _ step: @escaping (Double) -> Void) throws {
    let asset = AVURLAsset(url: url)
    let (tracks, sounds, duration) = try wait { (try await asset.loadTracks(withMediaType: .video), try await asset.loadTracks(withMediaType: .audio), try await asset.load(.duration).seconds) }
    guard let track = tracks.first, duration > 0 else { throw Problem("里面没有画面", "There’s no video in it") }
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
        guard most > 60_000 else { throw Problem("时长 \(Int(duration)) 秒，压不到这么小", "At \(Int(duration)) seconds long, it can’t get that small") }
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
    guard reader.startReading() else { throw reader.error ?? Problem("读不了这个视频", "Can’t read this video") }
    guard writer.startWriting() else { throw writer.error ?? Problem("视频没有写成", "Couldn’t write the video") }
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
    guard reader.status == .completed, writer.status == .writing else { throw reader.error ?? writer.error ?? Problem("中途停了", "It stopped partway") }
    try wait { await writer.finishWriting() }
    guard writer.status == .completed else { throw writer.error ?? Problem("视频没有写成", "Couldn’t write the video") }
}

filesTool { files, input in
    let job = input["job"] as? String ?? "shrink"
    let plan = Plan(hevc: input["hevc"] as? Bool ?? true, height: input["height"] as? Int ?? 0, level: input["level"] as? Double ?? 0.055, limit: (input["limit"] as? Double ?? 0) * 1_000_000)
    return each(files, { url, _, step in
        if job == "sound" {
            let asset = AVURLAsset(url: url)
            guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A), try wait({ try await !asset.loadTracks(withMediaType: .audio).isEmpty }) else { throw Problem("里面没有声音", "There’s no sound in it") }
            let file = temporary(beside: url, "m4a")
            (export.outputURL, export.outputFileType) = (file, .m4a)
            let timer = DispatchSource.makeTimerSource()
            timer.schedule(deadline: .now(), repeating: 0.2)
            timer.setEventHandler { step(Double(export.progress)) }
            timer.resume()
            defer { timer.cancel() }
            try wait { await export.export() }
            if let error = export.error { throw error }
            let place = try keep(file, as: url.deletingPathExtension().appendingPathExtension("m4a"))
            return Made(out: place, note: sizeText(size(place)))
        }
        let file = temporary(beside: url, "mp4")
        var (now, tries) = (plan, 0)
        try shrink(url, now, to: file, step)
        // 硬件编码器有时会超一点，按比例再来一次
        while plan.limit > 0, Double(size(file)) > plan.limit, tries < 2 {
            now.limit *= plan.limit / Double(size(file)) * 0.95
            tries += 1
            try FileManager.default.removeItem(at: file)
            try shrink(url, now, to: file, step)
        }
        if plan.limit > 0, Double(size(file)) > plan.limit { throw Problem("压不到这么小", "Can’t get it that small") }
        let (old, new) = (size(url), size(file))
        guard new < old || url.pathExtension.lowercased() != "mp4" else { return Made(note: say("已经够小，没有动", "Already small, left as it was")) }
        let base = url.deletingPathExtension().lastPathComponent + (url.pathExtension.lowercased() == "mp4" ? say(" 小", " small") : "")
        return Made(out: try keep(file, as: url.deletingLastPathComponent().appendingPathComponent("\(base).mp4")), note: new < old ? saved(old, new) : sizeText(new))
    }, input)
}
