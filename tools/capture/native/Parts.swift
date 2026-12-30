// 鼠标下面是哪个按钮、哪一栏。问的是别的应用，它可能正卡着，所以全在后台问，这边从不等。
import AppKit

final class Parts {
    private let work = DispatchQueue(label: "parts", qos: .userInteractive)
    /// 每个窗口是哪个应用的。
    private let owners: [CGWindowID: pid_t]
    /// 问过没反应的，这次截图不再问它。只在 `work` 上用。
    private var stuck: Set<pid_t> = []
    /// 一层层往外的位置，里面的在前。自检里换成假的。
    private let look: (pid_t, CGPoint) -> [CGRect]?
    init(_ owners: [CGWindowID: pid_t], look: @escaping (pid_t, CGPoint) -> [CGRect]? = Parts.ask) { (self.owners, self.look) = (owners, look) }

    func find(_ p: CGPoint, _ window: CGWindowID, _ then: @escaping ([CGRect]) -> Void) {
        guard let pid = owners[window] else { return then([]) }
        var open = true
        let answer = { (found: [CGRect]) in if open { open = false; then(found) } }
        work.async { [self] in
            guard !stuck.contains(pid) else { return DispatchQueue.main.async { answer([]) } }
            let found = look(pid, p)
            if found == nil { stuck.insert(pid) }
            DispatchQueue.main.async { answer(found ?? []) }
        }
        // 它迟迟不答，就先当没有，整个窗口照样能吸
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { answer([]) }
    }
    /// 直接问那个应用：我们盖着整块屏幕，问系统只会问到自己。没反应是 `nil`。
    static func ask(_ pid: pid_t, _ p: CGPoint) -> [CGRect]? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.25)
        var hit: AXUIElement?
        let said = AXUIElementCopyElementAtPosition(app, Float(p.x), Float(p.y), &hit)
        guard said != .cannotComplete else { return nil }
        let from = Date()
        var (out, now): ([CGRect], AXUIElement?) = ([], hit)
        while let one = now, out.count < 24 {
            AXUIElementSetMessagingTimeout(one, 0.25)
            if one.read(kAXRoleAttribute, String.self) == kAXWindowRole { break }
            if let frame = one.frame, frame.contains(p) { out.append(frame) }
            if Date().timeIntervalSince(from) > 0.3 { break }
            now = one.element(kAXParentAttribute)
        }
        return out
    }
}
