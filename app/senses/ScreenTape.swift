// 录像文件：在要去的文件夹里先写一份藏起来的，收好了才换成正式的名字；程序突然没了，下次从藏着的那份找回。不碰屏幕，自检也用它。
import AVFoundation
import AppKit

/// 找回时要知道的。`run` 是哪个程序在录：编号会给别的程序重用，加上启动时间才认得准。
struct FilmNote: Codable { var tool: String, title: String, split: Bool, pid: Int32, run: String }

private let filmPrefix = ".atlas-film-"
private let filming = NSLock()
/// 这个程序正在录、正在收的。
private var busyFilms = Set<String>()
private func busy(_ draft: URL, _ yes: Bool) -> Bool { filming.withLock { yes ? busyFilms.insert(draft.lastPathComponent).inserted : busyFilms.remove(draft.lastPathComponent) != nil } }

/// 画面多大：编码器要双数，长边最多 3840。
func filmSize(_ pixels: CGSize) -> CGSize {
    let shrink = min(1, 3840 / max(pixels.width, pixels.height, 1))
    return CGSize(width: max(2, (pixels.width * shrink / 2).rounded(.down) * 2), height: max(2, (pixels.height * shrink / 2).rounded(.down) * 2))
}
/// 名字里不能有的换掉。
func filmName(_ text: String) -> String {
    let made = text.components(separatedBy: CharacterSet(charactersIn: "/:").union(.controlCharacters)).joined(separator: "-").trimmingCharacters(in: CharacterSet(charactersIn: ". "))
    return made.isEmpty ? "Recording" : String(made.prefix(100))
}
/// 写文件的出了错，换成代号。
func filmCode(_ error: Error) -> String {
    let ns = error as NSError
    let all = [ns] + ((ns.userInfo[NSUnderlyingErrorKey] as? NSError).map { [$0] } ?? [])
    if all.contains(where: { $0.domain == AVFoundationErrorDomain && $0.code == AVError.diskFull.rawValue || $0.domain == NSPOSIXErrorDomain && $0.code == Int(ENOSPC) }) { return "limit:disk" }
    return ns.domain == AVFoundationErrorDomain ? "failed:said \(ns.localizedDescription)" : codeOf(error)
}
private func room(_ folder: URL) -> Int64? {
    try? URL(fileURLWithPath: folder.path).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage
}

final class FilmTape {
    let draft: URL
    private(set) var movie: Movie!
    private let place: URL
    /// 在 `folder` 里开一份。写不进去、盘快满了就抛。
    init(_ job: Job, size: CGSize, fps: Int, sounds: [String]) throws {
        place = URL(fileURLWithPath: try job.text("folder"))
        draft = place.appendingPathComponent(filmPrefix + UUID().uuidString)
        try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        if low { throw Trouble("limit:disk") }
        _ = busy(draft, true)
        do {
            try FileManager.default.createDirectory(at: draft, withIntermediateDirectories: false)
            let note = FilmNote(tool: job.tool, title: job.data["title"] as? String ?? "", split: job.data["split"] as? Bool ?? false, pid: getpid(), run: started(getpid()))
            try JSONEncoder().encode(note).write(to: draft.appendingPathComponent("info.json"), options: .atomic)
            let levels: [String: Double] = ["small": 0.5, "best": 2]
            let quality = levels[job.data["quality"] as? String ?? ""] ?? 1
            movie = try Movie(draft.appendingPathComponent("film.mp4"), size: size, fps: fps, sounds: sounds, hevc: job.data["codec"] as? String == "hevc", quality: quality)
        } catch {
            remove()
            throw error
        }
    }
    /// 盘快满了：还写得下的时候就停，文件才收得好。
    var low: Bool { room(place).map { $0 < 500_000_000 } ?? false }
    private func remove() {
        try? FileManager.default.removeItem(at: draft)
        _ = busy(draft, false)
    }
    /// 收好，换成正式的名字。`done` 在后面的线程上叫。
    func finish(at host: CMTime = CMClockGetTime(CMClockGetHostTimeClock()), _ done: @escaping (Result<[String: Any], Error>) -> Void) {
        movie.finish(at: host) { [self] error in
            DispatchQueue.global(qos: .userInitiated).async { [self] in
                defer { _ = busy(draft, false) }
                done(Result {
                    // 写坏了的，前面几段多半还放得出来
                    if let made = try keepFilm(draft, in: place) { return made }
                    throw Trouble(error.map(filmCode).flatMap { $0 == "limit:disk" ? $0 : nil } ?? "failed:film.empty")
                })
            }
        }
    }
    /// 不要了。
    func drop() { movie.drop(); remove() }
    /// Atlas 要退出，来不及收拾：把文件写完整，名字下次找回时再换。最多等两秒。
    func leave() {
        let over = DispatchSemaphore(value: 0)
        movie.finish { _ in over.signal() }
        _ = over.wait(timeout: .now() + 2)
        _ = busy(draft, false)
    }
}

