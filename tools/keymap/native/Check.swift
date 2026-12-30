// 自检：`keymap check`。不听键盘，也不发按键，返回没通过的，空的就是都对。
import AppKit

func check() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ a: T, _ b: T, _ what: String) { if a != b { wrong.append("\(what): \(a) ≠ \(b)") } }
    // 认键
    same([guarded("q", code: 12, command: true), guarded("Q", code: 0, command: true), guarded("a", code: 12, command: true), guarded("й", code: 12, command: true), guarded("ц", code: 13, command: true), guarded("w", code: 13, command: false)], [.quit, .quit, nil, .quit, .close, nil], "认出 ⌘Q、⌘W")
    // 长按
    var k = Keeper()
    same(k.down(.quit, key: 12, app: "a", at: 0, again: false), .pass, "没开就不管")
    k.quit = .hold
    same(k.down(.quit, key: 12, app: "a", at: 1, again: false), .ask(.quit, .hold), "长按：先提示")
    same(k.down(.quit, key: 12, app: "a", at: 1.3, again: true), .swallow, "重复的吃掉")
    same(k.full("a", at: 1.4), false, "还没到")
    same(k.up(12), true, "松开也吃掉")
    same(k.full("a", at: 2), false, "提前松开就不退")
    _ = k.down(.quit, key: 12, app: "a", at: 3, again: false)
    same(k.full("a", at: 3.8), true, "按够了")
    same(k.full("a", at: 3.9), false, "只退一次")
    k.leave()
    same(k.down(.quit, key: 12, app: "b", at: 4, again: true), .swallow, "退了以后还按着，不会退下一个")
    same(k.up(12), true, "最后松开")
    same(k.down(.quit, key: 12, app: "b", at: 4.2, again: true), .pass, "松开以后不管重复")
    _ = k.down(.quit, key: 12, app: "a", at: 5, again: false)
    same(k.full("b", at: 5.8), false, "换了应用不退")
    _ = k.down(.quit, key: 12, app: "a", at: 6, again: false)
    k.letGo()
    same(k.full("a", at: 6.8), false, "松开 ⌘ 不退")
    same(k.down(.close, key: 13, app: "a", at: 7, again: false), .pass, "⌘W 没开")
    // 按两次
    k.close = .twice
    same(k.down(.close, key: 13, app: "a", at: 8, again: false), .ask(.close, .twice), "第一次提示")
    same(k.down(.close, key: 13, app: "a", at: 8.5, again: true), .swallow, "一直按着不算第二次")
    _ = k.up(13); k.letGo()
    same(k.down(.close, key: 13, app: "a", at: 9, again: false), .release, "第二次放行")
    same(k.down(.close, key: 13, app: "a", at: 9.1, again: true), .swallow, "第二次按久了，不会连着关")
    same(k.up(13), false, "放行的松开不吃")
    same(k.down(.close, key: 13, app: "a", at: 9.2, again: false), .ask(.close, .twice), "下一个窗口重新来")
    _ = k.up(13)
    same(k.down(.close, key: 13, app: "a", at: 11, again: false), .ask(.close, .twice), "隔太久重新来")
    _ = k.up(13)
    same(k.down(.close, key: 13, app: "b", at: 11.2, again: false), .ask(.close, .twice), "换了应用重新来")
    _ = k.up(13)
    same(k.down(nil, key: 0, app: "b", at: 11.3, again: false), .pass, "按了别的键")
    same(k.down(.close, key: 13, app: "b", at: 11.4, again: false), .ask(.close, .twice), "中间按过别的，重新来")
    // 按应用
    (k.place, k.apps) = ("only", ["a"])
    same([k.how(.quit, in: "a"), k.how(.quit, in: "b")], [.hold, .off], "只在这些应用")
    k.place = "except"
    same([k.how(.quit, in: "a"), k.how(.quit, in: "b")], [.off, .hold], "除了这些应用")
    // 大写锁定加字母
    let hit = { (key: Int64, hyper: Bool) in chord(key, hyper: hyper, apps: ["1": "music", "40": "old"], runs: [40]) }
    same([hit(1, true), hit(40, true), hit(2, true), hit(40, false), hit(1, false)], [.open("music"), .run, .pass, .pass, .pass], "打开应用、运行命令、当成超级键")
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
    return wrong
}
