// 换窗口的面板：哪些是真窗口、怎么排、打的字算什么、有应用卡住时按不按时列出来。窗口都是编的。
import AppKit

func checkSwitcher(_ folder: String) {
    wrong += paneRules() + paneTyping() + paneLister()
    checkSwitching()
    try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
    let file = URL(fileURLWithPath: folder + "/habits.json")
    let key = Data(repeating: 7, count: 32)
    var habits = PaneHabits(file, key)
    for n in 0..<205 { habits.learn("w\(n)", "a.b") }
    habits.learn("bwl", "com.notes")
    habits.learn("w9", "c.d")
    let again = PaneHabits(file, key)
    expect("记最近选的，换了就换，太多丢最旧的，重开还在", again.all.count == 200 && again["bwl"] == "com.notes" && again["w9"] == "c.d" && again["w0"] == nil && again["w204"] == "a.b")
    expect("别人读不到打过的字", (try? FileManager.default.attributesOfItem(atPath: file.path))?[.posixPermissions] as? Int == 0o600)
    let onDisk = (try? Data(contentsOf: file)) ?? Data()
    expect("硬盘上看不到打过的字", !onDisk.isEmpty && ["bwl", "com.notes"].allSatisfy { onDisk.range(of: Data($0.utf8)) == nil })
    expect("没有密钥读不到，也不删", PaneHabits(file, nil).all.isEmpty && FileManager.default.fileExists(atPath: file.path))
    try? Data(#"[["bwl","com.notes"]]"#.utf8).write(to: file)
    expect("没加密的不认，删掉", PaneHabits(file, key).all.isEmpty && !FileManager.default.fileExists(atPath: file.path))
    var bare = PaneHabits(file, nil)
    bare.learn("a", "b.c")
    expect("没有密钥只记在内存里", bare["a"] == "b.c" && !FileManager.default.fileExists(atPath: file.path))
}

/// 对不上的写出来，全对是空的。
/// 整个走一遍：按 Tab、方向键、打字、松手、Esc。窗口是编的，不听键盘，不开面板，切过去只记下来。
func checkSwitching() {
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    guard apps.count > 1 else { return }
    let names = ["城市漫步路线", "第三章 初稿", "收件箱", "购物清单"]
    let raws = names.indices.map { PaneRaw(id: CGWindowID($0 + 1), pid: apps[$0 % 2].processIdentifier, frame: CGRect(x: 0, y: 0, width: 800, height: 600), onscreen: true) }
    let lister = PaneLister(nil)
    lister.system = ({ raws }, { Set(raws.map(\.id)) }, { raws.map(\.id) })
    lister.ask = { app in
        raws.filter { $0.pid == app.processIdentifier }.map { AppWindow(id: $0.id, app: app, title: names[Int($0.id) - 1], frame: $0.frame, minimized: false, element: AXUIElementCreateSystemWide()) }
    }
    var (went, shown, holding) = ([CGWindowID](), 0, true)
    let one = Switcher(Job(0, ["language": "zh", "data": ["now": ["key": "alt", "bare": false]]]), lister, PaneHabits(nil, nil), .init(go: { pane, done in went.append(pane.id); done(.yes) }, show: { _ in shown += 1 }, holding: { _ in holding }))
    let until = { (yes: () -> Bool) in
        let end = Date() + 2
        while !yes(), Date() < end { RunLoop.main.run(until: Date() + 0.01) }
    }
    let key = { (code: CGKeyCode, flags: CGEventFlags) -> Bool in
        let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)!
        event.flags = flags
        return one.pressed(event)
    }
    expect("没开着时不收键", !key(11, .maskAlternate))
    one.tab(false, false)
    until { one.open }
    expect("列出来，指着上一个用的", one.list.map(\.id) == [1, 2, 3, 4] && one.chosen <= 1)
    let before = one.chosen
    expect("Tab 往前，⇧Tab 往回", key(48, .maskAlternate) && one.chosen == (before + 1) % 4 && key(48, [.maskAlternate, .maskShift]) && one.chosen == before)
    until { shown > 0 }
    expect("过一会儿才露面", shown == 1)
    expect("右箭头收下了", key(124, .maskAlternate) && one.chosen == (before + 1) % 4)
    one.released()
    expect("松手就切过去，什么都不留", went == [CGWindowID((before + 1) % 4 + 1)] && !one.open && one.list.isEmpty)
    // 按一下就松手：列好以前松的也算，不露面
    one.tab(false, false)
    one.released()
    until { went.count == 2 }
    expect("点一下切到上一个用的，不闪", went.count == 2 && went[1] == CGWindowID(before + 1) && shown == 1 && !one.open)
    // 打字找，记住选了谁
    one.tab(false, false)
    until { one.open }
    if Panes.character(5) == "g", Panes.character(13) == "w" {
        expect("打字收下了", key(5, .maskAlternate) && key(13, .maskAlternate))
        let found = one.list.map(\.id)
        expect("首字母找得到", found.contains(4) && found.count < 4)
        _ = key(51, .maskAlternate); _ = key(51, .maskAlternate)
        expect("删光了又全在", one.list.count == 4)
        _ = key(5, .maskAlternate); _ = key(13, .maskAlternate)
        one.released()
        expect("记住打了什么、选了谁", went.last == found.first && one.habits["gw"] == apps[Int(found[0] - 1) % 2].bundleIdentifier)
        one.tab(false, false)
        until { one.open }
        _ = key(5, .maskAlternate)
        _ = key(53, .maskAlternate)
        expect("Esc 先清掉打的字", one.open && one.list.count == 4)
    }
    let count = went.count
    _ = key(53, .maskAlternate)
    expect("再按才取消，哪也不去", !one.open && went.count == count)
    // 松手的消息漏了，也收得起来
    one.tab(false, false)
    until { one.open }
    holding = false
    until { !one.open }
    expect("漏了松手也会切过去", !one.open && went.count == count + 1)
    RunLoop.main.run(until: Date() + 0.2)
    expect("收了以后不再露面", shown <= 3)
}

