import AppKit
import SystemConfiguration

/// tcpdump 写出来的一行：时间、哪个应用、从哪到哪、多少字节。
struct Packet { var (app, from, to, kind, bytes): (String, String, String, String, Int) }
let shape = try! NSRegularExpression(pattern: #"^\S+ (?:\(([^)]*(?:\([^)]*\)[^)]*)*)\) )?(IP6?|ARP)[, ]+(\S+?)(?:\.(\w+))? > (\S+?)(?:\.(\w+))?: (.*)$"#)
func read(_ line: String) -> Packet? {
    guard let m = shape.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)) else { return nil }
    let part = { (n: Int) in Range(m.range(at: n), in: line).map { String(line[$0]) } ?? "" }
    // proc Chrome:123, eproc …
    let app = part(1).components(separatedBy: ", ").first { $0.hasPrefix("proc ") }.map { $0.dropFirst(5).split(separator: ":").dropLast().joined(separator: ":") } ?? ""
    let rest = part(7)
    let number = { (after: String) in rest.range(of: after).flatMap { Int(rest[$0.upperBound...].prefix { $0.isNumber }) } }
    let four = part(2) == "IP"
    // IPv4 地址本来就有点，最后一段是端口时才拆开
    let host = { (h: String, p: String) in four && h.split(separator: ".").count < 4 && !p.isEmpty ? (h + "." + p, "") : (h, p) }
    let (a, b) = (host(part(3), part(4)), host(part(5), part(6)))
    return Packet(app: app, from: a.0 + (a.1.isEmpty ? "" : " " + a.1), to: b.0 + (b.1.isEmpty ? "" : " " + b.1), kind: rest.hasPrefix("tcp") ? "TCP" : rest.hasPrefix("UDP") ? "UDP" : String(rest.prefix(24)), bytes: number("length ") ?? number("tcp ") ?? 0)
}
if CommandLine.arguments.dropFirst().first == "check" {
    tell(["1766.1 (en0, proc Google Chrome He:123, svc BE, out) IP 192.168.1.2.51000 > 1.2.3.4.443: tcp 52", "1766.2 IP6 fe80::1.5353 > ff02::fb.5353: UDP, length 40", "1766.3 IP 10.0.0.1 > 10.0.0.2: ICMP echo request, id 1, seq 1, length 64", "x"].map { read($0).map { "\($0.app)|\($0.from)|\($0.to)|\($0.kind)|\($0.bytes)" } ?? "none" })
    exit(0)
}
var mine: Set<String> = {
    var (out, list): (Set<String>, UnsafeMutablePointer<ifaddrs>?) = ([], nil)
    getifaddrs(&list)
    defer { freeifaddrs(list) }
    var next = list
    while let one = next {
        if let a = one.pointee.ifa_addr, [AF_INET, AF_INET6].contains(Int32(a.pointee.sa_family)) {
            var name = [CChar](repeating: 0, count: 1025)
            if getnameinfo(a, socklen_t(a.pointee.sa_len), &name, 1025, nil, 0, NI_NUMERICHOST) == 0 { out.insert(String(String(cString: name).split(separator: "%")[0])) }
        }
        next = one.pointee.ifa_next
    }
    return out
}()
struct Host { var (down, up, apps, last): (Int, Int, Set<String>, Date) = (0, 0, [], Date()) }
var (hosts, recent, count, changed): ([String: Host], [String], Int, Bool) = ([:], [], 0, false)
var names: [String: String] = [:]
let raw = dataFolder.appendingPathComponent("capture.pcapng")
let pipe = dataFolder.appendingPathComponent("capture.fifo").path
var (reader, saving, into): (Int32, FileHandle?, Process?) = (-1, nil, nil)
var written = 0
let limit = 200_000_000

