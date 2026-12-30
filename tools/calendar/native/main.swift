import AppKit
import EventKit

let store = EKEventStore()
let ms = { (date: Date) in date.timeIntervalSince1970 * 1000 }
let date = { (value: Any?) in ((value as? NSNumber)?.doubleValue).map { Date(timeIntervalSince1970: $0 / 1000) } }

// MARK: 会议链接
let rooms = ["zoom\\.us/(?:j|my|w|s)/", "zoomgov\\.com/j/", "meet\\.google\\.com/[a-z]", "teams\\.(?:microsoft|live)\\.com/(?:l/meetup-join|meet)", "meeting\\.tencent\\.com/", "voovmeeting\\.com/", "vc\\.feishu\\.cn/j/", "vc\\.larksuite\\.com/j/", "meeting\\.dingtalk\\.com/", "[a-z0-9-]+\\.webex\\.com/", "facetime\\.apple\\.com/join", "whereby\\.com/", "meet\\.jit\\.si/", "gotomeet(?:ing)?\\.", "chime\\.aws/", "app\\.slack\\.com/huddle"]
let roomPattern = try! NSRegularExpression(pattern: "https?://(?:[a-z0-9-]+\\.)*(?:\(rooms.joined(separator: "|")))[^\\s<>\"'）)]*", options: .caseInsensitive)
func room(_ texts: [String?]) -> String? {
    for text in texts.compactMap({ $0 }) {
        if let m = roomPattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) { return (text as NSString).substring(with: m.range) }
    }
    return nil
}

