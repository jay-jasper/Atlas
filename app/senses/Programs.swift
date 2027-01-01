// 谁最忙，和动别的程序：请它退出、让它慢点。哪些不给动也在这里拦。
import AppKit

enum Programs {
    /// 这个进程是替哪个应用干活的。浏览器的网页进程由系统启动，光看上一级找不到，要问系统。
    private static let responsible = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid").map { unsafeBitCast($0, to: (@convention(c) (pid_t) -> pid_t).self) }

    // MARK: 哪些不给动
    /// 自己和上面每一级：Atlas 就在里面，结束哪一个，工具自己都会没了。
    private static let family: Set<Int32> = {
        var (all, next) = (Set<Int32>(), getpid())
        while next > 1, all.insert(next).inserted { next = Int32(info(next)?.pbi_ppid ?? 0) }
        return all
    }()
    /// 系统自己的程序。系统带的应用（备忘录、邮件）不在这几个地方，用户可以退。
    static func systemPath(_ path: String) -> Bool {
        let short = path.replacingOccurrences(of: "/System/Volumes/Preboot/Cryptexes/OS", with: "")
        return ["/System/Library/", "/usr/libexec/", "/usr/sbin/", "/sbin/"].contains(where: short.hasPrefix)
    }
    /// `app` 是它替哪个应用干活，没有就是 0。网页进程放在系统的文件夹里，所以有应用的看应用。
    static func guarded(_ pid: Int32, app: Int32) -> Bool {
        let boss = app > 0 ? app : pid
        return pid <= 1 || family.contains(pid) || family.contains(boss) || family.contains(responsible?(pid) ?? 0) || systemPath(path(boss))
    }
    private static func mayTouch(_ pid: Int32) throws {
        guard !guarded(pid, app: owner(pid)?.processIdentifier ?? 0) else { throw Trouble("denied:process.guarded") }
    }

