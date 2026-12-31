// 鼠标怎么滚：滚轮一格一格的补成连续的，中键按住推开就一直滚。判断在 MouseRules.swift。
import AppKit

/// 普通鼠标的滚轮。方向每只鼠标能不一样。
final class SmoothWheel: NSObject {
    /// 还没滚完的距离，像素。
    private var rest = CGPoint.zero
    /// 不到一像素的留到下一次。
    private var part = CGPoint.zero
    private var flags: CGEventFlags = []
    private var link: CADisplayLink?
    private var last = 0.0
    /// 工具要的样子，空的是不管滚轮。
    var wants: [String: Any]? { didSet { if wants == nil { stop() } } }
    /// 这个事件是哪只鼠标发的，空的是触控板这些。
    var mouse: (CGEvent) -> String = { _ in "" }

    private func add(_ x: Double, _ y: Double, _ flags: CGEventFlags) {
        // 换方向时马上停住，不用先把剩下的滚完
        if rest.y * y < 0 { rest.y = 0 }
        if rest.x * x < 0 { rest.x = 0 }
        rest.x += x
        rest.y += y
        self.flags = flags
        guard link == nil else { return }
        last = CACurrentMediaTime()
        link = mouseScreen.displayLink(target: self, selector: #selector(step))
        link?.add(to: .main, forMode: .common)
    }
    @objc private func step() {
        let now = CACurrentMediaTime()
        let share = 1 - exp(-(now - last) / 0.075)
        last = now
        var move = CGPoint(x: rest.x * share, y: rest.y * share)
        if abs(rest.x) < 0.5, abs(rest.y) < 0.5 {
            move = rest
            stop()
        }
        rest.x -= move.x
        rest.y -= move.y
        part.x += move.x
        part.y += move.y
        let whole = CGPoint(x: part.x.rounded(.towardZero), y: part.y.rounded(.towardZero))
        guard whole != .zero else { return }
        part.x -= whole.x
        part.y -= whole.y
        let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(whole.y), wheel2: Int32(whole.x), wheel3: 0)
        event?.flags = flags
        event?.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
        post(event)
    }
    func stop() {
        link?.invalidate()
        link = nil
        (rest, part) = (.zero, .zero)
    }
    func heard(_ event: CGEvent) -> CGEvent? {
        // 触控板和妙控鼠标发的是连续的，不碰
        guard let wants, event.getIntegerValueField(.scrollWheelEventIsContinuous) == 0, !(wants["skip"] as? [String] ?? []).contains(front.id) else { return event }
        // 系统只有一个方向设置。用户给这只鼠标选的和系统的不同，就反过来
        let system = UserDefaults.standard.object(forKey: "com.apple.swipescrolldirection") as? Bool ?? true
        let wanted = (wants["natural"] as? [String: Bool])?[mouse(event)]
        let sign = wanted == nil || wanted == system ? 1.0 : -1.0
        let step = wants["step"] as? Double ?? 60
        // 滚得快时系统给的行数更多，照着放大
        let (y, x) = (event.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1), event.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2))
        guard wants["smooth"] as? Bool ?? true else {
            guard sign < 0 else { return event }
            for (a, b, c) in [(CGEventField.scrollWheelEventDeltaAxis1, CGEventField.scrollWheelEventFixedPtDeltaAxis1, CGEventField.scrollWheelEventPointDeltaAxis1), (.scrollWheelEventDeltaAxis2, .scrollWheelEventFixedPtDeltaAxis2, .scrollWheelEventPointDeltaAxis2)] {
                // 写第一个会把后两个一起改掉，所以先都读出来
                let (lines, fixed, points) = (event.getIntegerValueField(a), event.getDoubleValueField(b), event.getIntegerValueField(c))
                event.setIntegerValueField(a, value: -lines)
                event.setDoubleValueField(b, value: -fixed)
                event.setIntegerValueField(c, value: -points)
            }
            return event
        }
        let least = { (n: Double) in n == 0 ? 0 : max(abs(n), 0.6) * (n < 0 ? -1 : 1) }
        add(least(x) * step * sign, least(y) * step * sign, event.flags)
        return nil
    }
}

