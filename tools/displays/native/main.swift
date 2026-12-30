import AppKit
import CoreAudio
import IOKit

// MARK: 系统里没公开的函数，取不到就当这块屏不支持
func load<T>(_ library: String, _ name: String, _: T.Type) -> T? {
    guard let handle = dlopen(library, RTLD_LAZY), let found = dlsym(handle, name) else { return nil }
    return unsafeBitCast(found, to: T.self)
}
let kit = "/System/Library/Frameworks/IOKit.framework/IOKit"
let services = "/System/Library/PrivateFrameworks/DisplayServices.framework/DisplayServices"
typealias Move = @convention(c) (CFTypeRef, UInt32, UInt32, UnsafeMutableRawPointer, UInt32) -> IOReturn
let makeLink = load(kit, "IOAVServiceCreateWithService", (@convention(c) (CFAllocator?, io_service_t) -> Unmanaged<CFTypeRef>?).self)
let readLink = load(kit, "IOAVServiceReadI2C", Move.self)
let writeLink = load(kit, "IOAVServiceWriteI2C", Move.self)
let getLight = load(services, "DisplayServicesGetBrightness", (@convention(c) (CGDirectDisplayID, UnsafeMutablePointer<Float>) -> Int32).self)
let setLight = load(services, "DisplayServicesSetBrightness", (@convention(c) (CGDirectDisplayID, Float) -> Int32).self)
let describe = load("/System/Library/Frameworks/CoreDisplay.framework/CoreDisplay", "CoreDisplay_DisplayCreateInfoDictionary", (@convention(c) (CGDirectDisplayID) -> Unmanaged<CFDictionary>?).self)

/// 显示器自带的控制通道（DDC）。慢，一次几十毫秒，都放在一条队里做。
final class Channel {
    static let line = DispatchQueue(label: "ddc")
    let link: CFTypeRef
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
            guard readLink?(link, 0x37, 0, &reply, 11) == kIOReturnSuccess, reply[2] == 0x02, reply[3] == 0, reply[4] == code, reply[..<10].reduce(0x50, { $0 ^ $1 }) == reply[10] else { usleep(20_000); continue }
            let most = Int(reply[6]) << 8 | Int(reply[7])
            return most > 0 ? (Int(reply[8]) << 8 | Int(reply[9]), most) : nil
        }
        return nil
    }
    @discardableResult func write(_ code: UInt8, _ value: Int) -> Bool { send([code, UInt8(value >> 8 & 255), UInt8(value & 255)], reading: false) }
}
let codes: [String: UInt8] = ["light": 0x10, "contrast": 0x12, "volume": 0x62]

/// 软件压暗：把系统给这块屏的颜色表整个压低，没有盖一层窗口。
/// 所以和“专注压暗”各管各的：它在窗口后面铺暗色，不碰颜色表；最前面的窗口只受这里的影响，不会低过 `deepest`。
enum Dim {
    /// 压暗以前的颜色表，色彩校准在里面，恢复时原样放回。只在没压着的时候读，免得越读越暗。
    private static var tables: [String: [[CGGammaValue]]] = [:]
    /// 正压着就留个记号。程序被强行结束来不及恢复的，下次启动看到它先恢复。
    private static let mark = dataFolder.appendingPathComponent("dimmed")
    static func put(_ key: String, _ id: CGDirectDisplayID, _ part: Double) {
        if part > 0.999 {
            guard let table = tables.removeValue(forKey: key) else { return }
            if tables.isEmpty { clear() } else { write(id, table, 1) }
            return
        }
        if tables[key] == nil {
            if tables.isEmpty { try? Data().write(to: mark) }
            tables[key] = read(id)
        }
        write(id, tables[key]!, part)
    }
    static func clear() {
        CGDisplayRestoreColorSyncSettings()
        tables = [:]
        try? FileManager.default.removeItem(at: mark)
    }
    static func recover() { if FileManager.default.fileExists(atPath: mark.path) { clear() } }
    private static func read(_ id: CGDirectDisplayID) -> [[CGGammaValue]] {
        let most = CGDisplayGammaTableCapacity(id)
        var (r, g, b, count) = ([CGGammaValue](repeating: 0, count: Int(most)), [CGGammaValue](repeating: 0, count: Int(most)), [CGGammaValue](repeating: 0, count: Int(most)), UInt32(0))
        guard most > 1, CGGetDisplayTransferByTable(id, most, &r, &g, &b, &count) == .success, count > 1 else { return [[0, 1], [0, 1], [0, 1]] }
        return [r, g, b].map { Array($0.prefix(Int(count))) }
    }
    private static func write(_ id: CGDirectDisplayID, _ table: [[CGGammaValue]], _ part: Double) {
        let all = table.map { $0.map { $0 * CGGammaValue(part) } }
        CGSetDisplayTransferByTable(id, UInt32(all[0].count), all[0], all[1], all[2])
    }
}

