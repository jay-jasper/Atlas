import AppKit

struct Listening {
    var pid: Int32
    var user = ""
    var ports: Set<Int> = []
    var everyone = false
}
/// `lsof -F`：每行第一个字母说这行是什么。
func listening() throws -> [Listening] {
    // 没有任何监听时 lsof 返回 1，不是出错
    let done = try run("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-FpLn"])
    var all: [Listening] = []
    for line in done.out.split(separator: "\n") {
        let rest = String(line.dropFirst())
        switch line.first {
        case "p": all.append(Listening(pid: Int32(rest) ?? 0))
        case "L": all[all.count - 1].user = rest
        case "n":
            guard let colon = rest.lastIndex(of: ":"), let port = Int(rest[rest.index(after: colon)...]) else { continue }
            all[all.count - 1].ports.insert(port)
            if rest.hasPrefix("*") { all[all.count - 1].everyone = true }
        default: break
        }
    }
    if all.isEmpty && !done.err.isEmpty { throw Problem(done.err) }
    return all
}
func folder(_ pid: Int32) -> String? {
    var info = proc_vnodepathinfo()
    let size = Int32(MemoryLayout<proc_vnodepathinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &info, size) == size else { return nil }
    return withUnsafePointer(to: &info.pvi_cdir.vip_path) { $0.withMemoryRebound(to: CChar.self, capacity: Int(MAXPATHLEN)) { String(cString: $0) } }
}
once([
    "list": { _ in
        let found = try listening()
        let lines = found.isEmpty ? "" : try run("/bin/ps", ["-ww", "-o", "pid=,args=", "-p", found.map { "\($0.pid)" }.joined(separator: ",")]).out
        var commands: [Int32: String] = [:]
        for line in lines.split(separator: "\n") {
            let parts = line.trimmingCharacters(in: .whitespaces).split(separator: " ", maxSplits: 1)
            if parts.count == 2, let pid = Int32(parts[0]) { commands[pid] = String(parts[1]) }
        }
        return found.map { one in
            let program = (path(one.pid) as NSString).lastPathComponent
            let app = owner(one.pid)
            return [
                "pid": one.pid, "started": started(one.pid), "user": one.user, "mine": one.user == NSUserName(), "ports": one.ports.sorted(), "everyone": one.everyone,
                "name": program, "command": commands[one.pid] ?? "", "folder": folder(one.pid) ?? "", "app": app?.localizedName ?? "", "icon": picture(app?.icon, 32) ?? "",
            ] as [String: Any]
        }
    },
    "end": { args in try end(args) },
])
