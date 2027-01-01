// 把声音变成字，全在这台电脑上。macOS 26 起用新的识别，之前的系统用旧的离线识别。
import AVFoundation
import Speech

struct Line { var from: Double, to: Double, text: String }

/// 系统会听的语言，编号比如 `zh-CN`，名字跟着界面的语言。
func hearable(_ zh: Bool = chinese) async -> [[String: String]] {
    let all: [Locale] = if #available(macOS 26.0, *), SpeechTranscriber.isAvailable { await SpeechTranscriber.supportedLocales } else { SFSpeechRecognizer.supportedLocales().filter { SFSpeechRecognizer(locale: $0)?.supportsOnDeviceRecognition == true } }
    return Set(all.map { $0.identifier(.bcp47) }).sorted().map { ["id": $0, "name": languageName($0, zh)] }
}
func languageName(_ id: String, _ zh: Bool = chinese) -> String { Locale(identifier: zh ? "zh-Hans" : "en").localizedString(forIdentifier: id) ?? id }
/// 已经装好、不用再下载的语言，每种只留一个地区。
func readyLanguages() async -> [String] {
    var all = ["zh-CN", "en-US"]
    if #available(macOS 26.0, *), SpeechTranscriber.isAvailable {
        for id in await SpeechTranscriber.installedLocales.map({ $0.identifier(.bcp47) }).sorted() where !all.contains(where: { $0.prefix(2) == id.prefix(2) }) { all.append(id) }
    }
    return all
}
/// 识别出来的汉字中间常多一个空格。
func tidy(_ text: String) -> String { text.replacingOccurrences(of: "(?<=[\\x{2E80}-\\x{FFEF}]) +(?=[\\x{2E80}-\\x{FFEF}])", with: "", options: .regularExpression) }
private final class Kept { var lines: [Line] = [] }

/// 一边喂声音一边出字。`heard` 在主线程上叫：定下来的一句，或者还会变的半句。
final class Ears {
    let language: String
    private let hints: [String]
    private let heard: (Line, _ sure: Bool) -> Void
    private var backend: Any?
    private var converter: AVAudioConverter?
    private(set) var format: AVAudioFormat?
    /// 0 到 1，越高越有把握。用来猜是哪种语言。
    private(set) var trust: [Double] = []

    init(_ language: String, hints: [String] = [], heard: @escaping (Line, Bool) -> Void) { (self.language, self.hints, self.heard) = (language, hints, heard) }
    private func tell(_ line: Line, _ sure: Bool) { DispatchQueue.main.async { self.heard(line, sure) } }

    @available(macOS 26.0, *)
    private struct New { let analyzer: SpeechAnalyzer, feed: AsyncStream<AnalyzerInput>.Continuation, reading: Task<Void, Error> }
    private struct Old { let request: SFSpeechAudioBufferRecognitionRequest, task: SFSpeechRecognitionTask, done: DispatchSemaphore }
    private var oldError: Error?

