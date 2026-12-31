// 听：把声音变成字，全在这台电脑上；还有麦克风、谁在出声、有多响。识别本身在 `tools/shared/speech/Listen.swift`。
import AppKit
import AVFoundation
import CoreAudio
import Speech

/// 正在用声音的应用。
func audibleApps() -> [[String: Any]] {
    var apps: [String: (name: String, playing: Bool, hearing: Bool)] = [:]
    for one in soundings() { if let app = owner(of: one), let id = app.bundleIdentifier { apps[id] = (app.localizedName ?? id, apps[id]?.playing ?? false || one.out, apps[id]?.hearing ?? false || one.into) } }
    return apps.map { ["id": $0.key, "name": $0.value.name, "playing": $0.value.playing, "hearing": $0.value.hearing] }.sorted { ($0["name"] as! String) < ($1["name"] as! String) }
}
/// 问系统要麦克风。问过的直接答。
func allowMic(_ job: Job) { AVCaptureDevice.requestAccess(for: .audio) { yes in DispatchQueue.main.async { job.finish(yes) } } }

func spokenLanguages(_ job: Job) { Task { @MainActor in job.finish(await hearable(job.language.hasPrefix("zh"))) } }
/// 这种语言的识别包在不在。只问，不下载。
enum Pack: String { case ready, download, none }
func pack(_ language: String) async -> Pack {
    if #available(macOS 26.0, *), SpeechTranscriber.isAvailable {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)) else { return .none }
        let id = locale.identifier(.bcp47)
        return await SpeechTranscriber.installedLocales.contains { $0.identifier(.bcp47) == id } ? .ready : .download
    }
    return SFSpeechRecognizer(locale: Locale(identifier: language))?.supportsOnDeviceRecognition == true ? .ready : .none
}
/// 没写语言就看 `text` 是哪种。`mic` 是麦克风许没许，`ask` 是还没问过。都只问，不弹窗。
func hearingReady(_ job: Job) {
    let given = job.data["language"] as? String ?? ""
    let id = given.isEmpty ? spoken(job.data["text"] as? String ?? "") : given
    let mic = AVCaptureDevice.authorizationStatus(for: .audio)
    Task { @MainActor in job.finish(["language": id, "name": languageName(id, job.language.hasPrefix("zh")), "pack": await pack(id).rawValue, "mic": mic == .authorized ? "yes" : mic == .notDetermined ? "ask" : "no"]) }
}
/// 下载识别包。
func fetchLanguage(_ job: Job) {
    let ears = Ears(job.data["language"] as? String ?? "") { _, _ in }
    let task = Task { @MainActor in
        do {
            try await ears.start { job.progress($0) }
            ears.cancel()
            job.finish()
        } catch { job.fail(codeOf(error)) }
    }
    job.onStop = { task.cancel(); ears.cancel() }
}

/// 太长的一句切开，字幕一条放得下。按字数分时间。空格留着，接起来还是原来那句。
func pieces(_ line: Line) -> [Line] {
    let text = line.text.trimmingCharacters(in: .whitespacesAndNewlines)
    // 一个汉字算两格
    let wide = { (s: String) in s.unicodeScalars.reduce(0) { $0 + ($1.value > 0x2E80 ? 2 : 1) } }
    guard wide(text) > 60 else { return [Line(from: line.from, to: line.to, text: text)] }
    var (parts, now): ([String], String) = ([], "")
    // 先在标点断，断不了再在词中间断
    text.enumerateSubstrings(in: text.startIndex..., options: .byWords) { _, _, whole, _ in
        let piece = String(text[whole])
        let ended = now.last.map { "，。！？；,.!?;、".contains($0) } ?? false || now.hasSuffix(" ") && now.dropLast().last.map { ",.!?;".contains($0) } ?? false
        if wide(now + piece) > 60 || ended && wide(now) > 24 { parts.append(now); now = "" }
        now += piece
    }
    if !now.isEmpty { parts.append(now) }
    let all = Double(max(1, parts.map(wide).reduce(0, +)))
    var at = line.from
    return parts.map { part in
        let to = at + (line.to - line.from) * Double(wide(part)) / all
        defer { at = to }
        return Line(from: at, to: to, text: part)
    }
}
/// 识别只知道“听到的第几秒”，中间断过、暂停过就和钟对不上。这里记着每一段从几点开始。
struct HeardClock {
    private var marks: [(heard: Double, at: Double)] = []
    private(set) var heard = 0.0
    /// 又听了一块，`at` 是它从几点开始。
    mutating func add(_ seconds: Double, at: Double) {
        if marks.isEmpty || abs(at - self.at(heard)) > 0.3 { marks.append((heard, at)) }
        heard += seconds
    }
    func at(_ second: Double) -> Double {
        guard let mark = marks.last(where: { $0.heard <= second + 0.01 }) ?? marks.first else { return 0 }
        return mark.at + second - mark.heard
    }
}

