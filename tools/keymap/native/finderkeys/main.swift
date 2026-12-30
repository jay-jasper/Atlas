// 访达里 ⌘X 剪切、⌘V 移动、F2 改名。只换成访达自己的键：⌘C、⌥⌘V、回车，文件由访达移，所以 ⌘Z 能撤销。
// 两样都关着时工具不启动这个程序，也就不用给权限。
import AppKit
import Carbon

if CommandLine.arguments.dropFirst().first != "stay" { once(["check": { _ in checkRules() }]) }

/// 键盘上每个键是哪个字。Dvorak 之类的布局，X、C、V 不在平常的位置。
func letters() -> [Int64: Character] {
    guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
          let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return [7: "x", 8: "c", 9: "v"] }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    var found: [Int64: Character] = [:]
    for key in 0..<50 {
        var (dead, length, out) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
        // 按着 ⌘ 时是哪个字：有的布局按着 ⌘ 就换回平常的位置
        let done = data.withUnsafeBytes { UCKeyTranslate($0.bindMemory(to: UCKeyboardLayout.self).baseAddress!, UInt16(key), UInt16(kUCKeyActionDown), UInt32(cmdKey >> 8), UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &length, &out) }
        if done == noErr, length > 0, let one = String(utf16CodeUnits: out, count: length).lowercased().first, "xcv".contains(one), !found.values.contains(one) { found[Int64(key)] = one }
    }
    return found.count == 3 ? found : [7: "x", 8: "c", 9: "v"]
}

let finder = "com.apple.finder"
let system = AXUIElementCreateSystemWide()
// 访达没反应时，按键不能跟着卡住
AXUIElementSetMessagingTimeout(system, 0.25)
func place() -> Place {
    var pid: pid_t = 0
    guard let app = front.app, let typing = system.element(kAXFocusedApplicationAttribute), AXUIElementGetPid(typing, &pid) == .success, pid == app.processIdentifier,
          let focus = typing.element(kAXFocusedUIElementAttribute) else { return Place(finder: false) }
    let top = focus.element(kAXTopLevelUIElementAttribute)
    return Place(role: focus.read(kAXRoleAttribute), subrole: focus.read(kAXSubroleAttribute), top: top?.read(kAXRoleAttribute), topKind: top?.read(kAXSubroleAttribute))
}

var wants = Wants()
var keys = letters()
var cut = Cut()
var eaten = Set<Int64>()
let board = NSPasteboard.general
let hint = Hint()
var now: Double { ProcessInfo.processInfo.systemUptime }

/// 访达放上剪贴板要一点时间。只看是不是文件，不读是哪些。
func look() {
    if cut.look(board.changeCount, files: board.types?.contains(.fileURL) == true, at: now) { hint.show(say("剪好了，到要放的文件夹按 ⌘V", "Cut. Press ⌘V in the folder you want"), seconds: 1.4) }
    if cut.waiting { DispatchQueue.main.asyncAfter(deadline: .now() + 0.04, execute: look) }
}
func key(_ letter: Character) -> CGKeyCode { CGKeyCode(keys.first { $0.value == letter }?.key ?? 0) }

let tap = Tap([.keyDown, .keyUp]) { type, event in
    let code = event.getIntegerValueField(.keyboardEventKeycode)
    if type == .keyUp { return eaten.remove(code) == nil ? event : nil }
    guard front.id == finder else { return event }
    // 按住不放只算一次
    if event.getIntegerValueField(.keyboardEventAutorepeat) != 0 { return eaten.contains(code) ? nil : event }
    let flags = event.flags
    let what = does(letter: keys[code], f2: code == 120, command: flags.contains(.maskCommand), others: !flags.isDisjoint(with: [.maskShift, .maskAlternate, .maskControl]), wants: wants, holding: cut.holds(board.changeCount), place: place)
    switch what {
    case .nothing: return event
    case .forget:
        cut.clear()
        return event
    case .cut:
        cut.start(board.changeCount, at: now)
        press(key("c"), .maskCommand)
        look()
    case .paste:
        // 只移一次，再按 ⌘V 就是平常的拷贝
        cut.clear()
        press(key("v"), [.maskCommand, .maskAlternate])
    case .rename: press(36)
    }
    eaten.insert(code)
    return nil
}
DistributedNotificationCenter.default().addObserver(forName: .init(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main) { _ in keys = letters() }

listen { d in
    wants = Wants(cut: d["cut"] as? Bool ?? false, rename: d["rename"] as? Bool ?? false)
    if !wants.cut { cut.clear() }
    allowed { tap.on = wants != Wants() }
}
stay()
