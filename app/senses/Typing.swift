// 把按下的键显示在屏幕上。按了什么只画出来，不告诉工具，也不记。
import AppKit
import Carbon

/// 接着写还是另起一条：一样的连着按写成 ×3；打字就接着写。
struct Pressed {
    private var (last, times, at) = ("", 0, Date.distantPast)
    mutating func add(_ text: String, all: Bool, now: Date = Date()) -> String {
        let soon = now.timeIntervalSince(at) < 1.2
        let typed = text.count == 1 && last.count < 30 && !last.contains { "⌘⌃⌥".contains($0) } && all
        if soon, text == last, !typed { times += 1 } else { (last, times) = (soon && typed ? last + text : text, 1) }
        at = now
        return times > 1 ? "\(last)  ×\(times)" : last
    }
}
/// 用系统给旁听用的办法，不拦在按键的路上：这个程序还替别的工具干活，它忙的时候，整台电脑的键盘不能跟着慢。
private final class KeyShow {
    private var (all, place) = (false, "bottom")
    private let job: Job
    private var told: Bool?
    private let hint = Hint(size: 26)
    private var pressed = Pressed()
    private var watching: [Any?] = []
    private var changed: NSObjectProtocol?
    private var asking: Timer?
    init(_ job: Job) {
        self.job = job
        changed = DistributedNotificationCenter.default().addObserver(forName: .init("com.apple.tcc.access.changed"), object: nil, queue: .main) { [weak self] _ in
            // 刚变的时候系统自己也还没定下来
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self?.check() }
        }
    }
    /// 有“辅助功能”权限才听得到。没有就等着，用户在系统设置里打开以后马上能用。
    func check() {
        let may = AXIsProcessTrusted()
        if may != !watching.isEmpty { may ? listen() : quiet() }
        if may != told { told = may; job.say(["access": may]) }
        guard !may else { asking?.invalidate(); asking = nil; return }
        asking = asking ?? .scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.check() }
    }
    private func listen() {
        let heard = { [weak self] (event: NSEvent) in
            // 在输密码时什么都不显示；Atlas 替用户打的也不算
            guard let self, !IsSecureEventInputEnabled(), event.cgEvent?.getIntegerValueField(.eventSourceUserData) != ours, let text = combo(event, all: all) else { return }
            show(text)
        }
        // 屏幕画笔也开在这个程序里，按给它的，全局的那个听不到
        watching = [NSEvent.addGlobalMonitorForEvents(matching: .keyDown, handler: heard), NSEvent.addLocalMonitorForEvents(matching: .keyDown) { heard($0); return $0 }]
    }
    func set(_ data: [String: Any]) { (all, place) = (data["all"] as? Bool ?? all, data["place"] as? String ?? place) }
    private func quiet() {
        watching.compactMap { $0 }.forEach(NSEvent.removeMonitor)
        watching = []
        hint.hide()
    }
    private func show(_ text: String) {
        let area = mouseScreen.visibleFrame
        hint.show(pressed.add(text, all: all), center: NSPoint(x: area.midX, y: place == "top" ? area.maxY - 60 : area.minY + 70), seconds: 1.6)
    }
    func close() {
        quiet()
        asking?.invalidate()
        changed.map(DistributedNotificationCenter.default().removeObserver)
    }
}
func showKeys(_ job: Job) {
    let keys = KeyShow(job)
    (job.onTell, job.onStop) = ({ keys.set($0) }, { keys.close() })
    keys.set(job.data)
    keys.check()
}
