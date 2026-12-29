import AppKit

/// 每 5 秒，每个应用这段时间收了多少、发了多少。
/// 数字来自系统自带的 `nettop`，每行是"名字.进程号,收,发,"，是进程启动以来的总数。
final class Watch {
    let process = Process()
    var last: [String: (Double, Double)] = [:]
    var now: [String: (Double, Double)] = [:]
    var first = true
    var names: [String: String] = [:]
    var told = Set<String>()

    func start() throws {
        // 写给管道时它攒很多才给一次；给它一个假终端，就每轮都给
        var (mine, its) = (Int32(0), Int32(0))
        guard openpty(&mine, &its, nil, nil, nil) == 0 else { throw Problem(String(cString: strerror(errno))) }
        let out = FileHandle(fileDescriptor: mine)
        process.executableURL = URL(fileURLWithPath: "/usr/bin/nettop")
        process.arguments = ["-P", "-x", "-L", "0", "-s", "5", "-t", "external", "-J", "bytes_in,bytes_out"]
        process.standardOutput = FileHandle(fileDescriptor: its)
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { _ in give(up: say("系统自带的 nettop 停了", "The system’s nettop stopped")) }
        try process.run()
        close(its)
        Thread.detachNewThread {
            var rest = Data()
            while case let more = out.availableData, !more.isEmpty {
                rest += more
                while let end = rest.firstIndex(of: 10) {
                    self.line(String(decoding: rest[rest.startIndex..<end], as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
                    rest = rest[rest.index(after: end)...]
                }
            }
        }
    }
    func line(_ text: String) {
        // 表头：上一轮说完了
        if text.hasPrefix(",") || text.hasPrefix("time,") { return finish() }
        let parts = text.split(separator: ",", omittingEmptySubsequences: false)
        guard parts.count >= 3, let down = Double(parts[1]), let up = Double(parts[2]) else { return }
        now[String(parts[0])] = (down, up)
    }
    func finish() {
        guard !now.isEmpty else { return }
        defer { (last, now, first) = (now, [:], false) }
        guard !first else { return } // 第一轮是以前累计的，不知道是哪天用的
        var (sums, icons) = ([String: (Double, Double)](), [String: String]())
        for (key, total) in now {
            // 上一轮还没有的，是刚开始联网的，全算这一轮的
            let old = last[key] ?? (0, 0)
            let (down, up) = (max(0, total.0 - old.0), max(0, total.1 - old.1))
            guard down + up > 0 else { continue }
            let name = app(key, &icons)
            sums[name, default: (0, 0)].0 += down
            sums[name, default: (0, 0)].1 += up
        }
        tell(["apps": sums.map { [$0.key, $0.value.0, $0.value.1] as [Any] }, "icons": icons])
    }
    func app(_ key: String, _ icons: inout [String: String]) -> String {
        if let known = names[key] { return known }
        let dot = key.lastIndex(of: ".") ?? key.endIndex
        let pid = dot < key.endIndex ? Int32(key[key.index(after: dot)...]) ?? 0 : 0
        let found = owner(pid)
        let program = (path(pid) as NSString).lastPathComponent
        let name = found?.localizedName ?? (program.isEmpty ? String(key[..<dot]) : program)
        names[key] = name
        if told.insert(name).inserted, let icon = picture(found?.icon, 32) { icons[name] = icon }
        return name
    }
}

/// 这个应用现在连着哪些地址，能查到名字的写名字。
func hosts(_ name: String) throws -> [[String: Any]] {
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
    var found: [[String: Any]] = []
    for (address, n) in count where !address.hasPrefix("127.") && !address.hasPrefix("[::1]") {
        queue.async(group: group) {
            let colon = address.lastIndex(of: ":") ?? address.endIndex
            let ip = address[..<colon].trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
            let name = reverse(ip)
            lock.withLock { found.append(["address": ip, "port": String(address[colon...].dropFirst()), "name": name ?? "", "count": n]) }
        }
    }
    _ = group.wait(timeout: .now() + 4)
    return lock.withLock { found }
}
func reverse(_ ip: String) -> String? {
    var (hints, list) = (addrinfo(ai_flags: AI_NUMERICHOST, ai_family: AF_UNSPEC, ai_socktype: 0, ai_protocol: 0, ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil), UnsafeMutablePointer<addrinfo>?.none)
    guard getaddrinfo(ip, nil, &hints, &list) == 0, let list else { return nil }
    defer { freeaddrinfo(list) }
    var name = [CChar](repeating: 0, count: Int(NI_MAXHOST))
    guard getnameinfo(list.pointee.ai_addr, list.pointee.ai_addrlen, &name, UInt32(name.count), nil, 0, NI_NAMEREQD) == 0 else { return nil }
    return String(cString: name)
}

if CommandLine.arguments.count > 1 { once(["hosts": { try hosts($0.first ?? "") }]) }
let watch = Watch()
do { try watch.start() } catch { give(up: explain(error)) }
// 关掉开关时 Atlas 发的是 SIGTERM，光有 `atexit` 收不到；`nettop` 自己不会走，会一直留着
onLeave { watch.process.terminationHandler = nil; watch.process.terminate() }
listen({ _ in })
dispatchMain()
