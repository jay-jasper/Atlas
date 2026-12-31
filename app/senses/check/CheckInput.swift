// 键盘、鼠标、清洁锁里能查的判断，和改过系统的能不能还原。不听键鼠，不发按键，系统的改键和指针都换成假的。
import AppKit

private func same<T: Equatable>(_ got: T, _ want: T, _ what: String) { expect("\(what)：是 \(got)，该是 \(want)", got == want) }
private let cmd = CGEventFlags.maskCommand

func checkKeyRules() {
    // 认键：字母认打出来的，打不出拉丁字母的认位置
    let (q, w) = (KeyCombo(12, cmd, "q"), KeyCombo(13, cmd, "w"))
    let which = { (text: String, code: Int64, command: Bool) -> String? in
        let flags: CGEventFlags = command ? cmd : []
        return q.fits(text, code: code, flags: flags) ? "quit" : w.fits(text, code: code, flags: flags) ? "close" : nil
    }
    same([which("q", 12, true), which("Q", 0, true), which("a", 12, true), which("й", 12, true), which("ц", 13, true), which("w", 13, false)], ["quit", "quit", nil, "quit", "close", nil], "认出 ⌘Q、⌘W")
    same([KeyCombo(12, cmd).fits("a", code: 12, flags: cmd), KeyCombo(12, cmd).fits("q", code: 0, flags: cmd), q.fits("q", code: 12, flags: [cmd, .maskShift])], [true, false, false], "认位置的只看位置，多按了修饰键不算")
    same([q.signs, KeyCombo(40, [cmd, .maskShift], "k").signs, KeyCombo(123, .maskControl).signs], ["⌘Q", "⇧⌘K", "⌃←"], "键的写法")

    // 长按
    let (quit, close) = (Guarding(id: "quit", how: .hold, seconds: 0.8), Guarding(id: "close", how: .twice, seconds: 1.5))
    var k = Keeper()
    same(k.down(nil, key: 12, app: "a", at: 0, again: false), .pass, "没开就不管")
    same(k.down(quit, key: 12, app: "a", at: 1, again: false), .ask(quit), "长按：先提示")
    same(k.down(quit, key: 12, app: "a", at: 1.3, again: true), .swallow, "重复的吃掉")
    same(k.full("a", at: 1.4), false, "还没到")
    same(k.up(12), true, "松开也吃掉")
    same(k.full("a", at: 2), false, "提前松开就不退")
    _ = k.down(quit, key: 12, app: "a", at: 3, again: false)
    same(k.full("a", at: 3.8), true, "按够了")
    same(k.full("a", at: 3.9), false, "只退一次")
    k.leave()
    same(k.down(quit, key: 12, app: "b", at: 4, again: true), .swallow, "退了以后还按着，不会退下一个")
    same(k.up(12), true, "最后松开")
    same(k.down(quit, key: 12, app: "b", at: 4.2, again: true), .pass, "松开以后不管重复")
    _ = k.down(quit, key: 12, app: "a", at: 5, again: false)
    same(k.full("b", at: 5.8), false, "换了应用不退")
    _ = k.down(quit, key: 12, app: "a", at: 6, again: false)
    k.letGo()
    same(k.full("a", at: 6.8), false, "松开 ⌘ 不退")
    same(k.down(Guarding(id: "close", how: .off, seconds: 1), key: 13, app: "a", at: 7, again: false), .pass, "⌘W 没开")
    // 按两次
    same(k.down(close, key: 13, app: "a", at: 8, again: false), .ask(close), "第一次提示")
    same(k.down(close, key: 13, app: "a", at: 8.5, again: true), .swallow, "一直按着不算第二次")
    _ = k.up(13); k.letGo()
    same(k.down(close, key: 13, app: "a", at: 9, again: false), .release, "第二次放行")
    same(k.down(close, key: 13, app: "a", at: 9.1, again: true), .swallow, "第二次按久了，不会连着关")
    same(k.up(13), false, "放行的松开不吃")
    same(k.down(close, key: 13, app: "a", at: 9.2, again: false), .ask(close), "下一个窗口重新来")
    _ = k.up(13)
    same(k.down(close, key: 13, app: "a", at: 11, again: false), .ask(close), "隔太久重新来")
    _ = k.up(13)
    same(k.down(close, key: 13, app: "b", at: 11.2, again: false), .ask(close), "换了应用重新来")
    _ = k.up(13)
    same(k.down(nil, key: 0, app: "b", at: 11.3, again: false), .pass, "按了别的键")
    same(k.down(close, key: 13, app: "b", at: 11.4, again: false), .ask(close), "中间按过别的，重新来")
    // 按应用
    same(["a", "b"].map(AppScope(only: ["a"]).has), [true, false], "只在这些应用")
    same(["a", "b"].map(AppScope(not: ["a"]).has), [false, true], "除了这些应用")
    same(["a", "b"].map(AppScope(nil).has), [true, true], "没写就是所有应用")
    // 大写锁定加字母：1 是打开应用，40 是运行命令，做什么由工具定，这里只认登记过的
    let hit = { (key: Int64, hyper: Bool) in capsChord(key, hyper: hyper, keys: [1, 40]) }
    same([hit(1, true), hit(40, true), hit(2, true), hit(40, false), hit(1, false)], [true, true, false, false, false], "打开应用、运行命令、当成超级键")
    // 重复字
    var e = Echo(gap: 0.05)
    same(e.down(0, at: 1, again: false), true, "第一下")
    same(e.up(0, at: 1.08), true, "松开")
    same(e.down(0, at: 1.09, again: false), false, "弹回来的")
    same(e.up(0, at: 1.1), false, "弹回来的松开")
    same(e.down(1, at: 1.11, again: false), true, "别的键不受影响")
    same(e.down(0, at: 1.2, again: false), true, "真的叠字")
    same(e.up(0, at: 1.28), true, "叠字松开")
    same(e.down(0, at: 1.3, again: false), false, "又弹")
    same(e.down(0, at: 1.7, again: true), true, "一直按着就是真的")
    same(e.up(0, at: 2), true, "真的要松开")
    var off = Echo()
    _ = off.up(0, at: 1)
    same(off.down(0, at: 1, again: false), true, "没开就不管")

    // 单独按修饰键
    var l = LoneKey()
    same([l.change(54, flags: cmd, at: 1, clicks: 5), l.change(54, flags: [], at: 1.1, clicks: 5)], [nil, .tap(54)], "单独点一下")
    _ = l.change(54, flags: cmd, at: 2, clicks: 5)
    same([l.drop(), l.change(54, flags: [], at: 2.1, clicks: 5)], [nil, nil], "和别的键一起按不算")
    _ = l.change(54, flags: cmd, at: 3, clicks: 5)
    same(l.change(54, flags: [], at: 3.1, clicks: 6), nil, "⌘ 点击不算")
    _ = l.change(54, flags: cmd, at: 4, clicks: 5)
    same(l.change(54, flags: [], at: 4.5, clicks: 5), nil, "按久了不算点")
    _ = l.change(54, flags: cmd, at: 5, clicks: 5)
    _ = l.change(56, flags: [cmd, .maskShift], at: 5.1, clicks: 5)
    same(l.change(54, flags: .maskShift, at: 5.2, clicks: 5), nil, "两个修饰键一起不算")
    l = LoneKey()
    _ = l.change(55, flags: cmd, at: 6, clicks: 5)
    same([l.full(since: 5, clicks: 5), l.full(since: 6, clicks: 5)], [nil, 55], "按住够久，上一次的不算")
    same(l.change(55, flags: [], at: 8, clicks: 5), .up(55), "按住以后松开要说")
    _ = l.change(55, flags: cmd, at: 9, clicks: 5)
    _ = l.full(since: 9, clicks: 5)
    same([l.drop(), l.drop()], [.up(55), nil], "按住时按了别的键，也算松开，只说一次")
    same([LoneKey.fits("cmd", 54), LoneKey.fits("cmd-left", 54), LoneKey.fits("cmd-right", 54)], [true, false, true], "左右分得开，不写就都算")

    // 工具交来的
    let rule = { (when: [String: Any], then: [String: Any]) in KeyRule(["id": "x", "when": when, "then": then]) }
    let keys: [String: Any] = ["key": 12, "flags": 1 << 20, "letter": "q"]
    let made = rule(["keys": keys, "apps": ["only": ["a"]]], ["needs": ["hold": 0.8], "say": "按住，退出{app}"])
    same([made?.when == .keys(q), made?.then == .needs(.hold, 0.8), made?.apps == AppScope(only: ["a"])], [true, true, true], "读懂一条规则")
    same(rule(["hold": "cmd", "seconds": 99.0], ["tell": true])?.when, .hold("cmd", 5), "按住最多等五秒")
    same([rule(["keys": keys], [:]), rule([:], ["tell": true]), rule(["keys": ["key": 999]], ["tell": true]), rule(["tap": "x"], ["tell": true]), rule(["tap": "cmd"], ["block": true]), rule(["button": 0], ["block": true]), rule(["button": 5], ["needs": ["hold": 1]])].map { $0 == nil }, Array(repeating: true, count: 7), "写错的、会吃掉修饰键和左键的不收")
    let press = { (key: CGKeyCode, flags: CGEventFlags) -> Bool in
        let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: true)!
        event.flags = flags
        return isEscape(.keyDown, event)
    }
    same([press(53, [cmd, .maskControl, .maskAlternate]), press(53, [cmd, .maskAlternate]), press(12, [cmd, .maskControl, .maskAlternate])], [true, false, false], "认出 ⌃⌥⌘⎋")
}