/// 自动滚动：中键按住推开，或者点一下，页面就朝那边一直滚。
final class AutoRoll: NSObject {
    private var roam = Roam()
    private var link: CADisplayLink?
    private var last = 0.0
    private var part = CGPoint.zero
    private lazy var mark: Cover = {
        let mark = Cover(NSRect(x: 0, y: 0, width: 36, height: 36), level: .statusBar)
        (mark.contentView, mark.ignoresMouseEvents) = (RollMark(), true)
        return mark
    }()
    /// 点一下以后手已经松开了，用哪个键点都是停下，那一下不给应用。只在滚的时候听。
    private lazy var ends: Tap = Tap([.leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp]) { [weak self] type, event in
        guard let self else { return event }
        if type == .leftMouseDown || type == .rightMouseDown { self.finish() } else { self.ends.on = false }
        return nil
    }
    private var ending = false { didSet { if ending || oldValue { ends.on = ending } } }
    func down(_ at: CGPoint) {
        roam.down(at)
        if roam.anchor == nil { rest(); ending = false }
    }
    func move(_ to: CGPoint) { if roam.move(to) { begin() } }
    func up(_ app: String) {
        guard let at = roam.up() else {
            if roam.anchor == nil { rest() }
            return
        }
        // 别的应用可能很久才回答，不能在听鼠标的时候等
        DispatchQueue.global(qos: .userInteractive).async {
            let link = MouseRules.pressable(roles(at), browser: MouseRules.isBrowser(app))
            DispatchQueue.main.async { [self] in
                if roam.answer(link: link) { return click(at) }
                if roam.anchor != nil { begin(); ending = true }
            }
        }
    }
    func stop() { finish(); ending = false }
    private func finish() { roam.stop(); rest() }
    private func rest() {
        guard let link else { return }
        link.invalidate()
        self.link = nil
        part = .zero
        mark.orderOut(nil)
    }
    private func begin() {
        guard let at = roam.anchor, link == nil else { return }
        mark.setFrameOrigin(flip(CGRect(x: at.x - 18, y: at.y - 18, width: 36, height: 36)).origin)
        mark.orderFrontRegardless()
        last = CACurrentMediaTime()
        link = mouseScreen.displayLink(target: self, selector: #selector(step))
        link?.add(to: .main, forMode: .common)
    }
    @objc private func step() {
        guard let at = roam.anchor, let now = CGEvent(source: nil)?.location else { return }
        let time = CACurrentMediaTime()
        // 卡了一下也不会突然跳很远
        let passed = min(time - last, 0.1)
        last = time
        part.x -= MouseRules.pace(now.x - at.x) * passed
        part.y -= MouseRules.pace(now.y - at.y) * passed
        let whole = CGPoint(x: part.x.rounded(.towardZero), y: part.y.rounded(.towardZero))
        guard whole != .zero else { return }
        part.x -= whole.x
        part.y -= whole.y
        let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(whole.y), wheel2: Int32(whole.x), wheel3: 0)
        event?.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
        post(event)
    }
    private func click(_ at: CGPoint) {
        for type in [CGEventType.otherMouseDown, .otherMouseUp] { post(CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: at, mouseButton: .center)) }
    }
}
/// 那个点上是什么，一层层往外。
private func roles(_ at: CGPoint) -> [String] {
    let all = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(all, 0.25)
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(all, Float(at.x), Float(at.y), &found) == .success, var one = found else { return [] }
    var out: [String] = []
    while out.count < 12 {
        AXUIElementSetMessagingTimeout(one, 0.25)
        guard let role: String = one.read(kAXRoleAttribute) else { break }
        out.append(role)
        guard role != "AXWebArea", let next = one.element(kAXParentAttribute) else { break }
        one = next
    }
    return out
}
/// 起点上的记号：一个小圆，中间一点，上下两个尖。
final class RollMark: NSView {
    override func draw(_: NSRect) {
        let box = bounds.insetBy(dx: 2, dy: 2)
        NSColor.windowBackgroundColor.withAlphaComponent(0.94).setFill()
        NSColor.labelColor.withAlphaComponent(0.35).setStroke()
        let ring = NSBezierPath(ovalIn: box)
        ring.fill()
        ring.stroke()
        NSColor.labelColor.setFill()
        NSBezierPath(ovalIn: NSRect(x: bounds.midX - 2, y: bounds.midY - 2, width: 4, height: 4)).fill()
        for up in [1.0, -1.0] {
            let tip = NSBezierPath()
            tip.move(to: NSPoint(x: bounds.midX, y: bounds.midY + 12 * up))
            tip.line(to: NSPoint(x: bounds.midX - 4, y: bounds.midY + 7 * up))
            tip.line(to: NSPoint(x: bounds.midX + 4, y: bounds.midY + 7 * up))
            tip.close()
            tip.fill()
        }
    }
}
