import AppKit
import IOKit
import IOKit.ps

// MARK: 处理器和显卡
var before: [[UInt32]] = []
/// 每个核心从上次到现在忙了多少，百分比。
func cores() -> [Double] {
    var (count, info, size) = (natural_t(0), processor_info_array_t?.none, mach_msg_type_number_t(0))
    guard host_processor_info(mach_host_self(), PROCESSOR_CPU_LOAD_INFO, &count, &info, &size) == KERN_SUCCESS, let info else { return [] }
    defer { vm_deallocate(mach_task_self_, vm_address_t(bitPattern: info), vm_size_t(size) * 4) }
    let now = (0..<Int(count)).map { core in (0..<4).map { UInt32(bitPattern: info[core * 4 + $0]) } }
    defer { before = now }
    guard before.count == now.count else { return now.map { _ in 0 } }
    return zip(now, before).map { new, old in
        let spent = zip(new, old).map { Double($0 &- $1) }
        let all = spent.reduce(0, +)
        return all > 0 ? 100 * (1 - spent[Int(CPU_STATE_IDLE)] / all) : 0
    }
}
func services(_ name: String, _ use: ([String: Any]) -> Void) {
    var list = io_iterator_t()
    guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching(name), &list) == KERN_SUCCESS else { return }
    defer { IOObjectRelease(list) }
    while case let service = IOIteratorNext(list), service != 0 {
        defer { IOObjectRelease(service) }
        var values: Unmanaged<CFMutableDictionary>?
        if IORegistryEntryCreateCFProperties(service, &values, kCFAllocatorDefault, 0) == KERN_SUCCESS, let all = values?.takeRetainedValue() as? [String: Any] { use(all) }
    }
}
func gpu() -> Double? {
    var busiest: Double?
    services("IOAccelerator") { all in
        let use = (all["PerformanceStatistics"] as? [String: Any])?["Device Utilization %"] as? Double
        busiest = [busiest, use].compactMap { $0 }.max()
    }
    return busiest
}

// MARK: 内存，和"活动监视器"同一个算法
func number<T>(_ name: String, _ start: T) -> T? {
    var (value, size) = (start, MemoryLayout<T>.size)
    return sysctlbyname(name, &value, &size, nil, 0) == 0 ? value : nil
}
func memory() -> [String: Any] {
    var (stats, count) = (vm_statistics64(), mach_msg_type_number_t(MemoryLayout<vm_statistics64>.size / MemoryLayout<integer_t>.size))
    let done = withUnsafeMutablePointer(to: &stats) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &count) } }
    guard done == KERN_SUCCESS else { return [:] }
    let page = Double(vm_kernel_page_size)
    let used = Double(stats.internal_page_count) - Double(stats.purgeable_count) + Double(stats.wire_count) + Double(stats.compressor_page_count)
    let swap = number("vm.swapusage", xsw_usage())
    return ["used": used * page, "all": Double(ProcessInfo.processInfo.physicalMemory), "compressed": Double(stats.compressor_page_count) * page, "swap": Double(swap?.xsu_used ?? 0),
            "pressure": Int(number("kern.memorystatus_vm_pressure_level", Int32(1)) ?? 1)]
}

