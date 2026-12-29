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
/// 国务院的放假安排，有人整理成公开的表。一年一份，七天看一次有没有变。
func holidays(_ year: Int) -> [String: [String: Any]] {
    let file = dataFolder.appendingPathComponent("holidays-\(year).json")
    let age = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date
    if age.map({ Date().timeIntervalSince($0) > 7 * 86400 }) ?? true, let url = URL(string: "https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/\(year).json") {
        let wait = DispatchSemaphore(value: 0)
        var request = URLRequest(url: url)
        request.timeoutInterval = 6
        URLSession.shared.dataTask(with: request) { data, answer, _ in
            if (answer as? HTTPURLResponse)?.statusCode == 200, let data, (try? JSONSerialization.jsonObject(with: data)) != nil { try? data.write(to: file) }
            wait.signal()
        }.resume()
        wait.wait()
    }
    let all = (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["days"] as? [[String: Any]] ?? []
    return Dictionary(all.compactMap { d in (d["date"] as? String).map { ($0, d) } }, uniquingKeysWith: { $1 })
}
func month(_ year: Int, _ month: Int, china: Bool) -> [[String: Any]] {
    let days = china ? holidays(year) : [:]
    let count = beijing.range(of: .day, in: .month, for: beijing.date(from: DateComponents(year: year, month: month))!)!.count
    return (1...count).map { d in
        guard china else { return ["day": d] }
        let (short, full) = moon(year, month, d)
        var one: [String: Any] = ["day": d, "moon": short, "full": full]
        if let t = term(year, month, d) { one["term"] = t }
        if let h = days[String(format: "%04d-%02d-%02d", year, month, d)] { one["off"] = h["isOffDay"] as? Bool ?? false; one["holiday"] = h["name"] as? String ?? "" }
        return one
    }
}

// MARK: 一句话新建
/// 认出来的时间，和去掉时间以后剩下的标题。
func read(_ text: String) -> [String: Any]? {
    guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.date.rawValue), let m = detector.matches(in: text, range: NSRange(text.startIndex..., in: text)).first, let start = m.date else { return nil }
    let whole = text as NSString
    let said = whole.substring(with: m.range)
    // 只说了哪天，没说几点，就是全天
    let clock = said.range(of: "\\d\\s*[:：点點时時]|\\d\\s*(?:am|pm)\\b|[一二两三四五六七八九十]\\s*[点點]|noon|midnight|\\d-\\d+\\s*(?:am|pm)|中午", options: [.regularExpression, .caseInsensitive]) != nil
    var (rest, length) = (whole.replacingCharacters(in: m.range, with: " "), m.duration)
    if length == 0, let r = rest.range(of: "(\\d+(?:\\.\\d+)?|半|一|两)\\s*(?:个)?\\s*(半)?\\s*(小时|分钟|hours?|hrs?|h|minutes?|mins?|m)(?![a-z])", options: [.regularExpression, .caseInsensitive]) {
        let part = String(rest[r]).lowercased()
        let number = part.range(of: "[\\d.]+", options: .regularExpression).flatMap { Double(part[$0]) } ?? (part.hasPrefix("半") ? 0.5 : part.hasPrefix("两") ? 2 : 1)
        let hours = part.contains("时") || part.contains("h")
        length = (number + (part.contains("半") && !part.hasPrefix("半") ? 0.5 : 0)) * (hours ? 3600 : 60)
        rest.replaceSubrange(r, with: " ")
    }
    var title = rest.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: CharacterSet(charactersIn: " ,，。、;；-"))
    title = title.replacingOccurrences(of: "\\s+(?:at|on|from|in)$", with: "", options: [.regularExpression, .caseInsensitive])
    let day = Calendar.current.startOfDay(for: start)
    let from = clock ? start : day
    return ["title": title, "said": said, "start": ms(from), "end": ms(clock ? start.addingTimeInterval(length > 0 ? length : 3600) : day), "allDay": !clock]
}
func hex(_ color: CGColor?) -> String {
    guard let c = color.flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB) else { return "#888888" }
    return String(format: "#%02x%02x%02x", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
}
func row(_ e: EKEvent) -> [String: Any] {
    var one: [String: Any] = ["id": e.eventIdentifier ?? "", "title": e.title ?? "", "start": ms(e.startDate), "end": ms(e.endDate), "allDay": e.isAllDay, "calendar": e.calendar?.title ?? "", "color": hex(e.calendar?.cgColor), "place": e.location ?? "", "writable": e.calendar?.allowsContentModifications ?? false, "repeats": e.hasRecurrenceRules, "notes": String((e.notes ?? "").prefix(2000))]
    if let link = room([e.url?.absoluteString, e.location, e.notes]) { one["link"] = link }
    return one
}
func events(_ from: Date, _ to: Date, _ hidden: Set<String>) -> [EKEvent] {
    let calendars = store.calendars(for: .event).filter { !hidden.contains($0.calendarIdentifier) }
    guard !calendars.isEmpty else { return [] }
    return store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: calendars)).filter { e in e.status != .canceled && !(e.attendees ?? []).contains { $0.isCurrentUser && $0.participantStatus == .declined } }.sorted { $0.startDate < $1.startDate }
}

