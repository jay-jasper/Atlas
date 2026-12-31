// 每个应用用了多少网，和它连着哪些地址。
import AppKit

/// 每 5 秒说一次每个应用这段时间收了多少、发了多少。
/// 数字来自系统自带的 `nettop`，每行是“名字.进程号,收,发,”，是进程启动以来的总数。
final class Traffic {
    private let source: Source
    private let process = Process()
    private let hold = Pipe()
    private var stopped = false
    private var last: [String: (Double, Double)] = [:]
    private var now: [String: (Double, Double)] = [:]
    private var since: Date?
    private var names: [String: String] = [:]
    /// 见过的应用的图标，后来才听的也要。
    private var icons: [String: String] = [:]
    init(_ source: Source) { self.source = source }

    func start() throws {
        // 写给管道时它攒很多才给一次；给它一个假终端，就每轮都给
        var (mine, its) = (Int32(0), Int32(0))
        guard openpty(&mine, &its, nil, nil, nil) == 0 else { throw Trouble("failed:nettop") }
        let out = FileHandle(fileDescriptor: mine, closeOnDealloc: true)
        // `nettop`自己不会走。让一个壳守着：这边一断，不管是停下还是崩了，它就把 `nettop` 带走
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", "/usr/bin/nettop -P -x -L 0 -s 5 -t external -J bytes_in,bytes_out & n=$!; exec > /dev/null; read -r _; kill $n"]
        (process.standardInput, process.standardOutput, process.standardError) = (hold, FileHandle(fileDescriptor: its), FileHandle.nullDevice)
        defer { Darwin.close(its) }
        do { try process.run() } catch { throw Trouble("failed:nettop") }
        Thread.detachNewThread { [weak self, source] in
            eachLine(out) { self?.line(String(decoding: $0, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)) }
            DispatchQueue.main.async { if self?.stopped == false { source.fail("failed:nettop") } }
        }
    }
    func stop() {
        stopped = true
        try? hold.fileHandleForWriting.close()
    }
    private func line(_ text: String) {
        // 表头：上一轮说完了
        if text.hasPrefix(",") || text.hasPrefix("time,") { return finish() }
        let parts = text.split(separator: ",", omittingEmptySubsequences: false)
        guard parts.count >= 3, let down = Double(parts[1]), let up = Double(parts[2]) else { return }
        now[String(parts[0])] = (down, up)
    }
    /// 这一轮减上一轮。上一轮还没有的，是刚开始联网的，全算这一轮的。
    static func spent(_ last: [String: (Double, Double)], _ now: [String: (Double, Double)]) -> [(key: String, down: Double, up: Double)] {
        now.compactMap { key, total in
            let old = last[key] ?? (0, 0)
            let (down, up) = (max(0, total.0 - old.0), max(0, total.1 - old.1))
            return down + up > 0 ? (key, down, up) : nil
        }
    }
    private func finish() {
        guard !now.isEmpty else { return }
        let at = Date()
        defer {
            names = names.filter { now[$0.key] != nil } // 退出了的进程不用再记
            (last, now, since) = (now, [:], at)
        }
        guard let since else { return } // 第一轮是以前累计的，不知道是哪天用的
        var (sums, fresh) = ([String: (Double, Double)](), [String: String]())
        for one in Traffic.spent(last, now) {
            let name = app(one.key, &fresh)
            sums[name, default: (0, 0)].0 += one.down
            sums[name, default: (0, 0)].1 += one.up
        }
        icons.merge(fresh) { old, _ in old }
        let (seconds, all) = (at.timeIntervalSince(since), icons)
        let apps = sums.map { ["app": $0.key, "down": $0.value.0, "up": $0.value.1] as [String: Any] }
        DispatchQueue.main.async { [source] in source.say(["apps": apps, "icons": fresh, "seconds": seconds], keep: ["apps": [Any](), "icons": all, "seconds": 0]) }
    }
    private func app(_ key: String, _ fresh: inout [String: String]) -> String {
        if let known = names[key] { return known }
        let dot = key.lastIndex(of: ".") ?? key.endIndex
        let pid = dot < key.endIndex ? Int32(key[key.index(after: dot)...]) ?? 0 : 0
        let found = owner(pid)
        let program = (path(pid) as NSString).lastPathComponent
        let name = found?.localizedName ?? (program.isEmpty ? String(key[..<dot]) : program)
        names[key] = name
        if icons[name] == nil, fresh[name] == nil, let icon = picture(found?.icon, 32) { fresh[name] = icon }
        return name
    }
}
let trafficChanges = Source { source in
    let watch = Traffic(source)
    try watch.start()
    return watch.stop
}

/// 这个应用现在连着哪些地址，能查到名字的写名字。
func hosts(_ job: Job) throws -> Any {
    let name = try job.text("app")
    let lines = try run("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:ESTABLISHED", "-Fpn"]).out.split(separator: "\n")
    var (mine, count) = (false, [String: Int]())
    for line in lines {
        let rest = String(line.dropFirst())
        if line.first == "p" {
            let pid = Int32(rest) ?? 0
            mine = (owner(pid)?.localizedName ?? (path(pid) as NSString).lastPathComponent) == name
        } else if line.first == "n", mine, let arrow = rest.range(of: "->") {
            count[String(rest[arrow.upperBound...]), default: 0] += 1
        }
    }
    let queue = DispatchQueue(label: "names", attributes: .concurrent)
    let (group, lock) = (DispatchGroup(), NSLock())
    // 先都放上，查不到名字、查得太慢的也不会漏
    var found: [String: [String: Any]] = [:]
    for (address, n) in count where !address.hasPrefix("127.") && !address.hasPrefix("[::1]") {
        let colon = address.lastIndex(of: ":") ?? address.endIndex
        let ip = address[..<colon].trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        lock.withLock { found[address] = ["address": ip, "port": String(address[colon...].dropFirst()), "name": "", "count": n] }
        queue.async(group: group) {
            guard let name = reverse(ip) else { return }
            lock.withLock { found[address]?["name"] = name }
        }
    }
    _ = group.wait(timeout: .now() + 4)
    return lock.withLock { Array(found.values) }
}
private func reverse(_ ip: String) -> String? {
    var (hints, list) = (addrinfo(ai_flags: AI_NUMERICHOST, ai_family: AF_UNSPEC, ai_socktype: 0, ai_protocol: 0, ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil), UnsafeMutablePointer<addrinfo>?.none)
    guard getaddrinfo(ip, nil, &hints, &list) == 0, let list else { return nil }
    defer { freeaddrinfo(list) }
    var name = [CChar](repeating: 0, count: Int(NI_MAXHOST))
    guard getnameinfo(list.pointee.ai_addr, list.pointee.ai_addrlen, &name, UInt32(name.count), nil, 0, NI_NAMEREQD) == 0 else { return nil }
    return String(cString: name)
}
