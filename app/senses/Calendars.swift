// 系统日历：看、搜、加、改、删，每一步都能撤销。
import AppKit
import EventKit

// MARK: 会议链接
private let rooms = ["zoom\\.us/(?:j|my|w|s)/", "zoomgov\\.com/j/", "meet\\.google\\.com/[a-z]", "teams\\.(?:microsoft|live)\\.com/(?:l/meetup-join|meet)", "meeting\\.tencent\\.com/", "voovmeeting\\.com/", "vc\\.feishu\\.cn/j/", "vc\\.larksuite\\.com/j/", "meeting\\.dingtalk\\.com/", "[a-z0-9-]+\\.webex\\.com/", "facetime\\.apple\\.com/join", "whereby\\.com/", "meet\\.jit\\.si/", "gotomeet(?:ing)?\\.", "chime\\.aws/", "app\\.slack\\.com/huddle"]
private let roomPattern = try! NSRegularExpression(pattern: "https?://(?:[a-z0-9-]+\\.)*(?:\(rooms.joined(separator: "|")))[^\\s<>\"'）)]*", options: .caseInsensitive)
func meetingRoom(_ texts: [String?]) -> String? {
    for text in texts.compactMap({ $0 }) {
        if let m = roomPattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) { return (text as NSString).substring(with: m.range) }
    }
    return nil
}

// MARK: 多久一次
enum Often {
    static let workdays: [EKWeekday] = [.monday, .tuesday, .wednesday, .thursday, .friday]
    /// 说得清的几种；别处定得更细的，一律是 other，不去动它。
    static func name(_ rules: [EKRecurrenceRule]?) -> String {
        guard let rules, let rule = rules.first else { return "" }
        let (week, month) = (rule.daysOfTheWeek ?? [], rule.daysOfTheMonth ?? [])
        guard rules.count == 1, rule.interval == 1, week.allSatisfy({ $0.weekNumber == 0 }), month.count <= 1, month.allSatisfy({ $0.intValue > 0 }), (rule.monthsOfTheYear ?? []).count <= 1, (rule.setPositions ?? []).isEmpty, (rule.daysOfTheYear ?? []).isEmpty, (rule.weeksOfTheYear ?? []).isEmpty else { return "other" }
        let working = Set(week.map(\.dayOfTheWeek)) == Set(workdays)
        switch rule.frequency {
        case .daily: return week.isEmpty ? "day" : working ? "workday" : "other"
        case .weekly: return week.count <= 1 ? "week" : working ? "workday" : "other"
        case .monthly: return week.isEmpty ? "month" : "other"
        case .yearly: return week.isEmpty ? "year" : "other"
        @unknown default: return "other"
        }
    }
    static func rule(_ name: String, _ end: EKRecurrenceEnd?) -> EKRecurrenceRule? {
        let kinds: [String: EKRecurrenceFrequency] = ["day": .daily, "week": .weekly, "month": .monthly, "year": .yearly]
        if name == "workday" { return EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: workdays.map { EKRecurrenceDayOfWeek($0) }, daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: end) }
        return kinds[name].map { EKRecurrenceRule(recurrenceWith: $0, interval: 1, end: end) }
    }
    /// 以后都换到另一天：规则里写死的星期几、几号也要换，不然下一次又回到原来那天。
    static func follow(_ old: EKRecurrenceRule, _ from: Date, _ to: Date) throws -> EKRecurrenceRule {
        if Calendar.current.isDate(from, inSameDayAs: to) || [old.daysOfTheWeek?.count, old.daysOfTheMonth?.count, old.monthsOfTheYear?.count, old.daysOfTheYear?.count, old.weeksOfTheYear?.count].allSatisfy({ ($0 ?? 0) == 0 }) { return old }
        guard ["week", "month", "year"].contains(name([old])), let new = rule(name([old]), old.recurrenceEnd) else { throw Trouble("failed:calendar.pattern") }
        return new
    }
}

