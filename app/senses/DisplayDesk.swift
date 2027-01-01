// 显示器归谁用：几个工具一起用时只有这一份，后说的算。还有亮度键、音量键，和跟着内建屏变。
// 压暗记着是谁要的，要过的都走了就马上恢复；只是看着的不算。除了写明的，都在主线程上。
import AppKit
import CoreAudio

final class DisplayDesk {
    static let one = DisplayDesk()
    /// 有哪几块屏，和去问一块屏现在怎样。自检时换成假的。
    static var levers: (found: () -> [Display], ask: (Display) -> Void) = ({ NSScreen.screens.map { Display($0) } }, { $0.probe() })
    private static let leaving: Void = onLeave { Dim.leave() }

    private struct User {
        let job: Job
        let note: URL
        var keys = false, volume = false, follow = false
        /// 只是开着界面，要看到内建屏现在多亮。
        var watch = false
        /// 用户要单独调的，不跟着内建屏。
        var apart: Set<String> = []
        var listens: Bool { keys || volume }
    }
    private var users: [User] = []
    private(set) var displays: [Display] = []
    /// 要过压暗的那几件活。
    private var dimmers: Set<Int> = []
    /// 用户调过的，屏幕醒来以后再设一遍：很多显示器会忘。
    private var chosen: [String: [String: Double]] = [:]
    private var watched: [(NotificationCenter, NSObjectProtocol)] = []
    private lazy var hint = Hint(size: 15)
    private var mark: URL? { users.first?.note }
    private var about: [[String: Any]] { displays.map(\.about) }

    // MARK: 做一次的，在后面的线程上

    static func list(_ job: Job) throws -> Any {
        fresh()
        return DispatchQueue.main.sync { one.about }
    }
    /// 调一块屏，真的写给显示器了才答。答这块屏现在怎样。
    static func set(_ job: Job) throws -> Any {
        let (key, wants) = (try job.text("key"), wanted(job.data))
        guard !wants.isEmpty else { throw Trouble("failed:displays.values") }
        fresh()
        let display = try DispatchQueue.main.sync { try one.set(key, wants, tool: job.tool) }
        Channel.line.sync {}
        return DispatchQueue.main.sync { display.about }
    }
    /// 有工具开着就一直是新的；没有就现在去问一遍，等它答完。
    private static func fresh() {
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.main.async {
            if one.users.isEmpty || one.displays.isEmpty { one.look { done.signal() } } else { done.signal() }
        }
        done.wait()
    }
    /// 先亮度后压暗：亮度到底了，压暗才算数。
    private static func wanted(_ all: [String: Any]) -> [(String, Double)] {
        ["light", "dark", "contrast", "volume"].compactMap { name in (all[name] as? Double).map { (name, $0) } }
    }
    private func set(_ key: String, _ wants: [(String, Double)], tool: String) throws -> Display {
        guard let one = displays.first(where: { $0.key == key }) else { throw Trouble("gone:display") }
        if let (what, _) = wants.first(where: { one.values[$0.0] == nil }) { throw Trouble("unsupported:displays.\(what)") }
        // 压暗要有人一直开着，才知道什么时候恢复
        let mine = users.filter { $0.job.tool == tool }.map(\.job.id)
        let darkens = wants.contains { what, value in what == "dark" && value > 0 || what == "light" && one.soft && value < 1 }
        if darkens, mine.isEmpty { throw Trouble("failed:displays.open") }
        for (what, value) in wants { change(one, what, value, by: mine) }
        tell()
        return one
    }

    // MARK: 一直开着的