// MARK: 磁盘和网络，都是开机以来的总数，两次相减
func disk() -> (read: Double, write: Double) {
    var total = (0.0, 0.0)
    services("IOBlockStorageDriver") { all in
        let stats = all["Statistics"] as? [String: Any]
        total.0 += stats?["Bytes (Read)"] as? Double ?? 0
        total.1 += stats?["Bytes (Write)"] as? Double ?? 0
    }
    return total
}
func network() -> (down: Double, up: Double) {
    var (query, size) = ([CTL_NET, PF_ROUTE, 0, 0, NET_RT_IFLIST2, 0], 0)
    guard sysctl(&query, 6, nil, &size, nil, 0) == 0 else { return (0, 0) }
    var bytes = [UInt8](repeating: 0, count: size)
    guard sysctl(&query, 6, &bytes, &size, nil, 0) == 0 else { return (0, 0) }
    var total = (0.0, 0.0)
    bytes.withUnsafeBytes { all in
        var at = 0
        while at + MemoryLayout<if_msghdr>.size <= size {
            let head = all.loadUnaligned(fromByteOffset: at, as: if_msghdr.self)
            if Int32(head.ifm_type) == RTM_IFINFO2, at + MemoryLayout<if_msghdr2>.size <= size {
                let one = all.loadUnaligned(fromByteOffset: at, as: if_msghdr2.self)
                var name = [CChar](repeating: 0, count: Int(IF_NAMESIZE))
                if_indextoname(UInt32(one.ifm_index), &name)
                // 只算网线、Wi-Fi 和手机网络；VPN 的流量也从这里走，再加就重了
                if ["en", "pdp_ip"].contains(where: String(cString: name).hasPrefix) {
                    total.0 += Double(one.ifm_data.ifi_ibytes)
                    total.1 += Double(one.ifm_data.ifi_obytes)
                }
            }
            guard head.ifm_msglen > 0 else { break }
            at += Int(head.ifm_msglen)
        }
    }
    return total
}

/// 每条连接收了多少，加起来。和系统的 `nettop` 同一个来源，不要权限。
/// 为什么要它：有的系统上（见过 macOS 27.3 的 Wi-Fi）网卡的接收计数停着不动，哪个接口、哪种问法都一样，只有这里在涨。
/// 是没公开的框架，加载不到就还用网卡的。只取字节数，不看连到哪。
final class Flows {
    private typealias Source = UnsafeRawPointer
    private typealias Done = @convention(block) () -> Void
    private let queue = DispatchQueue(label: "flows")
    private var ask: (@escaping Done) -> Void = { $0() }
    private var each: [Source: Double] = [:]
    private var sum = 0.0
    /// 第一轮读到的是以前累计的，不算这会儿收的。
    private var settled = false
    init?() {
        let library = dlopen("/System/Library/PrivateFrameworks/NetworkStatistics.framework/NetworkStatistics", RTLD_NOW)
        func find<T>(_ name: String, _: T.Type) -> T? { dlsym(library, name).map { unsafeBitCast($0, to: T.self) } }
        guard library != nil,
              let create = find("NStatManagerCreate", (@convention(c) (CFAllocator?, DispatchQueue, @escaping @convention(block) (Source?, UnsafeRawPointer?) -> Void) -> UnsafeRawPointer?).self),
              let tcp = find("NStatManagerAddAllTCP", (@convention(c) (UnsafeRawPointer) -> Void).self),
              let udp = find("NStatManagerAddAllUDP", (@convention(c) (UnsafeRawPointer) -> Void).self),
              let counts = find("NStatSourceSetCountsBlock", (@convention(c) (Source, @escaping @convention(block) (CFDictionary?) -> Void) -> Void).self),
              let removed = find("NStatSourceSetRemovedBlock", (@convention(c) (Source, @escaping Done) -> Void).self),
              let query = find("NStatManagerQueryAllSources", (@convention(c) (UnsafeRawPointer, @escaping Done) -> Void).self),
              let manager = create(nil, queue, { [weak self] source, _ in
                  guard let source else { return }
                  counts(source) { about in
                      guard let self, let about = about as? [String: Any] else { return }
                      // 电脑自己和自己说话的不在这三样里
                      let now = ["rxWiFiBytes", "rxWiredBytes", "rxCellularBytes"].reduce(0) { $0 + ((about[$1] as? NSNumber)?.doubleValue ?? 0) }
                      if self.settled { self.sum += max(0, now - (self.each[source] ?? 0)) }
                      self.each[source] = now
                  }
                  removed(source) { self?.each[source] = nil }
              }) else { return nil }
        ask = { query(manager, $0) }
        tcp(manager)
        udp(manager)
        _ = total()
        queue.sync { settled = true }
    }
    /// 开始看到现在一共收了多少。
    func total() -> Double {
        let answered = DispatchSemaphore(value: 0)
        ask { answered.signal() }
        _ = answered.wait(timeout: .now() + 0.3)
        return queue.sync { sum }
    }
}
var flows: Flows?
var triedFlows = false