final class Display {
    let (id, key, name, inside): (CGDirectDisplayID, String, String, Bool)
    /// 系统能直接调的（内建屏、苹果的显示器），显示器自带通道，都不行就用软件调暗。
    enum Way { case system, channel(Channel), soft }
    var way = Way.soft
    var values: [String: Double] = [:]
    var most: [String: Int] = [:]
    var soft: Bool { if case .soft = way { return true } else { return false } }
    var ground: Ground { if inside { return .inside }; if case .system = way { return .apple } else { return .outside } }
    var level: Level { Level(light: values["light"] ?? 1, dark: values["dark"] ?? 0) }
    init(_ screen: NSScreen) {
        id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID ?? 0
        name = screen.localizedName
        inside = CGDisplayIsBuiltin(id) != 0
        key = (CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue()).flatMap { CFUUIDCreateString(nil, $0) as String? } ?? "\(id)"
    }
    /// 慢，不在主线程叫。
    func probe() {
        var now: Float = 0
        if getLight?(id, &now) == 0 { way = .system; (values["light"], values["dark"]) = (Double(now), 0); return }
        if !inside, let channel = Channel(id), let light = channel.read(codes["light"]!) {
            way = .channel(channel)
            (values["light"], values["dark"], most["light"]) = (Double(light.now) / Double(light.most), 0, light.most)
            for (name, code) in codes where name != "light" { if let v = channel.read(code) { (values[name], most[name]) = (Double(v.now) / Double(v.most), v.most) } }
            return
        }
        values["light"] = values["light"] ?? 1
    }
    private var waiting: [String: Double] = [:]
    func set(_ what: String, _ value: Double) {
        guard values[what] != nil, value.isFinite else { return }
        let value = min(max(value, what == "light" ? ground.bottom : 0), 1)
        values[what] = value
        if what == "light" || what == "dark" { dim() }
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
                    channel.write(codes[name]!, Int((v * Double(self.most[name] ?? 100)).rounded()))
                    DispatchQueue.main.sync { if self.waiting[name] == v { self.waiting[name] = nil } }
                }
            }
        }
    }
    /// 照现在的亮度和压暗，把画面压到该有的样子。
    func dim() {
        if !soft { values["dark"] = settled(level, ground).dark }
        Dim.put(key, id, shade(level, soft: soft))
    }
    /// 重新找过屏以后，同一块屏的软件压暗接着算：硬件那边问得到，这个只有我们记着。
    func inherit(_ old: Display) {
        guard soft == old.soft else { return Dim.put(key, id, 1) }
        if soft { values["light"] = old.values["light"] } else { values["dark"] = old.values["dark"] }
        dim()
    }
    var story: [String: Any] {
        let how: String
        switch way { case .system: how = "system"; case .channel: how = "channel"; case .soft: how = "soft" }
        return ["key": key, "name": name, "inside": inside, "how": how, "values": values, "bottom": ground.bottom, "low": ground.bottom + ground.slack]
    }
}
var displays: [Display] = []
/// 用户在这里调过的，屏幕醒来以后再设一遍：很多显示器会忘。
var chosen: [String: [String: Double]] = [:]
func look(again: Bool = false) {
    // 用户自己要重新找，多半是按过显示器上的按钮，从现在的样子重新跟
    if !again { pairs = [:] }
    let found = NSScreen.screens.map(Display.init)
    Channel.line.async {
        found.forEach { $0.probe() }
        DispatchQueue.main.async {
            let old = displays
            displays = found
            if again { for one in displays where !one.soft { for (what, value) in chosen[one.key] ?? [:] where abs((one.values[what] ?? value) - value) > 0.01 { one.set(what, value) } } }
            for one in displays { if let was = old.first(where: { $0.key == one.key }) { one.inherit(was) } }
            guardLight()
            tell(["displays": displays.map(\.story)])
        }
    }
}
if CommandLine.arguments.dropFirst().first == "check" { tell(checkRules()); exit(0) }
if CommandLine.arguments.dropFirst().first == "show" {
    _ = NSApplication.shared
    let found = NSScreen.screens.map(Display.init)
    found.forEach { $0.probe() }
    tell(found.map(\.story))
    exit(0)
}
let hint = Hint(size: 15)
var tap: Tap?
func underMouse() -> Display? {
    guard let screen = NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }) else { return nil }
    let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
    return displays.first { $0.id == id }
}
/// 用户调的，不管是按键、命令还是拖的，都从这里过。
func change(_ one: Display, _ what: String, _ value: Double) {
    one.set(what, value)
    // 软件压暗的不记：重新接上、重新打开时都是亮的
    if !one.soft, what != "dark" { chosen[one.key, default: [:]][what] = one.values[what] ?? value }
    guardLight()
    if what == "light" { pairs = one.inside ? pairs : pairs.filter { $0.key != one.key } }
}
/// 按键和命令调的：在那块屏上写现在多少，也告诉工具记下来。
func step(_ one: Display, _ what: String, to value: Double, _ words: String) {
    change(one, what, value)
    if let screen = NSScreen.screens.first(where: { $0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID == one.id }) {
        hint.show(words, center: NSPoint(x: screen.frame.midX, y: screen.frame.minY + screen.frame.height * 0.12))
    }
    tell(["displays": displays.map(\.story), "set": ["key": one.key, "what": what, "value": value] as [String: Any]])
}
func nudge(_ one: Display, _ up: Bool, fine: Bool) -> Bool {
    // 内建屏的亮度会自己变，先问现在多少
    var real: Float = 0
    if case .system = one.way, getLight?(one.id, &real) == 0 { one.values["light"] = Double(real) }
    guard one.values["light"] != nil else { return false }
    let (now, next) = (one.level, stepped(one.level, up: up, fine: fine, one.ground, soft: one.soft))
    if next.dark != now.dark { step(one, "dark", to: next.dark, next.dark > 0 ? say("再压暗 \(percent(next.dark))", "Extra dim \(percent(next.dark))") : say("亮度 \(percent(next.light))", "Brightness \(percent(next.light))")) }
    else { step(one, "light", to: next.light, say("亮度 \(percent(next.light))", "Brightness \(percent(next.light))")) }
    return true
}
func percent(_ value: Double) -> String { "\(Int((value * 100).rounded()))%" }

