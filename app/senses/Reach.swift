// 网络好不好：信号、到路由器、到外面，各量一次。有人听才量。
// 不读 Wi-Fi 的名字（系统要定位权限才给），地址一个都不往外说。
import AppKit
import CoreWLAN
import Network
import SystemConfiguration

enum Reach {
    // MARK: 只判断、不碰网络的
    /// 真正连着外面的那块网卡。开着 VPN 时系统说的是 VPN 那块，信号和路由器要看它底下的。
    static func physical(primary: String?, services: [(name: String, router: Bool)]) -> String? {
        let real = services.filter { $0.router && $0.name.hasPrefix("en") }.map(\.name)
        return real.first { $0 == primary } ?? real.sorted().first
    }

    /// ICMP 的校验和。
    static func checksum(_ bytes: [UInt8]) -> UInt16 {
        var sum = stride(from: 0, to: bytes.count, by: 2).reduce(UInt32(0)) { $0 + UInt32(bytes[$1]) << 8 + UInt32($1 + 1 < bytes.count ? bytes[$1 + 1] : 0) }
        while sum > 0xffff { sum = sum & 0xffff + sum >> 16 }
        return ~UInt16(sum)
    }
    /// 一个“在不在”的包。`mark` 用来认出回来的是不是自己这个。
    static func echo(_ mark: UInt16, _ turn: UInt16) -> [UInt8] {
        var bytes: [UInt8] = [8, 0, 0, 0, UInt8(mark >> 8), UInt8(mark & 255), UInt8(turn >> 8), UInt8(turn & 255)] + [UInt8](repeating: 0x41, count: 24)
        let sum = checksum(bytes)
        (bytes[2], bytes[3]) = (UInt8(sum >> 8), UInt8(sum & 255))
        return bytes
    }
    enum Answer { case there, expired }
    /// 回来的是什么：对方答了，还是半路的路由器说“到我这里就过期了”。别人的包是 `nil`。
    static func answer(_ packet: [UInt8], _ mark: UInt16, _ turn: UInt16) -> Answer? {
        func body(_ from: Int) -> ArraySlice<UInt8>? {
            guard packet.count > from, packet[from] >> 4 == 4 else { return nil }
            let start = from + Int(packet[from] & 15) * 4
            return packet.count >= start + 8 ? packet[start...] : nil
        }
        func mine(_ part: ArraySlice<UInt8>) -> Bool { let p = Array(part.prefix(8)); return UInt16(p[4]) << 8 | UInt16(p[5]) == mark && UInt16(p[6]) << 8 | UInt16(p[7]) == turn }
        guard let outer = body(0) else { return nil }
        if outer.first == 0 { return mine(outer) ? .there : nil }
        // 过期的回信里带着原来那个包的开头
        guard outer.first == 11, let inner = body(outer.startIndex + 8), inner.first == 8, mine(inner) else { return nil }
        return .expired
    }

    /// 外面通不通。`login` 是要先登录的公共网络；`dns` 是出得去、查不到网址；`web` 是出得去、网页打不开，多半是代理。
    enum Outer: String { case ok, login, dns, web, down }
    /// `page` 是网页内容，没打开就是 `nil`；`far` 是绕开网址直接问，有没有回。
    static func outer(page: String?, code: Int, far: Bool) -> Outer {
        if let page { return page.contains("Success") ? .ok : .login }
        guard far else { return .down }
        return [NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed].contains(code) ? .dns : .web
    }