// MARK: 温度、功率、风扇，都从 SMC 读，只读
final class SMC {
    struct Key {
        var key: UInt32 = 0
        var version: (UInt8, UInt8, UInt8, UInt8, UInt16) = (0, 0, 0, 0, 0)
        var limit: (UInt16, UInt16, UInt32, UInt32, UInt32) = (0, 0, 0, 0, 0)
        var info: (size: UInt32, type: UInt32, attributes: UInt8) = (0, 0, 0)
        var padding: UInt16 = 0
        var result: UInt8 = 0
        var status: UInt8 = 0
        var command: UInt8 = 0
        var data32: UInt32 = 0
        var bytes: (UInt64, UInt64, UInt64, UInt64) = (0, 0, 0, 0)
    }
    private var port = io_connect_t()
    /// 每样多大、什么格式，问一次就记住，以后每次少问一半。
    private var known: [UInt32: (size: UInt32, type: String)] = [:]
    /// 处理器各处的传感器。每种芯片的编号都不一样，所以按开头找。
    private var heats: [UInt32] = []
    init?() {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSMC"))
        guard service != 0, IOServiceOpen(service, mach_task_self_, 0, &port) == KERN_SUCCESS else { return nil }
        IOObjectRelease(service)
        #if arch(arm64)
        let starts = ["Tp", "Te"]
        #else
        let starts = ["TC"]
        #endif
        let count = read(SMC.code("#KEY"))?.bytes.reduce(UInt32(0)) { $0 << 8 | UInt32($1) } ?? 0
        heats = (0..<min(count, 10_000)).compactMap { n in
            var key = Key()
            (key.command, key.data32) = (8, n)
            return ask(key)?.key
        }.filter { starts.contains(String(SMC.text($0).prefix(2))) }
    }
    private static func code(_ name: String) -> UInt32 { name.utf8.reduce(0) { $0 << 8 | UInt32($1) } }
    private static func text(_ code: UInt32) -> String { String(decoding: withUnsafeBytes(of: code.bigEndian, Array.init), as: UTF8.self) }
    private func ask(_ input: Key) -> Key? {
        var (input, output, size) = (input, Key(), MemoryLayout<Key>.stride)
        guard size == 80, IOConnectCallStructMethod(port, 2, &input, size, &output, &size) == KERN_SUCCESS, output.result == 0 else { return nil }
        return output
    }
    private func read(_ code: UInt32) -> (type: String, bytes: [UInt8])? {
        var key = Key()
        key.key = code
        if known[code] == nil {
            key.command = 9
            guard let about = ask(key) else { return nil }
            known[code] = (about.info.size, SMC.text(about.info.type))
        }
        let (size, type) = known[code]!
        key.info.size = size
        key.command = 5
        guard let found = ask(key) else { return nil }
        return (type, Array(withUnsafeBytes(of: found.bytes, Array.init).prefix(Int(size))))
    }
    private func value(_ code: UInt32) -> Double? {
        guard let (type, bytes) = read(code) else { return nil }
        if type == "flt ", bytes.count == 4 { return Double(bytes.withUnsafeBytes { $0.loadUnaligned(as: Float.self) }) }
        guard bytes.count >= 2 else { return nil }
        let whole = Int(bytes[0]) << 8 | Int(bytes[1])
        return type == "sp78" ? Double(Int16(truncatingIfNeeded: whole)) / 256 : type == "fpe2" ? Double(whole >> 2) : nil
    }
    func fans() -> [Int] {
        guard let count = read(SMC.code("FNum"))?.bytes.first else { return [] }
        return (0..<Int(min(count, 8))).compactMap { value(SMC.code("F\($0)Ac")).map { Int($0) } }
    }
    /// 处理器最热的一处。没接上的传感器会报 0 或者负数，不算。
    func heat() -> Double? { heats.compactMap(value).filter { $0 > 10 && $0 < 130 }.max() }
    /// 整机现在用多少瓦。
    func power() -> Double? { value(SMC.code("PSTR")).flatMap { $0 > 0 && $0 < 2000 ? $0 : nil } }
}
let smc = SMC()

