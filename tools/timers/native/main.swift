// 菜单栏里的计时器：按住图标往下拖就定时间，松手起名字；点一下看正在走的。
import AppKit

/// 拖了多远是多少分钟：近处一分钟一格，越远一格越大，最多 8 小时。
func minutes(_ far: CGFloat) -> Int {
    let steps: [(until: CGFloat, points: CGFloat, each: Int)] = [(300, 10, 1), (516, 12, 5), (936, 15, 15)]
    var (from, sum) = (CGFloat(12), 0)
    for step in steps {
        guard far > from else { break }
        sum += Int((min(far, step.until + 12) - from) / step.points) * step.each
        from = step.until + 12
    }
    return min(sum, 480)
}
func lengthText(_ minutes: Int) -> String {
    let (h, m) = (minutes / 60, minutes % 60)
    return [h > 0 ? say("\(h) 小时", "\(h) h") : nil, m > 0 ? say("\(m) 分钟", "\(m) min") : nil].compactMap { $0 }.joined(separator: " ")
}
func clock(_ date: Date) -> String { DateFormatter.localizedString(from: date, dateStyle: .none, timeStyle: .short) }

if CommandLine.arguments.dropFirst().first == "check" {
    tell([0, 12, 22, 62, 312, 324, 528, 543, 2000].map { minutes(CGFloat($0)) })
    exit(0)
}

/// 问名字的小窗。回车开始，不写也行；Esc 或点别处算了。
final class Naming: NSObject, NSTextFieldDelegate, NSWindowDelegate {
    private let window = Cover(.zero, level: .statusBar)
    private let field = NSTextField()
    private var length = 0
    override init() {
        super.init()
        let glass = NSVisualEffectView(frame: NSRect(x: 0, y: 0, width: 260, height: 44))
        (glass.material, glass.state, glass.blendingMode) = (.popover, .active, .behindWindow)
        glass.wantsLayer = true
        glass.layer?.cornerRadius = 12
        glass.layer?.masksToBounds = true
        (field.isBordered, field.drawsBackground, field.focusRingType) = (false, false, .none)
        field.font = .systemFont(ofSize: 15)
        field.frame = NSRect(x: 14, y: 11, width: 232, height: 22)
        field.delegate = self
        glass.addSubview(field)
        (window.contentView, window.delegate, window.hasShadow) = (glass, self, true)
    }
    func ask(_ minutes: Int, at point: NSPoint, on screen: NSRect) {
        length = minutes
        field.stringValue = ""
        field.placeholderString = say("\(lengthText(minutes))，叫什么？回车开始", "\(lengthText(minutes)). Name it, then Return")
        let x = min(max(point.x - 130, screen.minX + 8), screen.maxX - 268)
        window.setFrame(NSRect(x: x, y: max(point.y - 22, screen.minY + 8), width: 260, height: 44), display: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(field)
    }
    func control(_: NSControl, textView: NSTextView, doCommandBy command: Selector) -> Bool {
        if command == #selector(NSResponder.insertNewline(_:)) {
            tell(["start": length * 60_000, "name": field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)])
            window.orderOut(nil)
            return true
        }
        if command == #selector(NSResponder.cancelOperation(_:)) { window.orderOut(nil); return true }
        return false
    }
    func windowDidResignKey(_: Notification) { window.orderOut(nil) }
}

struct Running { let id: String, name: String, end: Double, left: Double }
/// 盖在图标上收鼠标。
final class Handle: NSView {
    var timers: [Running] = []
    weak var item: NSStatusItem?
    private let hint = Hint(size: 15)
    private let naming = Naming()
    private var (from, length, dragging) = (NSPoint.zero, 0, false)

    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    override func mouseDown(with _: NSEvent) { (from, length, dragging) = (NSEvent.mouseLocation, 0, false) }
    override func mouseDragged(with _: NSEvent) {
        let mouse = NSEvent.mouseLocation
        let far = from.y - mouse.y
        if far > 6 { dragging = true }
        guard dragging else { return }
        length = minutes(far)
        hint.show(length == 0 ? say("往下拖，松手就取消", "Keep dragging, or let go to cancel") : say("\(lengthText(length))，\(clock(Date().addingTimeInterval(Double(length) * 60))) 到", "\(lengthText(length)), until \(clock(Date().addingTimeInterval(Double(length) * 60)))"), seconds: 0)
    }
    override func mouseUp(with _: NSEvent) {
        hint.hide()
        guard dragging else { return menu() }
        dragging = false
        if length > 0 { naming.ask(length, at: NSEvent.mouseLocation, on: mouseScreen.visibleFrame) }
    }
    override func rightMouseUp(with _: NSEvent) { menu() }

    private func menu() {
        let menu = NSMenu()
        if timers.isEmpty { menu.addItem(withTitle: say("按住图标往下拖，定一个时间", "Hold the icon and drag down to set a timer"), action: nil, keyEquivalent: "") }
        for timer in timers {
            let stopped = timer.end == 0
            let left = Int(((stopped ? timer.left : timer.end - Date().timeIntervalSince1970 * 1000) / 1000).rounded(.up))
            let row = NSMenuItem(title: "\(timer.name)  \(max(0, left) / 60):\(String(format: "%02d", max(0, left) % 60))\(stopped ? say("，停着", ", paused") : "")", action: nil, keyEquivalent: "")
            let more = NSMenu()
            for (title, action) in [(stopped ? say("接着走", "Resume") : say("暂停", "Pause"), #selector(toggle(_:))), (say("删掉", "Remove"), #selector(drop(_:)))] {
                let one = more.addItem(withTitle: title, action: action, keyEquivalent: "")
                (one.target, one.representedObject) = (self, timer.id)
            }
            row.submenu = more
            menu.addItem(row)
        }
        // 临时挂上，弹完摘掉；一直挂着就收不到拖动
        item?.menu = menu
        item?.button?.performClick(nil)
        item?.menu = nil
    }
    @objc private func toggle(_ sender: NSMenuItem) { tell(["toggle": sender.representedObject as? String ?? ""]) }
    @objc private func drop(_ sender: NSMenuItem) { tell(["remove": sender.representedObject as? String ?? ""]) }
}

let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
let handle = Handle()
item.button?.image = NSImage(systemSymbolName: "timer", accessibilityDescription: say("计时器", "Timers"))
if let button = item.button {
    handle.frame = button.bounds
    handle.autoresizingMask = [.width, .height]
    handle.item = item
    button.addSubview(handle)
}
listen({ d in
    guard let list = d["timers"] as? [[String: Any]] else { return }
    handle.timers = list.map { Running(id: $0["id"] as? String ?? "", name: $0["name"] as? String ?? "", end: $0["end"] as? Double ?? 0, left: $0["left"] as? Double ?? 0) }
})
stay()