    // MARK: 列出来
    /// 上次列的时候每个进程一共用了多少处理器时间，两次相减就是这几秒的。
    private static var spent: [Int32: (time: Double, wrote: Double)] = [:]
    private static var listed: Date?
    /// 上次问 `ps` 得到的别的用户的进程。
    private static var strangers: (at: Date, all: [One]) = (.distantPast, [])
    private static let tick: Double = { var base = mach_timebase_info(); mach_timebase_info(&base); return Double(base.numer) / Double(base.denom) / 1e9 }()
    /// 这台电脑上的所有进程和各是谁的。
    private static func everyone() -> [(pid: Int32, uid: UInt32)] {
        var (query, size) = ([CTL_KERN, KERN_PROC, KERN_PROC_ALL, 0], 0)
        guard sysctl(&query, 4, nil, &size, nil, 0) == 0 else { return [] }
        // 问大小和真的读之间可能又多了几个
        size += 32 * MemoryLayout<kinfo_proc>.stride
        var all = [kinfo_proc](repeating: kinfo_proc(), count: size / MemoryLayout<kinfo_proc>.stride)
        guard sysctl(&query, 4, &all, &size, nil, 0) == 0 else { return [] }
        return all.prefix(size / MemoryLayout<kinfo_proc>.stride).map { ($0.kp_proc.p_pid, $0.kp_eproc.e_ucred.cr_uid) }
    }
    private static func usage(_ pid: Int32) -> (time: Double, memory: Double, wrote: Double)? {
        var usage = rusage_info_v4()
        guard withUnsafeMutablePointer(to: &usage, { $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) } }) == 0 else { return nil }
        return (Double(usage.ri_user_time + usage.ri_system_time) * tick, Double(usage.ri_phys_footprint), Double(usage.ri_diskio_byteswritten))
    }
    /// `write` 是每秒往磁盘写多少，只有自己的进程读得到。
    private typealias One = (pid: Int32, cpu: Double, memory: Double, uid: UInt32, name: String, write: Double)
    /// `ps` 有系统给的特权，别的用户的进程只能问它；它一次全列要几十毫秒，所以自己的进程自己算，别人的隔一次问一次，只有第一次没有上回可减时才全问它。
    private static func processes() throws -> [One] {
        let (me, now, all) = (getuid(), Date(), everyone())
        // 隔得久的是上次打开时列的，拿它减出来是这一大段的平均，不是现在
        let seconds = listed.map { now.timeIntervalSince($0) }.flatMap { $0 < 20 ? $0 : nil }
        let others = Set(all.map(\.uid)).subtracting([me]).map(String.init).joined(separator: ",")
        let mine = all.filter { $0.uid == me }.compactMap { one in usage(one.pid).map { (one.pid, $0) } }
        defer { (spent, listed) = (Dictionary(mine.map { ($0.0, ($0.1.time, $0.1.wrote)) }, uniquingKeysWith: { one, _ in one }), now) }
        let partly = seconds != nil && !others.isEmpty
        let before = spent
        func own(_ pid: Int32, _ use: (time: Double, memory: Double, wrote: Double)) -> One {
            var name = [CChar](repeating: 0, count: 64)
            proc_name(pid, &name, 64)
            let gap = max(seconds ?? 0, 0.1)
            return (pid, 100 * max(0, use.time - (before[pid]?.time ?? 0)) / gap, use.memory, me, String(cString: name), before[pid].map { max(0, use.wrote - $0.wrote) / gap } ?? 0)
        }
        if partly, now.timeIntervalSince(strangers.at) < 5 {
            let alive = Set(all.map(\.pid))
            return strangers.all.filter { alive.contains($0.pid) } + mine.map(own)
        }
        let told = try must("/bin/ps", (partly ? ["-u", others] : ["-Ae"]) + ["-co", "pid=,pcpu=,rss=,uid=,comm="]).split(separator: "\n").compactMap { line -> One? in
            let parts = line.split(separator: " ", maxSplits: 4, omittingEmptySubsequences: true)
            guard parts.count == 5, let pid = Int32(parts[0]), let cpu = Double(parts[1]), let rss = Double(parts[2]), let uid = UInt32(parts[3]) else { return nil }
            return (pid, cpu, uid == me ? usage(pid)?.memory ?? rss * 1024 : rss * 1024, uid, String(parts[4]), 0)
        }
        strangers = (now, told.filter { $0.uid != me })
        return partly ? told + mine.map(own) : told
    }
    /// 应用的进程全给，合成一行时才加得对；别的只给最忙的。只在 `Gauge` 列程序的那条线上用。
    static func list() throws -> (programs: [[String: Any]], apps: [[String: Any]], faces: [String: NSRunningApplication]) {
        let running = Dictionary(NSWorkspace.shared.runningApplications.filter { $0.bundleURL?.pathExtension == "app" }.map { ($0.processIdentifier, $0) }, uniquingKeysWith: { one, _ in one })
        let all = try processes().map { one -> (pid: Int32, cpu: Double, memory: Double, uid: UInt32, name: String, app: Int32, write: Double) in
            let app = responsible.map { $0(one.pid) } ?? owner(one.pid)?.processIdentifier ?? 0
            return (one.pid, one.cpu, one.memory, one.uid, one.name, running[app] == nil ? 0 : app, one.write)
        }
        let busy = Set(all.sorted { $0.cpu > $1.cpu }.prefix(40).map(\.pid)).union(all.sorted { $0.memory > $1.memory }.prefix(40).map(\.pid)).union(all.filter { $0.write > 0 }.sorted { $0.write > $1.write }.prefix(10).map(\.pid))
        var faces: [String: NSRunningApplication] = [:]
        let apps = Set(all.map(\.app)).compactMap { running[$0] }.map { app -> [String: Any] in
            let (pid, name) = (app.processIdentifier, app.localizedName ?? "")
            let icon = app.bundleIdentifier ?? name
            faces[icon] = app
            return ["pid": pid, "started": started(pid), "mine": info(pid)?.pbi_uid == getuid() && !guarded(pid, app: pid), "name": name, "icon": icon]
        }
        return (all.filter { $0.app > 0 || busy.contains($0.pid) }.map { ["pid": $0.pid, "started": started($0.pid), "cpu": $0.cpu, "memory": $0.memory, "mine": $0.uid == getuid() && !guarded($0.pid, app: $0.app), "name": $0.name, "app": $0.app, "write": $0.write] }, apps, faces)
    }

    // MARK: 动它
    private static func one(_ data: [String: Any]) -> (pid: Int32, started: String)? {
        guard let pid = (data["pid"] as? Int).flatMap(Int32.init(exactly:)), pid > 1, let at = data["started"] as? String, !at.isEmpty else { return nil }
        return (pid, at)
    }
    /// 请它退出。`app` 是整个应用，和用户按 ⌘Q 一样，它还能问要不要保存；不是就发信号。最多等三秒，还在就是 `false`。
    static func quit(_ job: Job) throws -> Any {
        guard let one = Self.one(job.data) else { throw Trouble("gone:") }
        // 已经没了，或者编号给了别的程序
        guard started(one.pid) == one.started else { return true }
        try mayTouch(one.pid)
        let force = job.data["force"] as? Bool ?? false
        if job.data["app"] as? Bool == true {
            guard let app = NSRunningApplication(processIdentifier: one.pid) else { return true }
            guard force ? app.forceTerminate() : app.terminate() else { throw Trouble("denied:process") }
        } else if kill(one.pid, force ? SIGKILL : SIGTERM) != 0 {
            if errno == ESRCH { return true }
            throw Trouble("denied:process")
        }
        for _ in 0..<60 {
            if started(one.pid) != one.started { return true }
            usleep(50_000)
        }
        return false
    }
    /// 放到后台那一档，让着别的程序跑；或者放回来。返回动了几个。
    static func slow(_ job: Job) throws -> Any {
        let (all, on) = ((job.data["all"] as? [[String: Any]] ?? []).compactMap(one).filter { started($0.pid) == $0.started }, job.data["on"] as? Bool ?? false)
        if on { try all.forEach { try mayTouch($0.pid) } }
        return all.filter { setpriority(PRIO_DARWIN_PROCESS, id_t($0.pid), on ? PRIO_DARWIN_BG : 0) == 0 }.count
    }
}
