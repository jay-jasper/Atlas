// 一块块显示器：亮度、对比度、音量怎么读怎么写，和到底以后的软件压暗。谁在用、按键、跟着变在 DisplayDesk.swift。
import AppKit
import IOKit

// MARK: 系统里没公开的函数，取不到就当这块屏不支持
private func load<T>(_ library: String, _ name: String, _: T.Type) -> T? {
    guard let handle = dlopen(library, RTLD_LAZY), let found = dlsym(handle, name) else { return nil }
    return unsafeBitCast(found, to: T.self)
}
private let kit = "/System/Library/Frameworks/IOKit.framework/IOKit"
private let services = "/System/Library/PrivateFrameworks/DisplayServices.framework/DisplayServices"
private typealias Move = @convention(c) (CFTypeRef, UInt32, UInt32, UnsafeMutableRawPointer, UInt32) -> IOReturn
private let makeLink = load(kit, "IOAVServiceCreateWithService", (@convention(c) (CFAllocator?, io_service_t) -> Unmanaged<CFTypeRef>?).self)
private let readLink = load(kit, "IOAVServiceReadI2C", Move.self)
private let writeLink = load(kit, "IOAVServiceWriteI2C", Move.self)
private let getLight = load(services, "DisplayServicesGetBrightness", (@convention(c) (CGDirectDisplayID, UnsafeMutablePointer<Float>) -> Int32).self)
private let setLight = load(services, "DisplayServicesSetBrightness", (@convention(c) (CGDirectDisplayID, Float) -> Int32).self)
private let describe = load("/System/Library/Frameworks/CoreDisplay.framework/CoreDisplay", "CoreDisplay_DisplayCreateInfoDictionary", (@convention(c) (CGDirectDisplayID) -> Unmanaged<CFDictionary>?).self)

/// 显示器自带的控制通道（DDC）。慢，一次几十毫秒，都放在一条队里做。
final class Channel {
    static let line = DispatchQueue(label: "ddc")
    static let codes: [String: UInt8] = ["light": 0x10, "contrast": 0x12, "volume": 0x62]
    private let link: CFTypeRef
    init?(_ id: CGDirectDisplayID) {
        guard let info = describe?(id)?.takeRetainedValue() as? [String: Any], let path = info["IODisplayLocation"] as? String,
              // …/dispext0@C0000000/IOMobileFramebufferShim，同一块屏的通道路径里有 dispext0:
              let name = path.split(separator: "/").dropLast().last?.split(separator: "@").first,
              let entry = Entry.all("DCPAVServiceProxy").first(where: { $0.text("Location") == "External" && $0.place.contains("/\(name):") }),
              let link = makeLink?(nil, entry.id)?.takeRetainedValue() else { return nil }
        self.link = link
    }
    private func send(_ body: [UInt8], reading: Bool) -> Bool {
        var packet = [UInt8(0x80 | (body.count + 1)), UInt8(reading ? 1 : 3)] + body
        packet.append(packet.reduce(0x6E ^ 0x51) { $0 ^ $1 })
        // 有的显示器第一次不理人，发两次
        var good = false
        for _ in 0..<2 {
            usleep(10_000)
            if writeLink?(link, 0x37, 0x51, &packet, UInt32(packet.count)) == kIOReturnSuccess { good = true }
        }
        return good
    }
    func read(_ code: UInt8) -> (now: Int, most: Int)? {
        for _ in 0..<4 {
            guard send([code], reading: true) else { continue }
            usleep(50_000)
            var reply = [UInt8](repeating: 0, count: 11)
            guard readLink?(link, 0x37, 0, &reply, 11) == kIOReturnSuccess, let found = Channel.parse(reply, code) else { usleep(20_000); continue }
            return found.most > 0 ? found : nil
        }
        return nil
    }
    /// 显示器的回话。对不上的是 `nil`，再问一次。
    static func parse(_ reply: [UInt8], _ code: UInt8) -> (now: Int, most: Int)? {
        guard reply.count == 11, reply[2] == 0x02, reply[3] == 0, reply[4] == code, reply[..<10].reduce(0x50, { $0 ^ $1 }) == reply[10] else { return nil }
        return (Int(reply[8]) << 8 | Int(reply[9]), Int(reply[6]) << 8 | Int(reply[7]))
    }
    @discardableResult func write(_ code: UInt8, _ value: Int) -> Bool { send([code, UInt8(value >> 8 & 255), UInt8(value & 255)], reading: false) }
}