// MARK: 恢复
/// 软件压暗全收掉。`Dim.clear` 不管记着没有都做一遍，所以这边记错了也恢复得了。
func rescue() {
    let dimmed = displays.filter { shade($0.level, soft: $0.soft) < 0.999 }
    let next = dimmed.map { rescued($0.level, soft: $0.soft) }
    Dim.clear()
    for (one, level) in zip(dimmed, next) {
        change(one, "light", level.light)
        one.set("dark", 0)
        tell(["set": ["key": one.key, "what": "light", "value": level.light] as [String: Any]])
    }
    tell(["displays": displays.map(\.story)])
    let screen = mouseScreen.frame
    hint.show(dimmed.isEmpty ? say("现在没有压暗", "Nothing is dimmed") : say("亮度恢复了", "Brightness restored"), center: NSPoint(x: screen.midX, y: screen.minY + screen.height * 0.12), seconds: 2)
}
/// 拔了屏：剩下的也不再压着。
func unplugged() {
    guard lost(displays.map(\.key), NSScreen.screens.map { Display($0).key }) else { return }
    for one in displays { if one.soft { one.values["light"] = 1 } else { one.values["dark"] = 0 } }
    Dim.clear()
    guardLight()
    tell(["displays": displays.map(\.story)])
}
/// 系统管亮度的屏压着时，用户按了亮度键，或者自动亮度调上去了，就别再压着。没压着就不看。
var lifting: Timer?
func guardLight() {
    let pressed = displays.filter { one in if case .system = one.way { return one.level.dark > 0 } else { return false } }
    guard pressed.isEmpty != (lifting == nil) else { return }
    lifting?.invalidate()
    lifting = pressed.isEmpty ? nil : .scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
        var moved = false
        for one in displays where one.level.dark > 0 {
            var real: Float = 0
            guard case .system = one.way, getLight?(one.id, &real) == 0, !one.ground.low(Double(real)) else { continue }
            one.values["light"] = Double(real)
            one.dim()
            moved = true
        }
        if moved { tell(["displays": displays.map(\.story)]); guardLight() }
    }
    lifting?.tolerance = 0.3
}

