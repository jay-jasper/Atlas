// 按住 ⌥ 或 ⌘ 按 Tab 换窗口。整块由 Atlas 画、由 Atlas 判断：窗口的标题、小图、打了什么字都不告诉工具。
//
// 平时不听键盘：⌥Tab 是向系统登记的快捷键，按下以后、松手以前才收键。⌘Tab 是系统自己的，登记不了，
// 所以平时只听修饰键，按住 ⌘ 时才收键；系统的 ⌘Tab 一直没动过，这个程序没了它马上就回来，没有要还原的。
import AppKit
import Carbon.HIToolbox

final class Switcher {
    /// 真的会动到用户的几下。自检时换成假的。
    struct Levers {
        var go = Panes.go
        var show: (PaneWindow) -> Void = { $0.show() }
        /// 这个修饰键还按着没有。
        var holding: (CGEventFlags) -> Bool = { CGEventSource.flagsState(.combinedSessionState).contains($0) }
    }
    private let levers: Levers
    /// 键只有一份，所以同时只有一份，后来的换掉先来的。
    private(set) static var now: Switcher?
    private let job: Job
    private var options: [String: Any] = [:]
    private let view: PaneWindow
    private let refused: PaneRefused
    let lister: PaneLister
    private(set) var habits: PaneHabits
    private let notices = Notices()
    private lazy var trust = Trust { [weak self] may in
        self?.job.say(["access": may])
        self?.makeTaps()
        self?.settle()
    }

    /// 打开时有的全部窗口，和过滤以后的。
    private var all: [Pane] = []
    private(set) var list: [Pane] = []
    private var texts: [CGWindowID: String] = [:]
    private(set) var chosen = 0
    private(set) var open = false
    /// 按了 Tab，窗口还没列好。
    private var waiting: PaneWaiting?
    private var typing = PaneTyping()
    private var opened = Date()
    private var same = false
    /// 正问要不要退出哪个应用。
    private var quitting: NSRunningApplication?
    /// 做不了的事，说一句为什么。
    private var sorry = ""
    private var nudge = PaneNudge()
    /// 按下修饰键就先列好的，Tab 一到马上能用。
    private var ready: (at: Date, panes: [Pane])?
    private var warming = false
    private var watcher: Timer?
    /// 名单里的应用正全屏着，键让给它。
    private var giving = false
    /// 收键的那边刚处理过的，热键这边就不再算一遍。
    private var handled = Date.distantPast

    private var ignored: [String] { options["ignore"] as? [String] ?? [] }
    private var away: Bool { options["away"] as? Bool ?? true }
    /// 没有窗口的应用也列。
    private var bare: Bool { options["bare"] as? Bool ?? true }
    private var command: Bool { options["key"] as? String == "cmd" }
    private var hold: CGEventFlags { command ? .maskCommand : .maskAlternate }

    // MARK: 开和关
    static func open(_ job: Job) {
        now?.job.fail("failed:replaced")
        let home = (job.data["home"] as? String).map { URL(fileURLWithPath: $0) }
        let one = Switcher(job, PaneLister(home?.appendingPathComponent("places.json"), remember: true), PaneHabits(home?.appendingPathComponent("habits.json"), (job.data["lock"] as? String).flatMap { Data(base64Encoded: $0) }))
        now = one
        job.onTell = { [weak one] in one?.set($0) }
        job.onStop = { one.close() }
        one.start()
    }
    init(_ job: Job, _ lister: PaneLister, _ habits: PaneHabits, _ levers: Levers = Levers()) {
        (self.job, self.lister, self.habits, self.levers) = (job, lister, habits, levers)
        options = job.data["now"] as? [String: Any] ?? [:]
        (view, refused) = (PaneWindow(job.words), PaneRefused(job.words))
        makeTaps()
    }
    private func start() {
        lister.late = { [weak self] in
            guard let self, open else { return }
            replace(lister.again(ignored: ignored, away: away, bare: bare))
        }
        view.board.pick = { [weak self] n in
            guard let self else { return }
            chosen = n
            typing.moved()
            finish(true)
        }
        view.board.hover = { [weak self] n in
            guard let self, nudge.moved(NSEvent.mouseLocation), options["point"] as? Bool ?? true, n != chosen else { return }
            select(n)
        }
        view.board.wheel = { [weak self] by in self.map { $0.select($0.chosen + by) } }
        view.board.close = { [weak self] n in
            guard let self, list.indices.contains(n) else { return }
            select(n)
            act(.close)
        }
        notices.onFront { [weak self] in self?.settle() }
        notices.on(NSWorkspace.activeSpaceDidChangeNotification) { [weak self] in self?.settle() }
        trust.on = true
        job.say(["access": trust.may])
        set([:])
    }
    /// 没写的不变。
    private func set(_ new: [String: Any]) {
        let was = hold
        options.merge(new) { $1 }
        view.wear(PaneSkin(options["skin"] as? [String: Any]))
        if hold != was { finish(false) }
        settle()
    }
    private func close() {
        finish(false)
        trust.on = false
        settle()
        [keys, heldKeys].forEach(OldTaps.keep)
        notices.close()
        lister.close()
        refused.hide()
        if Switcher.now === self { Switcher.now = nil }
    }

