// 实时字幕：一条能拖的字幕，上面原文，下面译文；也能让鼠标穿过去。
import AppKit
import AVFoundation
import CoreAudio

private final class Subtitle {
    let window = Cover(.zero, level: .statusBar)
    private let (first, second) = (NSTextField(wrappingLabelWithString: ""), NSTextField(wrappingLabelWithString: ""))
    init() {
        let stack = NSStackView(views: [first, second])
        (stack.orientation, stack.alignment, stack.spacing) = (.vertical, .centerX, 6)
        stack.edgeInsets = NSEdgeInsets(top: 10, left: 20, bottom: 12, right: 20)
        let back = NSView()
        back.wantsLayer = true
        back.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.72).cgColor
        back.layer?.cornerRadius = 14
        stack.autoresizingMask = [.width, .height]
        back.addSubview(stack)
        for (field, color) in [(first, NSColor.white), (second, NSColor.systemYellow)] { (field.textColor, field.alignment, field.maximumNumberOfLines, field.lineBreakMode) = (color, .center, 2, .byTruncatingHead) }
        window.contentView = back
        window.isMovableByWindowBackground = true
    }
    func lay(size: Double, translated: Bool, through: Bool) {
        first.font = .systemFont(ofSize: size, weight: .medium)
        second.font = .systemFont(ofSize: size, weight: .medium)
        second.isHidden = !translated
        window.ignoresMouseEvents = through
        let area = mouseScreen.visibleFrame
        let whole = CGSize(width: min(900, area.width * 0.7), height: size * (translated ? 2 : 1) * 2.7 + 26)
        // 开着的留在用户拖到的地方
        let at = window.isVisible ? window.frame.origin : CGPoint(x: area.midX - whole.width / 2, y: area.minY + 40)
        window.setFrame(CGRect(origin: at, size: whole), display: true)
        window.contentView?.subviews.first?.frame = CGRect(origin: .zero, size: whole)
        window.orderFrontRegardless()
    }
    func show(_ text: String) { first.stringValue = String(text.suffix(160)) }
    func translated(_ text: String) { second.stringValue = String(text.suffix(160)) }
}

/// 听哪里、说的什么语言开始时定；译成什么、多大、穿不穿过去能随时换。
final class Captions {
    private let job: Job
    private let strip = Subtitle()
    private let (from, language): (String, String)
    private var (to, size, through) = ("", 22.0, false)
    private var ears: Ears!
    private var silence: () -> Void = {}
    private var last = ""
    private var (queue, translating): ([String], Translating?) = ([], nil)

    static func open(_ job: Job) throws {
        let one = Captions(job, try job.text("from"), job.data["language"] as? String ?? "en-US")
        one.take(job.data["now"] as? [String: Any] ?? [:])
        job.onTell = { one.take($0) }
        job.onStop = { one.close() }
        one.strip.show(one.listening)
        one.start()
    }
    private init(_ job: Job, _ from: String, _ language: String) {
        (self.job, self.from, self.language) = (job, from, language)
        ears = Ears(language) { [weak self] in self?.heard($0, $1) }
    }
    private var listening: String { job.words("正在聆听", "Listening") }
    private func take(_ now: [String: Any]) {
        if let next = now["to"] as? String { to = next; if next.isEmpty { queue = [] } }
        if let next = now["size"] as? Double { size = min(max(next, 12), 60) }
        if let next = now["through"] as? Bool { through = next }
        strip.lay(size: size, translated: !to.isEmpty, through: through)
    }
    private func close() {
        silence()
        silence = {}
        ears.cancel()
        translating?.stop()
        strip.window.orderOut(nil)
    }
    private func heard(_ line: Line, _ sure: Bool) {
        guard !job.stopped else { return }
        strip.show(tidy(last + line.text))
        guard sure else { return }
        last = line.text
        if to.prefix(2) != language.prefix(2) { queue.append(line.text); next() }
    }
    /// 定下来的句子一句一句翻；来不及就几句并一起。
    private func next() {
        guard translating == nil, !queue.isEmpty, !to.isEmpty, !job.stopped else { return }
        let text = queue.joined(separator: " ")
        queue = []
        var made = ""
        let one = Translating([text], from: language, to: to, download: true) { made = $1 } done: { [weak self] error in
            // 可能还没从 `init` 里出来
            DispatchQueue.main.async {
                guard let self else { return }
                self.translating = nil
                self.strip.translated(error.map { self.trouble(codeOf($0)) } ?? made)
                self.next()
            }
        }
        translating = one
    }
    private func trouble(_ code: String) -> String {
        switch code {
        case "unsupported:translate.old": return job.words("系统自带的翻译需要 macOS 15 或更高版本", "The built-in translator needs macOS 15 or later")
        case "unsupported:translate.pair": return job.words("系统不支持这两种语言互译", "macOS can’t translate between these languages")
        case "failed:translate.canceled": return job.words("语言包未下载", "The languages weren’t downloaded")
        default: return job.words("这一句翻译失败", "Couldn’t translate that line")
        }
    }
    private func start() {
        Task { @MainActor in
            do {
                try await ears.start { [job, strip] part in DispatchQueue.main.async { if !job.stopped { strip.show(job.words("首次使用，正在下载语言包 ", "Downloading the language ") + "\(Int(part * 100))%") } } }
                guard !job.stopped else { return ears.cancel() }
                strip.show(listening)
                if from == "mic" {
                    needMic { [self] problem in
                        guard !job.stopped else { return }
                        do {
                            if let problem { throw problem }
                            let mic = try Mic(nil) { [ears] buffer, _, _ in ears?.feed(buffer) }
                            DispatchQueue.global().async { mic.start() }
                            silence = mic.stop
                        } catch { job.fail(codeOf(error)) }
                    }
                    return
                }
                guard #available(macOS 14.2, *) else { throw Trouble("unsupported:macos 14.2") }
                if from != "system", !soundings().contains(where: { owner(of: $0)?.bundleIdentifier == from }) { throw Trouble("gone:audio.app") }
                var quiet = Date()
                let ear = try Following(from == "system" ? nil : from) { [weak self] buffer, _ in
                    guard let self else { return }
                    if loudness(buffer) > -120 { quiet = Date() } else if Date().timeIntervalSince(quiet) > 8 {
                        quiet = .distantFuture
                        DispatchQueue.main.async { if !self.job.stopped { self.strip.show(self.job.words("没有检测到声音。如果正在播放，请检查系统设置中的“录屏与系统录音”权限", "No sound yet. If something is playing, check Screen & System Audio Recording in System Settings")) } }
                    }
                    if let own = copied(buffer) { ears.feed(own) }
                }
                silence = ear.stop
            } catch { job.fail(codeOf(error)) }
        }
    }
}
