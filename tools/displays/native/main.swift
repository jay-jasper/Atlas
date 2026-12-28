import AppKit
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

final class Display {
    let (id, key, name, inside): (CGDirectDisplayID, String, String, Bool)
    /// 系统能直接调的（内建屏、苹果的显示器），显示器自带通道，都不行就用软件调暗。
    enum Way { case system, channel(Channel), soft }
    var way = Way.soft
    var values: [String: Double] = [:]
    var most: [String: Int] = [:]
    init(_ screen: NSScreen) {
        id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID ?? 0
        name = screen.localizedName
        inside = CGDisplayIsBuiltin(id) != 0
        key = (CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue()).flatMap { CFUUIDCreateString(nil, $0) as String? } ?? "\(id)"
    }
    /// 慢，不在主线程叫。
    func probe() {
        var now: Float = 0
        if getLight?(id, &now) == 0 { way = .system; values["light"] = Double(now); return }
        if !inside, let channel = Channel(id), let light = channel.read(codes["light"]!) {
            way = .channel(channel)
            (values["light"], most["light"]) = (Double(light.now) / Double(light.most), light.most)
            for (name, code) in codes where name != "light" { if let v = channel.read(code) { (values[name], most[name]) = (Double(v.now) / Double(v.most), v.most) } }
            return
        }
        values["light"] = values["light"] ?? 1
    }
    private var waiting: [String: Double] = [:]
    func set(_ what: String, _ value: Double) {
        let value = min(max(value, 0), 1)
        guard values[what] != nil else { return }
        values[what] = value
        switch way {
        case .system: _ = setLight?(id, Float(value))
        case .soft:
            // 全黑就看不见怎么调回来了
            let top = Float(0.15 + 0.85 * value)
            CGSetDisplayTransferByFormula(id, 0, top, 1, 0, top, 1, 0, top, 1)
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
    var story: [String: Any] {
        let how: String
        switch way { case .system: how = "system"; case .channel: how = "channel"; case .soft: how = "soft" }
        return ["key": key, "name": name, "inside": inside, "how": how, "values": values]
    }
}
var displays: [Display] = []
/// 用户在这里调过的，屏幕醒来以后再设一遍：很多显示器会忘。
var chosen: [String: [String: Double]] = [:]
func look(again: Bool = false) {
    let found = NSScreen.screens.map(Display.init)
    Channel.line.async {
        found.forEach { $0.probe() }
        DispatchQueue.main.async {
            displays = found
            if again { for one in displays { for (what, value) in chosen[one.key] ?? [:] where abs((one.values[what] ?? value) - value) > 0.01 || one.story["how"] as? String == "soft" { one.set(what, value) } } }
            tell(["displays": displays.map(\.story)])
        }
    }
}
if CommandLine.arguments.dropFirst().first == "show" {
    _ = NSApplication.shared
    let found = NSScreen.screens.map(Display.init)
    found.forEach { $0.probe() }
    tell(found.map(\.story))
    exit(0)
}
let hint = Hint(size: 15)
var tap: Tap?
/// 亮度键调鼠标所在的那块屏。内建屏交给系统，它自己有提示。
func underMouse() -> Display? {
    guard let screen = NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }) else { return nil }
    let id = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
    return displays.first { $0.id == id }
}
func nudge(_ up: Bool, fine: Bool) -> Bool {
    guard let one = underMouse(), !one.inside, let now = one.values["light"] else { return false }
    let next = min(max(now + (up ? 1 : -1) * (fine ? 1.0 / 64 : 1.0 / 16), 0), 1)
    one.set("light", next)
    chosen[one.key, default: [:]]["light"] = next
    if let screen = NSScreen.screens.first(where: { $0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID == one.id }) {
        hint.show(say("亮度 \(Int((next * 100).rounded()))%", "Brightness \(Int((next * 100).rounded()))%"), center: NSPoint(x: screen.frame.midX, y: screen.frame.minY + screen.frame.height * 0.12))
    }
    tell(["displays": displays.map(\.story)])
    return true
}
func keys(_ on: Bool) {
    guard on, tap == nil else { tap?.on = on; return }
    allowed {
        tap = Tap([CGEventType(rawValue: 14)!, .keyDown]) { type, event in
            if type == .keyDown {
                let code = event.getIntegerValueField(.keyboardEventKeycode)
                guard code == 144 || code == 145 else { return event }
                return nudge(code == 144, fine: event.flags.contains([.maskShift, .maskAlternate])) ? nil : event
            }
            guard let e = NSEvent(cgEvent: event), e.subtype.rawValue == 8 else { return event }
            let (key, state) = (e.data1 >> 16 & 0xFFFF, e.data1 >> 8 & 0xFF)
            guard key == 2 || key == 3 else { return event }
            if state == 0x0A { return nudge(key == 2, fine: event.flags.contains([.maskShift, .maskAlternate])) ? nil : event }
            // 抬起也要一起拦，不然系统只收到一半
            return underMouse().map { !$0.inside } == true ? nil : event
        }
        tap?.on = true
    }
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
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in soon() }
onLeave { CGDisplayRestoreColorSyncSettings() }
listen { message in
    if let kept = message["chosen"] as? [String: [String: Double]] { chosen = kept; look(again: true) }
    if let on = message["keys"] as? Bool { keys(on) }
    if message["look"] != nil { look() }
    if let key = message["key"] as? String, let what = message["what"] as? String, let value = message["value"] as? Double {
        displays.first { $0.key == key }?.set(what, value)
        chosen[key, default: [:]][what] = value
    }
}
stay()
