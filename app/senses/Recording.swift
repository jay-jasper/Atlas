// 录音：几路各写各的原始声音，边录边进硬盘，停的时候再压成 M4A。断电、崩了，已经录的都在，见 `recoverSound`。
import AppKit
import AVFoundation

private let RATE = 48000.0
private let clock = { CMClockGetTime(CMClockGetHostTimeClock()).seconds }

/// 一条轨。除了 `stop`，都在 `line` 上叫。
final class Track {
    let name: String
    let channels: Int
    private let file: FileHandle
    private var converter: AVAudioConverter?
    private let format: AVAudioFormat
    private var frames = 0
    private var top: Float = 0
    var stop: () -> Void = {}
    var problem: ((Error) -> Void)?
    init(_ folder: URL, _ n: Int, _ name: String, channels: Int) throws {
        (self.name, self.channels) = (name, channels)
        let url = folder.appendingPathComponent("\(n).pcm")
        try Data().write(to: url)
        file = try FileHandle(forWritingTo: url)
        format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: RATE, channels: AVAudioChannelCount(channels), interleaved: true)!
    }
    /// `at` 是这一块该在录音里的第几秒。
    func put(_ buffer: AVAudioPCMBuffer, at: Double) {
        guard at >= -0.05 else { return }
        if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: format) }
        guard let converter, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * RATE / buffer.format.sampleRate) + 64) else { return }
        // 中间断过就补上空白，几条轨才对得齐
        let gap = Int(at * RATE) - frames
        if gap > 4800 { silence(gap) }
        var given = false
        converter.convert(to: out, error: nil) { _, status in
            status.pointee = given ? .noDataNow : .haveData
            defer { given = true }
            return given ? nil : buffer
        }
        guard out.frameLength > 0, let data = out.int16ChannelData?[0] else { return }
        let count = Int(out.frameLength) * channels
        for n in 0..<count { top = max(top, abs(Float(data[n])) / 32768) }
        write(Data(bytes: data, count: count * 2))
        frames += Int(out.frameLength)
    }
    private func write(_ data: Data) { do { try file.write(contentsOf: data) } catch { problem?(error); problem = nil } }
    private func silence(_ count: Int) {
        var left = count * channels * 2
        while left > 0 { let part = min(left, 1 << 20); write(Data(count: part)); left -= part }
        frames += count
    }
    func level() -> Double { defer { top = 0 }; return top > 0 ? max(-60, Double(20 * log10(top))) : -60 }
    func close(at end: Double) { let gap = Int(end * RATE) - frames; if gap > 0 { silence(gap) }; try? file.close() }
}

// MARK: 压成 M4A

/// 名字都在开始录时定好，找回时才写得出来。`run` 是哪个程序在录：编号会给别的程序重用，加上启动时间才认得准。
struct Raw: Codable { var names: [String], channels: [Int], split: Bool, title: String, mixed: String, pid: Int32, run: String }
private let naming = NSLock()
/// 这个程序正在录、正在压的。
private var busyFolders = Set<String>()
private func hold(_ folder: URL, _ yes: Bool) { _ = naming.withLock { yes ? busyFolders.insert(folder.lastPathComponent).inserted : busyFolders.remove(folder.lastPathComponent) != nil } }

