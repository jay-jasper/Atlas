import AppKit

/// 每块屏幕盖一层黑，键盘和触控板的输入全吃掉。按住三秒、到点、程序没了，都会解开。
let seconds = min(max(Double(CommandLine.arguments.dropFirst().first ?? "") ?? 60, 10), 600)
let end = Date().addingTimeInterval(seconds)
let hold = 3.0
var pressed: Date?
var covers: [(Cover, NSTextField, NSTextField)] = []

let tap = Tap([.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp, .scrollWheel, .leftMouseDragged, .mouseMoved, CGEventType(rawValue: 14)!, CGEventType(rawValue: 29)!, CGEventType(rawValue: 30)!]) { type, event in
    switch type {
    case .leftMouseDown: pressed = Date()
    case .leftMouseUp: pressed = nil
    case .mouseMoved, .leftMouseDragged: return event
    default: break
    }
    return nil
}
func finish() -> Never {
    tap.on = false
    NSCursor.unhide()
    tell("done")
    exit(0)
}
func label(_ size: CGFloat, _ color: NSColor) -> NSTextField {
    let text = NSTextField(labelWithString: "")
    (text.font, text.textColor, text.alignment) = (.monospacedDigitSystemFont(ofSize: size, weight: .medium), color, .center)
    return text
}
NSApplication.shared.setActivationPolicy(.accessory)
do { try needAccess() } catch { give(up: "access") }
tap.on = true
guard tap.on else { give(up: "access") }
for screen in NSScreen.screens {
    let cover = Cover(screen.frame)
    let (big, small) = (label(72, .white), label(17, NSColor(white: 0.75, alpha: 1)))
    let stack = NSStackView(views: [big, small])
    (stack.orientation, stack.spacing) = (.vertical, 20)
    stack.translatesAutoresizingMaskIntoConstraints = false
    let back = NSView()
    back.wantsLayer = true
    back.layer?.backgroundColor = .black
    back.addSubview(stack)
    NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo: back.centerXAnchor), stack.centerYAnchor.constraint(equalTo: back.centerYAnchor)])
    cover.contentView = back
    cover.orderFrontRegardless()
    covers.append((cover, big, small))
}
let timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
    let held = pressed.map { Date().timeIntervalSince($0) } ?? 0
    // 权限没了就锁不住了，别留一屏黑
    if held >= hold || Date() >= end || !Tap.allowed { finish() }
    for (_, big, small) in covers {
        big.stringValue = "\(Int(end.timeIntervalSinceNow.rounded(.up)))"
        small.stringValue = held > 0.2 ? say("再按住 \(Int((hold - held).rounded(.up))) 秒", "Keep holding for \(Int((hold - held).rounded(.up))) s")
            : say("键盘和触控板都锁住了。按住触控板或鼠标 3 秒解开。\n电源键和触控 ID 锁不住，别按太久", "Keyboard and trackpad are locked. Hold the trackpad or mouse button for 3 seconds to unlock.\nThe power button and Touch ID can’t be locked, so don’t press them for long")
    }
}
timer.fire()
listen({ _ in }, end: { tap.on = false })
stay()
