// 量电脑：处理器、内存、磁盘、网速、显卡、温度、功率、风扇、电池，和谁最忙。几个工具同时听，每次只量一份；没人听就全停。
import AppKit
import IOKit
import IOKit.ps

enum Gauge {
    /// 都在这条线上，不占界面线程。量得再勤也是后台的事。
    private static let line = DispatchQueue(label: "gauge", qos: .utility)
    static let kinds: Set<String> = ["cpu", "memory", "disk", "network", "space", "gpu", "heat", "power", "fans", "battery", "address", "disks", "programs"]

    // MARK: 谁在听
    /// 一个在听的。处理器、磁盘、网速是两次相减，各减各的，隔多久听都准。
    private final class Ear {
        let job: Job, kinds: Set<String>, every: Double, slower: [String: Double]
        var base: Raw?
        var said = Date.distantPast
        /// 图标只在第一次见到时给，以后只说编号。
        var shown = Set<String>()
        init(_ job: Job, _ kinds: Set<String>, _ every: Double, _ slower: [String: Double]) { (self.job, self.kinds, self.every, self.slower) = (job, kinds, every, slower) }
        /// 这样东西隔多久才值得重读。磁盘剩多少最费时间，最多一分钟一次。
        func gap(_ kind: String) -> Double { max(slower[kind] ?? every, ["space", "disks"].contains(kind) ? 60 : 0) }
    }
    private static var ears: [Ear] = []
    private static var timer: DispatchSourceTimer?
    private static var step = 0.0
    private static var watching: [() -> Void] = []

    static func listen(_ job: Job) throws {
        let wanted = Set(job.data["kinds"] as? [String] ?? [])
        guard !wanted.isEmpty, wanted.isSubset(of: kinds) else { throw Trouble("failed:kinds") }
        let every = job.data["every"] as? Double ?? 0
        guard every >= 1 else { throw Trouble("limit:every") }
        let ear = Ear(job, wanted, every, (job.data["slower"] as? [String: Double] ?? [:]).mapValues { max(1, $0) })
        job.onStop = { line.async { leave(ear) } }
        line.async {
            guard !job.stopped else { return }
            if ears.isEmpty { open() }
            ears.append(ear)
            // 刚换了快慢的，接着上次量的减，马上就有数；头一次的，半秒后给第一个
            if last.map({ -$0.at.timeIntervalSinceNow > 0.2 && -$0.at.timeIntervalSinceNow < 60 }) == true { ear.base = last } else if ear.kinds.contains(where: counted.contains) { ear.base = raw(); last = ear.base }
            if ear.base == nil || -ear.base!.at.timeIntervalSinceNow > 0.2 { tick([ear]) } else { line.asyncAfter(deadline: .now() + 0.5) { if ears.contains(where: { $0 === ear }) { tick([ear]); step = 0; pace() } } }
            pace()
        }
    }
    private static func leave(_ ear: Ear) {
        ears.removeAll { $0 === ear }
        // 不要了的别留着旧数
        let wanted = ears.reduce(into: Set<String>()) { $0.formUnion($1.kinds) }
        kept = kept.filter { wanted.contains($0.key) }
        if ears.isEmpty { close() } else { pace() }
    }

