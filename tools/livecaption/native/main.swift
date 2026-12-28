import AVFoundation
import AppKit

struct Options { var (source, language, to, size, through) = ("system", "en-US", "zh-Hans", 22.0, false) }
var options = Options()

/// 字幕条：上面原文，下面译文。能拖，也能让鼠标穿过去。
final class Subtitle {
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
    func lay() {
        first.font = .systemFont(ofSize: options.size, weight: .medium)
        second.font = .systemFont(ofSize: options.size, weight: .medium)
        second.isHidden = options.to.isEmpty
        window.ignoresMouseEvents = options.through
        let size = CGSize(width: min(900, mouseScreen.visibleFrame.width * 0.7), height: options.size * (options.to.isEmpty ? 1 : 2) * 2.7 + 26)
        let area = mouseScreen.visibleFrame
        let at = window.isVisible ? window.frame.origin : CGPoint(x: area.midX - size.width / 2, y: area.minY + 40)
        window.setFrame(CGRect(origin: at, size: size), display: true)
        window.contentView?.subviews.first?.frame = CGRect(origin: .zero, size: size)
        window.orderFrontRegardless()
    }
    func show(_ text: String) { first.stringValue = String(text.suffix(160)) }
    func translated(_ text: String) { second.stringValue = String(text.suffix(160)) }
}
let strip = Subtitle()
var ears: Ears?
var stopSource: () -> Void = {}
var (sure, turn) = ("", 0)
var (queue, translating): ([String], Bool) = ([], false)
/// 定下来的句子一句一句翻；来不及就几句并一起。
func next() {
    guard !translating, !queue.isEmpty, !options.to.isEmpty else { return }
    let text = queue.joined(separator: " ")
    (queue, translating) = ([], true)
    translate([text], from: options.language, to: options.to) { result in
        translating = false
        switch result {
        case .success(let out): strip.translated(out[0])
        case .failure(let error): strip.translated(explain(error)); if options.to.prefix(2) == options.language.prefix(2) { queue = [] }
        }
        next()
    }
}
func fail(_ error: Error) { give(up: explain(error)) }
func begin() {
    turn += 1
    let mine = turn
    stopSource()
    ears?.cancel()
    (sure, queue) = ("", [])
    strip.lay()
    strip.show(say("正在听", "Listening"))
    strip.translated("")
    let listener = Ears(options.language) { line, isSure in
        guard mine == turn else { return }
        strip.show(tidy(sure + line.text))
        guard isSure else { return }
        sure = line.text
        if options.to.prefix(2) != options.language.prefix(2) { queue.append(line.text); next() }
    }
    ears = listener
    Task { @MainActor in
        do {
            try await listener.start { part in DispatchQueue.main.async { strip.show(say("第一次用，正在下载语言包 ", "Downloading the language ") + "\(Int(part * 100))%") } }
            guard mine == turn else { return }
            strip.show(say("正在听", "Listening"))
            if options.source == "mic" {
                needMic { problem in
                    if let problem { return fail(problem) }
                    do {
                        let mic = try Mic(nil) { buffer, _, _ in listener.feed(buffer) }
                        mic.start()
                        stopSource = { mic.stop() }
                    } catch { fail(error) }
                }
                return
            }
            guard #available(macOS 14.2, *) else { return fail(Problem("听系统声音要 macOS 14.2 以上", "Hearing computer audio needs macOS 14.2 or later")) }
            var only: [AudioObjectID]?
            if options.source != "system" {
                only = soundings().filter { owner(of: $0)?.bundleIdentifier == options.source }.map(\.object)
                if only!.isEmpty { return fail(Problem("这个应用现在没有声音。先让它播放，再打开字幕", "That app isn’t playing anything. Start playback, then turn captions on")) }
            }
            var quiet = Date()
            let tap = try SoundTap(only: only) { buffer, _, _ in
                if loudness(buffer) > -120 { quiet = Date() } else if Date().timeIntervalSince(quiet) > 8 {
                    quiet = .distantFuture
                    DispatchQueue.main.async { strip.show(say("没有听到声音。如果正在播放，看看系统设置里的“录屏与系统录音”权限", "No sound yet. If something is playing, check Screen & System Audio Recording in System Settings")) }
                }
                if let own = copied(buffer) { listener.feed(own) }
            }
            stopSource = { tap.stop() }
        } catch { fail(error) }
    }
}
switch CommandLine.arguments.dropFirst().first {
case "languages": Task { tell(await hearable()); exit(0) }; dispatchMain()
case "apps":
    let apps = Dictionary(soundings().filter(\.out).compactMap { owner(of: $0) }.map { ($0.bundleIdentifier ?? "", $0.localizedName ?? "") }, uniquingKeysWith: { a, _ in a })
    tell(apps.sorted { $0.value < $1.value }.map { ["id": $0.key, "name": $0.value] })
    exit(0)
default: break
}
listen { message in
    if message["do"] as? String == "through" { options.through.toggle(); strip.lay(); return tell(["through": options.through]) }
    let old = options
    options = Options(source: message["source"] as? String ?? "system", language: message["language"] as? String ?? "en-US", to: message["to"] as? String ?? "", size: message["size"] as? Double ?? 22, through: old.through)
    // 只改了大小或译成什么，不用重新听
    ears != nil && old.source == options.source && old.language == options.language ? strip.lay() : begin()
}
stay()
