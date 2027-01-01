// 写视频文件：能暂停，分段写盘，断电也留下前半段。还有章节和合并声音。
import AVFoundation
import AppKit
import VideoToolbox

final class Movie {
    let url: URL
    private let writer: AVAssetWriter
    private let picture: AVAssetWriterInput
    private var sounds: [String: AVAssetWriterInput] = [:]
    /// 所有写入都在这条线上。
    let line = DispatchQueue(label: "movie")
    private var began: CMTime?
    private var (skipped, stopped): (CMTime, CMTime?) = (.zero, nil)
    private var last = CMTime.zero
    /// 两帧至少隔这么久。文件里按 1/600 秒记，落在同一格上就写坏（-16364）。
    static let least = CMTime(value: 1, timescale: 240)
    private var still: CMSampleBuffer?
    /// 上次从什么时候继续的。
    private var resumed = CMTime.zero
    /// 每路声音写到了哪，扣掉暂停以后。
    private var heard: [String: CMTime] = [:]
    private var failed = false
    /// 写不下去了，只说一次，在 `line` 上叫。已经写进盘的几段还能放。
    var broke: (Error) -> Void = { _ in }
    private(set) var chapters: [(at: Double, title: String)] = []
    var error: Error? { writer.error }

    /// `hevc` 压得更小，旧一点的播放器放不了；`quality` 是平常的几倍清楚。
    init(_ url: URL, size: CGSize, fps: Int, sounds names: [String], hevc: Bool = false, quality: Double = 1) throws {
        self.url = url
        writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        writer.movieFragmentInterval = CMTime(seconds: 4, preferredTimescale: 600)
        // 清楚又不太大：每个像素每秒约 0.09 位，文字边缘不糊
        let usual = Double(min(60_000_000, max(3_000_000, Int(size.width * size.height * Double(fps) * 0.09))))
        let bits = Int(usual * quality * (hevc ? 0.6 : 1))
        picture = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: hevc ? AVVideoCodecType.hevc : .h264, AVVideoWidthKey: Int(size.width), AVVideoHeightKey: Int(size.height),
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bits, AVVideoExpectedSourceFrameRateKey: fps, AVVideoMaxKeyFrameIntervalDurationKey: 2, AVVideoProfileLevelKey: hevc ? kVTProfileLevel_HEVC_Main_AutoLevel as String : AVVideoProfileLevelH264HighAutoLevel,
                                              // 一定要关：帧重排要记“先显示后解码”差多少，分段的 mp4 在第一段就定死了，后面隔得更久才来一帧（屏幕停住、电脑忙）就写不下去，报 -16341
                                              AVVideoAllowFrameReorderingKey: false],
        ])
        picture.expectsMediaDataInRealTime = true
        writer.add(picture)
        for name in names {
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: name == "mic" ? 1 : 2, AVEncoderBitRateKey: name == "mic" ? 96000 : 160_000])
            input.expectsMediaDataInRealTime = true
            writer.add(input)
            sounds[name] = input
        }
        guard writer.startWriting() else { throw writer.error ?? Problem("无法写入视频", "Couldn’t write the video") }
    }
    /// 视频里现在是第几秒。
    func now(_ host: CMTime = CMClockGetTime(CMClockGetHostTimeClock())) -> Double { line.sync { began.map { max(0, ((stopped ?? host) - $0 - skipped).seconds) } ?? 0 } }
    var paused: Bool { line.sync { stopped != nil } }
    func pause(_ yes: Bool, at host: CMTime = CMClockGetTime(CMClockGetHostTimeClock())) {
        line.sync {
            if yes, stopped == nil { stopped = host } else if !yes, let from = stopped {
                // 第一帧还没来就停过的，不用扣
                if began != nil { skipped = skipped + (host - from) }
                (stopped, resumed) = (nil, host)
            }
        }
    }
    func mark(_ title: String, at host: CMTime = CMClockGetTime(CMClockGetHostTimeClock())) {
        let at = now(host)
        chapters.append((at, title))
    }
    private func shifted(_ buffer: CMSampleBuffer, to: CMTime? = nil) -> CMSampleBuffer? {
        var info = CMSampleTimingInfo()
        guard CMSampleBufferGetSampleTimingInfo(buffer, at: 0, timingInfoOut: &info) == noErr else { return nil }
        info.presentationTimeStamp = to ?? info.presentationTimeStamp - skipped
        info.decodeTimeStamp = .invalid
        var made: CMSampleBuffer?
        CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: buffer, sampleTimingEntryCount: 1, sampleTimingArray: &info, sampleBufferOut: &made)
        return made
    }
    /// 看一眼写文件的还好不好。画面和声音都不来的时候，坏了也要知道。
    func check() { line.async { _ = self.fine() } }
    private func fine() -> Bool {
        if !failed, writer.status == .failed { failed = true; broke(writer.error ?? Problem("无法写入视频", "Couldn’t write the video")) }
        return !failed
    }
    private func put(_ buffer: CMSampleBuffer, _ input: AVAssetWriterInput) -> Bool { input.append(buffer) || (fine() && false) }
    /// 接着 `old` 录：屏幕不动时不会来新的一帧，先放上它最后那帧。
    func follow(_ old: Movie, at host: CMTime) {
        guard let frame = old.line.sync(execute: { old.still.flatMap { old.shifted($0, to: host) } }) else { return }
        video(frame)
    }
    /// 一帧画面。第一帧定下开头。
    func video(_ buffer: CMSampleBuffer) {
        line.sync {
            guard fine() else { return }
            let at = CMSampleBufferGetPresentationTimeStamp(buffer)
            guard at >= resumed, stopped == nil || at < stopped! else { return }
            if began == nil { began = at; writer.startSession(atSourceTime: at) }
            guard picture.isReadyForMoreMediaData, let next = shifted(buffer), CMSampleBufferGetPresentationTimeStamp(next) >= last + Movie.least else { return }
            last = CMSampleBufferGetPresentationTimeStamp(next)
            if put(next, picture) { still = next }
        }
    }
    func sound(_ name: String, _ buffer: CMSampleBuffer) {
        line.sync {
            guard fine(), let began, let input = sounds[name], input.isReadyForMoreMediaData else { return }
            // 横跨暂停的只要外面那截，不然继续以后会和它叠着，声音越来越晚
            guard let part = piece(buffer, from: max(began, resumed), to: stopped ?? .positiveInfinity), var next = shifted(part) else { return }
            // 声音在文件里是一块接一块的，中间空着、叠着的，系统都当没看见，后面就全偏了。自己对：差得多了才补静音、丢一块
            if let end = heard[name] {
                var short = (CMSampleBufferGetPresentationTimeStamp(next) - end).seconds
                if short < -Movie.loose { return }
                var at = end
                while short > Movie.loose, input.isReadyForMoreMediaData, let quiet = silence(like: next, seconds: min(short, 1), at: at), put(quiet, input) {
                    at = at + CMSampleBufferGetDuration(quiet)
                    heard[name] = at
                    short -= CMSampleBufferGetDuration(quiet).seconds
                }
                guard input.isReadyForMoreMediaData, let placed = shifted(next, to: at) else { return }
                next = placed
            }
            if put(next, input) { heard[name] = CMSampleBufferGetPresentationTimeStamp(next) + CMSampleBufferGetDuration(next) }
        }
    }
    /// 声音和画面差到多少才动手。
    private static let loose = 0.015
    private func silence(like buffer: CMSampleBuffer, seconds: Double, at: CMTime) -> CMSampleBuffer? {
        guard let kind = CMSampleBufferGetFormatDescription(buffer), let rate = CMAudioFormatDescriptionGetStreamBasicDescription(kind)?.pointee.mSampleRate else { return nil }
        let count = AVAudioFrameCount(seconds * rate)
        guard count > 0, let quiet = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(cmAudioFormatDescription: kind), frameCapacity: count) else { return nil }
        quiet.frameLength = count
        for one in UnsafeMutableAudioBufferListPointer(quiet.mutableAudioBufferList) { if let data = one.mData { memset(data, 0, Int(one.mDataByteSize)) } }
        var info = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: CMTimeScale(rate)), presentationTimeStamp: at, decodeTimeStamp: .invalid)
        var made: CMSampleBuffer?
        guard CMSampleBufferCreate(allocator: nil, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil, refcon: nil, formatDescription: kind, sampleCount: CMItemCount(count), sampleTimingEntryCount: 1, sampleTimingArray: &info, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &made) == noErr, let made,
              CMSampleBufferSetDataBufferFromAudioBufferList(made, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, bufferList: quiet.audioBufferList) == noErr else { return nil }
        return made
    }
    /// 一块声音里从哪到哪的那截。差两三毫秒是时钟在抖，不切；切不开的，后面会对回来。
    private func piece(_ buffer: CMSampleBuffer, from: CMTime, to: CMTime) -> CMSampleBuffer? {
        let (at, count) = (CMSampleBufferGetPresentationTimeStamp(buffer), CMSampleBufferGetNumSamples(buffer))
        let long = CMSampleBufferGetDuration(buffer).seconds
        guard count > 0, long > 0 else { return nil }
        let (early, late) = ((from - at).seconds, to.isNumeric ? (at.seconds + long - to.seconds) : 0)
        let (head, tail) = (early > 0.003 ? early : 0, late > 0.003 ? late : 0)
        if head == 0, tail == 0 { return buffer }
        let (first, end) = (Int((head / long * Double(count)).rounded(.up)), count - Int((tail / long * Double(count)).rounded(.up)))
        guard end > first else { return nil }
        var made: CMSampleBuffer?
        guard CMSampleBufferCopySampleBufferForRange(allocator: nil, sampleBuffer: buffer, sampleRange: CFRange(location: first, length: end - first), sampleBufferOut: &made) == noErr else { return end - first > count / 2 ? buffer : nil }
        return made
    }
    /// 收尾。画面后来没变化时，最后一帧一直留到结束。
    func finish(at host: CMTime = CMClockGetTime(CMClockGetHostTimeClock()), _ done: @escaping (Error?) -> Void) {
        line.async { [self] in
            guard began != nil else { writer.cancelWriting(); return done(Problem("未录到任何画面", "Nothing was recorded")) }
            guard fine(), writer.status == .writing else { return done(writer.error ?? Problem("无法写入视频", "Couldn’t write the video")) }
            let end = (stopped ?? host) - skipped
            // 最后一帧在结尾再写一次：只靠结束时间的话，有的播放器会少放停住的那段
            let final = end - CMTime(value: 1, timescale: 60)
            if final >= last + Movie.least, let still, let again = shifted(still, to: final) {
                for _ in 0..<50 where !picture.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.01) }
                if picture.isReadyForMoreMediaData { _ = put(again, picture) }
            }
            guard fine() else { return done(writer.error) }
            writer.endSession(atSourceTime: max(end, last))
            ([picture] + sounds.values).forEach { $0.markAsFinished() }
            writer.finishWriting { [self] in
                if writer.status == .completed, !chapters.isEmpty { do { try addChapters(url, chapters) } catch { return done(error) } }
                done(writer.status == .completed ? nil : writer.error)
            }
        }
    }
    func drop() { line.sync { writer.cancelWriting() } }
}

