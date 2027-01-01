import AVFoundation
import AppKit
import ScreenCaptureKit

/// 光标、点击、按键：和画面分开记，编辑器里才能改。位置按占画面的比例写。
final class Trace {
    var moves: [[Double]] = [], clicks: [[Double]] = [], keys: [[Any]] = [], shapes: [[Any]] = [], images: [String] = []
    /// 摄像头小窗挪到过哪：第几秒、中心、宽、是不是圆的。
    var faces: [[Double]] = []
    /// 每条声音是什么，和文件里的先后一样。
    var sounds: [String] = []
    private var last = ""
    func json(size: CGSize, scale: CGFloat, chapters: [(at: Double, title: String)], drawn: Bool, fps: Int) -> [String: Any] {
        ["fps": fps, "faces": faces, "sounds": sounds, "size": [size.width, size.height], "scale": scale, "drawn": drawn, "moves": moves, "clicks": clicks, "keys": keys, "shapes": shapes, "images": images, "chapters": chapters.map { [$0.at, $0.title] as [Any] }]
    }
    func face(_ t: Double, _ now: [Double]) {
        if faces.last.map({ Array($0.dropFirst()) }) != now { faces.append([(t * 1000).rounded() / 1000] + now) }
    }
    func look(_ t: Double, _ place: (NSPoint) -> (Double, Double)) {
        let (x, y) = place(NSEvent.mouseLocation)
        moves.append([(t * 1000).rounded() / 1000, x, y])
        guard moves.count % 6 == 0, let cursor = NSCursor.currentSystem, let data = cursor.image.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:))?.representation(using: .png, properties: [:])?.base64EncodedString(), data != last else { return }
        last = data
        let n = images.firstIndex(of: data) ?? { images.append(data); return images.count - 1 }()
        shapes.append([t, n, cursor.hotSpot.x / max(cursor.image.size.width, 1), cursor.hotSpot.y / max(cursor.image.size.height, 1), cursor.image.size.width, cursor.image.size.height])
    }
}
final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate {
    let target: Target, screen: NSScreen, options: [String: Any]
    /// 录的东西现在在屏幕哪里。窗口会挪，跟着它走。
    private(set) var area: CGRect
    /// 它占画面的哪一块，窗口变了形状时两边会空出来。按比例，左上角起。
    private var inside = CGRect(x: 0, y: 0, width: 1, height: 1)
    private var stream: SCStream?
    /// 正在写的文件。写坏了会换一个接着录。
    private var takes: Takes!
    var movie: Movie! { takes?.now.movie }
    private var trace: Trace { takes.now.trace }
    /// 写坏以前的那几个文件，和它们收好没有。
    private var parts: [URL] = []
    private let settling = DispatchGroup()
    private(set) var voice: Voice?
    /// 屏幕上的小窗，和它单独存的那一轨。
    private let camera: FaceWindow?
    private var timers: [Timer] = [], monitors: [Any] = []
    private var hidden = Set<CGWindowID>()
    private(set) var ending = false

    init(_ target: Target, _ options: [String: Any], camera: FaceWindow?) {
        (self.target, area, screen, self.options, self.camera) = (target, target.area, target.screen, options, camera)
        super.init()
    }
    private var drawn: Bool { options["drawn"] as? Bool ?? true }
    private var fps: Int { options["fps"] as? Int ?? 60 }

    /// 屏幕上的一点，在画面里占的比例。
    private func place(_ p: NSPoint) -> (Double, Double) {
        (Double(inside.minX + (p.x - area.minX) / area.width * inside.width), Double(inside.minY + (area.maxY - p.y) / area.height * inside.height))
    }
    /// 提词器、参考线、刘海岛、我们自己的控制条和摄像头小窗，都不录进去。
    private func filter() async throws -> (SCContentFilter, Set<CGWindowID>) {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        if target.kind == .window {
            guard let window = content.windows.first(where: { $0.windowID == target.window }) else { throw Problem("所选窗口已关闭", "The selected window is closed") }
            return (SCContentFilter(desktopIndependentWindow: window), [])
        }
        guard let display = content.displays.first(where: { $0.displayID == screen.id }) else { throw Problem("无法录制这个屏幕", "This display can’t be recorded") }
        let out = content.windows.filter { window in
            guard let pid = window.owningApplication?.processID else { return false }
            return pid == getpid() || ["prompter", "aspect", "island"].contains(URL(fileURLWithPath: path(pid)).lastPathComponent) || ["Atlas Prompter", "Atlas Guide"].contains(window.title)
        }
        return (SCContentFilter(display: display, excludingWindows: out), Set(out.map(\.windowID)))
    }
    @MainActor func start() async throws {
        let time = DateFormatter()
        (time.locale, time.dateFormat) = (Locale(identifier: "en_US_POSIX"), "yyyy-MM-dd HH.mm.ss")
        try enoughRoom()
        let url = fresh(try readyFolder().appendingPathComponent("\(say("录屏", "Recording")) \(time.string(from: Date())).mp4"))
        let scale = screen.backingScaleFactor
        // 编码器要双数，最多 4K 宽
        let shrink = min(1, 3840 / (area.width * scale))
        let size = CGSize(width: (area.width * scale * shrink / 2).rounded(.down) * 2, height: (area.height * scale * shrink / 2).rounded(.down) * 2)
        let mic = options["mic"] as? String ?? ""
        let sound = options["sound"] as? Bool ?? true
        takes = try Takes(url) { [fps, camera] in try Take($0, size: size, fps: fps, sounds: (sound ? ["system"] : []) + (mic.isEmpty ? [] : ["mic"]), camera: camera != nil) }
        takes.swapped = { [weak self] in self?.carried($0, $1, $2) }
        takes.stuck = { [weak self] in self?.finish(because: explain($0)) }
        camera?.watch { [weak self] in self?.takes.now.face?.see($0, $1) }
        lookFace(0)
        let wanted = SCStreamConfiguration()
        if target.kind == .window { (wanted.scalesToFit, wanted.ignoreShadowsSingleWindow) = (true, true) } else {
            wanted.sourceRect = CGRect(x: area.minX - screen.frame.minX, y: screen.frame.maxY - area.maxY, width: area.width, height: area.height)
        }
        (wanted.width, wanted.height, wanted.showsCursor, wanted.capturesAudio, wanted.excludesCurrentProcessAudio) = (Int(size.width), Int(size.height), drawn, sound, true)
        (wanted.minimumFrameInterval, wanted.queueDepth, wanted.pixelFormat, wanted.sampleRate, wanted.channelCount) = (CMTime(value: 1, timescale: CMTimeScale(fps)), 6, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, 48000, 2)
        let (first, out) = try await filter()
        hidden = out
        let stream = SCStream(filter: first, configuration: wanted, delegate: self)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: DispatchQueue(label: "screen"))
        if sound { try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: DispatchQueue(label: "sound")) }
        if !mic.isEmpty { voice = try Voice(mic) { [weak self] in self?.movie.sound("mic", $0) } }
        try await stream.startCapture()
        self.stream = stream
        // 先写一份：录到一半程序没了，剪辑台也知道有几条声音、摄像头在哪
        try save(takes.now)
        timers = [
            .scheduledTimer(withTimeInterval: 1 / 60, repeats: true) { [weak self] _ in
                guard let self, !self.movie.paused else { return }
                self.trace.look(self.movie.now(), self.place)
                self.lookFace(self.movie.now())
            },
            // 录的时候才打开的提词器也要躲开
            .scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.target.kind != .window, let (next, ids) = try? await self.filter(), ids != self.hidden else { return }
                    self.hidden = ids
                    try? await self.stream?.updateContentFilter(next)
                }
            },
        ]
        monitors = [
            NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] event in
                guard let self, !self.movie.paused else { return }
                let (x, y) = self.place(NSEvent.mouseLocation)
                self.trace.clicks.append([self.movie.now(), x, y, event.type == .leftMouseDown ? 0 : 1])
            },
            NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, !self.movie.paused, let text = combo(event) else { return }
                self.trace.keys.append([self.movie.now(), text])
            },
        ].compactMap { $0 }
    }
    private func lookFace(_ t: Double) {
        if let camera { trace.face(t, placed(camera.window.frame, in: area, inside: inside) + [camera.round ? 1 : 0]) }
    }
    private func save(_ take: Take) throws {
        try JSONSerialization.data(withJSONObject: take.trace.json(size: area.size, scale: screen.backingScaleFactor, chapters: take.movie.chapters, drawn: drawn, fps: fps)).write(to: traceFile(take.url))
    }
    func pause(_ yes: Bool) { takes.now.pause(yes, at: CMClockGetTime(CMClockGetHostTimeClock())) }
    /// 写文件出了错，已经换了一个文件接着录。马上说，旧的在后面收好。
    private func carried(_ old: Take, _ new: Take, _ host: CMTime) {
        lookFace(0)
        try? save(new)
        parts.append(old.url)
        controls?.warn(say("之前的内容已保存，正在录入新文件", "Earlier video is saved. Now recording to a new file."))
        tell(["part": old.url.path, "path": new.url.path, "paused": new.movie.paused, "at": 0])
        settling.enter()
        old.finish(at: host) { [self] error in
            _ = settle(old, error)
            settling.leave()
        }
    }
    func stream(_: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of kind: SCStreamOutputType) {
        guard CMSampleBufferDataIsReady(buffer) else { return }
        if kind == .audio { return movie.sound("system", buffer) }
        let info = (CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first
        guard info?[.status] as? Int == SCFrameStatus.complete.rawValue else { return }
        if target.kind == .window, let info { follow(info, buffer) }
        takes.now.video(buffer)
    }
    /// 每一帧都带着窗口现在在哪、画在了画面的哪一块。
    private func follow(_ info: [SCStreamFrameInfo: Any], _ buffer: CMSampleBuffer) {
        let rect = { (key: SCStreamFrameInfo) in (info[key] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) } }
        guard let there = rect(.screenRect), let drawn = rect(.contentRect), there.width > 0, drawn.width > 0, let image = CMSampleBufferGetImageBuffer(buffer) else { return }
        let scale = info[.scaleFactor] as? CGFloat ?? screen.backingScaleFactor
        let whole = CGSize(width: CGFloat(CVPixelBufferGetWidth(image)) / scale, height: CGFloat(CVPixelBufferGetHeight(image)) / scale)
        let next = CGRect(x: drawn.minX / whole.width, y: drawn.minY / whole.height, width: drawn.width / whole.width, height: drawn.height / whole.height)
        DispatchQueue.main.async { (self.area, self.inside) = (flip(there), next) }
    }
    /// 磁盘剩得不多先说一声，几乎没有了就不开始。
    private func enoughRoom() throws {
        let folder = try readyFolder()
        guard let left = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage else { return }
        let scale = screen.backingScaleFactor
        // 有摄像头的，合好的和没合的各存一份
        let minutes = minutesLeft(left, area.width * scale * area.height * scale, fps) / (camera == nil ? 1 : 2)
        if minutes < 1 { throw Problem("磁盘空间不足，无法录制", "Not enough disk space to record") }
        if minutes < 10 { tell(["said": say("磁盘空间不足，大约还能录制 \(minutes) 分钟", "Disk space is low. About \(minutes) min of recording left.")]) }
    }
    /// 屏幕拔掉、权限被收回：已经录的照样收好。
    func stream(_: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { self.finish(because: explain(error)) }
    }
    private func close() {
        timers.forEach { $0.invalidate() }
        monitors.forEach { NSEvent.removeMonitor($0) }
        voice?.stop()
        stream?.stopCapture { _ in }
    }
    /// 旁边的几份写好，声音合好。写坏的只要前面的放得出来就留着；一点都放不出来是 `false`。
    private func settle(_ take: Take, _ error: Error?) -> Bool {
        let url = take.url
        guard error == nil || take.plays else {
            try? save(take)
            if !there(url) { partners(url).forEach { try? FileManager.default.removeItem(at: $0) } }
            return false
        }
        do {
            // 直接用的，两条声音合成一条。有摄像头的一会儿合画面时一起合，分开的那份留着
            if drawn, !there(faceFile(url)), AVURLAsset(url: url).tracks(withMediaType: .audio).count > 1 {
                let made = url.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).mp4")
                try mixSounds(url, to: made)
                if !take.movie.chapters.isEmpty { try addChapters(made, take.movie.chapters) }
                _ = try FileManager.default.replaceItemAt(url, withItemAt: made)
                take.trace.sounds = ["both"]
            }
            try save(take)
            try keepScreen(url)
        } catch { tell(["problem": explain(error)]) }
        markOurs(url)
        return true
    }
    func finish(because: String = "") {
        guard !ending else { return }
        ending = true
        takes.over = true
        let end = CMClockGetTime(CMClockGetHostTimeClock())
        close()
        let take = takes.now, url = take.url
        take.finish(at: end) { [self] error in
            settling.wait()
            guard settle(take, error) else {
                give(up: say("未能完成录像：", "Couldn’t finish the recording: ") + (error.map(explain) ?? "") + (there(url) ? say("。已录制的部分保存在 ", ". Everything recorded so far is saved at ") + url.path : ""))
            }
            // 不进剪辑台的，合好了才交出去。要剪的先去剪，工具在后面合
            if there(faceFile(url)), drawn {
                tell(["making": true, "at": take.movie.now(end)])
                do { try joinFace(url) { at in DispatchQueue.main.async { controls?.making(at) } } } catch {
                    tell(["problem": say("未能将摄像头画面合成到视频中，打开“剪辑”仍可找到：", "Couldn’t add the camera to the video. It’s still available in the editor: ") + explain(error)])
                }
            }
            let why = because.isEmpty ? error.map(explain) ?? "" : because
            tell(["file": url.path, "because": why])
            DispatchQueue.main.async { finished(url, why) }
        }
    }
    /// 不要这一段：收好再放进废纸篓，点错了还找得回来。中间换过文件的，一起走。
    func shelve(_ then: @escaping () -> Void) {
        guard !ending else { return }
        ending = true
        takes.over = true
        let end = CMClockGetTime(CMClockGetHostTimeClock())
        close()
        let take = takes.now
        take.finish(at: end) { [self] _ in
            settling.wait()
            for url in parts + [take.url] { ([url] + partners(url)).filter(there).forEach { try? FileManager.default.trashItem(at: $0, resultingItemURL: nil) } }
            DispatchQueue.main.async(execute: then)
        }
    }
}
/// 照写文件时的码率估，还能录几分钟。
func minutesLeft(_ bytes: Int64, _ pixels: CGFloat, _ fps: Int) -> Int { Int(Double(bytes) / (min(60_000_000, max(3_000_000, Double(pixels) * Double(fps) * 0.09)) / 8) / 60) }
extension CGRect { var area: CGFloat { isNull ? 0 : width * height } }

