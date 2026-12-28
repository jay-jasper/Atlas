import AppKit

if CommandLine.arguments.dropFirst().first != "stay" {
    once([
        "windows": { _ in
            try needAccess()
            return allWindows().map { ["id": $0.id, "title": $0.title, "app": $0.app.localizedName ?? "", "icon": picture($0.app.icon, 32) ?? "", "minimized": $0.minimized] as [String: Any] }
        },
        "raise": { args in
            try needAccess()
            guard let window = allWindows().first(where: { "\($0.id)" == args.first }) else { throw Problem("这个窗口关掉了", "That window is closed") }
            args.last == "close" ? window.close() : window.raise()
            return true
        },
    ])
}
var options: [String: Any] = [:]
let view = StripWindow()
var list: [AppWindow] = []
var chosen = 0
var open = false

func select(_ n: Int) {
    guard !list.isEmpty else { return }
    chosen = (n + list.count) % list.count
    view.strip.chosen = chosen
    view.strip.needsDisplay = true
}
func start(_ back: Bool, _ same: Bool) {
    list = allWindows().filter { !same || $0.app == front.app }
    guard !list.isEmpty else { return }
    open = true
    // 第一个是现在这个，直接指到上一个用的
    chosen = back ? list.count - 1 : min(1, list.count - 1)
    let mine = Date()
    opened = mine
    // 按一下就松手的，不闪出来
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
        guard open, opened == mine else { return }
        let screen = mouseScreen.visibleFrame
        view.show(list, chosen: chosen, most: screen.width * 0.9) { CGPoint(x: screen.midX - $0.width / 2, y: screen.midY - $0.height / 2) }
    }
}
var opened = Date()
func finish(_ go: Bool) {
    guard open else { return }
    open = false
    view.hide()
    if go, list.indices.contains(chosen) { list[chosen].raise() }
}
view.strip.pick = { chosen = $0; finish(true) }
view.strip.hover = { if $0 != chosen { select($0) } }

let mods: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
var hold: CGEventFlags { options["key"] as? String == "cmd" ? .maskCommand : .maskAlternate }
let tap = Tap([.keyDown, .flagsChanged]) { type, event in
    let (key, flags) = (event.getIntegerValueField(.keyboardEventKeycode), event.flags.intersection(mods))
    if type == .flagsChanged {
        if open, !flags.contains(hold) { finish(true) }
        return event
    }
    let same = key == 50 // ⌥` 只看这个应用的
    if key == 48 || same, flags.subtracting(.maskShift) == hold {
        let back = flags.contains(.maskShift)
        open ? select(chosen + (back ? -1 : 1)) : start(back, same)
        return open ? nil : event
    }
    guard open else { return event }
    switch key {
    case 53: finish(false)
    case 123, 126: select(chosen - 1)
    case 124, 125: select(chosen + 1)
    case 36, 49: finish(true)
    case 13: // W 关掉这个窗口
        list[chosen].close()
        list.remove(at: chosen)
        if list.isEmpty { finish(false) } else {
            view.strip.cards.remove(at: chosen)
            select(min(chosen, list.count - 1))
        }
    default: break
    }
    return nil
}
listen { message in
    options = message
    allowed { tap.on = options["on"] as? Bool ?? false }
}
stay()