// MARK: 农历和节气
let terms = ["春分", "清明", "谷雨", "立夏", "小满", "芒种", "夏至", "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至", "小寒", "大寒", "立春", "雨水", "惊蛰"]
let beijing: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Asia/Shanghai")!; return c }()
let lunar: Calendar = { var c = Calendar(identifier: .chinese); c.timeZone = TimeZone(identifier: "Asia/Shanghai")!; return c }()
/// 太阳的视黄经，度。误差约 0.01 度，合十几分钟。
func sun(_ at: Date) -> Double {
    let t = (at.timeIntervalSince1970 / 86400 + 2440587.5 + 69 / 86400.0 - 2451545) / 36525
    let rad = Double.pi / 180
    let m = (357.52911 + 35999.05029 * t - 0.0001537 * t * t) * rad
    let c = (1.914602 - 0.004817 * t) * sin(m) + (0.019993 - 0.000101 * t) * sin(2 * m) + 0.000289 * sin(3 * m)
    let long = 280.46646 + 36000.76983 * t + 0.0003032 * t * t + c - 0.00569 - 0.00478 * sin((125.04 - 1934.136 * t) * rad)
    return (long.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
}
func term(_ y: Int, _ m: Int, _ d: Int) -> String? {
    let from = beijing.date(from: DateComponents(year: y, month: m, day: d))!
    let (a, b) = (Int(sun(from) / 15), Int(sun(from.addingTimeInterval(86400)) / 15))
    return a == b ? nil : terms[b]
}
func moon(_ y: Int, _ m: Int, _ d: Int) -> (short: String, full: String) {
    let c = lunar.dateComponents([.year, .month, .day], from: beijing.date(from: DateComponents(year: y, month: m, day: d, hour: 12))!)
    let months = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"]
    let ones = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"]
    let month = (c.isLeapMonth == true ? "闰" : "") + months[c.month! - 1] + "月"
    let day = c.day! == 10 ? "初十" : c.day! == 20 ? "二十" : c.day! == 30 ? "三十" : ["初", "十", "廿"][c.day! / 10] + ones[c.day! % 10 - 1]
    let feasts = ["1-1": "春节", "1-15": "元宵", "5-5": "端午", "7-7": "七夕", "7-15": "中元", "8-15": "中秋", "9-9": "重阳", "12-8": "腊八"]
    let feast = c.isLeapMonth == true ? nil : feasts["\(c.month!)-\(c.day!)"]
    // 除夕是春节前一天，腊月有大有小
    let next = lunar.dateComponents([.month, .day], from: beijing.date(from: DateComponents(year: y, month: m, day: d + 1, hour: 12))!)
    let eve = next.month == 1 && next.day == 1 ? "除夕" : nil
    return (feast ?? eve ?? (c.day! == 1 ? month : day), month + day + ((feast ?? eve).map { " " + $0 } ?? ""))
}
func month(_ year: Int, _ month: Int, china: Bool) -> [[String: Any]] {
    let days = china ? holidays(year) : [:]
    let count = beijing.range(of: .day, in: .month, for: beijing.date(from: DateComponents(year: year, month: month))!)!.count
    return (1...count).map { d in
        guard china else { return ["day": d] }
        let (short, full) = moon(year, month, d)
        var one: [String: Any] = ["day": d, "moon": short, "full": full]
        if let t = term(year, month, d) { one["term"] = t }
        if let h = days[String(format: "%04d-%02d-%02d", year, month, d)] { one["off"] = h.off; one["holiday"] = h.name }
        return one
    }
}

// MARK: 多久一次
let workdays: [EKWeekday] = [.monday, .tuesday, .wednesday, .thursday, .friday]
/// 说得清的几种；别处定得更细的，一律是 other，不去动它。
func often(_ rules: [EKRecurrenceRule]?) -> String {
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
func rule(_ name: String, _ end: EKRecurrenceEnd?) -> EKRecurrenceRule? {
    let kinds: [String: EKRecurrenceFrequency] = ["day": .daily, "week": .weekly, "month": .monthly, "year": .yearly]
    if name == "workday" { return EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: workdays.map { EKRecurrenceDayOfWeek($0) }, daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: end) }
    return kinds[name].map { EKRecurrenceRule(recurrenceWith: $0, interval: 1, end: end) }
}
/// 以后都换到另一天：规则里写死的星期几、几号也要换，不然下一次又回到原来那天。
func follow(_ old: EKRecurrenceRule, _ from: Date, _ to: Date) throws -> EKRecurrenceRule {
    if Calendar.current.isDate(from, inSameDayAs: to) || [old.daysOfTheWeek?.count, old.daysOfTheMonth?.count, old.monthsOfTheYear?.count, old.daysOfTheYear?.count, old.weeksOfTheYear?.count].allSatisfy({ ($0 ?? 0) == 0 }) { return old }
    guard ["week", "month", "year"].contains(often([old])), let new = rule(often([old]), old.recurrenceEnd) else { throw Problem("它重复的日子定得比较细，换到另一天只能改这一次", "Its repeat pattern is too specific to move. Change only this one") }
    return new
}

func hex(_ color: CGColor?) -> String {
    guard let c = color.flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB) else { return "#888888" }
    return String(format: "#%02x%02x%02x", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
}
let longest = 2000
/// 单独改过的那一次，已经不跟着别的走了。
func repeats(_ e: EKEvent) -> Bool { e.hasRecurrenceRules && !e.isDetached }
func row(_ e: EKEvent) -> [String: Any] {
    var one: [String: Any] = ["id": e.eventIdentifier ?? "", "title": e.title ?? "", "start": ms(e.startDate), "end": ms(e.endDate), "allDay": e.isAllDay, "calendar": e.calendar?.title ?? "", "color": hex(e.calendar?.cgColor), "place": e.location ?? "", "writable": e.calendar?.allowsContentModifications ?? false, "repeats": repeats(e), "repeat": repeats(e) ? often(e.recurrenceRules) : "", "calendarId": e.calendar?.calendarIdentifier ?? "", "guests": e.attendees?.count ?? 0, "notes": String((e.notes ?? "").prefix(longest)), "cut": (e.notes ?? "").count > longest]
    if let link = room([e.url?.absoluteString, e.location, e.notes]) { one["link"] = link }
    return one
}
func events(_ from: Date, _ to: Date, _ hidden: Set<String>, _ store: EKEventStore = store) -> [EKEvent] {
    let calendars = store.calendars(for: .event).filter { !hidden.contains($0.calendarIdentifier) }
    guard !calendars.isEmpty else { return [] }
    return store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: calendars)).filter { e in e.status != .canceled && !(e.attendees ?? []).contains { $0.isCurrentUser && $0.participantStatus == .declined } }.sorted { $0.startDate < $1.startDate }
}