/// 控制条和菜单栏图标：录了多久、麦克风有没有声音、暂停、记章节、停。
final class Controls: NSObject {
    let window = Cover(.zero, level: .statusBar)
    /// 用户自己放了工具的图标，就在那个上面写时间，这里不再放一个。
    private let item: NSStatusItem?
    private let (time, meter, note) = (NSTextField(labelWithString: "0:00"), Meter(), NSTextField(labelWithString: ""))
    private var pauseButton: Knob!
    private let stack: NSStackView
    private var timer: Timer?
    init(mic: Bool, bar: Bool, on screen: NSScreen) {
        item = bar ? nil : NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        (time.font, time.textColor) = (.monospacedDigitSystemFont(ofSize: 14, weight: .semibold), .white)
        (note.font, note.textColor, note.isHidden) = (.systemFont(ofSize: 12, weight: .medium), .systemOrange, true)
        meter.isHidden = !mic
        meter.setAccessibilityLabel(say("麦克风音量", "Microphone level"))
        let pause = Knob("pause.fill", name: say("暂停", "Pause")) { _ in controls?.pause() }
        let more = Knob("ellipsis", name: say("更多", "More")) { view in
            let menu = controls?.menu(short: true) ?? NSMenu()
            menu.popUp(positioning: nil, at: NSPoint(x: 0, y: view.isFlipped ? -8 - menu.size.height : view.bounds.height + 8 + menu.size.height), in: view)
        }
        let stop = Knob("stop.circle.fill", say("停止", "Stop"), name: say("停止", "Stop")) { _ in controls?.end() }
        stop.contentTintColor = .systemRed
        let made = glassBar([time, meter, note, pause, Knob("bookmark", name: say("添加章节", "Add chapter")) { _ in controls?.mark() }, more, stop])
        stack = made.1
        super.init()
        pauseButton = pause
        window.contentView = made.0
        (window.isMovableByWindowBackground, window.hasShadow, window.becomesKeyOnlyIfNeeded) = (true, true, true)
        fit(at: CGPoint(x: screen.visibleFrame.midX, y: screen.visibleFrame.minY + 28))
        window.orderFrontRegardless()
        item?.button?.imagePosition = .imageLeading
        item?.button?.contentTintColor = .systemRed
        item?.button?.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        item?.menu = menu(short: false)
        timer = .scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.show() }
    }
    private func fit(at middle: CGPoint) {
        let size = stack.fittingSize
        window.setFrame(CGRect(x: (middle.x - size.width / 2).rounded(), y: middle.y, width: size.width, height: size.height), display: true)
        stack.frame = CGRect(origin: .zero, size: size)
    }
    /// 在控制条上写一会儿要紧的话。
    func warn(_ text: String) { warned = (text, Date().addingTimeInterval(12)) }
    private var warned: (text: String, till: Date)?
    /// 录完了，正在把摄像头合进画面。
    func making(_ at: Double) {
        timer?.invalidate()
        let text = say("正在合成摄像头画面 ", "Adding the camera to the video ") + "\(Int(at * 100))%"
        guard note.stringValue != text else { return }
        stack.views.forEach { $0.isHidden = $0 !== note }
        (note.textColor, note.stringValue, note.isHidden) = (.white, text, false)
        item?.button?.image = nil
        item?.button?.title = "\(Int(at * 100))%"
        item?.menu = nil
        stack.edgeInsets.right = 16
        fit(at: CGPoint(x: window.frame.midX, y: window.frame.minY))
    }
    private func menu(short: Bool) -> NSMenu {
        let menu = NSMenu()
        if !short {
            menu.addItem(Choice(say("停止录屏", "Stop recording"), "stop.circle") { [weak self] in self?.end() })
            menu.addItem(Choice(say("暂停或继续", "Pause or resume"), "playpause") { [weak self] in self?.pause() })
            menu.addItem(Choice(say("添加章节", "Add chapter"), "bookmark") { [weak self] in self?.mark() })
            menu.addItem(.separator())
        }
        menu.addItem(Choice(say("重新录制（这一段移到废纸篓）", "Start over (moves this one to the Trash)"), "arrow.counterclockwise") { [weak self] in self?.again() })
        menu.addItem(Choice(say("放弃这一段（移到废纸篓）", "Discard (moves it to the Trash)"), "trash") { [weak self] in self?.discard() })
        return menu
    }
    private func show() {
        guard let recorder, recorder.movie != nil else { return }
        let (s, paused) = (Int(recorder.movie.now()), recorder.movie.paused)
        let text = String(format: "%d:%02d", s / 60, s % 60)
        if time.stringValue != text { time.stringValue = text; item?.button?.title = text; fit(at: CGPoint(x: window.frame.midX, y: window.frame.minY)) }
        item?.button?.image = NSImage(systemSymbolName: paused ? "pause.circle" : "record.circle", accessibilityDescription: say("正在录屏", "Recording"))
        pauseButton.show(paused ? "play.fill" : "pause.fill")
        pauseButton.toolTip = paused ? say("继续", "Resume") : say("暂停", "Pause")
        meter.value = loud(recorder.voice?.level ?? -160)
        // 录了五秒，麦克风一点声音都没有过
        let silent = recorder.voice.map { s >= 5 && $0.most < -60 } ?? false
        let words = warned.map { $0.till > Date() ? $0.text : "" } ?? ""
        let warning = !words.isEmpty ? words : silent ? say("麦克风没有声音", "The microphone is silent") : ""
        if note.stringValue != warning {
            (note.stringValue, note.isHidden) = (warning, warning.isEmpty)
            fit(at: CGPoint(x: window.frame.midX, y: window.frame.minY))
        }
        recorder.movie.check()
    }
    func end() { recorder?.finish() }
    func pause() {
        guard let recorder, !recorder.ending else { return }
        recorder.pause(!recorder.movie.paused)
        tell(["paused": recorder.movie.paused, "at": recorder.movie.now()])
    }
    func mark() {
        guard let recorder, !recorder.ending else { return }
        recorder.movie.mark(say("第 \(recorder.movie.chapters.count + 1) 段", "Chapter \(recorder.movie.chapters.count + 1)"))
        tell(["said": say("已添加章节", "Chapter added")])
    }
    func again() {
        guard let old = recorder, !old.ending else { return }
        recorder = nil
        old.shelve {
            tell(["over": true, "said": say("刚才的录像已移到废纸篓", "The last take was moved to the Trash")])
            // 窗口挪过了，从现在的地方录
            begin(Target(kind: old.target.kind, area: old.area, window: old.target.window), old.options)
        }
    }
    func discard() {
        guard let old = recorder, !old.ending else { return }
        recorder = nil
        old.shelve {
            tell(["over": true, "said": say("录像已移到废纸篓", "The recording was moved to the Trash")])
            exit(0)
        }
    }
    func close() {
        timer?.invalidate()
        window.orderOut(nil)
        item.map(NSStatusBar.system.removeStatusItem)
    }
}
var recorder: Recorder?
var controls: Controls?
var cameraWindow: FaceWindow?
var ready: Ready?
private let count = Countdown()
private let cards = Cards { _, shot in tell(["edit": shot.file.path]) }