/// 日程原来的样子，撤销时照它放回去。
struct Shape {
    let title: String?, place: String?, spot: EKStructuredLocation?, notes: String?, url: URL?, start: Date?, end: Date?, allDay: Bool, zone: TimeZone?, alarms: [EKAlarm]?, free: EKEventAvailability, calendar: EKCalendar?, rules: [EKRecurrenceRule]?
    init(_ e: EKEvent, rules: [EKRecurrenceRule]?) {
        (title, place, spot, notes, url) = (e.title, e.location, e.structuredLocation?.copy() as? EKStructuredLocation, e.notes, e.url)
        (start, end, allDay, zone, free, calendar) = (e.startDate, e.endDate, e.isAllDay, e.timeZone, e.availability, e.calendar)
        alarms = e.alarms?.compactMap { $0.copy() as? EKAlarm }
        self.rules = rules
    }
    /// `whole` 是删掉以后重新建一个，连提醒、网址一起放回去。
    func put(on e: EKEvent, rules changed: Bool, whole: Bool = false) {
        (e.title, e.notes, e.calendar, e.isAllDay, e.startDate, e.endDate) = (title, notes, calendar, allDay, start, end)
        if let spot { e.structuredLocation = spot } else { e.location = place }
        if changed { e.recurrenceRules = rules }
        guard whole else { return }
        (e.url, e.timeZone, e.alarms) = (url, zone, alarms)
        if free != .notSupported { e.availability = free }
    }
}

/// 存在哪。自检时换成假的，不碰用户的日历。
struct Shelf {
    var events: (_ from: Date, _ to: Date, _ calendars: [EKCalendar]?) -> [EKEvent]
    var save: (EKEvent, EKSpan) throws -> Void
    var remove: (EKEvent, EKSpan) throws -> Void
    var fresh: () -> EKEvent
    var home: () -> EKCalendar?
    var calendar: (String) -> EKCalendar?
    static func of(_ store: EKEventStore) -> Shelf {
        Shelf(events: { store.events(matching: store.predicateForEvents(withStart: $0, end: $1, calendars: $2)) }, save: { try store.save($0, span: $1, commit: true) }, remove: { try store.remove($0, span: $1, commit: true) },
              fresh: { EKEvent(eventStore: store) }, home: { store.defaultCalendarForNewEvents }, calendar: { store.calendar(withIdentifier: $0) })
    }
}

/// 改和撤销。只在 `Almanac` 那条线上用。
final class Diary {
    /// 系统一次最多查四年。
    static let years = 4 * 365.25 * 86400
    private static let longest = 2000
    private let shelf: Shelf
    private let backs = Backs()
    /// 删了又撤销回来的，编号换了。更早的几步还认原来的编号。
    private var reborn: [String: String] = [:]
    init(_ shelf: Shelf) { self.shelf = shelf }

