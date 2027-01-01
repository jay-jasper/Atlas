// 替用户点、填、滚别的应用的界面。动手时屏幕下方一直写着谁在操作谁，按 Esc 就停。
// 动手之前都再认一遍（`Reading.again`），对不上不做；密码框不点也不填。
import AppKit
import Carbon

/// 屏幕下方那一小条，和听 Esc 的耳朵。只在动手时开，收掉以后什么键都不听。
private final class Notice {
    static let one = Notice()
    private var reins = Reins()
    private let lock = NSLock()
    // 下面这些只在主线程上用
    private lazy var hint = Hint(size: 15)
    private var ears: [Any] = []
    private static var now: Double { ProcessInfo.processInfo.systemUptime }

    func stopped(_ tool: String) -> Bool { lock.withLock { reins.stopped(tool, Self.now) } }
    /// `box` 是要动的那个在哪：提示条不能盖在它上面。
    func begin(_ tool: String, _ text: String, _ box: CGRect?) {
        lock.withLock { reins.began(tool) }
        DispatchQueue.main.sync {
            let spot = box.map(flip)
            let screen = spot.flatMap { spot in NSScreen.screens.first { $0.frame.contains(CGPoint(x: spot.midX, y: spot.midY)) } } ?? mouseScreen
            let area = screen.visibleFrame
            var center = NSPoint(x: area.midX, y: area.minY + 70)
            if let spot, CGRect(x: center.x - 320, y: center.y - 30, width: 640, height: 60).contains(CGPoint(x: spot.midX, y: spot.midY)) { center.y = area.maxY - 60 }
            hint.show(text, center: center, seconds: 0)
            if ears.isEmpty { listen() }
        }
    }
    func end(_ tool: String) {
        lock.withLock { reins.ended(tool, Self.now) }
        DispatchQueue.main.asyncAfter(deadline: .now() + Reins.linger) { [self] in
            guard lock.withLock({ reins.quiet(Self.now) }) else { return }
            hint.hide()
            ears.forEach(NSEvent.removeMonitor)
            ears = []
        }
    }
    /// 旁听就够了，不拦在按键的路上。我们和 Atlas 自己发的键带着记号，不算用户按的。
    private func listen() {
        let heard = { [weak self] (event: NSEvent) in
            guard let self, event.keyCode == kVK_Escape, ![ours, 0xA71A5].contains(event.cgEvent?.getIntegerValueField(.eventSourceUserData) ?? 0) else { return }
            lock.withLock { self.reins.escape(Self.now) }
        }
        ears = [NSEvent.addGlobalMonitorForEvents(matching: .keyDown, handler: heard), NSEvent.addLocalMonitorForEvents(matching: .keyDown) { heard($0); return $0 }].compactMap { $0 }
    }
}

enum Handling {
    private typealias Grip = (page: Looks<AXUIElement>.Page, n: Int, element: AXUIElement, now: Piece)
    /// 一个一个来，两个工具的字不会混在一起。
    private static let turn = NSLock()

    private static func go(_ job: Job) throws { if job.stopped || Notice.one.stopped(job.tool) { throw Trouble("failed:stopped") } }
    private static func act(_ job: Job, secret: Bool = false, _ work: (Grip) throws -> Void) throws -> Any? {
        let ref = try job.text("ref")
        try go(job)
        turn.lock()
        defer { turn.unlock() }
        try go(job)
        let grip = try Reading.again(ref, job)
        if grip.now.secret, !secret { throw Trouble("denied:secret") }
        Notice.one.begin(job.tool, FillRules.notice(job.data["name"] as? String ?? "", grip.page.app, chinese: job.language.hasPrefix("zh")), grip.now.box)
        defer { Notice.one.end(job.tool) }
        try work(grip)
        return true
    }
    private static func settable(_ one: AXUIElement, _ name: String) -> Bool {
        var able = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(one, name as CFString, &able) == .success && able.boolValue
    }
    private static func able(_ one: AXUIElement) -> [String] {
        var names: CFArray?
        return AXUIElementCopyActionNames(one, &names) == .success ? names as? [String] ?? [] : []
    }

    // MARK: 点