func listenTo(_ job: Job) throws {
    if job.data["path"] is String { return try hearFile(job) }
    // 旧系统的识别要等全部说完才给定下来的字
    if job.data["steady"] as? Bool == true, #unavailable(macOS 26.0) { throw Trouble("unsupported:macos 26") }
    try LiveListening.open(job)
}
/// 听完一个文件，一次给全部。没写语言就自己听出来。
private func hearFile(_ job: Job) throws {
    let (url, hints) = (URL(fileURLWithPath: try job.text("path")), job.data["words"] as? [String] ?? [])
    guard FileManager.default.fileExists(atPath: url.path) else { throw Trouble("gone:\(url.path)") }
    let task = Task.detached {
        do {
            var language = job.data["language"] as? String ?? ""
            if language.isEmpty { language = try await guessLanguage(url, among: readyLanguages()) }
            try Task.checkCancellation()
            let (lines, _) = try await hear(url, language, hints: hints) { job.progress($0) }
            guard !lines.isEmpty else { throw Trouble("failed:sound.silent") }
            let round = { (n: Double) in (n * 1000).rounded() / 1000 }
            let made: [String: Any] = ["language": language, "name": languageName(language, job.language.hasPrefix("zh")), "lines": lines.map { pieces($0).map { [round($0.from), round($0.to), $0.text] as [Any] } }]
            await MainActor.run { job.finish(made) }
        } catch { await MainActor.run { job.fail(codeOf(error)) } }
    }
    job.onStop = { task.cancel() }
}
/// 边听边给字：`part` 是还会变的，`line` 是定了的。
private final class LiveListening {
    private let job: Job
    private var ears: Ears!
    private var wall = HeardClock()
    private let line = DispatchQueue(label: "listen", qos: .userInitiated)
    private var (top, held): (Float, Bool) = (-160, false)
    private var silence: () -> Void = {}
    private var timer: Timer?
    static func open(_ job: Job) throws {
        let one = LiveListening(job)
        job.onStop = { one.close(); one.ears.cancel() }
        job.onTell = { said in
            switch said["do"] as? String {
            case "pause", "resume": one.hold(said["do"] as? String == "pause")
            case "finish": one.finish()
            default: break
            }
        }
        let from = try job.text("from")
        if from == "mic" { needMic { if let problem = $0 { job.fail(codeOf(problem)) } else { one.start(from) } } } else { one.start(from) }
    }
    private init(_ job: Job) {
        self.job = job
        ears = Ears(job.data["language"] as? String ?? "en-US", hints: Array((job.data["words"] as? [String] ?? []).prefix(100))) { [weak self] in self?.heard($0, $1) }
    }
    private func start(_ from: String) {
        guard !job.stopped else { return }
        Task { @MainActor in
            do {
                try await ears.start { [job] part in job.progress(part) }
                guard !job.stopped else { return ears.cancel() }
                if from == "mic" {
                    let mic = try Mic(job.data["mic"] as? String) { [weak self] buffer, _, at in self?.feed(buffer, at.seconds) }
                    DispatchQueue.global().async { mic.start() }
                    silence = mic.stop
                } else {
                    guard #available(macOS 14.2, *) else { throw Trouble("unsupported:macos 14.2") }
                    let ear = try Following(from == "system" ? nil : from) { [weak self] buffer, at in self?.feed(buffer, at) }
                    silence = ear.stop
                }
                job.say(["began": true])
                timer = .scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
                    guard let self else { return }
                    let level = line.sync { () -> Float? in defer { self.top = -160 }; return self.held ? nil : self.top }
                    if let level { job.say(["level": Double(max(-60, level))]) }
                }
            } catch { job.fail(codeOf(error)) }
        }
    }
    /// 声音线程上叫，要抄一份带走。`host` 是电脑的钟，换成几点。
    private func feed(_ buffer: AVAudioPCMBuffer, _ host: Double) {
        guard let mine = copied(buffer) else { return }
        let at = Date().timeIntervalSince1970 - (CMClockGetTime(CMClockGetHostTimeClock()).seconds - host)
        line.async { [self] in
            guard !held else { return }
            top = max(top, loudness(mine))
            wall.add(Double(mine.frameLength) / mine.format.sampleRate, at: at)
            ears.feed(mine)
        }
    }
    private func heard(_ one: Line, _ sure: Bool) {
        let text = one.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if !sure { return job.say(["part": text]) }
        let (from, to) = line.sync { (wall.at(one.from), wall.at(one.to)) }
        job.say(["line": ["from": from * 1000, "to": to * 1000, "text": text]])
    }
    private func hold(_ yes: Bool) {
        line.sync { held = yes }
        job.say(["paused": yes])
    }
    private func close() {
        timer?.invalidate()
        timer = nil
        silence()
        silence = {}
    }
    /// 不听了，最后半句也要定下来。
    private func finish() {
        job.onTell = nil
        close()
        Task { @MainActor in
            do { line.sync {}; try await ears.finish() } catch { return job.fail(codeOf(error)) }
            // 最后几句排在主线程上，让它们先说
            DispatchQueue.main.async { [job] in job.finish() }
        }
    }
}

