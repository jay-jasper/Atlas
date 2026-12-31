// 去噪：用系统的人声分离，录音和视频都行，画面一点不动。算的部分另开一个自己做，见 `Apart.swift`；试听在这边放。
import AppKit
import AudioToolbox
import AVFoundation

enum Cleaning {
    /// 一条声音读出来，写成没压缩的临时文件。
    private static func unpack(_ track: AVAssetTrack, _ asset: AVAsset, to file: URL, from: Double = 0, length: Double? = nil) throws {
        let reader = try AVAssetReader(asset: asset)
        if from > 0 || length != nil { reader.timeRange = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 48000), duration: length.map { CMTime(seconds: $0, preferredTimescale: 48000) } ?? .positiveInfinity) }
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        reader.add(output)
        let out = try AVAudioFile(forWriting: file, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: true)
        guard reader.startReading() else { throw reader.error ?? Trouble("failed:unreadable") }
        while let buffer = output.copyNextSampleBuffer() {
            let count = CMSampleBufferGetNumSamples(buffer)
            guard count > 0, let part = AVAudioPCMBuffer(pcmFormat: out.processingFormat, frameCapacity: AVAudioFrameCount(count)) else { continue }
            part.frameLength = AVAudioFrameCount(count)
            CMSampleBufferCopyPCMDataIntoAudioBufferList(buffer, at: 0, frameCount: Int32(count), into: part.mutableAudioBufferList)
            try out.write(from: part)
        }
        if reader.status == .failed { throw reader.error ?? Trouble("failed:unreadable") }
    }
    /// 没人说话时慢慢关小，一开口马上打开。
    private struct Gate {
        var (gain, held): (Float, Int) = (1, 0)
        mutating func run(_ data: UnsafeMutablePointer<Float>, _ frames: Int) {
            var at = 0
            while at < frames {
                let count = min(480, frames - at)
                var sum: Float = 0
                for n in at * 2..<(at + count) * 2 { sum += data[n] * data[n] }
                let loud = sqrt(sum / Float(count * 2)) > 0.0056 // -45 分贝
                held = loud ? 30 : max(0, held - 1)
                let goal: Float = held > 0 ? 1 : 0.02
                let step = goal > gain ? (goal - gain) / Float(count) : max(-1 / 9600, (goal - gain) / Float(count))
                for n in at..<at + count { gain = min(1, max(0.02, gain + step)); data[n * 2] *= gain; data[n * 2 + 1] *= gain }
                at += count
            }
        }
    }
    /// 在后面算，不出声。`amount` 是 0 到 100。
    private static func isolate(_ file: URL, to out: URL, settings: [String: Any], amount: Float, gate: Bool, _ step: (Double) -> Void) throws {
        let source = try AVAudioFile(forReading: file, commonFormat: .pcmFormatFloat32, interleaved: false)
        let (engine, player) = (AVAudioEngine(), AVAudioPlayerNode())
        let effect = AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_AUSoundIsolation, componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
        engine.attach(player)
        engine.attach(effect)
        let format = source.processingFormat
        engine.connect(player, to: effect, format: format)
        engine.connect(effect, to: engine.mainMixerNode, format: format)
        AudioUnitSetParameter(effect.audioUnit, AudioUnitParameterID(kAUSoundIsolationParam_WetDryMixPercent), kAudioUnitScope_Global, 0, amount, 0)
        try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 4096)
        try engine.start()
        player.scheduleFile(source, at: nil)
        player.play()
        let late = Int(effect.auAudioUnit.latency * format.sampleRate)
        let result = try AVAudioFile(forWriting: out, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: true)
        let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 4096)!
        var (skip, left, door) = (late, Int(source.length), Gate())
        while left > 0 {
            guard try engine.renderOffline(4096, to: buffer) == .success else { throw Trouble("failed:unfinished") }
            let from = min(skip, Int(buffer.frameLength))
            skip -= from
            let count = min(Int(buffer.frameLength) - from, left)
            guard count > 0 else { continue }
            let part = AVAudioPCMBuffer(pcmFormat: result.processingFormat, frameCapacity: AVAudioFrameCount(count))!
            part.frameLength = AVAudioFrameCount(count)
            let data = part.floatChannelData![0]
            for c in 0..<2 { let one = buffer.floatChannelData![min(c, Int(buffer.format.channelCount) - 1)]; for n in 0..<count { data[n * 2 + c] = one[from + n] } }
            if gate { door.run(data, count) }
            try result.write(from: part)
            left -= count
            step(1 - Double(left) / Double(max(source.length, 1)))
        }
        engine.stop()
    }
    private static let pressed: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000]
    private static let plain: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 24, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
    private static func options(_ job: Job) -> (amount: Float, gate: Bool) { (Float(job.data["amount"] as? Double ?? 100), job.data["gate"] as? Bool ?? false) }

    static func clean(_ job: Job) throws -> Any? {
        let (url, place, step, (amount, gate)) = (try job.given("path"), try Place(job), job.steps(), options(job))
        let asset = AVURLAsset(url: url)
        let (sounds, pictures, length) = try wait { (try await asset.loadTracks(withMediaType: .audio), try await asset.loadTracks(withMediaType: .video), try await asset.load(.duration)) }
        guard !sounds.isEmpty else { throw Trouble("failed:noSound") }
        let ext = url.pathExtension.lowercased()
        let wav = ext == "wav" && pictures.isEmpty
        var cleaned: [URL] = []
        for (n, track) in (pictures.isEmpty ? Array(sounds.prefix(1)) : sounds).enumerated() {
            let (raw, done) = (try place.draft("caf"), try place.draft(wav ? "wav" : "m4a"))
            try unpack(track, asset, to: raw)
            try isolate(raw, to: done, settings: wav ? plain : pressed, amount: amount, gate: gate) { step((Double(n) + $0) / Double(pictures.isEmpty ? 1 : sounds.count) * 0.95) }
            try? FileManager.default.removeItem(at: raw)
            cleaned.append(done)
        }
        if pictures.isEmpty { return made(try place.keep(cleaned[0], wav ? "wav" : "m4a")) }
        // 画面一点不动，只换声音
        let whole = AVMutableComposition()
        let range = CMTimeRange(start: .zero, duration: length)
        for picture in pictures {
            guard let to = whole.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            try to.insertTimeRange(range, of: picture, at: .zero)
            to.preferredTransform = try wait { try await picture.load(.preferredTransform) }
        }
        for (old, file) in zip(sounds, cleaned) {
            let sound = AVURLAsset(url: file)
            let (track, long, begins) = try wait { (try await sound.loadTracks(withMediaType: .audio).first, try await sound.load(.duration), try await old.load(.timeRange).start) }
            guard let track, let to = whole.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            try to.insertTimeRange(CMTimeRange(start: .zero, duration: long), of: track, at: begins)
        }
        let end = ext == "mov" ? "mov" : "mp4"
        let out = try place.draft(end)
        guard let export = AVAssetExportSession(asset: whole, presetName: AVAssetExportPresetPassthrough) else { throw Trouble("failed:notWritten") }
        (export.outputURL, export.outputFileType) = (out, end == "mov" ? .mov : .mp4)
        try wait { await export.export() }
        if let error = export.error { throw error }
        return made(try place.keep(out, end))
    }
    /// 试听用的两段：原来的和去噪的。
    static func clip(_ job: Job) throws -> Any? {
        let (asset, (amount, gate)) = (AVURLAsset(url: try job.given("path")), options(job))
        let (track, length) = try wait { (try await asset.loadTracks(withMediaType: .audio).first, try await asset.load(.duration).seconds) }
        guard let track else { throw Trouble("failed:noSound") }
        let files = [try heldFile(job, "caf"), try heldFile(job, "caf")]
        // 开头常常没人说话，从三分之一处取 12 秒
        try unpack(track, asset, to: files[0], from: length > 20 ? length / 3 : 0, length: 12)
        try isolate(files[0], to: files[1], settings: plain, amount: amount, gate: gate) { _ in }
        return files.map(\.path)
    }
}