    /// 语言包没下载就先下载，`progress` 是 0 到 1。
    func start(_ progress: @escaping (Double) -> Void = { _ in }) async throws {
        if #available(macOS 26.0, *), SpeechTranscriber.isAvailable { return try await startNew(progress) }
        try await startOld()
    }
    @available(macOS 26.0, *)
    private func startNew(_ progress: @escaping (Double) -> Void) async throws {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)) else { throw Problem("系统不支持转写此语言", "macOS can’t transcribe this language", code: "unsupported:speech.language") }
        let words = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [.audioTimeRange, .transcriptionConfidence])
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [words]) {
            let watch = Task { while !Task.isCancelled { progress(request.progress.fractionCompleted); try await Task.sleep(for: .milliseconds(300)) } }
            defer { watch.cancel() }
            do { try await request.downloadAndInstall() } catch { throw Problem("语言包下载失败：\(error.localizedDescription)", "Couldn’t download the language: \(error.localizedDescription)", code: "failed:speech.download \(error.localizedDescription)") }
        }
        let analyzer = SpeechAnalyzer(modules: [words])
        if !hints.isEmpty {
            let context = AnalysisContext()
            context.contextualStrings = [.general: hints]
            try await analyzer.setContext(context)
        }
        format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [words])
        let (stream, feed) = AsyncStream.makeStream(of: AnalyzerInput.self)
        let reading = Task {
            for try await one in words.results {
                let text = tidy(String(one.text.characters))
                if one.isFinal { self.trust += one.text.runs.compactMap(\.transcriptionConfidence) }
                if one.isFinal || !text.isEmpty { self.tell(Line(from: one.range.start.seconds, to: one.range.end.seconds, text: text), one.isFinal) }
            }
        }
        try await analyzer.start(inputSequence: stream)
        backend = New(analyzer: analyzer, feed: feed, reading: reading)
    }
    private func startOld() async throws {
        let answer = await withCheckedContinuation { next in SFSpeechRecognizer.requestAuthorization { next.resume(returning: $0) } }
        guard answer == .authorized else { throw Problem("Atlas 没有语音识别权限。请在“系统设置 › 隐私与安全性 › 语音识别”中打开", "macOS isn’t letting Atlas recognize speech. Turn it on in System Settings › Privacy & Security › Speech Recognition", code: "system:speech") }
        guard let ear = SFSpeechRecognizer(locale: Locale(identifier: language)), ear.supportsOnDeviceRecognition else { throw Problem("当前系统不支持离线识别此语言", "This language can’t be recognized offline on this version of macOS", code: "unsupported:speech.language") }
        let (request, done) = (SFSpeechAudioBufferRecognitionRequest(), DispatchSemaphore(value: 0))
        // 声音不离开这台电脑
        (request.requiresOnDeviceRecognition, request.shouldReportPartialResults, request.addsPunctuation, request.contextualStrings) = (true, true, true, hints)
        format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)
        let task = ear.recognitionTask(with: request) { [weak self] result, error in
            guard let self else { return }
            if let result {
                let all = result.bestTranscription.segments
                self.trust = all.map { Double($0.confidence) }
                if result.isFinal {
                    // 旧的只在最后给一整段，按停顿切开
                    var group: [SFTranscriptionSegment] = []
                    let close = { if let a = group.first, let b = group.last { self.tell(Line(from: a.timestamp, to: b.timestamp + b.duration, text: ((result.bestTranscription.formattedString as NSString).substring(with: NSUnionRange(a.substringRange, b.substringRange)))), true) }; group = [] }
                    for one in all { if let last = group.last, one.timestamp - last.timestamp - last.duration > 0.6 { close() }; group.append(one) }
                    close()
                } else { self.tell(Line(from: all.first?.timestamp ?? 0, to: all.last.map { $0.timestamp + $0.duration } ?? 0, text: result.bestTranscription.formattedString), false) }
            }
            if let error { self.oldError = error }
            if error != nil || result?.isFinal == true { done.signal() }
        }
        backend = Old(request: request, task: task, done: done)
    }
    /// 声音是什么格式都行，这里转成识别要的。
    func feed(_ buffer: AVAudioPCMBuffer) {
        guard let format, let ready = convert(buffer, to: format) else { return }
        if #available(macOS 26.0, *), let new = backend as? New { new.feed.yield(AnalyzerInput(buffer: ready)) } else { (backend as? Old)?.request.append(ready) }
    }
    private func convert(_ buffer: AVAudioPCMBuffer, to: AVAudioFormat) -> AVAudioPCMBuffer? {
        if buffer.format == to { return buffer }
        if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: to); converter?.primeMethod = .none }
        guard let converter, let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * to.sampleRate / buffer.format.sampleRate) + 32) else { return nil }
        var given = false
        converter.convert(to: out, error: nil) { _, status in
            status.pointee = given ? .noDataNow : .haveData
            defer { given = true }
            return given ? nil : buffer
        }
        return out.frameLength > 0 ? out : nil
    }
    /// 说完了，把剩下的都定下来。
    func finish() async throws {
        if #available(macOS 26.0, *), let new = backend as? New {
            new.feed.finish()
            try await new.analyzer.finalizeAndFinishThroughEndOfInput()
            try await new.reading.value
        } else if let old = backend as? Old {
            old.request.endAudio()
            await withCheckedContinuation { next in DispatchQueue.global().async { _ = old.done.wait(timeout: .now() + 60); next.resume() } }
            // 没说话不算错
            if let error = oldError as NSError?, !(error.domain == "kAFAssistantErrorDomain" && error.code == 1110) { throw error }
        }
        backend = nil
    }
    func cancel() {
        if #available(macOS 26.0, *), let new = backend as? New {
            new.feed.finish()
            new.reading.cancel()
            Task { await new.analyzer.cancelAndFinishNow() }
        } else { (backend as? Old)?.task.cancel() }
        backend = nil
    }
}

