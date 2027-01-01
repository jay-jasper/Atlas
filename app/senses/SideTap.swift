// 在自己的线程上听键盘。几个工具的活挤在同一个能力程序里，主线程忙的时候，打字不能跟着等。
import AppKit

/// 别的和 `Tap` 一样：权限一有变动就先松手，确认还准才接着听。`handle` 不在主线程上，返回 `true` 是吃掉这一下。
/// 关掉以前就排着队的事件还会来，所以做了就一直留着，不要扔。
final class SideTap {
    private static let loop: CFRunLoop = {
        var found: CFRunLoop?
        let ready = DispatchSemaphore(value: 0)
        let thread = Thread {
            found = CFRunLoopGetCurrent()
            // 没东西可听的时候也别退出
            RunLoop.current.add(Port(), forMode: .common)
            ready.signal()
            CFRunLoopRun()
        }
        (thread.name, thread.qualityOfService) = ("keys", .userInteractive)
        thread.start()
        ready.wait()
        return found!
    }()
    private let kinds: [CGEventType]
    private let listens: Bool
    private let handle: (CGEventType, CGEvent) -> Bool
    private let lock = NSLock()
    private var port: CFMachPort?
    private var (looking, watch) = (Timer?.none, NSObjectProtocol?.none)

    /// `listens` 是只听不拦：我们再慢，按键也照样到应用那里。
    init(_ kinds: [CGEventType], listens: Bool = false, _ handle: @escaping (CGEventType, CGEvent) -> Bool) {
        (self.kinds, self.listens, self.handle) = (kinds, listens, handle)
    }
    /// 只在主线程上改。
    var on = false {
        didSet {
            guard on != oldValue else { return }
            guard on else {
                drop()
                looking?.invalidate()
                watch.map(DistributedNotificationCenter.default().removeObserver)
                return (looking, watch) = (nil, nil)
            }
            open()
            watch = DistributedNotificationCenter.default().addObserver(forName: .init("com.apple.tcc.access.changed"), object: nil, queue: .main) { [weak self] _ in
                self?.drop()
                // 刚变的时候系统自己也还没定下来
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self?.look() }
            }
            let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.look() }
            timer.tolerance = 0.3
            RunLoop.main.add(timer, forMode: .common)
            looking = timer
        }
    }
    private func look() {
        guard on else { return }
        guard Tap.allowed else { return drop() }
        if let now = lock.withLock({ port }), CGEvent.tapIsEnabled(tap: now) { return }
        drop()
        open()
    }
    private func open() {
        let mask = kinds.reduce(CGEventMask(0)) { $0 | 1 << $1.rawValue }
        // 只听的要“输入监控”，给了“辅助功能”的多半也行；不行就用能拦的那种听
        guard let made = (listens ? make(mask, .listenOnly) : nil) ?? make(mask, .defaultTap) else { return }
        lock.withLock { port = made }
        CFRunLoopAddSource(SideTap.loop, CFMachPortCreateRunLoopSource(nil, made, 0), .commonModes)
    }
    private func drop() {
        guard let old = lock.withLock({ defer { port = nil }; return port }) else { return }
        CGEvent.tapEnable(tap: old, enable: false)
        CFMachPortInvalidate(old)
    }
    private func make(_ mask: CGEventMask, _ how: CGEventTapOptions) -> CFMachPort? {
        CGEvent.tapCreate(tap: .cgSessionEventTap, place: how == .listenOnly ? .tailAppendEventTap : .headInsertEventTap, options: how, eventsOfInterest: mask, callback: { _, type, event, me in
            let same = Unmanaged.passUnretained(event)
            guard let me else { return same }
            let tap = Unmanaged<SideTap>.fromOpaque(me).takeUnretainedValue()
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                if Tap.allowed { tap.lock.withLock { tap.port }.map { CGEvent.tapEnable(tap: $0, enable: true) } }
                return same
            }
            // 我们自己发的不算用户按的
            if event.getIntegerValueField(.eventSourceUserData) == ours { return same }
            return autoreleasepool { tap.handle(type, event) } ? nil : same
        }, userInfo: Unmanaged.passUnretained(self).toOpaque())
    }
}
