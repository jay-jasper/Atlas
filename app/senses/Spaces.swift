// 桌面空间：有哪几个、现在在哪个、切过去。苹果没有公开的接口，读和切都用系统内部的，
// 所以每一步都核对：没动就退回系统自己的快捷键，还是没动就说做不到，不硬来。读法和算法在 SpaceRules.swift。
import AppKit

// 系统哪天拿掉了，只是这一样用不了
private func find<T>(_ name: String, _: T.Type) -> T? { dlsym(UnsafeMutableRawPointer(bitPattern: -2), name).map { unsafeBitCast($0, to: T.self) } }
private let connection = find("CGSMainConnectionID", (@convention(c) () -> Int32).self)
private let managed = find("CGSCopyManagedDisplaySpaces", (@convention(c) (Int32, CFString?) -> Unmanaged<CFArray>?).self)

enum Spaces {
    /// 每块屏上一个在哪，和现在在哪。只在主线程上用。
    private static var (before, last): ([String: Int], [String: Int]) = ([:], [:])
    /// 正在切：路过的几个不算“上一个”，也不说。
    private static var moving = false
    /// 一次只切一个，后来的排着。
    private static let line = DispatchQueue(label: "spaces", qos: .userInitiated)

    /// 鼠标在的那块屏。在主线程上叫。
    private static func here() throws -> SpaceRules.Row {
        guard let connection, let managed, let all = managed(connection(), nil)?.takeRetainedValue() as? [[String: Any]] else { throw Trouble("unsupported:") }
        let rows = SpaceRules.parse(all) { NSRunningApplication(processIdentifier: $0)?.localizedName ?? "" }
        let id = mouseScreen.number.flatMap { CGDisplayCreateUUIDFromDisplayID($0)?.takeRetainedValue() }.flatMap { CFUUIDCreateString(nil, $0) as String? }
        // 读得到却认不出现在在哪个，就是系统换了写法
        guard let row = rows.first(where: { $0.display == id }) ?? rows.first, row.spaces.contains(where: { $0.id == row.now }) else { throw Trouble("unsupported:") }
        return row
    }
    private static func now() throws -> [String: Any] {
        let row = try here()
        if let old = last[row.display], old != row.now { before[row.display] = old }
        last[row.display] = row.now
        let back = before[row.display].flatMap { id in row.spaces.contains { $0.id == id } ? id : nil }
        return ["now": row.now, "before": back ?? NSNull(), "spaces": row.spaces.map(\.about)]
    }
    static func list(_ job: Job) throws -> Any { try DispatchQueue.main.sync(execute: now) }

    static let changes = Source { source in
        let look = { if !moving, let all = try? now() { source.say(all) } }
        source.say(try now())
        let own = NSWorkspace.shared.notificationCenter
        let moved = own.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { _ in look() }
        let plugged = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in look() }
        return { own.removeObserver(moved); NotificationCenter.default.removeObserver(plugged) }
    }

    // MARK: 切

    /// `to` 是编号，或者 `left`、`right`、`back`。到了才答，答现在的样子。
    static func go(_ job: Job) throws -> Any {
        try line.sync {
            if job.stopped { throw Trouble("failed:stopped") }
            let target = try DispatchQueue.main.sync { try self.target(job.data["to"]) }
            guard let target else { return try DispatchQueue.main.sync(execute: now) }
            guard AXIsProcessTrusted() else { throw Trouble("system:accessibility") }
            DispatchQueue.main.sync { moving = true }
            let done = Result { try walk(to: target, job) }
            return try DispatchQueue.main.sync {
                moving = false
                let all = try now()
                changes.say(all)
                try done.get()
                return all
            }
        }
    }
    /// 已经在那里、旁边没有了，就是空的。
    private static func target(_ to: Any?) throws -> Int? {
        let row = try here()
        switch to as? String {
        case "left": return SpaceRules.beside(row, right: false)
        case "right": return SpaceRules.beside(row, right: true)
        case "back":
            _ = try now()
            guard let id = before[row.display], SpaceRules.way(row, to: id) != nil else { throw Trouble("gone:spaces.back") }
            return id
        default:
            guard let id = to as? Int else { throw Trouble("failed:spaces.to") }
            guard let steps = SpaceRules.way(row, to: id) else { throw Trouble("gone:spaces.space") }
            return steps == 0 ? nil : id
        }
    }
    /// 一次走一格，到了再走下一格：走过头会让程序坞卡住。
    private static func walk(to id: Int, _ job: Job) throws {
        var left = try DispatchQueue.main.sync(execute: here).spaces.count
        while true {
            let row = try DispatchQueue.main.sync(execute: here)
            // 走到一半，鼠标去了另一块屏，或者那个桌面关掉了
            guard let steps = SpaceRules.way(row, to: id) else { throw Trouble("gone:spaces.space") }
            if steps == 0 { return }
            guard left > 0 else { throw Trouble("failed:spaces.stuck") }
            if job.stopped { throw Trouble("failed:stopped") }
            left -= 1
            let right = steps > 0
            if Swipe.send(right: right), moved(from: row.now, 0.7) { continue }
            // 系统自己的“向左/向右移动一个空间”。用户关掉了就没有
            guard let keys = (right ? SystemKey.right : .left).now else { throw Trouble("failed:shortcutOff") }
            press(keys.key, keys.flags)
            guard moved(from: row.now, 1.5) else { throw Trouble("failed:spaces.stuck") }
        }
    }
    private static func moved(from: Int, _ seconds: Double) -> Bool {
        let until = Date().addingTimeInterval(seconds)
        repeat {
            usleep(30_000)
            if let now = try? DispatchQueue.main.sync(execute: here).now, now != from { return true }
        } while Date() < until
        return false
    }
}

