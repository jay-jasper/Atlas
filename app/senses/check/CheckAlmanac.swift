// 日历：日程只建在内存里，存到假的本子里，不碰也不读用户的日历。
import EventKit

private let beijing: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Asia/Shanghai")!; return c }()
private func day(_ d: Int, _ hour: Int = 9) -> Date { beijing.date(from: DateComponents(year: 2026, month: 12, day: d, hour: hour))! }

/// 有编号的日程：没存过的 `EKEvent` 编号是空的，自检里要自己给。编号挂在外面，不占它的地方，建好的才能换成这个类。
private var key = 0
private final class Fake: EKEvent {
    var name: String {
        get { objc_getAssociatedObject(self, &key) as? String ?? "" }
        set { objc_setAssociatedObject(self, &key, newValue, .OBJC_ASSOCIATION_RETAIN) }
    }
    override var eventIdentifier: String! { name }
    static func make(_ store: EKEventStore) -> Fake {
        let e = EKEvent(eventStore: store)
        object_setClass(e, Fake.self)
        return unsafeDowncast(e, to: Fake.self)
    }
}
/// 假的本子：记下每次怎么存、怎么删。重复的由自检自己摆成几次。
private final class Book {
    let store = EKEventStore()
    var all: [EKEvent] = []
    var did: [String] = []
    var refuse = false
    private var made = 0
    lazy var home: EKCalendar = { let c = EKCalendar(for: .event, eventStore: store); c.title = "工作"; return c }()
    lazy var shelf = Shelf(events: { [unowned self] from, to, _ in all.filter { $0.startDate < to && $0.endDate > from || $0.startDate >= from && $0.startDate < to } },
                           save: { [unowned self] e, span in
                               if refuse { throw NSError(domain: EKErrorDomain, code: EKError.calendarReadOnly.rawValue) }
                               did.append("存 \(e.title ?? "") \(span == .futureEvents ? "以后" : "这次")")
                               if !all.contains(where: { $0 === e }) { made += 1; (e as! Fake).name = "新\(made)"; all.append(e) }
                           },
                           remove: { [unowned self] e, span in
                               did.append("删 \(e.title ?? "") \(span == .futureEvents ? "以后" : "这次")")
                               all.removeAll { span == .futureEvents ? $0.eventIdentifier == e.eventIdentifier && $0.startDate >= e.startDate : $0 === e }
                           },
                           fresh: { [unowned self] in Fake.make(store) }, home: { [unowned self] in home }, calendar: { _ in nil })
    func put(_ name: String, _ title: String, _ start: Date, _ rules: [EKRecurrenceRule]? = nil) -> EKEvent {
        let e = Fake.make(store)
        (e.name, e.title, e.startDate, e.endDate, e.calendar) = (name, title, start, start.addingTimeInterval(1800), home)
        e.recurrenceRules = rules
        all.append(e)
        return e
    }
}
private func code(_ work: () throws -> Void) -> String { do { try work(); return "做成了" } catch { return codeOf(Almanac.told(error)) } }