/// 藏着的那份变成正式的文件。一点都放不出来就清掉，返回空的。
private func keepFilm(_ draft: URL, in place: URL) throws -> [String: Any]? {
    let files = FileManager.default
    let (note, film) = (try JSONDecoder().decode(FilmNote.self, from: Data(contentsOf: draft.appendingPathComponent("info.json"))), draft.appendingPathComponent("film.mp4"))
    // 这个文件夹工具也能写：换成替身的不跟过去
    let real = (try? files.attributesOfItem(atPath: film.path))?[.type] as? FileAttributeType == .typeRegular
    guard real, let track = AVURLAsset(url: film).tracks(withMediaType: .video).first, track.timeRange.duration.seconds > 0 else {
        try? files.removeItem(at: draft)
        return nil
    }
    var made = film
    // 很多播放器只放第一条声音，所以合成一条。合不成、盘不够，就两条都留着，录像要紧
    if !note.split, AVURLAsset(url: film).tracks(withMediaType: .audio).count > 1, room(place).map({ $0 > Int64(bytes(film)) + 100_000_000 }) ?? true {
        let mixed = draft.appendingPathComponent("mixed.mp4")
        try? files.removeItem(at: mixed)
        if (try? mixSounds(film, to: mixed)) != nil { made = mixed }
    }
    let shape = track.naturalSize
    let seconds = AVURLAsset(url: made).duration.seconds
    let home = try settled(made, place, filmName(note.title), "mp4")
    try? files.removeItem(at: draft)
    return ["path": home.path, "size": bytes(home), "seconds": seconds.isFinite ? seconds : 0, "width": Int(shape.width), "height": Int(shape.height)]
}
/// 放到 `place` 里，有同名的加 2、3，绝不盖掉。
private func settled(_ file: URL, _ place: URL, _ name: String, _ end: String) throws -> URL {
    for n in 1... {
        let to = place.appendingPathComponent(name + (n > 1 ? " \(n)" : "") + ".\(end)")
        if renamex_np(file.path, to.path, UInt32(RENAME_EXCL)) == 0 { return to }
        if errno == EEXIST { continue }
        // U 盘和网络盘不认“不许盖掉”，先看一眼再改
        guard errno == ENOTSUP || errno == EINVAL else { throw Trouble("failed:notWritten") }
        var about = stat()
        if lstat(to.path, &about) == 0 { continue }
        guard rename(file.path, to.path) == 0 else { throw Trouble("failed:notWritten") }
        return to
    }
    fatalError()
}
/// 上次没录完的存好。正在录的、别的工具的不动。
func recoverFilms(_ job: Job) throws -> Any? {
    let place = URL(fileURLWithPath: try job.text("folder"))
    var (made, problem): ([[String: Any]], Error?) = ([], nil)
    for draft in (try? FileManager.default.contentsOfDirectory(at: place, includingPropertiesForKeys: nil)) ?? [] where draft.lastPathComponent.hasPrefix(filmPrefix) {
        guard let note = try? JSONDecoder().decode(FilmNote.self, from: Data(contentsOf: draft.appendingPathComponent("info.json"))), note.tool == job.tool else { continue }
        if note.pid != getpid(), started(note.pid) == note.run { continue }
        guard busy(draft, true) else { continue }
        defer { _ = busy(draft, false) }
        do { if let one = try keepFilm(draft, in: place) { made.append(one) } } catch { problem = error }
    }
    // 有一份收不成，别的照样给；一份都没有才说
    if made.isEmpty, let problem { throw problem }
    return made
}

/// 声音换成一种样子再写：中途换了耳机、麦克风，来的声音会变样，写文件的不收两种。
final class EvenSound {
    private let format: AVAudioFormat
    private var converter: AVAudioConverter?
    /// 收进去还没给出来的，秒。下一块的开头是它，时间要往前算。
    private var owed = 0.0
    init(channels: Int) { format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 48000, channels: AVAudioChannelCount(channels), interleaved: true)! }
    /// `at` 是系统的钟第几秒。
    func turn(_ buffer: AVAudioPCMBuffer, at: Double) -> CMSampleBuffer? {
        if converter?.inputFormat != buffer.format { (converter, owed) = (AVAudioConverter(from: buffer.format, to: format), 0) }
        let from = at - owed
        owed += Double(buffer.frameLength) / buffer.format.sampleRate
        let room = AVAudioFrameCount(Double(buffer.frameLength) * 48000 / buffer.format.sampleRate) + 64
        guard let converter, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: room) else { return nil }
        var given = false
        converter.convert(to: out, error: nil) { _, status in
            status.pointee = given ? .noDataNow : .haveData
            defer { given = true }
            return given ? nil : buffer
        }
        owed -= Double(out.frameLength) / 48000
        guard out.frameLength > 0, let data = out.int16ChannelData?[0] else { return nil }
        let bytes = Int(out.frameLength) * Int(format.streamDescription.pointee.mBytesPerFrame)
        var (block, made): (CMBlockBuffer?, CMSampleBuffer?)
        guard CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: bytes, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: bytes, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block) == noErr, let block,
              CMBlockBufferReplaceDataBytes(with: data, blockBuffer: block, offsetIntoDestination: 0, dataLength: bytes) == noErr else { return nil }
        CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block, formatDescription: format.formatDescription, sampleCount: CMItemCount(out.frameLength), presentationTimeStamp: CMTime(seconds: from, preferredTimescale: 48000), packetDescriptions: nil, sampleBufferOut: &made)
        return made
    }
}