/// 把一个声音或视频文件听完。`seconds` 是只听前面多久。
func hear(_ url: URL, _ language: String, hints: [String] = [], seconds: Double? = nil, _ step: @escaping (Double) -> Void = { _ in }) async throws -> (lines: [Line], trust: Double) {
    let asset = AVURLAsset(url: url)
    guard let tracks = try? await asset.loadTracks(withMediaType: .audio), let length = try? await asset.load(.duration).seconds else { throw Problem("无法打开此类文件。请先转换为 MP4、M4A、MP3 或 WAV", "Can’t open this kind of file. Convert it to MP4, M4A, MP3 or WAV first", code: "failed:sound.open") }
    guard !tracks.isEmpty else { throw Problem("文件中没有声音", "There’s no audio in the file", code: "failed:sound.none") }
    let whole = min(seconds ?? length, length)
    let kept = Kept()
    let ears = Ears(language, hints: hints) { line, sure in
        if sure, !line.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { kept.lines.append(line) }
        step(min(0.99, line.to / max(whole, 1)))
    }
    // 取消、读坏了也要把识别关掉；好好做完的已经关了
    defer { ears.cancel() }
    try await ears.start()
    let rate = ears.format?.sampleRate ?? 16000
    let reader = try AVAssetReader(asset: asset)
    if let seconds { reader.timeRange = CMTimeRange(start: .zero, duration: CMTime(seconds: seconds, preferredTimescale: 600)) }
    let output = AVAssetReaderAudioMixOutput(audioTracks: tracks, audioSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false])
    reader.add(output)
    guard reader.startReading() else { throw reader.error ?? Problem("无法读取文件中的声音", "Couldn’t read the audio", code: "failed:sound.open") }
    while let buffer = output.copyNextSampleBuffer() {
        try Task.checkCancellation()
        if let part = pcm(buffer) { ears.feed(part) }
        // 识别跟不上时别把整个文件都塞进内存
        let at = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
        while await MainActor.run(body: { (kept.lines.last?.to ?? 0) + 120 < at }) {
            let before = await MainActor.run { kept.lines.count }
            try await Task.sleep(for: .milliseconds(50))
            // 很长的安静不会出字，也得往下走
            if await MainActor.run(body: { kept.lines.count }) == before { break }
        }
    }
    if reader.status == .failed { throw reader.error! }
    try await ears.finish()
    let made = await MainActor.run { kept.lines.sorted { $0.from < $1.from } }
    let trust = ears.trust.isEmpty ? 0 : ears.trust.reduce(0, +) / Double(ears.trust.count)
    return (made, trust)
}
/// 听前三十秒，哪种语言最有把握就是哪种。
func guessLanguage(_ url: URL, among languages: [String]) async throws -> String {
    var best = (language: languages[0], score: -1.0)
    for one in languages {
        guard let (lines, trust) = try? await hear(url, one, seconds: 30) else { continue }
        let score = lines.isEmpty ? 0 : trust
        if score > best.score { best = (one, score) }
    }
    return best.language
}