/// 软件压暗：把系统给这块屏的颜色表整个压低，没有盖一层窗口。
/// 所以和“专注压暗”（Dimming.swift）各管各的：它在窗口后面铺暗色，不碰颜色表；最前面的窗口只受这里的影响，不会低过 `LightRules.deepest`。
/// 只在主线程上用。
enum Dim {
    /// 真的去改系统的几下。自检时换成假的。
    struct Levers {
        var read: (CGDirectDisplayID) -> [[CGGammaValue]]
        var write: (CGDirectDisplayID, [[CGGammaValue]], Double) -> Void
        var clear: () -> Void
    }
    static var levers = Levers(read: readTable, write: writeTable, clear: CGDisplayRestoreColorSyncSettings)
    /// 压暗以前的颜色表，色彩校准在里面，恢复时原样放回。只在没压着的时候读，免得越读越暗。
    private static var tables: [String: [[CGGammaValue]]] = [:]
    /// 正压着就留个记号，放在 Atlas 说的文件夹里。程序被强行结束来不及恢复的，下次启动看到它先恢复。
    private static var mark: URL?
    static var on: Bool { !tables.isEmpty }

    static func put(_ key: String, _ id: CGDirectDisplayID, _ part: Double, mark place: URL?) {
        if part > 0.999 {
            guard let table = tables.removeValue(forKey: key) else { return }
            return tables.isEmpty ? clear() : levers.write(id, table, 1)
        }
        if tables.isEmpty {
            // 记不下来就不压，免得断了以后恢复不了
            guard let place, note(place) else { return }
            mark = place
        }
        let table = tables[key] ?? levers.read(id)
        tables[key] = table
        levers.write(id, table, part)
    }
    /// 全部恢复。不看记着没有，都做一遍，所以记错了也恢复得了。
    static func clear() {
        levers.clear()
        tables = [:]
        mark.map { try? FileManager.default.removeItem(at: $0) }
        mark = nil
    }
    /// 程序要走了。没压过就别碰，颜色表可能是别的软件调的。
    static func leave() { if on { clear() } }
    /// 上次没来得及恢复的。现在正压着的不动：开始压以前已经恢复过了。
    static func recover(_ folder: URL) {
        let old = ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).filter { $0.hasSuffix(".dim") }
        guard !old.isEmpty else { return }
        if !on { levers.clear() }
        for file in old.map(folder.appendingPathComponent) where file.path != mark?.path { try? FileManager.default.removeItem(at: file) }
    }
    private static func note(_ place: URL) -> Bool {
        try? FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
        return (try? Data().write(to: place)) != nil
    }
    private static func readTable(_ id: CGDirectDisplayID) -> [[CGGammaValue]] {
        let most = CGDisplayGammaTableCapacity(id)
        let empty = [CGGammaValue](repeating: 0, count: Int(most))
        var (r, g, b, count) = (empty, empty, empty, UInt32(0))
        guard most > 1, CGGetDisplayTransferByTable(id, most, &r, &g, &b, &count) == .success, count > 1 else { return [[0, 1], [0, 1], [0, 1]] }
        return [r, g, b].map { Array($0.prefix(Int(count))) }
    }
    private static func writeTable(_ id: CGDirectDisplayID, _ table: [[CGGammaValue]], _ part: Double) {
        let all = table.map { one in one.map { $0 * CGGammaValue(part) } }
        CGSetDisplayTransferByTable(id, UInt32(all[0].count), all[0], all[1], all[2])
    }
}

