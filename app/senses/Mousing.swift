// 听鼠标：中键和侧键做什么、滤连点、滚轮、指针速度。要哪样才听哪样，每个工具自己一个 `atlas-senses`（`works.rs` 的 `APART`）。
// 判断在 MouseRules.swift，滚动在 Rolling.swift，指针在 Reverting.swift。
import AppKit
import Carbon
import IOKit.hid

/// 接着哪几只普通鼠标。
func pluggedMice() -> Any {
    Dictionary(mice().map { ($0.key, $0.name) }, uniquingKeysWith: { a, _ in a }).sorted { $0.key < $1.key }.map { ["key": $0.key, "name": $0.value] }
}

final class MouseDesk {
    private static var now: MouseDesk?
    private static var past: [MouseDesk] = []
    /// 被停掉时也要还原。
    private static let leaving: Void = onLeave { now.map { PointerSpeed.giveBack($0.note) } }
    private let job: Job
    private let note: ChangeNote
    private var wants: [String: Any] = [:]
    private var bounce = Bounce()
    private let roll = AutoRoll()
    private let wheel = SmoothWheel()
    private var arrivals: Arrivals?
    private var hotkey: EscapeKey?
    /// 每个正按着的键怎么办，按下时就定好。
    private var plans: [Int64: ButtonPlan] = [:]
    /// 按住能拖的那个键，拖的方向决定做什么；没拖就是点了一下。
    private var held: (button: Int64, moved: CGPoint, done: Bool)?
    private static let far: CGFloat = 70
    private lazy var trust = Trust { [weak self] may in self?.job.say(["access": may]); self?.apply() }
    private lazy var others = Tap([.otherMouseDown, .otherMouseUp, .otherMouseDragged]) { [weak self] type, event in self.map { $0.pressed(type, event) } ?? event }
    private lazy var clicks = Tap([.leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp]) { [weak self] type, event in self.map { $0.steady(event, down: type == .leftMouseDown || type == .rightMouseDown) } ?? event }
    private lazy var rolls = Tap([.scrollWheel]) { [weak self] _, event in self.map { $0.wheel.heard(event) } ?? event }
    private var made = Set<String>()