/// 试听：一小段反复放，在原来的和去噪的之间切，两边一直对得上。
final class Comparing {
    private static let line = OperationQueue()
    private let (engine, players) = (AVAudioEngine(), [AVAudioPlayerNode(), AVAudioPlayerNode()])

    /// 工具中途说 `{which}` 就换着听：0 是原来的，1 是去噪的。
    static func open(_ job: Job) {
        var (which, one): (Int, Comparing?) = (1, nil)
        job.onTell = { now in
            which = now["which"] as? Int ?? which
            one?.hear(which)
        }
        line.addOperation {
            do {
                let files = (try apart(job, "media.clip") as? [String] ?? []).map { URL(fileURLWithPath: $0) }
                defer { files.forEach { try? FileManager.default.removeItem(at: $0) } }
                let buffers = try files.map { url -> AVAudioPCMBuffer in
                    let file = try AVAudioFile(forReading: url)
                    guard file.length > 0, let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)) else { throw Trouble("failed:noSound") }
                    try file.read(into: buffer)
                    return buffer
                }
                DispatchQueue.main.async {
                    guard !job.stopped else { return }
                    let made = Comparing()
                    do { try made.play(buffers, which) } catch { return job.fail(codeOf(error)) }
                    one = made
                    job.onStop = { made.engine.stop(); one = nil }
                    job.say(["ready": true])
                }
            } catch { DispatchQueue.main.async { job.fail(codeOf(error)) } }
        }
    }
    private func play(_ buffers: [AVAudioPCMBuffer], _ which: Int) throws {
        for (player, buffer) in zip(players, buffers) { engine.attach(player); engine.connect(player, to: engine.mainMixerNode, format: buffer.format) }
        try engine.start()
        let at = AVAudioTime(hostTime: mach_absolute_time() + AVAudioTime.hostTime(forSeconds: 0.1))
        hear(which)
        for (player, buffer) in zip(players, buffers) { player.scheduleBuffer(buffer, at: nil, options: .loops); player.play(at: at) }
    }
    private func hear(_ which: Int) { for (n, player) in players.enumerated() { player.volume = n == which ? 1 : 0 } }
}
