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
    func show(at saved: [Double]?, free: Bool) {
        words.stringValue = free ? Pill.free : say("正在听", "Listening")
        let area = mouseScreen.visibleFrame
        var at = CGPoint(x: area.midX - 150, y: area.minY + 40)
        if let saved, saved.count == 2, NSScreen.screens.contains(where: { $0.visibleFrame.contains(CGPoint(x: saved[0] + 20, y: saved[1] + 20)) }) { at = CGPoint(x: saved[0], y: saved[1]) }
        window.setFrameOrigin(at)
        window.orderFrontRegardless()
        placed = at
    }
    private var placed = CGPoint.zero
    static let free = say("正在听，再按一下结束", "Listening. Press again to finish")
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
    /// 说完那一刻键盘在哪，字就打到哪。
    private var target = Place()
    /// 不用一直按着，要自己停。最后一次听到字是几点，忘了停的不能一直听着。
    private var (free, last) = (false, Date())

    func start(free: Bool) {
        guard !busy else { return }
        // 密码框里不听也不打
        if IsSecureEventInputEnabled() { return tell(["problem": say("正在输密码，先不听", "A password field is active, so dictation is off")]) }
        (busy, listening, cancelled, sure, maybe, waiting, began) = (true, true, false, "", "", [], Date())
        (self.free, last) = (free, began)
        let mine = began
        needMic { [self] problem in
            // 问权限的时候已经取消、又重新开始了
            guard mine == began else { return }
            if let problem { (busy, listening) = (false, false); return tell(["problem": problem.text]) }
            guard listening else { busy = false; return }
            do {
                let next = Ears(options.language, hints: options.hints) { [weak self] line, isSure in
                    guard let self, mine == self.began else { return }
                    self.last = Date()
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
                if options.pill { pill.show(at: options.place, free: self.free) }
                if self.free { watch() }
                Task { @MainActor in
                    do {
                        try await next.start { part in DispatchQueue.main.async { self.pill.words_(say("第一次用，正在下载语言包 ", "Downloading the language ") + "\(Int(part * 100))%") } }
                        // 等的时候取消了，后面攒的是下一次的声音
                        guard mine == self.began, !self.cancelled else { return next.cancel() }
                        self.lock.withLock { self.waiting?.forEach { next.feed($0) }; self.waiting = nil }
                        if !self.listening { self.finish() }
                    } catch { if mine == self.began, !self.cancelled { self.fail(error) } }
                }
            } catch { fail(error) }
        }
    }
    /// 本来是按住说的，改成不用按着。
    func stayOn() {
        guard listening, !free else { return }
        free = true
        if sure.isEmpty, maybe.isEmpty { pill.words_(Pill.free) }
        watch()
    }
    /// 一分钟没听到字就当说完了。
    private func watch() {
        let mine = began
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [self] in
            guard mine == began, listening else { return }
            if Date().timeIntervalSince(last) > 60 { stop() } else { watch() }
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
    /// `asked` 是用命令停的，那会儿 Atlas 的面板可能还开着，收尾时再看。
    func stop(asked: Bool = false) {
        guard listening else { return }
        if !asked { target = .now }
        let mine = began
        // 手松得快，最后一个字还在路上
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [self] in
            guard listening, mine == began else { return }
            if asked { target = Place.now.past(getppid()) }
            // 字还没收齐，浮条留到贴好为止
            close(hide: false)
            pill.level(-50)
            pill.words_(say("正在整理", "Finishing up"))
            // 还没准备好就等准备好了再收尾
            if lock.withLock({ waiting == nil }) { finish() }
        }
    }
    /// 等着工具改的原话。
    private var raw: String?
    /// 整理好的送回来了。已经照原话打过就不要了。
    func tidied(_ text: String) { if raw != nil { type(text) } }
    private func type(_ text: String) {
        raw = nil
        pill.hide()
        // 等整理的时候可能换了应用，打过去就打错地方了
        arrive(target) { [self] here in
            busy = false
            var told: [String: Any] = ["text": text, "typed": put(text, here: here)]
            if !here, AXIsProcessTrusted() { told["moved"] = target.name }
            tell(told)
        }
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
                guard options.tidy || options.fix else { return type(text) }
                // 交给工具改听错的词、问 AI，送回来的才打；太久没回来就照原话打
                let slow = options.tidy && text.count >= 6
                if slow { pill.words_(say("正在用 AI 整理", "Tidying up with AI")) }
                raw = text
                tell(["heard": text])
                let mine = began
                DispatchQueue.main.asyncAfter(deadline: .now() + (slow ? 14 : 2)) { [self] in if raw != nil, began == mine { type(text) } }
            }
        }
    }
}