    /// 一个工具同时只有一份，后来的换掉先来的。
    static func open(_ job: Job) throws {
        _ = leaving
        now?.job.fail("failed:replaced")
        let desk = MouseDesk(job, try ChangeNote(job))
        now = desk
        job.onTell = { desk.take($0) }
        job.onStop = { desk.close() }
        // 崩了重开的，一开始就照最后的来
        desk.take(job.data.merging(job.data["now"] as? [String: Any] ?? [:]) { $1 })
    }
    private init(_ job: Job, _ note: ChangeNote) {
        (self.job, self.note) = (job, note)
        wheel.mouse = { [weak self] in self?.known(sender($0)) ?? "" }
        front.changed.append { [weak self] in self?.roll.stop() }
        // 编号会给后来的应用再用
        quitting = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { [weak self] _ in self?.owners = [:] }
        waking = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.point() }
        hotkey = EscapeKey { [weak self] in self?.job.fail("failed:escaped") }
    }
    private var quitting: NSObjectProtocol?, waking: NSObjectProtocol?
    private func close() {
        wants = [:]
        apply()
        [quitting, waking].compactMap { $0 }.forEach(NSWorkspace.shared.notificationCenter.removeObserver)
        PointerSpeed.giveBack(note)
        hotkey = nil
        // 关掉以前就排着队的事件还会来，监听不能先没了
        MouseDesk.past.append(self)
        if MouseDesk.now === self { MouseDesk.now = nil }
    }
    private func take(_ next: [String: Any]) {
        wants.merge(next) { $1 }
        apply()
        if trust.on { job.say(["access": trust.may]) }
    }
    private func action(_ button: Int64) -> (what: String, keys: KeyCombo?) {
        let one = (wants["buttons"] as? [String: Any])?["\(button)"]
        if let send = KeyCombo((one as? [String: Any])?["send"]) { return ("send", send) }
        return (one as? String ?? "none", nil)
    }
    private var learning: Bool { wants["learn"] as? Bool ?? false }

    private func apply() {
        let gap = min(max(wants["bounce"] as? Double ?? 0, 0), 300) / 1000
        if gap != bounce.gap { bounce = Bounce(gap: gap) }
        let actions = (wants["buttons"] as? [String: Any] ?? [:]).values.filter { $0 as? String != "none" }
        if !actions.contains(where: { $0 as? String == "auto" }) { roll.stop() }
        let (press, scroll) = (!actions.isEmpty || learning || gap > 0, wants["wheel"] is [String: Any])
        if !press { (plans, held) = ([:], nil) }
        trust.on = press || scroll
        // 没要过就不去碰，碰了会建出监听
        let turn = { (name: String, tap: () -> Tap, on: Bool) in
            guard on || self.made.contains(name) else { return }
            self.made.insert(name)
            tap().on = on && self.trust.may
        }
        turn("others", { others }, press)
        turn("clicks", { clicks }, gap > 0)
        wheel.wants = scroll ? wants["wheel"] as? [String: Any] : nil
        turn("rolls", { rolls }, scroll)
        point()
        // 后插上的鼠标也要改
        let tuned = wants["straight"] as? Bool ?? false || !(wants["speeds"] as? [String: Double] ?? [:]).isEmpty
        if !(tuned || press || scroll) { arrivals = nil } else if arrivals == nil {
            arrivals = Arrivals { [weak self] in
                self?.keys = [:]
                // 刚插上时系统自己还没设置好
                for wait in [0.5, 2] { DispatchQueue.main.asyncAfter(deadline: .now() + wait) { self?.keys = [:]; self?.point() } }
            }
        }
    }
    private func point() {
        guard !job.stopped else { return }
        let (straight, speeds) = (wants["straight"] as? Bool ?? false, wants["speeds"] as? [String: Double] ?? [:])
        guard straight || !speeds.isEmpty || FileManager.default.fileExists(atPath: note.file.path) else { return }
        if let why = PointerSpeed.apply(note, straight: straight, speeds: speeds) { job.say(["problem": why]) }
    }

    // MARK: 是哪只鼠标、哪个应用

    /// 发事件的设备是哪只鼠标，空的是触控板这些。
    private var keys: [UInt64: String] = [:]
    private func known(_ id: UInt64) -> String {
        if keys[id] == nil { keys[id] = mice().first { $0.id == id }?.key ?? "" }
        return keys[id] ?? ""
    }
    /// 指针下面是哪个应用；问不到就当成最前面的。
    private var owners: [pid_t: String] = [:]
    private func under(_ event: CGEvent) -> String {
        let pid = pid_t(event.getIntegerValueField(.eventTargetUnixProcessID))
        guard pid > 0 else { return front.id }
        if let known = owners[pid] { return known }
        let id = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? front.id
        owners[pid] = id
        return id
    }

    // MARK: 连点

    /// 是手按的，而且不是触控板。别的软件自己发的点击常常很密，不能当成连点。
    private func byHand(_ event: CGEvent) -> Bool {
        guard event.getIntegerValueField(.eventSourceUnixProcessID) == 0 else { return false }
        let id = sender(event)
        return id == 0 || !known(id).isEmpty
    }
    /// 不是连点就原样放过去，是就吃掉。
    private func steady(_ event: CGEvent, down: Bool) -> CGEvent? {
        // 事件自己的时间才准：电脑卡一下，几次点击会挤在一起到
        guard bounce.gap > 0, byHand(event), let at = NSEvent(cgEvent: event)?.timestamp else { return event }
        let (button, count) = (event.getIntegerValueField(.mouseEventButtonNumber), event.getIntegerValueField(.mouseEventClickState))
        guard let real = down ? bounce.down(button, at: at, count: count) : bounce.up(button, at: at, count: count) else {
            if down, button < 2 { DispatchQueue.main.asyncAfter(deadline: .now() + bounce.gap) { [weak self] in self?.giveBack(event, button, at) } }
            return nil
        }
        if real != count { event.setIntegerValueField(.mouseEventClickState, value: real) }
        return event
    }
    /// 吃掉以后一直按着没松，那是真的按下，补给应用。
    private func giveBack(_ event: CGEvent, _ button: Int64, _ at: Double) {
        guard let count = bounce.real(button, since: at), let again = event.copy() else { return }
        again.location = CGEvent(source: nil)?.location ?? event.location
        again.setIntegerValueField(.mouseEventClickState, value: count)
        post(again)
    }

    // MARK: 中键和侧键

    private func pressed(_ type: CGEventType, _ event: CGEvent) -> CGEvent? {
        if type != .otherMouseDragged, steady(event, down: type == .otherMouseDown) == nil { return nil }
        let button = event.getIntegerValueField(.mouseEventButtonNumber)
        if type == .otherMouseDown {
            if MouseRules.teachable(button, learning: learning) {
                plans[button] = .taught
                job.say(["learned": button])
                return nil
            }
            plans[button] = MouseRules.plan(action(button).what, under: under(event), front: front.id, skip: wants["skip"] as? [String] ?? [], chosen: wants["backIn"] as? [String: String] ?? [:])
            if plans[button] != .roam { roll.stop() }
        }
        guard let plan = plans[button] else { return event }
        if type == .otherMouseUp { plans[button] = nil }
        switch plan {
        case .leave: return event
        case .taught: break
        case .number(let number):
            event.setIntegerValueField(.mouseEventButtonNumber, value: number)
            return event
        case .swipe(let back): if type == .otherMouseUp { swipe(back: back) }
        case .act(let what): if type == .otherMouseUp { act(what, button) }
        case .roam:
            switch type {
            case .otherMouseDown: roll.down(event.location)
            case .otherMouseDragged: roll.move(event.location)
            default: roll.up(under(event))
            }
        case .drag: drag(type, event, button)
        }
        return nil
    }
    private func drag(_ type: CGEventType, _ event: CGEvent, _ button: Int64) {
        switch type {
        case .otherMouseDown: held = (button, .zero, false)
        case .otherMouseDragged:
            guard var now = held, now.button == button, !now.done else { return }
            now.moved.x += event.getDoubleValueField(.mouseEventDeltaX)
            now.moved.y += event.getDoubleValueField(.mouseEventDeltaY)
            if max(abs(now.moved.x), abs(now.moved.y)) > MouseDesk.far {
                // 像推桌面一样：往左推，右边的桌面过来
                act(abs(now.moved.x) > abs(now.moved.y) ? (now.moved.x < 0 ? "right" : "left") : now.moved.y < 0 ? "windows" : "app", button)
                now.done = true
            }
            held = now
        default:
            if held?.done == false { act("windows", button) }
            held = nil
        }
    }
    private func act(_ name: String, _ button: Int64) {
        // 要做什么只有工具知道，这里只说按了哪个键
        if name == "tell" { return job.say(["button": button]) }
        if let system = ["left": SystemKey.left, "right": .right, "windows": .windows, "app": .app][name] {
            guard let keys = system.now else { return job.say(["problem": "failed:shortcutOff"]) }
            return press(keys.key, keys.flags)
        }
        if let key = MouseRules.media[name] {
            for down in [true, false] { post(NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: .init(rawValue: down ? 0xA00 : 0xB00), timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: MouseRules.mediaData(key, down: down), data2: -1)?.cgEvent) }
            return
        }
        switch name {
        case "back": press(33, .maskCommand)
        case "forward": press(30, .maskCommand)
        case "copy": press(8, .maskCommand)
        case "paste": press(9, .maskCommand)
        case "close": press(13, .maskCommand)
        case "send":
            guard let keys = action(button).keys else { return }
            press(CGKeyCode(KeyLayout.now.key(keys)), CGEventFlags(rawValue: keys.flags.rawValue | MouseRules.extra(Int(keys.key))))
        default: break
        }
    }
}
/// 两指轻扫一下，网页和访达都认。写法来自 LinearMouse（MIT）的 GestureEvent+NavigationSwipe。
private func swipe(back: Bool) {
    for phase: Int64 in [1, 4] {
        guard let event = CGEvent(source: nil), let kind = CGEventType(rawValue: 29) else { return }
        event.type = kind
        event.setIntegerValueField(CGEventField(rawValue: 110)!, value: 16)
        event.setIntegerValueField(CGEventField(rawValue: 132)!, value: phase)
        if phase == 1 { event.setIntegerValueField(CGEventField(rawValue: 115)!, value: back ? 4 : 8) }
        post(event)
    }
}

