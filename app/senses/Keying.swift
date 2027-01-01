// 听键盘：工具交来的规则、大写锁定、重复的字，都在一条监听里当场判断，事后才告诉工具，工具收不到用户按了什么。
// 每个工具自己一个 `atlas-senses`（`works.rs` 的 `APART`），别的重活再忙也拖不慢按键。判断在 KeyRules.swift。
import AppKit
import Carbon

/// 系统让不让拦按键。没让就等着，用户在系统设置里打开以后马上接着；收走了也说一声。
final class Trust {
    private var asking: Timer?
    private var watch: NSObjectProtocol?
    private(set) var may = false
    private let changed: (Bool) -> Void
    init(_ changed: @escaping (Bool) -> Void) { self.changed = changed }
    var on = false {
        didSet {
            guard on != oldValue else { return }
            if on {
                watch = DistributedNotificationCenter.default().addObserver(forName: .init("com.apple.tcc.access.changed"), object: nil, queue: .main) { [weak self] _ in
                    // 刚变的时候系统自己也还没定下来
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self?.look() }
                }
                may = AXIsProcessTrusted()
                wait()
            } else {
                watch.map(DistributedNotificationCenter.default().removeObserver)
                asking?.invalidate()
                (watch, asking, may) = (nil, nil, false)
            }
        }
    }
    private func look() {
        guard on else { return }
        // 关掉以后它可能还说准，试着建一个才准，见 `Tap.allowed`
        let now = AXIsProcessTrusted() && Tap.allowed
        defer { wait() }
        guard now != may else { return }
        may = now
        changed(now)
    }
    private func wait() {
        if may || !on { asking?.invalidate(); asking = nil } else if asking == nil { asking = .scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.look() } }
    }
}

/// 键盘上每个键是哪个字。Dvorak 之类的布局，字母不在平常的位置。
final class KeyLayout {
    static let now = KeyLayout()
    private(set) var letters: [Int64: Character] = [:]
    private init() {
        read()
        DistributedNotificationCenter.default().addObserver(forName: .init(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main) { [weak self] _ in self?.read() }
    }
    private func read() {
        guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return letters = [:] }
        let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
        var found: [Int64: Character] = [:]
        for key in 0..<51 {
            var (dead, length, out) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
            // 按着 ⌘ 时是哪个字：有的布局按着 ⌘ 就换回平常的位置
            let done = data.withUnsafeBytes { UCKeyTranslate($0.bindMemory(to: UCKeyboardLayout.self).baseAddress!, UInt16(key), UInt16(kUCKeyActionDown), UInt32(cmdKey >> 8), UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &length, &out) }
            if done == noErr, length > 0, let one = String(utf16CodeUnits: out, count: length).lowercased().first, !found.values.contains(one) { found[Int64(key)] = one }
        }
        letters = found
    }
    /// 替用户按时用哪个键码。
    func key(_ combo: KeyCombo) -> Int64 { combo.letter.flatMap { letter in letters.first { $0.value == letter }?.key } ?? combo.key }
}

/// 是不是 ⌃⌥⌘⎋：出了问题时马上全部停用。
func isEscape(_ type: CGEventType, _ event: CGEvent) -> Bool {
    type == .keyDown && event.getIntegerValueField(.keyboardEventKeycode) == 53 && event.flags.intersection(fourMods) == [.maskControl, .maskAlternate, .maskCommand]
}

final class KeyDesk {
    static let one = KeyDesk()
    private struct Board {
        let job: Job
        let note: ChangeNote
        var caps: [String: Any]?
        var repeats = 0.0
        var finder = FinderWants()
        mutating func take(_ now: [String: Any]) {
            if let next = now["caps"] { caps = next as? [String: Any] }
            if let next = now["repeats"] { repeats = min(max(next as? Double ?? 0, 0), 200) }
            if let next = now["finder"] { let next = next as? [String: Any]; finder = FinderWants(cut: next?["cut"] as? Bool ?? false, rename: next?["rename"] as? Bool ?? false) }
        }
    }
    private var rules: [(job: Job, all: [KeyRule])] = []
    private var board: Board?
    /// 现在真的在改键：别的软件也在改时先不改。
    private var mapping = false
    private var blocked = false
    /// 正按着大写锁定：什么时候按下的，按着时有没有用过别的键。
    private var held: (at: Date, used: Bool)?
    private var swallowed = Set<Int64>()
    /// 换成了别的键的：松开时也要换，不然那个键在应用里一直按着。
    private var sent: [Int64: KeyCombo] = [:]
    private var keeper = Keeper()
    /// 正拦着的那一条要按着哪几个修饰键。
    private var guarded: CGEventFlags = []
    private var echo = Echo()
    private var lone = LoneKey()
    private lazy var card = GuardCard()
    private let finder = FinderKeys()
    private lazy var trust = Trust { [weak self] may in self?.each { $0.say(["access": may]) }; self?.apply() }
    private lazy var tap = Tap([.keyDown, .keyUp, .flagsChanged]) { [weak self] type, event in self?.heard(type, event) ?? event }
    private lazy var buttons = Tap([.otherMouseDown, .otherMouseUp]) { [weak self] type, event in self?.pressed(type, event) ?? event }

