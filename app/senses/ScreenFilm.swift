// 录屏。画面和电脑的声音由系统的 ScreenCaptureKit 给，麦克风、单个应用的声音自己听；边录边写，见 ScreenTape.swift。
// 每个工具自己一个 `atlas-senses`（`works.rs` 的 `APART`），别的活崩了不断录。
import AVFoundation
import AppKit
import ScreenCaptureKit

final class ScreenFilm: NSObject, SCStreamOutput, SCStreamDelegate {
    private let (job, aim): (Job, ScreenAim)
    /// 听哪几样，写法和 `audio.record` 一样：`system`、`mic`，别的是应用的编号。
    private let sources: [[String: String]]
    private let fps: Int
    private var tape: FilmTape?
    private var mark: ScreenMark?
    private var rings: ClickRings?
    private var stream: SCStream?
    private var quiet: [() -> Void] = []
    private var timer: DispatchSourceTimer?
    private var hidden = Set<CGWindowID>()
    /// 停着时屏幕变成了什么样。继续时先放上它：画面不动，系统不会再给一次。停着时的画面不进录像。
    private var late: CMSampleBuffer?
    /// 麦克风现在多响，分贝。
    private var level: Float?
    private var (ending, ticks) = (false, 0)
    /// 问录到第几秒要等写文件的那条线，硬盘卡住时不能连主线程一起等。
    private let line = DispatchQueue(label: "film", qos: .userInitiated)
    private let keeping = NSLock()

