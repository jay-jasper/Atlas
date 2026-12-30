import AppKit
import Carbon.HIToolbox

let words = Array(CommandLine.arguments.dropFirst())
if words.first != "stay" {
    /// 前面可以有 `--here`：只要这个桌面的；`--windows`：没有窗口的应用不要。
    func all(_ args: [String]) throws -> [Pane] {
        try needAccess()
        let lister = Lister(remember: false)
        return wait(4) { lister.list(ignored: args.filter { !$0.hasPrefix("--") }, away: !args.contains("--here"), bare: !args.contains("--windows"), limit: 1.5, done: $0) } ?? []
    }
    once([
        "windows": { args in
            try all(args).map { one in
                ["id": one.id, "title": one.title, "app": one.name, "icon": picture(one.icon, 32) ?? "", "minimized": one.spot == .minimized, "spot": "\(one.spot)", "find": searchable("\(one.title) \(one.name)") + "\n" + searchable(one.name)] as [String: Any]
            }
        },
        "raise": { args in
            guard let pane = try all([]).first(where: { "\($0.id)" == args.first }) else { throw Problem("这个窗口关掉了", "That window is closed") }
            if args.last == "close" {
                guard let window = pane.window else { throw Problem("它在别的桌面，先切过去再关", "It’s on another desktop. Switch to it first") }
                window.close()
                return true
            }
            if wait(5, { go(pane, done: $0) }) == .refused { throw Problem("系统没让 Atlas 切到 \(pane.name)", "macOS didn’t let Atlas switch to \(pane.name)") }
            return true
        },
        // 有没有小图，要看系统让不让录屏；`ask` 是用户点了才问
        "pictures": { args in args.first == "ask" ? CGRequestScreenCaptureAccess() : CGPreflightScreenCaptureAccess() },
        "check": { _ in checkTyping() + checkRules() + checkLister() },
        "faces": { args in try faces(args.first ?? "") },
        // 拿真的窗口列表看筛得对不对，只说数量
        "counts": { _ in
            let raws = rawWindows()
            let apps = Set(NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.map(\.processIdentifier))
            let found = { (titles: Bool) in elsewhere(raws, listed: [], apps: apps, places: Places(), screens: NSScreen.screens.map(\.frame.size), titles: titles).count }
            return ["all": raws.count, "off": raws.filter { !$0.onscreen }.count, "offOfApps": raws.filter { !$0.onscreen && apps.contains($0.pid) }.count, "kept": found(CGPreflightScreenCaptureAccess())]
        },
    ])
}
var options: [String: Any] = [:]
var ignored: [String] { options["ignore"] as? [String] ?? [] }
var away: Bool { options["away"] as? Bool ?? true }
/// 没有窗口的应用也列。
var bare: Bool { options["bare"] as? Bool ?? true }
let view = BoardWindow()
let lister = Lister(remember: true)
let refused = Refused()
/// 打开时有的全部窗口，和过滤以后的。
var all: [Pane] = []
var list: [Pane] = []
var texts: [CGWindowID: String] = [:]
var chosen = 0
var open = false
/// 按了 Tab，窗口还没列好。
var waiting: Waiting?
var typing = Typing()
var opened = Date()
var same = false
/// 正问要不要退出哪个应用。
var quitting: NSRunningApplication?
/// 做不了的事，说一句为什么。
var sorry = ""
var nudge = Nudge()
/// 按下 ⌥ 就先列好的，Tab 一到马上能用。
var ready: (at: Date, panes: [Pane])?
var warming = false

