// 网络好不好：信号、到路由器、到外面，各量一次。只在网络那一页或小窗的网络那一行开着时运行。
// 不读 Wi-Fi 的名字（系统要定位权限才给），地址一个都不往外说。
import AppKit
import CoreWLAN
import Network
import SystemConfiguration

/// 苹果的服务器，只用来当方向。量路由器时包只走一步，到不了那里；网页打不开时才真的问它一声。
let faraway = "17.253.144.10"
/// 系统自己看“要不要登录”用的就是这一页，几十个字。
let page = URL(string: "http://captive.apple.com/hotspot-detect.html")!

/// 发一个包，等它回来，多少毫秒。`hops` 是最多走几步。
/// 不直接问路由器的地址：那样 macOS 会弹“要不要访问本地网络”。发给外面、只准走一步，路由器会自己回话说过期了。
func ping(_ card: String, hops: Int32, seconds: Double) -> Double? {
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
final class Page: NSObject, URLSessionTaskDelegate {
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
        session.dataTask(with: page) { data, _, error in
            if let error { code = (error as NSError).code } else { text = String(decoding: (data ?? Data()).prefix(4000), as: UTF8.self) }
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 5)
        return (text, code, took)
    }
}

let store = SCDynamicStoreCreate(nil, "Atlas" as CFString, nil, nil)
func card() -> String? {
    guard let store else { return nil }
    let main = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any]
    let all = SCDynamicStoreCopyMultiple(store, nil, ["State:/Network/Service/[^/]+/IPv4"] as CFArray) as? [String: [String: Any]] ?? [:]
    return physical(primary: main?["PrimaryInterface"] as? String, services: all.values.compactMap { one in (one["InterfaceName"] as? String).map { ($0, one["Router"] != nil) } })
}
let web = Page()
/// 是不是手机热点这类按流量算的。
let path = NWPathMonitor()
func look() -> [String: Any] {
    let wifi = CWWiFiClient.shared()
    guard let card = card() else { return ["up": false, "radio": wifi.interface()?.powerOn() ?? false] }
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

/// 系统自带的测速，跑满十五秒就停。中途不要了，连它一起停掉。
func speed() -> Never {
    let (process, out) = (Process(), Pipe())
    process.executableURL = URL(fileURLWithPath: "/usr/bin/networkQuality")
    process.arguments = ["-c", "-M", "15"]
    (process.standardOutput, process.standardError) = (out, FileHandle.nullDevice)
    do { try process.run() } catch { give(up: say("系统自带的测速打不开", "Couldn’t start the system’s speed test")) }
    onLeave { process.terminate() }
    listen { _ in }
    Thread.detachNewThread {
        let data = out.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard let found = speeds(data) else { give(up: say("没测成。看看网通不通，过一会儿再试", "The test didn’t finish. Check the connection and try again")) }
        tell(found)
        exit(0)
    }
    dispatchMain()
}

switch CommandLine.arguments.dropFirst().first {
case "check": once(["check": { _ in checkRules() }])
case "once": once(["once": { _ in look() }])
case "speed": speed()
default:
    path.start(queue: .global())
    listen { _ in }
    Thread.detachNewThread {
        usleep(100_000) // 等系统说清楚是不是热点
        while true {
            tell(look())
            sleep(4)
        }
    }
    dispatchMain()
}