    static func open(_ job: Job) throws {
        try needScreenAccess()
        let one = ScreenFilm(job, try ScreenAim.find(job))
        job.onTell = { [weak one] said in
            switch said["do"] as? String {
            case "pause": one?.pause(true)
            case "resume": one?.pause(false)
            case "finish": one?.finish(by: "tool")
            case "cancel": one?.cancel()
            default: break
            }
        }
        job.onStop = { one.leave() }
        let go = {
            guard !job.stopped else { return }
            Task { @MainActor in do { try await one.start() } catch { one.fail(error) } }
        }
        if one.sources.contains(where: { $0["from"] == "mic" }) { needMic { if let problem = $0 { one.fail(problem) } else { go() } } } else { _ = go() }
    }
    private init(_ job: Job, _ aim: ScreenAim) {
        (self.job, self.aim) = (job, aim)
        sources = job.data["tracks"] as? [[String: String]] ?? []
        fps = min(max(job.data["fps"] as? Int ?? 30, 1), 120)
    }
    @MainActor private func start() async throws {
        let scale = aim.room.scale
        let size = filmSize(CGSize(width: aim.area.width * scale, height: aim.area.height * scale))
        // 再小的，有的编码器不收
        guard size.width >= 64, size.height >= 64 else { throw Trouble("failed:area") }
        let names = sources.map { $0["from"] == "mic" ? "mic" : "system" }
        guard Set(names).count == names.count else { throw Trouble("failed:from") }
        let tape = try FilmTape(job, size: size, fps: fps, sounds: names)
        self.tape = tape
        tape.movie.broke = { [weak self] error in DispatchQueue.main.async { self?.finish(by: "trouble", because: filmCode(error)) } }
        let mark = ScreenMark(job, aim.room) { [weak self] in self?.finish(by: "user") }
        self.mark = mark

        let whole = sources.contains { $0["from"] == "system" }
        let wanted = SCStreamConfiguration()
        if aim.window != nil { (wanted.scalesToFit, wanted.ignoreShadowsSingleWindow) = (true, true) } else { wanted.sourceRect = aim.inside }
        (wanted.width, wanted.height, wanted.showsCursor) = (Int(size.width), Int(size.height), job.data["cursor"] as? Bool ?? true)
        (wanted.capturesAudio, wanted.excludesCurrentProcessAudio, wanted.sampleRate, wanted.channelCount) = (whole, true, 48000, 2)
        (wanted.minimumFrameInterval, wanted.queueDepth, wanted.pixelFormat) = (CMTime(value: 1, timescale: CMTimeScale(fps)), 6, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)
        if job.data["clicks"] as? Bool == true { if #available(macOS 15, *) { wanted.showMouseClicks = true } else if aim.window == nil { rings = ClickRings() } }

        var (filter, out) = try await aim.filter()
        // 标记刚露面，系统的单子里可能还没有它；有了才开始，不然头几帧会拍到
        for _ in 0..<20 where aim.window == nil && !out.contains(mark.id) {
            try await Task.sleep(nanoseconds: 50_000_000)
            (filter, out) = try await aim.filter()
        }
        guard !ending, !job.stopped else { return }
        hidden = out
        let stream = SCStream(filter: filter, configuration: wanted, delegate: self)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: DispatchQueue(label: "film.screen", qos: .userInteractive))
        if whole { try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: DispatchQueue(label: "film.sound", qos: .userInteractive)) }
        for one in sources where one["from"] != "system" { try listen(one, tape.movie) }
        try await stream.startCapture()
        // 开的这一会儿里用户就按了停
        guard !ending, !job.stopped else { return try await stream.stopCapture() }
        self.stream = stream
        job.say(["state": "recording", "at": 0])
        let timer = DispatchSource.makeTimerSource(queue: line)
        timer.schedule(deadline: .now() + 0.25, repeating: 0.25, leeway: .milliseconds(30))
        timer.setEventHandler { [weak self] in self?.look() }
        timer.resume()
        self.timer = timer
    }
    private func listen(_ one: [String: String], _ movie: Movie) throws {
        if one["from"] == "mic" {
            let even = EvenSound(channels: 1)
            let mic = try Mic(one["id"]) { [weak self] buffer, loud, time in
                self?.level = loud
                if let made = even.turn(buffer, at: time.seconds) { movie.sound("mic", made) }
            }
            DispatchQueue.global().async { mic.start() }
            quiet.append(mic.stop)
        } else {
            guard #available(macOS 14.2, *) else { throw Trouble("unsupported:macos 14.2") }
            let even = EvenSound(channels: 2)
            let ear = try Following(one["from"]) { buffer, at in if let made = even.turn(buffer, at: at) { movie.sound("system", made) } }
            quiet.append(ear.stop)
        }
    }
    func stream(_: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of kind: SCStreamOutputType) {
        guard CMSampleBufferDataIsReady(buffer), let movie = tape?.movie else { return }
        if kind == .audio { return movie.sound("system", buffer) }
        let info = (CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first
        guard info?[.status] as? Int == SCFrameStatus.complete.rawValue else { return }
        let paused = movie.paused
        keeping.withLock { late = paused ? buffer : nil }
        movie.video(buffer)
    }
    /// 屏幕拔掉、窗口关了、权限被收回：已经录的照样收好。用户从系统的菜单栏里停的，和按了“停止”一样。
    func stream(_: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { [self] in
            if (error as NSError).code == SCStreamError.Code.userStopped.rawValue { return finish(by: "user") }
            let gone = aim.window != nil ? "gone:window" : aim.room.screen == nil ? "gone:display" : nil
            finish(by: "trouble", because: gone ?? screenCode(error))
        }
    }
    /// 一秒四次：说录到哪了。两秒看一次有没有新开的窗口要躲开。
    private func look() {
        guard let tape, let movie = tape.movie else { return }
        let (at, paused) = (movie.now(), movie.paused)
        movie.check()
        ticks += 1
        let (n, full) = (ticks, ticks % 40 == 0 && tape.low)
        DispatchQueue.main.async { [self] in
            guard !ending, !job.stopped else { return }
            if full { return finish(by: "trouble", because: "limit:disk") }
            mark?.show(at, paused: paused)
            if n % 2 == 0 { tell(paused ? "paused" : "recording", at) }
            if n % 8 == 0 { dodge() }
        }
    }
    private func tell(_ state: String, _ at: Double, by: String? = nil) {
        var said: [String: Any] = ["state": state, "at": at]
        if let level { said["level"] = Double(max(-60, level)) }
        if let by { said["by"] = by }
        job.say(said)
    }
    private func dodge() {
        if let window = aim.window {
            let there = (CGWindowListCopyWindowInfo(.optionIncludingWindow, window) as? [Any])?.isEmpty == false
            return there ? () : finish(by: "trouble", because: "gone:window")
        }
        Task { @MainActor in
            guard let (next, ids) = try? await aim.filter(), ids != hidden, !ending else { return }
            hidden = ids
            try? await stream?.updateContentFilter(next)
        }
    }
    private func pause(_ yes: Bool) {
        let host = CMClockGetTime(CMClockGetHostTimeClock())
        line.async { [self] in
            guard let movie = tape?.movie, movie.paused != yes else { return }
            movie.pause(yes, at: host)
            if !yes, let frame = keeping.withLock({ late }).flatMap({ retimed($0, host) }) { movie.video(frame) }
            let at = movie.now()
            DispatchQueue.main.async { [self] in
                guard !ending, !job.stopped else { return }
                mark?.show(at, paused: yes)
                tell(yes ? "paused" : "recording", at)
            }
        }
    }
    /// 不再拍、不再听。标记由叫的人收。
    private func close() {
        timer?.cancel()
        quiet.forEach { $0() }
        quiet = []
        rings?.close()
        stream?.stopCapture { _ in }
        (timer, stream, rings) = (nil, nil, nil)
    }
    /// `by` 是谁停的：工具、用户、出了事。
    private func finish(by: String, because: String = "") {
        guard !ending else { return }
        ending = true
        let host = CMClockGetTime(CMClockGetHostTimeClock())
        close()
        guard let tape else { return fail(Trouble("failed:film.empty")) }
        line.async { [self] in
            let at = tape.movie.now(host)
            DispatchQueue.main.async { [self] in
                mark?.show(at, paused: false, saving: true)
                tell("saving", at, by: by)
            }
            tape.finish(at: host) { made in
                DispatchQueue.main.async { [self] in
                    mark?.close()
                    job.onStop = nil
                    switch made {
                    case .success(let film): job.finish(film.merging(["by": by, "because": because]) { $1 })
                    case .failure(let error): job.fail(because.isEmpty ? codeOf(error) : because)
                    }
                }
            }
        }
    }
    private func cancel() {
        guard !ending else { return }
        ending = true
        close()
        mark?.close()
        job.onStop = nil
        line.async { [self] in
            tape?.drop()
            DispatchQueue.main.async { [self] in job.finish() }
        }
    }
    /// 没开起来。
    private func fail(_ error: Error) {
        ending = true
        close()
        mark?.close()
        tape?.drop()
        job.onStop = nil
        job.fail(screenCode(error))
    }
    /// 工具停了、Atlas 要退出：文件写完整，留给 `screen.recover`。正在收尾的就让它收完。
    private func leave() {
        mark?.close()
        guard !ending else { return }
        ending = true
        close()
        tape?.leave()
    }
}
/// 同一帧，换成另一个时间。
private func retimed(_ buffer: CMSampleBuffer, _ at: CMTime) -> CMSampleBuffer? {
    var (info, made): (CMSampleTimingInfo, CMSampleBuffer?) = (CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: at, decodeTimeStamp: .invalid), nil)
    CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: buffer, sampleTimingEntryCount: 1, sampleTimingArray: &info, sampleBufferOut: &made)
    return made
}