/// 插上了一只鼠标、键盘就说一声，平时不占什么。
private final class Arrivals {
    private let port = IONotificationPortCreate(kIOMainPortDefault)
    private var list = io_iterator_t()
    private let heard: () -> Void
    private var ready = false
    init(_ heard: @escaping () -> Void) {
        self.heard = heard
        IONotificationPortSetDispatchQueue(port, .main)
        IOServiceAddMatchingNotification(port, kIOMatchedNotification, IOServiceMatching(kIOHIDDeviceKey), { me, list in
            Unmanaged<Arrivals>.fromOpaque(me!).takeUnretainedValue().drain(list)
        }, Unmanaged.passUnretained(self).toOpaque(), &list)
        // 读完一遍才会接着通知；第一遍是本来就在的
        drain(list)
        ready = true
    }
    private func drain(_ list: io_iterator_t) {
        while case let one = IOIteratorNext(list), one != 0 { IOObjectRelease(one) }
        if ready { heard() }
    }
    deinit {
        IOObjectRelease(list)
        IONotificationPortDestroy(port)
    }
}
/// ⌃⌥⌘⎋ 全部停下。只管鼠标、不听键盘的用系统的快捷键，不要权限，也不占处理器。
final class EscapeKey {
    private var key: EventHotKeyRef?, handler: EventHandlerRef?
    private let pressed: () -> Void
    init(_ pressed: @escaping () -> Void) {
        self.pressed = pressed
        var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetEventDispatcherTarget(), { _, _, me in
            let me = Unmanaged<EscapeKey>.fromOpaque(me!).takeUnretainedValue().pressed
            // 停下时会把自己收走，等这一次处理完再叫
            DispatchQueue.main.async(execute: me)
            return noErr
        }, 1, &kind, Unmanaged.passUnretained(self).toOpaque(), &handler)
        RegisterEventHotKey(53, UInt32(controlKey | optionKey | cmdKey), EventHotKeyID(signature: 0x4174_6C61, id: 1), GetEventDispatcherTarget(), 0, &key)
    }
    deinit {
        key.map { _ = UnregisterEventHotKey($0) }
        handler.map { _ = RemoveEventHandler($0) }
    }
}