// MARK: 电池
/// 没有电池的电脑是 `nil`。只读登记处，一次不到一毫秒，可以常读。
func battery() -> [String: Any]? {
    guard let b = Entry.all("AppleSmartBattery").first, b.bool("BatteryInstalled") || b.int("DesignCapacity") != nil else { return nil }
    let inside = b["BatteryData"] as? [String: Any] ?? [:]
    let number = { (key: String) in b.int(key) ?? (inside[key] as? NSNumber)?.intValue }
    let (volts, amps) = (Double(number("Voltage") ?? 0) / 1000, Double(number("InstantAmperage") ?? number("Amperage") ?? 0) / 1000)
    var out: [String: Any] = ["cycles": number("CycleCount") ?? 0, "watts": volts * amps, "plugged": b.bool("ExternalConnected"), "charging": b.bool("IsCharging")]
    if let t = number("Temperature") { out["heat"] = Double(t) / 100 }
    if let full = number("NominalChargeCapacity") ?? number("AppleRawMaxCapacity"), let first = number("DesignCapacity") { (out["full"], out["first"]) = (full, first) }
    if let most = number("DesignCycleCount9C") { out["most"] = most }
    if let w = (IOPSCopyExternalPowerAdapterDetails()?.takeRetainedValue() as? [String: Any])?[kIOPSPowerAdapterWattsKey] as? Int { out["adapter"] = w }
    if let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(), let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef],
       let one = list.compactMap({ IOPSGetPowerSourceDescription(info, $0)?.takeUnretainedValue() as? [String: Any] }).first(where: { $0[kIOPSTypeKey] as? String == kIOPSInternalBatteryType }) {
        out["level"] = one[kIOPSCurrentCapacityKey] as? Int ?? 0
        let left = one[b.bool("IsCharging") ? kIOPSTimeToFullChargeKey : kIOPSTimeToEmptyKey] as? Int ?? -1
        if left > 0 { out["left"] = left }
    }
    return out
}
/// 系统设置里显示的那个百分比和状态，只能问它自己。一次要近 0.1 秒处理器时间，打开电源页时才问。
func health() throws -> [String: Any] {
    let text = try must("/usr/sbin/system_profiler", ["SPPowerDataType", "-json"])
    let parts = (try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])?["SPPowerDataType"] as? [[String: Any]] ?? []
    guard let info = parts.compactMap({ $0["sppower_battery_health_info"] as? [String: Any] }).first else { return [:] }
    let words = ["Good": say("正常", "Normal"), "Normal": say("正常", "Normal"), "Fair": say("建议维修", "Service recommended"), "Poor": say("建议维修", "Service recommended"), "Check Battery": say("建议维修", "Service recommended")]
    var out: [String: Any] = [:]
    if let most = (info["sppower_battery_health_maximum_capacity"] as? String).flatMap({ Int($0.filter(\.isNumber)) }) { out["health"] = most }
    if let condition = info["sppower_battery_health"] as? String { out["condition"] = words[condition] ?? condition }
    return out
}