/// 倒计时。这几秒按 `Esc`、点数字、再按一次录屏的键，都能不录。
final class Countdown {
    private let window = Cover(.zero, level: .statusBar)
    private let (number, hint) = (NSTextField(labelWithString: ""), NSTextField(labelWithString: say("按 Esc 取消", "Press Esc to cancel")))
    private let keys = LooseKeys()
    private var (timer, left): (Timer?, Int) = (nil, 0)
    var running: Bool { timer != nil }
    func start(_ seconds: Int, over middle: CGPoint, _ then: @escaping () -> Void) {
        guard seconds > 0 else { return then() }
        let (glass, stack) = face(seconds)
        window.contentView = glass
        left = seconds
        let show = { [self] in
            number.stringValue = "\(left)"
            let size = glass.frame.size
            window.setFrame(CGRect(x: (middle.x - size.width / 2).rounded(), y: (middle.y - size.height / 2).rounded(), width: size.width, height: size.height), display: true)
            stack.frame = CGRect(origin: .zero, size: size)
        }
        show()
        window.orderFrontRegardless()
        glass.addGestureRecognizer(NSClickGestureRecognizer(target: self, action: #selector(cancel)))
        keys.hold(["esc"]) { [weak self] _ in self?.cancel() }
        timer = .scheduledTimer(withTimeInterval: 1, repeats: true) { [self] _ in
            left -= 1
            if left > 0 { return show() }
            close()
            // 等数字真的从屏幕上走了再开始
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: then)
        }
    }
    func face(_ seconds: Int) -> (NSVisualEffectView, NSStackView) {
        (number.font, number.alignment, number.textColor) = (.monospacedDigitSystemFont(ofSize: 72, weight: .semibold), .center, .white)
        (hint.font, hint.textColor) = (.systemFont(ofSize: 13, weight: .medium), NSColor.white.withAlphaComponent(0.8))
        let (glass, stack) = glassBar([number, hint])
        (stack.orientation, stack.spacing, stack.edgeInsets) = (.vertical, 2, NSEdgeInsets(top: 14, left: 34, bottom: 18, right: 34))
        number.stringValue = "\(seconds)"
        glass.frame = CGRect(x: 0, y: 0, width: 180, height: 142)
        stack.frame = glass.bounds
        return (glass, stack)
    }
    private func close() {
        timer?.invalidate()
        timer = nil
        keys.release()
        window.orderOut(nil)
    }
    @objc func cancel() {
        guard running else { return }
        close()
        tell(NSNull())
        exit(0)
    }
}

func begin(_ target: Target, _ options: [String: Any]) {
    count.start(options["wait"] as? Int ?? 3, over: CGPoint(x: target.area.midX, y: target.area.midY)) {
        let next = Recorder(target, options, camera: cameraWindow)
        controls = controls ?? Controls(mic: !(options["mic"] as? String ?? "").isEmpty, bar: options["bar"] as? Bool ?? false, on: next.screen)
        Task { @MainActor in
            do {
                try await next.start()
                recorder = next
                tell(["began": true, "path": next.movie.url.path])
            } catch { give(up: explain(error)) }
        }
    }
}
/// 录完了：要留小图的留一张在角上，别的就走。
func finished(_ url: URL, _ because: String) {
    controls?.close()
    cameraWindow?.close()
    recorder = nil
    if lastOptions["after"] as? String == "edit" { exit(0) }
    guard let (image, seconds) = first(url) else { tell(["said": say("已保存", "Saved")]); exit(0) }
    cards.buttons = "csad"
    cards.seconds = 8
    var shot = CardShot(file: url, kept: true, frame: [], said: because.isEmpty ? String(format: "%d:%02d", Int(seconds) / 60, Int(seconds) % 60) : say("已停止于 ", "Stopped at ") + String(format: "%d:%02d", Int(seconds) / 60, Int(seconds) % 60))
    (shot.film, shot.partners) = (image, partners(url))
    do { try cards.add(shot) } catch { exit(0) }
}
private var lastOptions: [String: Any] = [:]
/// 封面和多长。
func first(_ url: URL) -> (CGImage, Double)? {
    let asset = AVURLAsset(url: url)
    let maker = AVAssetImageGenerator(asset: asset)
    (maker.appliesPreferredTrackTransform, maker.maximumSize) = (true, CGSize(width: 640, height: 640))
    let seconds = asset.duration.isNumeric ? asset.duration.seconds : 0
    return (try? maker.copyCGImage(at: CMTime(seconds: min(1, seconds / 2), preferredTimescale: 600), actualTime: nil)).map { ($0, seconds) }
}
/// 不经过开录前那条时，权限和摄像头小窗在这里备好。
func prepare(_ options: [String: Any], _ then: @escaping () -> Void) {
    let camera = options["camera"] as? String ?? ""
    let look = {
        guard !camera.isEmpty else { return then() }
        needDevice(.video) { problem in
            do { if let problem { throw problem }; cameraWindow = try FaceWindow(id: camera) } catch { give(up: explain(error)) }
            then()
        }
    }
    (options["mic"] as? String ?? "").isEmpty ? look() : needDevice(.audio) { problem in problem.map { give(up: $0.text) }; look() }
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
    return ["path": url.path, "at": Int((made?.timeIntervalSince1970 ?? 0) * 1000), "size": size(url) + partners(url).map(size).reduce(0, +), "bare": needsFace(url), "seconds": asset.duration.isNumeric ? asset.duration.seconds : 0, "width": Int(abs(shape.width)), "height": Int(abs(shape.height))]
}
func clips() throws -> [URL] { try library(["mp4", "mov", "m4v"]) }
/// 开头常常是空桌面，取一秒处的；不到两秒的取中间。读不出来是空的。
func cover(_ url: URL) -> String {
    let jpeg = first(url).flatMap { NSBitmapImageRep(cgImage: $0.0).representation(using: .jpeg, properties: [.compressionFactor: 0.8]) }
    return jpeg.map { "data:image/jpeg;base64," + $0.base64EncodedString() } ?? ""
}
/// 改名，扩展名不变。返回新的位置。
func rename(_ url: URL, to name: String) throws -> URL {
    let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains(":") else { throw Problem("名称不能为空，不能以点开头，也不能包含斜杠和冒号", "The name can’t be empty, start with a period, or contain slashes or colons") }
    let next = url.deletingLastPathComponent().appendingPathComponent("\(name).\(url.pathExtension)")
    if next == url { return url }
    // 只改大小写时，系统会说“已经有了”，其实就是它自己
    let same = next.path.lowercased() == url.path.lowercased()
    guard same || !there(next) else { throw Problem("已有名为“\(name)”的录像", "There’s already a recording named “\(name)”") }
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
case "carry": do { try carry(arguments[1]) } catch { give(up: explain(error)) }
case "twins": do { try twins(arguments[1], die: arguments.contains("die"), big: arguments.contains("big"), join: arguments.contains("join")) } catch { give(up: explain(error)) }
case "faces": do { try faces(arguments[1]) } catch { give(up: explain(error)) }
case "record":
    NSApplication.shared.setActivationPolicy(.accessory)
    listen({ (message: [String: Any]) in
        switch message["do"] as? String {
        case "start":
            do { try needScreen() } catch { give(up: explain(error)) }
            lastOptions = message
            let kind = Scope(rawValue: message["what"] as? String ?? "") ?? .area
            let next = Ready(kind, message) { target, options in lastOptions = options; begin(target, options) }
            // 再录上次的，不用再问
            if message["quick"] as? Bool == true, kind != .window, !next.target.area.isEmpty { return prepare(message) { begin(next.target, message) } }
            ready = next
            next.open()
        case "stop": if let ready, recorder == nil, !count.running { ready.leave() } else if count.running { count.cancel() } else { recorder?.finish() }
        case "again": controls?.again()
        case "discard": controls?.discard()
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
