// 语音输入：按住一个键说话，松开就打到光标处。按键、收音、识别、打字都在这一个程序里，不等脚本。
// 每个工具自己一个 `atlas-senses`（`works.rs` 的 `APART`）。怎么按算什么，见 TalkKey.swift。
import AVFoundation
import AppKit
import Carbon

/// 键盘现在在哪。`focus` 是真正收着键盘的，搜索框这类浮着的面板不会跑到最前面；有的应用问不出来，就是 `nil`。
struct Spot: Equatable {
    var front: pid_t?, focus: pid_t?
    static var now: Spot {
        let all = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(all, 0.3) // 对方没反应时不跟着卡住
        var pid: pid_t = 0
        let focus = all.element(kAXFocusedApplicationAttribute).flatMap { AXUIElementGetPid($0, &pid) == .success ? pid : nil }
        // 拖过自己的小条，键盘会算在我们头上，小条一收就还回去了
        return Spot(front: NSWorkspace.shared.frontmostApplication?.processIdentifier, focus: focus).past(getpid())
    }
    /// 浮着的那个马上就收起来，不算要打进去的地方：我们的小条，或者从 Atlas 的面板里按的“结束”。
    func past(_ floating: pid_t) -> Spot { Spot(front: front, focus: focus == floating && front != floating ? nil : focus) }
    /// 不知道原来是谁，就不放。
    func same(_ now: Spot) -> Bool { front != nil && front == now.front && (focus == nil || now.focus == nil || focus == now.focus) }
    var name: String { front.flatMap { NSRunningApplication(processIdentifier: $0)?.localizedName } ?? "" }
}
/// 还在不在原来的地方。面板收起、应用换到前面都要一点时间，所以多看几次。不能睡着等，睡着了系统不更新谁在最前面。
func arrive(_ target: Spot, tries: Int = 10, look: @escaping () -> Spot = { .now }, _ then: @escaping (Bool) -> Void) {
    if target.same(look()) { return then(true) }
    guard tries > 1 else { return then(false) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { arrive(target, tries: tries - 1, look: look, then) }
}

/// 在一种布局上，按着 ⌘ 时哪个键打出 `letter`。有的布局按着 ⌘ 会换成英文字母，所以要连它一起查。
func keyFor(_ letter: Character, on layout: TISInputSource) -> CGKeyCode? {
    guard let raw = TISGetInputSourceProperty(layout, kTISPropertyUnicodeKeyLayoutData) else { return nil }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue()
    guard let bytes = CFDataGetBytePtr(data) else { return nil }
    return bytes.withMemoryRebound(to: UCKeyboardLayout.self, capacity: 1) { table in
        (0..<128).first { code in
            var (dead, count, out) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
            let failed = UCKeyTranslate(table, code, UInt16(kUCKeyActionDown), UInt32(cmdKey >> 8), UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, out.count, &count, &out)
            return failed == noErr && String(utf16CodeUnits: out, count: count) == String(letter)
        }
    }
}
/// 现在按 ⌘V 要按哪个键。开着输入法时看它底下的布局，查不到再看英文的。只能在主线程上叫。
func pasteKey() -> CGKeyCode {
    [TISCopyCurrentKeyboardLayoutInputSource(), TISCopyCurrentASCIICapableKeyboardLayoutInputSource()].lazy
        .compactMap { $0?.takeRetainedValue() }.compactMap { keyFor("v", on: $0) }.first ?? CGKeyCode(kVK_ANSI_V)
}

/// 打到光标处。用一下剪贴板，马上还回去；换了应用（`here` 是 `false`）、没有权限或在密码框里，就留在剪贴板。
func typeOut(_ text: String, here: Bool) -> Bool {
    let board = NSPasteboard.general
    let able = here && AXIsProcessTrusted() && !IsSecureEventInputEnabled()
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
    press(pasteKey(), .maskCommand)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
        guard board.changeCount == mine else { return }
        board.clearContents()
        if !before.isEmpty { board.writeObjects(before) }
    }
    return true
}

