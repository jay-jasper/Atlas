// 自检：`mouse check`。不听键鼠，也不发按键，返回没通过的，空的就是都对。
import AppKit

func check() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ a: T, _ b: T, _ what: String) { if a != b { wrong.append("\(what): \(a) ≠ \(b)") } }
    // 后退前进
    let to = { (what: String, under: String, front: String, chosen: [String: String]) in plan(what, under: under, front: front, skip: ["skip"], chosen: chosen) }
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
    same(to("run", "a", "b", [:]), .act("run"), "运行命令，指着哪个窗口都一样")
    same(to("run", "a", "skip", [:]), .leave, "不管的应用里也不运行命令")
    same([4, 5, 11].map { teachable($0, learning: true) } + [teachable(5, learning: false)], [false, true, true, false], "能加的键")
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
    same([pace(5), pace(-10)], [0, 0], "起点附近不动")
    same(pace(-60) == -pace(60) && pace(200) > 3 * pace(60) && pace(9999) == 8000, true, "越远越快，有上限")
    same([pressable([], browser: false), pressable(["AXStaticText", "AXLink", "AXWebArea"], browser: true), pressable(["AXGroup", "AXWindow"], browser: true)], [true, true, true], "链接和说不准的")
    same([pressable(["AXStaticText", "AXGroup", "AXWebArea", "AXTabGroup"], browser: true), pressable(["AXTextArea", "AXScrollArea", "AXWindow"], browser: false)], [false, false], "空地")
    // 指针和按键
    same([resolution(400 << 16, times: 1), resolution(400 << 16, times: 2), resolution(400 << 16, times: 0.1), resolution(12 << 16, times: 2.5)], [400 << 16, 200 << 16, 1995 << 16, 10 << 16], "指针速度")
    same([mediaData(0, down: true), mediaData(16, down: false)], [0xA00, 0x100B00], "音量和播放")
    same([extra(123), extra(8), extra(96)], [0xA00000, 0, 0x800000], "方向键的记号")
    // 系统的快捷键
    let set = ["79": ["enabled": true, "value": ["parameters": [65535, 4, 1 << 20]]], "81": ["enabled": false]] as [String: Any]
    same(SystemKey.left.find(in: set).map { [Int($0.key), Int($0.flags.rawValue)] }, [4, 1 << 20], "改过的")
    same(SystemKey.right.find(in: set)?.key, nil, "关掉的")
    same(SystemKey.windows.find(in: set)?.key, 126, "没改过的")
    return wrong
}