func checkFinderKeys() {
    let list = FinderPlace(role: "AXOutline", top: "AXWindow", topKind: "AXStandardWindow")
    let both = FinderWants(cut: true, rename: true)
    func press(_ letter: Character?, f2: Bool = false, command: Bool = true, others: Bool = false, wants: FinderWants = both, holding: Bool = false, _ place: FinderPlace = list) -> FinderDoes {
        finderDoes(letter: letter, f2: f2, command: command, others: others, wants: wants, holding: holding) { place }
    }
    same(press("x"), .cut, "选着文件时剪切")
    same(press("v"), .nothing, "没剪过，⌘V 照旧是拷贝")
    same(press("v", holding: true), .paste, "剪过，⌘V 是移动")
    same(press("c", holding: true), .forget, "⌘C 以后不算剪切")
    same(press(nil, f2: true, command: false), .rename, "F2 改名")
    same([press("x", others: true), press("v", others: true, holding: true), press(nil, f2: true), press(nil, f2: true, command: false, others: true)], [.nothing, .nothing, .nothing, .nothing], "带了别的键不管")
    same([press("x", wants: FinderWants(rename: true)), press("v", wants: FinderWants(rename: true), holding: true), press(nil, f2: true, command: false, wants: FinderWants(cut: true))], [.nothing, .nothing, .nothing], "没打开的不管")
    for (name, place) in [
        ("改名时", FinderPlace(role: "AXTextField", top: "AXWindow")), ("搜索时", FinderPlace(role: "AXTextField", subrole: "AXSearchField", top: "AXWindow")), ("写注释时", FinderPlace(role: "AXTextArea", top: "AXWindow")),
        ("问要不要删时", FinderPlace(role: "AXButton", top: "AXWindow", topKind: "AXDialog")), ("问话窗里的列表", FinderPlace(role: "AXOutline", top: "AXWindow", topKind: "AXDialog")), ("窗口上挂着问话", FinderPlace(role: "AXGroup", top: "AXSheet")),
        ("面板浮在访达上", FinderPlace(finder: false, role: "AXOutline")), ("读不出来", FinderPlace()),
    ] { same([press("x", place), press("v", holding: true, place), press(nil, f2: true, command: false, place)], [.nothing, .nothing, .nothing], "\(name)不管") }
    same(press("x", FinderPlace(role: "AXGroup")), .cut, "桌面没有窗口也算")
    var asked = 0
    _ = finderDoes(letter: "a", f2: false, command: true, others: false, wants: both, holding: true) { asked += 1; return list }
    _ = finderDoes(letter: "v", f2: false, command: true, others: false, wants: both, holding: false) { asked += 1; return list }
    same(asked, 0, "不相干的键不去问访达")

    var cut = FinderCut()
    cut.start(10, at: 0)
    same([cut.look(10, files: true, at: 0.1), cut.holds(10)], [false, false], "还没放上去")
    same([cut.look(11, files: true, at: 0.2), cut.holds(11)], [true, true], "放上去了")
    same(cut.holds(12), false, "别处又复制了")
    cut.clear()
    same(cut.holds(11), false, "移过一次就不算了")
    cut.start(20, at: 0)
    _ = cut.look(20, files: true, at: 2)
    same([cut.waiting, cut.look(21, files: true, at: 3), cut.holds(21)], [false, false, false], "没选中东西，等不到就算了")
    cut.start(30, at: 0)
    same([cut.look(31, files: false, at: 0.1), cut.holds(31)], [false, false], "放上去的不是文件")
}

