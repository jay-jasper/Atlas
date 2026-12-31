// 按住 ⌘ 等一下，列出当前应用和系统的全部快捷键，点一条就执行。按了什么、菜单里有什么都不告诉工具。
//
// 都是旁听，不拦在按键的路上：平时只听修饰键，按住 ⌘ 以后才听别的键和鼠标（用了快捷键就不出来）。
// 只有单子开着、又一眼看不完时才收走滚轮。
import AppKit

final class ShortcutHints {
    private static var now: ShortcutHints?
    private let job: Job
    private var options: [String: Any] = [:]
    private var trigger = HintTrigger()
    private let notices = Notices()
    private lazy var trust = Trust { [weak self] may in
        self?.job.say(["access": may])
        self?.makeWheel()
        self?.settle()
    }
    /// 听修饰键，和按着 ⌘ 时听别的。
    private var flags: Any?, others: Any?
    private var held = false
    private var round = 0
    /// 等着出来，或者已经开着。没事时 `cancel` 什么都不做。
    private var busy = false
    private var shown = false
    private var watcher: Timer?

    private let board = HintBoard()
    /// 第一次出来才建。
    private lazy var window: Cover = {
        let (window, glass) = (Cover(.zero, level: .statusBar), NSVisualEffectView())
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 18
        glass.layer?.masksToBounds = true
        board.autoresizingMask = [.width, .height]
        glass.addSubview(board)
        (window.contentView, window.hasShadow) = (glass, true)
        return window
    }()

    static func open(_ job: Job) {
        now?.job.fail("failed:replaced")
        let one = ShortcutHints(job)
        now = one
        job.onTell = { [weak one] in one?.set($0) }
        job.onStop = { one.close() }
        one.start()
    }
    private init(_ job: Job) {
        self.job = job
        options = job.data["now"] as? [String: Any] ?? [:]
    }
    private func start() {
        board.words = job.words
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1) // 应用没反应时，每问一句最多等一秒
        board.picked = { [weak self] line in
            self?.cancel()
            if line.on { line.run() }
        }
        board.scrolled = { [weak self] in self?.other() }
        notices.onFront { [weak self] in self?.cancel() }
        makeWheel()
        trust.on = true
        job.say(["access": trust.may])
        set([:])
    }
    private func set(_ new: [String: Any]) {
        options.merge(new) { $1 }
        let (hold, double) = (options["hold"] as? Double ?? 1, options["double"] as? Bool ?? false)
        if trigger.hold != hold || trigger.double != double {
            trigger = HintTrigger(double: double, hold: hold)
            cancel()
        }
        settle()
    }
    /// 关掉了、没有权限就什么都不听。
    private func settle() {
        let on = trust.may && trigger.hold > 0
        if !on { cancel(); hear(false); held = false }
        guard on != (flags != nil) else { return }
        if on {
            flags = NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged) { [weak self] in self?.turned(HintMods(CGEventFlags(rawValue: UInt64($0.modifierFlags.rawValue))), at: $0.timestamp) }
        } else {
            flags.map(NSEvent.removeMonitor)
            flags = nil
        }
    }
    private func close() {
        trust.on = false
        settle()
        OldTaps.keep(wheel)
        notices.close()
        if ShortcutHints.now === self { ShortcutHints.now = nil }
    }

    // MARK: 听
    private func hear(_ on: Bool) {
        guard on != (others != nil) else { return }
        if on {
            others = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .rightMouseDown, .scrollWheel]) { [weak self] _ in self?.other() }
        } else {
            others.map(NSEvent.removeMonitor)
            others = nil
        }
    }
    private func turned(_ mods: HintMods, at time: Double) {
        let said = trigger.flags(mods, at: time)
        held = mods.contains(.command)
        hear(held || trigger.half)
        if !held, trigger.half {
            // 两下之间也要听着，过了就不听
            DispatchQueue.main.asyncAfter(deadline: .now() + HintTrigger.gap) { [weak self] in if let self, !held { hear(false) } }
        }
        // 开着时再按 ⇧、⌥、⌃：只亮对得上的，不收
        if shown, held { board.mods = mods } else if case let .wait(hold) = said, !typingSecret { wait(hold) } else { cancel() }
    }
    /// 按了别的键、点了别处、滚了一下。
    private func other() {
        _ = trigger.other()
        cancel()
    }
    private var wheel: Tap!
    private func makeWheel() {
        OldTaps.keep(wheel)
        wheel = Tap([.scrollWheel]) { [weak self] _, event in
            guard let self, shown else { return event }
            board.scroll(event)
            return nil
        }
    }

    // MARK: 出来
    private func wait(_ hold: Double) {
        guard let app = front.app else { return }
        (busy, round) = (true, round + 1)
        let mine = round
        DispatchQueue.main.asyncAfter(deadline: .now() + hold * 0.6) { [weak self] in
            guard mine == self?.round else { return }
            DispatchQueue.global(qos: .userInteractive).async {
                let from = Date()
                let items = menus(app, only: true)
                DispatchQueue.main.asyncAfter(deadline: .now() + max(0, hold * 0.4 - Date().timeIntervalSince(from))) { if let self, mine == self.round { self.show(app, items) } }
            }
        }
    }
    private func show(_ app: NSRunningApplication, _ items: [MenuItem]) {
        guard !items.isEmpty, !typingSecret else { return cancel() }
        let pins = (options["pins"] as? [String: [String]])?[app.bundleIdentifier ?? ""] ?? []
        let lines = items.map { one in HintLine(title: one.title, group: one.titles[0], full: one.titles.joined(separator: " › "), keys: one.keys, on: one.on) { one.element.act(kAXPressAction) } }
        board.groups = HintLine.grouped(lines + HintLine.system(job.words), pins: pins, job.words)
        let screen = mouseScreen.visibleFrame
        let size = board.arrange(CGSize(width: screen.width * 0.92, height: screen.height * 0.86))
        window.setFrame(CGRect(x: screen.midX - size.width / 2, y: screen.midY - size.height / 2, width: size.width, height: size.height), display: true)
        board.frame = window.contentView!.bounds
        board.needsDisplay = true
        window.orderFrontRegardless()
        shown = true
        if board.plan.more { wheel.on = true }
        // 开着时每 0.1 秒看一眼 ⌘ 还按着没有：松手的消息漏了、密码框占了键盘时，也收得起来
        watcher = .scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in if !CGEventSource.flagsState(.combinedSessionState).contains(.maskCommand) { self?.cancel() } }
    }
    private func cancel() {
        guard busy else { return }
        (busy, round) = (false, round + 1)
        watcher?.invalidate()
        watcher = nil
        guard shown else { return }
        shown = false
        window.orderOut(nil)
        if wheel.on { wheel.on = false }
        board.groups = []
    }
}
