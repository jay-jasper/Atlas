// 今天的日程，给待办右边那一栏看。只读，不改日历。
import AppKit
import EventKit

let store = EKEventStore()
let ms = { (date: Date) in date.timeIntervalSince1970 * 1000 }
func hex(_ color: CGColor?) -> String {
    guard let c = color.flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB) else { return "#888888" }
    return String(format: "#%02x%02x%02x", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
}
func row(_ e: EKEvent) -> [String: Any] {
    ["id": e.eventIdentifier ?? "", "title": e.title ?? "", "start": ms(e.startDate), "end": ms(e.endDate), "allDay": e.isAllDay, "color": hex(e.calendar?.cgColor)]
}
/// 从今天零点到明天零点。
func today(_ now: Date = Date(), _ calendar: Calendar = .current) -> (from: Date, to: Date) {
    let from = calendar.startOfDay(for: now)
    return (from, calendar.date(byAdding: .day, value: 1, to: from)!)
}

if CommandLine.arguments.contains("check") {
    // 日程只建在内存里，不存，也不读用户的
    var shanghai = Calendar(identifier: .gregorian)
    shanghai.timeZone = TimeZone(identifier: "Asia/Shanghai")!
    let noon = shanghai.date(from: DateComponents(year: 2026, month: 12, day: 28, hour: 12))!
    let day = today(noon, shanghai)
    let e = EKEvent(eventStore: store)
    (e.title, e.startDate, e.endDate) = ("站会", noon, noon.addingTimeInterval(1800))
    let one = row(e)
    tell([day.to.timeIntervalSince(day.from) == 86400, noon.timeIntervalSince(day.from) == 43200, one["title"] as? String == "站会", (one["end"] as? Double ?? 0) - (one["start"] as? Double ?? 0) == 1_800_000, one["color"] as? String == "#888888"])
    exit(0)
}

var granted = false
func push() {
    guard granted else { return }
    let (from, to) = today()
    let all = store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: nil)).filter { e in e.status != .canceled && !(e.attendees ?? []).contains { $0.isCurrentUser && $0.participantStatus == .declined } }
    tell(["events": all.sorted { $0.startDate < $1.startDate }.map(row)])
}
func ask() {
    store.requestFullAccessToEvents { ok, _ in DispatchQueue.main.async { granted = ok; tell(["allowed": ok, "asked": true]); push() } }
}
NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in push() }
NotificationCenter.default.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { _ in push() }
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in push() }
// 用户去系统设置里打开以后，不用重开
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in if !granted, EKEventStore.authorizationStatus(for: .event) == .fullAccess { ask() } }
listen { d in if d["ask"] != nil { ask() } }
let state = EKEventStore.authorizationStatus(for: .event)
if state == .fullAccess { ask() } else { tell(["allowed": false, "asked": state != .notDetermined]) }
stay()