func checkMouseRules() {
    // 后退前进
    let to = { (what: String, under: String, front: String, chosen: [String: String]) in MouseRules.plan(what, under: under, front: front, skip: ["skip"], chosen: chosen) }
    same(to("back", "com.apple.Safari", "com.apple.Safari", [:]), .swipe(back: true), "Safari")
    same(to("forward", "com.apple.finder", "x", [:]), .swipe(back: false), "访达，在后面")
    same(to("back", "com.microsoft.VSCode", "com.microsoft.VSCode", [:]), .number(3), "编辑器原样放行")
    same(to("forward", "com.google.Chrome", "com.google.Chrome", [:]), .number(4), "Chrome 原样放行")
    same(to("back", "a", "a", ["a": "keys"]), .act("back"), "用户改成快捷键")
    same(to("back", "a", "b", ["a": "keys"]), .number(3), "快捷键不发给别的应用")
    same(to("back", "com.apple.Safari", "com.apple.Safari", ["com.apple.Safari": "raw"]), .number(3), "用户改成原样")
    same(to("back", "a", "skip", [:]), .leave, "不管的应用")
    same(to("none", "a", "a", [:]), .leave, "不管的键")
    same(to("copy", "a", "a", [:]), .act("copy"), "别的动作")
    same(to("tell", "a", "b", [:]), .act("tell"), "运行命令，指着哪个窗口都一样")
    same(to("tell", "a", "skip", [:]), .leave, "不管的应用里也不运行命令")
    same([4, 5, 11].map { MouseRules.teachable($0, learning: true) } + [MouseRules.teachable(5, learning: false)], [false, true, true, false], "能加的键")
    // 连点
    var b = Bounce(gap: 0.05)
    same(b.down(0, at: 1, count: 1), 1, "第一下")
    same(b.up(0, at: 1.08, count: 1), 1, "松开")
    same(b.down(0, at: 1.09, count: 2), nil, "弹回来的")
    same(b.up(0, at: 1.1, count: 2), nil, "弹回来的松开")
    same(b.down(0, at: 1.25, count: 3), 2, "真的第二下还是双击")
    same(b.up(0, at: 1.3, count: 3), 2, "双击松开")
    same(b.down(1, at: 1.31, count: 1), 1, "右键各算各的")
    same(b.down(0, at: 3, count: 1), 1, "拖动按下")
    same(b.up(0, at: 9, count: 0), 0, "拖动松开不改")
    same(b.down(0, at: 9.01, count: 1), nil, "太快")
    same(b.real(0, since: 9.01), 1, "一直按着就是真的")
    same(b.up(0, at: 10, count: 1), 1, "真的那下要松开")
    same(b.real(0, since: 9.01), nil, "不还第二次")
    var normal = Bounce(gap: 0.1)
    for n in 0..<3 { let t = Double(n) * 0.2; same(normal.down(0, at: t, count: Int64(n + 1)), Int64(n + 1), "正常连击"); _ = normal.up(0, at: t + 0.08, count: Int64(n + 1)) }
    // 自动滚动
    var r = Roam()
    r.down(.zero)
    same(r.move(CGPoint(x: 3, y: 3)), false, "手抖不算")
    same(r.move(CGPoint(x: 0, y: 30)), true, "推开就滚")
    same(r.up(), nil, "松手")
    same(r.state, .idle, "松手就停")
    r.down(.zero)
    same(r.up(), .zero, "点一下，先看是不是链接")
    same(r.answer(link: true), true, "链接还给应用")
    same(r.state, .idle, "链接不滚")
    r.down(.zero); _ = r.up(); _ = r.answer(link: false)
    same(r.anchor, .zero, "空地开始滚")
    r.down(CGPoint(x: 0, y: 90))
    same(r.anchor, nil, "再点停下")
    same(r.up(), nil, "停的那下不算")
    let (pace, pressable, extra) = (MouseRules.pace, MouseRules.pressable, MouseRules.extra)
    same([pace(5), pace(-10)], [0, 0], "起点附近不动")
    same(pace(-60) == -pace(60) && pace(200) > 3 * pace(60) && pace(9999) == 8000, true, "越远越快，有上限")
    same([pressable([], false), pressable(["AXStaticText", "AXLink", "AXWebArea"], true), pressable(["AXGroup", "AXWindow"], true)], [true, true, true], "链接和说不准的")
    same([pressable(["AXStaticText", "AXGroup", "AXWebArea", "AXTabGroup"], true), pressable(["AXTextArea", "AXScrollArea", "AXWindow"], false)], [false, false], "空地")
    // 指针和按键
    same([MouseRules.resolution(400 << 16, times: 1), MouseRules.resolution(400 << 16, times: 2), MouseRules.resolution(400 << 16, times: 0.1), MouseRules.resolution(12 << 16, times: 2.5)], [400 << 16, 200 << 16, 1995 << 16, 10 << 16], "指针速度")
    same([MouseRules.mediaData(0, down: true), MouseRules.mediaData(16, down: false)], [0xA00, 0x100B00], "音量和播放")
    same([extra(123), extra(8), extra(96)], [0xA00000, 0, 0x800000], "方向键的记号")
    // 系统的快捷键
    let set = ["79": ["enabled": true, "value": ["parameters": [65535, 4, 1 << 20]]], "81": ["enabled": false]] as [String: Any]
    same(SystemKey.left.find(in: set).map { [Int($0.key), Int($0.flags.rawValue)] }, [4, 1 << 20], "改过的")
    same(SystemKey.right.find(in: set)?.key, nil, "关掉的")
    same(SystemKey.windows.find(in: set)?.key, 126, "没改过的")
}

