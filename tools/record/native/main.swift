import AVFoundation
import AppKit
import ScreenCaptureKit

/// 光标、点击、按键：和画面分开记，编辑器里才能改。位置按占画面的比例写。
final class Trace {
    var moves: [[Double]] = [], clicks: [[Double]] = [], keys: [[Any]] = [], shapes: [[Any]] = [], images: [String] = []
    private var last = ""
    func json(size: CGSize, scale: CGFloat, chapters: [(at: Double, title: String)], drawn: Bool) -> [String: Any] {
        ["size": [size.width, size.height], "scale": scale, "drawn": drawn, "moves": moves, "clicks": clicks, "keys": keys, "shapes": shapes, "images": images, "chapters": chapters.map { [$0.at, $0.title] as [Any] }]
    }
    func look(_ t: Double, _ area: CGRect) {
        let p = NSEvent.mouseLocation
        moves.append([(t * 1000).rounded() / 1000, Double((p.x - area.minX) / area.width), Double((area.maxY - p.y) / area.height)])
        guard moves.count % 6 == 0, let cursor = NSCursor.currentSystem, let data = cursor.image.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?.representation(using: .png, properties: [:])?.base64EncodedString(), data != last else { return }
        last = data
        let n = images.firstIndex(of: data) ?? { images.append(data); return images.count - 1 }()
        shapes.append([t, n, cursor.hotSpot.x / max(cursor.image.size.width, 1), cursor.hotSpot.y / max(cursor.image.size.height, 1), cursor.image.size.width, cursor.image.size.height])
    }
}
/// 录像旁边藏着的那份数据。
func traceFile(_ url: URL) -> URL { url.deletingLastPathComponent().appendingPathComponent(".\(url.deletingPathExtension().lastPathComponent).atlas.json") }
final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate, AVCaptureAudioDataOutputSampleBufferDelegate {
    let area: CGRect, screen: NSScreen, options: [String: Any]
    private var stream: SCStream?
    private(set) var movie: Movie!
    private var voice: AVCaptureSession?
    private(set) var level: Float = 0
    private var trace = Trace()
    private var timers: [Timer] = [], monitors: [Any] = []
    private var hidden = Set<CGWindowID>()
    private var url: URL!
    var keepWindows: Set<CGWindowID> = []
    private var ending = false

    init(_ area: CGRect, _ options: [String: Any]) {
        (self.area, self.options) = (area, options)
        screen = NSScreen.screens.max { $0.frame.intersection(area).area < $1.frame.intersection(area).area }!
        super.init()
    }
    private var drawn: Bool { options["drawn"] as? Bool ?? true }
    private var fps: Int { options["fps"] as? Int ?? 60 }

    /// 提词器、参考线、刘海岛、我们自己的控制条，都不录进去。
    private func filter() async throws -> (SCContentFilter, Set<CGWindowID>) {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first(where: { $0.displayID == screen.id }) else { throw Problem("这块屏幕录不了", "This display can’t be recorded") }
        let out = content.windows.filter { window in
            guard let pid = window.owningApplication?.processID, !keepWindows.contains(window.windowID) else { return false }
            return pid == getpid() || ["prompter", "aspect", "island"].contains(URL(fileURLWithPath: path(pid)).lastPathComponent)
        }
        return (SCContentFilter(display: display, excludingWindows: out), Set(out.map(\.windowID)))
    }
    @MainActor func start() async throws {
        try FileManager.default.createDirectory(at: shotFolder, withIntermediateDirectories: true)
        let time = DateFormatter()
        (time.locale, time.dateFormat) = (Locale(identifier: "en_US_POSIX"), "yyyy-MM-dd HH.mm.ss")
        url = fresh(shotFolder.appendingPathComponent("\(say("录屏", "Recording")) \(time.string(from: Date())).mp4"))
        let scale = screen.backingScaleFactor
        // 编码器要双数，最多 4K 宽
        let shrink = min(1, 3840 / (area.width * scale))
        let size = CGSize(width: (area.width * scale * shrink / 2).rounded(.down) * 2, height: (area.height * scale * shrink / 2).rounded(.down) * 2)
        let mic = options["mic"] as? String ?? ""
        let sound = options["sound"] as? Bool ?? true
        movie = try Movie(url, size: size, fps: fps, sounds: (sound ? ["system"] : []) + (mic.isEmpty ? [] : ["mic"]))
        let wanted = SCStreamConfiguration()
        wanted.sourceRect = CGRect(x: area.minX - screen.frame.minX, y: screen.frame.maxY - area.maxY, width: area.width, height: area.height)
        (wanted.width, wanted.height, wanted.showsCursor, wanted.capturesAudio, wanted.excludesCurrentProcessAudio) = (Int(size.width), Int(size.height), drawn, sound, true)
        (wanted.minimumFrameInterval, wanted.queueDepth, wanted.pixelFormat, wanted.sampleRate, wanted.channelCount) = (CMTime(value: 1, timescale: CMTimeScale(fps)), 6, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, 48000, 2)
        let (first, out) = try await filter()
        hidden = out
        let stream = SCStream(filter: first, configuration: wanted, delegate: self)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: DispatchQueue(label: "screen"))
        if sound { try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: DispatchQueue(label: "sound")) }
        if !mic.isEmpty { try listenTo(mic) }
        try await stream.startCapture()
        self.stream = stream
        timers = [
            .scheduledTimer(withTimeInterval: 1 / 60, repeats: true) { [weak self] _ in
                guard let self, !self.movie.paused else { return }
                self.trace.look(self.movie.now(), self.area)
            },
            // 录的时候才打开的提词器也要躲开
            .scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    guard let self, let (next, ids) = try? await self.filter(), ids != self.hidden else { return }
                    self.hidden = ids
                    try? await self.stream?.updateContentFilter(next)
                }
            },
        ]
        monitors = [
            NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] event in
                guard let self, !self.movie.paused else { return }
                let p = NSEvent.mouseLocation
                self.trace.clicks.append([self.movie.now(), Double((p.x - self.area.minX) / self.area.width), Double((self.area.maxY - p.y) / self.area.height), event.type == .leftMouseDown ? 0 : 1])
            },
            NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, !self.movie.paused, let text = combo(event) else { return }
                self.trace.keys.append([self.movie.now(), text])
            },
        ].compactMap { $0 }
    }
    private func listenTo(_ id: String) throws {
        guard let device = microphones().first(where: { $0.uniqueID == id }) ?? AVCaptureDevice.default(for: .audio) else { throw Problem("没有找到麦克风", "No microphone found") }
        let session = AVCaptureSession()
        let (input, output) = (try AVCaptureDeviceInput(device: device), AVCaptureAudioDataOutput())
        guard session.canAddInput(input), session.canAddOutput(output) else { throw Problem("“\(device.localizedName)”现在用不了", "“\(device.localizedName)” isn’t available right now") }
        session.addInput(input)
        output.setSampleBufferDelegate(self, queue: DispatchQueue(label: "voice"))
        session.addOutput(output)
        session.startRunning()
        voice = session
    }
    func captureOutput(_: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        level = connection.audioChannels.map(\.averagePowerLevel).max() ?? -160
        movie.sound("mic", buffer)
    }
    func stream(_: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of kind: SCStreamOutputType) {
        guard CMSampleBufferDataIsReady(buffer) else { return }
        if kind == .audio { return movie.sound("system", buffer) }
        let info = (CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first
        guard info?[.status] as? Int == SCFrameStatus.complete.rawValue else { return }
        movie.video(buffer)
    }
    /// 屏幕拔掉、权限被收回：已经录的照样收好。
    func stream(_: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { self.finish(because: explain(error)) }
    }
    private func close() {
        timers.forEach { $0.invalidate() }
        monitors.forEach { NSEvent.removeMonitor($0) }
        voice?.stopRunning()
        stream?.stopCapture { _ in }
    }
    func finish(because: String = "") {
        guard !ending else { return }
        ending = true
        close()
        movie.finish { [self] error in
            if let error { give(up: say("录像没有收好：", "Couldn’t finish the recording: ") + explain(error) + (FileManager.default.fileExists(atPath: url.path) ? say("。前面录的在 ", ". What was recorded is at ") + url.path : "")) }
            do {
                // 直接用的，两条声音合成一条
                if drawn, AVURLAsset(url: url).tracks(withMediaType: .audio).count > 1 {
                    let made = url.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).mp4")
                    try mixSounds(url, to: made)
                    if !movie.chapters.isEmpty { try addChapters(made, movie.chapters) }
                    _ = try FileManager.default.replaceItemAt(url, withItemAt: made)
                }
                try JSONSerialization.data(withJSONObject: trace.json(size: area.size, scale: screen.backingScaleFactor, chapters: movie.chapters, drawn: drawn)).write(to: traceFile(url))
            } catch { tell(["problem": explain(error)]) }
            markOurs(url)
            tell(["file": url.path, "because": because])
            exit(0)
        }
    }
    /// 不要这一段，文件也删掉。
    func drop() {
        ending = true
        close()
        movie.drop()
        try? FileManager.default.removeItem(at: url)
    }
}
extension CGRect { var area: CGFloat { isNull ? 0 : width * height } }

