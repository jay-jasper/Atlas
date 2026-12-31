// 日历和提醒事项共用的：一个库、系统给没给权限、有变化时说一声、每个工具各自的撤销。
import AppKit
import EventKit
import notify

enum Almanac {
    static let store = EKEventStore()
    /// 拿到的日程和提醒只能在同一条线上动，所以都排在这里。
    private static let line = DispatchQueue(label: "almanac")
    /// 这次开了以后没变过。变了就是重开过，以前的撤销都没了。
    static let round = UUID().uuidString
    private static var opened = Set<EKEntityType>()

    static func name(_ kind: EKEntityType) -> String { kind == .event ? "calendar" : "reminders" }
    static func allowed(_ kind: EKEntityType) -> Bool { EKEventStore.authorizationStatus(for: kind) == .fullAccess }
    /// `asked` 是系统已经问过了，再问也不会弹窗，要带用户去系统设置。
    static func access(_ kind: EKEntityType) -> [String: Any] { ["allowed": allowed(kind), "asked": EKEventStore.authorizationStatus(for: kind) != .notDetermined, "round": round] }

    /// 请系统问用户。系统弹的窗上写的是 Atlas。
    static func allow(_ kind: EKEntityType) -> Bool {
        let yes = ask(kind)
        DispatchQueue.main.async { (kind == .event ? calendarChanges : reminderChanges).say(access(kind)) }
        return yes
    }
    private static func ask(_ kind: EKEntityType) -> Bool {
        let answered = DispatchSemaphore(value: 0)
        var yes = false
        let done: (Bool, Error?) -> Void = { ok, _ in yes = ok; answered.signal() }
        if kind == .event { store.requestFullAccessToEvents(completion: done) } else { store.requestFullAccessToReminders(completion: done) }
        answered.wait()
        return yes
    }
    static func on<T>(_ kind: EKEntityType, _ work: () throws -> T) throws -> T {
        guard allowed(kind) else { throw Trouble("system:\(name(kind))") }
        return try line.sync {
            // 用户在系统设置里打开的，这个库还不知道，要再问一次系统才读得到
            if !opened.contains(kind) {
                guard ask(kind) else { throw Trouble("system:\(name(kind))") }
                opened.insert(kind)
            }
            do { return try work() } catch { throw told(error) }
        }
    }
    static func told(_ error: Error) -> Error {
        guard let problem = error as? EKError else { return error }
        switch problem.code {
        case .calendarReadOnly, .eventNotMutable, .calendarIsImmutable: return Trouble("denied:calendar.locked")
        case .noCalendar, .calendarDoesNotAllowEvents, .calendarDoesNotAllowReminders: return Trouble("failed:calendar.none")
        default: return Trouble("failed:calendar.save \(problem.localizedDescription)")
        }
    }

    /// 日程变了、过了半夜、睡醒了、权限变了，说一声现在的权限；内容由工具自己再要。
    static func changes(_ kind: EKEntityType) -> Source {
        Source { source in
            var (waiting, last): (DispatchWorkItem?, Bool) = (nil, allowed(kind))
            // 改一次，系统会连着说好几遍
            let changed = {
                waiting?.cancel()
                let next = DispatchWorkItem { last = allowed(kind); source.say(access(kind)) }
                waiting = next
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15, execute: next)
            }
            let permission = { if allowed(kind) != last { changed() } }
            let (center, space) = (NotificationCenter.default, NSWorkspace.shared.notificationCenter)
            let own = [center.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in changed() }, center.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { _ in changed() }]
            let others = [space.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in changed() },
                          // 从系统设置回来时再看一眼，免得下面那个通知没来
                          space.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { _ in permission() }]
            var token: Int32 = 0
            notify_register_dispatch("com.apple.tcc.access.changed", &token, .main) { _ in permission() }
            DispatchQueue.main.async { source.say(access(kind)) }
            return {
                waiting?.cancel()
                own.forEach(center.removeObserver)
                others.forEach(space.removeObserver)
                notify_cancel(token)
            }
        }
    }

    static func hex(_ color: CGColor?) -> String {
        guard let c = color.flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB) else { return "#888888" }
        return String(format: "#%02x%02x%02x", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
    }
    static func ms(_ date: Date) -> Double { date.timeIntervalSince1970 * 1000 }
    static func date(_ value: Any?) -> Date? { ((value as? NSNumber)?.doubleValue).map { Date(timeIntervalSince1970: $0 / 1000) } }
    static func lists(_ kind: EKEntityType) -> [[String: Any]] {
        let home = (kind == .event ? store.defaultCalendarForNewEvents : store.defaultCalendarForNewReminders())?.calendarIdentifier
        return store.calendars(for: kind).map { ["id": $0.calendarIdentifier, "title": $0.title, "account": $0.source?.title ?? "", "color": hex($0.cgColor), "writable": $0.allowsContentModifications, "default": $0.calendarIdentifier == home] }
    }
}
let calendarChanges = Almanac.changes(.event)
let reminderChanges = Almanac.changes(.reminder)

/// 每个工具最近二十步各怎么撤销。编号随机，别的工具用不了。
final class Backs {
    private var all: [String: [(id: String, back: () throws -> Void)]] = [:]
    func keep(_ tool: String, _ back: @escaping () throws -> Void) -> String {
        let id = UUID().uuidString
        all[tool] = (all[tool] ?? []).suffix(19) + [(id, back)]
        return id
    }
    func undo(_ tool: String, _ id: String) throws {
        guard let one = all[tool]?.first(where: { $0.id == id }) else { throw Trouble("gone:calendar.undo") }
        try one.back()
        all[tool]?.removeAll { $0.id == id }
    }
}