    // MARK: 听键
    private static let mods: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
    private var idle: Bool { !open && waiting == nil }
    /// 照现在的设置，该登记的登记，该听的听。
    private func settle() {
        giving = gives()
        let fixed = trust.may && !command && !giving
        if fixed != self.fixed.held {
            if fixed { self.fixed.hold([(kVK_Tab, optionKey, "next"), (kVK_Tab, optionKey | shiftKey, "back"), (kVK_ANSI_Grave, optionKey, "same")]) } else { self.fixed.release() }
        }
        let listen = trust.may && command
        if listen != heldKeys.on { heldKeys.on = listen }
        // 用 ⌥ 时只是旁听，不拦在按键的路上：按下就先把窗口列好，松手就切
        if trust.may, !command {
            glance = glance ?? NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged) { [weak self] in self?.turned(CGEventFlags(rawValue: UInt64($0.modifierFlags.rawValue))) }
        } else {
            glance.map(NSEvent.removeMonitor)
            glance = nil
        }
        if !trust.may, keys.on { keys.on = false }
    }
    private var glance: Any?
    /// 只听修饰键，用 ⌘ 时才开：拦在前面，Tab 到以前来得及开始收键。
    private var heldKeys: Tap!
    /// 按住期间收键。
    private var keys: Tap!
    private func makeTaps() {
        [keys, heldKeys].forEach(OldTaps.keep)
        heldKeys = Tap([.flagsChanged]) { [weak self] _, event in
            self?.turned(event.flags)
            return event
        }
        keys = Tap([.keyDown]) { [weak self] _, event in self?.pressed(event) == true ? nil : event }
    }
    private func turned(_ flags: CGEventFlags) {
        let held = flags.intersection(Switcher.mods)
        guard held.contains(hold) else { return released() }
        guard idle, held.subtracting(.maskShift) == hold else { return }
        // 刚进、刚出全屏时系统说得晚，按下的这一刻再看一次。不在名单里的应用不用看
        settle()
        guard !giving else { return }
        if command, !typingSecret { keys.on = true }
        if held == hold { warm() }
    }
    func released() {
        finish(true)
        if keys.on { keys.on = false }
    }
    /// 返回收下了没有。
    func pressed(_ event: CGEvent) -> Bool {
        let (key, flags) = (event.getIntegerValueField(.keyboardEventKeycode), event.flags.intersection(Switcher.mods))
        let only = key == kVK_ANSI_Grave // ⌥` 只看这个应用的
        if key == kVK_Tab || only, flags.subtracting(.maskShift) == hold {
            if idle, giving { return false }
            handled = Date()
            tab(flags.contains(.maskShift), only)
            return true
        }
        guard open else { return waiting != nil }
        switch Int(key) {
        case kVK_Escape: back()
        case kVK_Delete:
            typing.erase()
            act(.filter)
        case kVK_LeftArrow: turn(.left)
        case kVK_RightArrow: turn(.right)
        case kVK_DownArrow: turn(.down)
        case kVK_UpArrow: turn(.up)
        case kVK_Return, kVK_Space, kVK_ANSI_KeypadEnter: finish(true)
        default:
            // 按住不放会一直来，不能一口气关掉好几个
            guard event.getIntegerValueField(.keyboardEventAutorepeat) == 0, let one = Panes.character(key) else { break }
            act(typing.type(one) { text in all.contains { matches($0, text) } })
        }
        return true
    }
    /// 向系统登记的。开着的时候由上面先收走，轮不到它们；输密码时上面收不到，全靠它们。
    private lazy var fixed = HotKeys { [weak self] name in
        guard let self, -handled.timeIntervalSinceNow > 0.1 else { return }
        if idle {
            settle()
            // 刚刚全屏，还没来得及放开：还给它
            if giving { return press(CGKeyCode(name == "same" ? kVK_ANSI_Grave : kVK_Tab), name == "back" ? [.maskAlternate, .maskShift] : .maskAlternate) }
        }
        tab(name == "back", name == "same")
        if open, typingSecret { loose.hold(Switcher.looseKeys) }
    }
    /// 输密码时面板开着才登记：方向键、回车、Esc。
    private lazy var loose = HotKeys { [weak self] name in
        guard let self, open else { return }
        switch name {
        case "esc": back()
        case "go": finish(true)
        case "left": turn(.left)
        case "right": turn(.right)
        case "up": turn(.up)
        default: turn(.down)
        }
    }
    private static let looseKeys: [HotKeys.Key] = [(kVK_Escape, optionKey, "esc"), (kVK_Return, optionKey, "go"), (kVK_LeftArrow, optionKey, "left"), (kVK_RightArrow, optionKey, "right"), (kVK_UpArrow, optionKey, "up"), (kVK_DownArrow, optionKey, "down")]
    /// 名单里的应用正全屏着，键就归它，里面的系统自己换窗口。
    private func gives() -> Bool {
        guard let app = front.app, (options["yield"] as? [String] ?? []).contains(app.bundleIdentifier ?? "") else { return false }
        return Panes.fills(Panes.frames(of: app.processIdentifier), NSScreen.screens.map { (flip($0.frame), $0.safeAreaInsets.top) })
    }
    /// 面板开着时每 50 毫秒看一眼键还按着没有：松手的消息漏了、密码框占着键盘时，也收得起来。
    private func watch(_ on: Bool) {
        watcher?.invalidate()
        watcher = nil
        guard on else { return }
        let timer = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in
            guard let self, !levers.holding(hold) else { return }
            released()
        }
        RunLoop.main.add(timer, forMode: .common)
        watcher = timer
    }

    // MARK: 列出来
    private func matches(_ one: Pane, _ text: String) -> Bool {
        let known = texts[one.id] ?? searchable(one.title) + "\n" + searchable(one.name)
        texts[one.id] = known
        return known.contains(text)
    }
    /// 窗口多了，同一个应用的排在一起。
    private func arranged(_ panes: [Pane]) -> [Pane] { panes.count > 12 ? Panes.grouped(panes) { $0.pid } : panes }
    private func wanted(_ panes: [Pane]) -> [Pane] { same ? panes.filter { $0.pid == front.app?.processIdentifier && $0.spot != .empty } : panes }
    /// 先在后面列着。⌥ 也用来打特殊字符，后面不是 Tab 就算了。
    private func warm() {
        guard !warming, ready.map({ -$0.at.timeIntervalSinceNow > 0.5 }) ?? true else { return }
        warming = true
        lister.list(ignored: ignored, away: away, bare: bare) { [weak self] panes in
            guard let self else { return }
            (warming, ready) = (false, (Date(), panes))
            if waiting != nil { arrived(panes) }
        }
    }
    private func start(_ back: Bool, _ only: Bool) {
        (same, opened, waiting) = (only, Date(), PaneWaiting(back: back))
        if trust.may, !typingSecret { keys.on = true }
        watch(true)
        if let ready, -ready.at.timeIntervalSinceNow < 0.8 { arrived(ready.panes) } else { warm() }
    }
    private func arrived(_ panes: [Pane]) {
        guard let asked = waiting else { return }
        waiting = nil
        (all, texts, quitting, sorry) = (wanted(panes), [:], nil, "")
        typing.clear()
        guard !all.isEmpty else { return rest() }
        let here = all.contains { $0.pid == front.app?.processIdentifier && $0.spot != .empty }
        let one = all[asked.chosen(all.count, here: here)]
        if asked.released { rest(); return leave(for: one) }
        list = arranged(all)
        chosen = list.firstIndex { $0.id == one.id } ?? 0
        open = true
        if typingSecret { loose.hold(Switcher.looseKeys) }
        let mine = opened
        // 按一下就松手的，不闪出来
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, 0.12 + opened.timeIntervalSinceNow)) { [weak self] in
            if let self, open, opened == mine { draw() }
        }
    }
    /// 换一批窗口，指着的还是原来那个。
    private func replace(_ panes: [Pane]) {
        let id = list.indices.contains(chosen) ? list[chosen].id : 0
        (all, texts) = (wanted(panes), [:])
        if all.isEmpty { return finish(false) }
        list = arranged(typing.text.isEmpty ? all : all.filter { matches($0, typing.text) })
        chosen = list.firstIndex { $0.id == id } ?? min(chosen, max(0, list.count - 1))
        redraw()
    }
    /// 拿掉几张。一张不剩就收起来。
    private func drop(_ gone: (Pane) -> Bool) {
        all.removeAll(where: gone)
        list.removeAll(where: gone)
        if all.isEmpty { return finish(false) }
        chosen = min(chosen, max(0, list.count - 1))
        redraw()
    }
    /// 关、收、藏都要一会儿才生效；没存的窗口会先问，那就还在。过一下照真的再列。
    private func refresh() {
        let mine = opened
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self, open, opened == mine else { return }
            lister.list(ignored: ignored, away: away, bare: bare) { panes in if self.open, self.opened == mine { self.replace(panes) } }
        }
    }

    // MARK: 画
    private func note() -> String {
        let say = job.words
        if typingSecret { return say("正在输入密码：按 Tab 切换，松开后前往。关闭窗口和退出已暂停", "Typing a password: Tab to move, let go to switch. Close and quit are paused") }
        if let quitting { return say("再按一次 Q，退出“\(quitting.localizedName ?? "")”", "Press Q again to quit \(quitting.localizedName ?? "")") }
        if !sorry.isEmpty { return sorry }
        if typing.busy {
            if typing.text.isEmpty { return say("查找窗口：继续输入", "Find a window: keep typing") }
            return list.isEmpty ? say("没有匹配“\(typing.text)”的窗口", "No window matches “\(typing.text)”") : say("查找：\(typing.text)", "Find: \(typing.text)")
        }
        if list.count > 40 { return say("窗口较多，输入名称查找更快　　W 关闭窗口　　Q 退出", "Lots of windows. Typing is quicker     W close     Q quit") }
        return say("输入以查找　　W 关闭窗口　　M 最小化　　H 隐藏　　Q 退出", "Type to find     W close     M minimize     H hide     Q quit")
    }
    private func draw() {
        let (screen, first) = (mouseScreen, !view.shown)
        view.fill(list, chosen: list.isEmpty ? nil : chosen, note: note(), on: screen) { CGPoint(x: screen.visibleFrame.midX - $0.width / 2, y: screen.visibleFrame.midY - $0.height / 2) }
        guard first else { return view.shoot() }
        nudge.start(NSEvent.mouseLocation)
        levers.show(view)
    }
    /// 已经出来了才重画。
    private func redraw() { if view.shown { draw() } }

    // MARK: 选
    private func select(_ n: Int) {
        guard !list.isEmpty else { return }
        chosen = (n % list.count + list.count) % list.count
        typing.moved()
        if quitting != nil || !sorry.isEmpty {
            (quitting, sorry) = (nil, "")
            return redraw()
        }
        guard view.shown else { return }
        view.board.chosen = chosen
        if view.board.plan.tier == .list { view.shoot() }
    }
    private func filter() {
        (quitting, sorry) = (nil, "")
        list = arranged(typing.text.isEmpty ? all : Panes.ranked(all.filter { matches($0, typing.text) }, habit: habits[typing.text]) { $0.bundle })
        chosen = typing.text.isEmpty ? list.firstIndex { $0.id == all[min(1, all.count - 1)].id } ?? 0 : 0
    }
    private func turn(_ way: PaneWay) { select(Panes.step(chosen, way, columns: view.board.plan.tier == .list ? 1 : view.board.plan.columns, count: list.count)) }
    /// Esc：先清掉打的字，再按才取消。
    private func back() {
        if typing.busy || quitting != nil {
            typing.clear()
            act(.filter)
        } else { finish(false) }
    }
    func tab(_ back: Bool, _ only: Bool) {
        if waiting != nil { waiting?.tab(back: back); return }
        guard open else { return start(back, only) }
        if let step = typing.settle() { act(step) }
        select(chosen + (back ? -1 : 1))
    }
    private func finish(_ go: Bool) {
        if waiting != nil {
            if go { waiting?.released = true } else { waiting = nil; rest() }
            return
        }
        guard open else { return }
        if go, let step = typing.settle() { act(step) }
        guard open else { return } // 关的是最后一个
        open = false
        let one = go && list.indices.contains(chosen) ? list[chosen] : nil
        rest()
        guard let one else { return }
        if !typing.text.isEmpty { habits.learn(typing.text, one.bundle) }
        leave(for: one)
    }
    /// 收起来，什么都不留着。⌘ 还按着时接着收键，再按 Tab 还是我们的；松手才停。
    private func rest() {
        watch(false)
        loose.release()
        view.hide()
        if !command, keys.on { keys.on = false }
        (all, list, texts, ready, quitting) = ([], [], [:], nil, nil) // 刚换过，次序也变了
    }
    private func leave(for one: Pane) {
        levers.go(one) { [weak self] how in
            if how == .refused { self?.refused.show(one.name) }
            if how == .missing { self?.lister.missing(one.id) }
        }
    }
    private func act(_ step: PaneTyping.Step) {
        if step == .filter {
            filter()
            return redraw()
        }
        guard list.indices.contains(chosen) else { return }
        let (one, say) = (list[chosen], job.words)
        (quitting, sorry) = (nil, "")
        // 输密码时按的字不该到这里来，来了也不关、不退
        if typingSecret, step == .close || step == .quit || step == .ask { return redraw() }
        if one.window == nil, step == .close || step == .minimize {
            sorry = one.spot == .empty ? say("此应用没有窗口。按两次 Q 可退出", "It has no windows. Press Q twice to quit it") : one.spot == .full || one.spot == .away ? say("窗口在其他桌面，请先切换过去再关闭", "It’s on another desktop. Switch to it before closing") : say("此应用没有响应", "This app isn’t responding")
            return redraw()
        }
        // 去问别的应用，它卡着时要等，不能占着收键的这条线
        let later = { (job: @escaping () -> Void) in DispatchQueue.global(qos: .userInitiated).async(execute: job) }
        switch step {
        case .close:
            later { one.window?.close() }
            drop { $0.id == one.id }
            refresh()
        case .minimize:
            later { one.window?.minimize() }
            refresh()
        case .hide:
            one.app?.hide()
            refresh()
        case .ask:
            quitting = one.app
            redraw()
        case .quit:
            one.app?.terminate()
            drop { $0.pid == one.pid }
            refresh()
        case .wait:
            DispatchQueue.main.asyncAfter(deadline: .now() + PaneTyping.pause) { [weak self] in if let self, open, let step = typing.settle() { act(step) } }
            redraw()
        case .filter: break
        }
    }
}

