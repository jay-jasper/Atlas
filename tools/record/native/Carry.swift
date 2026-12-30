// 自检用：不碰屏幕和麦克风。一、屏幕先一直动、后来停住，写文件不能坏（帧重排开着时必坏，报 -16341）；二、写到一半真的写不进盘，要马上换一个文件接着录。
import AVFoundation
import AppKit

private let base = 100.0
private func now(_ start: Date) -> Double { Date().timeIntervalSince(start) }
/// 五秒里每秒 60 帧，后面每半秒才来三帧，到 10 秒。
private func still(_ url: URL) throws -> String {
    let movie = try Movie(url, size: CGSize(width: 1280, height: 800), fps: 60, sounds: ["system"])
    var said = ""
    movie.broke = { said = "\($0)" }
    let (start, white, blue) = (Date(), CGColor(gray: 1, alpha: 1), CGColor(red: 0, green: 0, blue: 0.5, alpha: 1))
    for n in 0..<600 {
        let t = Double(n) / 60
        if n < 300 || n % 30 < 3 { movie.video(try frame(1280, 800, t, white, blue)) }
        movie.sound("system", try tone(440, 2, from: t, count: 800))
        Thread.sleep(until: start.addingTimeInterval(t))
    }
    let done = DispatchSemaphore(value: 0)
    movie.finish(at: CMTime(seconds: base + 10, preferredTimescale: 600)) { if let error = $0 { said = "\(error)" }; done.signal() }
    done.wait()
    let long = AVURLAsset(url: url).duration.seconds
    return said.isEmpty && abs(long - 10) > 0.05 ? "长 \(long) 秒，该是 10" : said
}
/// 一个文件最多写多大。写满就真的写不进去，和磁盘满了一样。
private func limit(_ bytes: UInt64) { var most = rlimit(rlim_cur: bytes, rlim_max: rlim_t(Int64.max)); setrlimit(RLIMIT_FSIZE, &most) }
func carry(_ out: String) throws {
    signal(SIGXFSZ, SIG_IGN)
    let folder = URL(fileURLWithPath: out)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var wrong: [String] = []
    let first = try still(folder.appendingPathComponent("停住.mp4"))
    if !first.isEmpty { wrong.append("屏幕停住：" + first) }

    let url = folder.appendingPathComponent("接着.mp4")
    let takes = try Takes(url) { try Take($0, size: CGSize(width: 1280, height: 800), fps: 60, sounds: ["system", "mic"], camera: true) }
    let clock = { CMClockGetTime(CMClockGetHostTimeClock()) }
    let (began, old) = (clock().seconds, takes.now)
    var (failed, next, stuck): (Double, Take?, String) = (0, nil, "")
    let settled = DispatchGroup()
    takes.swapped = { was, new, host in
        limit(.max >> 1)
        (failed, next) = (host.seconds - began, new)
        settled.enter()
        was.finish(at: host) { _ in settled.leave() }
    }
    takes.stuck = { stuck = "\($0)" }
    let (white, red, black) = (CGColor(gray: 1, alpha: 1), CGColor(red: 1, green: 0, blue: 0, alpha: 1), CGColor(gray: 0, alpha: 1))
    var full = false
    for n in 0..<840 {
        let t = Double(n) / 60
        RunLoop.main.run(until: Date().addingTimeInterval(max(0.0005, began + t - clock().seconds)))
        // 第 6 秒起一个字也写不进去
        if t >= 6, !full { full = true; limit(UInt64(size(url))) }
        // 换过以后屏幕一直没动，画面全靠接上的那帧
        if t < 6 { takes.now.video(try frame(1280, 800, t, white, black, at: began + t)) }
        takes.now.movie.check()
        takes.now.movie.sound("system", try tone(440, 2, from: t, count: 800, at: began + t))
        takes.now.movie.sound("mic", try tone(1200, 1, from: t, count: 800, at: began + t))
        if n % 2 == 0 { takes.now.face?.see(try frame(640, 360, t, red, black, at: began + t), began + t) }
    }
    guard let next else { wrong.append("写坏了没有换文件"); tell(["wrong": wrong]); exit(1) }
    takes.over = true
    let end = clock()
    let done = DispatchSemaphore(value: 0)
    next.finish(at: end) { if let error = $0 { wrong.append("新文件也坏了：\(error)") }; done.signal() }
    done.wait()
    settled.wait()
    let long = { (url: URL) in AVURLAsset(url: url).duration.seconds }
    if !old.plays || long(old.url) < 3.9 { wrong.append("前面的没有留下：\(long(old.url))") }
    if abs(long(next.url) - (end.seconds - began - failed)) > 0.1 { wrong.append("后面的长 \(long(next.url))，该是 \(end.seconds - began - failed)") }
    if AVURLAsset(url: next.url).tracks(withMediaType: .audio).count != 2 { wrong.append("后面的少了声音") }
    if abs(long(faceFile(next.url)) - long(next.url)) > 0.1 { wrong.append("后面的摄像头长 \(long(faceFile(next.url)))") }
    if !stuck.isEmpty { wrong.append(stuck) }
    tell(["wrong": wrong, "failedAt": failed, "before": long(old.url), "after": long(next.url), "next": next.url.lastPathComponent])
    exit(wrong.isEmpty ? 0 : 1)
}