func checkInputLock() {
    same([5, 60, 9999, .nan].map(LockClock.length), [10, 60, 600, 60], "锁多久有上下限")
    var clock = LockClock(end: 100)
    same([clock.over(50, allowed: true), clock.over(100, allowed: true), clock.over(50, allowed: false)], [false, true, true], "到点、权限没了就解开")
    clock.pressed = 60
    same([clock.over(62.9, allowed: true), clock.over(63, allowed: true)], [false, true], "按住三秒解开")
    clock.pressed = nil
    same(clock.over(70, allowed: true), false, "松开重新算")
}

/// 系统的改键和鼠标都是假的，真的一个都不碰。
func checkReverting(_ place: String) throws {
    let folder = URL(fileURLWithPath: place + "/changed")
    let there = { FileManager.default.fileExists(atPath: $0) }
    var living = true
    ChangeNote.alive = { _ in living }

    // 大写锁定
    let (from, to) = ("HIDKeyboardModifierMappingSrc", "HIDKeyboardModifierMappingDst")
    let (caps, ours, other) = ([from: 0x7_0000_0039, to: 0x7_0000_0029], [from: 0x7_0000_0039, to: 0x7_0000_006D], [from: 0x7_0000_0064, to: 0x7_0000_0035])
    var map = [other]
    (CapsKey.read, CapsKey.write) = ({ map }, { map = $0 })
    let one = ChangeNote(folder.appendingPathComponent("one.caps"))
    same(CapsKey.take(one), nil, "改大写锁定")
    same([map == [other, ours], there(one.file.path)], [true, true], "先记下来，别人的改键留着")
    ChangeNote.recover(folder)
    same(map, [other, ours], "改它的程序还在，不替它还原")
    same([CapsKey.take(one) == nil, map == [other, ours]], [true, true], "崩了重开，不重复加，还算我们的")
    living = false
    ChangeNote.recover(folder)
    same([map == [other], there(one.file.path)], [true, false], "被直接杀掉的，打开时还原，只去掉我们的")
    living = true
    map = [caps]
    same([CapsKey.take(one), map == [caps] ? "没动" : "动了"], ["failed:capsTaken", "没动"], "别的软件改过就不抢")
    map = [ours]
    same(CapsKey.take(one), nil, "别人也改成了一样的，照用")
    CapsKey.giveBack(one)
    same(map, [ours], "不是我们改的，走的时候不动")
    map = []
    _ = CapsKey.take(one)
    CapsKey.giveBack(one)
    same([map.isEmpty, there(one.file.path)], [true, false], "平常停下就还原")
    try JSONSerialization.data(withJSONObject: ["boot": "上次开机", "pid": 1]).write(to: one.file)
    map = [ours]
    living = false
    ChangeNote.recover(folder)
    same([map == [ours], there(one.file.path)], [true, false], "重启过，以前记的不算")
    living = true
    map = []
    same([CapsKey.take(ChangeNote(URL(fileURLWithPath: "/dev/null/x/one.caps"))), map.isEmpty ? "没动" : "动了"], ["failed:notNoted", "没动"], "记不下来就不改")

    // 指针
    var now: [String: (straight: Int?, size: Int?)] = ["7": (nil, 400 << 16), "8": (0, 800 << 16)]
    PointerSpeed.plugged = { now.keys.sorted().map { id in PointerSpeed.Mouse(id: id, key: "m\(id)", straight: now[id]!.straight, size: now[id]!.size) { now[id] = ($0, $1 ?? now[id]!.size) } } }
    let sizes = { now.keys.sorted().map { now[$0]!.size! >> 16 } }
    let two = ChangeNote(folder.appendingPathComponent("two.pointer"))
    same(PointerSpeed.apply(two, straight: false, speeds: ["m7": 2]), nil, "调一只的速度")
    same([sizes(), [now["8"]!.straight!]], [[200, 800], [0]], "只动这一只")
    _ = PointerSpeed.apply(two, straight: true, speeds: ["m7": 2])
    _ = PointerSpeed.apply(two, straight: true, speeds: ["m7": 2.5])
    same([sizes(), now.keys.sorted().map { now[$0]!.straight! }], [[160, 800], [1, 1]], "再改一次，按原来的算，不按改过的")
    now["9"] = (0, 100 << 16)
    _ = PointerSpeed.apply(two, straight: true, speeds: ["m7": 2.5])
    same(now["9"]!.straight, 1, "后插上的也改")
    _ = PointerSpeed.apply(two, straight: false, speeds: ["m7": 2.5])
    same([sizes(), now.keys.sorted().map { now[$0]!.straight! }], [[160, 800, 100], [0, 0, 0]], "关掉一样，别的留着")
    living = false
    ChangeNote.recover(folder)
    same([sizes() == [400, 800, 100], there(two.file.path)], [true, false], "被直接杀掉的，打开时还原")
    living = true
    _ = PointerSpeed.apply(two, straight: false, speeds: ["m7": 2])
    _ = PointerSpeed.apply(two, straight: false, speeds: [:])
    same([sizes() == [400, 800, 100], there(two.file.path)], [true, false], "全改回去就不用记了")
}

/// 画出几种提示，看好不好看。
func drawGuards(_ picture: String) {
    let all: [(String, String, Bool, Double)] = [("⌘Q", "按住，退出备忘录", false, 0.6), ("⌘Q", "再按一次，退出备忘录", true, 0), ("⌘W", "按住，关掉这个窗口", false, 0.2), ("⌘W", "Press again to close this window", true, 0), ("⌘Q", "按住，退出一个名字特别特别长的应用要怎么放才好看呢再长一点点", false, 0.9)]
    for (n, one) in all.enumerated() {
        let view = GuardFace()
        view.say(one.0, one.1, twice: one.2)
        view.share = one.3
        guard let map = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
        view.cacheDisplay(in: view.bounds, to: map)
        try? map.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(picture)-guard\(n).png"))
    }
}
