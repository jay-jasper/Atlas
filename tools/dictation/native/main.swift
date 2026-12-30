import AVFoundation
import AppKit
import Carbon

/// 听的时候浮着的小条：音量、听到的字。能拖，记住放哪。
final class Pill {
    private let window = Cover(CGRect(x: 0, y: 0, width: 300, height: 44), level: .statusBar)
    private let (words, meter) = (NSTextField(labelWithString: ""), NSLevelIndicator())
    init() {
        let glass = NSVisualEffectView(frame: window.frame)
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 22
        glass.layer?.masksToBounds = true
        (meter.minValue, meter.maxValue, meter.warningValue, meter.criticalValue, meter.levelIndicatorStyle) = (0, 10, 11, 11, .continuousCapacity)
        meter.setAccessibilityLabel(say("麦克风音量", "Microphone level"))
        (words.lineBreakMode, words.font) = (.byTruncatingHead, .systemFont(ofSize: 13))
        words.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let mark = NSImageView(image: NSImage(systemSymbolName: "mic.fill", accessibilityDescription: say("正在听", "Listening"))!)
        mark.contentTintColor = .systemRed
        let stack = NSStackView(views: [mark, meter, words])
        (stack.edgeInsets, stack.spacing) = (NSEdgeInsets(top: 0, left: 16, bottom: 0, right: 16), 10)
        meter.widthAnchor.constraint(equalToConstant: 44).isActive = true
        stack.frame = glass.bounds
        stack.autoresizingMask = [.width, .height]
        glass.addSubview(stack)
        (window.contentView, window.isMovableByWindowBackground, window.hasShadow) = (glass, true, true)
    }
    func show(at saved: [Double]?) {
        words.stringValue = say("正在听", "Listening")
        let area = mouseScreen.visibleFrame
        var at = CGPoint(x: area.midX - 150, y: area.minY + 40)
        if let saved, saved.count == 2, NSScreen.screens.contains(where: { $0.visibleFrame.contains(CGPoint(x: saved[0] + 20, y: saved[1] + 20)) }) { at = CGPoint(x: saved[0], y: saved[1]) }
        window.setFrameOrigin(at)
        window.orderFrontRegardless()
        placed = at
    }
    private var placed = CGPoint.zero
    func level(_ db: Float) { meter.doubleValue = Double(max(0, (db + 50) / 5)) }
    func words_(_ text: String) { if !text.isEmpty { words.stringValue = text } }
    func hide() {
        guard window.isVisible else { return }
        window.orderOut(nil)
        if window.frame.origin != placed { tell(["place": [window.frame.minX, window.frame.minY]]) }
    }
}

final class Dictation {
    private let pill = Pill()
    private var (mic, ears): (Mic?, Ears?)
    private var (sure, maybe) = ("", "")
    private var (busy, cancelled) = (false, false)
    private(set) var listening = false
    private var began = Date()
    /// 识别还没准备好时先攒着，头几个字才不会丢。
    private var waiting: [AVAudioPCMBuffer]? = []
    private let lock = NSLock()

