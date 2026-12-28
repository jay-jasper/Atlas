import AppKit

if CommandLine.arguments.dropFirst().first != "stay" {
    once(["apps": { _ in appList() }, "mice": { _ in Dictionary(mice().map { ($0.key, $0.name) }, uniquingKeysWith: { a, _ in a }).map { ["key": $0.key, "name": $0.value] } }])
}
var options: [String: Any] = [:]
var on: Bool { options["on"] as? Bool ?? false }

final class Wheel: NSObject {
    /// 还没滚完的距离，像素。
    var rest = CGPoint.zero
    /// 不到一像素的留到下一次。
    var part = CGPoint.zero
    var flags: CGEventFlags = []
    var link: CADisplayLink?
    var last = 0.0

    func add(_ x: Double, _ y: Double, _ flags: CGEventFlags) {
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
    @objc func step() {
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
}
let wheel = Wheel()
var keys: [UInt64: String] = [:]
let tap = Tap([.scrollWheel]) { _, event in
    // 触控板和妙控鼠标发的是连续的，不碰
    guard event.getIntegerValueField(.scrollWheelEventIsContinuous) == 0, !(options["skip"] as? [String] ?? []).contains(front.id) else { return event }
    let id = sender(event)
    if keys[id] == nil { keys = Dictionary(mice().map { ($0.id, $0.key) }, uniquingKeysWith: { a, _ in a }); keys[id] = keys[id] ?? "" }
    // 系统只有一个方向设置。用户给这只鼠标选的和系统的不同，就反过来
    let system = UserDefaults.standard.object(forKey: "com.apple.swipescrolldirection") as? Bool ?? true
    let wanted = (options["natural"] as? [String: Bool])?[keys[id]!]
    let sign = wanted == nil || wanted == system ? 1.0 : -1.0
    let step = options["speed"] as? Double ?? 60
    // 滚得快时系统给的行数更多，照着放大
    let (y, x) = (event.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1), event.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2))
    guard options["smooth"] as? Bool ?? true else {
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
    wheel.add(least(x) * step * sign, least(y) * step * sign, event.flags)
    return nil
}
listen { message in
    options = message
    allowed {
        tap.on = on
        if !on { wheel.stop() }
    }
}
stay()