// MARK: 音量键
/// 静音以前多大声。
var before: [String: Double] = [:]
func loudest() -> Display? {
    guard let id = Property(audioSystem, kAudioHardwarePropertyDefaultOutputDevice).read(AudioObjectID(0)), id != 0 else { return nil }
    let kind = Property(id, kAudioDevicePropertyTransportType).read(UInt32(0))
    // 先看是不是从显示器出的：多半不是，后面的就不用问了
    guard kind == kAudioDeviceTransportTypeHDMI || kind == kAudioDeviceTransportTypeDisplayPort else { return nil }
    let can = (UInt32(0)...2).contains { Property(id, kAudioDevicePropertyVolumeScalar, kAudioObjectPropertyScopeOutput, $0).writable }
    let loud = displays.filter { !$0.inside && $0.values["volume"] != nil }
    let key = speaker(device: Property(id, kAudioObjectPropertyName).text ?? "", onDisplay: true, systemCan: can, loud.map { ($0.key, $0.name) })
    return loud.first { $0.key == key }
}
/// 0 是大一点，1 是小一点，7 是静音。
func sound(_ key: Int, fine: Bool) -> Bool {
    guard let one = loudest(), let now = one.values["volume"] else { return false }
    if key == 7, now > 0 { before[one.key] = now }
    let next = key == 7 ? (now > 0 ? 0 : before[one.key] ?? 0.3) : stepped(now, up: key == 0, fine: fine)
    step(one, "volume", to: next, next == 0 ? say("静音", "Muted") : say("音量 \(percent(next))", "Volume \(percent(next))"))
    return true
}

// MARK: 听按键
var (lightKeys, soundKeys, asked) = (false, false, false)
/// 按下时接管了的，抬起也要一起拦，不然系统只收到一半。
var taken: Set<Int> = []
func keys() {
    let on = lightKeys || soundKeys
    if let tap { tap.on = on; return }
    guard on, !asked else { return }
    asked = true
    allowed {
        tap = Tap([CGEventType(rawValue: 14)!, .keyDown]) { type, event in
            let fine = event.flags.contains([.maskShift, .maskAlternate])
            /// 亮度键调鼠标所在的那块屏。内建屏交给系统，它自己有提示。
            func light(_ up: Bool) -> Bool { lightKeys && underMouse().map { !$0.inside && nudge($0, up, fine: fine) } == true }
            if type == .keyDown {
                let code = event.getIntegerValueField(.keyboardEventKeycode)
                return (code == 144 || code == 145) && light(code == 144) ? nil : event
            }
            guard let e = NSEvent(cgEvent: event), e.subtype.rawValue == 8 else { return event }
            let (key, state) = (e.data1 >> 16 & 0xFFFF, e.data1 >> 8 & 0xFF)
            guard [0, 1, 2, 3, 7].contains(key) else { return event }
            guard state == 0x0A else { return taken.remove(key) != nil ? nil : event }
            // 静音键按着不放会连着来，只算第一下
            if key == 7, e.data1 & 1 != 0 { return taken.contains(7) ? nil : event }
            let mine = key == 2 || key == 3 ? light(key == 2) : soundKeys && sound(key, fine: fine)
            if mine { taken.insert(key) } else { taken.remove(key) }
            return mine ? nil : event
        }
        tap?.on = lightKeys || soundKeys
    }
}