    private init() {
        front.changed.append { [weak self] in self?.away() }
        finder.escape = { [weak self] in self?.escape() }
        // 被停掉时也要还原
        onLeave { [weak self] in self?.board.map { CapsKey.giveBack($0.note) } }
    }
    private func each(_ use: (Job) -> Void) { (rules.map(\.job) + [board?.job].compactMap { $0 }).forEach(use) }

    // MARK: 登记

    static func open(_ job: Job) throws {
        guard let given = job.data["rules"] as? [[String: Any]], !given.isEmpty else { throw Trouble("failed:rules") }
        let all = given.prefix(300).compactMap(KeyRule.init)
        let good = Set(all.map(\.id))
        let bad = given.compactMap { $0["id"] as? String }.filter { !good.contains($0) }
        if !bad.isEmpty { job.say(["refused": bad.map { ["id": $0, "why": "invalid"] }]) }
        one.rules.append((job, all))
        job.onStop = { one.rules.removeAll { $0.job === job }; one.apply() }
        one.start(job)
    }
    static func board(_ job: Job) throws {
        one.board?.job.fail("failed:replaced")
        var board = Board(job: job, note: try ChangeNote(job))
        board.take(job.data)
        one.board = board
        job.onTell = { one.board?.take($0); one.start(job) }
        job.onStop = { one.board = nil; one.apply(); CapsKey.giveBack(board.note) }
        // 崩了重开的，一开始就照最后的来，不先照旧的改一遍
        if let now = job.data["now"] as? [String: Any] { one.board?.take(now) }
        one.start(job)
    }
    private func start(_ job: Job) {
        apply()
        if trust.on { job.say(["access": trust.may]) }
    }
    /// ⌃⌥⌘⎋：这个工具的全停下，告诉它。
    private func escape() { each { $0.fail("failed:escaped") } }

    private func apply() {
        let all = rules.flatMap(\.all)
        let caps = board?.caps != nil
        let sends = all.contains { if case .send = $0.then, case .keys = $0.when { true } else { false } }
        let mouse = all.contains { if case .button = $0.when { true } else { false } }
        let keys = caps || board?.repeats ?? 0 > 0 || all.contains { if case .button = $0.when { false } else { true } }
        let other = (caps || sends) && karabiner()
        if other, !blocked { each { $0.say(["problem": "failed:karabiner"]) } }
        blocked = other
        mapping = (caps || sends) && !other
        (keeper, held, lone) = (Keeper(), nil, LoneKey())
        card.hide()
        let gap = (board?.repeats ?? 0) / 1000
        if gap != echo.gap { echo = Echo(gap: gap) }
        let wants = board?.finder ?? FinderWants()
        trust.on = keys || mouse || wants != FinderWants()
        // 没要过就不去碰，碰了会建出监听
        if keys || running.keys { tap.on = keys && trust.may; running.keys = true }
        if mouse || running.mouse { buttons.on = mouse && trust.may; running.mouse = true }
        // 只有鼠标键的规则时不听键盘，急停另外登记
        hotkey = mouse && !keys ? hotkey ?? EscapeKey { [weak self] in self?.escape() } : nil
        finder.set(trust.may ? wants : FinderWants(), words: board?.job)
        guard let board else { return }
        if caps, mapping, running.keys, tap.on { if let why = CapsKey.take(board.note) { board.job.say(["problem": why]) } } else { CapsKey.giveBack(board.note) }
    }
    private var hotkey: EscapeKey?
    private var running = (keys: false, mouse: false)
    private func karabiner() -> Bool { (try? run("/usr/bin/pgrep", ["-xi", "karabiner-core-service|karabiner_grabber"]))?.code == 0 }

    // MARK: 判断

