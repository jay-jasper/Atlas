// 系统“提醒事项”里没做完的：列出来，能打勾。不新建，不改别的。日历也用这一份，见 calendar/native/reminders/flags。
import AppKit
import EventKit

let store = EKEventStore()
let longest = 2000
let two = { (n: Int) in String(format: "%02d", n) }
func hex(_ color: CGColor?) -> String {
    guard let c = color.flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB) else { return "#888888" }
    return String(format: "#%02x%02x%02x", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
}
/// 哪天、当天第几分钟；没定的不写。
func when(_ c: DateComponents?) -> (day: String?, time: Int?) {
    guard let c, let y = c.year, let m = c.month, let d = c.day else { return (nil, nil) }
    return ("\(y)-\(two(m))-\(two(d))", c.hour.map { $0 * 60 + (c.minute ?? 0) })
}
func row(_ r: EKReminder) -> [String: Any] {
    let (day, time) = when(r.dueDateComponents)
    var one: [String: Any] = ["id": r.calendarItemIdentifier, "title": r.title ?? "", "list": r.calendar?.title ?? "", "color": hex(r.calendar?.cgColor), "notes": String((r.notes ?? "").prefix(longest)), "made": (r.creationDate?.timeIntervalSince1970 ?? 0) * 1000]
    one["day"] = day
    one["time"] = time
    return one
}

private var granted = false
func push() {
    guard granted else { return }
    store.fetchReminders(matching: store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil)) { found in
        let rows = (found ?? []).map(row)
        DispatchQueue.main.async { tell(["items": rows]) }
    }
}
func ask() {
    store.requestFullAccessToReminders { ok, _ in DispatchQueue.main.async { granted = ok; tell(["allowed": ok, "asked": true]); push() } }
}
/// 自检：不碰真的提醒事项，只看日期认得对不对。
func rehearseReminders() -> [Bool] {
    let a = when(DateComponents(year: 2026, month: 1, day: 5, hour: 9, minute: 30)), b = when(DateComponents(year: 2026, month: 12, day: 28)), c = when(nil)
    return [a.day == "2026-01-05", a.time == 570, b.day == "2026-12-28", b.time == nil, c.day == nil]
}
/// 一直开着。
func keepReminders() -> Never {
    NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in push() }
    // 用户去系统设置里打开以后，不用重开
    Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in if !granted, EKEventStore.authorizationStatus(for: .reminder) == .fullAccess { ask() } }

    listen { d in
        if d["ask"] != nil { return ask() }
        guard let id = d["tick"] as? String, let done = d["done"] as? Bool, let n = d["n"] as? Int else { return }
        do {
            guard let one = store.calendarItem(withIdentifier: id) as? EKReminder else { throw Problem("提醒事项里已经没有这一条了", "It’s no longer in Reminders") }
            one.isCompleted = done
            try store.save(one, commit: true)
            tell(["ticked": n])
            push()
        } catch { tell(["ticked": n, "failed": explain(error)]) }
    }
    let state = EKEventStore.authorizationStatus(for: .reminder)
    if state == .fullAccess { ask() } else { tell(["allowed": false, "asked": state != .notDetermined]) }
    stay()
}