private func paneRules() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ name: String, _ got: T, _ want: T) { if got != want { wrong.append("\(name)：是 \(got)，该是 \(want)") } }
    let (a, b, wall) = (CGRect(x: 0, y: 0, width: 800, height: 600), CGRect(x: 40, y: 40, width: 700, height: 500), CGRect(x: 0, y: 0, width: 1440, height: 900))
    func find(_ all: [PaneRaw], listed: Set<CGWindowID> = [], places: PanePlaces = PanePlaces(), titles: Bool = true) -> [CGWindowID] { Panes.elsewhere(all, listed: listed, apps: [1, 2], places: places, screens: [wall.size], titles: titles).map(\.raw.id).sorted() }
    same("留下真的，去掉浮层、透明、太小、没名字、不相干的应用", find([
        PaneRaw(id: 1, pid: 1, frame: a, title: "一"), PaneRaw(id: 2, pid: 1, layer: 25, frame: b, title: "水印"), PaneRaw(id: 3, pid: 1, alpha: 0.02, frame: b, title: "透明"),
        PaneRaw(id: 4, pid: 1, frame: CGRect(x: 0, y: 0, width: 90, height: 40), title: "小"), PaneRaw(id: 5, pid: 2, frame: b), PaneRaw(id: 6, pid: 9, frame: b, title: "别的"), PaneRaw(id: 7, pid: 2, frame: wall),
    ]), [1])
    let tabs = [PaneRaw(id: 1, pid: 1, frame: a, title: "页一"), PaneRaw(id: 2, pid: 1, frame: a, title: "页二"), PaneRaw(id: 3, pid: 1, frame: b, title: "另一个")]
    same("标签页只留一个", find(tabs), [1, 3])
    same("在屏幕上那个窗口的标签页不列", find([PaneRaw(id: 9, pid: 1, frame: a, title: "现在这页", onscreen: true)] + tabs), [3])
    same("应用自己报过的不重复列", find(tabs, listed: [3]), [1])
    same("亲眼看着留在那边的，一样大也都列；没名字也列", find([PaneRaw(id: 1, pid: 1, frame: wall), PaneRaw(id: 2, pid: 1, frame: wall)], places: PanePlaces(left: [1, 2])), [1, 2])
    same("关了没销毁的不列", find(tabs, places: PanePlaces(gone: [1, 2])), [3])
    let blind = [PaneRaw(id: 1, pid: 1, frame: b), PaneRaw(id: 2, pid: 1, frame: a), PaneRaw(id: 3, pid: 2, frame: wall), PaneRaw(id: 4, pid: 2, frame: a)]
    same("读不到标题：全屏的留下，没窗口的应用留最大的", find(blind, titles: false), [2, 3])
    same("读不到标题：已经有窗口的应用不猜", find(blind, listed: [1], titles: false), [3])
    same("全屏认得出", Panes.elsewhere([PaneRaw(id: 1, pid: 1, frame: wall, title: "片")], listed: [], apps: [1], places: PanePlaces(), screens: [wall.size], titles: true).map(\.full), [true])

    var places = PanePlaces()
    let (all, zero) = (Set<CGWindowID>(1...5), Date(timeIntervalSince1970: 0))
    places.look([1, 2, 3], exist: all, moved: false, at: zero)
    places.look([1, 2], exist: all, moved: false, at: zero + 1)
    same("刚不见的先不列", [places.skip(3), places.gone.contains(3)], [true, false])
    places.look([1, 2], exist: all, moved: false, at: zero + 5)
    same("平时不见的是关了", places.gone, [3])
    places.look([4], exist: all, moved: false, at: zero + 10)
    places.look([4], exist: all, moved: true, at: zero + 11)
    same("先换应用、再换桌面，不见的在别处", places.left, [1, 2])
    same("关了的还是关了", places.gone, [3])
    places.look([1, 2], exist: all, moved: true, at: zero + 20)
    same("回来了", [places.left, places.gone], [[4], [3]])
    places.look([1, 2], exist: [1, 2], moved: false, at: zero + 21)
    same("销毁了就忘掉", [places.left, places.gone], [[], []])
    places.look([2], exist: [1, 2], moved: true, at: zero + 30)
    places.missing(1)
    same("切过去没有的，不再列", [places.left, places.gone], [[], [1]])

    let day = Date(timeIntervalSince1970: 100)
    same("没有窗口的应用：有窗口的、窗口在别处的、没回话的不算，最近用的在前", Panes.windowless([1, 2, 3, 4, 5, 6], listed: [1], away: [2], late: [3], used: [6: day, 1: day]), [6, 4, 5])
    same("编的号各不相同", Set([1, 2, 99_999].map(Panes.stand)).count, 3)
    let (flat, notched) = ((frame: CGRect(x: 1512, y: 0, width: 1920, height: 1080), notch: CGFloat(0)), (frame: CGRect(x: 0, y: 0, width: 1512, height: 982), notch: CGFloat(38)))
    func full(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> Bool { Panes.fills([b, CGRect(x: x, y: y, width: w, height: h)], [notched, flat]) }
    same("全屏才让：盖满、刘海下面盖满算；放大的、普通的不算", [full(1512, 0, 1920, 1080), full(0, 38, 1512, 944), full(0, 0, 1512, 982), full(1512, 25, 1920, 1055), full(1512, 25, 1920, 985), full(0, 38, 1512, 860), Panes.fills([], [flat])], [true, true, true, false, false, false, false])

    var click = DockClick()
    let spot = CGPoint(x: 700, y: 880)
    func tapped(_ to: CGPoint, _ long: Double, plain: Bool = true, front: pid_t? = 7) -> pid_t? { _ = click.press(spot, 10, front: front, plain: plain); return click.lift(to, 10 + long) }
    same("点一下才算：拖、按住、双击或带着别的键的不算", [tapped(spot, 0.1), tapped(CGPoint(x: 720, y: 880), 0.1), tapped(spot, 0.6), tapped(spot, 0.1, plain: false), tapped(spot, 0.1, front: nil)], [7, nil, nil, nil, nil])
    same("没按下就松手不算", click.lift(spot, 11), nil)

    let room = CGSize(width: 1440, height: 870)
    same("几档", [1, 12, 13, 40, 41].map { Panes.planned($0, in: room, note: true, heads: 5).tier }, [.large, .large, .small, .small, .list])
    for size in [CGSize(width: 1024, height: 640), room, CGSize(width: 3440, height: 1400)] { for n in 1...160 {
        let one = Panes.planned(n, in: size, note: true, heads: min(n, 20))
        if one.size.height > size.height * 0.8 + 0.5 || one.size.width > size.width * 0.9 + 0.5 { wrong.append("\(n) 个窗口超出屏幕：\(one.size)") }
    } }
    same("小屏幕上十二个也变小", Panes.planned(12, in: CGSize(width: 1024, height: 640), note: true).tier, .small)
    // 三列，一共八个：0 1 2 / 3 4 5 / 6 7
    same("上下换行", [Panes.step(1, .down, columns: 3, count: 8), Panes.step(5, .down, columns: 3, count: 8), Panes.step(7, .down, columns: 3, count: 8), Panes.step(1, .up, columns: 3, count: 8), Panes.step(7, .right, columns: 3, count: 8), Panes.step(0, .left, columns: 3, count: 8)], [4, 7, 1, 7, 0, 7])
    same("一行时上下不动", Panes.step(2, .down, columns: 5, count: 5), 2)
    same("一列时上下是前后", [Panes.step(0, .up, columns: 1, count: 5), Panes.step(4, .down, columns: 1, count: 5)], [4, 0])
    same("同一应用排一起", Panes.grouped(["a1", "b1", "a2", "c1", "b2"]) { $0.first! }, ["a1", "a2", "b1", "b2", "c1"])
    same("记得上次选了谁", [Panes.ranked(["a", "b", "c"], habit: "b") { $0 }, Panes.ranked(["a", "b"], habit: nil) { $0 }, Panes.ranked(["a", "b"], habit: "x") { $0 }], [["b", "a", "c"], ["a", "b"], ["a", "b"]])

    var nudge = PaneNudge()
    nudge.start(CGPoint(x: 100, y: 100))
    same("挪过六点才算", [nudge.moved(CGPoint(x: 103, y: 103)), nudge.moved(CGPoint(x: 106, y: 100)), nudge.moved(CGPoint(x: 107, y: 100)), nudge.moved(CGPoint(x: 100, y: 100))], [false, false, true, true])
    let panel = CGRect(x: 100, y: 100, width: 200, height: 100)
    same("正朝预览去", [Panes.heading(CGPoint(x: 200, y: 20), CGPoint(x: 205, y: 30), panel), Panes.heading(CGPoint(x: 200, y: 30), CGPoint(x: 200, y: 20), panel), Panes.heading(CGPoint(x: 200, y: 20), CGPoint(x: 230, y: 20), panel), Panes.heading(CGPoint(x: 0, y: 0), CGPoint(x: 0, y: 0), panel), Panes.heading(CGPoint(x: 0, y: 0), CGPoint(x: 150, y: 150), panel)], [true, false, false, false, true])

    var waiting = PaneWaiting(back: false)
    same("点一下是上一个用的", waiting.chosen(5), 1)
    waiting.tab(back: false); waiting.tab(back: false); waiting.tab(back: true)
    same("没列好时按的也算", [waiting.chosen(5), waiting.chosen(2), waiting.chosen(1), waiting.chosen(0)], [2, 0, 0, 0])
    same("往回是最后一个", PaneWaiting(back: true).chosen(5), 4)
    same("现在的应用没有窗口：点一下是第一个，往回还是最后一个", [PaneWaiting(back: false).chosen(5, here: false), PaneWaiting(back: true).chosen(5, here: false)], [0, 4])
    return wrong
}