/// 一次极快的程序坞轻扫，几乎没有动画。做法来自 InstantSpaceSwitcher（MIT，见 docs/NOTICES.md）。
private enum Swipe {
    private static let modern = ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27
    private static let tiny = 0.000016
    static func send(right: Bool) -> Bool { [1, 2, 4].allSatisfy { post(phase: $0, right: right) } }

    private static func field(_ number: UInt32) -> CGEventField { CGEventField(rawValue: number)! }
    private static func event(_ kind: Int64) -> CGEvent? {
        let event = CGEvent(source: nil)
        event?.setIntegerValueField(field(55), value: kind)
        return event
    }
    private static func post(phase: Int64, right: Bool) -> Bool {
        guard let event = Self.event(30) else { return false }
        event.setIntegerValueField(field(110), value: 23)
        event.setIntegerValueField(field(132), value: phase)
        event.setIntegerValueField(field(123), value: 1)
        guard modern else {
            let sign: Double = right ? 1 : -1
            event.setDoubleValueField(field(124), value: sign * tiny)
            event.setDoubleValueField(field(129), value: sign * 2000)
            event.setDoubleValueField(field(130), value: sign * 2000)
            event.post(tap: .cgSessionEventTap)
            return true
        }
        // 27 起方向反过来，还跟着“自然滚动”变
        let natural = CFPreferencesCopyAppValue("com.apple.swipescrolldirection" as CFString, kCFPreferencesAnyApplication) as? Bool ?? true
        let sign: Double = right == natural ? -1 : 1
        let speed = phase == 4 ? sign * 9999 : 0
        event.setDoubleValueField(field(124), value: sign * tiny)
        event.setIntegerValueField(field(134), value: phase)
        event.setDoubleValueField(field(138), value: 3)
        event.setDoubleValueField(field(169), value: Double(mach_absolute_time()))
        event.setDoubleValueField(field(125), value: 0.1)
        if speed != 0 { event.setDoubleValueField(field(129), value: speed) }
        guard let whole = augmented(event, phase: phase, progress: sign * tiny, speed: speed), let companion = Self.event(29) else { return false }
        whole.post(tap: .cgSessionEventTap)
        companion.post(tap: .cgSessionEventTap)
        return true
    }
    /// 27 的程序坞只认带着触控板原始数据的，在事件后面补上。
    private static func augmented(_ event: CGEvent, phase: Int64, progress: Double, speed: Double) -> CGEvent? {
        guard var data = event.data as Data?, data.starts(with: [0, 0, 0, 2]) else { return nil }
        let more = SpaceRules.payload(time: event.timestamp == 0 ? mach_absolute_time() : event.timestamp, phase: phase, progress: progress, speed: speed)
        data.append(contentsOf: [UInt8(more.count >> 8), UInt8(more.count & 0xFF), UInt8(4205 >> 8), UInt8(4205 & 0xFF)])
        data.append(more)
        return CGEvent(withDataAllocator: nil, data: data as CFData)
    }
}