private func unused(_ url: URL) -> URL {
    guard FileManager.default.fileExists(atPath: url.path) else { return url }
    let (folder, ext, base) = (url.deletingLastPathComponent(), url.pathExtension, url.deletingPathExtension().lastPathComponent)
    return (2...).lazy.map { folder.appendingPathComponent("\(base) \($0)" + (ext.isEmpty ? "" : ".\(ext)")) }.first { !FileManager.default.fileExists(atPath: $0.path) }!
}
/// 名字里不能有的换掉。
private func plainName(_ text: String) -> String {
    let made = text.components(separatedBy: CharacterSet(charactersIn: "/:").union(.controlCharacters)).joined(separator: "-").trimmingCharacters(in: CharacterSet(charactersIn: ". "))
    return made.isEmpty ? "Audio" : String(made.prefix(100))
}
private func aac(_ url: URL, _ frames: Int, _ step: (Double) -> Void, _ read: (Int, Int) -> [Float]) throws {
    let file = try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: RATE, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160_000], commonFormat: .pcmFormatFloat32, interleaved: true)
    var at = 0
    while at < frames {
        let count = min(48000, frames - at)
        try autoreleasepool {
            let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(count))!
            buffer.frameLength = AVAudioFrameCount(count)
            let samples = read(at, count)
            samples.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from: $0.baseAddress!, count: count * 2) }
            try file.write(from: buffer)
        }
        at += count
        step(Double(at) / Double(frames))
    }
}
/// 录好的一堆原始声音变成 `to` 里的文件。分轨时一条一个，外加合在一起的，放一个文件夹。
/// 先在看不见的临时文件夹里做完再改名：压到一半断了，留下的不是半个文件，下次从头压。
func finishSound(_ folder: URL, to place: URL, _ progress: @escaping (Double) -> Void = { _ in }) throws -> [String] {
    let info = try JSONDecoder().decode(Raw.self, from: Data(contentsOf: folder.appendingPathComponent("info.json")))
    let tracks = try info.names.indices.map { n in try Data(contentsOf: folder.appendingPathComponent("\(n).pcm"), options: .alwaysMapped) }
    let frames = zip(tracks, info.channels).map { $0.count / 2 / $1 }
    guard let most = frames.max(), most > 0 else { try? FileManager.default.removeItem(at: folder); return [] }
    let one = { (n: Int, from: Int, count: Int) -> [Float] in
        var out = [Float](repeating: 0, count: count * 2)
        let wide = info.channels[n]
        tracks[n].withUnsafeBytes { raw in
            let data = raw.bindMemory(to: Int16.self)
            for i in 0..<min(count, max(0, frames[n] - from)) { for c in 0..<2 { out[i * 2 + c] = Float(data[(from + i) * wide + min(c, wide - 1)]) / 32768 } }
        }
        return out
    }
    let mix = { (from: Int, count: Int) -> [Float] in
        var out = [Float](repeating: 0, count: count * 2)
        for n in tracks.indices { let part = one(n, from, count); for i in part.indices { out[i] += part[i] } }
        // 几条加起来太响就压圆，不破音
        return out.map { abs($0) > 0.9 ? ($0 > 0 ? 1 : -1) * (0.9 + 0.1 * tanh((abs($0) - 0.9) * 10)) : $0 }
    }
    let files = FileManager.default
    try files.createDirectory(at: place, withIntermediateDirectories: true)
    let draft = place.appendingPathComponent(".atlas-\(folder.lastPathComponent)")
    try? files.removeItem(at: draft)
    defer { try? files.removeItem(at: draft) }
    try files.createDirectory(at: draft, withIntermediateDirectories: true)
    let title = plainName(info.title)
    var made: [String]
    if info.split, tracks.count > 1 {
        let all = draft.appendingPathComponent(plainName(info.mixed) + ".m4a")
        let count = Double(tracks.count + 1)
        try aac(all, most, { progress($0 / count) }, mix)
        var names = [all.lastPathComponent]
        for n in tracks.indices {
            let file = unused(draft.appendingPathComponent(plainName(info.names[n]) + ".m4a"))
            try aac(file, most, { progress((Double(n + 1) + $0) / count) }) { one(n, $0, $1) }
            names.append(file.lastPathComponent)
        }
        made = try naming.withLock {
            let home = unused(place.appendingPathComponent(title))
            try files.moveItem(at: draft, to: home)
            return names.map { home.appendingPathComponent($0).path }
        }
    } else {
        let file = draft.appendingPathComponent("mixed.m4a")
        try aac(file, most, progress, mix)
        made = try naming.withLock {
            let home = unused(place.appendingPathComponent(title + ".m4a"))
            try files.moveItem(at: file, to: home)
            return [home.path]
        }
    }
    // 文件都放好了才删原始的
    try files.removeItem(at: folder)
    return made
}
/// 上次没录完的：程序没了，原始声音还在。正在录的不动。
func recoverSound(_ job: Job) throws -> Any {
    let (home, place) = (URL(fileURLWithPath: try job.text("home")), URL(fileURLWithPath: try job.text("folder")))
    let all = (try? FileManager.default.contentsOfDirectory(at: home, includingPropertiesForKeys: nil)) ?? []
    var (made, problem): ([String], Error?) = ([], nil)
    for folder in all where folder.lastPathComponent.hasPrefix("recording-") {
        guard let info = try? JSONDecoder().decode(Raw.self, from: Data(contentsOf: folder.appendingPathComponent("info.json"))) else { continue }
        if info.pid != getpid(), started(info.pid) == info.run { continue }
        guard naming.withLock({ busyFolders.insert(folder.lastPathComponent).inserted }) else { continue }
        defer { hold(folder, false) }
        do { made += try finishSound(folder, to: place) } catch { problem = error }
    }
    // 有一份压不成，别的照样给；一份都没有才说
    if made.isEmpty, let problem { throw problem }
    return made
}

// MARK: 录

final class Recorder {
    private let (job, folder, place): (Job, URL, URL)
    private let line = DispatchQueue(label: "record", qos: .userInitiated)
    private var tracks: [Track] = []
    private var (began, skipped, held): (Double, Double, Double?) = (0, 0, nil)
    private var timer: DispatchSourceTimer?
    private var (ticks, ended) = (0, false)