/// 关掉读的这头，管理员那边的 tcpdump 写不出去，自己就退了。
func stop(_ why: String = "") {
    guard reader >= 0 else { return }
    close(reader)
    reader = -1
    unlink(pipe)
    try? (into?.standardInput as? Pipe)?.fileHandleForWriting.close()
    try? saving?.close()
    (into, saving) = (nil, nil)
    tell(["on": false, "why": why, "bytes": written])
}
func take(_ line: String) {
    guard let p = read(line) else { return }
    count += 1
    changed = true
    let address = { (s: String) in String(s.split(separator: " ")[0]) }
    let out = mine.contains(address(p.from))
    let other = address(out ? p.to : p.from)
    var host = hosts[other] ?? Host()
    if out { host.up += p.bytes } else { host.down += p.bytes }
    if !p.app.isEmpty { host.apps.insert(p.app) }
    host.last = Date()
    if hosts[other] == nil { lookUp(other) }
    hosts[other] = host
    recent.append("\(p.app.isEmpty ? "" : p.app + "  ")\(p.from) → \(p.to)  \(p.kind) \(p.bytes)")
    if recent.count > 300 { recent.removeFirst(100) }
}
/// 这个地址叫什么名字，慢，查不到就算了。
func lookUp(_ ip: String) {
    guard hosts.count < 500 else { return }
    DispatchQueue.global(qos: .utility).async {
        var (hints, list): (addrinfo, UnsafeMutablePointer<addrinfo>?) = (addrinfo(), nil)
        hints.ai_flags = AI_NUMERICHOST
        guard getaddrinfo(ip, nil, &hints, &list) == 0, let list else { return }
        defer { freeaddrinfo(list) }
        var name = [CChar](repeating: 0, count: 1025)
        guard getnameinfo(list.pointee.ai_addr, list.pointee.ai_addrlen, &name, 1025, nil, 0, NI_NAMEREQD) == 0 else { return }
        DispatchQueue.main.async { names[ip] = String(cString: name); changed = true }
    }
}
func start(_ filter: String) throws {
    stop()
    guard !filter.hasPrefix("-") else { throw Problem("过滤条件无效", "That filter isn’t valid") }
    guard let store = SCDynamicStoreCreate(nil, "Atlas" as CFString, nil, nil), let port = (SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any])?["PrimaryInterface"] as? String else { throw Problem("未连接网络", "You’re not connected to a network") }
    try FileManager.default.createDirectory(at: dataFolder, withIntermediateDirectories: true)
    unlink(pipe)
    guard mkfifo(pipe, 0o600) == 0 else { throw Problem("无法创建临时文件", "Couldn’t create a temporary file") }
    reader = open(pipe, O_RDWR)
    FileManager.default.createFile(atPath: raw.path, contents: nil, attributes: [.posixPermissions: 0o600])
    saving = try FileHandle(forWritingTo: raw)
    (hosts, recent, count, written) = ([:], [], 0, 0)
    // 解读这一步不用管理员
    let show = Process()
    show.executableURL = URL(fileURLWithPath: "/usr/sbin/tcpdump")
    show.arguments = ["-r", "-", "-n", "-tt", "-q", "-l", "-k", "NPD"]
    let (a, b) = (Pipe(), Pipe())
    (show.standardInput, show.standardOutput, show.standardError) = (a, b, FileHandle.nullDevice)
    signal(SIGPIPE, SIG_IGN)
    try show.run()
    into = show
    Thread.detachNewThread {
        var rest = Data()
        // 一次给一批，包多的时候不一行行排队；每批放掉一次临时的东西
        while autoreleasepool(invoking: {
            let part = b.fileHandleForReading.availableData
            guard !part.isEmpty else { return false }
            rest.append(part)
            guard let end = rest.lastIndex(of: 10) else { return true }
            let lines = String(decoding: rest[rest.startIndex..<end], as: UTF8.self).split(separator: "\n").map(String.init)
            rest = Data(rest[(end + 1)...])
            DispatchQueue.main.async { lines.forEach(take) }
            return true
        }) {}
    }
    let fd = reader
    Thread.detachNewThread {
        var buffer = [UInt8](repeating: 0, count: 1 << 16)
        while true {
            let n = Darwin.read(fd, &buffer, buffer.count)
            guard n > 0 else { return }
            let data = Data(buffer[0..<n])
            let go = DispatchQueue.main.sync { () -> Bool in
                guard reader == fd else { return false }
                written += n
                try? saving?.write(contentsOf: data)
                if written > limit { stop("full"); return false }
                return true
            }
            guard go else { return }
            try? a.fileHandleForWriting.write(contentsOf: data)
        }
    }
    let err = dataFolder.appendingPathComponent("capture.err").path
    do {
        try asAdmin("/usr/sbin/tcpdump -i pktap,\(quoted(port)) -U -w \(quoted(pipe)) \(filter.isEmpty ? "" : quoted(filter)) >/dev/null 2>\(quoted(err)) & P=$!; /bin/sleep 1; /bin/kill -0 $P 2>/dev/null || { /bin/cat \(quoted(err)) >&2; exit 1; }", why: say("监控网络数据包需要管理员密码", "Monitoring network packets needs an administrator password"))
    } catch { stop(); throw Problem(explain(error).components(separatedBy: "\n").last { $0.contains("tcpdump:") }.map { say("过滤条件无效：", "That filter isn’t valid: ") + $0 } ?? explain(error)) }
    tell(["on": true, "port": port])
}
Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
    guard changed else { return }
    changed = false
    let top = hosts.sorted { $0.value.down + $0.value.up > $1.value.down + $1.value.up }.prefix(200)
    tell(["count": count, "hosts": top.map { ["ip": $0.key, "name": names[$0.key] ?? "", "down": $0.value.down, "up": $0.value.up, "apps": $0.value.apps.sorted()] as [String: Any] }, "recent": Array(recent.suffix(60))])
}
onLeave { stop(); try? FileManager.default.removeItem(at: raw) }
listen { message in
    if let filter = message["start"] as? String { do { try start(filter) } catch { tell(["problem": explain(error)]) } }
    if message["stop"] != nil { stop() }
    if message["save"] != nil {
        do {
            let name = DateFormatter()
            (name.locale, name.dateFormat) = (Locale(identifier: "en_US_POSIX"), "yyyy-MM-dd HH.mm.ss")
            let to = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0].appendingPathComponent("packets \(name.string(from: Date())).pcapng")
            try FileManager.default.copyItem(at: raw, to: to)
            NSWorkspace.shared.activateFileViewerSelecting([to])
        } catch { tell(["problem": explain(error)]) }
    }
}
stay()