/// 重复的日程每一次编号都一样，按编号只能拿到第一次，所以还要看是哪天开始的。
func find(_ id: Any?, _ at: Any?) -> EKEvent? {
    guard let id = id as? String else { return nil }
    guard let start = date(at) else { return store.event(withIdentifier: id) }
    return store.events(matching: store.predicateForEvents(withStart: start.addingTimeInterval(-1), end: start.addingTimeInterval(86400), calendars: nil)).first { $0.eventIdentifier == id && abs($0.startDate.timeIntervalSince(start)) < 1 }
}

let word = CommandLine.arguments.dropFirst().first
if word == "check" {
    tell(["terms": [term(2026, 2, 4), term(2026, 4, 5), term(2026, 6, 21), term(2026, 12, 22), term(2027, 1, 5), term(2026, 2, 5)].map { $0 ?? "-" }, "moon": [moon(2026, 2, 17), moon(2026, 2, 16), moon(2025, 7, 25), moon(2026, 9, 25), moon(2026, 12, 25)].map(\.full),
          "read": ["明天下午3点开会 半小时", "1月5日 14:00-15:30 复盘", "lunch with Sam tomorrow at 1pm", "周五交报告", "评审 下周三 10:30 1.5小时", "没有时间"].map { read($0).map { "\($0["title"]!)|\($0["said"]!)|\(Int(($0["end"] as! Double) - ($0["start"] as! Double)) / 60000)|\($0["allDay"]!)" } ?? "-" },
          "room": [room(["https://meeting.tencent.com/dm/abc123 会议号"]), room(["加入 https://us02web.zoom.us/j/123?pwd=x)"]), room(["https://example.com"])].map { $0 ?? "-" }, "holidays": holidays(2026).count])
    exit(0)
}
if word == "read" { tell(read(String(decoding: given(), as: UTF8.self)) as Any? ?? NSNull()); exit(0) }
if word == "open" { if let url = URL(string: CommandLine.arguments.last ?? ""), ["http", "https", "x-apple.systempreferences"].contains(url.scheme) { NSWorkspace.shared.open(url) }; tell(true); exit(0) }