    static func open(_ job: Job) throws {
        let note = URL(fileURLWithPath: try job.text("note"))
        _ = leaving
        one.begin(job, note)
    }
    private func begin(_ job: Job, _ note: URL) {
        Dim.recover(note.deletingLastPathComponent())
        if users.isEmpty { watch() } else if !displays.isEmpty { job.say(["displays": about]) }
        users.append(User(job: job, note: note))
        job.onStop = { [weak self] in self?.leave(job) }
        job.onTell = { [weak self] in self?.told($0, job) }
        settle(job.data, job)
        look(again: true)
    }
    private func leave(_ job: Job) {
        users.removeAll { $0.job === job }
        dimmers.remove(job.id)
        if dimmers.isEmpty, brighten() { tell() }
        tune()
        guard users.isEmpty else { return }
        [later, saving].forEach { $0?.cancel() }
        watched.forEach { $0.removeObserver($1) }
        (watched, chosen, unsaved, before, taken) = ([], [:], [:], [:], [])
    }
    private func told(_ now: [String: Any], _ job: Job) {
        settle(now, job)
        switch now["do"] as? String {
        case "change":
            // 几块一起调的，一次全设好，跟着内建屏的那边不会看到一半
            for (key, raw) in now["all"] as? [String: [String: Any]] ?? [:] {
                let one = displays.first { $0.key == key }
                for (what, value) in DisplayDesk.wanted(raw) {
                    if let one { change(one, what, value, by: [job.id]) } else if what != "dark" { chosen[key, default: [:]][what] = value }
                }
            }
            tell(but: job)
        // 命令调的是鼠标所在的那块，内建屏也算
        case "nudge": if let up = now["up"] as? Bool, underMouse().map({ nudge($0, up, fine: false, by: [job]) }) != true { job.say(["none": true]) }
        case "restore": rescue(job)
        case "look": look()
        default: break
        }
    }
    /// 换设置。没写的那几样不动。
    private func settle(_ next: [String: Any], _ job: Job) {
        guard let n = users.firstIndex(where: { $0.job === job }) else { return }
        for (key, values) in next["remembered"] as? [String: [String: Double]] ?? [:] { chosen[key, default: [:]].merge(values) { $1 } }
        let listened = users[n].listens
        if let on = next["keys"] as? Bool { users[n].keys = on }
        if let on = next["volume"] as? Bool { users[n].volume = on }
        if let on = next["follow"] as? Bool { users[n].follow = on }
        if let on = next["watch"] as? Bool { users[n].watch = on }
        if let keys = next["apart"] as? [String] { users[n].apart = Set(keys) }
        tune()
        // 有权限就不用说
        if users[n].listens, !listened, !trust.may { job.say(["access": false]) }
    }
    /// 照现在这几个工具要的，开关按键和跟随。
    private func tune() {
        trust.on = users.contains(where: \.listens)
        tap.on = trust.on && trust.may
        follow(users.contains { $0.follow || $0.watch })
        let (apart, follows) = (self.apart, users.contains(where: \.follow))
        pairs = pairs.filter { follows && !apart.contains($0.key) }
    }
    private func tell(but job: Job? = nil) {
        let now = ["displays": about]
        for one in users where one.job !== job { one.job.say(now) }
    }

    // MARK: 找屏