/// 控制条和菜单栏图标：录了多久、麦克风有没有声音、暂停、重来、停。
final class Controls: NSObject {
    let window = Cover(.zero, level: .statusBar)
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let (time, meter, pauseButton) = (NSTextField(labelWithString: "0:00"), NSLevelIndicator(), NSButton())
    private var timer: Timer?
    init(mic: Bool, on screen: NSScreen) {
        super.init()
        let glass = NSVisualEffectView()
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 12
        glass.layer?.masksToBounds = true
        time.font = .monospacedDigitSystemFont(ofSize: 14, weight: .semibold)
        (meter.minValue, meter.maxValue, meter.warningValue, meter.criticalValue, meter.levelIndicatorStyle) = (0, 10, 8, 9.5, .continuousCapacity)
        meter.widthAnchor.constraint(equalToConstant: 60).isActive = true
        meter.setAccessibilityLabel(say("麦克风音量", "Microphone level"))
        let button = { (symbol: String, name: String, action: Selector, made: NSButton) -> NSButton in
            made.image = NSImage(systemSymbolName: symbol, accessibilityDescription: name)
            (made.isBordered, made.refusesFirstResponder, made.toolTip, made.target, made.action, made.imagePosition) = (false, true, name, self, action, .imageOnly)
            made.widthAnchor.constraint(equalToConstant: 28).isActive = true
            return made
        }
        let stop = button("stop.circle.fill", say("停止", "Stop"), #selector(end), NSButton())
        stop.contentTintColor = .systemRed
        let stack = NSStackView(views: [time] + (mic ? [meter] : []) + [button("pause.fill", say("暂停", "Pause"), #selector(pause), pauseButton), button("bookmark", say("记一个章节", "Add a chapter"), #selector(mark), NSButton()), button("arrow.counterclockwise", say("重来", "Start over"), #selector(again), NSButton()), stop])
        stack.edgeInsets = NSEdgeInsets(top: 6, left: 14, bottom: 6, right: 8)
        stack.frame = CGRect(origin: .zero, size: stack.fittingSize)
        stack.autoresizingMask = [.width, .height]
        glass.addSubview(stack)
        window.contentView = glass
        (window.isMovableByWindowBackground, window.hasShadow) = (true, true)
        window.setFrame(CGRect(x: screen.visibleFrame.midX - stack.fittingSize.width / 2, y: screen.visibleFrame.minY + 28, width: stack.fittingSize.width, height: 40), display: true)
        window.orderFrontRegardless()
        item.button?.imagePosition = .imageLeading
        item.button?.contentTintColor = .systemRed
        item.button?.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let menu = NSMenu()
        for (title, action) in [(say("停止录屏", "Stop recording"), #selector(end)), (say("暂停或继续", "Pause or resume"), #selector(pause)), (say("记一个章节", "Add a chapter"), #selector(mark))] {
            let one = NSMenuItem(title: title, action: action, keyEquivalent: "")
            one.target = self
            menu.addItem(one)
        }
        item.menu = menu
        timer = .scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.show() }
    }
    private func show() {
        guard let recorder, recorder.movie != nil else { return }
        let (s, paused) = (Int(recorder.movie.now()), recorder.movie.paused)
        let text = String(format: "%d:%02d", s / 60, s % 60)
        if time.stringValue != text { time.stringValue = text; item.button?.title = text }
        item.button?.image = NSImage(systemSymbolName: paused ? "pause.circle" : "record.circle", accessibilityDescription: say("正在录屏", "Recording"))
        pauseButton.image = NSImage(systemSymbolName: paused ? "play.fill" : "pause.fill", accessibilityDescription: paused ? say("继续", "Resume") : say("暂停", "Pause"))
        meter.doubleValue = Double(max(0, (recorder.level + 50) / 5))
        if let error = recorder.movie.error { recorder.finish(because: explain(error)) }
    }
    @objc func end() { recorder?.finish() }
    @objc func pause() {
        guard let recorder else { return }
        recorder.movie.pause(!recorder.movie.paused)
        tell(["paused": recorder.movie.paused, "at": recorder.movie.now()])
    }
    @objc func mark() {
        guard let recorder else { return }
        recorder.movie.mark(say("第 \(recorder.movie.chapters.count + 1) 段", "Chapter \(recorder.movie.chapters.count + 1)"))
        tell(["said": say("记下了", "Chapter added")])
    }
    @objc func again() {
        guard let old = recorder else { return }
        old.drop()
        begin(old.area, old.options)
    }
}
var recorder: Recorder?
var controls: Controls?
var camera: CameraWindow?

func begin(_ area: CGRect, _ options: [String: Any]) {
    let count = options["wait"] as? Int ?? 3
    let hint = Hint(size: 64)
    for n in 0..<count { DispatchQueue.main.asyncAfter(deadline: .now() + Double(n)) { hint.show("\(count - n)", center: NSPoint(x: area.midX, y: area.midY), seconds: 0.95) } }
    DispatchQueue.main.asyncAfter(deadline: .now() + Double(count) + (count > 0 ? 0.15 : 0)) {
        hint.hide()
        let next = Recorder(area, options)
        if let camera { next.keepWindows = [CGWindowID(camera.window.windowNumber)] }
        controls = controls ?? Controls(mic: !(options["mic"] as? String ?? "").isEmpty, on: next.screen)
        Task { @MainActor in
            do {
                try await next.start()
                recorder = next
                tell(["began": true, "path": next.movie.url.path])
            } catch { give(up: explain(error)) }
        }
    }
}
/// 自检：不碰屏幕，用画出来的帧走一遍写文件、暂停、章节。
func check(_ out: String) {
    do {
        let url = URL(fileURLWithPath: out)
        let movie = try Movie(url, size: CGSize(width: 320, height: 180), fps: 30, sounds: [])
        var pool: CVPixelBuffer?
        CVPixelBufferCreate(nil, 320, 180, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pool)
        var format: CMVideoFormatDescription?
        CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: pool!, formatDescriptionOut: &format)
        let t = { (s: Double) in CMTime(seconds: 100 + s, preferredTimescale: 600) }
        // 0–2 秒录，2–5 秒暂停，5–6 秒录，之后画面不动到第 8 秒：一共 5 秒
        for n in 0..<180 {
            let s = Double(n) / 30
            if n == 60 { movie.pause(true, at: t(2)) }
            if n == 150 { movie.pause(false, at: t(5)) }
            if n == 30 { movie.mark("一", at: t(1)) }
            if n == 165 { movie.mark("Two", at: t(5.5)) }
            var info = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: t(s), decodeTimeStamp: .invalid)
            var buffer: CMSampleBuffer?
            CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: pool!, formatDescription: format!, sampleTiming: &info, sampleBufferOut: &buffer)
            movie.video(buffer!)
            Thread.sleep(forTimeInterval: 0.004)
        }
        movie.finish(at: t(8)) { error in
            tell(["error": error.map(explain) ?? "", "seconds": AVURLAsset(url: url).duration.seconds])
            exit(0)
        }
    } catch { give(up: explain(error)) }
    stay()
}

// 被停掉也把录像收好。Atlas 给三秒
signal(SIGTERM, SIG_IGN)
let ended = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
ended.setEventHandler { if let recorder { recorder.finish() } else { exit(0) } }
ended.resume()

/// 录像库里的一段。只读文件头，不解开画面。
func clip(_ url: URL) -> [String: Any] {
    let info = try? FileManager.default.attributesOfItem(atPath: url.path)
    let asset = AVURLAsset(url: url)
    let shape = asset.tracks(withMediaType: .video).first.map { $0.naturalSize.applying($0.preferredTransform) } ?? .zero
    let made = (info?[.creationDate] ?? info?[.modificationDate]) as? Date
    return ["path": url.path, "at": Int((made?.timeIntervalSince1970 ?? 0) * 1000), "size": size(url), "seconds": asset.duration.isNumeric ? asset.duration.seconds : 0, "width": Int(abs(shape.width)), "height": Int(abs(shape.height))]
}
func clips() throws -> [URL] {
    guard FileManager.default.fileExists(atPath: shotFolder.path) else { return [] }
    return try FileManager.default.contentsOfDirectory(at: shotFolder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles).filter { ["mp4", "mov", "m4v"].contains($0.pathExtension.lowercased()) }
}
/// 开头常常是空桌面，取一秒处的；不到两秒的取中间。读不出来是空的。
func cover(_ url: URL) -> String {
    let asset = AVURLAsset(url: url)
    let maker = AVAssetImageGenerator(asset: asset)
    (maker.appliesPreferredTrackTransform, maker.maximumSize) = (true, CGSize(width: 480, height: 480))
    let at = asset.duration.isNumeric ? min(1, asset.duration.seconds / 2) : 0
    guard let image = try? maker.copyCGImage(at: CMTime(seconds: at, preferredTimescale: 600), actualTime: nil) else { return "" }
    let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.8])
    return jpeg.map { "data:image/jpeg;base64," + $0.base64EncodedString() } ?? ""
}
/// 编辑器的改动，和录像放在一起，名字跟着录像。
func editFile(_ url: URL) -> URL { url.deletingLastPathComponent().appendingPathComponent(".\(url.deletingPathExtension().lastPathComponent).edit.json") }
/// 录像旁边藏着的：光标和按键、编辑器的改动。改名、删除都要带上，不然编辑器认不出，按过的键也会留在盘上。
func partners(_ url: URL) -> [URL] { [traceFile(url), editFile(url)] }
func there(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }
/// 改名，扩展名不变。返回新的位置。
func rename(_ url: URL, to name: String) throws -> URL {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains(":") else { throw Problem("名字不能空着，不能用点开头，也不能有斜杠和冒号", "The name can’t be empty, start with a period, or contain slashes or colons") }
    let next = url.deletingLastPathComponent().appendingPathComponent("\(name).\(url.pathExtension)")
    if next == url { return url }
    // 只改大小写时，系统会说“已经有了”，其实就是它自己
    let same = next.path.lowercased() == url.path.lowercased()
    guard same || !there(next) else { throw Problem("已经有一段叫“\(name)”", "There’s already a recording named “\(name)”") }
    try FileManager.default.moveItem(at: url, to: next)
    for (old, new) in zip(partners(url), partners(next)) {
        // 这个名字没有录像，还剩下的就是没主的，不能配给这一段
        if !same, there(new) { try FileManager.default.trashItem(at: new, resultingItemURL: nil) }
        if there(old) { try FileManager.default.moveItem(at: old, to: new) }
    }
    return next
}