    /// 从 `networkQuality -c` 的结果里只拿要给用户看的。里面还有网卡、服务器这些，不往外说。
    static func speeds(_ data: Data) -> [String: Any]? {
        guard let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any], all["error_code"] == nil else { return nil }
        func number(_ key: String) -> Double? { (all[key] as? NSNumber)?.doubleValue }
        guard let down = number("dl_throughput"), let up = number("ul_throughput"), down > 0 || up > 0 else { return nil }
        var out: [String: Any] = ["down": down, "up": up]
        if let rtt = number("base_rtt") { out["delay"] = rtt }
        // 有的系统版本不说一共传了多少
        if let a = number("dl_bytes_transferred"), let b = number("ul_bytes_transferred") { out["used"] = a + b }
        return out
    }

    // MARK: 量
    /// 苹果的服务器，只用来当方向。量路由器时包只走一步，到不了那里；网页打不开时才真的问它一声。
    private static let faraway = "17.253.144.10"
    /// 系统自己看“要不要登录”用的就是这一页，几十个字。
    private static let page = URL(string: "http://captive.apple.com/hotspot-detect.html")!

    /// 发一个包，等它回来，多少毫秒。`hops` 是最多走几步。
    /// 不直接问路由器的地址：那样 macOS 会弹“要不要访问本地网络”。发给外面、只准走一步，路由器会自己回话说过期了。
    private static func ping(_ card: String, hops: Int32, seconds: Double) -> Double? {
        let line = socket(AF_INET, SOCK_DGRAM, IPPROTO_ICMP)
        guard line >= 0 else { return nil }
        defer { close(line) }
        var (hops, index) = (hops, if_nametoindex(card))
        setsockopt(line, IPPROTO_IP, IP_TTL, &hops, socklen_t(MemoryLayout<Int32>.size))
        // 从真的网卡走，不进 VPN
        setsockopt(line, IPPROTO_IP, IP_BOUND_IF, &index, socklen_t(MemoryLayout<UInt32>.size))
        var to = sockaddr_in()
        (to.sin_len, to.sin_family) = (UInt8(MemoryLayout<sockaddr_in>.size), sa_family_t(AF_INET))
        inet_pton(AF_INET, faraway, &to.sin_addr)
        let (mark, turn) = (UInt16.random(in: 1 ... .max), UInt16.random(in: 1 ... .max))
        let bytes = echo(mark, turn)
        let from = DispatchTime.now().uptimeNanoseconds
        let spent = { Double(DispatchTime.now().uptimeNanoseconds - from) / 1e6 }
        let sent = withUnsafePointer(to: &to) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { sendto(line, bytes, bytes.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard sent == bytes.count else { return nil }
        var room = [UInt8](repeating: 0, count: 1500)
        while spent() < seconds * 1000 {
            var wait = pollfd(fd: line, events: Int16(POLLIN), revents: 0)
            guard poll(&wait, 1, Int32(max(1, seconds * 1000 - spent()))) > 0 else { return nil }
            let count = recv(line, &room, room.count, 0)
            guard count > 0 else { return nil }
            if answer(Array(room.prefix(count)), mark, turn) != nil { return spent() }
        }
        return nil
    }

    /// 打开那一页要多久。用系统的代理设置，和浏览器走的是同一条路。
    private final class Page: NSObject, URLSessionTaskDelegate {
        private var took: Double?
        private lazy var session: URLSession = {
            let how = URLSessionConfiguration.ephemeral
            (how.timeoutIntervalForRequest, how.timeoutIntervalForResource, how.requestCachePolicy) = (4, 4, .reloadIgnoringLocalAndRemoteCacheData)
            return URLSession(configuration: how, delegate: self, delegateQueue: nil)
        }()
        /// 从问出去到第一个字回来，不算连接的时间。
        func urlSession(_: URLSession, task _: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
            guard let one = metrics.transactionMetrics.last, let from = one.requestStartDate, let to = one.responseStartDate else { return }
            took = to.timeIntervalSince(from) * 1000
        }
        func open() -> (text: String?, code: Int, took: Double?) {
            let done = DispatchSemaphore(value: 0)
            var (text, code) = (String?.none, 0)
            took = nil
            session.dataTask(with: Reach.page) { data, _, error in
                if let error { code = (error as NSError).code } else { text = String(decoding: (data ?? Data()).prefix(4000), as: UTF8.self) }
                done.signal()
            }.resume()
            _ = done.wait(timeout: .now() + 5)
            return (text, code, took)
        }
        /// 不关它会一直留着。
        func close() { session.invalidateAndCancel() }
    }

    private static let store = SCDynamicStoreCreate(nil, "Atlas" as CFString, nil, nil)
    private static func card() -> String? {
        guard let store else { return nil }
        let main = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any]
        let all = SCDynamicStoreCopyMultiple(store, nil, ["State:/Network/Service/[^/]+/IPv4"] as CFArray) as? [String: [String: Any]] ?? [:]
        return physical(primary: main?["PrimaryInterface"] as? String, services: all.values.compactMap { one in (one["InterfaceName"] as? String).map { ($0, one["Router"] != nil) } })
    }
    /// `web` 留着用同一条连接，`path` 说是不是手机热点这类按流量算的。
    private static func look(_ web: Page, _ path: NWPathMonitor) -> [String: Any] {
        let wifi = CWWiFiClient.shared()
        guard let card = Self.card() else { return ["up": false, "radio": wifi.interface()?.powerOn() ?? false] }
        var out: [String: Any] = ["up": true, "costly": path.currentPath.isExpensive]
        if let radio = wifi.interface(withName: card), radio.powerOn() {
            out["wifi"] = true
            // 0 是没读到
            if radio.rssiValue() != 0 { out["signal"] = radio.rssiValue() }
        } else { out["wifi"] = false }
        if let near = ping(card, hops: 1, seconds: 1) { out["router"] = near }
        let (text, code, took) = web.open()
        let how = outer(page: text, code: code, far: text == nil && ping(card, hops: 64, seconds: 1.5) != nil)
        out["outer"] = how.rawValue
        if how == .ok, let took { out["delay"] = took }
        return out
    }

    /// 一边量一边说，隔四秒一次。
    static func watch(_ source: Source) -> () -> Void {
        let (path, going, web) = (NWPathMonitor(), Going(), Page())
        path.start(queue: .global())
        Thread.detachNewThread {
            usleep(100_000) // 等系统说清楚是不是热点
            while going.on {
                autoreleasepool {
                    let now = look(web, path)
                    DispatchQueue.main.async { if going.on { source.say(now) } }
                }
                going.rest(4)
            }
            web.close()
        }
        return { going.stop(); path.cancel() }
    }
    private final class Going {
        private let lock = NSLock()
        private var yes = true
        var on: Bool { lock.withLock { yes } }
        private let bell = DispatchSemaphore(value: 0)
        func stop() { lock.withLock { yes = false }; bell.signal() }
        /// 歇几秒，不要了马上醒。
        func rest(_ seconds: Double) { _ = bell.wait(timeout: .now() + seconds) }
    }
    /// 系统自带的测速，跑满十五秒就停。中途不要了，连它一起停掉。
    static func speed(_ job: Job) throws -> Any {
        let (process, out) = (Process(), Pipe())
        process.executableURL = URL(fileURLWithPath: "/usr/bin/networkQuality")
        process.arguments = ["-c", "-M", "15"]
        (process.standardOutput, process.standardError) = (out, FileHandle.nullDevice)
        do { try process.run() } catch { throw Trouble("failed:speed") }
        DispatchQueue.main.async { if job.stopped { process.terminate() } else { job.onStop = { process.terminate() } } }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard let found = speeds(data) else { throw Trouble(job.stopped ? "failed:stopped" : "failed:speed") }
        return found
    }
}
let reachChanges = Source { Reach.watch($0) }