/// 重复的日程每一次编号都一样，按编号只能拿到第一次，所以还要看是哪天开始的。
func find(_ id: String?, _ start: Date?) throws -> EKEvent {
    let id = start.flatMap { reborn["\(id ?? "") \(ms($0))"] } ?? id
    let found = start.flatMap { start in store.events(matching: store.predicateForEvents(withStart: start.addingTimeInterval(-1), end: start.addingTimeInterval(86400), calendars: nil)).first { $0.eventIdentifier == id && abs($0.startDate.timeIntervalSince(start)) < 1 } }
    guard let found else { throw Problem("这个日程已经不在了", "That event is gone") }
    return found
}
/// 在“日历”里打开。重复的要写上是哪一次：有钟点的用格林尼治时间，全天的用本地日期。
func link(_ id: String, _ start: Date, repeats: Bool, allDay: Bool, zone: TimeZone = .current) -> URL? {
    let format = DateFormatter()
    (format.locale, format.dateFormat, format.timeZone) = (Locale(identifier: "en_US_POSIX"), "yyyyMMdd'T'HHmmss'Z'", allDay ? zone : TimeZone(secondsFromGMT: 0))
    return URL(string: "ical://ekevent/\(repeats ? format.string(from: start) + "/" : "")\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id)?method=show&options=more")
}

// MARK: 改和撤销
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
/// “重复十次”的，从这一次算起还剩几次。
func remaining(_ e: EKEvent) -> [EKRecurrenceRule]? {
    e.recurrenceRules?.compactMap { $0.copy() as? EKRecurrenceRule }.map { rule in
        guard let count = rule.recurrenceEnd?.occurrenceCount, count > 0 else { return rule }
        let left = store.events(matching: store.predicateForEvents(withStart: e.startDate, end: e.startDate.addingTimeInterval(years), calendars: [e.calendar])).filter { $0.eventIdentifier == e.eventIdentifier }.count
        rule.recurrenceEnd = EKRecurrenceEnd(occurrenceCount: max(1, left))
        return rule
    }
}
func change(_ e: EKEvent, _ set: [String: Any], rest: Bool) throws {
    if let title = set["title"] as? String { e.title = title }
    if let place = set["place"] as? String { e.location = place.isEmpty ? nil : place }
    if let notes = set["notes"] as? String { e.notes = notes.isEmpty ? nil : notes }
    if let id = set["calendar"] as? String, !id.isEmpty {
        guard let calendar = store.calendar(withIdentifier: id), calendar.allowsContentModifications else { throw Problem("那份日历改不了", "That calendar can’t be changed") }
        e.calendar = calendar
    }
    if let start = date(set["start"]), let end = date(set["end"]) {
        if rest, let old = e.startDate, let rules = e.recurrenceRules { e.recurrenceRules = try rules.map { try follow($0, old, start) } }
        (e.isAllDay, e.startDate, e.endDate) = (set["allDay"] as? Bool ?? e.isAllDay, start, end)
    }
    if let name = set["repeat"] as? String, name != "other" { e.recurrenceRules = rule(name, e.recurrenceRules?.first?.recurrenceEnd).map { [$0] } }
}
/// 没存上就恢复原样，不然这边会一直拿着改了一半的。
func save(_ e: EKEvent, _ span: EKSpan, _ edit: (EKEvent) throws -> Void) throws {
    do {
        try edit(e)
        try store.save(e, span: span, commit: true)
    } catch {
        if !e.isNew { e.rollback() }
        throw error
    }
}
/// 每做一件都记下怎么撤销，按工具给的编号找。
var backs: [Int: () throws -> Void] = [:]
/// 删了又撤销回来的，编号换了。更早的几步还认原来的编号。
var reborn: [String: String] = [:]
func create(_ one: [String: Any], _ n: Int) throws {
    let e = EKEvent(eventStore: store)
    e.calendar = store.defaultCalendarForNewEvents
    try save(e, .thisEvent) {
        try change($0, one, rest: false)
        guard $0.calendar != nil else { throw Problem("没有能写的日历", "No calendar can be written to") }
    }
    let (id, start) = (e.eventIdentifier, e.startDate)
    backs[n] = { try store.remove(find(id, start), span: .futureEvents, commit: true) }
}
func edit(_ id: String?, _ at: Date?, _ set: [String: Any], rest: Bool, _ n: Int) throws {
    let e = try find(id, at)
    let ruled = rest || set["repeat"] != nil
    let old = Shape(e, rules: ruled ? remaining(e) : nil)
    try save(e, ruled ? .futureEvents : .thisEvent) { try change($0, set, rest: rest) }
    let (now, start) = (e.eventIdentifier, e.startDate)
    backs[n] = { try save(find(now, start), ruled ? .futureEvents : .thisEvent) { old.put(on: $0, rules: ruled) } }
}
func remove(_ id: String?, _ at: Date?, rest: Bool, _ n: Int) throws {
    let e = try find(id, at)
    // 只删一次的，撤销时放回去的是单独一次
    let old = Shape(e, rules: rest ? remaining(e) : nil)
    try store.remove(e, span: rest ? .futureEvents : .thisEvent, commit: true)
    let (was, start) = (e.eventIdentifier ?? "", ms(e.startDate))
    backs[n] = {
        let new = EKEvent(eventStore: store)
        try save(new, .thisEvent) { old.put(on: $0, rules: true, whole: true) }
        reborn["\(was) \(start)"] = new.eventIdentifier
    }
}