// MARK: 有多响

/// 真峰值：ITU-R BS.1770 的四倍插值，抓得到两个采样之间冒出来的尖。
struct TruePeak {
    private static let a: [Float] = [0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875, 0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875, -0.026611328125, 0.014892578125, -0.00830078125]
    private static let b: [Float] = [-0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.16650390625, 0.465087890625, 0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375]
    private static let phases = [a, b, Array(b.reversed()), Array(a.reversed())]
    private var past = [Float](repeating: 0, count: 12)
    private var at = 0
    mutating func push(_ x: Float) -> Float {
        at = (at + 1) % 12
        past[at] = x
        var top = abs(x)
        for phase in TruePeak.phases { var sum: Float = 0; for n in 0..<12 { sum += phase[n] * past[(at + 12 - n) % 12] }; top = max(top, abs(sum)) }
        return top
    }
}
func decibels(_ x: Float) -> Double { x > 0 ? max(-90, Double(20 * log10(x))) : -90 }
/// 左右两声道的峰值和平均。
final class Meter {
    private let line = DispatchQueue(label: "levels")
    private var peaks = [TruePeak(), TruePeak()]
    private var (top, power, count): ([Float], [Float], Int) = ([0, 0], [0, 0], 0)
    func take(_ buffer: AVAudioPCMBuffer) { line.sync { add(buffer) } }
    private func add(_ buffer: AVAudioPCMBuffer) {
        let all = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
        guard let first = all.first, first.mNumberChannels > 0 else { return }
        let (wide, whole) = (Int(first.mNumberChannels), buffer.format.commonFormat == .pcmFormatInt16)
        guard whole || buffer.format.commonFormat == .pcmFormatFloat32 else { return }
        let frames = Int(first.mDataByteSize) / (whole ? 2 : 4) / wide
        for c in 0..<2 {
            let part = all.count > 1 ? all[min(c, all.count - 1)] : first
            guard let data = part.mData else { continue }
            let (step, start) = all.count > 1 ? (1, 0) : (wide, min(c, wide - 1))
            for n in 0..<frames {
                let x = whole ? Float(data.assumingMemoryBound(to: Int16.self)[n * step + start]) / 32768 : data.assumingMemoryBound(to: Float.self)[n * step + start]
                top[c] = max(top[c], peaks[c].push(x))
                power[c] += x * x
            }
        }
        count += frames
    }
    /// 上次问到现在；没有声音来是空的。
    func read() -> [String: Any]? {
        line.sync {
            defer { (top, power, count) = ([0, 0], [0, 0], 0) }
            return count > 0 ? ["peak": top.map(decibels), "rms": power.map { decibels(sqrt($0 / Float(count))) }] : nil
        }
    }
}
/// 一直说有多响，一秒二十次。只算响度，不留声音。
func measureSound(_ job: Job) throws {
    let (from, meter) = (try job.text("from"), Meter())
    var close: () -> Void = {}
    let timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in if let now = meter.read() { job.say(now) } }
    job.onStop = { timer.invalidate(); close() }
    let open = {
        guard !job.stopped else { return }
        do {
            if from == "mic" {
                let mic = try Mic(job.data["mic"] as? String) { buffer, _, _ in meter.take(buffer) }
                DispatchQueue.global().async { mic.start() }
                close = mic.stop
            } else {
                guard #available(macOS 14.2, *) else { throw Trouble("unsupported:macos 14.2") }
                close = try Following(from == "system" ? nil : from) { buffer, _ in meter.take(buffer) }.stop
            }
            job.say(["on": true])
        } catch { job.fail(codeOf(error)) }
    }
    if from == "mic" { needMic { if let problem = $0 { job.fail(codeOf(problem)) } else { open() } } } else { open() }
}