/// 对不上的说明写出来，全对是空的。
private func paneTyping() -> [String] {
    var wrong: [String] = []
    func expect(_ name: String, _ ok: Bool) { if !ok { wrong.append(name) } }
    let start = Date(timeIntervalSince1970: 0)
    /// 每个字隔多久按下，最后是什么结果、打了什么。
    func run(_ keys: [(Character, Double)], names: [String] = []) -> (steps: [PaneTyping.Step], text: String, pending: Bool) {
        var (typing, at, steps) = (PaneTyping(), start, [PaneTyping.Step]())
        for (key, wait) in keys {
            at += wait
            steps.append(typing.type(key, now: at) { text in names.contains { searchable($0).contains(text) } })
        }
        return (steps, typing.text, typing.pending)
    }
    expect("打字就过滤", run([("b", 0), ("w", 0.1), ("l", 0.1)]).text == "bwl")
    expect("单按 W 先等着", run([("w", 0)]).steps == [.wait] && run([("w", 0)]).pending)
    expect("W 后面马上有字是在找", run([("w", 0), ("x", 0.2)]).text == "wx")
    expect("连关两个", run([("w", 0), ("w", 0.2)]).steps == [.wait, .close])
    expect("Q 按两下才退", run([("q", 0), ("q", 1)]).steps == [.ask, .quit])
    expect("很快按两下也退", run([("q", 0), ("q", 0.2)]).steps == [.ask, .quit])
    expect("有 QQ 时是在找它", run([("q", 0), ("q", 0.2)], names: ["QQ"]).text == "qq")
    expect("隔太久要重新问", run([("q", 0), ("q", 5)]).steps == [.ask, .ask])
    expect("斜杠以后 W 只是字", run([("/", 0), ("w", 1), ("m", 1)]).text == "wm")
    var one = PaneTyping()
    _ = one.type("w", now: start) { _ in false }
    expect("等够了就关", one.settle() == .close && one.settle() == nil)
    _ = one.type("q", now: start) { _ in false }
    one.moved()
    expect("换一张以后重新问", one.type("q", now: start + 1) { _ in false } == .ask)
    for (name, find) in [("备忘录", "beiwang"), ("备忘录", "bwl"), ("备忘录", "忘"), ("Pages 文稿", "wengao"), ("Pages 文稿", "pwg"), ("微信", "wx"), ("Safari", "faR".lowercased())] {
        expect("\(name) 用 \(find) 找得到", searchable(name).contains(find))
    }
    expect("不相干的找不到", !searchable("备忘录").contains("wx"))
    expect("键位认得出字母", Panes.character(0) != nil && Panes.character(53) == nil)
    return wrong
}