// MARK: 搜
/// 系统一次最多查四年。
let years = 4 * 365.25 * 86400
/// 重复的只留一次：以后最近的，没有就是以前最近的。以后的从近到远，再是以前的从近到远。
func nearest(_ all: [(id: String, start: Date)], _ now: Date) -> [Int] {
    let order = all.indices.sorted { a, b in
        let (x, y) = (all[a].start, all[b].start)
        return (x >= now) == (y >= now) ? (x >= now ? x < y : x > y) : x >= now
    }
    var seen = Set<String>()
    return order.filter { seen.insert(all[$0].id).inserted }
}
let finder = DispatchQueue(label: "find")
/// 往前八年，往后四年。另开一个库，不挡着主线程。
let library = EKEventStore()
func seek(_ text: String, _ n: Int, _ hidden: Set<String>) {
    finder.async {
        let now = Date()
        let all = [-2.0, -1, 0].flatMap { events(now.addingTimeInterval($0 * years), now.addingTimeInterval(($0 + 1) * years), hidden, library) }.filter { e in [e.title, e.location, e.notes].contains { $0?.localizedStandardContains(text) ?? false } }
        tell(["found": nearest(all.map { ($0.eventIdentifier ?? "", $0.startDate) }, now).prefix(200).map { row(all[$0]) }, "for": n])
    }
}

