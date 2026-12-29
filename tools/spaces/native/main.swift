// 桌面空间：有哪几个、现在在哪个、切过去。苹果没有公开的接口，读和切都用系统内部的，
// 所以每一步都核对：没动就退回系统自己的快捷键，还是没动就说做不到，不硬来。
import AppKit

@_silgen_name("CGSMainConnectionID") private func connection() -> Int32
@_silgen_name("CGSCopyManagedDisplaySpaces") private func managed(_ connection: Int32, _ display: CFString?) -> Unmanaged<CFArray>?

struct Space: Equatable {
    let id: Int, key: String, number: Int, app: String
    /// 全屏的应用占一个。
    let full: Bool
}
struct Row { let display: String, now: Int, spaces: [Space] }
/// 编号和调度中心里写的一样：几块屏连着数，全屏的不算。
func parse(_ displays: [[String: Any]], name: (Int32) -> String) -> [Row] {
    var number = 0
    return displays.map { one in
        let spaces = (one["Spaces"] as? [[String: Any]] ?? []).compactMap { space -> Space? in
            guard let id = space["id64"] as? Int else { return nil }
            let full = space["type"] as? Int == 4
            if !full { number += 1 }
            let pid = space["pid"] as? Int ?? (space["pid"] as? [Int])?.first
            // 第一个桌面没有编号
            let key = (space["uuid"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "first"
            return Space(id: id, key: key, number: full ? 0 : number, app: full ? pid.map { name(Int32($0)) } ?? "" : "", full: full)
        }
        return Row(display: one["Display Identifier"] as? String ?? "", now: (one["Current Space"] as? [String: Any])?["id64"] as? Int ?? 0, spaces: spaces)
    }
}
/// 鼠标在的那块屏。“显示器具有单独的空间”关着时只有一行，叫 Main。
func here() -> Row? {
    let all = parse(managed(connection(), nil)?.takeRetainedValue() as? [[String: Any]] ?? []) { NSRunningApplication(processIdentifier: $0)?.localizedName ?? "" }
    let screen = mouseScreen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
    let id = screen.flatMap { CGDisplayCreateUUIDFromDisplayID($0)?.takeRetainedValue() }.flatMap { CFUUIDCreateString(nil, $0) as String? }
    return all.first { $0.display == id } ?? all.first
}

// MARK: 切

/// 一次极快的程序坞轻扫，几乎没有动画。做法来自 InstantSpaceSwitcher（MIT，见 docs/NOTICES.md）。
enum Swipe {
    private static let modern = ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 27
    private static let tiny = 0.000016
    static func send(right: Bool) -> Bool { [1, 2, 4].allSatisfy { post(phase: $0, right: right) } }

    private static func field(_ number: UInt32) -> CGEventField { CGEventField(rawValue: number)! }
    private static func event(_ kind: Int64) -> CGEvent? {
        let event = CGEvent(source: nil)
        event?.setIntegerValueField(field(55), value: kind)
        return event
    }
    private static func post(phase: Int64, right: Bool) -> Bool {
        guard let event = event(30) else { return false }
        event.setIntegerValueField(field(110), value: 23)
        event.setIntegerValueField(field(132), value: phase)
        event.setIntegerValueField(field(123), value: 1)
        guard modern else {
            let sign: Double = right ? 1 : -1
            event.setDoubleValueField(field(124), value: sign * tiny)
            event.setDoubleValueField(field(129), value: sign * 2000)
            event.setDoubleValueField(field(130), value: sign * 2000)
            event.post(tap: .cgSessionEventTap)
            return true
        }
        // 27 起方向反过来，还跟着“自然滚动”变
        let natural = CFPreferencesCopyAppValue("com.apple.swipescrolldirection" as CFString, kCFPreferencesAnyApplication) as? Bool ?? true
        let sign: Double = right == natural ? -1 : 1
        let speed = phase == 4 ? sign * 9999 : 0
        event.setDoubleValueField(field(124), value: sign * tiny)
        event.setIntegerValueField(field(134), value: phase)
        event.setDoubleValueField(field(138), value: 3)
        event.setDoubleValueField(field(169), value: Double(mach_absolute_time()))
        event.setDoubleValueField(field(125), value: 0.1)
        if speed != 0 { event.setDoubleValueField(field(129), value: speed) }
        guard let whole = augmented(event, phase: phase, progress: sign * tiny, speed: speed), let companion = Self.event(29) else { return false }
        whole.post(tap: .cgSessionEventTap)
        companion.post(tap: .cgSessionEventTap)
        return true
    }
    private static func fixed(_ value: Double) -> Int32 {
        let whole = Int32(value * 65536)
        return whole == 0 && value != 0 ? (value > 0 ? 1 : -1) : whole
    }
    /// 27 的程序坞只认带着触控板原始数据的，在事件后面补上。
    private static func augmented(_ event: CGEvent, phase: Int64, progress: Double, speed: Double) -> CGEvent? {
        guard var data = event.data as Data?, data.starts(with: [0, 0, 0, 2]) else { return nil }
        let more = payload(time: event.timestamp == 0 ? mach_absolute_time() : event.timestamp, phase: phase, progress: progress, speed: speed)
        data.append(contentsOf: [UInt8(more.count >> 8), UInt8(more.count & 0xFF), UInt8(4205 >> 8), UInt8(4205 & 0xFF)])
        data.append(more)
        return CGEvent(withDataAllocator: nil, data: data as CFData)
    }
    static func payload(time: UInt64, phase: Int64, progress: Double, speed: Double) -> Data {
        var out = Data()
        func add<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { out.append(contentsOf: $0) } }
        let last = phase == 4
        // 头：时间、来源、选项、附加长度、几个事件
        add(time); add(UInt64(0)); add(UInt32(0)); add(UInt32(0)); add(UInt32(last ? 2 : 1))
        // 轻扫：长度、种类、阶段、层级；位置；方向、哪种、走了多远
        add(UInt32(40)); add(UInt32(23)); add(UInt32(phase & 0xFF) << 24); add(UInt32(0))
        add(fixed(0.1)); add(Int32(0)); add(Int32(0)); add(UInt32(0)); add(UInt16(1)); add(UInt16(3)); add(fixed(progress))
        if last { add(UInt32(28)); add(UInt32(9)); add(UInt32(0)); add(UInt32(1)); add(fixed(speed)); add(Int32(0)); add(Int32(0)) }
        return out
    }
}
/// 系统自己的“向左/向右移动一个空间”。用户关掉了就没有。
func shortcut(right: Bool) -> (key: CGKeyCode, flags: CGEventFlags)? {
    let all = CFPreferencesCopyAppValue("AppleSymbolicHotKeys" as CFString, "com.apple.symbolichotkeys" as CFString) as? [String: Any]
    let one = all?[right ? "81" : "79"] as? [String: Any]
    if one?["enabled"] as? Bool == false { return nil }
    let keys = (one?["value"] as? [String: Any])?["parameters"] as? [Int]
    guard let keys, keys.count == 3, keys[1] >= 0, keys[1] < 256 else { return (right ? 124 : 123, [.maskControl, .maskSecondaryFn, .maskNumericPad]) }
    return (CGKeyCode(keys[1]), CGEventFlags(rawValue: UInt64(keys[2])))
}

/// 往哪边走几步；不在一块屏上就没有。
func way(_ row: Row, to id: Int) -> Int? {
    guard let from = row.spaces.firstIndex(where: { $0.id == row.now }), let to = row.spaces.firstIndex(where: { $0.id == id }) else { return nil }
    return to - from
}
final class Mover {
    private var busy = false
    func go(_ id: Int) {
        guard !busy, let row = here(), let steps = way(row, to: id), steps != 0 else { return }
        guard AXIsProcessTrusted() else { return tell(["access": false]) }
        busy = true
        step(to: id, left: row.spaces.count)
    }
    /// 一次走一格，到了再走下一格：走过头会让程序坞卡住。
    private func step(to id: Int, left: Int) {
        guard left > 0, let row = here(), let steps = way(row, to: id), steps != 0 else { return end() }
        let right = steps > 0
        let next = { self.step(to: id, left: left - 1) }
        guard Swipe.send(right: right) else { return key(right, from: row.now, then: next) }
        wait(from: row.now, 0.7) { $0 ? next() : self.key(right, from: row.now, then: next) }
    }
    private func key(_ right: Bool, from: Int, then next: @escaping () -> Void) {
        guard let keys = shortcut(right: right) else { return fail() }
        press(keys.key, keys.flags)
        wait(from: from, 1.5) { $0 ? next() : self.fail() }
    }
    private func wait(from: Int, _ seconds: Double, then: @escaping (Bool) -> Void) {
        let until = Date().addingTimeInterval(seconds)
        Timer.scheduledTimer(withTimeInterval: 0.03, repeats: true) { timer in
            let moved = here()?.now != from
            guard moved || Date() > until else { return }
            timer.invalidate()
            then(moved)
        }
    }
    private func end() { busy = false; push() }
    private func fail() {
        end()
        tell(["problem": say("没切过去。在“系统设置 › 键盘 › 键盘快捷键 › 调度中心”里打开“向左/向右移动一个空间”再试", "Couldn’t switch. Turn on “Move left/right a space” in System Settings › Keyboard › Keyboard Shortcuts › Mission Control, then try again")])
    }
}

// MARK: 一直开着

let mover = Mover()
var names: [String: String] = [:]
var bar = false
var item: NSStatusItem?
/// 每块屏上一个在哪。
var before: [String: Int] = [:]
var last: [String: Int] = [:]

func title(_ space: Space, _ display: String) -> String {
    if let name = names[space.key == "first" ? "first" + display : space.key], !name.isEmpty { return name }
    return space.full ? (space.app.isEmpty ? say("全屏应用", "Full screen app") : space.app) : say("桌面 \(space.number)", "Desktop \(space.number)")
}
final class Picks: NSObject, NSMenuDelegate {
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        guard let row = here() else { return }
        for space in row.spaces {
            let one = NSMenuItem(title: title(space, row.display), action: #selector(pick), keyEquivalent: "")
            (one.target, one.tag, one.state) = (self, space.id, space.id == row.now ? .on : .off)
            menu.addItem(one)
        }
    }
    // 菜单收起来以后再切
    @objc func pick(_ one: NSMenuItem) { let id = one.tag; DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { mover.go(id) } }
}
let picks = Picks()
func push() {
    guard let row = here() else { return tell(["spaces": [], "now": 0]) }
    if let old = last[row.display], old != row.now { before[row.display] = old }
    last[row.display] = row.now
    tell(["now": row.now, "spaces": row.spaces.map { ["id": $0.id, "key": $0.key == "first" ? "first" + row.display : $0.key, "number": $0.number, "app": $0.app, "full": $0.full] as [String: Any] }])
    if bar {
        if item == nil {
            item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            let menu = NSMenu()
            menu.delegate = picks
            item?.menu = menu
        }
        item?.button?.title = row.spaces.first { $0.id == row.now }.map { String(title($0, row.display).prefix(12)) } ?? "–"
    } else if let old = item { NSStatusBar.system.removeStatusItem(old); item = nil }
}

switch CommandLine.arguments.dropFirst().first {
case "check":
    let desk = { (id: Int, uuid: String) in ["id64": id, "uuid": uuid, "type": 0] as [String: Any] }
    let rows = parse([["Display Identifier": "A", "Current Space": ["id64": 7], "Spaces": [desk(1, ""), ["id64": 5, "uuid": "x", "type": 4, "pid": 9] as [String: Any], desk(7, "b")]], ["Display Identifier": "B", "Spaces": [desk(8, "c")]]]) { "app\($0)" }
    let end = Swipe.payload(time: 1, phase: 4, progress: -0.000016, speed: 1)
    tell([rows[0].spaces.map(\.number), rows[1].spaces[0].number, rows[0].spaces[1].app, rows[0].spaces[0].key, way(rows[0], to: 1) ?? 0, way(rows[0], to: 8) == nil, Swipe.payload(time: 1, phase: 1, progress: 0, speed: 0).count, end.count, [UInt8](end[64..<68]), [UInt8](end[84..<88])] as [Any])
    exit(0)
case "look": // 只看，不切
    let row = here()
    tell(["count": row?.spaces.count ?? 0, "full": row?.spaces.filter(\.full).count ?? 0, "found": row.map { r in r.spaces.contains { $0.id == r.now } } ?? false, "left": shortcut(right: false) != nil, "right": shortcut(right: true) != nil])
    exit(0)
default: break
}
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { _ in push() }
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in push() }
listen { m in
    if let all = m["names"] as? [String: String] { names = all; push() }
    if let on = m["bar"] as? Bool { bar = on; push() }
    if m["look"] != nil { push() }
    if let id = m["go"] as? Int { mover.go(id) }
    guard let how = m["move"] as? String, let row = here(), let at = row.spaces.firstIndex(where: { $0.id == row.now }) else { return }
    switch how {
    case "left": if at > 0 { mover.go(row.spaces[at - 1].id) }
    case "right": if at + 1 < row.spaces.count { mover.go(row.spaces[at + 1].id) }
    default: if let old = before[row.display], row.spaces.contains(where: { $0.id == old }) { mover.go(old) } else { tell(["problem": say("还没有上一个桌面", "There’s no previous desktop yet")]) }
    }
}
stay()
