import AppKit
import AudioToolbox
import AVFoundation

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
/// 一条声音读出来，写成没压缩的临时文件。
func unpack(_ track: AVAssetTrack, _ asset: AVAsset, to file: URL, from: Double = 0, length: Double? = nil) throws {
    let reader = try AVAssetReader(asset: asset)
    if from > 0 || length != nil { reader.timeRange = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 48000), duration: length.map { CMTime(seconds: $0, preferredTimescale: 48000) } ?? .positiveInfinity) }
    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false]
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
    reader.add(output)
    let out = try AVAudioFile(forWriting: file, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: true)
    guard reader.startReading() else { throw reader.error ?? Problem("读不了这个文件", "Couldn’t read this file") }
    while let buffer = output.copyNextSampleBuffer() {
        let count = CMSampleBufferGetNumSamples(buffer)
        guard count > 0, let part = AVAudioPCMBuffer(pcmFormat: out.processingFormat, frameCapacity: AVAudioFrameCount(count)) else { continue }
        part.frameLength = AVAudioFrameCount(count)
        CMSampleBufferCopyPCMDataIntoAudioBufferList(buffer, at: 0, frameCount: Int32(count), into: part.mutableAudioBufferList)
        try out.write(from: part)
    }
    if reader.status == .failed { throw reader.error ?? Problem("读到一半断了", "Reading stopped halfway") }
}
/// 没人说话时慢慢关小，一开口马上打开。
struct Gate {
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
/// 用系统的人声分离去噪，在后台算，不出声。`amount` 是 0 到 100。
func clean(_ file: URL, to out: URL, settings: [String: Any], amount: Float, gate: Bool, _ step: (Double) -> Void) throws {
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
        guard try engine.renderOffline(4096, to: buffer) == .success else { throw Problem("去噪没做完", "Noise removal didn’t finish") }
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
let pressed: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000]
let plain: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 24, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
func make(_ url: URL, _ input: [String: Any], _ step: @escaping (Double) -> Void) throws -> Made {
    let asset = AVURLAsset(url: url)
    let (sounds, pictures, length) = try wait { (try await asset.loadTracks(withMediaType: .audio), try await asset.loadTracks(withMediaType: .video), try await asset.load(.duration)) }
    guard !sounds.isEmpty else { throw Problem("里面没有声音", "There’s no sound in it") }
    let (amount, gate) = (Float(input["amount"] as? Double ?? 100), input["gate"] as? Bool ?? false)
    let ext = url.pathExtension.lowercased()
    let wanted = { (ext: String) in url.deletingPathExtension().appendingPathExtension(ext).deletingLastPathComponent().appendingPathComponent(url.deletingPathExtension().lastPathComponent + say("（去噪）", " (clean)") + "." + ext) }
    var cleaned: [URL] = []
    for (n, track) in (pictures.isEmpty ? Array(sounds.prefix(1)) : sounds).enumerated() {
        let (raw, done) = (temporary(beside: url, "caf"), temporary(beside: url, ext == "wav" && pictures.isEmpty ? "wav" : "m4a"))
        try unpack(track, asset, to: raw)
        try clean(raw, to: done, settings: ext == "wav" && pictures.isEmpty ? plain : pressed, amount: amount, gate: gate) { step((Double(n) + $0) / Double(sounds.count) * 0.95) }
        try? FileManager.default.removeItem(at: raw)
        cleaned.append(done)
    }
    if pictures.isEmpty { return Made(out: try keep(cleaned[0], as: wanted(ext == "wav" ? "wav" : "m4a"))) }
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
    let type: AVFileType = ext == "mov" ? .mov : .mp4
    let out = temporary(beside: url, ext == "mov" ? "mov" : "mp4")
    guard let export = AVAssetExportSession(asset: whole, presetName: AVAssetExportPresetPassthrough) else { throw Problem("存不了视频", "Couldn’t save the video") }
    (export.outputURL, export.outputFileType) = (out, type)
    try wait { await export.export() }
    if let error = export.error { throw error }
    return Made(out: try keep(out, as: wanted(ext == "mov" ? "mov" : "mp4")))
}
/// 试听：一小段反复放，在原来的和去噪的之间切。
func listenBoth() -> Never {
    let engine = AVAudioEngine()
    let players = [AVAudioPlayerNode(), AVAudioPlayerNode()]
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-\(UUID().uuidString)")
    onLeave { try? FileManager.default.removeItem(at: folder) }
    listen({ d in
        if let which = d["which"] as? Int { for (n, p) in players.enumerated() { p.volume = n == which ? 1 : 0 } }
        guard let path = d["file"] as? String else { return }
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let asset = AVURLAsset(url: URL(fileURLWithPath: path))
                let (track, length) = try wait { (try await asset.loadTracks(withMediaType: .audio).first, try await asset.load(.duration).seconds) }
                guard let track else { throw Problem("里面没有声音", "There’s no sound in it") }
                let files = ["a.caf", "b.caf"].map(folder.appendingPathComponent)
                files.forEach { try? FileManager.default.removeItem(at: $0) }
                // 开头常常没人说话，从三分之一处取 12 秒
                try unpack(track, asset, to: files[0], from: length > 20 ? length / 3 : 0, length: 12)
                try clean(files[0], to: files[1], settings: plain, amount: Float(d["amount"] as? Double ?? 100), gate: d["gate"] as? Bool ?? false) { _ in }
                let buffers = try files.map { url -> AVAudioPCMBuffer in
                    let file = try AVAudioFile(forReading: url)
                    let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))!
                    try file.read(into: buffer)
                    return buffer
                }
                DispatchQueue.main.async {
                    engine.stop()
                    for (p, b) in zip(players, buffers) { engine.attach(p); engine.connect(p, to: engine.mainMixerNode, format: b.format) }
                    do { try engine.start() } catch { return tell(["problem": explain(error)]) }
                    let at = AVAudioTime(hostTime: mach_absolute_time() + AVAudioTime.hostTime(forSeconds: 0.1))
                    for (n, (p, b)) in zip(players, buffers).enumerated() { p.volume = n == 1 ? 1 : 0; p.scheduleBuffer(b, at: nil, options: .loops); p.play(at: at) }
                    tell(["ready": true])
                }
            } catch { tell(["problem": explain(error)]) }
        }
    }, end: { try? FileManager.default.removeItem(at: folder) })
    stay()
}
if CommandLine.arguments.dropFirst().first == "try" { listenBoth() }
filesTool { files, input in each(files, make, input) }
