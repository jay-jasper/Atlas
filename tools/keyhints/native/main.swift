import AppKit

switch CommandLine.arguments.dropFirst().first {
case "stay": break
case "check": tell(checkRules()); exit(0)
case "draw": draw(Array(CommandLine.arguments.dropFirst(2)))
default:
    once(menuJobs.merging([
        "menus": findableMenus,
        "system": { _ in
            var finder = Finder()
            return systemKeys().map { ["path": "system \($0.id)", "titles": [say("系统", "System"), $0.name], "keys": $0.keys, "on": $0.code != 0xFFFF, "checked": false, "find": finder.names([say("系统", "System"), $0.name])] as [String: Any] }
        },
        "press": { args in
            try needAccess()
            guard let one = systemKeys().first(where: { "\($0.id)" == args.first }) else { throw Problem("这个快捷键关掉了", "This shortcut is turned off") }
            // 等搜索面板收起来，焦点回到原来的应用
            usleep(150_000)
            one.run()
            return true
        },
    ]) { $1 })
}

let board = Board()
let window = Cover(.zero, level: .statusBar)
let glass = NSVisualEffectView()
(glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
glass.layer?.cornerRadius = 18
glass.layer?.masksToBounds = true
board.autoresizingMask = [.width, .height]
glass.addSubview(board)
window.contentView = glass
window.hasShadow = true

var options: [String: Any] = [:]
var trigger = Trigger()
var round = 0
var started = false

/// 等着出来，或者已经开着。平时每按一个键都会走到 `cancel`，没事就什么都不做。
var busy = false
func cancel() {
    guard busy else { return }
    (busy, round) = (false, round + 1)
    window.orderOut(nil)
    wheel.on = false
}
func show(_ app: NSRunningApplication, _ items: [MenuItem]) {
    guard !items.isEmpty else { return cancel() }
    let pins = (options["pins"] as? [String: [String]])?[app.bundleIdentifier ?? ""] ?? []
    let lines = items.map { one in Line(title: one.title, group: one.titles[0], full: one.titles.joined(separator: " › "), keys: one.keys, on: one.on) { one.element.act(kAXPressAction) } }
    board.groups = grouped(lines + systemLines(), pins: pins)
    let screen = mouseScreen.visibleFrame
    let size = board.arrange(CGSize(width: screen.width * 0.92, height: screen.height * 0.86))
    window.setFrame(CGRect(x: screen.midX - size.width / 2, y: screen.midY - size.height / 2, width: size.width, height: size.height), display: true)
    board.frame = glass.bounds
    board.needsDisplay = true
    window.orderFrontRegardless()
}
board.picked = { line in
    cancel()
    if line.on { line.run() }
}

func wait(_ hold: Double) {
    guard let app = front.app else { return }
    (busy, round) = (true, round + 1)
    let mine = round
    wheel.on = true // 按着 ⌘ 滚是在缩放，不出来
    DispatchQueue.main.asyncAfter(deadline: .now() + hold * 0.6) {
        guard mine == round else { return }
        DispatchQueue.global(qos: .userInteractive).async {
            let from = Date()
            let items = menus(app, only: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + max(0, hold * 0.4 - Date().timeIntervalSince(from))) { if mine == round { show(app, items) } }
        }
    }
}
let keys = Tap([.flagsChanged, .keyDown, .leftMouseDown, .rightMouseDown]) { type, event in
    if type == .flagsChanged {
        let mods = Mods(event.flags)
        let said = trigger.flags(mods, at: ProcessInfo.processInfo.systemUptime)
        // 开着时再按 ⇧、⌥、⌃：只亮对得上的，不收
        if window.isVisible, mods.contains(.command) { board.mods = mods } else if case let .wait(hold) = said { wait(hold) } else { cancel() }
        return event
    }
    // 点在板子上的交给板子
    if type != .keyDown, window.isVisible, window.frame.contains(NSEvent.mouseLocation) { return event }
    _ = trigger.other()
    cancel()
    return event
}
/// 平时不听滚轮，等着出来和开着时才听。
let wheel = Tap([.scrollWheel]) { _, event in
    guard window.isVisible, board.plan.more else { _ = trigger.other(); cancel(); return event }
    board.scroll(event)
    return nil
}
listen { message in
    options = message
    let hold = message["hold"] as? Double ?? 1
    if trigger.hold != hold || trigger.double != (message["way"] as? String == "double") {
        trigger = Trigger(double: message["way"] as? String == "double", hold: hold)
        cancel()
    }
    if started { return keys.on = hold > 0 }
    guard hold > 0 else { return }
    started = true
    allowed { keys.on = trigger.hold > 0 }
}
front.changed.append(cancel)
stay()
