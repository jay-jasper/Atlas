// 截图、滚动截图、录屏的自检：挑哪里、躲开谁、写文件、断了找回、接长图，都用编的窗口和自己画的画面，不碰真的屏幕和麦克风。
import AVFoundation
import AppKit

private func same<T: Equatable>(_ what: String, _ got: T, _ want: T) { expect("截屏 \(what)：是 \(got)，该是 \(want)", got == want) }
private func code(_ run: () throws -> Void) -> String { do { try run(); return "" } catch { return codeOf(error) } }

func checkScreen(_ base: String) throws {
    checkScreenAim()
    checkScreenMark()
    checkScreenJoin()
    checkEvenSound()
    try checkScreenTape(base)
}
private func checkScreenAim() {
    let rooms = [ScreenRoom(id: 1, key: "主", frame: CGRect(x: 0, y: 0, width: 1440, height: 900), scale: 2), ScreenRoom(id: 2, key: "副", frame: CGRect(x: 1440, y: -200, width: 1920, height: 1080), scale: 1)]
    func window(_ id: CGWindowID, _ x: CGFloat, whose: SeenWindow.Whose = .others, layer: Int = 0, plain: Bool = true, title: String = "") -> SeenWindow {
        SeenWindow(id: id, pid: 9, layer: layer, box: CGRect(x: x, y: 100, width: 600, height: 400), title: title, whose: whose, plain: plain)
    }
    let windows = [window(1, 0, whose: .atlas), window(2, 0, layer: 25), window(3, 0, plain: false), window(4, 1500), window(5, 100)]
    func find(_ said: Any?, _ display: String? = nil, mouse: CGPoint = CGPoint(x: 10, y: 10)) throws -> ScreenAim {
        try .find(ScreenAim.what(said), display: display, rooms: rooms, windows: windows, mouse: mouse)
    }
    same("最前面的普通窗口，不算 Atlas", try? find("front").window, 4)
    same("窗口在哪块屏", try? find(["window": 4]).room.key, "副")
    same("Atlas 自己的窗口不给拍", code { _ = try find(["window": 1]) }, "gone:window")
    same("没有的窗口", code { _ = try find(["window": 77]) }, "gone:window")
    same("指针在的那块", try? find("screen", mouse: CGPoint(x: 1500, y: 0)).room.key, "副")
    same("指明哪块", try? find("screen", "副").area, rooms[1].frame)
    same("那块屏拔了", code { _ = try find("screen", "没有") }, "gone:display")
    let area = { (x: Int, w: Int) -> [String: Any] in ["area": ["x": x, "y": -50, "width": w, "height": 200]] }
    same("一块地方，出了屏幕的不要", try? find(area(1400, 500)).area, CGRect(x: 1440, y: -50, width: 460, height: 200))
    same("换成那块屏里的位置", try? find(area(1500, 100)).inside, CGRect(x: 60, y: 150, width: 100, height: 200))
    for bad in [nil, "window", ["window": -1], ["area": ["x": 0, "y": 0, "width": 0, "height": 9]], area(0, -5)] as [Any?] { same("写错的", code { _ = try find(bad) }, "failed:what") }
    let helper = { (title: String, layer: Int, secret: Bool) -> Bool in var one = window(8, 0, whose: .helper, layer: layer, title: title); one.secret = secret; return one.hides }
    same("哪些不拍进去", [window(1, 0, whose: .atlas).hides, window(5, 0).hides, helper(ScreenMark.title, 25, false), helper("Atlas Prompter", 1000, false), helper("", 25, true), helper("", 1000, false), helper(ClickRings.title, 1000, false)], [true, false, true, true, true, false, false])
    same("画面多大", [CGSize(width: 2881, height: 1801), CGSize(width: 5120, height: 2880), CGSize(width: 2880, height: 5120), CGSize(width: 1, height: 1)].map(filmSize), [CGSize(width: 2880, height: 1800), CGSize(width: 3840, height: 2160), CGSize(width: 2160, height: 3840), CGSize(width: 2, height: 2)])
    same("名字", ["a/b:c", " .x. ", "", "录屏 1"].map(filmName), ["a-b-c", "x", "Recording", "录屏 1"])
}
private func checkScreenMark() {
    let (area, size) = (CGRect(x: 100, y: 0, width: 1000, height: 800), CGSize(width: 200, height: 34))
    same("四个角", ScreenCorner.allCases.map { $0.place(size, in: area).origin }, [CGPoint(x: 888, y: 754), CGPoint(x: 112, y: 754), CGPoint(x: 888, y: 12), CGPoint(x: 112, y: 12)])
    same("拖到哪算哪个角", [CGPoint(x: 900, y: 700), CGPoint(x: 200, y: 700), CGPoint(x: 900, y: 100), CGPoint(x: 200, y: 100)].map { ScreenCorner.near($0, in: area) }, ScreenCorner.allCases)
    let first = ScreenCorner.topRight.place(size, in: area)
    let second = ScreenCorner.topRight.place(size, in: area, taken: [first])
    let third = ScreenCorner.topRight.place(size, in: area, taken: [second, first])
    expect("截屏 几个工具一起录，标记不互相盖住", !first.intersects(second) && !third.intersects(first) && !third.intersects(second) && area.contains(third))
    let face = ScreenMarkFace("录屏", { zh, _ in zh }, stop: {})
    let wide = face.frame.width
    expect("截屏 标记：秒数走着不变宽", !face.show(9, paused: false) && face.frame.width == wide)
    expect("截屏 标记：暂停了要写出来", face.show(9, paused: true) && face.frame.width > wide)
}
/// 一张长页面，一行行长短不一的字；滚到哪就切哪一截。
private func checkScreenJoin() {
    let (w, h, tall) = (480, 360, 1500)
    var page = [UInt8](repeating: 255, count: w * tall * 4)
    for y in 0..<tall where y % 22 < 9 {
        for x in 15..<(200 + y / 22 * 71 % 260) where x % 6 < 5 && (x / 6 + y) % 7 != 0 {
            // 每一行的深浅都要不一样，不然隔几行也对得上
            var n = UInt64(y / 22 &* 7919 &+ x / 12 &* 104_729 &+ 31)
            n = (n ^ (n >> 30)) &* 0xbf58476d1ce4e5b9
            n = (n ^ (n >> 27)) &* 0x94d049bb133111eb
            if n % 4 == 0 { continue }
            let deep = UInt8(20 + (n >> 8) % 150)
            for c in 0..<3 { page[(y * w + x) * 4 + c] = deep }
        }
    }
    func image(_ from: Int, _ rows: Int) -> CGImage {
        let data = Data(page[(from * w * 4)..<((from + rows) * w * 4)])
        return CGImage(width: w, height: rows, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: data as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    }
    let joiner = Joiner()
    // 往下、停住、往回、再往下
    for at in [0, 60, 60, 170, 120, 260, 400, 330, 480, 620] { _ = joiner.add(image(at, h)) }
    guard let made = joiner.image(), let shot = try? Shot(made, scale: 1) else { return expect("截屏 接不出长图", false) }
    same("长图多高", made.height, 620 + h)
    var off = 0
    for y in stride(from: 0, to: min(made.height, 620 + h), by: 3) { for x in stride(from: 0, to: w, by: 5) where abs(shot.pixel(x, y).r - Int(page[(y * w + x) * 4])) > 8 { off += 1 } }
    same("长图和原来不一样的点", off, 0)
}
private func checkEvenSound() {
    let even = EvenSound(channels: 1)
    func block(_ rate: Double, _ channels: AVAudioChannelCount) -> AVAudioPCMBuffer {
        let made = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: rate, channels: channels)!, frameCapacity: AVAudioFrameCount(rate / 10))!
        made.frameLength = made.frameCapacity
        for c in 0..<Int(channels) { for n in 0..<Int(made.frameLength) { made.floatChannelData![c][n] = 0.5 } }
        return made
    }
    // 中途换了麦克风，给写文件的还是同一种
    for (rate, channels) in [(48000.0, AVAudioChannelCount(1)), (16000, 1), (44100, 2)] {
        var (count, end, worst) = (0, 12.5, 0.0)
        for n in 0..<10 {
            guard let made = even.turn(block(rate, channels), at: 12.5 + Double(n) / 10), let about = CMSampleBufferGetFormatDescription(made).flatMap(CMAudioFormatDescriptionGetStreamBasicDescription)?.pointee else { continue }
            same("声音换成一样的", [about.mSampleRate, Double(about.mChannelsPerFrame)], [48000, 1])
            worst = max(worst, abs(CMSampleBufferGetPresentationTimeStamp(made).seconds - end))
            count += CMSampleBufferGetNumSamples(made)
            end = 12.5 + Double(count) / 48000
        }
        expect("截屏 声音一块接一块，不丢不叠：\(rate) 给了 \(count)，最多差 \(worst) 秒", count > 46000 && count <= 48000 && worst < 0.002)
    }
}