    private var later: DispatchWorkItem?
    private func watch() {
        let hear = { (center: NotificationCenter, name: NSNotification.Name, then: @escaping () -> Void) in
            self.watched.append((center, center.addObserver(forName: name, object: nil, queue: .main) { _ in then() }))
        }
        hear(NSWorkspace.shared.notificationCenter, NSWorkspace.screensDidWakeNotification) { [weak self] in self?.soon() }
        hear(.default, NSApplication.didChangeScreenParametersNotification) { [weak self] in self?.unplugged(); self?.soon() }
    }
    private func soon() {
        later?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.look(again: true) }
        later = work
        // 显示器刚醒时通道还没好
        DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: work)
    }
    /// 重新问一遍每块屏。`again` 是把用户调过的再设一遍。
    private func look(again: Bool = false, then: @escaping () -> Void = {}) {
        // 用户自己要重新找，多半是按过显示器上的按钮，从现在的样子重新跟
        if !again { pairs = [:] }
        let found = DisplayDesk.levers.found()
        Channel.line.async {
            found.forEach(DisplayDesk.levers.ask)
            DispatchQueue.main.async { self.looked(found, again: again); then() }
        }
    }
    private func looked(_ found: [Display], again: Bool) {
        let old = displays
        displays = found
        if again {
            for one in displays where !one.soft {
                for (what, value) in chosen[one.key] ?? [:] where abs((one.values[what] ?? value) - value) > 0.01 { one.set(what, value, mark: mark) }
            }
        }
        for one in displays { if let was = old.first(where: { $0.key == one.key }) { one.inherit(was, mark: mark) } }
        guardLight()
        tell()
    }
    /// 拔了屏：剩下的也不再压着。
    private func unplugged() {
        guard LightRules.lost(displays.map(\.key), DisplayDesk.levers.found().map(\.key)) else { return }
        dimmers = []
        if brighten() { tell() }
    }
    /// 压暗全收掉。返回刚才有没有压着的。
    @discardableResult private func brighten() -> Bool {
        guard Dim.on || displays.contains(where: \.dimmed) else { return false }
        displays.forEach { $0.brighten() }
        Dim.clear()
        guardLight()
        return true
    }

    // MARK: 调

    /// 用户调的，不管是按键、命令还是拖的，都从这里过。`jobs` 是替谁调的。
    private func change(_ one: Display, _ what: String, _ value: Double, by jobs: [Int]) {
        one.set(what, value, mark: mark)
        if one.dimmed { dimmers.formUnion(jobs) }
        // 软件压暗的不记：重新接上、重新打开时都是亮的
        if !one.soft, what != "dark" { remember(one, what, one.values[what] ?? value, wait: 0.4) }
        guardLight()
        if what == "light", !one.inside { pairs[one.key] = nil }
    }
    private var saving: DispatchWorkItem?
    private var unsaved: [String: [String: Double]] = [:]
    /// 拖着、跟着变的时候一直在来，停了再告诉工具存下来。
    private func remember(_ one: Display, _ what: String, _ value: Double, wait: Double) {
        chosen[one.key, default: [:]][what] = value
        guard one.forgets else { return }
        unsaved[one.key, default: [:]][what] = value
        saving?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !unsaved.isEmpty else { return }
            users.forEach { $0.job.say(["remember": self.unsaved]) }
            unsaved = [:]
        }
        saving = work
        DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: work)
    }
    /// 按键和命令调的：在那块屏上写现在多少。
    private func step(_ one: Display, _ what: String, to value: Double, _ words: String, by jobs: [Job]) {
        change(one, what, value, by: jobs.map(\.id))
        if let screen = NSScreen.screens.first(where: { $0.number == one.id }) { show(words, on: screen) }
        tell()
    }
    private func show(_ words: String, on screen: NSScreen, seconds: Double = 1) {
        let area = screen.frame
        hint.show(words, center: NSPoint(x: area.midX, y: area.minY + area.height * 0.12), seconds: seconds)
    }
    private func percent(_ value: Double) -> String { "\(Int((value * 100).rounded()))%" }
    private func nudge(_ one: Display, _ up: Bool, fine: Bool, by jobs: [Job]) -> Bool {
        // 内建屏的亮度会自己变，先问现在多少
        if let real = one.real { one.values["light"] = real }
        guard one.values["light"] != nil, let job = jobs.first else { return false }
        let now = one.level
        let next = LightRules.stepped(now, up: up, fine: fine, one.ground, soft: one.soft)
        let (light, dark) = (percent(next.light), percent(next.dark))
        let bright = job.words("亮度 \(light)", "Brightness \(light)")
        if next.dark == now.dark { step(one, "light", to: next.light, bright, by: jobs) }
        else { step(one, "dark", to: next.dark, next.dark > 0 ? job.words("额外调暗 \(dark)", "Extra dim \(dark)") : bright, by: jobs) }
        return true
    }
    private func underMouse() -> Display? {
        guard let screen = NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }) else { return nil }
        return displays.first { $0.id == screen.number }
    }
    /// 马上恢复：压暗全收掉，灯在最低的也抬到看得清。
    private func rescue(_ job: Job) {
        let dimmed = displays.filter(\.dimmed)
        let next = dimmed.map { LightRules.rescued($0.level, soft: $0.soft) }
        // 不管记着没有都做一遍，这边记错了也恢复得了
        Dim.clear()
        for (one, level) in zip(dimmed, next) {
            change(one, "light", level.light, by: [])
            one.set("dark", 0, mark: mark)
        }
        dimmers = []
        guardLight()
        tell()
        show(dimmed.isEmpty ? job.words("当前没有调暗", "Nothing is dimmed") : job.words("亮度已恢复", "Brightness restored"), on: mouseScreen, seconds: 2)
    }

    private var lifting: Timer?
    /// 系统管亮度的屏压着时，用户按了亮度键，或者自动亮度调上去了，就别再压着。没压着就不看。
    private func guardLight() {
        let pressed = displays.contains { $0.managed && $0.level.dark > 0 }
        guard pressed != (lifting != nil) else { return }
        lifting?.invalidate()
        lifting = pressed ? .scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.lift() } : nil
        lifting?.tolerance = 0.3
    }
    private func lift() {
        var moved = false
        for one in displays where one.level.dark > 0 {
            guard let real = one.real, !one.ground.low(real) else { continue }
            one.values["light"] = real
            one.dim(mark: mark)
            moved = true
        }
        if moved { tell(); guardLight() }
    }

    // MARK: 跟着内建屏

    /// 每块外接屏从哪里开始跟。用户调过那一块，就从调好的样子重新开始。
    private var pairs: [String: LightRules.Pair] = [:]
    private var following: Timer?
    private var apart: Set<String> { users.filter(\.follow).reduce(into: []) { $0.formUnion($1.apart) } }
    private func follow(_ on: Bool) {
        guard on != (following != nil) else { return }
        following?.invalidate()
        (following, pairs) = (nil, [:])
        guard on else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.catchUp() }
        timer.tolerance = 0.3
        RunLoop.main.add(timer, forMode: .common)
        following = timer
        catchUp()
    }
    private func catchUp() {
        guard let inside = displays.first(where: \.inside), let now = inside.real else { return }
        let (apart, followers) = (self.apart, users.filter(\.follow).map(\.job.id))
        var moved = abs((inside.values["light"] ?? now) - now) >= 0.01
        if moved { inside.values["light"] = now }
        for one in displays where !followers.isEmpty && !one.inside && !apart.contains(one.key) {
            guard let mine = one.values["light"] else { continue }
            guard let pair = pairs[one.key] else { pairs[one.key] = .init(inside: now, outside: mine); continue }
            let next = pair.outside(when: now)
            guard LightRules.worthMoving(from: mine, to: next) else { continue }
            one.set("light", next, mark: mark)
            if one.dimmed { dimmers.formUnion(followers) }
            if !one.soft { remember(one, "light", next, wait: 2) }
            moved = true
        }
        if moved { tell() }
    }

    // MARK: 按键

    private lazy var trust = Trust { [weak self] may in
        guard let self else { return }
        for one in users where one.listens { one.job.say(["access": may]) }
        tune()
    }
    private lazy var tap = SideTap([CGEventType(rawValue: 14)!, .keyDown]) { [weak self] type, event in self?.heard(type, event) ?? false }
    /// 按下时接管了的，抬起也要一起拦，不然系统只收到一半。
    private var taken: Set<Int> = []
    /// 静音以前多大声。
    private var before: [String: Double] = [:]

    /// 在听按键的线程上：别的键马上放过去，是亮度键、音量键才去主线程问。
    private func heard(_ type: CGEventType, _ event: CGEvent) -> Bool {
        let fine = event.flags.contains([.maskShift, .maskAlternate])
        if type == .keyDown {
            let code = event.getIntegerValueField(.keyboardEventKeycode)
            guard code == 144 || code == 145 else { return false }
            return DispatchQueue.main.sync { light(code == 144, fine: fine) }
        }
        guard let e = NSEvent(cgEvent: event), e.subtype.rawValue == 8 else { return false }
        let (key, state, again) = (e.data1 >> 16 & 0xFFFF, e.data1 >> 8 & 0xFF, e.data1 & 1 != 0)
        guard [0, 1, 2, 3, 7].contains(key) else { return false }
        return DispatchQueue.main.sync { pressed(key, down: state == 0x0A, again: again, fine: fine) }
    }
    private func pressed(_ key: Int, down: Bool, again: Bool, fine: Bool) -> Bool {
        guard down else { return taken.remove(key) != nil }
        // 静音键按着不放会连着来，只算第一下
        if key == 7, again { return taken.contains(7) }
        let mine = key == 2 || key == 3 ? light(key == 2, fine: fine) : sound(key, fine: fine)
        if mine { taken.insert(key) } else { taken.remove(key) }
        return mine
    }
    /// 亮度键调鼠标所在的那块屏。内建屏交给系统，它自己有提示。
    private func light(_ up: Bool, fine: Bool) -> Bool {
        let jobs = users.filter(\.keys).map(\.job)
        guard !jobs.isEmpty, let one = underMouse(), !one.inside else { return false }
        return nudge(one, up, fine: fine, by: jobs)
    }
    /// 0 是大一点，1 是小一点，7 是静音。
    private func sound(_ key: Int, fine: Bool) -> Bool {
        let jobs = users.filter(\.volume).map(\.job)
        guard let job = jobs.first, let one = loudest(), let now = one.values["volume"] else { return false }
        if key == 7, now > 0 { before[one.key] = now }
        let next = key == 7 ? (now > 0 ? 0 : before[one.key] ?? 0.3) : LightRules.stepped(now, up: key == 0, fine: fine)
        let words = next == 0 ? job.words("静音", "Muted") : job.words("音量 \(percent(next))", "Volume \(percent(next))")
        step(one, "volume", to: next, words, by: jobs)
        return true
    }
    private func loudest() -> Display? {
        guard let id = Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).read(AudioObjectID(0)), id != 0 else { return nil }
        let kind = Property(id, kAudioDevicePropertyTransportType).read(UInt32(0))
        // 先看是不是从显示器出的：多半不是，后面的就不用问了
        guard kind == kAudioDeviceTransportTypeHDMI || kind == kAudioDeviceTransportTypeDisplayPort else { return nil }
        let can = (UInt32(0)...2).contains { Property(id, kAudioDevicePropertyVolumeScalar, kAudioObjectPropertyScopeOutput, $0).writable }
        let loud = displays.filter { !$0.inside && $0.values["volume"] != nil }
        let key = LightRules.speaker(device: Property(id, kAudioObjectPropertyName).text ?? "", onDisplay: true, systemCan: can, loud.map { ($0.key, $0.name) })
        return loud.first { $0.key == key }
    }
}
