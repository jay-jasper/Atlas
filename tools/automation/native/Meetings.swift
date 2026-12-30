import AppKit
import EventKit

/// 日历里的一场，只留判断要用的。
struct Meeting { let title: String, start: Date, end: Date, guests: Bool }
/// 这条规则看不看这一场，看的话该在什么时候跑。
func moment(_ when: [String: Any], _ one: Meeting) -> Date? {
    guard when["guests"] as? Bool != true || one.guests, matches(one.title, when["match"] as? String ?? "") else { return nil }
    switch when["moment"] as? String {
    case "end": return one.end
    case "start": return one.start
    default: return one.start.addingTimeInterval(-60 * Double(when["minutes"] as? Int ?? 5))
    }
}
/// 从上次看到现在，轮到了哪几场。每次都照日历现在的样子算，所以改期、取消不用另外处理。
/// 同一场常常在两份日历里都有，只算一次。
func due(_ when: [String: Any], _ all: [Meeting], after last: Date, now: Date) -> [Meeting] {
    var seen = Set<String>()
    return all.filter { one in
        guard let at = moment(when, one), at > last, at <= now else { return false }
        return seen.insert("\(at.timeIntervalSince1970) \(one.title)").inserted
    }
}
/// 上次看是什么时候。中间睡过、停过太久、钟往回拨过，错过的就不补。
struct Pace {
    private var last: (now: Date, awake: Double, whole: Double)?
    /// `awake` 是开机以来醒着的秒数，`whole` 连睡着的也算。返回该从什么时候接着看，空的是这次不看。
    mutating func step(_ now: Date, awake: Double, whole: Double) -> Date? {
        defer { last = (now, awake, whole) }
        guard let last, now > last.now, now.timeIntervalSince(last.now) < 90, (whole - last.whole) - (awake - last.awake) < 1 else { return nil }
        return last.now
    }
}

/// 有日历规则时才建，没有就从不碰日历。
final class Meetings {
    private let store = EKEventStore()
    private var (all, read, pace, granted, timer, watching): ([Meeting], Date, Pace, Bool?, Timer?, NSObjectProtocol?) = ([], .distantPast, Pace(), nil, nil, nil)
    private let look: (Date, Date) -> Void
    /// `look` 是从什么时候看到什么时候。
    init(_ look: @escaping (Date, Date) -> Void) {
        self.look = look
        watching = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { [weak self] _ in self?.reload() }
        timer = .scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.tick() }
        check()
    }
    func stop() {
        timer?.invalidate()
        watching.map(NotificationCenter.default.removeObserver)
    }
    /// 用户刚存好、刚打开一条日历规则时才来问。
    func ask() {
        guard EKEventStore.authorizationStatus(for: .event) == .notDetermined else { return check() }
        store.requestFullAccessToEvents { _, _ in DispatchQueue.main.async { self.check() } }
    }
    private func check() {
        let now = EKEventStore.authorizationStatus(for: .event) == .fullAccess
        guard now != granted else { return }
        granted = now
        tell(["calendar": now])
        if now { store.reset(); reload() } else { all = [] }
    }
    private func reload() {
        guard granted == true else { return }
        read = Date()
        // 已经开始的也要，等它结束
        let found = store.events(matching: store.predicateForEvents(withStart: read.addingTimeInterval(-120), end: read.addingTimeInterval(86400), calendars: nil))
        all = found.filter { e in !e.isAllDay && e.status != .canceled && !(e.attendees ?? []).contains { $0.isCurrentUser && $0.participantStatus == .declined } }.map { Meeting(title: $0.title ?? "", start: $0.startDate, end: $0.endDate, guests: !($0.attendees ?? []).isEmpty) }
    }
    private func tick() {
        check()
        let now = Date()
        let seconds = { (clock: clockid_t) in Double(clock_gettime_nsec_np(clock)) / 1e9 }
        guard let last = pace.step(now, awake: seconds(CLOCK_UPTIME_RAW), whole: seconds(CLOCK_MONOTONIC_RAW)), granted == true else { return }
        if now.timeIntervalSince(read) > 300 { reload() }
        look(last, now)
    }
    func due(_ when: [String: Any], _ last: Date, _ now: Date) -> [Meeting] {
        guard !Tool.due(when, all, after: last, now: now).isEmpty else { return [] }
        // 轮到了再读一遍：日历刚改过，通知可能还在路上
        reload()
        return Tool.due(when, all, after: last, now: now)
    }
}

/// 自检：都是编的，不建 `EKEventStore`，不碰用户的日历。
func rehearseMeetings() -> [String: Bool] {
    let zero = Date(timeIntervalSince1970: 1_800_000_000)
    let at = { (minutes: Double) in zero.addingTimeInterval(minutes * 60) }
    let one = Meeting(title: "产品例会", start: at(30), end: at(60), guests: true), own = Meeting(title: "健身", start: at(30), end: at(90), guests: false)
    let hits = { (when: [String: Any], all: [Meeting], minutes: Double) in due(when, all, after: at(minutes).addingTimeInterval(-5), now: at(minutes)).map(\.title) }
    let before: [String: Any] = ["moment": "before", "minutes": 5], start: [String: Any] = ["moment": "start"], end: [String: Any] = ["moment": "end"]
    var out: [String: Bool] = [:]
    out["三个时候"] = hits(before, [one], 25) == ["产品例会"] && hits(start, [one], 30) == ["产品例会"] && hits(end, [one], 60) == ["产品例会"] && hits(before, [one], 26).isEmpty && hits(start, [one], 29).isEmpty
    out["只跑一次"] = due(start, [one], after: at(30), now: at(31)).isEmpty && due(start, [one], after: at(29), now: at(30)).count == 1
    out["挑哪些"] = hits(start, [one, own], 30) == ["产品例会", "健身"] && hits(start.merging(["guests": true]) { $1 }, [one, own], 30) == ["产品例会"] && hits(start.merging(["match": "健身, 瑜伽"]) { $1 }, [one, own], 30) == ["健身"]
    out["两份日历算一次"] = hits(start, [one, one], 30).count == 1
    // 25 分时提醒过，又改到 50 分；取消就是不在里面了
    let moved = Meeting(title: one.title, start: at(50), end: at(80), guests: true)
    out["改期取消"] = hits(before, [moved], 45) == ["产品例会"] && hits(start, [moved], 30).isEmpty && hits(start, [], 30).isEmpty
    out["临时加的不补"] = due(before, [Meeting(title: "急会", start: at(3), end: at(20), guests: true)], after: at(0), now: at(0.1)).isEmpty
    var pace = Pace()
    let first = pace.step(at(0), awake: 100, whole: 500), next = pace.step(at(0.1), awake: 106, whole: 506)
    let slept = pace.step(at(0.5), awake: 107, whole: 530), after = pace.step(at(0.6), awake: 113, whole: 536)
    let back = pace.step(at(0.2), awake: 119, whole: 542), stalled = pace.step(at(9), awake: 647, whole: 1070)
    out["睡过不补"] = first == nil && next == at(0) && slept == nil && after == at(0.5) && back == nil && stalled == nil
    return out
}