// MARK: 跟着内建屏
/// 每块外接屏从哪里开始跟。用户调过那一块，就从调好的样子重新开始。
var pairs: [String: Pair] = [:]
var following: Timer?
/// 用户要单独调的，不跟着内建屏，也不进“一起调”。
var apart: Set<String> = []
func follow(_ on: Bool) {
    guard on != (following != nil) else { return }
    following?.invalidate()
    (following, pairs) = (nil, [:])
    guard on else { return }
    let timer = Timer(timeInterval: 1, repeats: true) { _ in catchUp() }
    timer.tolerance = 0.3
    RunLoop.main.add(timer, forMode: .common)
    following = timer
}
func catchUp() {
    var real: Float = 0
    guard let inside = displays.first(where: \.inside), getLight?(inside.id, &real) == 0 else { return }
    let now = Double(real)
    var moved = abs((inside.values["light"] ?? now) - now) >= 0.01
    if moved { inside.values["light"] = now }
    for one in displays where !one.inside && !apart.contains(one.key) {
        guard let mine = one.values["light"] else { continue }
        guard let pair = pairs[one.key] else { pairs[one.key] = Pair(inside: now, outside: mine); continue }
        let next = pair.outside(when: now)
        guard worthMoving(from: mine, to: next) else { continue }
        one.set("light", next)
        if !one.soft { chosen[one.key, default: [:]]["light"] = next }
        tell(["set": ["key": one.key, "what": "light", "value": next] as [String: Any]])
        moved = true
    }
    if moved { tell(["displays": displays.map(\.story)]) }
}
var later: DispatchWorkItem?
func soon() {
    later?.cancel()
    let work = DispatchWorkItem { look(again: true) }
    later = work
    // 显示器刚醒时通道还没好
    DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: work)
}
_ = NSApplication.shared
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { _ in soon() }
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in unplugged(); soon() }
Dim.recover()
onLeave { Dim.clear() }
listen { message in
    if let kept = message["chosen"] as? [String: [String: Double]] { chosen = kept; look(again: true) }
    if let on = message["keys"] as? Bool { lightKeys = on }
    if let on = message["volume"] as? Bool { soundKeys = on }
    keys()
    if let on = message["follow"] as? Bool { follow(on) }
    // 命令调的是鼠标所在的那块，内建屏也算
    if let up = message["nudge"] as? Bool, underMouse().map({ nudge($0, up, fine: false) }) != true { tell(["problem": say("还没找到显示器，等几秒再试", "No display found yet. Try again in a few seconds")]) }
    if message["restore"] != nil { rescue() }
    if let keys = message["apart"] as? [String] { apart = Set(keys); pairs = pairs.filter { !apart.contains($0.key) } }
    if message["look"] != nil { look() }
    // 几块一起调的，一次全设好，跟着内建屏的那边不会看到一半
    if let all = message["all"] as? [String: Double] { for (key, value) in all { if let one = displays.first(where: { $0.key == key }) { change(one, "light", value) } } }
    if let key = message["key"] as? String, let what = message["what"] as? String, let value = message["value"] as? Double {
        if let one = displays.first(where: { $0.key == key }) { change(one, what, value) } else if what != "dark" { chosen[key, default: [:]][what] = value }
    }
}
stay()
