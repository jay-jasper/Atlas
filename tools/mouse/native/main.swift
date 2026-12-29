import AppKit

if CommandLine.arguments.dropFirst().first != "stay" {
    once(["mice": { _ in Dictionary(mice().map { ($0.key, $0.name) }, uniquingKeysWith: { a, _ in a }).sorted { $0.key < $1.key }.map { ["key": $0.key, "name": $0.value] } }])
}

/// 按键和滚轮各自能关，关着的是空的，那一路就不听。滚轮在 Wheel.swift。
var buttons: [String: Any]?
func action(_ button: Int64) -> String { (buttons?["map"] as? [String: String])?["\(button)"] ?? "none" }
let arrow: CGEventFlags = [.maskControl, .maskSecondaryFn]
func act(_ name: String) {
    switch name {
    case "back": press(33, .maskCommand)
    case "forward": press(30, .maskCommand)
    case "left": press(123, arrow)
    case "right": press(124, arrow)
    case "windows": press(126, arrow)
    case "app": press(125, arrow)
    case "copy": press(8, .maskCommand)
    case "paste": press(9, .maskCommand)
    case "close": press(13, .maskCommand)
    default: break
    }
}

/// 按住能拖的那个键，拖的方向决定做什么；没拖就是点了一下。
var held: (button: Int64, moved: CGPoint, done: Bool)?
let far: CGFloat = 70
let tap = Tap([.otherMouseDown, .otherMouseUp, .otherMouseDragged]) { type, event in
    let button = event.getIntegerValueField(.mouseEventButtonNumber)
    let what = action(button)
    guard what != "none", !(buttons?["skip"] as? [String] ?? []).contains(front.id) else { return event }
    switch type {
    case .otherMouseDown:
        held = (button, .zero, false)
    case .otherMouseDragged:
        guard what == "drag", var now = held, now.button == button, !now.done else { return nil }
        now.moved.x += event.getDoubleValueField(.mouseEventDeltaX)
        now.moved.y += event.getDoubleValueField(.mouseEventDeltaY)
        if max(abs(now.moved.x), abs(now.moved.y)) > far {
            // 像推桌面一样：往左推，右边的桌面过来
            act(abs(now.moved.x) > abs(now.moved.y) ? (now.moved.x < 0 ? "right" : "left") : now.moved.y < 0 ? "windows" : "app")
            now.done = true
        }
        held = now
    default:
        if what == "drag" { if held?.done == false { act("windows") } } else { act(what) }
        held = nil
    }
    return nil
}

// MARK: 加速度，只改普通鼠标，走的时候改回来
let linear = "HIDUseLinearScalingMouseAcceleration"
var before: [UInt64: (Device, Any?)] = [:]
func pointer(_ straight: Bool) {
    for mouse in mice() {
        if straight {
            if before[mouse.id] == nil { before[mouse.id] = (mouse, mouse.read(linear)) }
            mouse.set(linear, 1 as CFNumber)
        } else if let (_, old) = before.removeValue(forKey: mouse.id) { mouse.set(linear, (old as? NSNumber) ?? 0 as NSNumber) }
    }
}
func apply() {
    tap.on = buttons != nil
    pointer(buttons?["linear"] as? Bool ?? false)
    rolls.on = wheeling != nil
    if wheeling == nil { wheel.stop() }
}
onLeave { pointer(false) }
// 后插上的鼠标也要改
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in if buttons?["linear"] as? Bool == true { pointer(true) } }
listen { message in
    (buttons, wheeling) = (message["buttons"] as? [String: Any], message["wheel"] as? [String: Any])
    allowed(apply)
}
// 刚启动、意外退出又启动，都要工具再说一遍设置
tell(["ready": true])
stay()