// MARK: 一直开着
var (hidden, span, bar, granted) = (Set<String>(), (Date(), Date()), true, false)
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
var item: NSStatusItem?
var next: EKEvent?
final class Press: NSObject {
    @objc func go() { tell(["press": true]) }
}
let press = Press()
/// 下一场：已经开始不到十分钟的也算，刚迟到还来得及进。
func upcoming() -> EKEvent? { events(Date().addingTimeInterval(-600), Date().addingTimeInterval(86400), hidden).first { !$0.isAllDay && $0.startDate > Date().addingTimeInterval(-600) } }
func tick() {
    guard granted else { return }
    next = upcoming()
    // 一小时以内才占菜单栏的位置
    if bar, let next, next.startDate.timeIntervalSinceNow < 3600 {
        let minutes = Int((next.startDate.timeIntervalSinceNow / 60).rounded(.up))
        if item == nil { item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength); item?.button?.target = press; item?.button?.action = #selector(Press.go) }
        let title = String((next.title ?? "").prefix(16))
        item?.button?.title = minutes > 0 ? say("\(title) \(minutes) 分钟后", "\(title) in \(minutes) min") : say("\(title) 开始了", "\(title) started")
        item?.button?.toolTip = next.title
    } else if let old = item { NSStatusBar.system.removeStatusItem(old); item = nil }
}
func push() {
    guard granted else { return }
    let all = store.calendars(for: .event).map { ["id": $0.calendarIdentifier, "title": $0.title, "account": $0.source?.title ?? "", "color": hex($0.cgColor), "writable": $0.allowsContentModifications, "default": $0.calendarIdentifier == store.defaultCalendarForNewEvents?.calendarIdentifier] as [String: Any] }
    tell(["calendars": all, "events": events(span.0, span.1, hidden).map(row), "soon": events(Date(), Date().addingTimeInterval(86400 * 7), hidden).prefix(20).map(row)])
    tick()
}
func ask() {
    store.requestFullAccessToEvents { ok, _ in DispatchQueue.main.async { granted = ok; tell(["allowed": ok]); push() } }
}
NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in push() }
Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { _ in tick() }
// 过了半夜、睡醒了，"今天"就变了
NotificationCenter.default.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { _ in push() }
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in push() }
listen { d in
    if let ids = d["hidden"] as? [String] { hidden = Set(ids); push() }
    if let on = d["bar"] as? Bool { bar = on; tick() }
    if d["ask"] != nil { ask() }
    if let from = date(d["from"]), let to = date(d["to"]) { span = (from, to); push() }
    if let id = d["month"] as? String, let y = d["y"] as? Int, let m = d["m"] as? Int {
        let china = d["china"] as? Bool ?? true
        // 先给算得出的，放假安排可能要等网络
        DispatchQueue.global().async { let days = month(y, m, china: china); tell(["month": id, "days": days, "first": Calendar.current.firstWeekday]) }
    }
    if let one = d["create"] as? [String: Any], let start = date(one["start"]), let end = date(one["end"]) {
        let event = EKEvent(eventStore: store)
        (event.title, event.startDate, event.endDate, event.isAllDay) = (one["title"] as? String, start, end, one["allDay"] as? Bool ?? false)
        event.calendar = (one["calendar"] as? String).flatMap(store.calendar(withIdentifier:)) ?? store.defaultCalendarForNewEvents
        do {
            guard event.calendar != nil else { throw Problem("没有能写的日历", "No calendar can be written to") }
            try store.save(event, span: .thisEvent, commit: true)
            tell(["made": event.eventIdentifier ?? "", "in": event.calendar.title])
        } catch { tell(["failed": explain(error)]) }
    }
    if let e = d["call"] as? [String: Any] { Call.show(e) }
    if let id = d["remove"] {
        do {
            guard let event = find(id, d["at"]) else { throw Problem("这个日程已经不在了", "That event is gone") }
            try store.remove(event, span: .thisEvent, commit: true)
        } catch { tell(["failed": explain(error)]) }
    }
    // 改时间，重复的只改这一次
    if let id = d["move"], let start = date(d["start"]), let end = date(d["end"]) {
        do {
            guard let event = find(id, d["at"]) else { throw Problem("这个日程已经不在了", "That event is gone") }
            (event.isAllDay, event.startDate, event.endDate) = (d["allDay"] as? Bool ?? event.isAllDay, start, end)
            try store.save(event, span: .thisEvent, commit: true)
        } catch { tell(["failed": explain(error)]) }
    }
    if let id = d["show"] as? String, let event = store.event(withIdentifier: id) {
        _ = NSWorkspace.shared.open(URL(string: "ical://ekevent/\(event.calendarItemIdentifier)?method=show&options=more")!)
    }
}
// 已经答应过就直接读；没问过的等用户打开日历再问
if EKEventStore.authorizationStatus(for: .event) == .fullAccess { ask() } else { tell(["allowed": false, "asked": EKEventStore.authorizationStatus(for: .event) != .notDetermined]) }
app.run()
