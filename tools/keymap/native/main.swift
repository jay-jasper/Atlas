import AppKit
import Carbon
import IOKit.hid
import IOKit.hidsystem

if CommandLine.arguments.dropFirst().first != "stay" { once(["apps": { _ in appList() }]) }

// MARK: 大写锁定先变成 F18，系统自己的改键，不装驱动。别人设的改键留着
let (caps, f18) = (0x7_0000_0039, 0x7_0000_006D)
let name = "UserKeyMapping" as CFString
let (from, to) = ("HIDKeyboardModifierMappingSrc", "HIDKeyboardModifierMappingDst")
func remap(_ yes: Bool) {
    let old = IOHIDEventSystemClientCopyProperty(hidClient, name) as? [[String: Int]] ?? []
    let others = old.filter { $0[from] != caps || $0[to] != f18 }
    guard yes || others.count != old.count else { return }
    // 用户已经用别的办法改了大写锁定，就不抢
    if yes, others.contains(where: { $0[from] == caps }) { return tell(["problem": say("大写锁定已经被别的软件改成别的键了，先在那边关掉", "Another app already remaps Caps Lock. Turn it off there first")]) }
    IOHIDEventSystemClientSetProperty(hidClient, name, (others + (yes ? [[from: caps, to: f18]] : [])) as CFArray)
}
func toggleCaps() {
    _ = withKeyboard { connect -> Bool? in
        var state = false
        IOHIDGetModifierLockState(connect, Int32(kIOHIDCapsLockState), &state)
        IOHIDSetModifierLockState(connect, Int32(kIOHIDCapsLockState), !state)
        return true
    }
}

var options: [String: Any] = [:]
var stopped = false
var on: Bool { options["on"] as? Bool ?? false && !stopped }
let mods: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
let hyper: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
/// 正按着大写锁定：什么时候按下的，按着时有没有用过别的键。
var held: (at: Date, used: Bool)?
var swallowed = Set<Int64>()

let tap = Tap([.keyDown, .keyUp, .flagsChanged]) { type, event in
    let key = event.getIntegerValueField(.keyboardEventKeycode)
    let plain = event.flags.intersection(mods)
    // ⌃⌥⌘⎋：出了问题时马上全部停用
    if type == .keyDown, key == 53, plain == [.maskControl, .maskAlternate, .maskCommand] {
        stopped = true
        apply()
        tell(["stopped": true])
        return nil
    }
    if key == 79, options["caps"] as? Bool ?? true {
        if type == .keyDown { if held == nil { held = (Date(), false) } }
        if type == .keyUp, let was = held {
            held = nil
            if !was.used, Date().timeIntervalSince(was.at) < 0.35 {
                switch options["tap"] as? String ?? "caps" {
                case "caps": toggleCaps()
                case "esc": press(53)
                case "source":
                    // 换到下一个输入法，和系统的“选择下一个输入法”一样
                    let all = Source.all
                    if let n = all.firstIndex(where: { $0.id == Source.now.id }), all.count > 1 { TISSelectInputSource(all[(n + 1) % all.count].ref) }
                default: break
                }
            }
        }
        return nil
    }
    if type == .keyUp, swallowed.remove(key) != nil { return nil }
    if held != nil {
        held?.used = true
        let extra = options["hold"] as? String == "control" ? CGEventFlags.maskControl : hyper
        if type == .keyDown, extra == hyper, let app = (options["apps"] as? [String: String])?["\(key)"] {
            if event.getIntegerValueField(.keyboardEventAutorepeat) == 0 { openApp(app) }
            swallowed.insert(key)
            return nil
        }
        event.flags.insert(extra)
        return event
    }
    guard type != .flagsChanged else { return event }
    for rule in options["swaps"] as? [[String: Any]] ?? [] {
        guard let a = rule["from"] as? [String: Int], let b = rule["to"] as? [String: Int], let app = rule["app"] as? String, app.isEmpty || app == front.id,
              a["key"] == Int(key), UInt64(a["flags"] ?? 0) == plain.rawValue else { continue }
        event.setIntegerValueField(.keyboardEventKeycode, value: Int64(b["key"] ?? 0))
        event.flags = event.flags.subtracting(mods).union(CGEventFlags(rawValue: UInt64(b["flags"] ?? 0)))
        return event
    }
    return event
}
func karabiner() -> Bool { (try? run("/usr/bin/pgrep", ["-xi", "karabiner-core-service|karabiner_grabber"]))?.code == 0 }
func apply() {
    if on, karabiner() {
        tap.on = false
        remap(false)
        return tell(["problem": say("Karabiner 正在改键，这里先不改，免得打架", "Karabiner is already remapping keys, so this stays off to avoid a fight")])
    }
    held = nil
    tap.on = on
    remap(on && tap.on && options["caps"] as? Bool ?? true)
}
onLeave { remap(false) }
listen { message in
    options = message
    stopped = false
    allowed(apply)
}
// 刚启动、意外退出又启动，都要工具再说一遍设置
tell(["ready": true])
stay()