/// 画一帧：左边亮多宽看得出是第几秒。
private func picture(_ t: Double, at host: Double) -> CMSampleBuffer {
    var (made, format, buffer): (CVPixelBuffer?, CMVideoFormatDescription?, CMSampleBuffer?)
    CVPixelBufferCreate(nil, 320, 200, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &made)
    CVPixelBufferLockBaseAddress(made!, [])
    let c = CGContext(data: CVPixelBufferGetBaseAddress(made!), width: 320, height: 200, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(made!), space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    c.setFillColor(.black)
    c.fill(CGRect(x: 0, y: 0, width: 320, height: 200))
    c.setFillColor(.white)
    c.fill(CGRect(x: 0, y: 0, width: 320 * t / 12, height: 200))
    CVPixelBufferUnlockBaseAddress(made!, [])
    CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: made!, formatDescriptionOut: &format)
    var info = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMTime(seconds: host, preferredTimescale: 90000), decodeTimeStamp: .invalid)
    CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: made!, formatDescription: format!, sampleTiming: &info, sampleBufferOut: &buffer)
    return buffer!
}
private func hum(_ at: Double, _ even: EvenSound) -> CMSampleBuffer? {
    let block = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!, frameCapacity: 1600)!
    block.frameLength = 1600
    for n in 0..<1600 { block.floatChannelData![0][n] = 0.3 * Float(sin((at + Double(n) / 48000) * 440 * 2 * .pi)) }
    return even.turn(block, at: at)
}
private func checkScreenTape(_ base: String) throws {
    let (files, place) = (FileManager.default, base + "/影片")
    try files.createDirectory(atPath: base, withIntermediateDirectories: true)
    func job(_ more: [String: Any] = [:], tool: String = "check") -> Job { Job(-1, ["tool": tool, "language": "zh", "data": ["folder": place, "title": "录屏 1"].merging(more) { $1 }]) }
    /// 录 10 秒，第 3 到第 5 秒停着，一共 8 秒。给得比真的快，编码器跟得上就行。
    func record(_ job: Job) throws -> (FilmTape, CMTime) {
        let tape = try FilmTape(job, size: CGSize(width: 320, height: 200), fps: 30, sounds: ["system", "mic"])
        let (two, one) = (EvenSound(channels: 2), EvenSound(channels: 1))
        let host = { (t: Double) in CMTime(seconds: 500 + t, preferredTimescale: 90000) }
        for n in 0..<300 {
            let t = Double(n) / 30
            if n == 90 { tape.movie.pause(true, at: host(3)) }
            if n == 150 { tape.movie.pause(false, at: host(5)) }
            tape.movie.video(picture(t, at: 500 + t))
            if let a = hum(500 + t, two) { tape.movie.sound("system", a) }
            if let b = hum(500 + t, one) { tape.movie.sound("mic", b) }
            Thread.sleep(forTimeInterval: 0.004)
        }
        return (tape, host(10))
    }
    func finish(_ tape: FilmTape, _ at: CMTime) throws -> [String: Any] {
        let wait = DispatchSemaphore(value: 0)
        var made: Result<[String: Any], Error>!
        tape.finish(at: at) { made = $0; wait.signal() }
        wait.wait()
        return try made.get()
    }
    func tracks(_ path: String, _ kind: AVMediaType) -> [AVAssetTrack] { AVURLAsset(url: URL(fileURLWithPath: path)).tracks(withMediaType: kind) }
    func codec(_ path: String) -> String { tracks(path, .video).first?.formatDescriptions.first.map { let n = CMFormatDescriptionGetMediaSubType($0 as! CMFormatDescription); return String(decoding: [24, 16, 8, 0].map { UInt8(n >> $0 & 255) }, as: UTF8.self) } ?? "" }
    func left() -> [String] { ((try? files.contentsOfDirectory(atPath: place)) ?? []).filter { $0.hasPrefix(".") } }
    func films(_ job: Job) throws -> [[String: Any]] { try recoverFilms(job) as? [[String: Any]] ?? [] }

    var (tape, end) = try record(job())
    same("正在录的不找回", try films(job()).count, 0)
    let first = try finish(tape, end)
    let path = first["path"] as? String ?? ""
    same("放在哪", path, place + "/录屏 1.mp4")
    expect("截屏 停着的不算，一共 8 秒：\(first)", abs((first["seconds"] as? Double ?? 0) - 8) < 0.2 && first["width"] as? Int == 320 && first["height"] as? Int == 200)
    same("两条声音合成一条", tracks(path, .audio).count, 1)
    same("平常的编码", codec(path), "avc1")
    same("不留临时的", left(), [])

    (tape, end) = try record(job(["codec": "hevc", "split": true, "quality": "best"]))
    let second = try finish(tape, end)["path"] as? String ?? ""
    same("同名的加编号，不盖掉", second, place + "/录屏 1 2.mp4")
    same("声音分开放", tracks(second, .audio).count, 2)
    same("HEVC", codec(second), "hvc1")

    // 程序突然没了：文件没收尾，最后还少了一截；编号给了别的程序，启动时间对不上
    (tape, _) = try record(job())
    Thread.sleep(forTimeInterval: 0.5)
    let (film, note) = (tape.draft.appendingPathComponent("film.mp4"), tape.draft.appendingPathComponent("info.json"))
    let torn = URL(fileURLWithPath: place).appendingPathComponent(".atlas-film-断的")
    try files.createDirectory(at: torn, withIntermediateDirectories: true)
    try Data(contentsOf: film).dropLast(100).write(to: torn.appendingPathComponent("film.mp4"))
    var about = try JSONDecoder().decode(FilmNote.self, from: Data(contentsOf: note))
    (about.pid, about.run) = (1, "1.1")
    try JSONEncoder().encode(about).write(to: torn.appendingPathComponent("info.json"))
    tape.drop()
    same("不要的清掉", left(), [".atlas-film-断的"])
    same("别的工具的不动", try films(job(tool: "other")).count, 0)
    let found = try films(job())
    same("找回来", found.first?["path"] as? String, place + "/录屏 1 3.mp4")
    expect("截屏 找回来的放得出来：\(found)", (found.first?["seconds"] as? Double ?? 0) > 3.5)
    same("找回以后不留", left(), [])

    // Atlas 要退出：写完整，留给下次
    (tape, _) = try record(job())
    tape.leave()
    same("来不及收的留着", left().count, 1)
    same("下次找回", try films(job()).first?["path"] as? String, place + "/录屏 1 4.mp4")
    // 换成替身的不跟过去，也不读到它指着的
    let fake = URL(fileURLWithPath: place).appendingPathComponent(".atlas-film-替身")
    try files.createDirectory(at: fake, withIntermediateDirectories: true)
    try files.createSymbolicLink(at: fake.appendingPathComponent("film.mp4"), withDestinationURL: URL(fileURLWithPath: path))
    try JSONEncoder().encode(about).write(to: fake.appendingPathComponent("info.json"))
    same("替身", try films(job()).count, 0)
    same("一帧都没有", code { let empty = try FilmTape(job(), size: CGSize(width: 320, height: 200), fps: 30, sounds: []); _ = try finish(empty, end) }, "failed:film.empty")
    same("都收干净了", left(), [])
    same("盘满了", filmCode(NSError(domain: AVFoundationErrorDomain, code: AVError.unknown.rawValue, userInfo: [NSUnderlyingErrorKey: NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))])), "limit:disk")
}