/// 听的时候浮着的小条：音量、听到的字。能拖，记住放哪。
private final class TalkBar {
    private let window = Cover(CGRect(x: 0, y: 0, width: 300, height: 44), level: .statusBar)
    private let (words, meter) = (NSTextField(labelWithString: ""), NSLevelIndicator())
    private let job: Job
    let free: String
    init(_ job: Job) {
        self.job = job
        window.title = "Atlas Dictation" // 不录进录屏
        free = job.words("正在聆听，再按一次结束", "Listening. Press again to finish")
        let glass = NSVisualEffectView(frame: window.frame)
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 22
        glass.layer?.masksToBounds = true
        (meter.minValue, meter.maxValue, meter.warningValue, meter.criticalValue, meter.levelIndicatorStyle) = (0, 10, 11, 11, .continuousCapacity)
        meter.setAccessibilityLabel(job.words("麦克风音量", "Microphone level"))
        (words.lineBreakMode, words.font) = (.byTruncatingHead, .systemFont(ofSize: 13))
        words.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let mark = NSImageView(image: NSImage(systemSymbolName: "mic.fill", accessibilityDescription: job.words("正在聆听", "Listening"))!)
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
        words.stringValue = free ? self.free : job.words("正在聆听", "Listening")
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
        if window.frame.origin != placed { job.say(["place": [window.frame.minX, window.frame.minY]]) }
    }
}

/// 一次只听一段。识别、收音、打字都在这里，工具只收到说完的话。
private final class Dictation {
    private let job: Job
    private lazy var pill = TalkBar(job)
    var options = Options()
    init(_ job: Job) { self.job = job }
    private var (mic, ears): (Mic?, Ears?)
    private var (sure, maybe) = ("", "")
    private var (busy, cancelled) = (false, false)
    /// 工具的图标跟着亮、跟着灭。
    private(set) var listening = false { didSet { if listening != oldValue { job.say(["listening": listening]) } } }
    private var began = Date()
    /// 识别还没准备好时先攒着，头几个字才不会丢。
    private var waiting: [AVAudioPCMBuffer]? = []
    private let lock = NSLock()
    /// 说完那一刻键盘在哪，字就打到哪。
    private var target = Spot()
    /// 不用一直按着，要自己停。最后一次听到字是几点，忘了停的不能一直听着。
    private var (free, last) = (false, Date())

    func start(free: Bool) {
        guard !busy else { return }
        // 密码框里不听也不打
        if IsSecureEventInputEnabled() { return job.say(["problem": "failed:speech.secret"]) }
        (busy, listening, cancelled, sure, maybe, waiting, began) = (true, true, false, "", "", [], Date())
        (self.free, last) = (free, began)
        let mine = began
        needMic { [self] problem in
            // 问权限的时候已经取消、又重新开始了
            guard mine == began else { return }
            if let problem { (busy, listening) = (false, false); return job.say(["problem": codeOf(problem)]) }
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
                        try await next.start { part in DispatchQueue.main.async { self.pill.words_(self.job.words("首次使用，正在下载语言包 ", "Downloading the language ") + "\(Int(part * 100))%") } }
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
        if sure.isEmpty, maybe.isEmpty { pill.words_(pill.free) }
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
        quiet()
        busy = false
        job.say(["problem": codeOf(error)])
    }
    private func quiet(hide: Bool = true) {
        mic?.stop()
        (mic, listening) = (nil, false)
        if hide { pill.hide() }
    }
    func cancel() {
        guard listening else { return }
        cancelled = true
        quiet()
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
            if asked { target = Spot.now.past(getppid()) }
            // 字还没收齐，浮条留到贴好为止
            quiet(hide: false)
            pill.level(-50)
            pill.words_(job.words("正在整理", "Finishing up"))
            // 还没准备好就等准备好了再收尾
            if lock.withLock({ waiting == nil }) { finish() }
        }
    }
    /// 不要了：正在整理的也不打了，浮条马上收。
    func close() {
        cancel()
        began = .distantPast
        (raw, busy, cancelled) = (nil, false, true)
        ears?.cancel()
        ears = nil
        pill.hide()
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
            guard !job.stopped else { return }
            busy = false
            var told: [String: Any] = ["text": text, "typed": typeOut(text, here: here)]
            if !here, AXIsProcessTrusted() { told["moved"] = target.name }
            job.say(told)
        }
    }
    private func finish() {
        guard let ears, !cancelled else { busy = false; pill.hide(); return }
        self.ears = nil
        Task { @MainActor in
            var problem = ""
            do { try await ears.finish() } catch { problem = codeOf(error) }
            // 识别收尾和回主线程的字差一步
            DispatchQueue.main.async { [self] in
                let text = tidy(sure + (problem.isEmpty ? "" : maybe)).trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty else { busy = false; pill.hide(); if !problem.isEmpty { job.say(["problem": problem]) }; return }
                guard options.tidy || options.fix else { return type(text) }
                // 交给工具改听错的词、问 AI，送回来的才打；太久没回来就照原话打
                let slow = options.tidy && text.count >= 6
                if slow { pill.words_(job.words("正在用 AI 整理", "Tidying up with AI")) }
                raw = text
                job.say(["heard": text])
                let mine = began
                DispatchQueue.main.asyncAfter(deadline: .now() + (slow ? 14 : 2)) { [self] in if raw != nil, began == mine { type(text) } }
            }
        }
    }
}