    /// 手按的。别的软件自己发的按键常常很密，也不会误按，都不管。
    private func byHand(_ event: CGEvent) -> Bool { event.getIntegerValueField(.eventSourceUnixProcessID) == 0 }
    private func again(_ event: CGEvent) -> Bool { event.getIntegerValueField(.keyboardEventAutorepeat) != 0 }
    private var clicks: UInt32 { [CGEventType.leftMouseDown, .rightMouseDown, .otherMouseDown].reduce(0) { $0 &+ CGEventSource.counterForEventType(.combinedSessionState, eventType: $1) } }
    private var clock: Double { ProcessInfo.processInfo.systemUptime }
    private func tell(_ rule: KeyRule, up: Bool = false) {
        guard let job = rules.first(where: { $0.all.contains { $0.id == rule.id && $0.when == rule.when } })?.job else { return }
        job.say(["rule": rule.id, "up": up])
    }
    private func away() {
        keeper.leave()
        card.hide()
        said(lone.drop())
    }

    private func heard(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
        // 几个工具可能各有各的监听，放过去，让每一个都听得到
        if isEscape(type, event) { escape(); return event }
        // 在输密码
        if IsSecureEventInputEnabled() {
            if held != nil || keeper.now != nil || lone.now != nil { held = nil; away() }
            return event
        }
        let key = event.getIntegerValueField(.keyboardEventKeycode)
        let plain = event.flags.intersection(fourMods)
        if type != .flagsChanged, echo.gap > 0, byHand(event), let at = NSEvent(cgEvent: event)?.timestamp {
            let fine = type == .keyDown ? echo.down(key, at: at, again: again(event)) : echo.up(key, at: at)
            if !fine { return nil }
        }
        if type == .flagsChanged { alone(key, event.flags) } else if type == .keyDown { said(lone.drop()) }
        if type == .flagsChanged, !plain.isSuperset(of: guarded), keeper.now?.how == .hold { keeper.letGo(); card.hide() }
        if type == .keyUp, keeper.up(key) {
            if keeper.now == nil { card.hide() }
            return nil
        }
        let next = changed(type, event, key, plain)
        return type == .keyDown ? next.flatMap { keep($0, raw: key) } : next
    }
    /// 第一条对得上的。`text` 要问系统，慢一点，所以只在修饰键对上以后才问。
    private func find(_ event: CGEvent, code: Int64, flags: CGEventFlags, typed: Bool, _ which: (KeyRule) -> Bool) -> (rule: KeyRule, combo: KeyCombo)? {
        var text: String?
        let read = { () -> String in
            if let text { return text }
            // 换过键的，事件里的字还是原来那个，只能看键码
            let one = typed ? NSEvent(cgEvent: event) : nil
            text = (flags.contains(.maskShift) ? one?.characters(byApplyingModifiers: []) : one?.charactersIgnoringModifiers) ?? ""
            return text!
        }
        for one in rules { for rule in one.all {
            if case .keys(let combo) = rule.when, which(rule), rule.apps.has(front.id), combo.fits(read(), code: code, flags: flags) { return (rule, combo) }
        } }
        return nil
    }
    /// 大写锁定和换键。返回 `nil` 是这一下已经用掉了。
    private func changed(_ type: CGEventType, _ event: CGEvent, _ key: Int64, _ plain: CGEventFlags) -> CGEvent? {
        if mapping, let caps = board?.caps, key == CapsKey.f18 { capsKey(type, caps); return nil }
        if type == .keyUp {
            if swallowed.remove(key) != nil { return nil }
            if let to = sent.removeValue(forKey: key) { turn(event, to, fourMods.intersection(event.flags)); return event }
        }
        if mapping, let caps = board?.caps {
            if held != nil {
                held?.used = true
                let extra = caps["hold"] as? String == "control" ? CGEventFlags.maskControl : fourMods
                if type == .keyDown, capsChord(key, hyper: extra == fourMods, keys: Set((caps["keys"] as? [Int] ?? []).map(Int64.init))) {
                    // 按着不放只算一次。做什么只有工具知道，这里只说按了哪个键
                    if !again(event) { board?.job.say(["key": key]) }
                    swallowed.insert(key)
                    return nil
                }
                event.flags.insert(extra)
                return event
            }
        }
        guard type == .keyDown else { return event }
        guard let (rule, combo) = find(event, code: key, flags: plain, typed: true, { if case .needs = $0.then { false } else if case .send = $0.then { self.mapping } else { true } }) else { sent[key] = nil; return event }
        if case .send(let to) = rule.then {
            sent[key] = to
            turn(event, to, combo.flags)
            return event
        }
        if case .tell = rule.then, !again(event) { tell(rule) }
        swallowed.insert(key)
        return nil
    }
    private func turn(_ event: CGEvent, _ to: KeyCombo, _ off: CGEventFlags) {
        event.setIntegerValueField(.keyboardEventKeycode, value: KeyLayout.now.key(to))
        event.flags = event.flags.subtracting(off).union(to.flags)
    }
    private func capsKey(_ type: CGEventType, _ caps: [String: Any]) {
        if type == .keyDown, held == nil { held = (Date(), false) }
        guard type == .keyUp, let was = held else { return }
        held = nil
        guard !was.used, Date().timeIntervalSince(was.at) < 0.35 else { return }
        switch caps["tap"] as? String ?? "caps" {
        case "caps": CapsKey.toggle()
        case "esc": press(53)
        case "source":
            // 换到下一个输入法，和系统的“选择下一个输入法”一样
            let all = Keyboard.all
            if let n = all.firstIndex(where: { $0.id == Keyboard.now.id }), all.count > 1 { TISSelectInputSource(all[(n + 1) % all.count].ref) }
        default: break
        }
    }