/// `check <空文件夹> draw <放图的文件夹>`：标记在浅色、深色的桌面上什么样。
func drawScreenMark(_ folder: URL) throws {
    for dark in [false, true] {
        let board = NSView(frame: CGRect(x: 0, y: 0, width: 660, height: 200))
        board.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let looks: [(String, Int, Bool, Bool, Bool)] = [("录屏", 83, false, false, true), ("录屏", 83, true, false, true), ("会议纪要助手", 3725, false, false, true), ("", 12, false, true, true), ("Screen Recorder", 83, false, false, false), ("Screen Recorder", 83, true, false, false)]
        for (n, one) in looks.enumerated() {
            let face = ScreenMarkFace(one.0, { zh, en in one.4 ? zh : en }, stop: {})
            _ = face.show(one.1, paused: one.2, saving: one.3)
            // 离屏画不出玻璃，用差不多的颜色垫着
            let plate = NSBox(frame: CGRect(x: 30 + n % 2 * 310, y: 140 - n / 2 * 55, width: Int(face.frame.width), height: 34))
            (plate.boxType, plate.borderWidth, plate.cornerRadius, plate.contentViewMargins) = (.custom, 0, 17, .zero)
            plate.fillColor = NSColor(white: dark ? 0.2 : 0.96, alpha: 1)
            plate.contentView = face
            board.addSubview(plate)
        }
        try savePicture(board, folder.appendingPathComponent(dark ? "screen-mark-dark.png" : "screen-mark.png"), NSColor(white: dark ? 0.08 : 0.8, alpha: 1))
    }
}
