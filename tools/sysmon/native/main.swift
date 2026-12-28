import AppKit
import IOKit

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

// MARK: 风扇，只读
final class Fans {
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
    init?() {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSMC"))
        guard service != 0, IOServiceOpen(service, mach_task_self_, 0, &port) == KERN_SUCCESS else { return nil }
        IOObjectRelease(service)
    }
    private func ask(_ input: Key) -> Key? {
        var (input, output, size) = (input, Key(), MemoryLayout<Key>.stride)
        guard size == 80, IOConnectCallStructMethod(port, 2, &input, size, &output, &size) == KERN_SUCCESS, output.result == 0 else { return nil }
        return output
    }
    private func read(_ name: String) -> (type: String, bytes: [UInt8])? {
        var key = Key()
        key.key = name.utf8.reduce(0) { $0 << 8 | UInt32($1) }
        key.command = 9
        guard let about = ask(key) else { return nil }
        key.info.size = about.info.size
        key.command = 5
        guard let found = ask(key) else { return nil }
        let type = String(decoding: withUnsafeBytes(of: about.info.type.bigEndian, Array.init), as: UTF8.self)
        return (type, Array(withUnsafeBytes(of: found.bytes, Array.init).prefix(Int(about.info.size))))
    }
    func speeds() -> [Int] {
        guard let count = read("FNum")?.bytes.first else { return [] }
        return (0..<Int(min(count, 8))).compactMap { n in
            guard let (type, bytes) = read("F\(n)Ac") else { return nil }
            if type == "flt ", bytes.count == 4 { return Int(bytes.withUnsafeBytes { $0.loadUnaligned(as: Float.self) }) }
            return bytes.count >= 2 ? (Int(bytes[0]) << 8 | Int(bytes[1])) >> 2 : nil
        }
    }
}
let fans = Fans()

// MARK: 进程
func processes() throws -> [[String: Any]] {
    let lines = try must("/bin/ps", ["-Aceo", "pid=,pcpu=,rss=,uid=,comm="]).split(separator: "\n")
    let all = lines.compactMap { line -> (pid: Int32, cpu: Double, memory: Double, uid: UInt32, name: String)? in
        let parts = line.split(separator: " ", maxSplits: 4, omittingEmptySubsequences: true)
        guard parts.count == 5, let pid = Int32(parts[0]), let cpu = Double(parts[1]), let rss = Double(parts[2]), let uid = UInt32(parts[3]) else { return nil }
        var usage = rusage_info_v4()
        let known = withUnsafeMutablePointer(to: &usage) { $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) } } == 0
        return (pid, cpu, known ? Double(usage.ri_phys_footprint) : rss * 1024, uid, String(parts[4]))
    }
    let busy = Set(all.sorted { $0.cpu > $1.cpu }.prefix(40).map(\.pid)).union(all.sorted { $0.memory > $1.memory }.prefix(40).map(\.pid))
    return all.filter { busy.contains($0.pid) }.map { one in
        let app = owner(one.pid)
        return ["pid": one.pid, "started": started(one.pid), "cpu": one.cpu, "memory": one.memory, "mine": one.uid == getuid(), "name": one.name, "app": app?.localizedName ?? "", "icon": picture(app?.icon, 32) ?? ""]
    }
}

if CommandLine.arguments.count > 1 { once(["processes": { _ in try processes() }, "end": { try end($0) }]) }

var last: (at: Date, disk: (read: Double, write: Double), network: (down: Double, up: Double))?
func sample() {
    let (now, disks, net) = (Date(), disk(), network())
    let cores = cores()
    defer { last = (now, disks, net) }
    guard let last else { return }
    // 睡醒以后第一次隔得太久，不算
    let seconds = now.timeIntervalSince(last.at)
    guard seconds > 0.2, seconds < 60 else { return }
    let speed = { (new: Double, old: Double) in max(0, new - old) / seconds }
    let home = URL(fileURLWithPath: NSHomeDirectory())
    let space = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey])
    tell([
        "cpu": cores.reduce(0, +) / Double(max(cores.count, 1)), "cores": cores, "gpu": gpu().map { $0 as Any } ?? NSNull(), "memory": memory(),
        "read": speed(disks.read, last.disk.read), "write": speed(disks.write, last.disk.write), "down": speed(net.down, last.network.down), "up": speed(net.up, last.network.up),
        "free": Double(space?.volumeAvailableCapacityForImportantUsage ?? 0), "size": Double(space?.volumeTotalCapacity ?? 0), "fans": fans?.speeds() ?? [],
    ] as [String: Any])
}
var timer: Timer?
func every(_ seconds: Double) {
    timer?.invalidate()
    timer = .scheduledTimer(withTimeInterval: seconds, repeats: true) { _ in sample() }
    timer?.tolerance = seconds / 5
}
listen { message in
    if let seconds = message["every"] as? Double { every(max(1, seconds)) }
    sample()
}
sample()
every(10)
stay()
