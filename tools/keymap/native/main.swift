import AppKit
import Carbon
import IOKit.hid
import IOKit.hidsystem

if CommandLine.arguments.dropFirst().first != "stay" { once(["apps": { _ in appList() }, "check": { _ in check() }, "faces": { args in try faces(args.first ?? NSTemporaryDirectory()) }]) }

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
/// 按键映射这一样开没开。防误按和重复字各管各的，不用打开它。
var on: Bool { options["on"] as? Bool ?? false && !stopped }
/// 现在真的在改键：别的软件也在改时先不改。
var mapping = false
let mods: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
let hyper: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
/// 正按着大写锁定：什么时候按下的，按着时有没有用过别的键。
var held: (at: Date, used: Bool)?
var swallowed = Set<Int64>()

// MARK: 防误按和重复字，判断在 Rules.swift

var keeper = Keeper()
var echo = Echo()
let card = Card()
/// 手按的。别的软件自己发的按键常常很密，也不会误按，都不管。
func byHand(_ event: CGEvent) -> Bool { event.getIntegerValueField(.eventSourceUnixProcessID) == 0 }
/// `raw` 是手按的键，`event` 是换过以后的。返回 `nil` 是拦下了。
func keep(_ event: CGEvent, raw: Int64) -> CGEvent? {
    guard !keeper.idle, byHand(event) else { return event }
    let code = event.getIntegerValueField(.keyboardEventKeycode)
    // 换过键的，事件里的字还是原来那个，只能看键码
    let text = code == raw ? NSEvent(cgEvent: event)?.charactersIgnoringModifiers ?? "" : ""
    let what = guarded(text, code: code, command: event.flags.intersection(mods) == .maskCommand)
    let app = front.id
    switch keeper.down(what, key: raw, app: app, at: ProcessInfo.processInfo.systemUptime, again: event.getIntegerValueField(.keyboardEventAutorepeat) != 0) {
    case .pass:
        if keeper.now == nil { card.hide() }
        return event
    case .release:
        card.hide()
        return event
    case .swallow: return nil
    case .ask(let what, let how):
        card.show(what, how, app: front.app?.localizedName ?? "", seconds: how == .hold ? Keeper.hold : Keeper.twice)
        guard how == .hold else { return nil }
        DispatchQueue.main.asyncAfter(deadline: .now() + Keeper.hold) {
            guard keeper.full(front.id, at: ProcessInfo.processInfo.systemUptime) else { return }
            card.hide()
            press(CGKeyCode(code), .maskCommand)
        }
        return nil
    }
}

let tap = Tap([.keyDown, .keyUp, .flagsChanged]) { type, event in
    let key = event.getIntegerValueField(.keyboardEventKeycode)
    let plain = event.flags.intersection(mods)
    if type != .flagsChanged, echo.gap > 0, byHand(event), let at = NSEvent(cgEvent: event)?.timestamp {
        let fine = type == .keyDown ? echo.down(key, at: at, again: event.getIntegerValueField(.keyboardEventAutorepeat) != 0) : echo.up(key, at: at)
        if !fine { return nil }
    }
    if type == .flagsChanged, !plain.contains(.maskCommand), keeper.now?.how == .hold { keeper.letGo(); card.hide() }
    if type == .keyUp, keeper.up(key) {
        if keeper.now == nil { card.hide() }
        return nil
    }
    let next = changed(type, event, key, plain)
    return type == .keyDown ? next.flatMap { keep($0, raw: key) } : next
}
/// 按键映射。返回 `nil` 是这一下已经用掉了。
func changed(_ type: CGEventType, _ event: CGEvent, _ key: Int64, _ plain: CGEventFlags) -> CGEvent? {
    // ⌃⌥⌘⎋：出了问题时马上全部停用
    if type == .keyDown, key == 53, plain == [.maskControl, .maskAlternate, .maskCommand] {
        stopped = true
        apply()
        tell(["stopped": true])
        return nil
    }
    guard mapping else { return event }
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
        let what = type == .keyDown ? chord(key, hyper: extra == hyper, apps: options["apps"] as? [String: String] ?? [:], runs: options["runs"] as? [Int] ?? []) : .pass
        if what != .pass {
            // 按着不放只算一次。是哪条命令只有工具知道，这里只说按了哪个键
            if event.getIntegerValueField(.keyboardEventAutorepeat) == 0 {
                if case .open(let app) = what { openApp(app) } else { tell(["run": key]) }
            }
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
    let other = on && karabiner()
    if other { tell(["problem": say("Karabiner 正在改键，这里先不改，免得打架", "Karabiner is already remapping keys, so this stays off to avoid a fight")]) }
    mapping = on && !other
    let safe = stopped ? nil : options["keep"] as? [String: Any]
    var next = Keeper()
    next.quit = (safe?["quit"] as? String).flatMap(Keeper.How.init) ?? .off
    next.close = (safe?["close"] as? String).flatMap(Keeper.How.init) ?? .off
    next.place = safe?["place"] as? String ?? "all"
    next.apps = Set(safe?["apps"] as? [String] ?? [])
    keeper = next
    card.hide()
    let gap = stopped ? 0 : (options["echo"] as? Double ?? 0) / 1000
    if gap != echo.gap { echo = Echo(gap: gap) }
    held = nil
    tap.on = mapping || !keeper.idle || echo.gap > 0
    remap(mapping && tap.on && options["caps"] as? Bool ?? true)
}
front.changed.append { keeper.leave(); card.hide() }
onLeave { remap(false) }
listen { message in
    options = message
    stopped = false
    allowed(apply)
}
// 刚启动、意外退出又启动，都要工具再说一遍设置
tell(["ready": true])
stay()