func checkAlmanac() throws {
    expect("会议链接", [["https://meeting.tencent.com/dm/abc123 会议号"], ["加入 https://us02web.zoom.us/j/123?pwd=x)"], ["https://example.com"], [nil, "https://evil.com/zoom.us/j/1"]].map { meetingRoom($0) ?? "-" } == ["https://meeting.tencent.com/dm/abc123", "https://us02web.zoom.us/j/123?pwd=x", "-", "-"])
    expect("多久一次", ["", "day", "workday", "week", "month", "year"].map { Often.name(Often.rule($0, nil).map { [$0] }) } == ["", "day", "workday", "week", "month", "year"])
    expect("隔周的说不清", Often.name([EKRecurrenceRule(recurrenceWith: .weekly, interval: 2, end: nil)]) == "other")
    let zone = TimeZone(secondsFromGMT: 8 * 3600)!
    expect("打开哪一次", [Diary.link("A", day(28), repeats: true, allDay: false), Diary.link("A", day(28, 0), repeats: true, allDay: true, zone: zone), Diary.link("A", day(28), repeats: false, allDay: false)].map { $0?.absoluteString ?? "-" }
        == ["ical://ekevent/20261228T010000Z/A?method=show&options=more", "ical://ekevent/20261228T000000Z/A?method=show&options=more", "ical://ekevent/A?method=show&options=more"])
    expect("重复的只留最近一次", Diary.nearest([("a", day(1)), ("a", day(20)), ("b", day(27)), ("a", day(29)), ("a", day(30)), ("c", day(28))], day(28)) == [5, 3, 2])

    // 新建，撤销就没了；别的工具撤不了它的
    var book = Book()
    var diary = Diary(book.shelf)
    let made = try diary.create("a.b", ["title": "站会", "place": "二楼", "start": Almanac.ms(day(28)), "end": Almanac.ms(day(28, 10)), "allDay": false, "repeat": "week"])
    expect("新建", book.did == ["存 站会 这次"] && book.all.count == 1 && Often.name(book.all[0].recurrenceRules) == "week" && book.all[0].calendar === book.home && made["start"] as? Double == Almanac.ms(day(28)))
    let undo = made["undo"] as! String
    expect("别的工具撤不了", code { try diary.undo("c.d", undo) } == "gone:calendar.undo" && book.all.count == 1)
    try diary.undo("a.b", undo)
    expect("撤销新建", book.all.isEmpty && book.did.last == "删 站会 以后" && code { try diary.undo("a.b", undo) } == "gone:calendar.undo")

    // 只改这一次、以后都改，存的时候说得不一样；撤销照样
    book = Book()
    diary = Diary(book.shelf)
    let ten = EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, daysOfTheWeek: [EKRecurrenceDayOfWeek(.monday)], daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: EKRecurrenceEnd(occurrenceCount: 10))
    let one = book.put("站会", "站会", day(28), [ten])
    (one.location, one.notes) = ("二楼", nil)
    one.addAlarm(EKAlarm(relativeOffset: -300))
    let shape = { (e: EKEvent) in "\(e.title!)|\(e.location ?? "-")|\(e.notes ?? "-")|\(e.startDate == day(28))|\(Often.name(e.recurrenceRules))|\(e.alarms?.count ?? 0)" }
    let before = shape(one)
    let only = try diary.edit("a.b", "站会", day(28), ["title": "晨会", "place": "", "notes": "带电脑"], rest: false)
    expect("只改这一次", book.did.last == "存 晨会 这次" && one.location == nil && one.notes == "带电脑")
    try diary.undo("a.b", only["undo"] as! String)
    expect("撤销只改一次的", book.did.last == "存 站会 这次" && shape(one) == before)
    let all = try diary.edit("a.b", "站会", day(28), ["start": Almanac.ms(day(29)), "end": Almanac.ms(day(29, 10))], rest: true)
    expect("以后都换到另一天，星期几跟着换", book.did.last == "存 站会 以后" && one.startDate == day(29) && Often.name(one.recurrenceRules) == "week" && (one.recurrenceRules?.first?.daysOfTheWeek ?? []).isEmpty)
    try diary.undo("a.b", all["undo"] as! String)
    expect("撤销以后都改的，规则也回来", book.did.last == "存 站会 以后" && one.startDate == day(28) && one.recurrenceRules?.first?.daysOfTheWeek?.count == 1)
    let often = try diary.edit("a.b", "站会", day(28), ["repeat": "workday"], rest: false)
    expect("换多久一次总是连以后", book.did.last == "存 站会 以后" && Often.name(one.recurrenceRules) == "workday")
    expect("工作日的不能整个换天", code { _ = try diary.edit("a.b", "站会", day(28), ["start": Almanac.ms(day(30)), "end": Almanac.ms(day(30, 10))], rest: true) } == "failed:calendar.pattern")
    try diary.undo("a.b", often["undo"] as! String)
    expect("撤销换多久一次", Often.name(one.recurrenceRules) == "week")

    // 删：只删这次的，撤销放回去的是单独一次；以后都删的，剩几次照旧。编号换了，更早的几步还认得
    book = Book()
    diary = Diary(book.shelf)
    for n in 0..<3 { _ = book.put("站会", "站会", day(7 + 7 * n), [ten]) }
    let renamed = try diary.edit("a.b", "站会", day(14), ["title": "晨会"], rest: false)
    let gone = try diary.remove("a.b", "站会", day(14), rest: false)
    expect("只删这次", book.did.last == "删 晨会 这次" && book.all.count == 2)
    try diary.undo("a.b", gone["undo"] as! String)
    expect("放回去的是单独一次", book.all.count == 3 && book.all.last!.title == "晨会" && (book.all.last!.recurrenceRules ?? []).isEmpty && book.all.last!.eventIdentifier != "站会")
    try diary.undo("a.b", renamed["undo"] as! String)
    expect("更早的一步还能撤", book.all.last!.title == "站会" && book.did.last == "存 站会 这次")
    let rest = try diary.remove("a.b", "站会", day(7), rest: true)
    expect("以后都删", book.did.last == "删 站会 以后" && book.all.count == 1)
    try diary.undo("a.b", rest["undo"] as! String)
    expect("以后都删的放回去还重复，次数是剩下的", book.all.last!.recurrenceRules?.first?.recurrenceEnd?.occurrenceCount == 2)
    expect("不在了的、没写哪一次的", [code { _ = try diary.remove("a.b", "没有", day(7), rest: false) }, code { _ = try diary.edit("a.b", "站会", nil, [:], rest: false) }] == ["gone:calendar.event", "gone:calendar.event"])
    book.refuse = true
    expect("只读的日历说清楚", code { _ = try diary.create("a.b", ["title": "x", "start": Almanac.ms(day(1)), "end": Almanac.ms(day(2))]) } == "denied:calendar.locked")

    // 最多记二十步
    let backs = Backs()
    let ids = (0..<25).map { _ in backs.keep("a.b") {} }
    expect("只留最近二十步", ids.map { id in code { try backs.undo("a.b", id) } == "做成了" } == (0..<25).map { $0 >= 5 })

    // 提醒事项
    let due = [DateComponents(year: 2026, month: 1, day: 5, hour: 9, minute: 30), DateComponents(year: 2026, month: 12, day: 28), nil].map(Reminders.when)
    expect("到期的日子", due.map { $0.day ?? "-" } == ["2026-01-05", "2026-12-28", "-"] && due.map { $0.time ?? -1 } == [570, -1, -1])
    expect("日子写回去", [Reminders.due("2026-01-05", 570), Reminders.due("2026-12-28", nil)].map { "\(Reminders.when($0).day ?? "-") \(Reminders.when($0).time ?? -1)" } == ["2026-01-05 570", "2026-12-28 -1"] && Reminders.due("明天", nil) == nil && Reminders.due("2026-13-01", nil) == nil)
    let reminder = EKReminder(eventStore: book.store)
    try Reminders.change(reminder, ["title": "买牛奶", "notes": "两盒", "day": "2026-12-31", "time": 600])
    let old = Reminders.Shape(reminder)
    try Reminders.change(reminder, ["done": true, "day": "", "notes": ""])
    expect("打勾、去掉日子", reminder.isCompleted && reminder.dueDateComponents == nil && reminder.notes == nil)
    old.put(on: reminder)
    expect("还原", !reminder.isCompleted && Reminders.when(reminder.dueDateComponents).time == 600 && reminder.notes == "两盒")
}
