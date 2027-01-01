// 清洁锁：每块屏幕盖一层黑，键盘和触控板的输入全吃掉。按住三秒、到点、工具停了、权限没了、程序没了，都会解开。
// 单独一个程序（`works.rs` 的 `APART`）：它没了，监听和黑屏跟着没。登记成做一次的，崩了不会再锁一遍。
import AppKit

/// 该不该解开。只看时间，能自检。
struct LockClock {
    let end: Double
    var pressed: Double?
    static let hold = 3.0
    /// 最少十秒，最多十分钟。
    static func length(_ wanted: Double) -> Double { min(max(wanted.isFinite ? wanted : 60, 10), 600) }
    func over(_ now: Double, allowed: Bool) -> Bool { !allowed || now >= end || held(now) >= LockClock.hold }
    func held(_ now: Double) -> Double { pressed.map { now - $0 } ?? 0 }
}

final class InputLock {
    private static var now: InputLock?
    private static var past: [InputLock] = []
    private let job: Job
    private var clock: LockClock
    private var covers: [(Cover, NSTextField, NSTextField)] = []
    private var timer: Timer?
    private var moved: NSObjectProtocol?
    private var ticks = 0
    private var guardian: DispatchSourceTimer?
    private let alive = NSLock()
    private var seen = CFAbsoluteTimeGetCurrent()
    /// 睡着的时间也算。
    private var time: Double { Date().timeIntervalSinceReferenceDate }
    /// 触控板的手势、媒体键也要吃掉，它们没有名字。
    private lazy var tap = Tap([.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp, .scrollWheel, .leftMouseDragged, .mouseMoved] + [14, 29, 30].compactMap { CGEventType(rawValue: $0) }) { [weak self] type, event in
        guard let self else { return event }
        switch type {
        case .leftMouseDown: clock.pressed = time
        case .leftMouseUp: clock.pressed = nil
        case .mouseMoved, .leftMouseDragged: return event
        default: break
        }
        return nil
    }

    static func open(_ job: Job) throws {
        guard AXIsProcessTrusted() else { throw Trouble("system:accessibility") }
        guard now == nil else { throw Trouble("failed:locked") }
        let lock = InputLock(job)
        lock.tap.on = true
        guard lock.tap.on else { lock.tap.on = false; throw Trouble("system:accessibility") }
        now = lock
        job.onStop = { lock.release() }
        lock.watch()
        lock.cover()
        lock.moved = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in lock.cover() }
        let timer = Timer(timeInterval: 0.1, repeats: true) { _ in lock.tick() }
        RunLoop.main.add(timer, forMode: .common)
        lock.timer = timer
        lock.tick()
    }
    private init(_ job: Job) {
        self.job = job
        clock = LockClock(end: Date().timeIntervalSinceReferenceDate + LockClock.length(job.data["seconds"] as? Double ?? 60))
    }
    private func release() {
        tap.on = false
        timer?.invalidate()
        guardian?.cancel()
        moved.map(NotificationCenter.default.removeObserver)
        covers.forEach { $0.0.orderOut(nil) }
        (covers, timer, guardian) = ([], nil, nil)
        // 关掉以前就排着队的事件还会来，监听不能先没了
        InputLock.past.append(self)
        InputLock.now = nil
    }
    /// 主线程卡住时，黑屏自己收不起来：另一条线看着，三秒没动静就整个退出。
    private func watch() {
        let timer = DispatchSource.makeTimerSource(queue: .global(qos: .userInitiated))
        timer.schedule(deadline: .now() + 1, repeating: 1)
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            // 睡眠时两边都停着，醒来先等一轮
            let last = alive.withLock { self.seen }
            if CFAbsoluteTimeGetCurrent() - last > 3 { missed += 1 } else { missed = 0 }
            if missed >= 3 { _exit(1) }
        }
        timer.resume()
        guardian = timer
    }
    private var missed = 0
    private func tick() {
        alive.withLock { seen = CFAbsoluteTimeGetCurrent() }
        ticks += 1
        // 权限没了就锁不住了，别留一屏黑。问一次要建一个监听，一秒一次就够
        let allowed = ticks % 10 != 0 || Tap.allowed
        if clock.over(time, allowed: allowed) { return job.finish() }
        let (left, held) = (Int((clock.end - time).rounded(.up)), clock.held(time))
        for (_, big, small) in covers {
            big.stringValue = "\(left)"
            let more = Int((LockClock.hold - held).rounded(.up))
            small.stringValue = held > 0.2 ? job.words("请继续按住 \(more) 秒", "Keep holding for \(more) s")
                : job.words("键盘和触控板已锁定。按住触控板或鼠标 3 秒可解锁。\n电源键和触控 ID 无法锁定，请避免长按", "Keyboard and trackpad are locked. Hold the trackpad or mouse button for 3 seconds to unlock.\nThe power button and Touch ID can’t be locked, so don’t press them for long")
        }
    }
    private func cover() {
        covers.forEach { $0.0.orderOut(nil) }
        covers = NSScreen.screens.map { screen in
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
            return (cover, big, small)
        }
    }
    private func label(_ size: CGFloat, _ color: NSColor) -> NSTextField {
        let text = NSTextField(labelWithString: "")
        (text.font, text.textColor, text.alignment) = (.monospacedDigitSystemFont(ofSize: size, weight: .medium), color, .center)
        return text
    }
}