    /// 单独改过的那一次，已经不跟着别的走了。
    private static func repeats(_ e: EKEvent) -> Bool { e.hasRecurrenceRules && !e.isDetached }
    static func row(_ e: EKEvent) -> [String: Any] {
        var one: [String: Any] = ["id": e.eventIdentifier ?? "", "title": e.title ?? "", "start": Almanac.ms(e.startDate), "end": Almanac.ms(e.endDate), "allDay": e.isAllDay, "calendar": e.calendar?.title ?? "", "color": Almanac.hex(e.calendar?.cgColor), "place": e.location ?? "", "writable": e.calendar?.allowsContentModifications ?? false, "repeats": repeats(e), "repeat": repeats(e) ? Often.name(e.recurrenceRules) : "", "calendarId": e.calendar?.calendarIdentifier ?? "", "guests": e.attendees?.count ?? 0, "notes": String((e.notes ?? "").prefix(longest)), "cut": (e.notes ?? "").count > longest]
        if let link = meetingRoom([e.url?.absoluteString, e.location, e.notes]) { one["link"] = link }
        return one
    }
    /// 取消了的、自己说了不去的不算。
    static func events(_ from: Date, _ to: Date, _ hidden: Set<String>, _ store: EKEventStore) -> [EKEvent] {
        let calendars = store.calendars(for: .event).filter { !hidden.contains($0.calendarIdentifier) }
        guard !calendars.isEmpty else { return [] }
        return store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: calendars)).filter { e in e.status != .canceled && !(e.attendees ?? []).contains { $0.isCurrentUser && $0.participantStatus == .declined } }.sorted { $0.startDate < $1.startDate }
    }

    /// 重复的日程每一次编号都一样，按编号只能拿到第一次，所以还要看是哪天开始的。
    func find(_ id: String?, _ start: Date?) throws -> EKEvent {
        let id = start.flatMap { reborn["\(id ?? "") \(Almanac.ms($0))"] } ?? id
        let found = start.flatMap { start in shelf.events(start.addingTimeInterval(-1), start.addingTimeInterval(86400), nil).first { $0.eventIdentifier == id && abs($0.startDate.timeIntervalSince(start)) < 1 } }
        guard let found else { throw Trouble("gone:calendar.event") }
        return found
    }
    /// 在“日历”里打开。重复的要写上是哪一次：有钟点的用格林尼治时间，全天的用本地日期。
    static func link(_ id: String, _ start: Date, repeats: Bool, allDay: Bool, zone: TimeZone = .current) -> URL? {
        let format = DateFormatter()
        (format.locale, format.dateFormat, format.timeZone) = (Locale(identifier: "en_US_POSIX"), "yyyyMMdd'T'HHmmss'Z'", allDay ? zone : TimeZone(secondsFromGMT: 0))
        return URL(string: "ical://ekevent/\(repeats ? format.string(from: start) + "/" : "")\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)?method=show&options=more")
    }

    /// “重复十次”的，从这一次算起还剩几次。
    private func remaining(_ e: EKEvent) -> [EKRecurrenceRule]? {
        e.recurrenceRules?.compactMap { $0.copy() as? EKRecurrenceRule }.map { rule in
            guard let count = rule.recurrenceEnd?.occurrenceCount, count > 0 else { return rule }
            let left = shelf.events(e.startDate, e.startDate.addingTimeInterval(Diary.years), e.calendar.map { [$0] }).filter { $0.eventIdentifier == e.eventIdentifier }.count
            rule.recurrenceEnd = EKRecurrenceEnd(occurrenceCount: max(1, left))
            return rule
        }
    }
    func change(_ e: EKEvent, _ set: [String: Any], rest: Bool) throws {
        if let title = set["title"] as? String { e.title = title }
        if let place = set["place"] as? String { e.location = place.isEmpty ? nil : place }
        if let notes = set["notes"] as? String { e.notes = notes.isEmpty ? nil : notes }
        if let id = set["calendar"] as? String, !id.isEmpty {
            guard let calendar = shelf.calendar(id), calendar.allowsContentModifications else { throw Trouble("denied:calendar.locked") }
            e.calendar = calendar
        }
        if let start = Almanac.date(set["start"]), let end = Almanac.date(set["end"]) {
            if rest, let old = e.startDate, let rules = e.recurrenceRules { e.recurrenceRules = try rules.map { try Often.follow($0, old, start) } }
            (e.isAllDay, e.startDate, e.endDate) = (set["allDay"] as? Bool ?? e.isAllDay, start, end)
        }
        if let name = set["repeat"] as? String, name != "other" { e.recurrenceRules = Often.rule(name, e.recurrenceRules?.first?.recurrenceEnd).map { [$0] } }
    }
    /// 没存上就恢复原样，不然这边会一直拿着改了一半的。
    private func save(_ e: EKEvent, _ span: EKSpan, _ edit: (EKEvent) throws -> Void) throws {
        do {
            try edit(e)
            try shelf.save(e, span)
        } catch {
            if !e.isNew { e.rollback() }
            throw error
        }
    }
    private func done(_ tool: String, _ e: EKEvent?, _ back: @escaping () throws -> Void) -> [String: Any] {
        var out: [String: Any] = ["undo": backs.keep(tool, back)]
        if let e { (out["id"], out["start"]) = (e.eventIdentifier ?? "", Almanac.ms(e.startDate)) }
        return out
    }

    func create(_ tool: String, _ one: [String: Any]) throws -> [String: Any] {
        let e = shelf.fresh()
        e.calendar = shelf.home()
        try save(e, .thisEvent) {
            try change($0, one, rest: false)
            guard $0.calendar != nil else { throw Trouble("failed:calendar.none") }
        }
        let (id, start) = (e.eventIdentifier, e.startDate)
        return done(tool, e) { [unowned self] in try shelf.remove(find(id, start), .futureEvents) }
    }
    func edit(_ tool: String, _ id: String?, _ at: Date?, _ set: [String: Any], rest: Bool) throws -> [String: Any] {
        let e = try find(id, at)
        let ruled = rest || set["repeat"] != nil
        let old = Shape(e, rules: ruled ? remaining(e) : nil)
        try save(e, ruled ? .futureEvents : .thisEvent) { try change($0, set, rest: rest) }
        let (now, start) = (e.eventIdentifier, e.startDate)
        return done(tool, e) { [unowned self] in try save(find(now, start), ruled ? .futureEvents : .thisEvent) { old.put(on: $0, rules: ruled) } }
    }
    func remove(_ tool: String, _ id: String?, _ at: Date?, rest: Bool) throws -> [String: Any] {
        let e = try find(id, at)
        // 只删一次的，撤销时放回去的是单独一次
        let old = Shape(e, rules: rest ? remaining(e) : nil)
        let (was, start) = (e.eventIdentifier ?? "", Almanac.ms(e.startDate))
        try shelf.remove(e, rest ? .futureEvents : .thisEvent)
        return done(tool, nil) { [unowned self] in
            let new = shelf.fresh()
            try save(new, .thisEvent) { old.put(on: $0, rules: true, whole: true) }
            reborn["\(was) \(start)"] = new.eventIdentifier
        }
    }
    func undo(_ tool: String, _ id: String) throws { try backs.undo(tool, id) }

    /// 重复的只留一次：以后最近的，没有就是以前最近的。以后的从近到远，再是以前的从近到远。
    static func nearest(_ all: [(id: String, start: Date)], _ now: Date) -> [Int] {
        let order = all.indices.sorted { a, b in
            let (x, y) = (all[a].start, all[b].start)
            return (x >= now) == (y >= now) ? (x >= now ? x < y : x > y) : x >= now
        }
        var seen = Set<String>()
        return order.filter { seen.insert(all[$0].id).inserted }
    }
}