func matches(_ one: Pane, _ text: String) -> Bool {
    let known = texts[one.id] ?? searchable(one.title) + "\n" + searchable(one.name)
    texts[one.id] = known
    return known.contains(text)
}
func note() -> String {
    if secret { return say("正在输密码：Tab 换，松手切过去。关窗口和退出先停用", "Typing a password: Tab to move, let go to switch. Close and quit are paused") }
    if let quitting { return say("再按一次 Q，退出“\(quitting.localizedName ?? "")”", "Press Q again to quit \(quitting.localizedName ?? "")") }
    if !sorry.isEmpty { return sorry }
    if typing.busy {
        if typing.text.isEmpty { return say("找窗口：接着打字", "Find a window: keep typing") }
        return list.isEmpty ? say("没有窗口叫“\(typing.text)”", "No window matches “\(typing.text)”") : say("找：\(typing.text)", "Find: \(typing.text)")
    }
    if list.count > 40 { return say("窗口很多，直接打字更快　　W 关窗口　　Q 退出", "Lots of windows. Typing is quicker     W close     Q quit") }
    return say("打字就能找　　W 关窗口　　M 最小化　　H 隐藏　　Q 退出", "Type to find     W close     M minimize     H hide     Q quit")
}
func draw() {
    let (screen, first) = (mouseScreen, !view.shown)
    view.fill(list, chosen: list.isEmpty ? nil : chosen, note: note(), on: screen) { CGPoint(x: screen.visibleFrame.midX - $0.width / 2, y: screen.visibleFrame.midY - $0.height / 2) }
    guard first else { return view.shoot() }
    nudge.start(NSEvent.mouseLocation)
    view.show()
}
/// 已经出来了才重画。
func redraw() { if view.shown { draw() } }
func select(_ n: Int) {
    guard !list.isEmpty else { return }
    chosen = (n % list.count + list.count) % list.count
    typing.moved()
    if quitting != nil || !sorry.isEmpty {
        (quitting, sorry) = (nil, "")
        return redraw()
    }
    view.board.chosen = chosen
    if view.shown, view.board.plan.tier == .list { view.shoot() }
}
/// 窗口多了，同一个应用的排在一起。
func arranged(_ panes: [Pane]) -> [Pane] { panes.count > 12 ? grouped(panes) { $0.pid } : panes }
func filter() {
    (quitting, sorry) = (nil, "")
    let habits = options["habits"] as? [String: String] ?? [:]
    list = arranged(typing.text.isEmpty ? all : ranked(all.filter { matches($0, typing.text) }, habit: habits[typing.text]) { $0.bundle })
    chosen = typing.text.isEmpty ? list.firstIndex { $0.id == all[min(1, all.count - 1)].id } ?? 0 : 0
}
func wanted(_ panes: [Pane]) -> [Pane] { same ? panes.filter { $0.pid == front.app?.processIdentifier && $0.spot != .empty } : panes }

