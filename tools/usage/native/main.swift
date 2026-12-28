import Foundation

/// 每天每个模型用了多少。`write` 是写缓存（5 分钟的），`long` 是写一小时的缓存，`read` 是读缓存。
struct Used: Codable { var (fresh, write, long, read, out): (Int, Int, Int, Int, Int) = (0, 0, 0, 0, 0)
    enum CodingKeys: String, CodingKey { case fresh, write, long, read, out }
    init() {}
    init(from d: Decoder) throws { let c = try d.container(keyedBy: CodingKeys.self); (fresh, write, long, read, out) = (try c.decode(Int.self, forKey: .fresh), try c.decode(Int.self, forKey: .write), try c.decode(Int.self, forKey: .long), try c.decode(Int.self, forKey: .read), try c.decode(Int.self, forKey: .out)) }
    func encode(to e: Encoder) throws { var c = e.container(keyedBy: CodingKeys.self); try c.encode(fresh, forKey: .fresh); try c.encode(write, forKey: .write); try c.encode(long, forKey: .long); try c.encode(read, forKey: .read); try c.encode(out, forKey: .out) }
    static func += (a: inout Used, b: Used) { a.fresh += b.fresh; a.write += b.write; a.long += b.long; a.read += b.read; a.out += b.out }
    static func - (a: Used, b: Used) -> Used { var r = Used(); (r.fresh, r.write, r.long, r.read, r.out) = (a.fresh - b.fresh, a.write - b.write, a.long - b.long, a.read - b.read, a.out - b.out); return r }
}
struct Limits: Codable { var at: String, plan: String?, rows: [Limit] }
struct Limit: Codable { var used: Double, minutes: Int, resets: Double? }
/// 读到哪了。文件只会变长，下次从那里接着读。
struct Place: Codable { var size: Int, model: String, total: Int }
struct Store: Codable { var version = 1, files: [String: Place] = [:], days: [String: [String: Used]] = [:], seen: [String: Used] = [:], limits: Limits? }

let file = dataFolder.appendingPathComponent("usage.json")
var store = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Store.self, from: $0) } ?? Store()
let lock = NSLock()
let since = Date().addingTimeInterval(-92 * 86400)
let dayFormat: DateFormatter = { let f = DateFormatter(); (f.locale, f.dateFormat) = (Locale(identifier: "en_US_POSIX"), "yyyy-MM-dd"); return f }()
let stampFormat: ISO8601DateFormatter = { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f }()
/// 按用户这里的日期算哪天。
func day(_ stamp: String) -> String? { lock.withLock { stampFormat.date(from: stamp).map(dayFormat.string) } }

/// 每一行；最后一行没写完就留着下次读。返回读到了哪。
func lines(_ path: String, from: Int, with marks: [String], _ each: ([String: Any]) -> Void) -> Int {
    guard let handle = FileHandle(forReadingAtPath: path) else { return from }
    defer { try? handle.close() }
    try? handle.seek(toOffset: UInt64(from))
    var (at, rest) = (from, Data())
    let needles = marks.map { Data($0.utf8) }
    while true {
        let more: Bool = autoreleasepool {
            guard let part = try? handle.read(upToCount: 4 << 20), !part.isEmpty else { return false }
            rest.append(part)
            var start = rest.startIndex
            while let end = rest[start...].firstIndex(of: 10) {
                let line = rest[start..<end]
                // 先看有没有那几个字，绝大多数行不用解
                if needles.contains(where: { line.range(of: $0) != nil }), let d = try? JSONSerialization.jsonObject(with: line) as? [String: Any] { each(d) }
                at += end - start + 1
                start = end + 1
            }
            rest = Data(rest[start...])
            return true
        }
        if !more { return at }
    }
}
func add(_ day: String, _ model: String, _ used: Used) { store.days[day, default: [:]][model, default: Used()] += used }
let int = { (d: [String: Any]?, key: String) in (d?[key] as? NSNumber)?.intValue ?? 0 }