    func start() {
        guard !busy else { return }
        // 密码框里不听也不打
        if IsSecureEventInputEnabled() { return tell(["problem": say("正在输密码，先不听", "A password field is active, so dictation is off")]) }
        (busy, listening, cancelled, sure, maybe, waiting, began) = (true, true, false, "", "", [], Date())
        needMic { [self] problem in
            if let problem { (busy, listening) = (false, false); return tell(["problem": problem.text]) }
            guard listening else { busy = false; return }
            do {
                let next = Ears(options.language, hints: options.hints) { [weak self] line, isSure in
                    guard let self else { return }
                    if isSure { self.sure += line.text; self.maybe = "" } else { self.maybe = line.text }
                    self.pill.words_(tidy(self.sure + self.maybe))
                }
                ears = next
                mic = try Mic(options.mic.isEmpty ? nil : options.mic) { [weak self] buffer, db, _ in
                    guard let self else { return }
                    DispatchQueue.main.async { self.pill.level(db) }
                    self.lock.withLock { if self.waiting != nil { self.waiting!.append(buffer) } else { next.feed(buffer) } }
                }
                mic?.start()
                if options.pill { pill.show(at: options.place) }
                Task { @MainActor in
                    do {
                        try await next.start { part in DispatchQueue.main.async { self.pill.words_(say("第一次用，正在下载语言包 ", "Downloading the language ") + "\(Int(part * 100))%") } }
                        self.lock.withLock { self.waiting?.forEach { next.feed($0) }; self.waiting = nil }
                        if !self.listening { self.finish() }
                    } catch { self.fail(error) }
                }
            } catch { fail(error) }
        }
    }
    private func fail(_ error: Error) {
        close()
        busy = false
        tell(["problem": explain(error)])
    }
    private func close(hide: Bool = true) {
        mic?.stop()
        (mic, listening) = (nil, false)
        if hide { pill.hide() }
    }
    func cancel() {
        guard listening else { return }
        cancelled = true
        close()
        ears?.cancel()
        (ears, busy) = (nil, false)
    }
    func stop() {
        guard listening else { return }
        // 手松得快，最后一个字还在路上
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [self] in
            guard listening else { return }
            // 字还没收齐，浮条留到贴好为止
            close(hide: false)
            pill.level(-50)
            pill.words_(say("正在整理", "Finishing up"))
            // 还没准备好就等准备好了再收尾
            if lock.withLock({ waiting == nil }) { finish() }
        }
    }
    /// 等着 AI 整理的原话。
    private var raw: String?
    /// 整理好的送回来了。已经照原话打过就不要了。
    func tidied(_ text: String) { if raw != nil { type(text) } }
    private func type(_ text: String) {
        (raw, busy) = (nil, false)
        pill.hide()
        let typed = put(text)
        tell(["text": text, "typed": typed, "seconds": Date().timeIntervalSince(began)])
    }
    private func finish() {
        guard let ears, !cancelled else { busy = false; pill.hide(); return }
        self.ears = nil
        Task { @MainActor in
            var problem = ""
            do { try await ears.finish() } catch { problem = explain(error) }
            // 识别收尾和回主线程的字差一步
            DispatchQueue.main.async { [self] in
                let text = tidy(sure + (problem.isEmpty ? "" : maybe)).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty else { busy = false; pill.hide(); if !problem.isEmpty { tell(["problem": problem]) }; return }
                guard options.tidy, text.count >= 6 else { return type(text) }
                // 交给工具去问 AI，送回来的才打；太久没回来就照原话打
                pill.words_(say("正在用 AI 整理", "Tidying up with AI"))
                raw = text
                tell(["heard": text])
                let mine = began
                DispatchQueue.main.asyncAfter(deadline: .now() + 14) { [self] in if raw != nil, began == mine { type(text) } }
            }
        }
    }
}
/// 打到光标处。用一下剪贴板，马上还回去；没有权限或在密码框里，就留在剪贴板。
func put(_ text: String) -> Bool {
    let board = NSPasteboard.general
    let able = AXIsProcessTrusted() && !IsSecureEventInputEnabled()
    let before: [NSPasteboardItem] = able ? (board.pasteboardItems ?? []).map { item in
        let copy = NSPasteboardItem()
        for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
        return copy
    } : []
    board.clearContents()
    let item = NSPasteboardItem()
    item.setString(text, forType: .string)
    // 剪贴板历史看到这个记号就不记
    if able { item.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType")) }
    board.writeObjects([item])
    guard able else { return false }
    let mine = board.changeCount
    press(CGKeyCode(kVK_ANSI_V), .maskCommand)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
        guard board.changeCount == mine else { return }
        board.clearContents()
        if !before.isEmpty { board.writeObjects(before) }
    }
    return true
}

struct Options { var (key, language, mic, hints, pill, tidy) = ("right-option", "zh-CN", "", [String](), true, false); var place: [Double]? }
var options = Options()
let dictation = Dictation()
/// 按住说话用哪个键：编号，和它按着时的标记。
let keys: [String: (Int64, CGEventFlags)] = ["right-option": (61, .maskAlternate), "right-command": (54, .maskCommand), "right-control": (62, .maskControl), "fn": (63, .maskSecondaryFn)]
var (held, holding): (DispatchWorkItem?, Bool) = (nil, false)
let tap = Tap([.flagsChanged, .keyDown]) { type, event in
    let code = event.getIntegerValueField(.keyboardEventKeycode)
    if type == .keyDown {
        // 按着它又按了别的，是在用快捷键
        held?.cancel()
        if code == 53, dictation.listening { DispatchQueue.main.async { dictation.cancel() }; holding = false; return nil }
        if holding { holding = false; DispatchQueue.main.async { dictation.cancel() } }
        return event
    }
    guard let (key, flag) = keys[options.key], code == key else { return event }
    held?.cancel()
    if event.flags.contains(flag) {
        // 碰一下不算，按住 0.2 秒才开始
        let job = DispatchWorkItem { if !dictation.listening { holding = true; dictation.start() } }
        held = job
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: job)
    } else if holding { holding = false; dictation.stop() }
    return event
}
switch CommandLine.arguments.dropFirst().first {
case "languages": Task { tell(await hearable()); exit(0) }; dispatchMain()
case "mics": tell(Mic.list); exit(0)
default: break
}
var asked = false
listen { message in
    if message["do"] as? String == "put" { return dictation.tidied(message["text"] as? String ?? "") }
    if message["do"] as? String == "toggle" { return dictation.listening ? dictation.stop() : dictation.start() }
    options = Options(key: message["key"] as? String ?? "right-option", language: message["language"] as? String ?? "zh-CN", mic: message["mic"] as? String ?? "", hints: message["hints"] as? [String] ?? [], pill: message["pill"] as? Bool ?? true, tidy: message["tidy"] as? Bool ?? false, place: message["place"] as? [Double])
    if options.key.isEmpty { tap.on = false } else if tap.on == false, !asked || AXIsProcessTrusted() { asked = true; allowed { tap.on = !options.key.isEmpty } }
}
stay()