private struct Options {
    var (key, language, mic, hints, pill, tidy, fix) = ("", "en-US", "", [String](), true, false, false)
    var place: [Double]?
    mutating func take(_ now: [String: Any]) {
        key = now["key"] as? String ?? key
        language = now["language"] as? String ?? language
        mic = now["mic"] as? String ?? mic
        hints = now["words"] as? [String] ?? hints
        pill = now["pill"] as? Bool ?? pill
        tidy = now["tidy"] as? Bool ?? tidy
        fix = now["fix"] as? Bool ?? fix
        place = now["place"] as? [Double] ?? place
    }
}
/// 按住说话能用哪些键：编号，和它按着时的标记。
private let talkKeys: [String: (Int64, CGEventFlags)] = ["right-option": (61, .maskAlternate), "right-command": (54, .maskCommand), "right-control": (62, .maskControl), "fn": (63, .maskSecondaryFn)]

/// 听着那个键。没选键就不听键盘；鼠标只看不拦，点自己的小条也不算。
final class Talk {
    private let job: Job
    private let dictation: Dictation
    private var (gate, held) = (TalkKey(), DispatchWorkItem?.none)
    private var mouse: Any?
    private lazy var tap = Tap([.flagsChanged, .keyDown]) { [weak self] type, event in self.map { $0.heard(type, event) } ?? event }
    private lazy var trust = Trust { [weak self] may in self?.job.say(["access": may]); self?.tune() }

    static func open(_ job: Job) {
        let one = Talk(job)
        job.onTell = { one.take($0) }
        job.onStop = { one.close() }
    }
    private init(_ job: Job) { (self.job, dictation) = (job, Dictation(job)) }
    private func take(_ now: [String: Any]) {
        switch now["do"] as? String {
        case "put": return dictation.tidied(now["text"] as? String ?? "")
        case "toggle": return dictation.listening ? dictation.stop(asked: true) : dictation.start(free: true)
        default: break
        }
        dictation.options.take(now)
        let wanted = talkKeys[dictation.options.key] != nil
        if wanted, !trust.on { trust.on = true; if !trust.may { job.say(["access": false]) } } // 有权限就不用说
        if !wanted { trust.on = false }
        tune()
    }
    private func tune() {
        let on = trust.on && trust.may
        guard on != (mouse != nil) else { return }
        tap.on = on
        if on { mouse = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]) { [weak self] _ in self.map { $0.obey($0.gate.other(uptime(), soft: true)) } } } else { mouse.map(NSEvent.removeMonitor); (mouse, gate) = (nil, TalkKey()) }
    }
    private func close() {
        held?.cancel()
        trust.on = false
        tune()
        dictation.close()
    }
    private func obey(_ order: TalkKey.Order) {
        switch order {
        case .none: break
        case .start(let free): dictation.start(free: free)
        case .stayOn: dictation.stayOn()
        case .stop: dictation.stop()
        case .cancel: dictation.cancel()
        }
    }
    private func heard(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
        let code = event.getIntegerValueField(.keyboardEventKeycode)
        if type == .keyDown {
            if code == 53, dictation.listening { DispatchQueue.main.async { self.dictation.cancel() }; gate.ended(); return nil }
            let order = gate.other(uptime(), soft: false)
            if order != .none { DispatchQueue.main.async { self.obey(order) } }
            return event
        }
        guard let (key, flag) = talkKeys[dictation.options.key] else { return event }
        let order: TalkKey.Order
        if code != key { order = gate.other(uptime(), soft: true) } else {
            held?.cancel()
            // 左右两个同样的键一起按着时，松开一个，标记还在
            if event.flags.contains(flag), !gate.isDown {
                let others = CGEventFlags([.maskCommand, .maskShift, .maskControl, .maskAlternate, .maskSecondaryFn]).subtracting(flag)
                gate.down(uptime(), alone: event.flags.isDisjoint(with: others), listening: dictation.listening)
                let due = DispatchWorkItem { [weak self] in self.map { $0.obey($0.gate.due(uptime())) } }
                held = due
                DispatchQueue.main.asyncAfter(deadline: .now() + TalkKey.long, execute: due)
                return event
            }
            order = gate.up(uptime())
        }
        // 开麦克风慢，不能让按键等着
        if order != .none { DispatchQueue.main.async { self.obey(order) } }
        return event
    }
}
private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }
