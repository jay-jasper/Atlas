// 录屏标记：录的时候一直在那块屏的角上。谁在录、录了多久、能停。工具没有办法关掉、挪走、盖住它，只有用户能把它拖到别的角。
import AppKit

enum ScreenCorner: CaseIterable {
    case topRight, topLeft, bottomRight, bottomLeft
    var right: Bool { self == .topRight || self == .bottomRight }
    var top: Bool { self == .topRight || self == .topLeft }
    /// 离这一点最近的角。
    static func near(_ p: CGPoint, in area: CGRect) -> ScreenCorner { allCases.first { $0.right == (p.x > area.midX) && $0.top == (p.y > area.midY) }! }
    /// 放在角上。别的工具也在录，那里已经有一个，就排在它旁边，不互相盖住。
    func place(_ size: CGSize, in area: CGRect, taken: [CGRect] = []) -> CGRect {
        var spot = CGRect(x: right ? area.maxX - size.width - 12 : area.minX + 12, y: top ? area.maxY - size.height - 12 : area.minY + 12, width: size.width, height: size.height)
        for _ in taken { if let one = taken.first(where: { $0.intersects(spot) }) { spot.origin.y = top ? one.minY - 8 - size.height : one.maxY + 8 } }
        return spot
    }
}

/// “停止”。自己画，窗口不抢焦点，第一下点击就管用。
private final class StopKey: NSView {
    private let (title, act): (NSAttributedString, () -> Void)
    private var hot = false { didSet { needsDisplay = true } }
    init(_ text: String, _ act: @escaping () -> Void) {
        title = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: NSColor.white])
        self.act = act
        super.init(frame: CGRect(x: 0, y: 0, width: title.size().width.rounded(.up) + 20, height: 22))
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel(text)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { nil }
    override var allowsVibrancy: Bool { false }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func mouseEntered(with _: NSEvent) { hot = true }
    override func mouseExited(with _: NSEvent) { hot = false }
    override func mouseDown(with _: NSEvent) {}
    override func mouseUp(with event: NSEvent) { if bounds.contains(convert(event.locationInWindow, from: nil)) { act() } }
    override func accessibilityPerformPress() -> Bool { act(); return true }
    override func draw(_: NSRect) {
        NSColor.systemRed.blended(withFraction: hot ? 0.15 : 0, of: .black)?.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2).fill()
        let size = title.size()
        title.draw(at: CGPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2))
    }
}
/// 条上的东西。底下那层玻璃另外放，自检时好单独画。
final class ScreenMarkFace: NSView {
    private let (name, words): (String, (String, String) -> String)
    private let stop: StopKey
    private var (seconds, paused, saving) = (0, false, false)
    var (drag, drop): ((CGSize) -> Void, () -> Void) = ({ _ in }, {})
    private var from = CGPoint.zero
    init(_ name: String, _ words: @escaping (String, String) -> String, stop act: @escaping () -> Void) {
        (self.name, self.words) = (name.isEmpty ? words("一个工具", "A tool") : name.count > 24 ? name.prefix(23) + "…" : name, words)
        stop = StopKey(words("停止", "Stop"), act)
        super.init(frame: .zero)
        addSubview(stop)
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel(words("\(self.name) 正在录屏", "\(self.name) is recording the screen"))
        fit()
    }
    required init?(coder: NSCoder) { nil }
    private var title: NSAttributedString { NSAttributedString(string: name, attributes: [.font: NSFont.systemFont(ofSize: 12.5, weight: .medium), .foregroundColor: NSColor.labelColor]) }
    private var time: NSAttributedString {
        let clock = seconds < 3600 ? String(format: "%d:%02d", seconds / 60, seconds % 60) : String(format: "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
        let text = saving ? words("正在保存", "Saving") : paused ? words("已暂停 ", "Paused ") + clock : clock
        return NSAttributedString(string: text, attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 12.5, weight: .regular), .foregroundColor: NSColor.secondaryLabelColor])
    }
    /// 照里面的字定多宽。返回变了没有。
    @discardableResult private func fit() -> Bool {
        let wide = 32 + title.size().width.rounded(.up) + 8 + time.size().width.rounded(.up) + 12 + (saving ? 2 : stop.frame.width + 6)
        stop.isHidden = saving
        stop.setFrameOrigin(CGPoint(x: wide - stop.frame.width - 6, y: 6))
        guard frame.size != CGSize(width: wide, height: 34) else { return false }
        setFrameSize(CGSize(width: wide, height: 34))
        return true
    }
    /// 返回宽窄变了没有。
    func show(_ seconds: Int, paused: Bool, saving: Bool = false) -> Bool {
        guard (seconds, paused, saving) != (self.seconds, self.paused, self.saving) else { return false }
        (self.seconds, self.paused, self.saving) = (seconds, paused, saving)
        needsDisplay = true
        return fit()
    }
    override func draw(_: NSRect) {
        let dot = CGRect(x: 14, y: bounds.midY - 5, width: 10, height: 10)
        if paused {
            NSColor.secondaryLabelColor.setFill()
            for x in [dot.minX + 1, dot.minX + 6] { NSBezierPath(roundedRect: CGRect(x: x, y: dot.minY, width: 3, height: 10), xRadius: 1, yRadius: 1).fill() }
        } else {
            NSColor.systemRed.setFill()
            NSBezierPath(ovalIn: dot).fill()
        }
        let (title, time) = (title, time)
        title.draw(at: CGPoint(x: 32, y: (bounds.height - title.size().height) / 2))
        time.draw(at: CGPoint(x: 40 + title.size().width.rounded(.up), y: (bounds.height - time.size().height) / 2))
    }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func mouseDown(with _: NSEvent) { from = NSEvent.mouseLocation }
    override func mouseDragged(with _: NSEvent) {
        let now = NSEvent.mouseLocation
        drag(CGSize(width: now.x - from.x, height: now.y - from.y))
        from = now
    }
    override func mouseUp(with _: NSEvent) { drop() }
}

final class ScreenMark {
    static let title = "Atlas Recording"
    /// 比工具能开的哪一层都高。
    private let window = Cover(.zero, level: .init(Int(CGShieldingWindowLevel())))
    private let (face, room): (ScreenMarkFace, ScreenRoom)
    private var corner = ScreenCorner.topRight
    private var dragging = false
    private var changed: NSObjectProtocol?
    var id: CGWindowID { CGWindowID(max(0, window.windowNumber)) }

    init(_ job: Job, _ room: ScreenRoom, stop: @escaping () -> Void) {
        self.room = room
        face = ScreenMarkFace((job.data["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines), job.words, stop: stop)
        let glass = NSVisualEffectView(frame: face.bounds)
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 17
        glass.layer?.masksToBounds = true
        glass.addSubview(face)
        // 别的录屏软件也别拍到；新系统不理会这一句，我们自己的靠名字认
        (window.contentView, window.title, window.sharingType, window.hasShadow, window.becomesKeyOnlyIfNeeded) = (glass, Self.title, .none, true, true)
        face.drag = { [weak self] by in
            guard let self else { return }
            dragging = true
            window.setFrameOrigin(CGPoint(x: window.frame.minX + by.width, y: window.frame.minY + by.height))
        }
        face.drop = { [weak self] in
            guard let self, dragging else { return }
            dragging = false
            corner = .near(CGPoint(x: window.frame.midX, y: window.frame.midY), in: area)
            lay()
        }
        changed = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in self?.lay() }
        lay()
    }
    private var area: CGRect { (room.screen ?? mouseScreen).visibleFrame }
    private func lay() {
        let others = seenWindows().filter { $0.title == Self.title && $0.id != id }.map { flip($0.box) }
        window.setFrame(corner.place(face.frame.size, in: area, taken: others), display: true)
        window.contentView?.frame = CGRect(origin: .zero, size: face.frame.size)
        window.orderFrontRegardless()
    }
    func show(_ at: Double, paused: Bool, saving: Bool = false) {
        let wider = face.show(Int(at), paused: paused, saving: saving)
        guard !dragging else { return }
        // 后来又有别的浮层，也压在它们上面
        wider ? lay() : window.orderFrontRegardless()
    }
    func close() {
        changed.map(NotificationCenter.default.removeObserver)
        changed = nil
        window.orderOut(nil)
    }
}

/// 点了哪里荡开一圈。macOS 15 起系统自己会画，这是给 14 用的；它就是要录进去的。
final class ClickRings {
    static let title = "Atlas Click"
    private var watching: Any?
    init() {
        watching = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { _ in
            let p = NSEvent.mouseLocation
            let (window, ring) = (Cover(CGRect(x: p.x - 24, y: p.y - 24, width: 48, height: 48)), CAShapeLayer())
            let view = NSView(frame: CGRect(x: 0, y: 0, width: 48, height: 48))
            view.wantsLayer = true
            ring.path = CGPath(ellipseIn: CGRect(x: 4, y: 4, width: 40, height: 40), transform: nil)
            (ring.fillColor, ring.strokeColor, ring.lineWidth) = (NSColor.systemYellow.withAlphaComponent(0.25).cgColor, NSColor.systemYellow.cgColor, 3)
            view.layer?.addSublayer(ring)
            (window.contentView, window.title, window.ignoresMouseEvents) = (view, ClickRings.title, true)
            window.orderFrontRegardless()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { window.orderOut(nil) }
        }
    }
    func close() { watching.map(NSEvent.removeMonitor); watching = nil }
}