let arguments = Array(CommandLine.arguments.dropFirst())
switch arguments.first {
case "check": check(arguments[1])
case "record":
    NSApplication.shared.setActivationPolicy(.accessory)
    listen({ (message: [String: Any]) in
        switch message["do"] as? String {
        case "start":
            let options = message
            let go = {
                do {
                    try needScreen()
                    if let id = options["camera"] as? String, !id.isEmpty { camera = try CameraWindow(id: id, round: true, size: 180) }
                } catch { give(up: explain(error)) }
                if options["what"] as? String == "screen" { begin(mouseScreen.frame, options) } else { Pick.start { begin($0, options) } }
            }
            // 要哪样先问哪样
            let askCamera = { (options["camera"] as? String ?? "").isEmpty ? go() : needDevice(.video) { problem in problem.map { give(up: $0.text) }; go() } }
            (options["mic"] as? String ?? "").isEmpty ? askCamera() : needDevice(.audio) { problem in problem.map { give(up: $0.text) }; askCamera() }
        case "stop": recorder?.finish()
        case "pause": controls?.pause()
        case "mark": controls?.mark()
        default: break
        }
    // Atlas 退出了也把录像收好
    }, end: { if let recorder { recorder.finish(); RunLoop.main.run(until: Date().addingTimeInterval(20)) } })
    stay()
default:
    once(["devices": { _ in ["cameras": cameras().map { ["id": $0.uniqueID, "name": $0.localizedName] }, "mics": microphones().map { ["id": $0.uniqueID, "name": $0.localizedName] }] },
          "list": { _ in try clips().map(clip) },
          "covers": { args in args.map { ["path": $0, "image": cover(URL(fileURLWithPath: $0))] } },
          "play": { args in NSWorkspace.shared.open(URL(fileURLWithPath: args[0])) },
          "rename": { args in try rename(URL(fileURLWithPath: args[0]), to: args[1]).path },
          // 说出放到了哪，撤销时放回来
          "trash": { args in
              let url = URL(fileURLWithPath: args[0])
              let drop = { (file: URL) throws -> [String] in
                  var place: NSURL?
                  try FileManager.default.trashItem(at: file, resultingItemURL: &place)
                  return [file.path, place?.path ?? ""]
              }
              // 录像先走；旁边的没走成也要说出录像在哪，不然放不回来
              return try [drop(url)] + partners(url).filter(there).compactMap { try? drop($0) }
          },
          "back": { args in
              for n in stride(from: 0, to: args.count - 1, by: 2) { try FileManager.default.moveItem(atPath: args[n + 1], toPath: args[n]) }
              return true
          },
          "reveal": { args in NSWorkspace.shared.activateFileViewerSelecting(args.map { URL(fileURLWithPath: $0) }); return true }])
}