    static func click(_ job: Job) throws -> Any? {
        try act(job) { grip in
            guard grip.now.on else { throw Trouble("failed:cantPress") }
            let one = grip.element
            if able(one).contains(kAXPressAction) {
                let from = Date()
                switch AXUIElementPerformAction(one, kAXPressAction as CFString) {
                case .success: return
                case .invalidUIElement: throw Trouble("gone:element")
                case .actionUnsupported, .notImplemented: break
                // 点开菜单、弹出要回答的窗口时，要等它关掉才回答：等满了算点到了。别的不再补一下，免得点两次
                default: if Date().timeIntervalSince(from) > 0.9 { return }; throw Trouble("failed:cantPress")
                }
            }
            if grip.now.role == "field", settable(one, kAXFocusedAttribute), one.set(kAXFocusedAttribute, kCFBooleanTrue) { return }
            if grip.now.role == "row", settable(one, kAXSelectedAttribute), one.set(kAXSelectedAttribute, kCFBooleanTrue) { return }
            try poke(one, grip.now.box, job)
        }
    }
    /// 那一点上最上面的是不是它，或者它里面的。
    private static func exposed(_ one: AXUIElement, _ at: CGPoint) -> Bool {
        let all = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(all, 1)
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(all, Float(at.x), Float(at.y), &hit) == .success else { return false }
        for _ in 0..<60 {
            guard let now = hit else { return false }
            if CFEqual(now, one) { return true }
            hit = now.element(kAXParentAttribute)
        }
        return false
    }
    /// 没有现成的动作，在它中间点一下，指针马上放回去。
    private static func poke(_ one: AXUIElement, _ box: CGRect?, _ job: Job) throws {
        guard let box, box.width >= 1, box.height >= 1 else { throw Trouble("failed:cantPress") }
        let at = CGPoint(x: box.midX, y: box.midY)
        // 用户正拖着东西，等他放手
        for _ in 0..<50 where CGEventSource.buttonState(.combinedSessionState, button: .left) { usleep(20_000) }
        guard !CGEventSource.buttonState(.combinedSessionState, button: .left) else { throw Trouble("failed:cantPress") }
        guard exposed(one, at) else { throw Trouble("failed:covered") }
        try go(job)
        let (source, back) = (CGEventSource(stateID: .privateState), CGEvent(source: nil)?.location)
        for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
            let event = CGEvent(mouseEventSource: source, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)
            event?.flags = []
            event?.setIntegerValueField(.mouseEventClickState, value: 1)
            post(event)
            usleep(40_000)
        }
        if let back { CGWarpMouseCursorPosition(back) }
    }

    // MARK: 滚

    static func scrollTo(_ job: Job) throws -> Any? {
        try act(job, secret: true) { grip in
            let one = grip.element
            if !(able(one).contains("AXScrollToVisible") && one.act("AXScrollToVisible")) { try roll(one) }
            // 网页会慢慢滚过去，停稳了再记它在哪
            var last = one.frame
            for _ in 0..<12 {
                usleep(80_000)
                let now = one.frame
                if now == last { break }
                last = now
            }
            Reading.looks.moved(grip.page.id, grip.n, last)
        }
    }
    /// 苹果自己的列表、文稿不认“滚到看得见”，只能拉外面的滚动条。
    private static func roll(_ one: AXUIElement) throws {
        var (at, areas) = (one.element(kAXParentAttribute), 0)
        for _ in 0..<60 {
            guard let now = at else { break }
            at = now.element(kAXParentAttribute)
            guard now.read(kAXRoleAttribute, String.self) == kAXScrollAreaRole, let view = now.frame, let box = one.frame else { continue }
            let inside = now.kids.first { $0.read(kAXRoleAttribute, String.self) != kAXScrollBarRole }
            guard let all = inside?.frame else { continue }
            areas += 1
            let bars = [
                (kAXVerticalScrollBarAttribute, FillRules.rolled(box.minY, box.height, view: (view.minY, view.height), all: (all.minY, all.height))),
                (kAXHorizontalScrollBarAttribute, FillRules.rolled(box.minX, box.width, view: (view.minX, view.width), all: (all.minX, all.width))),
            ]
            for (name, to) in bars {
                guard let to else { continue }
                guard let bar = now.element(name), bar.set(kAXValueAttribute, to as CFNumber) else { throw Trouble("failed:cantScroll") }
            }
        }
        if areas == 0 { throw Trouble("failed:cantScroll") }
    }

    // MARK: 填

    static func fill(_ job: Job) throws -> Any? {
        guard let text = job.data["text"] as? String else { throw Trouble("failed:text") }
        guard text.utf16.count <= 100_000 else { throw Trouble("limit:text") }
        return try act(job) { grip in
            let one = grip.element
            guard grip.now.role == "field", grip.now.on else { throw Trouble("failed:cantFill") }
            if settable(one, kAXValueAttribute), one.set(kAXValueAttribute, text as CFString) {
                // 有的网页过一会儿又改回去，等它改完再看
                usleep(inWeb(one) ? 250_000 : 60_000)
                if FillRules.took(text, Reading.value(of: one)) { return }
            }
            try type(text, one, grip, job)
            usleep(200_000)
            guard FillRules.took(text, Reading.value(of: one)) else { throw Trouble("failed:notFilled") }
        }
    }
    private static func inWeb(_ one: AXUIElement) -> Bool {
        var at: AXUIElement? = one
        for _ in 0..<60 {
            guard let now = at else { return false }
            if now.read(kAXRoleAttribute, String.self) == "AXWebArea" { return true }
            at = now.element(kAXParentAttribute)
        }
        return false
    }
    /// 键盘真的在它那里，而且不是密码框。
    private static func typing(_ one: AXUIElement, _ app: AXUIElement, _ pid: pid_t) -> Bool {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid, let focus = app.element(kAXFocusedUIElementAttribute), CFEqual(focus, one) else { return false }
        return focus.many([kAXRoleAttribute, kAXSubroleAttribute]).last as? String != kAXSecureTextFieldSubrole
    }
    /// 像键盘一样打，不动剪贴板。每打几个字看一眼键盘还在不在那里，用户换了地方就停。
    private static func type(_ text: String, _ one: AXUIElement, _ grip: Grip, _ job: Job) throws {
        let keys = FillRules.strokes(text, lines: one.read(kAXRoleAttribute, String.self) == kAXTextAreaRole)
        guard keys.count <= 5000 else { throw Trouble("limit:text") }
        let (app, pid) = (AXUIElementCreateApplication(grip.page.pid), grip.page.pid)
        AXUIElementSetMessagingTimeout(app, 1)
        app.set(kAXFrontmostAttribute, kCFBooleanTrue)
        one.element(kAXWindowAttribute)?.act(kAXRaiseAction)
        one.set(kAXFocusedAttribute, kCFBooleanTrue)
        for _ in 0..<20 where !typing(one, app, pid) { usleep(50_000) }
        let here = { guard typing(one, app, pid) else { throw Trouble("failed:cantFocus") } }
        try here()
        // 输入法会把字母拿去拼，先换成英文键盘，打完换回来
        let before = DispatchQueue.main.sync(execute: plainKeyboard)
        defer { if let before { DispatchQueue.main.sync { _ = TISSelectInputSource(before) } } }
        if before != nil { usleep(100_000) }
        // 先选中原来的，打上去就换掉了
        let old = Reading.value(of: one).utf16.count
        if old > 0 {
            var all = CFRange(location: 0, length: old)
            one.set(kAXSelectedTextRangeAttribute, AXValueCreate(.cfRange, &all)!)
            var (now, got) = (CFRange(), false)
            if let said: AXValue = one.read(kAXSelectedTextRangeAttribute) { got = AXValueGetValue(said, .cfRange, &now) && now.length == old }
            if !got {
                let key = DispatchQueue.main.sync { selectAllKey() }
                try here()
                press(key, .maskCommand)
                usleep(60_000)
            }
            if keys.isEmpty { try here(); press(CGKeyCode(kVK_Delete)) }
        }
        let source = CGEventSource(stateID: .privateState)
        for (n, key) in keys.enumerated() {
            try go(job)
            if n % 8 == 0 { try here() }
            // 聊天的框里单按回车是发出去，带着 ⇧ 才是换行
            if key == "\n" { press(CGKeyCode(kVK_Return), .maskShift) } else {
                let units = Array(key.utf16)
                for down in [true, false] {
                    let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
                    event?.flags = []
                    event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
                    post(event)
                }
            }
            usleep(4_000)
        }
    }
    /// 正开着输入法就换成英文键盘，返回原来的；本来就是键盘的不动。只能在主线程上叫。
    private static func plainKeyboard() -> TISInputSource? {
        guard let now = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(), let kind = TISGetInputSourceProperty(now, kTISPropertyInputSourceType) else { return nil }
        guard Unmanaged<CFString>.fromOpaque(kind).takeUnretainedValue() != kTISTypeKeyboardLayout, let plain = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue() else { return nil }
        return TISSelectInputSource(plain) == noErr ? now : nil
    }
    private static func selectAllKey() -> CGKeyCode {
        TISCopyCurrentASCIICapableKeyboardLayoutInputSource().flatMap { keyFor("a", on: $0.takeRetainedValue()) } ?? CGKeyCode(kVK_ANSI_A)
    }
}