/// 自检：有一个应用半天不回话时，照样按时列出来，用它上次的；回了再补；没回以前不再去问。只看开着哪些应用，不去碰它们。
private func paneLister() -> [String] {
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    guard let stuck = apps.first, apps.count > 1 else { return [] }
    let real = PaneRaw(id: 7, pid: stuck.processIdentifier, frame: CGRect(x: 0, y: 0, width: 800, height: 600), onscreen: true)
    var wrong: [String] = []
    func expect(_ name: String, _ ok: Bool) { if !ok { wrong.append(name) } }
    let lister = PaneLister(nil)
    lister.system = ({ [real] }, { [real.id] }, { [real.id] })
    let lock = NSLock()
    var (asked, slow, came) = (0, false, false)
    lister.ask = { app in
        guard app == stuck else { return [] }
        let sleepy = lock.withLock { asked += 1; return slow }
        if sleepy { usleep(600_000) }
        return [AppWindow(id: real.id, app: app, title: sleepy ? "新" : "旧", frame: real.frame, minimized: false, element: AXUIElementCreateSystemWide())]
    }
    lister.late = { came = true }
    func list() -> (panes: [Pane], took: Double) {
        let from = Date()
        var panes: [Pane]?
        lister.list(ignored: [], away: false) { panes = $0 }
        while panes == nil, -from.timeIntervalSinceNow < 3 { RunLoop.main.run(until: Date() + 0.01) }
        return (panes ?? [], -from.timeIntervalSinceNow)
    }
    expect("都回话时不算旧的", list().panes.map(\.stale) == [false])
    lock.withLock { slow = true }
    let second = list()
    expect("按时列出来，用了 \(second.took) 秒", second.took < 0.25)
    expect("用上次的，标成旧的", second.panes.map(\.title) == ["旧"] && second.panes.map(\.stale) == [true])
    _ = list()
    expect("没回以前不再问", lock.withLock { asked } == 2)
    let end = Date() + 2
    while !came, Date() < end { RunLoop.main.run(until: Date() + 0.02) }
    expect("晚到的补上", came && lister.again(ignored: [], away: false).map(\.title) == ["新"])
    return wrong
}

