// 系统的代理设置，和一个端口通不通。
import AppKit
import Network
import SystemConfiguration

private let setup = "/usr/sbin/networksetup"
/// 现在正在用的那个网络服务，比如"Wi-Fi"。
func service() throws -> String {
    guard let store = SCDynamicStoreCreate(nil, "Atlas" as CFString, nil, nil), let now = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any], let id = now["PrimaryService"] as? String,
          let prefs = SCPreferencesCreate(nil, "Atlas" as CFString, nil), let found = SCNetworkServiceCopy(prefs, id as CFString), let name = SCNetworkServiceGetName(found) as String? else { throw Trouble("failed:offline") }
    return name
}
private func fields(_ text: String) -> [String: String] {
    Dictionary(text.split(separator: "\n").compactMap { line in line.firstIndex(of: ":").map { (String(line[..<$0]), line[line.index(after: $0)...].trimmingCharacters(in: .whitespaces)) } }, uniquingKeysWith: { a, _ in a })
}
/// 读回来的真实状态。
func proxy(_ name: String) throws -> [String: Any] {
    var out: [String: Any] = ["service": name]
    for (key, ask) in [("http", "-getwebproxy"), ("https", "-getsecurewebproxy"), ("socks", "-getsocksfirewallproxy")] {
        let d = fields(try must(setup, [ask, name]))
        out[key] = ["on": d["Enabled"] == "Yes", "host": d["Server"] ?? "", "port": Int(d["Port"] ?? "") ?? 0]
    }
    let pac = fields(try must(setup, ["-getautoproxyurl", name]))
    out["pac"] = ["on": pac["Enabled"] == "Yes", "url": pac["URL"] == "(null)" ? "" : pac["URL"] ?? ""]
    let list = try must(setup, ["-getproxybypassdomains", name])
    out["skip"] = list.contains("There aren't any") ? [] : list.split(separator: "\n").map(String.init)
    return out
}
/// 平常不用密码。公司管着的电脑会拒绝，再用管理员身份试一次。
private func change(_ jobs: [[String]], why: String) throws {
    var left = jobs
    while let job = left.first {
        let done = try run(setup, job)
        if done.code != 0 || done.out.contains("requires admin") {
            try admin(left.map { "\(setup) " + $0.map(quoted).joined(separator: " ") }.joined(separator: " && "), why: why)
            return
        }
        left.removeFirst()
    }
}
/// `{host, http, socks, skip}` 或者 `{pac}`；都不写就是关掉。改完读回来对得上才算成。
func setProxy(_ job: Job) throws -> Any {
    let (name, d) = (try service(), job.data)
    let (host, pac, http, socks) = (d["host"] as? String ?? "", d["pac"] as? String ?? "", d["http"] as? Int ?? 0, d["socks"] as? Int ?? 0)
    var jobs: [[String]]
    if !pac.isEmpty {
        guard let url = URL(string: pac), ["http", "https", "file"].contains(url.scheme) else { throw Trouble("failed:pac") }
        jobs = [["-setautoproxyurl", name, pac], ["-setautoproxystate", name, "on"]] + ["-setwebproxystate", "-setsecurewebproxystate", "-setsocksfirewallproxystate"].map { [$0, name, "off"] }
    } else if http + socks > 0 {
        guard !host.isEmpty, !host.hasPrefix("-") else { throw Trouble("failed:host") }
        jobs = [["-setautoproxystate", name, "off"]]
        for set in ["-setwebproxy", "-setsecurewebproxy"] { jobs.append(http > 0 ? [set, name, host, "\(http)"] : [set + "state", name, "off"]) }
        jobs.append(socks > 0 ? ["-setsocksfirewallproxy", name, host, "\(socks)"] : ["-setsocksfirewallproxystate", name, "off"])
    } else {
        jobs = ["-setwebproxystate", "-setsecurewebproxystate", "-setsocksfirewallproxystate", "-setautoproxystate"].map { [$0, name, "off"] }
    }
    if let skip = (d["skip"] as? [String])?.filter({ !$0.hasPrefix("-") }) { jobs.append(["-setproxybypassdomains", name] + (skip.isEmpty ? ["Empty"] : skip)) }
    try change(jobs, why: job.words("Atlas 要修改代理设置", "Atlas wants to change the proxy settings"))
    let now = try proxy(name)
    let same = { (key: String, port: Int) -> Bool in
        let p = now[key] as! [String: Any]
        return p["on"] as? Bool == (port > 0) && (port == 0 || p["host"] as? String == host && p["port"] as? Int == port)
    }
    let auto = (now["pac"] as! [String: Any])["on"] as? Bool
    guard pac.isEmpty ? auto == false && same("http", http) && same("https", http) && same("socks", socks) : auto == true else { throw Trouble("failed:notApplied") }
    return now
}
/// 能连上端口就算在。
func probe(_ job: Job) throws -> Any {
    let (host, port) = (try job.text("host"), job.data["port"] as? Int ?? 0)
    guard port > 0, let port = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else { return false }
    let (link, done) = (NWConnection(host: NWEndpoint.Host(host), port: port, using: .tcp), DispatchSemaphore(value: 0))
    var yes = false
    link.stateUpdateHandler = { state in
        switch state {
        case .ready: yes = true; done.signal()
        case .failed, .waiting: done.signal()
        default: break
        }
    }
    link.start(queue: .global())
    _ = done.wait(timeout: .now() + min(job.data["seconds"] as? Double ?? 3, 30))
    link.cancel()
    return yes
}
