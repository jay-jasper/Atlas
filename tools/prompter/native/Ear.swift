// 听用户念稿：麦克风只在跟读或“出声才走”开着、又没暂停的时候开。识别用 shared/speech，全在本机。
import AVFoundation
import Speech

/// 这种语言的识别包在不在。只问，不下载。
enum Pack { case ready, download, none }
func pack(_ language: String) async -> Pack {
    if #available(macOS 26.0, *), SpeechTranscriber.isAvailable {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)) else { return .none }
        let id = locale.identifier(.bcp47)
        return await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == id } ? .ready : .download
    }
    return SFSpeechRecognizer(locale: Locale(identifier: language))?.supportsOnDeviceRecognition == true ? .ready : .none
}

final class Ear {
    enum State: Equatable { case starting, listening, loading(Double), missing(String), failed(String, denied: Bool) }
    private(set) var state = State.starting { didSet { if state != oldValue { changed(state) } } }
    private let changed: (State) -> Void
    /// 听到的一截，定没定下来。
    private let heard: (String, Bool) -> Void
    /// 多响，分贝。
    private let level: (Double) -> Void
    private var (mic, ears): (Mic?, Ears?)
    /// 识别还没准备好时先攒着，头几个字才不会丢。
    private var waiting: [AVAudioPCMBuffer]? = nil
    private let lock = NSLock()
    private var feeding: Ears?
    private var (turn, device, language, hints) = (0, "", "", [String]())
    private var watch: Timer?
    private var busy = false
    private var (began, lastSound, lastWords, spokenFor) = (Date(), Date(), Date(), 0.0)
    private var voice = Voice()
    var speaking: Bool { state == .listening && voice.speaking }
    /// 旧系统的识别一口气听太久会自己停，隔一阵换一个新的。
    private static let longest = if #available(macOS 26.0, *), SpeechTranscriber.isAvailable { Double.infinity } else { 50.0 }

    init(changed: @escaping (State) -> Void, heard: @escaping (String, Bool) -> Void, level: @escaping (Double) -> Void) { (self.changed, self.heard, self.level) = (changed, heard, level) }

    /// `words` 是要认字；只看出没出声就不用识别。`fetch` 是用户点了下载。
    func start(words: Bool, language: String, mic id: String, hints: [String], fetch: Bool = false) {
        stop()
        (state, device, self.language, self.hints, voice) = (.starting, id, language, hints, Voice())
        let mine = turn
        Task { @MainActor in
            if words {
                let have = await pack(language)
                guard mine == turn else { return }
                if have == .none { state = .failed(say("这台电脑的系统听不懂\(languageName(language))，换匀速念吧", "This Mac can’t recognize \(languageName(language)). Use steady scrolling instead"), denied: false); return }
                if have == .download, !fetch { state = .missing(languageName(language)); return }
            }
            needMic { [self] problem in
                guard mine == turn else { return }
                if let problem { state = .failed(problem.text, denied: true); return }
                do { try open() } catch { state = .failed(explain(error), denied: false); return }
                guard words else { state = .listening; return keepWatch(words: false) }
                lock.withLock { waiting = [] }
                Task { @MainActor in
                    do {
                        try await self.listen(mine)
                        guard mine == self.turn else { return }
                        self.state = .listening
                        self.keepWatch(words: true)
                    } catch { if mine == self.turn { self.stop(); self.state = .failed(explain(error), denied: false) } }
                }
            }
        }
    }
    func stop() {
        turn += 1
        watch?.invalidate()
        mic?.stop()
        ears?.cancel()
        lock.withLock { (feeding, waiting) = (nil, nil) }
        (mic, ears, watch) = (nil, nil, nil)
    }
    private func open() throws {
        mic?.stop()
        lastSound = Date()
        mic = try Mic(device.isEmpty ? nil : device) { [weak self] buffer, db, _ in
            guard let self else { return }
            let seconds = Double(buffer.frameLength) / buffer.format.sampleRate
            DispatchQueue.main.async {
                self.lastSound = Date()
                self.voice.hear(Double(db), seconds)
                if self.voice.speaking { self.spokenFor += seconds }
                self.level(Double(db))
            }
            // 下载语言包时不用攒太久
            let to: Ears? = self.lock.withLock { if self.waiting != nil { self.waiting!.append(buffer); if self.waiting!.count > 1000 { self.waiting!.removeFirst(500) } }; return self.feeding }
            to?.feed(buffer)
        }
        mic?.start()
    }
    /// 开一个识别，准备好了再把声音换过去，中间不断。
    @MainActor private func listen(_ mine: Int) async throws {
        let next = Ears(language, hints: hints) { [weak self] line, sure in
            guard let self, mine == self.turn, !line.text.isEmpty else { return }
            (self.lastWords, self.spokenFor) = (Date(), 0)
            self.heard(line.text, sure)
        }
        try await next.start { part in DispatchQueue.main.async { if mine == self.turn, self.state != .listening { self.state = .loading(part) } } }
        guard mine == turn else { return next.cancel() }
        let old = ears
        lock.withLock {
            waiting?.forEach { next.feed($0) }
            (waiting, feeding) = (nil, next)
        }
        (ears, began, lastWords, spokenFor) = (next, Date(), Date(), 0)
        old?.cancel()
    }
    /// 该换一个新的识别了：旧系统到了时限，或者一直有人说话却八秒没出字。
    static func stale(age: Double, spoken: Double) -> Bool { age > longest || spoken > 8 }
    private func keepWatch(words: Bool) {
        let mine = turn
        busy = false
        watch = .scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self, mine == self.turn else { return }
            // 耳机拔了，声音就断了，换一个麦克风接着听
            if Date().timeIntervalSince(self.lastSound) > 3 {
                do { try self.open() } catch { self.stop(); self.state = .failed(explain(error), denied: false); return }
            }
            guard words, !self.busy, Ear.stale(age: Date().timeIntervalSince(self.began), spoken: self.spokenFor) else { return }
            self.busy = true
            Task { @MainActor in
                do { try await self.listen(mine) } catch { if mine == self.turn { self.stop(); self.state = .failed(explain(error), denied: false) } }
                self.busy = false
            }
        }
    }
}