/// 自检：日程只建在内存里，不存，不读用户的日历。
func rehearse() -> [String: Any] {
    let day = { (d: Int) in beijing.date(from: DateComponents(year: 2026, month: 12, day: d, hour: 9))! }
    let e = EKEvent(eventStore: store)
    (e.title, e.startDate, e.endDate, e.location) = ("站会", day(28), day(28).addingTimeInterval(1800), "二楼")
    e.recurrenceRules = [EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: [EKRecurrenceDayOfWeek(.monday)], daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: EKRecurrenceEnd(occurrenceCount: 10))]
    e.addAlarm(EKAlarm(relativeOffset: -300))
    let old = Shape(e, rules: e.recurrenceRules)
    try? change(e, ["title": "晨会", "place": "", "notes": "带电脑", "start": ms(day(29)), "end": ms(day(29).addingTimeInterval(3600))], rest: true)
    let moved = "\(e.title!)|\(e.location ?? "-")|\(e.notes ?? "-")|\(often(e.recurrenceRules))|\(e.recurrenceRules?.first?.daysOfTheWeek?.count ?? 0)|\(e.recurrenceRules?.first?.recurrenceEnd?.occurrenceCount ?? 0)"
    try? change(e, ["repeat": "workday"], rest: true)
    let working = often(e.recurrenceRules)
    let fixed = (try? change(e, ["start": ms(day(30)), "end": ms(day(30))], rest: true)) == nil
    try? change(e, ["repeat": ""], rest: true)
    let once = often(e.recurrenceRules)
    old.put(on: e, rules: true)
    let new = EKEvent(eventStore: store)
    old.put(on: new, rules: true, whole: true)
    let same = [e, new].map { "\($0.title!)|\($0.location ?? "-")|\($0.notes ?? "-")|\($0.startDate == day(28))|\(often($0.recurrenceRules))|\($0.alarms?.count ?? 0)" }
    let zone = TimeZone(secondsFromGMT: 8 * 3600)!
    return ["edit": [moved, working, fixed ? "拦下" : "没拦", once], "undo": same,
            "often": ["", "day", "workday", "week", "month", "year"].map { often(rule($0, nil).map { [$0] }) } + [often([EKRecurrenceRule(recurrenceWith: .weekly, interval: 2, end: nil)])],
            "link": [link("A", day(28), repeats: true, allDay: false), link("A", day(28).addingTimeInterval(-9 * 3600), repeats: true, allDay: true, zone: zone), link("A", day(28), repeats: false, allDay: false)].map { $0?.absoluteString ?? "-" },
            "nearest": nearest([("a", day(1)), ("a", day(20)), ("b", day(27)), ("a", day(29)), ("a", day(30)), ("c", day(28))], day(28)).map { "\($0)" }]
}
/// 自检：随包带的两年、下载来的坏文件不盖掉好的、好的才换。只碰临时文件夹。
func rehearseHolidays() -> [String] {
    let (now, then) = (holidays(2026), holidays(2027))
    let bad = [Data("[]".utf8), Data("{\"year\":2026,\"days\":[]}".utf8), Data("{\"year\":2025,\"days\":[{\"date\":\"2025-01-01\",\"isOffDay\":true}]}".utf8)].map { parse($0, 2026) == nil }
    let good = parse(Data("{\"year\":2026,\"days\":[{\"date\":\"2026-01-01\",\"isOffDay\":true,\"name\":\"元旦\"}]}".utf8), 2026)
    let mark = { (h: Holiday?) in h.map { ($0.off ? "休" : "班") + $0.name } ?? "-" }
    // 假装网上有一份新的：换上，并且只叫一次
    let web = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-holidays-\(getpid())"), saved = dataFolder.appendingPathComponent("holidays-2031.json")
    try? FileManager.default.createDirectory(at: web, withIntermediateDirectories: true)
    try? Data("{\"year\":2031,\"days\":[{\"date\":\"2031-01-01\",\"isOffDay\":true,\"name\":\"元旦\"}]}".utf8).write(to: web.appendingPathComponent("2031.json"))
    let told = DispatchSemaphore(value: 0)
    for _ in 0..<2 { refreshHolidays(2031, from: web.absoluteString) { told.signal() } }
    let fresh = told.wait(timeout: .now() + 5) == .success && told.wait(timeout: .now() + 0.3) == .timedOut && holidays(2031).count == 1
    for one in [web, saved] { try? FileManager.default.removeItem(at: one) }
    return ["\(now.count)", "\(then.count)", mark(now["2026-01-01"]), mark(then["2027-02-06"]), mark(then["2027-02-14"]), mark(then["2027-02-15"]), bad.allSatisfy { $0 } ? "坏的不要" : "坏的收了", mark(good?["2026-01-01"]), "\(holidays(2030).count)", fresh ? "换上了新的" : "没换"]
}
let word = CommandLine.arguments.dropFirst().first
if word == "check" {
    tell(["terms": [term(2026, 2, 4), term(2026, 4, 5), term(2026, 6, 21), term(2026, 12, 22), term(2027, 1, 5), term(2026, 2, 5)].map { $0 ?? "-" }, "moon": [moon(2026, 2, 17), moon(2026, 2, 16), moon(2025, 7, 25), moon(2026, 9, 25), moon(2026, 12, 25)].map(\.full),
          "room": [room(["https://meeting.tencent.com/dm/abc123 会议号"]), room(["加入 https://us02web.zoom.us/j/123?pwd=x)"]), room(["https://example.com"])].map { $0 ?? "-" }, "holidays": rehearseHolidays()].merging(rehearse()) { $1 })
    exit(0)
}
if word == "open", CommandLine.arguments.last == "reminders" { _ = try? run("/usr/bin/open", ["-b", "com.apple.reminders"]); tell(true); exit(0) }
if word == "open" { if let url = URL(string: CommandLine.arguments.last ?? ""), ["http", "https", "x-apple.systempreferences"].contains(url.scheme) { NSWorkspace.shared.open(url) }; tell(true); exit(0) }