/// 只列一次、只切一次的：“找一个窗口”用。标题要交给工具，因为单子画在它自己的界面里，所以要 `windows.control`。
enum PaneJobs {
    private static func list(_ job: Job, ignored: [String], away: Bool, bare: Bool) throws -> [Pane] {
        guard AXIsProcessTrusted() else { throw Trouble("system:accessibility") }
        let (done, home) = (DispatchSemaphore(value: 0), (job.data["home"] as? String).map { URL(fileURLWithPath: $0) })
        var found: [Pane]?
        DispatchQueue.main.async {
            // 面板那份刚记的还没写进文件时，照它的
            let lister = Switcher.now.map { PaneLister(places: $0.lister.places) } ?? PaneLister(home?.appendingPathComponent("places.json"))
            lister.list(ignored: ignored, away: away, bare: bare, limit: 1.5) { panes in
                found = panes
                withExtendedLifetime(lister) { _ = done.signal() }
            }
        }
        guard done.wait(timeout: .now() + 4) == .success, let found else { throw Trouble("limit:time") }
        return found
    }
    private static func one(_ job: Job) throws -> Pane {
        guard let pane = try list(job, ignored: [], away: true, bare: true).first(where: { Int($0.id) == job.data["id"] as? Int }) else { throw Trouble("gone:window") }
        return pane
    }
    static func all(_ job: Job) throws -> Any? {
        try list(job, ignored: job.data["ignore"] as? [String] ?? [], away: job.data["away"] as? Bool ?? true, bare: job.data["bare"] as? Bool ?? true).map { one in
            ["id": one.id, "title": one.title, "name": one.name, "app": one.bundle, "icon": picture(one.icon, 32) ?? "", "spot": "\(one.spot)", "find": searchable("\(one.title) \(one.name)") + "\n" + searchable(one.name)] as [String: Any]
        }
    }
    static func go(_ job: Job) throws -> Any? {
        let (pane, done) = (try one(job), DispatchSemaphore(value: 0))
        var how = PaneArrival.refused
        DispatchQueue.main.async { Panes.go(pane) { how = $0; done.signal() } }
        guard done.wait(timeout: .now() + 5) == .success, how != .refused else { throw Trouble("failed:cantSwitch \(pane.name)") }
        return true
    }
    static func close(_ job: Job) throws -> Any? {
        guard let window = try one(job).window else { throw Trouble("failed:elsewhere") }
        window.close()
        return true
    }
}