    static func open(_ job: Job) throws {
        let one = try Recorder(job)
        let sources = job.data["tracks"] as? [[String: String]] ?? []
        let go = {
            guard !job.stopped else { return }
            do { try one.start(sources) } catch { one.drop(); job.fail(codeOf(error)) }
        }
        if sources.contains(where: { $0["from"] == "mic" }) { needMic { if let problem = $0 { job.fail(codeOf(problem)) } else { go() } } } else { go() }
    }
    init(_ job: Job) throws {
        self.job = job
        folder = URL(fileURLWithPath: try job.text("home")).appendingPathComponent("recording-\(UUID().uuidString)")
        place = URL(fileURLWithPath: try job.text("folder"))
    }
    private func drop() {
        tracks.forEach { $0.stop() }
        try? FileManager.default.removeItem(at: folder)
        hold(folder, false)
    }
    /// 这个钟点在录音里是第几秒，暂停的不算。
    private func at(_ host: Double) -> Double? { held == nil ? host - began - skipped : nil }
    /// 声音线程上叫，抄一份带走。
    func feed(_ track: Track, _ buffer: AVAudioPCMBuffer, _ host: Double) {
        guard let mine = copied(buffer) else { return }
        line.async { [self] in if !ended, let at = self.at(host) { track.put(mine, at: at) } }
    }
    /// 建好文件夹和每一条轨。自检也从这里进，不开真的声音。
    func ready(_ sources: [[String: String]]) throws -> [Track] {
        hold(folder, true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for (n, one) in sources.enumerated() {
            let track = try Track(folder, n, one["name"] ?? "\(n + 1)", channels: one["from"] == "mic" ? 1 : 2)
            track.problem = { [weak self] error in DispatchQueue.main.async { self?.finish(because: codeOf(error)) } }
            tracks.append(track)
        }
        let info = Raw(names: tracks.map(\.name), channels: tracks.map(\.channels), split: job.data["split"] as? Bool ?? false, title: job.data["title"] as? String ?? "", mixed: job.data["mixed"] as? String ?? "", pid: getpid(), run: started(getpid()))
        try JSONEncoder().encode(info).write(to: folder.appendingPathComponent("info.json"), options: .atomic)
        began = clock()
        // 不要了、Atlas 退出：来不及压，原始声音留着，下次找回
        job.onStop = { [self] in
            tracks.forEach { $0.stop() }
            timer?.cancel()
            line.sync { ended = true }
            hold(folder, false)
        }
        job.onTell = { [weak self] said in
            switch said["do"] as? String {
            case "pause": self?.pause(true)
            case "resume": self?.pause(false)
            case "finish": self?.finish()
            default: break
            }
        }
        return tracks
    }
    private func start(_ sources: [[String: String]]) throws {
        for (track, one) in zip(try ready(sources), sources) {
            if one["from"] == "mic" {
                let mic = try Mic(one["id"]) { [weak self] buffer, _, time in self?.feed(track, buffer, time.seconds) }
                DispatchQueue.global().async { mic.start() }
                track.stop = mic.stop
            } else {
                guard #available(macOS 14.2, *) else { throw Trouble("unsupported:macos 14.2") }
                let ear = try Following(one["from"] == "system" ? nil : one["from"]) { [weak self] buffer, at in self?.feed(track, buffer, at) }
                track.stop = ear.stop
            }
        }
        // 在自己的线上看，硬盘一时卡住，程序也照样答得了 Atlas
        let timer = DispatchSource.makeTimerSource(queue: line)
        timer.schedule(deadline: .now() + 0.1, repeating: 0.1, leeway: .milliseconds(20))
        timer.setEventHandler { [weak self] in self?.look() }
        timer.resume()
        self.timer = timer
        job.say(["began": tracks.map(\.name)])
    }
    private func look() {
        guard !ended else { return }
        job.say(["levels": tracks.map { $0.level() }, "at": (held ?? clock()) - began - skipped])
        ticks += 1
        // 硬盘快满就先停下存好
        if ticks % 100 == 0, let free = try? URL(fileURLWithPath: folder.path).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage, free < 500_000_000 { DispatchQueue.main.async { [weak self] in self?.finish(because: "limit:disk") } }
    }
    private func pause(_ yes: Bool) {
        line.async { [self] in
            if yes, held == nil { held = clock() } else if !yes, let from = held { (skipped, held) = (skipped + clock() - from, nil) }
            job.say(["paused": held != nil])
        }
    }
    func finish(because: String = "") {
        guard timer != nil || !tracks.isEmpty, job.onTell != nil else { return }
        job.onTell = nil
        timer?.cancel()
        tracks.forEach { $0.stop() }
        job.say(["saving": true])
        line.async { [self] in
            let end = (held ?? clock()) - began - skipped
            ended = true
            tracks.forEach { $0.close(at: end) }
            var told = 0.0
            let made = Result { try finishSound(folder, to: place) { [job] at in if at - told > 0.01 || at == 1 { told = at; job.progress(at) } } }
            hold(folder, false)
            DispatchQueue.main.async { [job] in
                // 已经存好了，不要了也不删
                switch made {
                case .success(let files): job.finish(["files": files, "because": because])
                case .failure(let error): job.fail(codeOf(error))
                }
            }
        }
    }
}
