import AppKit
import Network
import SystemConfiguration

let tool = "/usr/sbin/networksetup"
/// 现在正在用的那个网络服务，比如"Wi-Fi"。
func service() throws -> String {
    guard let store = SCDynamicStoreCreate(nil, "Atlas" as CFString, nil, nil), let now = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any], let id = now["PrimaryService"] as? String,
          let prefs = SCPreferencesCreate(nil, "Atlas" as CFString, nil), let found = SCNetworkServiceCopy(prefs, id as CFString), let name = SCNetworkServiceGetName(found) as String? else { throw Problem("现在没有连上网络", "You’re not connected to a network") }
    return name
}
func fields(_ text: String) -> [String: String] {
    Dictionary(text.split(separator: "\n").compactMap { line in line.firstIndex(of: ":").map { (String(line[..<$0]), line[line.index(after: $0)...].trimmingCharacters(in: .whitespaces)) } }, uniquingKeysWith: { a, _ in a })
}
/// 读回来的真实状态。
func state(_ name: String) throws -> [String: Any] {
    var out: [String: Any] = ["service": name]
    for (key, ask) in [("http", "-getwebproxy"), ("https", "-getsecurewebproxy"), ("socks", "-getsocksfirewallproxy")] {
        let d = fields(try must(tool, [ask, name]))
        out[key] = ["on": d["Enabled"] == "Yes", "host": d["Server"] ?? "", "port": Int(d["Port"] ?? "") ?? 0]
    }
    let pac = fields(try must(tool, ["-getautoproxyurl", name]))
    out["pac"] = ["on": pac["Enabled"] == "Yes", "url": pac["URL"] == "(null)" ? "" : pac["URL"] ?? ""]
    let list = try must(tool, ["-getproxybypassdomains", name])
    out["skip"] = list.contains("There aren't any") ? [] : list.split(separator: "\n").map(String.init)
    return out
}
/// 平常不用密码。公司管着的电脑会拒绝，再用管理员身份试一次。
func change(_ jobs: [[String]]) throws {
    var left = jobs
    while let job = left.first {
        let done = try run(tool, job)
        if done.code != 0 || done.out.contains("requires admin") {
            try asAdmin(left.map { "\(tool) " + $0.map(quoted).joined(separator: " ") }.joined(separator: " && "), why: say("Atlas 要改代理设置", "Atlas wants to change the proxy settings"))
            return
        }
        left.removeFirst()
    }
}
/// 代理在不在：能连上端口就算在。
func alive(_ host: String, _ port: Int) -> Bool {
    guard let p = NWEndpoint.Port(rawValue: UInt16(clamping: port)), port > 0 else { return false }
    let (link, done) = (NWConnection(host: NWEndpoint.Host(host), port: p, using: .tcp), DispatchSemaphore(value: 0))
    var yes = false
    link.stateUpdateHandler = { if case .ready = $0 { yes = true; done.signal() } else if case .failed = $0 { done.signal() } else if case .waiting = $0 { done.signal() } }
    link.start(queue: .global())
    _ = done.wait(timeout: .now() + 3)
    link.cancel()
    return yes
}
once([
    "state": { _ in try state(service()) },
    "alive": { args in alive(args[0], Int(args[1]) ?? 0) },
    "off": { _ in
        let name = try service()
        try change(["-setwebproxystate", "-setsecurewebproxystate", "-setsocksfirewallproxystate", "-setautoproxystate"].map { [$0, name, "off"] })
        return try state(name)
    },
    // {host, port, http, socks, pac, skip}
    "on": { _ in
        guard let d = try JSONSerialization.jsonObject(with: given()) as? [String: Any] else { throw Problem("没有给设置", "No settings") }
        let name = try service()
        var jobs: [[String]] = []
        let (host, pac) = (d["host"] as? String ?? "", d["pac"] as? String ?? "")
        if !pac.isEmpty {
            guard let url = URL(string: pac), ["http", "https", "file"].contains(url.scheme) else { throw Problem("PAC 网址写得不对", "The PAC address isn’t valid") }
            jobs = [["-setautoproxyurl", name, pac], ["-setautoproxystate", name, "on"]] + ["-setwebproxystate", "-setsecurewebproxystate", "-setsocksfirewallproxystate"].map { [$0, name, "off"] }
        } else {
            let (http, socks) = (d["http"] as? Int ?? 0, d["socks"] as? Int ?? 0)
            guard !host.isEmpty, !host.hasPrefix("-"), http + socks > 0 else { throw Problem("还没填地址和端口", "Add the address and a port first") }
            jobs = [["-setautoproxystate", name, "off"]]
            for set in ["-setwebproxy", "-setsecurewebproxy"] { jobs.append(http > 0 ? [set, name, host, "\(http)"] : [set + "state", name, "off"]) }
            jobs.append(socks > 0 ? ["-setsocksfirewallproxy", name, host, "\(socks)"] : ["-setsocksfirewallproxystate", name, "off"])
        }
        let skip = (d["skip"] as? [String] ?? []).filter { !$0.hasPrefix("-") }
        jobs.append(["-setproxybypassdomains", name] + (skip.isEmpty ? ["Empty"] : skip))
        try change(jobs)
        // 说成了不算，读回来对得上才算
        let now = try state(name)
        let same = { (key: String, port: Int) in let p = now[key] as! [String: Any]; return p["on"] as? Bool == (port > 0) && (port == 0 || p["host"] as? String == host && p["port"] as? Int == port) }
        let good = pac.isEmpty ? same("http", d["http"] as? Int ?? 0) && same("https", d["http"] as? Int ?? 0) && same("socks", d["socks"] as? Int ?? 0) : (now["pac"] as! [String: Any])["on"] as? Bool == true
        guard good else { throw Problem("系统没有照着改。看看是不是有别的软件在管代理", "macOS didn’t apply the change. Another app may be managing the proxy") }
        return now
    },
])