// MARK: 一直开着
var (hidden, span, granted) = (Set<String>(), (Date(), Date()), false)
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
func push() {
    guard granted else { return }
    let all = store.calendars(for: .event).map { ["id": $0.calendarIdentifier, "title": $0.title, "account": $0.source?.title ?? "", "color": hex($0.cgColor), "writable": $0.allowsContentModifications, "default": $0.calendarIdentifier == store.defaultCalendarForNewEvents?.calendarIdentifier] as [String: Any] }
    tell(["calendars": all, "events": events(span.0, span.1, hidden).map(row), "soon": events(Date(), Date().addingTimeInterval(86400 * 7), hidden).prefix(60).map(row)])
}
func ask() {
    store.requestFullAccessToEvents { ok, _ in DispatchQueue.main.async { granted = ok; tell(["allowed": ok]); push() } }
}
NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in push() }
// 用户去系统设置里打开以后，不用重开就能看到
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in if !granted, EKEventStore.authorizationStatus(for: .event) == .fullAccess { ask() } }
// 过了半夜、睡醒了，"今天"就变了
NotificationCenter.default.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { _ in push() }
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in push() }
listen { d in
    if let ids = d["hidden"] as? [String] { hidden = Set(ids); push() }
    if d["ask"] != nil { ask() }
    if let from = date(d["from"]), let to = date(d["to"]) { span = (from, to); push() }
    if let id = d["month"] as? String, let y = d["y"] as? Int, let m = d["m"] as? Int {
        let china = d["china"] as? Bool ?? true
        let give = { tell(["month": id, "days": month(y, m, china: china), "first": Calendar.current.firstWeekday, "least": Calendar.current.minimumDaysInFirstWeek]) }
        // 先给手上有的，网上的变了再给一次
        DispatchQueue.global().async { give(); if china { refreshHolidays(y, changed: give) } }
    }
    if let e = d["call"] as? [String: Any] { Call.show(e) }
    if let text = d["find"] as? String { seek(text, d["for"] as? Int ?? 0, hidden) }
    if let n = d["n"] as? Int {
        do {
            let (id, at, rest) = (d["id"] as? String, date(d["at"]), d["rest"] as? Bool ?? false)
            switch d["do"] as? String {
            case "create": try create(d["set"] as? [String: Any] ?? [:], n)
            case "edit": try edit(id, at, d["set"] as? [String: Any] ?? [:], rest: rest, n)
            case "remove": try remove(id, at, rest: rest, n)
            case "undo":
                guard let of = d["of"] as? Int, let back = backs[of] else { throw Problem("这一步撤销不了了", "That can’t be undone any more") }
                try back()
                backs[of] = nil
            case "show":
                let e = try find(id, at)
                guard let url = link(e.calendarItemIdentifier, e.startDate, repeats: e.hasRecurrenceRules, allDay: e.isAllDay), NSWorkspace.shared.open(url) else { throw Problem("“日历”没有打开", "Calendar didn’t open") }
            default: break
            }
            // 只留最近二十步
            backs = backs.filter { $0.key > n - 40 }
            tell(["done": n])
            push()
        } catch { tell(["done": n, "failed": explain(error)]) }
    }
}
// 刚启动，也可能是意外退出以后重来的：以前记的撤销都没了
tell(["hello": true])
// 已经答应过就直接读；没问过的等用户打开日历再问
if EKEventStore.authorizationStatus(for: .event) == .fullAccess { ask() } else { tell(["allowed": false, "asked": EKEventStore.authorizationStatus(for: .event) != .notDetermined]) }
app.run()