func claude(_ path: String, _ place: Place) -> Place {
    var place = place
    place.size = lines(path, from: place.size, with: ["\"usage\""]) { d in
        guard d["type"] as? String == "assistant", let m = d["message"] as? [String: Any], let u = m["usage"] as? [String: Any], let model = m["model"] as? String, model != "<synthetic>", let stamp = d["timestamp"] as? String, let day = day(stamp) else { return }
        var used = Used()
        let made = u["cache_creation"] as? [String: Any]
        used.long = int(made, "ephemeral_1h_input_tokens")
        used.write = int(u, "cache_creation_input_tokens") - used.long
        (used.fresh, used.read, used.out) = (int(u, "input_tokens"), int(u, "cache_read_input_tokens"), int(u, "output_tokens"))
        // 同一条回答会写好几行，接着聊时还会抄到新文件里：只算一次，取最后的数
        let id = "\(m["id"] as? String ?? "") \(d["requestId"] as? String ?? "")"
        lock.withLock {
            if id.count > 1 {
                if let old = store.seen[id] { guard used.out > old.out else { return }; store.seen[id] = used; add(day, model, used - old); return }
                store.seen[id] = used
            }
            add(day, model, used)
        }
    }
    return place
}
func codex(_ path: String, _ place: Place) -> Place {
    var place = place
    place.size = lines(path, from: place.size, with: ["\"token_count\"", "\"turn_context\""]) { d in
        let p = d["payload"] as? [String: Any]
        if d["type"] as? String == "turn_context" { if let m = p?["model"] as? String { place.model = m }; return }
        guard p?["type"] as? String == "token_count", let stamp = d["timestamp"] as? String, let day = day(stamp) else { return }
        if let r = p?["rate_limits"] as? [String: Any] {
            let rows = ["primary", "secondary"].compactMap { r[$0] as? [String: Any] }.map { Limit(used: ($0["used_percent"] as? NSNumber)?.doubleValue ?? 0, minutes: int($0, "window_minutes"), resets: ($0["resets_at"] as? NSNumber)?.doubleValue) }
            lock.withLock { if !rows.isEmpty, stamp > store.limits?.at ?? "" { store.limits = Limits(at: stamp, plan: r["plan_type"] as? String, rows: rows) } }
        }
        let info = p?["info"] as? [String: Any]
        let (last, total) = (info?["last_token_usage"] as? [String: Any], int(info?["total_token_usage"] as? [String: Any], "total_tokens"))
        // 同一个数会报好几遍，总数没变就不算
        guard let last, total != place.total else { return }
        place.total = total
        var used = Used()
        used.read = int(last, "cached_input_tokens")
        used.write = int(last, "cache_write_input_tokens")
        (used.fresh, used.out) = (max(0, int(last, "input_tokens") - used.read - used.write), int(last, "output_tokens"))
        lock.withLock { add(day, place.model.isEmpty ? "codex" : place.model, used) }
    }
    return place
}
func scan() {
    let home = NSHomeDirectory()
    var todo: [(String, Bool, Int)] = []
    for (root, isClaude) in [("\(home)/.claude/projects", true), ("\(home)/.config/claude/projects", true), ("\(home)/.codex/sessions", false), ("\(home)/.codex/archived_sessions", false)] {
        guard let all = FileManager.default.enumerator(at: URL(fileURLWithPath: root), includingPropertiesForKeys: [.fileSizeKey, .contentModificationDateKey]) else { continue }
        for case let url as URL in all where url.pathExtension == "jsonl" {
            guard let v = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]), let size = v.fileSize, let at = v.contentModificationDate, at > since, size > store.files[url.path]?.size ?? 0 else { continue }
            todo.append((url.path, isClaude, size))
        }
    }
    let all = todo.reduce(0) { $0 + $1.2 - (store.files[$1.0]?.size ?? 0) }
    var (done, said) = (0, Date())
    // 大的先读，几个线程一起
    todo.sort { $0.2 > $1.2 }
    var next = 0
    DispatchQueue.concurrentPerform(iterations: min(6, max(1, todo.count))) { _ in
        while true {
            let job: (String, Bool, Int, Place)? = lock.withLock { guard next < todo.count else { return nil }; next += 1; let t = todo[next - 1]; return (t.0, t.1, t.2, store.files[t.0] ?? Place(size: 0, model: "", total: 0)) }
            guard let job else { return }
            let place = job.1 ? claude(job.0, job.3) : codex(job.0, job.3)
            lock.withLock {
                store.files[job.0] = place
                done += job.2 - job.3.size
                if all > 50_000_000, Date().timeIntervalSince(said) > 0.4 { said = Date(); tell(["at": Double(done) / Double(all)]) }
            }
        }
    }
    let first = dayFormat.string(from: since)
    store.days = store.days.filter { $0.key >= first }
    store.files = store.files.filter { FileManager.default.fileExists(atPath: $0.key) }
    try? FileManager.default.createDirectory(at: dataFolder, withIntermediateDirectories: true)
    try? JSONEncoder().encode(store).write(to: file, options: .atomic)
}
/// 公开的价格表，一天下一次。查不到的模型价格就是空的，不写 0。
func prices() -> [String: [String: Any]] {
    let keep = dataFolder.appendingPathComponent("prices.json")
    let age = (try? FileManager.default.attributesOfItem(atPath: keep.path))?[.modificationDate] as? Date
    if age.map({ Date().timeIntervalSince($0) > 86400 }) ?? true {
        let wait = DispatchSemaphore(value: 0)
        var request = URLRequest(url: URL(string: "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json")!)
        request.timeoutInterval = 15
        URLSession.shared.dataTask(with: request) { data, answer, _ in if (answer as? HTTPURLResponse)?.statusCode == 200, let data, (try? JSONSerialization.jsonObject(with: data)) != nil { try? data.write(to: keep) }; wait.signal() }.resume()
        wait.wait()
    }
    return ((try? Data(contentsOf: keep)).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: [String: Any]]) ?? [:]
}
func cost(_ model: String, _ u: Used, _ table: [String: [String: Any]]) -> Double? {
    let plain = model.replacingOccurrences(of: "\\[.*\\]$", with: "", options: .regularExpression)
    let short = plain.replacingOccurrences(of: "-20\\d{6}$", with: "", options: .regularExpression)
    guard let p = [plain, short, "anthropic/\(short)", "openai/\(short)"].lazy.compactMap({ table[$0] }).first else { return nil }
    let price = { (key: String) in (p[key] as? NSNumber)?.doubleValue }
    guard let i = price("input_cost_per_token"), let o = price("output_cost_per_token") else { return nil }
    let write = price("cache_creation_input_token_cost") ?? i
    return Double(u.fresh) * i + Double(u.out) * o + Double(u.read) * (price("cache_read_input_token_cost") ?? i) + Double(u.write) * write + Double(u.long) * (price("cache_creation_input_token_cost_above_1hr") ?? write)
}
scan()
let table = prices()
var out: [String: Any] = ["priced": !table.isEmpty, "rows": store.days.flatMap { day, models in models.map { model, u -> [String: Any] in
    var one: [String: Any] = ["day": day, "model": model, "fresh": u.fresh, "write": u.write + u.long, "read": u.read, "out": u.out]
    if let c = cost(model, u, table) { one["cost"] = c }
    return one
} }]
if let l = store.limits { out["limits"] = ["at": l.at, "plan": l.plan ?? "", "rows": l.rows.map { ["used": $0.used, "minutes": $0.minutes, "resets": ($0.resets ?? 0) * 1000] }] }
tell(["done": out])