    /// `raw` 是手按的键，`event` 是换过以后的。返回 `nil` 是拦下了。
    private func keep(_ event: CGEvent, raw: Int64) -> CGEvent? {
        guard byHand(event), keeper.now != nil || rules.contains(where: { $0.all.contains { if case .needs = $0.then { true } else { false } } }) else { return event }
        let code = event.getIntegerValueField(.keyboardEventKeycode)
        let found = find(event, code: code, flags: event.flags.intersection(fourMods), typed: code == raw) { if case .needs = $0.then { true } else { false } }
        var what: Guarding?
        if let rule = found?.rule, case .needs(let how, let seconds) = rule.then { what = Guarding(id: rule.id, how: how, seconds: seconds) }
        switch keeper.down(what, key: raw, app: front.id, at: clock, again: again(event)) {
        case .pass:
            if keeper.now == nil { card.hide() }
            return event
        case .release:
            card.hide()
            return event
        case .swallow: return nil
        case .ask(let what):
            guard let found, let job = rules.first(where: { $0.all.contains { $0.id == what.id } })?.job else { return event }
            guarded = found.combo.flags
            let plain = what.how == .hold ? job.words("按住以确认", "Hold to confirm") : job.words("再按一次以确认", "Press again to confirm")
            card.show(found.combo.signs, (found.rule.words ?? plain).replacingOccurrences(of: "{app}", with: front.app?.localizedName ?? ""), what)
            guard what.how == .hold else { return nil }
            DispatchQueue.main.asyncAfter(deadline: .now() + what.seconds) { [weak self] in
                guard let self, keeper.full(front.id, at: clock) else { return }
                card.hide()
                press(CGKeyCode(code), found.combo.flags)
            }
            return nil
        }
    }

    /// 单独点、单独按住修饰键。都照样放过去。
    private func alone(_ key: Int64, _ flags: CGEventFlags) {
        let names = rules.flatMap(\.all).compactMap { rule -> (String, Double)? in
            switch rule.when { case .tap(let name): (name, 0); case .hold(let name, let seconds): (name, seconds); default: nil }
        }
        guard !names.isEmpty else { return }
        said(lone.change(key, flags: flags, at: clock, clicks: clicks))
        guard let now = lone.now, now.key == key, !now.held else { return }
        for seconds in Set(names.filter { $0.1 > 0 && LoneKey.fits($0.0, key) }.map(\.1)) {
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
                guard let self, !IsSecureEventInputEnabled(), let key = lone.full(since: now.at, clicks: clicks) else { return }
                for rule in fitting({ if case .hold(let name, seconds) = $0 { LoneKey.fits(name, key) } else { false } }) { holding.insert(rule.id); tell(rule) }
            }
        }
    }
    private func said(_ what: LoneKey.Said?) {
        switch what {
        case .tap(let key): fitting { if case .tap(let name) = $0 { LoneKey.fits(name, key) } else { false } }.forEach { tell($0) }
        case .up:
            rules.flatMap(\.all).filter { holding.contains($0.id) }.forEach { tell($0, up: true) }
            holding = []
        case nil: break
        }
    }
    /// 说过“按住了”的，松开时要再说一声。
    private var holding = Set<String>()
    private func fitting(_ which: (KeyRule.When) -> Bool) -> [KeyRule] { rules.flatMap(\.all).filter { which($0.when) && $0.apps.has(front.id) } }

    /// 鼠标键。松开时才做，和真的点一下一样。
    private var clicked: [Int64: KeyRule] = [:]
    private func pressed(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
        guard !IsSecureEventInputEnabled() else { return event }
        let button = event.getIntegerValueField(.mouseEventButtonNumber)
        if type == .otherMouseDown { clicked[button] = rules.flatMap(\.all).first { $0.when == .button(button) && $0.apps.has(front.id) } }
        guard let rule = clicked[button] else { return event }
        guard type == .otherMouseUp else { return nil }
        clicked[button] = nil
        if case .send(let to) = rule.then { press(CGKeyCode(KeyLayout.now.key(to)), to.flags.union(CGEventFlags(rawValue: MouseRules.extra(Int(to.key))))) } else if rule.then == .tell { tell(rule) }
        return nil
    }
}

