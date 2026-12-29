import AppKit

let words = Array(CommandLine.arguments.dropFirst())
if words.first != "stay" {
    once([
        "windows": { ignored in
            try needAccess()
            return allWindows().filter { !ignored.contains($0.app.bundleIdentifier ?? "") }.map { one in
                let name = one.app.localizedName ?? ""
                return ["id": one.id, "title": one.title, "app": name, "icon": picture(one.app.icon, 32) ?? "", "minimized": one.minimized, "find": searchable("\(one.title) \(name)") + "\n" + searchable(name)] as [String: Any]
            }
        },
        "raise": { args in
            try needAccess()
            guard let window = allWindows().first(where: { "\($0.id)" == args.first }) else { throw Problem("这个窗口关掉了", "That window is closed") }
            args.last == "close" ? window.close() : window.raise()
            return true
        },
        // 有没有小图，要看系统让不让录屏；`ask` 是用户点了才问
        "pictures": { args in args.first == "ask" ? CGRequestScreenCaptureAccess() : CGPreflightScreenCaptureAccess() },
        "check": { _ in check() },
    ])
}
var options: [String: Any] = [:]
let view = StripWindow()
/// 打开时有的全部窗口，和过滤以后的。
var all: [AppWindow] = []
var list: [AppWindow] = []
var texts: [CGWindowID: String] = [:]
var chosen = 0
var open = false
var typing = Typing()
var opened = Date()
/// 正问要不要退出哪个应用。
var quitting: NSRunningApplication?

func matches(_ one: AppWindow, _ text: String) -> Bool {
    let known = texts[one.id] ?? searchable(one.title) + "\n" + searchable(one.app.localizedName ?? "")
    texts[one.id] = known
    return known.contains(text)
}
func note() -> String {
    if let quitting { return say("再按一次 Q，退出“\(quitting.localizedName ?? "")”", "Press Q again to quit \(quitting.localizedName ?? "")") }
    if typing.busy {
        if typing.text.isEmpty { return say("找窗口：接着打字", "Find a window: keep typing") }
        return list.isEmpty ? say("没有窗口叫“\(typing.text)”", "No window matches “\(typing.text)”") : say("找：\(typing.text)", "Find: \(typing.text)")
    }
    return say("打字就能找　　W 关窗口　　M 最小化　　H 隐藏　　Q 退出", "Type to find     W close     M minimize     H hide     Q quit")
}
func draw() {
    let screen = mouseScreen.visibleFrame
    view.show(list, chosen: list.isEmpty ? nil : chosen, note: note(), most: screen.width * 0.9) { CGPoint(x: screen.midX - $0.width / 2, y: screen.midY - $0.height / 2) }
}
/// 已经出来了才重画。
func redraw() { if view.shown { draw() } }
func select(_ n: Int) {
    guard !list.isEmpty else { return }
    chosen = (n + list.count) % list.count
    typing.moved()
    if quitting != nil {
        quitting = nil
        return redraw()
    }
    view.strip.chosen = chosen
    view.strip.needsDisplay = true
}
func filter() {
    quitting = nil
    list = typing.text.isEmpty ? all : all.filter { matches($0, typing.text) }
    chosen = typing.text.isEmpty ? min(1, max(0, list.count - 1)) : 0
}
func find(_ same: Bool) -> [AppWindow] {
    let ignored = options["ignore"] as? [String] ?? []
    return allWindows().filter { (!same || $0.app == front.app) && !ignored.contains($0.app.bundleIdentifier ?? "") }
}
var same = false
func start(_ back: Bool, _ only: Bool) {
    same = only
    (all, texts, quitting) = (find(only), [:], nil)
    typing.clear()
    list = all
    guard !list.isEmpty else { return }
    open = true
    // 第一个是现在这个，直接指到上一个用的
    chosen = back ? list.count - 1 : min(1, list.count - 1)
    let mine = Date()
    opened = mine
    // 按一下就松手的，不闪出来
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { if open, opened == mine { draw() } }
}
func finish(_ go: Bool) {
    guard open else { return }
    if go, let step = typing.settle() { act(step) }
    guard open else { return } // 关的是最后一个
    open = false
    view.hide()
    if go, list.indices.contains(chosen) { list[chosen].raise() }
}
/// 拿掉几张。一张不剩就收起来。
func drop(_ gone: (AppWindow) -> Bool) {
    all.removeAll(where: gone)
    list.removeAll(where: gone)
    if all.isEmpty { return finish(false) }
    chosen = min(chosen, max(0, list.count - 1))
    redraw()
}
/// 关、收、藏都要一会儿才生效；没存的窗口会先问，那就还在。过一下照真的再列。
func refresh() {
    let mine = opened
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
        guard open, opened == mine else { return }
        let id = list.indices.contains(chosen) ? list[chosen].id : 0
        all = find(same)
        if all.isEmpty { return finish(false) }
        list = typing.text.isEmpty ? all : all.filter { matches($0, typing.text) }
        chosen = list.firstIndex { $0.id == id } ?? min(chosen, max(0, list.count - 1))
        redraw()
    }
}
func act(_ step: Typing.Step) {
    if step == .filter {
        filter()
        return redraw()
    }
    guard list.indices.contains(chosen) else { return }
    let one = list[chosen]
    quitting = nil
    switch step {
    case .close:
        one.close()
        drop { $0.id == one.id }
        refresh()
    case .minimize:
        one.minimize()
        refresh()
    case .hide:
        one.app.hide()
        refresh()
    case .ask:
        quitting = one.app
        redraw()
    case .quit:
        one.app.terminate()
        drop { $0.app == one.app }
        refresh()
    case .wait:
        DispatchQueue.main.asyncAfter(deadline: .now() + Typing.pause) { if open, let step = typing.settle() { act(step) } }
        redraw()
    case .filter: break
    }
}
view.strip.pick = { chosen = $0; typing.moved(); finish(true) }
view.strip.hover = { if $0 != chosen { select($0) } }
view.strip.close = { n in
    guard list.indices.contains(n) else { return }
    select(n)
    act(.close)
}

let mods: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
var hold: CGEventFlags { options["key"] as? String == "cmd" ? .maskCommand : .maskAlternate }
let tap = Tap([.keyDown, .flagsChanged]) { type, event in
    let (key, flags) = (event.getIntegerValueField(.keyboardEventKeycode), event.flags.intersection(mods))
    if type == .flagsChanged {
        if open, !flags.contains(hold) { finish(true) }
        return event
    }
    let only = key == 50 // ⌥` 只看这个应用的
    if key == 48 || only, flags.subtracting(.maskShift) == hold {
        let back = flags.contains(.maskShift)
        if open {
            if let step = typing.settle() { act(step) }
            select(chosen + (back ? -1 : 1))
        } else { start(back, only) }
        return open ? nil : event
    }
    guard open else { return event }
    switch key {
    case 53: // 先清掉打的字，再按才取消
        if typing.busy || quitting != nil {
            typing.clear()
            act(.filter)
        } else { finish(false) }
    case 51:
        typing.erase()
        act(.filter)
    case 123, 126: select(chosen - 1)
    case 124, 125: select(chosen + 1)
    case 36, 49, 76: finish(true)
    default:
        // 按住不放会一直来，不能一口气关掉好几个
        guard event.getIntegerValueField(.keyboardEventAutorepeat) == 0, let one = character(key) else { break }
        act(typing.type(one) { text in all.contains { matches($0, text) } })
    }
    return nil
}
tell(["ready": true])
listen { message in
    options = message
    allowed { tap.on = options["on"] as? Bool ?? false }
}
stay()
