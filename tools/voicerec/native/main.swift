import AppKit
import AVFoundation
import CoreAudio

let RATE = 48000.0
let clock = { CMClockGetTime(CMClockGetHostTimeClock()).seconds }
/// 一条轨。先原样写进硬盘，停的时候再压成 M4A；断电也留得下已经录的。
final class Track {
    let name: String
    let channels: Int
    private let file: FileHandle
    private let line: DispatchQueue
    private var converter: AVAudioConverter?
    private let format: AVAudioFormat
    private var frames = 0
    private var top: Float = 0
    var stop: () -> Void = {}
    init(_ folder: URL, _ n: Int, _ name: String, channels: Int, _ line: DispatchQueue) throws {
        (self.name, self.channels, self.line) = (name, channels, line)
        let url = folder.appendingPathComponent("\(n).pcm")
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else { throw Problem("硬盘写不进去", "Couldn’t write to the disk") }
        file = try FileHandle(forWritingTo: url)
        format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: RATE, channels: AVAudioChannelCount(channels), interleaved: true)!
    }
    /// `at` 是这一块该在录音里的第几秒。在 `line` 上叫。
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
        do { try file.write(contentsOf: Data(bytes: data, count: count * 2)) } catch { problem?(error) }
        frames += Int(out.frameLength)
    }
    var problem: ((Error) -> Void)?
    private func silence(_ count: Int) {
        var left = count * channels * 2
        while left > 0 { let part = min(left, 1 << 20); try? file.write(contentsOf: Data(count: part)); left -= part }
        frames += count
    }
    func level() -> Double { defer { top = 0 }; return top > 0 ? max(-60, Double(20 * log10(top))) : -60 }
    func close(at end: Double) { let gap = Int(end * RATE) - frames; if gap > 0 { silence(gap) }; try? file.close() }
}

// MARK: 压成 M4A

struct Saved: Codable { var names: [String]; var channels: [Int]; var split: Bool; var began: Date; var pid: Int32 }
let place = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Music/Atlas")
func aac(_ url: URL, _ frames: Int, _ read: (Int, Int) -> [Float]) throws {
    let file = try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: RATE, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160_000], commonFormat: .pcmFormatFloat32, interleaved: true)
    let format = file.processingFormat
    var at = 0
    while at < frames {
        let count = min(48000, frames - at)
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count))!
        buffer.frameLength = AVAudioFrameCount(count)
        let samples = read(at, count)
        samples.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from: $0.baseAddress!, count: count * 2) }
        try file.write(from: buffer)
        at += count
    }
}
/// 录好的一堆原始声音变成文件。分轨时一条一个，外加合在一起的。
func finish(_ folder: URL) throws -> [String] {
    let info = try JSONDecoder().decode(Saved.self, from: Data(contentsOf: folder.appendingPathComponent("info.json")))
    let tracks = try info.names.indices.map { n in try Data(contentsOf: folder.appendingPathComponent("\(n).pcm"), options: .alwaysMapped) }
    let frames = zip(tracks, info.channels).map { $0.count / 2 / $1 }
    guard let most = frames.max(), most > 0 else { try? FileManager.default.removeItem(at: folder); return [] }
    let day = DateFormatter()
    day.dateFormat = "yyyy-MM-dd HH.mm"
    let title = say("录音 ", "Recording ") + day.string(from: info.began)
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
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    var made: [String] = []
    if info.split, tracks.count > 1 {
        let home = fresh(place.appendingPathComponent(title))
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        let all = home.appendingPathComponent(say("合在一起.m4a", "Mixed.m4a"))
        try aac(all, most, mix)
        made.append(all.path)
        for n in tracks.indices {
            let file = fresh(home.appendingPathComponent(info.names[n].replacingOccurrences(of: "/", with: "-") + ".m4a"))
            try aac(file, most) { one(n, $0, $1) }
            made.append(file.path)
        }
    } else {
        let file = fresh(place.appendingPathComponent(title + ".m4a"))
        try aac(file, most, mix)
        made.append(file.path)
    }
    // 文件都写好了才删原始的
    try FileManager.default.removeItem(at: folder)
    return made
}
/// 上次没录完的：程序没了，原始声音还在。
func recover() -> [String] {
    let all = (try? FileManager.default.contentsOfDirectory(at: dataFolder, includingPropertiesForKeys: nil)) ?? []
    return all.filter { $0.lastPathComponent.hasPrefix("recording-") }.flatMap { folder -> [String] in
        guard let info = try? JSONDecoder().decode(Saved.self, from: Data(contentsOf: folder.appendingPathComponent("info.json"))), kill(info.pid, 0) != 0 else { return [] }
        return (try? finish(folder)) ?? []
    }
}

// MARK: 录

final class Recorder {
    let folder = dataFolder.appendingPathComponent("recording-\(UUID().uuidString)")
    let line = DispatchQueue(label: "record", qos: .userInitiated)
    private(set) var tracks: [Track] = []
    private var (began, skipped, held): (Double, Double, Double?) = (0, 0, nil)
    private var timer: Timer?
    private var again: [() -> Void] = []
    private var ended = false
    func at(_ host: Double) -> Double? { held == nil ? host - began - skipped : nil }
    private func feed(_ track: Track, _ buffer: AVAudioPCMBuffer, _ host: Double) {
        guard let mine = copied(buffer) else { return }
        line.async { [self] in if !ended, let at = at(host) { track.put(mine, at: at) } }
    }
    /// 听系统或一个应用。应用新开了出声的进程、换了耳机，都要重新接。
    @available(macOS 14.2, *)
    private func listen(_ track: Track, _ app: String?) throws {
        var tap: SoundTap?
        var now = Set<AudioObjectID>()
        let open = { [weak self] in
            tap?.stop()
            tap = nil
            if app != nil, now.isEmpty { return }
            tap = try SoundTap(only: app == nil ? nil : Array(now)) { [weak self] buffer, _, time in self?.feed(track, buffer, AVAudioTime.seconds(forHostTime: time.pointee.mHostTime)) }
        }
        let mine = { app == nil ? [] : Set(soundings().filter { owner(of: $0)?.bundleIdentifier == app }.map(\.object)) }
        now = mine()
        try open()
        again.append { try? open() }
        if app != nil { again.append { let next = mine(); if next != now { now = next; try? open() } } }
        track.stop = { tap?.stop(); tap = nil }
    }
    func start(_ sources: [[String: String]], split: Bool) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for (n, one) in sources.enumerated() {
            let track = try Track(folder, n, one["name"] ?? "\(n + 1)", channels: one["kind"] == "mic" ? 1 : 2, line)
            track.problem = { [weak self] error in DispatchQueue.main.async { self?.stop(because: error.localizedDescription) } }
            tracks.append(track)
        }
        try JSONEncoder().encode(Saved(names: tracks.map(\.name), channels: tracks.map(\.channels), split: split, began: Date(), pid: getpid())).write(to: folder.appendingPathComponent("info.json"))
        began = clock()
        for (track, one) in zip(tracks, sources) {
            if one["kind"] == "mic" {
                let mic = try Mic(one["id"]) { [weak self] buffer, _, time in self?.feed(track, buffer, time.seconds) }
                DispatchQueue.global().async { mic.start() }
                track.stop = mic.stop
            } else {
                guard #available(macOS 14.2, *) else { throw Problem("录电脑的声音要 macOS 14.2 或更新", "Recording system audio needs macOS 14.2 or later") }
                try listen(track, one["kind"] == "app" ? one["id"] : nil)
            }
        }
        let soon = { [weak self] in DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self?.again.forEach { $0() } } }
        Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).watch(soon)
        Property(audioSystem, kAudioHardwarePropertyProcessObjectList).watch { [weak self] in self?.again.enumerated().filter { $0.offset % 2 == 1 }.forEach { $0.element() } }
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            guard let self else { return }
            let (levels, at) = line.sync { (self.tracks.map { $0.level() }, (self.held ?? clock()) - self.began - self.skipped) }
            tell(["levels": levels, "at": at])
            // 硬盘快满就先停下存好
            if Int(at * 10) % 100 == 0, let free = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage, free < 500_000_000 { stop(because: say("硬盘快满了", "the disk is almost full")) }
        }
        tell(["began": true, "names": tracks.map(\.name)])
    }
    func pause() {
        let now = line.sync { () -> Bool in
            if let from = held { skipped += clock() - from; held = nil; return false }
            held = clock()
            return true
        }
        tell(["paused": now])
    }
    func stop(because: String = "") {
        guard !ended else { return }
        timer?.invalidate()
        tracks.forEach { $0.stop() }
        line.sync {
            let end = (held ?? clock()) - began - skipped
            ended = true
            tracks.forEach { $0.close(at: end) }
        }
        tell(["saving": true])
        DispatchQueue.global(qos: .userInitiated).async { [folder] in
            do { tell(["files": try finish(folder), "because": because]) } catch { tell(["problem": explain(error)]) }
            exit(0)
        }
    }
}
func test() throws -> Any {
    // 一条晚一秒、中间断两秒，看补得齐不齐，压出来多长
    let folder = dataFolder.appendingPathComponent("recording-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let line = DispatchQueue(label: "test")
    let tracks = [try Track(folder, 0, "A", channels: 2, line), try Track(folder, 1, "B", channels: 1, line)]
    let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    let block = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 4410)!
    block.frameLength = 4410
    for n in 0..<4410 { block.floatChannelData![0][n] = 0.5 * Float(sin(Double(n) * 2 * .pi * 440 / 44100)) }
    for n in 0..<50 { tracks[0].put(block, at: Double(n) / 10); if n >= 10, !(20..<40).contains(n) { tracks[1].put(block, at: Double(n) / 10) } }
    let levels = tracks.map { $0.level() }
    tracks.forEach { $0.close(at: 5) }
    let sizes = try [0, 1].map { try Data(contentsOf: folder.appendingPathComponent("\($0).pcm")).count / 2 / tracks[$0].channels }
    let quiet = try Data(contentsOf: folder.appendingPathComponent("1.pcm"))[(48000 * 5 / 2 * 2)..<(48000 * 3 * 2)].allSatisfy { $0 == 0 }
    try FileManager.default.removeItem(at: folder)
    return ["frames": sizes, "quiet": quiet, "levels": levels] as [String: Any]
}
if CommandLine.arguments.dropFirst().first == "record" {
    var recorder: Recorder?
    listen({ d in
        switch d["do"] as? String {
        case "start":
            let sources = d["sources"] as? [[String: String]] ?? []
            let go = {
                let one = Recorder()
                do { try one.start(sources, split: d["split"] as? Bool ?? false); recorder = one } catch { try? FileManager.default.removeItem(at: one.folder); tell(["problem": explain(error)]); exit(0) }
            }
            if sources.contains(where: { $0["kind"] == "mic" }) { needMic { problem in if let problem { tell(["problem": problem.text]); exit(0) }; go() } } else { go() }
        case "pause": recorder?.pause()
        case "stop": recorder?.stop()
        default: break
        }
    // Atlas 退出时来不及压，原始声音留着，下次打开再做
    }, end: { recorder?.tracks.forEach { $0.stop() } })
    stay()
}
once([
    "sources": { _ in
        var apps: [String: String] = [:]
        for one in soundings() { if let app = owner(of: one), let id = app.bundleIdentifier { apps[id] = app.localizedName ?? id } }
        return ["mics": Mic.list, "apps": apps.map { ["id": $0.key, "name": $0.value] }.sorted { $0["name"]! < $1["name"]! }]
    },
    "recover": { _ in recover() },
    "check": { _ in try test() },
    "play": { args in NSWorkspace.shared.open(URL(fileURLWithPath: args[0])) },
    "reveal": { args in NSWorkspace.shared.activateFileViewerSelecting(args.map { URL(fileURLWithPath: $0) }); return true },
])