// MARK: 提示

/// 拦下时屏幕中下方的提示：键画得很大，一圈走完就真的按下去；按两次的画两个点。
final class GuardFace: NSView {
    private var keys = "", words = "", twice = false
    /// 0 到 1，一圈走了多少。
    var share = 0.0 { didSet { needsDisplay = true } }
    private let ink = NSColor.white
    override func draw(_: NSRect) {
        NSColor(white: 0.1, alpha: 0.92).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 26, yRadius: 26).fill()
        let middle = NSPoint(x: bounds.midX, y: bounds.maxY - 74)
        write(keys, .systemFont(ofSize: 34, weight: .semibold), at: NSPoint(x: middle.x, y: twice ? middle.y + 8 : middle.y))
        if twice {
            for n in 0..<2 {
                let dot = NSBezierPath(ovalIn: NSRect(x: middle.x - 15 + CGFloat(n) * 20, y: middle.y - 38, width: 10, height: 10))
                ink.withAlphaComponent(n == 0 ? 1 : 0.28).setFill()
                dot.fill()
            }
        } else {
            for (end, alpha) in [(1.0, 0.18), (share, 1.0)] where end > 0 {
                let ring = NSBezierPath()
                ring.appendArc(withCenter: middle, radius: 48, startAngle: 90, endAngle: 90 - 360 * end, clockwise: true)
                (ring.lineWidth, ring.lineCapStyle) = (6, .round)
                ink.withAlphaComponent(alpha).setStroke()
                ring.stroke()
            }
        }
        write(words, .systemFont(ofSize: 15, weight: .medium), at: NSPoint(x: bounds.midX, y: 27))
    }
    private func write(_ text: String, _ font: NSFont, at: NSPoint) {
        let line = NSMutableParagraphStyle()
        (line.alignment, line.lineBreakMode) = (.center, .byTruncatingTail)
        let all = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: ink, .paragraphStyle: line])
        let high = all.size().height
        all.draw(in: NSRect(x: 16, y: at.y - high / 2, width: bounds.width - 32, height: high))
    }
    func say(_ keys: String, _ words: String, twice: Bool) {
        (self.keys, self.words, self.twice, share) = (keys, words, twice, 0)
        let wide = NSAttributedString(string: words, attributes: [.font: NSFont.systemFont(ofSize: 15, weight: .medium)]).size().width
        setFrameSize(NSSize(width: min(max(200, wide + 48), 420), height: 176))
    }
}
private final class GuardCard {
    private lazy var window: Cover = {
        let window = Cover(.zero, level: .statusBar)
        (window.contentView, window.ignoresMouseEvents) = (face, true)
        return window
    }()
    private let face = GuardFace()
    private var timer: Timer?
    /// 长按的一圈走完 `what.seconds` 秒；按两次的过了这么久自己收起。
    func show(_ keys: String, _ words: String, _ what: Guarding) {
        face.say(keys, words, twice: what.how == .twice)
        let area = (NSScreen.main ?? mouseScreen).visibleFrame
        window.setFrame(NSRect(x: area.midX - face.frame.width / 2, y: area.minY + area.height * 0.18, width: face.frame.width, height: face.frame.height), display: true)
        window.orderFrontRegardless()
        timer?.invalidate()
        let from = Date()
        let next = Timer(timeInterval: 1 / 60, repeats: true) { [weak self] _ in
            let share = Date().timeIntervalSince(from) / what.seconds
            if what.how == .hold { self?.face.share = min(share, 1) }
            if share > (what.how == .hold ? 1.3 : 1) { self?.hide() }
        }
        RunLoop.main.add(next, forMode: .common)
        timer = next
    }
    func hide() {
        guard timer != nil else { return }
        timer?.invalidate()
        timer = nil
        window.orderOut(nil)
    }
}