/// 先在后面列着。⌥ 也用来打特殊字符，后面不是 Tab 就算了。
func warm() {
    guard !warming, ready.map({ -$0.at.timeIntervalSinceNow > 0.5 }) ?? true else { return }
    warming = true
    lister.list(ignored: ignored, away: away, bare: bare) { panes in
        (warming, ready) = (false, (Date(), panes))
        if waiting != nil { arrived(panes) }
    }
}
func start(_ back: Bool, _ only: Bool) {
    (same, opened, waiting) = (only, Date(), Waiting(back: back))
    watch(true)
    if let ready, -ready.at.timeIntervalSinceNow < 0.8 { arrived(ready.panes) } else { warm() }
}
func arrived(_ panes: [Pane]) {
    guard let asked = waiting else { return }
    waiting = nil
    (all, texts, quitting, sorry) = (wanted(panes), [:], nil, "")
    typing.clear()
    guard !all.isEmpty else { return watch(false) }
    let here = all.contains { $0.pid == front.app?.processIdentifier && $0.spot != .empty }
    let one = all[asked.chosen(all.count, here: here)]
    if asked.released { watch(false); return leave(for: one) }
    list = arranged(all)
    chosen = list.firstIndex { $0.id == one.id } ?? 0
    open = true
    if secret { loose.hold(looseKeys) }
    let mine = opened
    // 按一下就松手的，不闪出来
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0, 0.12 + opened.timeIntervalSinceNow)) { if open, opened == mine { draw() } }
}
func leave(for one: Pane) {
    go(one) { how in
        if how == .refused { refused.show(one.name) }
        if how == .missing { lister.missing(one.id) }
    }
}
func finish(_ go: Bool) {
    if waiting != nil {
        if go { waiting?.released = true } else { waiting = nil; watch(false) }
        return
    }
    guard open else { return }
    if go, let step = typing.settle() { act(step) }
    guard open else { return } // 关的是最后一个
    open = false
    watch(false)
    loose.release()
    view.hide()
    ready = nil // 刚换过，次序变了
    guard go, list.indices.contains(chosen) else { return }
    if !typing.text.isEmpty { tell(["learn": typing.text, "app": list[chosen].bundle]) }
    leave(for: list[chosen])
}
/// 面板开着时每 50 毫秒看一眼键还按着没有：松手的消息漏了、密码框占着键盘时，也收得起来。
var watcher: Timer?
func watch(_ on: Bool) {
    watcher?.invalidate()
    watcher = nil
    guard on else { return }
    let timer = Timer(timeInterval: 0.05, repeats: true) { _ in if !CGEventSource.flagsState(.combinedSessionState).contains(hold) { finish(true) } }
    RunLoop.main.add(timer, forMode: .common)
    watcher = timer
}
/// 换一批窗口，指着的还是原来那个。
func replace(_ panes: [Pane]) {
    let id = list.indices.contains(chosen) ? list[chosen].id : 0
    (all, texts) = (wanted(panes), [:])
    if all.isEmpty { return finish(false) }
    list = arranged(typing.text.isEmpty ? all : all.filter { matches($0, typing.text) })
    chosen = list.firstIndex { $0.id == id } ?? min(chosen, max(0, list.count - 1))
    redraw()
}
lister.late = { if open { replace(lister.again(ignored: ignored, away: away, bare: bare)) } }
/// 拿掉几张。一张不剩就收起来。
func drop(_ gone: (Pane) -> Bool) {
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
        lister.list(ignored: ignored, away: away, bare: bare) { panes in if open, opened == mine { replace(panes) } }
    }
}
func act(_ step: Typing.Step) {
    if step == .filter {
        filter()
        return redraw()
    }
    guard list.indices.contains(chosen) else { return }
    let one = list[chosen]
    (quitting, sorry) = (nil, "")
    // 输密码时按的字不该到这里来，来了也不关、不退
    if secret, step == .close || step == .quit || step == .ask { return redraw() }
    if one.window == nil, step == .close || step == .minimize {
        sorry = one.spot == .empty ? say("它没有窗口。要退出，按两下 Q", "It has no windows. Press Q twice to quit it") : one.spot == .full || one.spot == .away ? say("它在别的桌面，先切过去再关", "It’s on another desktop. Switch to it first") : say("这个应用没有反应", "This app isn’t responding")
        return redraw()
    }
    // 去问别的应用，它卡着时要等，不能占着听键盘的这条线
    let later = { (job: @escaping () -> Void) in DispatchQueue.global(qos: .userInitiated).async(execute: job) }
    switch step {
    case .close:
        later { one.window?.close() }
        drop { $0.id == one.id }
        refresh()
    case .minimize:
        later { one.window?.minimize() }
        refresh()
    case .hide:
        one.app?.hide()
        refresh()
    case .ask:
        quitting = one.app
        redraw()
    case .quit:
        one.app?.terminate()
        drop { $0.pid == one.pid }
        refresh()
    case .wait:
        DispatchQueue.main.asyncAfter(deadline: .now() + Typing.pause) { if open, let step = typing.settle() { act(step) } }
        redraw()
    case .filter: break
    }
}
view.board.pick = { chosen = $0; typing.moved(); finish(true) }
view.board.hover = { n in
    guard nudge.moved(NSEvent.mouseLocation), options["point"] as? Bool ?? true, n != chosen else { return }
    select(n)
}
view.board.wheel = { select(chosen + $0) }
view.board.close = { n in
    guard list.indices.contains(n) else { return }
    select(n)
    act(.close)
}
func turn(_ way: Way) { select(step(chosen, way, columns: view.board.plan.tier == .list ? 1 : view.board.plan.columns, count: list.count)) }
/// Esc：先清掉打的字，再按才取消。
func back() {
    if typing.busy || quitting != nil {
        typing.clear()
        act(.filter)
    } else { finish(false) }
}
func tab(_ back: Bool, _ only: Bool) {
    if waiting != nil { waiting?.tab(back: back); return }
    guard open else { return start(back, only) }
    if let step = typing.settle() { act(step) }
    select(chosen + (back ? -1 : 1))
}