final class Display {
    let (id, key, name, inside): (CGDirectDisplayID, String, String, Bool)
    /// 系统能直接调的（内建屏、苹果的显示器），显示器自带通道，都不行就用软件调暗。
    enum Way { case system, channel(Channel), soft }
    private(set) var way = Way.soft
    var values: [String: Double] = [:]
    private var most: [String: Int] = [:]
    var soft: Bool { if case .soft = way { true } else { false } }
    /// 亮度归系统管，会自己变。
    var managed: Bool { if case .system = way { true } else { false } }
    /// 值得记下来的：很多显示器断了电就忘，系统管的不会，软件压的不该记。
    var forgets: Bool { if case .channel = way { true } else { false } }
    var ground: LightRules.Ground { inside ? .inside : managed ? .apple : .outside }
    var level: LightRules.Level { .init(light: values["light"] ?? 1, dark: values["dark"] ?? 0) }
    var dimmed: Bool { LightRules.shade(level, soft: soft) < 0.999 }

    init(id: CGDirectDisplayID, key: String, name: String, inside: Bool) { (self.id, self.key, self.name, self.inside) = (id, key, name, inside) }
    convenience init(_ screen: NSScreen) {
        let id = screen.number ?? 0
        let uuid = CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue()
        self.init(id: id, key: uuid.flatMap { CFUUIDCreateString(nil, $0) as String? } ?? "\(id)", name: screen.localizedName, inside: CGDisplayIsBuiltin(id) != 0)
    }
    /// 慢，不在主线程叫。
    func probe() {
        if let now = Display.real(id) { way = .system; (values["light"], values["dark"]) = (now, 0); return }
        if !inside, let channel = Channel(id), let light = channel.read(Channel.codes["light"]!) {
            way = .channel(channel)
            (values["light"], values["dark"], most["light"]) = (Double(light.now) / Double(light.most), 0, light.most)
            for (name, code) in Channel.codes where name != "light" {
                if let v = channel.read(code) { (values[name], most[name]) = (Double(v.now) / Double(v.most), v.most) }
            }
            return
        }
        values["light"] = values["light"] ?? 1
    }
    /// 系统说的亮度；不归它管的是空的。
    private static func real(_ id: CGDirectDisplayID) -> Double? {
        var now: Float = 0
        return getLight?(id, &now) == 0 ? Double(now) : nil
    }
    var real: Double? { managed ? Display.real(id) : nil }

    private var waiting: [String: Double] = [:]
    func set(_ what: String, _ value: Double, mark: URL?) {
        guard values[what] != nil, value.isFinite else { return }
        let value = min(max(value, what == "light" ? ground.bottom : 0), 1)
        values[what] = value
        if what == "light" || what == "dark" { dim(mark: mark) }
        if what == "dark" { return }
        switch way {
        case .system: _ = setLight?(id, Float(value))
        case .soft: break
        case let .channel(channel):
            // 拖得比显示器快：只发最后一次的
            let idle = waiting.isEmpty
            waiting[what] = value
            guard idle else { return }
            Channel.line.async {
                while let (name, v) = DispatchQueue.main.sync(execute: { self.waiting.first.map { ($0.key, $0.value) } }) {
                    channel.write(Channel.codes[name]!, Int((v * Double(self.most[name] ?? 100)).rounded()))
                    DispatchQueue.main.sync { if self.waiting[name] == v { self.waiting[name] = nil } }
                }
            }
        }
    }
    /// 照现在的亮度和压暗，把画面压到该有的样子。
    func dim(mark: URL?) {
        if !soft { values["dark"] = LightRules.settled(level, ground).dark }
        Dim.put(key, id, LightRules.shade(level, soft: soft), mark: mark)
    }
    /// 压暗已经全收掉了，这边也记成没压。
    func brighten() { if soft { values["light"] = 1 } else { values["dark"] = 0 } }
    /// 重新找过屏以后，同一块屏的软件压暗接着算：硬件那边问得到，这个只有我们记着。
    func inherit(_ old: Display, mark: URL?) {
        guard soft == old.soft else { return Dim.put(key, id, 1, mark: mark) }
        if soft { values["light"] = old.values["light"] } else { values["dark"] = old.values["dark"] }
        dim(mark: mark)
    }
    var about: [String: Any] {
        let how = managed ? "system" : soft ? "soft" : "channel"
        return ["key": key, "name": name, "inside": inside, "how": how, "values": values, "bottom": ground.bottom, "low": ground.bottom + ground.slack]
    }
}
extension NSScreen {
    var number: CGDirectDisplayID? { deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID }
}