// MARK: 样子图
// 把几种样子的那一排画成图。窗口都是编的，不碰屏幕，也不读真的窗口。

private func block(_ color: NSColor, _ size: CGSize, _ draw: (CGContext) -> Void = { _ in }) -> CGImage {
    let c = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.setFillColor(color.cgColor)
    c.fill(CGRect(origin: .zero, size: size))
    draw(c)
    return c.makeImage()!
}
private func icon(_ color: NSColor) -> NSImage {
    NSImage(size: CGSize(width: 64, height: 64), flipped: false) { box in
        color.setFill()
        NSBezierPath(roundedRect: box.insetBy(dx: 5, dy: 5), xRadius: 14, yRadius: 14).fill()
        return true
    }
}
private func page(_ n: Int, _ color: NSColor) -> CGImage {
    let size = n % 3 == 2 ? CGSize(width: 260, height: 320) : CGSize(width: 380, height: 240)
    return block(NSColor(white: 0.97, alpha: 1), size) { c in
        c.setFillColor(NSColor(white: 0.88, alpha: 1).cgColor)
        c.fill(CGRect(x: 0, y: size.height - 22, width: size.width, height: 22))
        c.setFillColor(color.cgColor)
        c.fill(CGRect(x: 20, y: size.height - 62, width: size.width * 0.4, height: 16))
        c.setFillColor(NSColor(white: 0.8, alpha: 1).cgColor)
        for row in 0..<Int((size.height - 90) / 20) { c.fill(CGRect(x: 20, y: size.height - 90 - CGFloat(row) * 20, width: size.width * (row % 3 == 2 ? 0.6 : 0.85), height: 7)) }
    }
}
func savePicture(_ view: NSView, _ url: URL, _ back: NSColor) throws {
    view.layoutSubtreeIfNeeded()
    let size = view.bounds.size
    guard let bits = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { throw Problem("画不出来", "Couldn’t draw it") }
    bits.size = size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bits)
    back.setFill()
    view.bounds.fill()
    NSGraphicsContext.restoreGraphicsState()
    view.cacheDisplay(in: view.bounds, to: bits)
    try bits.representation(using: .png, properties: [:])?.write(to: url)
}
func drawSwitcher(_ folder: URL) throws {
    let say = { (zh: String, _: String) in zh }
    let looks: [(String, [String: Any])] = [
        ("window", ["panel": "#0b1a1d", "text": "#e8f4f6", "sub": "#9ab1b6", "selected": "#1b373d", "accent": "#4cc3cf", "dark": true]),
        ("window-light", ["panel": "#f3fafb", "text": "#14292d", "sub": "#4a6369", "selected": "#cfe8ec", "accent": "#0b7c87", "dark": false]),
        ("theatre", ["panel": "#fff7f6", "text": "#33201e", "sub": "#6d5653", "selected": "#f8dcd8", "accent": "#b8403a", "dark": false]),
        ("moss", ["panel": "#151a10", "text": "#f0f4ec", "sub": "#a7b09e", "selected": "#2c3623", "accent": "#93c65a", "dark": true]),
    ]
    let apps: [(String, NSColor)] = [("浏览器", .systemBlue), ("备忘录", .systemYellow), ("邮件", .systemTeal), ("绘图板", .systemOrange), ("终端", .darkGray), ("日历", .systemRed), ("音乐盒", .systemPink), ("代码本", .systemPurple)]
    let titles = ["城市漫步路线", "第三章 初稿", "收件箱", "", "一个特别特别长的标题，用来看看写不下的时候怎么截断", "三月 日历", "购物清单", "封面 第二版"]
    let spots: [Pane.Spot] = [.here, .here, .away, .full, .here, .minimized, .hidden, .here]
    let screen = NSScreen.screens[0]
    let holder = PaneWindow(say)
    func shoot(_ name: String, _ count: Int, _ skin: [String: Any], chosen: Int?, note: String, pictures: Bool = true, stale: Bool = false, bare: Int = 0) throws {
        var panes = (0..<count).map { n in
            let app = apps[n % apps.count]
            return Pane(id: CGWindowID(n + 1), pid: pid_t(n % apps.count + 1), name: app.0, title: n < 8 ? titles[n] : "\(titles[n % 8]) \(n)", frame: CGRect(x: n == 1 ? 90_000 : 0, y: 0, width: 800, height: 600), spot: spots[n % 8], icon: icon(app.1), stale: stale && n % 3 == 0)
        }
        for n in 0..<bare { let app = [("计算器", NSColor.brown), ("聊天", .systemGreen), ("一个名字特别特别长的后台同步应用", .systemIndigo)][n % 3]; panes.append(Pane(id: Panes.stand(for: pid_t(100 + n)), pid: pid_t(100 + n), name: app.0, title: "", frame: .zero, spot: .empty, icon: icon(app.1))) }
        if panes.count > 12 { panes = Panes.grouped(panes) { $0.pid } }
        if pictures { for one in panes where one.spot != .minimized && one.spot != .empty { holder.board.images.put(one.id, page(Int(one.id), apps[Int(one.pid) - 1].1)) } }
        holder.wear(PaneSkin(skin))
        holder.fill(panes, chosen: chosen, note: note, on: screen) { _ in .zero }
        let size = holder.window.frame.size
        if size.height > screen.visibleFrame.height * 0.8 + 1 { wrong.append("\(name) 太高") }
        if let chosen { let box = holder.board.box(chosen); if box.minY < 0 || box.maxY > size.height { wrong.append("\(name) 选中的看不见") } }
        try savePicture(holder.window.contentView!, folder.appendingPathComponent("switcher-\(name).png"), (PaneSkin(skin)).panel)
    }
    let hint = say("输入以查找　　W 关闭窗口　　M 最小化　　H 隐藏　　Q 退出", "Type to find     W close     M minimize     H hide     Q quit")
    try shoot("no-pictures", 5, looks[1].1, chosen: 1, note: hint, pictures: false)
    try shoot("one", 1, looks[0].1, chosen: 0, note: hint)
    for (name, skin) in looks { try shoot("large-\(name)", 8, skin, chosen: 2, note: hint) }
    try shoot("stale", 6, looks[1].1, chosen: 1, note: hint, stale: true)
    try shoot("bare", 4, looks[1].1, chosen: 5, note: hint, bare: 3)
    try shoot("bare-small", 14, looks[0].1, chosen: 15, note: hint, bare: 3)
    try shoot("bare-list", 44, looks[2].1, chosen: 45, note: hint, bare: 3)
    try shoot("small", 30, looks[1].1, chosen: 17, note: hint)
    try shoot("small-full", 40, looks[3].1, chosen: 39, note: hint)
    try shoot("list", 64, looks[0].1, chosen: 41, note: say("窗口较多，输入名称查找更快　　W 关闭窗口　　Q 退出", "Lots of windows. PaneTyping is quicker     W close     Q quit"))
    try shoot("list-light", 64, looks[2].1, chosen: 0, note: say("找：bwl", "Find: bwl"))
    try shoot("peek", 3, looks[1].1, chosen: nil, note: "")
    let trouble = PaneRefused(say)
    trouble.fill("备忘录")
    try savePicture(trouble.view, folder.appendingPathComponent("switcher-refused.png"), NSColor(white: 0.9, alpha: 1))
}
