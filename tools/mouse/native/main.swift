import AppKit

if CommandLine.arguments.dropFirst().first != "stay" {
    once([
        "mice": { _ in Dictionary(mice().map { ($0.key, $0.name) }, uniquingKeysWith: { a, _ in a }).sorted { $0.key < $1.key }.map { ["key": $0.key, "name": $0.value] } },
        "apps": { _ in appList() },
        "check": { _ in check() },
    ])
}

/// 按键和滚轮各自能关，关着的是空的，那一路就不听。滚轮在 Wheel.swift。
var buttons: [String: Any]?
func action(_ button: Int64) -> String { (buttons?["map"] as? [String: String])?["\(button)"] ?? "none" }
func act(_ name: String, _ button: Int64) {
    // 是哪条命令只有工具知道，这里只说按了哪个键
    if name == "run" { return tell(["run": button]) }
    if let system = ["left": SystemKey.left, "right": .right, "windows": .windows, "app": .app][name] {
        guard let keys = system.now else {
            return tell(["problem": say("系统里这个快捷键关着。在“系统设置 › 键盘 › 键盘快捷键 › 调度中心”里打开再试", "That shortcut is off. Turn it on in System Settings › Keyboard › Keyboard Shortcuts › Mission Control, then try again")])
        }
        return press(keys.key, keys.flags)
    }
    if let key = media[name] {
        for down in [true, false] { post(NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: .init(rawValue: down ? 0xA00 : 0xB00), timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: mediaData(key, down: down), data2: -1)?.cgEvent) }
        return
    }
    switch name {
    case "back": press(33, .maskCommand)
    case "forward": press(30, .maskCommand)
    case "copy": press(8, .maskCommand)
    case "paste": press(9, .maskCommand)
    case "close": press(13, .maskCommand)
    case "keys":
        guard let keys = (buttons?["keys"] as? [String: [String: Int]])?["\(button)"], let key = keys["key"] else { return }
        press(CGKeyCode(key), CGEventFlags(rawValue: UInt64(keys["flags"] ?? 0) | extra(key)))
    default: break
    }
}
/// 两指轻扫一下，网页和访达都认。写法来自 LinearMouse（MIT）的 GestureEvent+NavigationSwipe。
func swipe(back: Bool) {
    for phase: Int64 in [1, 4] {
        guard let event = CGEvent(source: nil), let kind = CGEventType(rawValue: 29) else { return }
        event.type = kind
        event.setIntegerValueField(CGEventField(rawValue: 110)!, value: 16)
        event.setIntegerValueField(CGEventField(rawValue: 132)!, value: phase)
        if phase == 1 { event.setIntegerValueField(CGEventField(rawValue: 115)!, value: back ? 4 : 8) }
        post(event)
    }
}

/// 指针下面是哪个应用；问不到就当成最前面的。
var owners: [pid_t: String] = [:]
func under(_ event: CGEvent) -> String {
    let pid = pid_t(event.getIntegerValueField(.eventTargetUnixProcessID))
    guard pid > 0 else { return front.id }
    if let known = owners[pid] { return known }
    let id = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? front.id
    owners[pid] = id
    return id
}
// 编号会给后来的应用再用
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { _ in owners = [:] }

// MARK: 连点

var bounce = Bounce()
/// 是手按的，而且不是触控板。别的软件自己发的点击常常很密，不能当成连点。
func byHand(_ event: CGEvent) -> Bool {
    guard event.getIntegerValueField(.eventSourceUnixProcessID) == 0 else { return false }
    let id = sender(event)
    return id == 0 || ordinary(id)
}
/// 不是连点就原样放过去，是就吃掉。
func steady(_ event: CGEvent, down: Bool) -> CGEvent? {
    // 事件自己的时间才准：电脑卡一下，几次点击会挤在一起到
    guard bounce.gap > 0, byHand(event), let at = NSEvent(cgEvent: event)?.timestamp else { return event }
    let (button, count) = (event.getIntegerValueField(.mouseEventButtonNumber), event.getIntegerValueField(.mouseEventClickState))
    guard let real = down ? bounce.down(button, at: at, count: count) : bounce.up(button, at: at, count: count) else {
        if down, button < 2 { DispatchQueue.main.asyncAfter(deadline: .now() + bounce.gap) { giveBack(event, button, at) } }
        return nil
    }
    if real != count { event.setIntegerValueField(.mouseEventClickState, value: real) }
    return event
}
/// 吃掉以后一直按着没松，那是真的按下，补给应用。
func giveBack(_ event: CGEvent, _ button: Int64, _ at: Double) {
    guard let count = bounce.real(button, since: at), let again = event.copy() else { return }
    again.location = CGEvent(source: nil)?.location ?? event.location
    again.setIntegerValueField(.mouseEventClickState, value: count)
    post(again)
}
let clicks = Tap([.leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp]) { type, event in steady(event, down: type == .leftMouseDown || type == .rightMouseDown) }

// MARK: 中键和侧键

/// 每个正按着的键怎么办，按下时就定好。
var plans: [Int64: Plan] = [:]
/// 按住能拖的那个键，拖的方向决定做什么；没拖就是点了一下。
var held: (button: Int64, moved: CGPoint, done: Bool)?
let far: CGFloat = 70
let roll = Roll()
let tap = Tap([.otherMouseDown, .otherMouseUp, .otherMouseDragged]) { type, event in
    if type != .otherMouseDragged, steady(event, down: type == .otherMouseDown) == nil { return nil }
    let button = event.getIntegerValueField(.mouseEventButtonNumber)
    if type == .otherMouseDown {
        let app = under(event)
        if teachable(button, learning: buttons?["learn"] as? Bool ?? false) {
            plans[button] = .taught
            tell(["learned": button])
            return nil
        }
        plans[button] = plan(action(button), under: app, front: front.id, skip: buttons?["skip"] as? [String] ?? [], chosen: buttons?["ways"] as? [String: String] ?? [:])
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
    case .drag:
        switch type {
        case .otherMouseDown: held = (button, .zero, false)
        case .otherMouseDragged:
            guard var now = held, now.button == button, !now.done else { return nil }
            now.moved.x += event.getDoubleValueField(.mouseEventDeltaX)
            now.moved.y += event.getDoubleValueField(.mouseEventDeltaY)
            if max(abs(now.moved.x), abs(now.moved.y)) > far {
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
    return nil
}

func pointer() { Pointer.apply(straight: buttons?["linear"] as? Bool ?? false, speeds: buttons?["speeds"] as? [String: Double] ?? [:]) }
func apply() {
    let gap = (buttons?["bounce"] as? Double ?? 0) / 1000
    if gap != bounce.gap { bounce = Bounce(gap: gap) }
    if buttons == nil { plans = [:]; held = nil }
    if !(buttons?["map"] as? [String: String] ?? [:]).values.contains("auto") { roll.stop() }
    tap.on = buttons != nil
    clicks.on = gap > 0
    pointer()
    rolls.on = wheeling != nil
    if wheeling == nil { wheel.stop() }
}
onLeave { Pointer.apply(straight: false, speeds: [:]) }
// 后插上的鼠标也要改
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in if buttons != nil { pointer() } }
listen { message in
    (buttons, wheeling) = (message["buttons"] as? [String: Any], message["wheel"] as? [String: Any])
    allowed(apply)
}
// 刚启动、意外退出又启动，都要工具再说一遍设置
tell(["ready": true])
stay()