    // MARK: 多久量一次
    /// 屏幕黑着或锁着：只留十秒一次的，给历史和提醒用。
    private static var (asleep, locked) = (false, false)
    private static var dark: Bool { asleep || locked }
    /// 五分钟没人碰电脑。菜单栏里的数没人在看，也慢下来。
    private static var idle = false
    private static func nobody() -> Bool { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!) > 300 }

    /// 省电模式下，没开窗口的就别量那么勤。
    static func paced(_ every: Double, dark: Bool, idle: Bool, saving: Bool) -> Double {
        dark || idle && every >= 2 ? max(10, every) : saving && every >= 2 ? max(5, every) : every
    }
    private static func paced(_ ear: Ear) -> Double { paced(ear.every, dark: dark, idle: idle, saving: ProcessInfo.processInfo.isLowPowerModeEnabled) }
    private static func pace() {
        guard let next = ears.map(paced).min(), next != step || timer == nil else { return }
        timer?.cancel()
        step = next
        let made = DispatchSource.makeTimerSource(queue: line)
        made.schedule(deadline: .now() + next, repeating: next, leeway: .milliseconds(Int(next * 200)))
        made.setEventHandler {
            let alone = nobody()
            if alone != idle { idle = alone; pace() }
            // 差不到半步的一起说，不为它单独醒一次
            tick(ears.filter { -$0.said.timeIntervalSinceNow > paced($0) - step / 2 })
        }
        made.resume()
        timer = made
    }
    private static func open() {
        asleep = CGDisplayIsAsleep(CGMainDisplayID()) != 0
        locked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
        idle = nobody()
        let (space, spread, own) = (NSWorkspace.shared.notificationCenter, DistributedNotificationCenter.default(), NotificationCenter.default)
        func hear(_ center: NotificationCenter, _ name: Notification.Name, _ change: @escaping () -> Void) {
            let token = center.addObserver(forName: name, object: nil, queue: nil) { _ in line.async { change(); pace() } }
            watching.append { center.removeObserver(token) }
        }
        hear(space, NSWorkspace.screensDidSleepNotification) { asleep = true }
        hear(space, NSWorkspace.screensDidWakeNotification) { asleep = false }
        hear(spread, .init("com.apple.screenIsLocked")) { locked = true }
        hear(spread, .init("com.apple.screenIsUnlocked")) { locked = false }
        hear(own, .NSProcessInfoPowerStateDidChange) {}
    }
    private static func close() {
        timer?.cancel()
        timer = nil
        watching.forEach { $0() }
        (watching, kept, flows, triedFlows) = ([], [:], nil, false)
    }

    // MARK: 量一次
    /// 都是开机以来的总数，两次相减才有意思。
    struct Raw { let at: Date, cores: [[UInt32]], disk: (read: Double, write: Double), network: (down: Double, up: Double) }
    private static let counted: Set<String> = ["cpu", "disk", "network"]
    private static var last: Raw?
    private static var flows: Flows?
    private static var triedFlows = false
    private static func raw() -> Raw {
        var net = network()
        if let flows { net.down = flows.total() }
        // 一直在发却什么也没收到，是计数坏了
        if !triedFlows, let last, net.up - last.network.up > 4096, net.down == last.network.down {
            (triedFlows, flows) = (true, Flows())
            if let flows { net.down = flows.total() }
        }
        return Raw(at: Date(), cores: ticks(), disk: disk(), network: net)
    }
    /// 上次读到的慢的几样，几个工具共用。
    private static var kept: [String: (at: Date, value: Any?)] = [:]
    private static let readers: [String: () -> Any?] = ["memory": memory, "gpu": gpu, "heat": { smc?.heat() }, "power": { smc?.power() }, "fans": { smc?.fans() ?? [] }, "battery": battery, "address": address, "disks": disks, "space": space]
    private static func read(_ kind: String, _ gap: Double) -> Any? {
        if let old = kept[kind], dark || -old.at.timeIntervalSinceNow < gap - 0.3 { return old.value }
        // 屏幕黑着时不读慢的，内存除外：历史和提醒要它
        if dark, kind != "memory" { return nil }
        if far.contains(kind) {
            ask(kind)
            return kept[kind]?.value
        }
        let value = readers[kind]?()
        kept[kind] = (Date(), value)
        return value
    }
    /// 磁盘剩多少，系统头一次要算两秒：另找一条线问，别的数照走。头一次问到了马上说。
    private static let far: Set<String> = ["space", "disks"]
    private static let farLine = DispatchQueue(label: "far", qos: .utility)
    private static var asking = Set<String>()
    private static func ask(_ kind: String) {
        guard asking.insert(kind).inserted else { return }
        farLine.async {
            let value = readers[kind]?()
            line.async {
                asking.remove(kind)
                let first = kept[kind] == nil
                guard ears.contains(where: { $0.kinds.contains(kind) }) else { return }
                kept[kind] = (Date(), value)
                if first { tick(ears.filter { $0.kinds.contains(kind) }) }
            }
        }
    }
    private static func tick(_ due: [Ear]) {
        guard !due.isEmpty else { return }
        let now = due.contains { !$0.kinds.isDisjoint(with: counted) } ? raw() : nil
        if let now { last = now }
        // 屏幕黑着时内存也要新的
        if dark { kept["memory"] = nil }
        for ear in due {
            ear.said = Date()
            var out: [String: Any] = [:]
            if let now {
                defer { ear.base = now }
                // 睡醒以后第一次隔得太久，不算
                if !ear.kinds.isDisjoint(with: counted) {
                    guard let base = ear.base, let made = spent(base, now, ear.kinds, most: max(60, ear.every * 1.5)) else { continue }
                    out = made
                }
            }
            for kind in ear.kinds where readers[kind] != nil { out[kind] = read(kind, ear.gap(kind)) ?? NSNull() }
            if !out.isEmpty { ear.job.say(out) }
        }
        let lists = dark ? [] : due.filter { $0.kinds.contains("programs") }
        if !lists.isEmpty { list(lists) }
    }
    /// 从上次到现在每秒多少。`most` 是隔多久就不算了。
    static func spent(_ old: Raw, _ new: Raw, _ kinds: Set<String>, most: Double) -> [String: Any]? {
        let seconds = new.at.timeIntervalSince(old.at)
        guard seconds > 0.2, seconds < most else { return nil }
        let speed = { (new: Double, old: Double) in max(0, new - old) / seconds }
        var out: [String: Any] = [:]
        if kinds.contains("cpu") {
            let cores = new.cores.count == old.cores.count ? zip(new.cores, old.cores).map(share) : new.cores.map { _ in 0 }
            out["cpu"] = ["all": cores.reduce(0, +) / Double(max(cores.count, 1)), "cores": cores]
        }
        if kinds.contains("disk") { out["disk"] = ["read": speed(new.disk.read, old.disk.read), "write": speed(new.disk.write, old.disk.write)] }
        if kinds.contains("network") { out["network"] = ["down": speed(new.network.down, old.network.down), "up": speed(new.network.up, old.network.up)] }
        return out
    }
    /// 一个核心忙了多少，百分比。
    private static func share(_ new: [UInt32], _ old: [UInt32]) -> Double {
        let spent = zip(new, old).map { Double($0 &- $1) }
        let all = spent.reduce(0, +)
        return all > 0 ? 100 * (1 - spent[Int(CPU_STATE_IDLE)] / all) : 0
    }
    /// 第一次要画几十个图标，另开一条线，别让别的数等着。上一次还没列完就不再排。
    private static let lister = DispatchQueue(label: "list", qos: .utility)
    private static var listing = false
    private static func list(_ due: [Ear]) {
        if listing { return }
        listing = true
        lister.async {
            defer { line.async { listing = false } }
            let found = Result { try Programs.list() }
            for ear in due where !ear.job.stopped {
                switch found {
                case .success(let found):
                    let new = found.faces.filter { ear.shown.insert($0.key).inserted }
                    ear.job.say(["programs": ["programs": found.programs, "apps": found.apps, "icons": new.compactMapValues { picture($0.icon, 40) }]])
                case .failure(let error): ear.job.say(["programs": ["failed": codeOf(error)]])
                }
            }
        }
    }
    /// 这台电脑读得到哪几样，读不到的界面上不该出现。
    static func readable() -> [String] {
        line.sync {
            let missing = [("gpu", gpu() == nil), ("heat", smc?.heat() == nil), ("power", smc?.power() == nil), ("fans", smc?.fans().isEmpty != false), ("battery", battery() == nil)].filter(\.1).map(\.0)
            return kinds.subtracting(missing).sorted()
        }
    }

    // MARK: 处理器和显卡
    static func ticks() -> [[UInt32]] {
        var (count, info, size) = (natural_t(0), processor_info_array_t?.none, mach_msg_type_number_t(0))
        guard host_processor_info(mach_host_self(), PROCESSOR_CPU_LOAD_INFO, &count, &info, &size) == KERN_SUCCESS, let info else { return [] }
        defer { vm_deallocate(mach_task_self_, vm_address_t(bitPattern: info), vm_size_t(size) * 4) }
        return (0..<Int(count)).map { core in (0..<4).map { UInt32(bitPattern: info[core * 4 + $0]) } }
    }
    private static func services(_ name: String, _ use: ([String: Any]) -> Void) {
        var list = io_iterator_t()
        guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching(name), &list) == KERN_SUCCESS else { return }
        defer { IOObjectRelease(list) }
        while case let service = IOIteratorNext(list), service != 0 {
            defer { IOObjectRelease(service) }
            var values: Unmanaged<CFMutableDictionary>?
            if IORegistryEntryCreateCFProperties(service, &values, kCFAllocatorDefault, 0) == KERN_SUCCESS, let all = values?.takeRetainedValue() as? [String: Any] { use(all) }
        }
    }
    static func gpu() -> Double? {
        var busiest: Double?
        services("IOAccelerator") { all in
            let use = (all["PerformanceStatistics"] as? [String: Any])?["Device Utilization %"] as? Double
            busiest = [busiest, use].compactMap { $0 }.max()
        }
        return busiest
    }

    // MARK: 内存，和“活动监视器”同一个算法
    private static func number<T>(_ name: String, _ start: T) -> T? {
        var (value, size) = (start, MemoryLayout<T>.size)
        return sysctlbyname(name, &value, &size, nil, 0) == 0 ? value : nil
    }
    static func memory() -> [String: Any]? {
        var (stats, count) = (vm_statistics64(), mach_msg_type_number_t(MemoryLayout<vm_statistics64>.size / MemoryLayout<integer_t>.size))
        let done = withUnsafeMutablePointer(to: &stats) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &count) } }
        guard done == KERN_SUCCESS else { return nil }
        let page = Double(vm_kernel_page_size)
        let used = Double(stats.internal_page_count) - Double(stats.purgeable_count) + Double(stats.wire_count) + Double(stats.compressor_page_count)
        let swap = number("vm.swapusage", xsw_usage())
        return ["used": used * page, "all": Double(ProcessInfo.processInfo.physicalMemory), "compressed": Double(stats.compressor_page_count) * page, "swap": Double(swap?.xsu_used ?? 0),
                "pressure": Int(number("kern.memorystatus_vm_pressure_level", Int32(1)) ?? 1)]
    }

    // MARK: 磁盘和网络
    static func disk() -> (read: Double, write: Double) {
        var total = (0.0, 0.0)
        services("IOBlockStorageDriver") { all in
            let stats = all["Statistics"] as? [String: Any]
            total.0 += stats?["Bytes (Read)"] as? Double ?? 0
            total.1 += stats?["Bytes (Write)"] as? Double ?? 0
        }
        return total
    }
    static func network() -> (down: Double, up: Double) {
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
    private static func space() -> Any? {
        let about = try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey])
        return ["free": Double(about?.volumeAvailableCapacityForImportantUsage ?? 0), "size": Double(about?.volumeTotalCapacity ?? 0)]
    }
    /// 接在这台电脑上的硬盘。网络上的不看：对方不在时会一直等。
    private static func disks() -> Any? {
        let keys: Set<URLResourceKey> = [.volumeNameKey, .volumeIsLocalKey, .volumeTotalCapacityKey, .volumeAvailableCapacityKey, .volumeAvailableCapacityForImportantUsageKey]
        return (FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: [.volumeIsLocalKey], options: .skipHiddenVolumes) ?? []).compactMap { url -> [String: Any]? in
            guard (try? url.resourceValues(forKeys: [.volumeIsLocalKey]))?.volumeIsLocal == true, let about = try? url.resourceValues(forKeys: keys), let size = about.volumeTotalCapacity, size > 0 else { return nil }
            // 不是 APFS 的盘没有第一个数，报 0
            let free = max(about.volumeAvailableCapacityForImportantUsage ?? 0, Int64(about.volumeAvailableCapacity ?? 0))
            return ["name": about.volumeName ?? url.lastPathComponent, "free": free, "size": size]
        }
    }
    /// 这台电脑在自己家网络里的地址。
    private static func address() -> Any? {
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

    // MARK: 电池
    /// 没有电池的电脑是 `nil`。只读登记处，一次不到一毫秒，可以常读。
    static func battery() -> [String: Any]? {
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
    /// 系统设置里显示的那个百分比和状态，只能问它自己。一次要近 0.1 秒处理器时间，不能常问。
    static func health() throws -> [String: Any] {
        let text = try must("/usr/sbin/system_profiler", ["SPPowerDataType", "-json"])
        let parts = (try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])?["SPPowerDataType"] as? [[String: Any]] ?? []
        guard let info = parts.compactMap({ $0["sppower_battery_health_info"] as? [String: Any] }).first else { return [:] }
        var out: [String: Any] = [:]
        if let most = (info["sppower_battery_health_maximum_capacity"] as? String).flatMap({ Int($0.filter(\.isNumber)) }) { out["percent"] = most }
        if let state = info["sppower_battery_health"] as? String { out["state"] = ["Good", "Normal"].contains(state) ? "normal" : ["Fair", "Poor", "Check Battery"].contains(state) ? "service" : state }
        return out
    }
}

/// 每条连接收了多少，加起来。和系统的 `nettop` 同一个来源，不要权限。
/// 为什么要它：有的系统上（见过 macOS 27.3 的 Wi-Fi）网卡的接收计数停着不动，哪个接口、哪种问法都一样，只有这里在涨。
/// 是没公开的框架，加载不到就还用网卡的。只取字节数，不看连到哪。
final class Flows {
    private typealias Source = UnsafeRawPointer
    private typealias Done = @convention(block) () -> Void
    private let queue = DispatchQueue(label: "flows")
    private var ask: (@escaping Done) -> Void = { $0() }
    private var end: () -> Void = {}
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
        if let destroy = find("NStatManagerDestroy", (@convention(c) (UnsafeRawPointer) -> Void).self) { end = { destroy(manager) } }
        tcp(manager)
        udp(manager)
        _ = total()
        queue.sync { settled = true }
    }
    deinit { end() }
    /// 开始看到现在一共收了多少。
    func total() -> Double {
        let answered = DispatchSemaphore(value: 0)
        ask { answered.signal() }
        _ = answered.wait(timeout: .now() + 0.3)
        return queue.sync { sum }
    }
}
