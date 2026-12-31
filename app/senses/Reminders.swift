// 系统“提醒事项”：列出来、打勾、加、改、删，每一步都能撤销。
import EventKit

enum Reminders {
    private static let longest = 2000
    private static let backs = Backs()
    /// 删了又撤销回来的，编号换了。
    private static var reborn: [String: String] = [:]

    /// 哪天、当天第几分钟；没定的不写。
    static func when(_ c: DateComponents?) -> (day: String?, time: Int?) {
        guard let c, let y = c.year, let m = c.month, let d = c.day else { return (nil, nil) }
        return (String(format: "%04d-%02d-%02d", y, m, d), c.hour.map { $0 * 60 + (c.minute ?? 0) })
    }
    /// 反过来。没写几点的就是一整天的。
    static func due(_ day: String, _ time: Int?) -> DateComponents? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3, (1...12).contains(parts[1]), (1...31).contains(parts[2]) else { return nil }
        var c = DateComponents(calendar: Calendar(identifier: .gregorian), year: parts[0], month: parts[1], day: parts[2])
        if let time { (c.hour, c.minute, c.timeZone) = (time / 60, time % 60, .current) }
        return c
    }
    static func row(_ r: EKReminder) -> [String: Any] {
        let (day, time) = when(r.dueDateComponents)
        var one: [String: Any] = ["id": r.calendarItemIdentifier, "title": r.title ?? "", "list": r.calendar?.title ?? "", "listId": r.calendar?.calendarIdentifier ?? "", "color": Almanac.hex(r.calendar?.cgColor), "notes": String((r.notes ?? "").prefix(longest)), "made": (r.creationDate?.timeIntervalSince1970 ?? 0) * 1000]
        one["day"] = day
        one["time"] = time
        return one
    }
    /// 没做完的。写了 `from`、`to` 只要那一段里到期的。
    static func left(_ job: Job) throws -> Any {
        let (from, to) = (Almanac.date(job.data["from"]), Almanac.date(job.data["to"]))
        return try Almanac.on(.reminder) {
            let (answered, store) = (DispatchSemaphore(value: 0), Almanac.store)
            var rows: [[String: Any]] = []
            store.fetchReminders(matching: store.predicateForIncompleteReminders(withDueDateStarting: from, ending: to, calendars: nil)) { found in
                rows = (found ?? []).map(row)
                answered.signal()
            }
            answered.wait()
            return rows
        }
    }
    private static func find(_ id: String) throws -> EKReminder {
        guard let one = Almanac.store.calendarItem(withIdentifier: reborn[id] ?? id) as? EKReminder else { throw Trouble("gone:reminders.item") }
        return one
    }
    static func change(_ r: EKReminder, _ set: [String: Any]) throws {
        if let title = set["title"] as? String { r.title = title }
        if let notes = set["notes"] as? String { r.notes = notes.isEmpty ? nil : notes }
        if let id = set["list"] as? String, !id.isEmpty {
            guard let list = Almanac.store.calendar(withIdentifier: id), list.allowsContentModifications else { throw Trouble("denied:calendar.locked") }
            r.calendar = list
        }
        if let day = set["day"] as? String {
            let new = day.isEmpty ? nil : due(day, set["time"] as? Int)
            guard day.isEmpty || new != nil else { throw Trouble("failed:calendar.dates") }
            r.dueDateComponents = new
        }
        if let done = set["done"] as? Bool { r.isCompleted = done }
    }
    /// 原来的样子。
    struct Shape {
        let title: String?, notes: String?, url: URL?, due: DateComponents?, start: DateComponents?, finished: Date?, list: EKCalendar?, alarms: [EKAlarm]?, rules: [EKRecurrenceRule]?, priority: Int
        init(_ r: EKReminder) {
            (title, notes, url, due, start, finished, list, priority) = (r.title, r.notes, r.url, r.dueDateComponents, r.startDateComponents, r.completionDate, r.calendar, r.priority)
            alarms = r.alarms?.compactMap { $0.copy() as? EKAlarm }
            rules = r.recurrenceRules?.compactMap { $0.copy() as? EKRecurrenceRule }
        }
        func put(on r: EKReminder) {
            (r.title, r.notes, r.url, r.dueDateComponents, r.startDateComponents, r.calendar, r.priority) = (title, notes, url, due, start, list, priority)
            (r.alarms, r.recurrenceRules, r.completionDate) = (alarms, rules, finished)
        }
    }
    private static func store(_ r: EKReminder, _ edit: (EKReminder) throws -> Void) throws {
        do {
            try edit(r)
            try Almanac.store.save(r, commit: true)
        } catch {
            if !r.isNew { r.rollback() }
            throw error
        }
    }
    static func save(_ job: Job) throws -> Any {
        let set = job.data["set"] as? [String: Any] ?? [:]
        return try Almanac.on(.reminder) {
            if let id = job.data["id"] as? String {
                let one = try find(id)
                let old = Shape(one)
                try store(one) { try change($0, set) }
                return ["id": one.calendarItemIdentifier, "undo": backs.keep(job.tool) { try store(find(id), old.put) }]
            }
            let one = EKReminder(eventStore: Almanac.store)
            one.calendar = Almanac.store.defaultCalendarForNewReminders()
            try store(one) {
                try change($0, set)
                guard $0.calendar != nil else { throw Trouble("failed:calendar.none") }
            }
            let id = one.calendarItemIdentifier
            return ["id": id, "undo": backs.keep(job.tool) { try Almanac.store.remove(find(id), commit: true) }]
        }
    }
    static func remove(_ job: Job) throws -> Any {
        let id = try job.text("id")
        return try Almanac.on(.reminder) {
            let one = try find(id)
            let old = Shape(one)
            try Almanac.store.remove(one, commit: true)
            return ["undo": backs.keep(job.tool) {
                let new = EKReminder(eventStore: Almanac.store)
                try store(new, old.put)
                reborn[id] = new.calendarItemIdentifier
            }]
        }
    }
    static func undo(_ job: Job) throws -> Any? {
        let id = try job.text("undo")
        try Almanac.on(.reminder) { try backs.undo(job.tool, id) }
        return nil
    }
}
