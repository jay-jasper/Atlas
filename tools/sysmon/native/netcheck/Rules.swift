// 只判断、不碰网络的那些：挑哪块网卡、认回来的包、读测速的结果。都能自检。
import Foundation

/// 真正连着外面的那块网卡。开着 VPN 时系统说的是 VPN 那块，信号和路由器要看它底下的。
func physical(primary: String?, services: [(name: String, router: Bool)]) -> String? {
    let real = services.filter { $0.router && $0.name.hasPrefix("en") }.map(\.name)
    return real.first { $0 == primary } ?? real.sorted().first
}

/// ICMP 的校验和。
func checksum(_ bytes: [UInt8]) -> UInt16 {
    var sum = stride(from: 0, to: bytes.count, by: 2).reduce(UInt32(0)) { $0 + UInt32(bytes[$1]) << 8 + UInt32($1 + 1 < bytes.count ? bytes[$1 + 1] : 0) }
    while sum > 0xffff { sum = sum & 0xffff + sum >> 16 }
    return ~UInt16(sum)
}
/// 一个“在不在”的包。`mark` 用来认出回来的是不是自己这个。
func echo(_ mark: UInt16, _ turn: UInt16) -> [UInt8] {
    var bytes: [UInt8] = [8, 0, 0, 0, UInt8(mark >> 8), UInt8(mark & 255), UInt8(turn >> 8), UInt8(turn & 255)] + [UInt8](repeating: 0x41, count: 24)
    let sum = checksum(bytes)
    (bytes[2], bytes[3]) = (UInt8(sum >> 8), UInt8(sum & 255))
    return bytes
}
enum Answer { case there, expired }
/// 回来的是什么：对方答了，还是半路的路由器说“到我这里就过期了”。别人的包是 `nil`。
func answer(_ packet: [UInt8], _ mark: UInt16, _ turn: UInt16) -> Answer? {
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
func outer(page: String?, code: Int, far: Bool) -> Outer {
    if let page { return page.contains("Success") ? .ok : .login }
    guard far else { return .down }
    return [NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed].contains(code) ? .dns : .web
}

/// 从 `networkQuality -c` 的结果里只拿要给用户看的。里面还有网卡、服务器这些，不往外说。
func speeds(_ data: Data) -> [String: Any]? {
    guard let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any], all["error_code"] == nil else { return nil }
    func number(_ key: String) -> Double? { (all[key] as? NSNumber)?.doubleValue }
    guard let down = number("dl_throughput"), let up = number("ul_throughput"), down > 0 || up > 0 else { return nil }
    var out: [String: Any] = ["down": down, "up": up]
    if let rtt = number("base_rtt") { out["delay"] = rtt }
    // 有的系统版本不说一共传了多少
    if let a = number("dl_bytes_transferred"), let b = number("ul_bytes_transferred") { out["used"] = a + b }
    return out
}

/// 对不上的写出来，全对是空的。
func checkRules() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ name: String, _ got: T, _ want: T) { if got != want { wrong.append("\(name)：是 \(got)，该是 \(want)") } }
    same("挑网卡", [physical(primary: "en0", services: [("en5", true), ("en0", true)]), physical(primary: "utun4", services: [("utun4", true), ("en0", true)]), physical(primary: nil, services: [("en0", false)]), physical(primary: "utun4", services: [])], ["en0", "en0", nil, nil])
    let ask = echo(0x1234, 7)
    same("自己的校验和对得上", checksum(ask), 0)
    func ip(_ rest: [UInt8]) -> [UInt8] { [0x45] + [UInt8](repeating: 0, count: 19) + rest }
    var back = ask
    back[0] = 0
    same("对方答了", answer(ip(back), 0x1234, 7), .there)
    same("路由器说过期了", answer(ip([11, 0, 0, 0, 0, 0, 0, 0] + ip(ask)), 0x1234, 7), .expired)
    same("别人的、上一次的、残缺的不认", [answer(ip(back), 0x1235, 7), answer(ip(back), 0x1234, 6), answer(ip([11, 0, 0, 0, 0, 0, 0, 0]), 0x1234, 7), answer([], 0x1234, 7), answer(ip(ask), 0x1234, 7)], [nil, nil, nil, nil, nil])
    same("外面通不通", [outer(page: "<BODY>Success</BODY>", code: 0, far: false), outer(page: "<a>登录</a>", code: 0, far: false), outer(page: nil, code: NSURLErrorCannotFindHost, far: true), outer(page: nil, code: NSURLErrorTimedOut, far: true), outer(page: nil, code: NSURLErrorCannotFindHost, far: false)], [.ok, .login, .dns, .web, .down])
    let told = speeds(Data(#"{"dl_throughput":312000000,"ul_throughput":48000000,"base_rtt":18.5,"interface_name":"en0","dl_bytes_transferred":200,"ul_bytes_transferred":50}"#.utf8))
    same("测速只拿这几样", told?.keys.sorted(), ["delay", "down", "up", "used"])
    same("一共用了多少", told?["used"] as? Double, 250)
    same("没测成", [speeds(Data(#"{"error_code":-1009,"dl_throughput":1,"ul_throughput":1}"#.utf8)) == nil, speeds(Data()) == nil], [true, true])
    return wrong
}
