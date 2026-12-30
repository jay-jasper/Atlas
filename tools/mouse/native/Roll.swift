// 自动滚动：中键按住推开，或者点一下，页面就朝那边一直滚。判断在 Rules.swift 的 `Roam`。
import AppKit

final class Roll: NSObject {
    private var roam = Roam()
    private var link: CADisplayLink?
    private var last = 0.0
    private var part = CGPoint.zero
    private let mark = Cover(NSRect(x: 0, y: 0, width: 36, height: 36), level: .statusBar)
    /// 点一下以后手已经松开了，用哪个键点都是停下，那一下不给应用。只在滚的时候听。
    private lazy var ends: Tap = Tap([.leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp]) { [weak self] type, _ in
        guard let self else { return nil }
        if type == .leftMouseDown || type == .rightMouseDown { self.finish() } else { self.ends.on = false }
        return nil
    }
    override init() {
        super.init()
        (mark.contentView, mark.ignoresMouseEvents) = (Mark(), true)
        front.changed.append { [weak self] in self?.stop() }
    }
    func down(_ at: CGPoint) {
        roam.down(at)
        if roam.anchor == nil { rest(); ends.on = false }
    }
    func move(_ to: CGPoint) { if roam.move(to) { begin() } }
    func up(_ app: String) {
        guard let at = roam.up() else {
            if roam.anchor == nil { rest() }
            return
        }
        // 别的应用可能很久才回答，不能在听鼠标的时候等
        DispatchQueue.global(qos: .userInteractive).async {
            let link = pressable(roles(at), browser: isBrowser(app))
            DispatchQueue.main.async { [self] in
                if roam.answer(link: link) { return click(at) }
                if roam.anchor != nil { begin(); ends.on = true }
            }
        }
    }
    func stop() { finish(); ends.on = false }
    private func finish() { roam.stop(); rest() }
    private func rest() {
        link?.invalidate()
        link = nil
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
        part.x -= pace(now.x - at.x) * passed
        part.y -= pace(now.y - at.y) * passed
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
final class Mark: NSView {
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
