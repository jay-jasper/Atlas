// 放假安排：国务院发的通知，由 NateScarlet/holiday-cn 整理成表。随包带今明两年的，没联网也看得到；联网时再看有没有变。
// 表来自 https://github.com/NateScarlet/holiday-cn，Copyright (c) 2019 NateScarlet，MIT 许可证，见 docs/NOTICES.md。
import Foundation

/// 一段一项：从几号到几号，休还是班，哪个节。
private let packed: [Int: String] = [
    // https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
    2026: "0101-0103休元旦 0104班元旦 0214班春节 0215-0223休春节 0228班春节 0404-0406休清明节 0501-0505休劳动节 0509班劳动节 0619-0621休端午节 0920班国庆节 0925-0927休中秋节 1001-1007休国庆节 1010班国庆节",
    // https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm
    2027: "0101-0103休元旦 0131班春节 0205-0213休春节 0214班春节 0403-0405休清明节 0501-0505休劳动节 0508班劳动节 0609休端午节 0915休中秋节 0926班国庆节 1001-1007休国庆节 1009班国庆节",
]
struct Holiday: Equatable { let off: Bool, name: String }
typealias Holidays = [String: Holiday]

func unpack(_ year: Int, _ text: String) -> Holidays {
    var all: Holidays = [:]
    for part in text.split(separator: " ") {
        let days = part.prefix { $0.isNumber || $0 == "-" }, rest = part.dropFirst(days.count)
        let ends = days.split(separator: "-").compactMap { Int($0) }
        guard let first = ends.first, let last = ends.last, let kind = rest.first,
              let from = beijing.date(from: DateComponents(year: year, month: first / 100, day: first % 100)), let to = beijing.date(from: DateComponents(year: year, month: last / 100, day: last % 100)) else { continue }
        var day = from
        while day <= to {
            let c = beijing.dateComponents([.month, .day], from: day)
            all[String(format: "%04d-%02d-%02d", year, c.month!, c.day!)] = Holiday(off: kind == "休", name: String(rest.dropFirst()))
            day = beijing.date(byAdding: .day, value: 1, to: day)!
        }
    }
    return all
}
/// 下载来的那份。不是这一年的、读不懂的、空的都不要，免得盖掉好的。
func parse(_ data: Data, _ year: Int) -> Holidays? {
    guard let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any], all["year"] as? Int == year, let days = all["days"] as? [[String: Any]] else { return nil }
    let table = Dictionary(days.compactMap { d -> (String, Holiday)? in
        guard let date = d["date"] as? String, let off = d["isOffDay"] as? Bool else { return nil }
        return (date, Holiday(off: off, name: d["name"] as? String ?? ""))
    }, uniquingKeysWith: { $1 })
    return table.isEmpty ? nil : table
}
private func file(_ year: Int) -> URL { dataFolder.appendingPathComponent("holidays-\(year).json") }
/// 手上有的：下载过的在前，没有就用随包带的。不等网络。
func holidays(_ year: Int) -> Holidays {
    (try? Data(contentsOf: file(year))).flatMap { parse($0, year) } ?? packed[year].map { unpack(year, $0) } ?? [:]
}
private let asking = NSLock()
private var asked = Set<Int>()
/// 七天看一次有没有变，这次打开只问一回。变了才叫 `changed`。
func refreshHolidays(_ year: Int, from base: String = "https://raw.githubusercontent.com/NateScarlet/holiday-cn/master", changed: @escaping () -> Void) {
    asking.lock()
    defer { asking.unlock() }
    let age = (try? FileManager.default.attributesOfItem(atPath: file(year).path))?[.modificationDate] as? Date
    guard age.map({ Date().timeIntervalSince($0) > 7 * 86400 }) ?? true, asked.insert(year).inserted, let url = URL(string: "\(base)/\(year).json") else { return }
    var request = URLRequest(url: url)
    request.timeoutInterval = 15
    let task = URLSession.shared.dataTask(with: request) { data, answer, _ in
        guard let data, (answer as? HTTPURLResponse)?.statusCode ?? 200 == 200, let new = parse(data, year) else { return }
        let old = holidays(year)
        try? data.write(to: file(year), options: .atomic)
        if new != old { changed() }
    }
    task.resume()
}