// MARK: 程序
/// 图标只在第一次见到时给，以后只说编号。
private var shown = Set<String>()
/// 上次列的时候每个进程一共用了多少处理器时间，两次相减就是这几秒的。
private var spent: [Int32: (time: Double, wrote: Double)] = [:]
private var listed: Date?
/// 上次问 `ps` 得到的别的用户的进程。
private var strangers: (at: Date, all: [One]) = (.distantPast, [])
private let tick: Double = { var base = mach_timebase_info(); mach_timebase_info(&base); return Double(base.numer) / Double(base.denom) / 1e9 }()
/// 这台电脑上的所有进程和各是谁的。
func everyone() -> [(pid: Int32, uid: UInt32)] {
    var (query, size) = ([CTL_KERN, KERN_PROC, KERN_PROC_ALL, 0], 0)
    guard sysctl(&query, 4, nil, &size, nil, 0) == 0 else { return [] }
    // 问大小和真的读之间可能又多了几个
    size += 32 * MemoryLayout<kinfo_proc>.stride
    var all = [kinfo_proc](repeating: kinfo_proc(), count: size / MemoryLayout<kinfo_proc>.stride)
    guard sysctl(&query, 4, &all, &size, nil, 0) == 0 else { return [] }
    return all.prefix(size / MemoryLayout<kinfo_proc>.stride).map { ($0.kp_proc.p_pid, $0.kp_eproc.e_ucred.cr_uid) }
}
func usage(_ pid: Int32) -> (time: Double, memory: Double, wrote: Double)? {
    var usage = rusage_info_v4()
    guard withUnsafeMutablePointer(to: &usage, { $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) } }) == 0 else { return nil }
    return (Double(usage.ri_user_time + usage.ri_system_time) * tick, Double(usage.ri_phys_footprint), Double(usage.ri_diskio_byteswritten))
}
/// `write` 是每秒往磁盘写多少，只有自己的进程读得到。
typealias One = (pid: Int32, cpu: Double, memory: Double, uid: UInt32, name: String, write: Double)
/// `ps` 有系统给的特权，别的用户的进程只能问它；它一次全列要几十毫秒，所以自己的进程自己算，别人的隔一次问一次，只有第一次没有上回可减时才全问它。
func processes() throws -> [One] {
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
/// 应用的进程全给，合成一行时才加得对；别的只给最忙的。
func programs() throws -> [String: Any] {
    let running = Dictionary(NSWorkspace.shared.runningApplications.filter { $0.bundleURL?.pathExtension == "app" }.map { ($0.processIdentifier, $0) }, uniquingKeysWith: { one, _ in one })
    let all = try processes().map { one -> (pid: Int32, cpu: Double, memory: Double, uid: UInt32, name: String, app: Int32, write: Double) in
        let app = responsible.map { $0(one.pid) } ?? owner(one.pid)?.processIdentifier ?? 0
        return (one.pid, one.cpu, one.memory, one.uid, one.name, running[app] == nil ? 0 : app, one.write)
    }
    let busy = Set(all.sorted { $0.cpu > $1.cpu }.prefix(40).map(\.pid)).union(all.sorted { $0.memory > $1.memory }.prefix(40).map(\.pid)).union(all.filter { $0.write > 0 }.sorted { $0.write > $1.write }.prefix(10).map(\.pid))
    var icons: [String: String] = [:]
    let apps = Set(all.map(\.app)).compactMap { running[$0] }.map { app -> [String: Any] in
        let (pid, name) = (app.processIdentifier, app.localizedName ?? "")
        let icon = app.bundleIdentifier ?? name
        if shown.insert(icon).inserted { icons[icon] = picture(app.icon, 40) }
        return ["pid": pid, "started": started(pid), "mine": info(pid)?.pbi_uid == getuid() && !guarded(pid, app: pid), "name": name, "icon": icon]
    }
    return ["programs": all.filter { $0.app > 0 || busy.contains($0.pid) }.map { ["pid": $0.pid, "started": started($0.pid), "cpu": $0.cpu, "memory": $0.memory, "mine": $0.uid == getuid() && !guarded($0.pid, app: $0.app), "name": $0.name, "app": $0.app, "write": $0.write] }, "apps": apps, "icons": icons]
}
/// 请整个应用退出，和用户按 ⌘Q 一样，它还能问要不要保存。参数和 `end` 一样。
func quit(_ args: [String]) throws -> Bool {
    guard args.count >= 2, let pid = Int32(args[0]), started(pid) == args[1], let app = NSRunningApplication(processIdentifier: pid) else { return true }
    guard args.last == "force" ? app.forceTerminate() : app.terminate() else { throw Problem("系统没让 Atlas 结束它", "macOS didn’t let Atlas quit it") }
    for _ in 0..<60 {
        if started(pid) != args[1] { return true }
        usleep(50_000)
    }
    return false
}

if CommandLine.arguments.count > 1 { once([
    "end": { try mayTouch($0); return try end($0) }, "quit": { try mayTouch($0); return try quit($0) }, "slow": slow, "reveal": reveal, "check": { _ in try check() }, "health": { _ in try health() },
    "battery-settings": { _ in NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Battery-Settings.extension")!) },
]) }

// MARK: 小窗里才要的
/// 这台电脑在自己家网络里的地址。
func address() -> String? {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0 else { return nil }
    defer { freeifaddrs(list) }
    for one in sequence(first: list, next: { $0?.pointee.ifa_next }).compactMap({ $0?.pointee }) {
        guard let at = one.ifa_addr, at.pointee.sa_family == AF_INET, one.ifa_flags & UInt32(IFF_RUNNING) != 0, String(cString: one.ifa_name).hasPrefix("en") else { continue }
        var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        guard getnameinfo(at, socklen_t(at.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
        let found = String(cString: text)
        if !found.hasPrefix("169.254.") { return found }
    }
    return nil
}
/// 接在这台电脑上的硬盘。网络上的不看：对方不在时会一直等。
func disks() -> [[String: Any]] {
    let keys: Set<URLResourceKey> = [.volumeNameKey, .volumeIsLocalKey, .volumeTotalCapacityKey, .volumeAvailableCapacityKey, .volumeAvailableCapacityForImportantUsageKey]
    return (FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: [.volumeIsLocalKey], options: .skipHiddenVolumes) ?? []).compactMap { url in
        guard (try? url.resourceValues(forKeys: [.volumeIsLocalKey]))?.volumeIsLocal == true, let about = try? url.resourceValues(forKeys: keys), let size = about.volumeTotalCapacity, size > 0 else { return nil }
        // 不是 APFS 的盘没有第一个数，报 0
        let free = max(about.volumeAvailableCapacityForImportantUsage ?? 0, Int64(about.volumeAvailableCapacity ?? 0))
        return ["name": about.volumeName ?? url.lastPathComponent, "free": free, "size": size]
    }
}

// MARK: 多久取一次
/// 慢的几样：读一次要多久才值得，由工具说；没说的不读。磁盘剩余最费时间，总是一分钟一次。
let readers: [String: () -> Any?] = ["gpu": gpu, "heat": { smc?.heat() }, "power": { smc?.power() }, "fans": { smc?.fans() }, "battery": battery, "address": address, "disks": disks, "space": {
    let about = try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey])
    return [Double(about?.volumeAvailableCapacityForImportantUsage ?? 0), Double(about?.volumeTotalCapacity ?? 0)]
}]
var plan = (every: 10.0, slow: ["space": 60.0], list: 0.0)
var slow: [String: (at: Date, value: Any?)] = [:]
/// 屏幕黑着或锁着：只留十秒一次的，给历史和提醒用。
var (asleep, locked) = (false, false)
var dark: Bool { asleep || locked }
/// 五分钟没人碰电脑。菜单栏里的数没人在看，也慢下来。
var idle = false
func nobody() -> Bool { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!) > 300 }

