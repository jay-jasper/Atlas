// 正在写的一个文件，和它旁边的几份。写坏了就换下一个文件接着录，前面的留着。不碰屏幕，自检也用它。
import AVFoundation
import AppKit

final class Take {
    let url: URL, movie: Movie, face: FaceTrack?, trace = Trace()
    init(_ url: URL, size: CGSize, fps: Int, sounds: [String], camera: Bool) throws {
        self.url = url
        movie = try Movie(url, size: size, fps: fps, sounds: sounds)
        face = camera ? FaceTrack(faceFile(url)) : nil
        trace.sounds = sounds
    }
    func video(_ buffer: CMSampleBuffer) {
        movie.video(buffer)
        // 摄像头的第 0 秒就是屏幕的第一帧
        if let face, !movie.paused { face.begin(CMSampleBufferGetPresentationTimeStamp(buffer).seconds) }
    }
    func pause(_ yes: Bool, at host: CMTime) {
        movie.pause(yes, at: host)
        face?.rest(yes, host.seconds)
    }
    /// 两轨都收好。
    func finish(at host: CMTime, _ done: @escaping (Error?) -> Void) {
        let faceDone = DispatchGroup()
        if let face { faceDone.enter(); face.finish(host.seconds, faceDone.leave) }
        movie.finish(at: host) { error in
            _ = faceDone.wait(timeout: .now() + 5)
            done(error)
        }
    }
    /// 写坏的文件，前面的还放得出来。
    var plays: Bool { AVURLAsset(url: url).tracks(withMediaType: .video).first.map { $0.timeRange.duration.seconds > 0 } ?? false }
}
/// 现在写的是哪个，坏了换下一个。哪条线上都能拿 `now`。
final class Takes {
    private let lock = NSLock()
    private var current: Take
    private let make: (URL) throws -> Take
    /// 换好了：旧的、新的。旧的还没收尾。
    var swapped: (Take, Take, CMTime) -> Void = { _, _, _ in }
    /// 接不下去了。
    var stuck: (Error) -> Void = { _ in }
    /// 正在收尾，不用再接。
    var over = false
    private var count = 0
    var now: Take { lock.withLock { current } }
    init(_ url: URL, _ make: @escaping (URL) throws -> Take) throws {
        self.make = make
        current = try make(url)
        watch(current)
    }
    private func watch(_ take: Take) {
        let broke = { [weak self, weak take] (error: Error) in DispatchQueue.main.async { if let self, let take { self.next(after: take, error) } } }
        take.movie.broke = broke
        take.face?.broke = broke
    }
    private func next(after old: Take, _ error: Error) {
        guard !over, now === old else { return }
        // 刚换的又坏了，多半是磁盘，再换也没用
        guard count == 0 || old.movie.now() > 10 else { return stuck(error) }
        do {
            let made = try make(fresh(old.url))
            count += 1
            let host = CMClockGetTime(CMClockGetHostTimeClock())
            made.movie.follow(old.movie, at: host)
            made.face?.begin(host.seconds)
            if old.movie.paused { made.pause(true, at: host) }
            watch(made)
            lock.withLock { current = made }
            swapped(old, made, host)
        } catch { stuck(error) }
    }
}