// MARK: 让给远程桌面和虚拟机
var giving = false
var holding = false
/// 名单里的应用正全屏着，键就归它，里面的系统自己换窗口。
func gives() -> Bool {
    guard let app = front.app, (options["yield"] as? [String] ?? []).contains(app.bundleIdentifier ?? "") else { return false }
    return fills(frames(of: app.processIdentifier), NSScreen.screens.map { (flip($0.frame), $0.safeAreaInsets.top) })
}
/// 登记着的热键系统会先收走，光是监听那边不接还不够，要一起放开。
func yield() {
    giving = gives()
    let want = options["on"] as? Bool ?? false && hold == .maskAlternate && !giving && AXIsProcessTrusted()
    guard want != holding else { return }
    holding = want
    if want { fixed.hold([(kVK_Tab, optionKey, "next"), (kVK_Tab, optionKey | shiftKey, "back"), (kVK_ANSI_Grave, optionKey, "same")]) } else { fixed.release() }
}

let mods: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]
var hold: CGEventFlags { options["key"] as? String == "cmd" ? .maskCommand : .maskAlternate }
/// 监听那边刚处理过的，热键这边就不再算一遍。
var handled = Date.distantPast
let tap = Tap([.keyDown, .flagsChanged]) { type, event in
    let (key, flags) = (event.getIntegerValueField(.keyboardEventKeycode), event.flags.intersection(mods))
    if type == .flagsChanged {
        if !flags.contains(hold) { finish(true) } else if flags == hold, !open, waiting == nil, !giving { warm() }
        return event
    }
    let only = key == 50 // ⌥` 只看这个应用的
    if key == 48 || only, flags.subtracting(.maskShift) == hold {
        // 刚进、刚出全屏时系统说得晚，按下的这一刻再看一次。不在名单里的应用不用看
        if !open, waiting == nil {
            yield()
            if giving { return event }
        }
        handled = Date()
        tab(flags.contains(.maskShift), only)
        return nil
    }
    guard open else { return waiting == nil ? event : nil }
    switch key {
    case 53: back()
    case 51:
        typing.erase()
        act(.filter)
    case 123: turn(.left)
    case 124: turn(.right)
    case 125: turn(.down)
    case 126: turn(.up)
    case 36, 49, 76: finish(true)
    default:
        // 按住不放会一直来，不能一口气关掉好几个
        guard event.getIntegerValueField(.keyboardEventAutorepeat) == 0, let one = character(key) else { break }
        act(typing.type(one) { text in all.contains { matches($0, text) } })
    }
    return nil
}
/// 一直登记着的几个，平时监听的先收走，轮不到它们。⌘Tab 是系统的，登记不了，输密码时就由系统自己的顶上。
let fixed = HotKeys { name in
    guard -handled.timeIntervalSinceNow > 0.1 else { return }
    tab(name == "back", name == "same")
    if open, secret { loose.hold(looseKeys) }
}
/// 输密码时面板开着才登记：方向键、回车、Esc。
let loose = HotKeys { name in
    guard open else { return }
    switch name {
    case "esc": back()
    case "go": finish(true)
    case "left": turn(.left)
    case "right": turn(.right)
    case "up": turn(.up)
    default: turn(.down)
    }
}
let looseKeys: [HotKeys.Key] = [(kVK_Escape, optionKey, "esc"), (kVK_Return, optionKey, "go"), (kVK_LeftArrow, optionKey, "left"), (kVK_RightArrow, optionKey, "right"), (kVK_UpArrow, optionKey, "up"), (kVK_DownArrow, optionKey, "down")]

front.changed.append(yield)
NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { _ in yield() }
tell(["ready": true])
listen { message in
    options = message
    view.wear(Skin(message["skin"] as? [String: Any]))
    allowed {
        let on = options["on"] as? Bool ?? false
        tap.on = on
        yield()
    }
}
stay()