var last: (at: Date, disk: (read: Double, write: Double), network: (down: Double, up: Double))?
func sample() {
    let alone = nobody()
    if alone != idle { idle = alone; pace() }
    let (now, disks) = (Date(), disk())
    var net = network()
    if let flows { net.down = flows.total() }
    let cores = cores()
    defer { last = (now, disks, net) }
    guard let last else { return }
    // 睡醒以后第一次隔得太久，不算
    let seconds = now.timeIntervalSince(last.at)
    guard seconds > 0.2, seconds < 60 else { return }
    // 一直在发却什么也没收到，是计数坏了
    if !triedFlows, net.up - last.network.up > 4096, net.down == last.network.down {
        (triedFlows, flows) = (true, Flows())
        if let flows { net.down = flows.total() }
    }
    for (name, every) in plan.slow where !dark && now.timeIntervalSince(slow[name]?.at ?? .distantPast) > every - 0.3 { slow[name] = (now, readers[name]?()) }
    let speed = { (new: Double, old: Double) in max(0, new - old) / seconds }
    let read = { (name: String) -> Any in slow[name]?.value ?? NSNull() }
    let space = slow["space"]?.value as? [Double]
    tell([
        "cpu": cores.reduce(0, +) / Double(max(cores.count, 1)), "cores": cores, "memory": memory(),
        "read": speed(disks.read, last.disk.read), "write": speed(disks.write, last.disk.write), "down": speed(net.down, last.network.down), "up": speed(net.up, last.network.up),
        "free": space?[0] ?? 0, "size": space?[1] ?? 0, "gpu": read("gpu"), "heat": read("heat"), "power": read("power"), "battery": read("battery"), "fans": slow["fans"]?.value ?? [Int](), "address": read("address"), "disks": slow["disks"]?.value ?? [Any](),
    ] as [String: Any])
}
/// 第一次要画几十个图标，另开一条线，别让取样等着。
let lister = DispatchQueue(label: "list")
func list() {
    lister.async { do { tell(try programs()) } catch { tell(["failed": explain(error)]) } }
}
var timers: [Timer] = []
func pace() {
    timers.forEach { $0.invalidate() }
    // 省电模式下，没开窗口就别取那么勤
    let every = dark || idle && plan.every >= 2 ? 10 : ProcessInfo.processInfo.isLowPowerModeEnabled && plan.every >= 2 ? max(5, plan.every) : plan.every
    timers = [.scheduledTimer(withTimeInterval: every, repeats: true) { _ in sample() }]
    if plan.list > 0, !dark { timers.append(.scheduledTimer(withTimeInterval: plan.list, repeats: true) { _ in list() }) }
    timers.forEach { $0.tolerance = $0.timeInterval / 5 }
}
listen { message in
    plan = (max(1, message["every"] as? Double ?? 10), (message["slow"] as? [String: Double] ?? [:]).merging(["space": 60]) { mine, _ in mine }, message["list"] as? Double ?? 0)
    // 不要了的别留着旧数
    slow = slow.filter { plan.slow[$0.key] != nil }
    pace()
    sample()
    if plan.list > 0 { list() }
}
for (name, off) in [(NSWorkspace.screensDidSleepNotification, true), (NSWorkspace.screensDidWakeNotification, false)] {
    NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: .main) { _ in
        asleep = off
        pace()
    }
}
for (name, off) in [("com.apple.screenIsLocked", true), ("com.apple.screenIsUnlocked", false)] {
    DistributedNotificationCenter.default().addObserver(forName: .init(name), object: nil, queue: .main) { _ in
        locked = off
        pace()
    }
}
NotificationCenter.default.addObserver(forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { _ in pace() }
// 这台电脑读得到哪几样，读不到的界面上完全不出现
tell(["has": [("gpu", gpu() != nil), ("heat", smc?.heat() != nil), ("power", smc?.power() != nil), ("fans", smc?.fans().isEmpty == false), ("battery", battery() != nil)].filter(\.1).map(\.0)])
sample()
pace()
stay()