/// 把章节写进 MP4：在 `moov/udta` 里加一个 `chpl`，VLC、IINA、ffmpeg 都认。
func addChapters(_ url: URL, _ chapters: [(at: Double, title: String)]) throws {
    let file = try FileHandle(forUpdating: url)
    defer { try? file.close() }
    let end = try file.seekToEnd()
    var at: UInt64 = 0
    while at + 8 <= end {
        try file.seek(toOffset: at)
        guard let head = try file.read(upToCount: 16), head.count >= 8 else { break }
        let number = { (from: Int, count: Int) in head[from..<(from + count)].reduce(UInt64(0)) { $0 << 8 | UInt64($1) } }
        var size = number(0, 4)
        if size == 1, head.count == 16 { size = number(8, 8) } else if size == 0 { size = end - at }
        guard size >= 8 else { break }
        if String(decoding: head[4..<8], as: UTF8.self) == "moov" {
            // 只有排在最后才能直接加长，不然后面的位置全错了
            guard at + size == end, size < UInt64(UInt32.max) - 65536 else { return }
            let big = { (n: Int, count: Int) in Data((0..<count).reversed().map { UInt8(truncatingIfNeeded: n >> ($0 * 8)) }) }
            var body = Data([1, 0, 0, 0, 0, 0, 0, 0]) + big(min(chapters.count, 255), 1)
            for one in chapters.prefix(255) {
                let title = Data(String(one.title.prefix(60)).utf8.prefix(255))
                body += big(Int(one.at * 10_000_000), 8) + big(title.count, 1) + title
            }
            let chpl = big(body.count + 8, 4) + Data("chpl".utf8) + body
            let udta = big(chpl.count + 8, 4) + Data("udta".utf8) + chpl
            try file.seekToEnd()
            try file.write(contentsOf: udta)
            try file.seek(toOffset: at)
            try file.write(contentsOf: big(Int(size) + udta.count, 4))
            return
        }
        at += size
    }
}
/// 两条声音合成一条，画面原样搬。很多播放器只放第一条。
func mixSounds(_ url: URL, to out: URL) throws {
    let asset = AVURLAsset(url: url)
    let (reader, writer) = (try AVAssetReader(asset: asset), try AVAssetWriter(outputURL: out, fileType: .mp4))
    guard let track = asset.tracks(withMediaType: .video).first else { throw Problem("文件中没有画面", "There’s no video in the file") }
    let from = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
    let to = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: (track.formatDescriptions.first as! CMFormatDescription))
    let mix = AVAssetReaderAudioMixOutput(audioTracks: asset.tracks(withMediaType: .audio), audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false])
    let voice = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000])
    for output in [from, mix] as [AVAssetReaderOutput] { reader.add(output) }
    for input in [to, voice] { writer.add(input) }
    guard reader.startReading(), writer.startWriting() else { throw reader.error ?? writer.error ?? Problem("无法混合声音", "Couldn’t mix the audio") }
    writer.startSession(atSourceTime: .zero)
    try pump(reader, writer, [(from, to), (mix, voice)])
}
/// 把读到的一路一路写过去，直到都完。
func pump(_ reader: AVAssetReader, _ writer: AVAssetWriter, _ ways: [(AVAssetReaderOutput, AVAssetWriterInput)]) throws {
    let group = DispatchGroup()
    for (n, (from, to)) in ways.enumerated() {
        group.enter()
        var over = false
        to.requestMediaDataWhenReady(on: DispatchQueue(label: "way \(n)")) {
            while to.isReadyForMoreMediaData, !over {
                guard let buffer = from.copyNextSampleBuffer(), to.append(buffer) else { over = true; to.markAsFinished(); group.leave(); return }
            }
        }
    }
    group.wait()
    if reader.status == .failed { throw reader.error! }
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    if writer.status != .completed { throw writer.error ?? Problem("无法写入文件", "Couldn’t write the file") }
}