struct Options { var (key, language, mic, hints, pill, tidy, fix) = ("right-option", "zh-CN", "", [String](), true, false, false); var place: [Double]? }
var options = Options()
let dictation = Dictation()
/// 按住说话用哪个键：编号，和它按着时的标记。
let keys: [String: (Int64, CGEventFlags)] = ["right-option": (61, .maskAlternate), "right-command": (54, .maskCommand), "right-control": (62, .maskControl), "fn": (63, .maskSecondaryFn)]
var (gate, held) = (Gate(), DispatchWorkItem?.none)
func obey(_ order: Gate.Order) {
    switch order {
    case .none: break
    case .start(let free): dictation.start(free: free)
    case .stayOn: dictation.stayOn()
    case .stop: dictation.stop()
    case .cancel: dictation.cancel()
    }
}
func clock() -> Double { ProcessInfo.processInfo.systemUptime }
let tap = Tap([.flagsChanged, .keyDown]) { type, event in
    let code = event.getIntegerValueField(.keyboardEventKeycode)
    if type == .keyDown {
        if code == 53, dictation.listening { DispatchQueue.main.async { dictation.cancel() }; gate.ended(); return nil }
        let order = gate.other(clock(), soft: false)
        DispatchQueue.main.async { obey(order) }
        return event
    }
    guard let (key, flag) = keys[options.key] else { return event }
    let order: Gate.Order
    if code != key { order = gate.other(clock(), soft: true) } else {
        held?.cancel()
        // 左右两个同样的键一起按着时，松开一个，标记还在
        if event.flags.contains(flag), !gate.isDown {
            let others = CGEventFlags([.maskCommand, .maskShift, .maskControl, .maskAlternate, .maskSecondaryFn]).subtracting(flag)
            gate.down(clock(), alone: event.flags.isDisjoint(with: others), listening: dictation.listening)
            let job = DispatchWorkItem { obey(gate.due(clock())) }
            held = job
            DispatchQueue.main.asyncAfter(deadline: .now() + Gate.long, execute: job)
            return event
        }
        order = gate.up(clock())
    }
    // 开麦克风慢，不能让按键等着
    DispatchQueue.main.async { obey(order) }
    return event
}
/// 鼠标只看不拦，点自己的小条也不算。
var mouse: Any?
func hear(_ on: Bool) {
    tap.on = on
    if on, mouse == nil { mouse = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]) { _ in obey(gate.other(clock(), soft: true)) } }
}
switch CommandLine.arguments.dropFirst().first {
case "languages": Task { tell(await hearable()); exit(0) }; dispatchMain()
case "mics": tell(Mic.list); exit(0)
case "check":
    let wrong = check()
    tell(wrong)
    exit(wrong.isEmpty ? 0 : 1)
default: break
}
var asked = false
listen { message in
    if message["do"] as? String == "put" { return dictation.tidied(message["text"] as? String ?? "") }
    if message["do"] as? String == "toggle" { return dictation.listening ? dictation.stop(asked: true) : dictation.start(free: true) }
    options = Options(key: message["key"] as? String ?? "right-option", language: message["language"] as? String ?? "zh-CN", mic: message["mic"] as? String ?? "", hints: message["hints"] as? [String] ?? [], pill: message["pill"] as? Bool ?? true, tidy: message["tidy"] as? Bool ?? false, fix: message["fix"] as? Bool ?? false, place: message["place"] as? [Double])
    if options.key.isEmpty { tap.on = false } else if tap.on == false, !asked || AXIsProcessTrusted() { asked = true; allowed { hear(!options.key.isEmpty) } }
}
stay()