enum Calendars {
    private static let diary = Diary(.of(Almanac.store))
    /// 搜要翻很多年，另开一个库、另走一条线，不挡着别的。
    private static let library = EKEventStore()
    private static let finder = DispatchQueue(label: "find")
    private static func hidden(_ job: Job) -> Set<String> { Set(job.data["hidden"] as? [String] ?? []) }
    private static func one(_ job: Job) -> (id: String?, start: Date?) { (job.data["id"] as? String, Almanac.date(job.data["start"])) }

    static func between(_ job: Job) throws -> Any {
        guard let from = Almanac.date(job.data["from"]), let to = Almanac.date(job.data["to"]), to > from else { throw Trouble("failed:calendar.dates") }
        guard to.timeIntervalSince(from) <= Diary.years else { throw Trouble("limit:calendar") }
        let most = (job.data["limit"] as? Int).map { max(0, $0) } ?? .max
        return try Almanac.on(.event) { Diary.events(from, to, hidden(job), Almanac.store).prefix(most).map(Diary.row) }
    }
    /// 往前八年，往后四年。
    static func search(_ job: Job) throws -> Any {
        let text = try job.text("text")
        guard Almanac.allowed(.event) else { throw Trouble("system:calendar") }
        return try finder.sync {
            let now = Date()
            let all = try [-2.0, -1, 0].flatMap { n -> [EKEvent] in
                if job.stopped { throw Trouble("failed:stopped") }
                return Diary.events(now.addingTimeInterval(n * Diary.years), now.addingTimeInterval((n + 1) * Diary.years), hidden(job), library)
            }.filter { e in [e.title, e.location, e.notes].contains { $0?.localizedStandardContains(text) ?? false } }
            return Diary.nearest(all.map { ($0.eventIdentifier ?? "", $0.startDate) }, now).prefix(200).map { Diary.row(all[$0]) }
        }
    }
    static func save(_ job: Job) throws -> Any {
        let (set, rest) = (job.data["set"] as? [String: Any] ?? [:], job.data["rest"] as? Bool ?? false)
        return try Almanac.on(.event) { one(job).id == nil ? try diary.create(job.tool, set) : try diary.edit(job.tool, one(job).id, one(job).start, set, rest: rest) }
    }
    static func remove(_ job: Job) throws -> Any {
        try Almanac.on(.event) { try diary.remove(job.tool, one(job).id, one(job).start, rest: job.data["rest"] as? Bool ?? false) }
    }
    static func undo(_ job: Job) throws -> Any? {
        let id = try job.text("undo")
        try Almanac.on(.event) { try diary.undo(job.tool, id) }
        return nil
    }
    static func show(_ job: Job) throws -> Any? {
        let url = try Almanac.on(.event) { () -> URL? in
            let e = try diary.find(one(job).id, one(job).start)
            return Diary.link(e.calendarItemIdentifier, e.startDate, repeats: e.hasRecurrenceRules, allDay: e.isAllDay)
        }
        guard let url, NSWorkspace.shared.open(url) else { throw Trouble("failed:calendar.app") }
        return nil
    }
    /// 进它的会。网址从日程里现认，工具给不了别的，所以不用另外要打开网址的权限。
    static func join(_ job: Job) throws -> Any? {
        let link = try Almanac.on(.event) { () -> String? in
            let e = try diary.find(one(job).id, one(job).start)
            return meetingRoom([e.url?.absoluteString, e.location, e.notes])
        }
        guard let url = link.flatMap(URL.init(string:)) else { throw Trouble("gone:calendar.link") }
        guard NSWorkspace.shared.open(url) else { throw Trouble("failed:link") }
        return nil
    }
}
