import Foundation

/// 外接屏跟着内建屏变：两块从现在的样子出发，内建屏往上走了余下的几成，外接屏也走余下的几成，往下也一样。
/// 所以两块一起到最亮、一起到最暗，内建屏回到原处，外接屏也正好回来。
struct Pair: Equatable {
    let inside: Double, outside: Double
    func outside(when now: Double) -> Double {
        let now = min(max(now, 0), 1)
        if now >= inside { return inside >= 1 ? outside : outside + (1 - outside) * (now - inside) / (1 - inside) }
        return outside * now / inside
    }
}
/// 差得不多就不动：自动亮度一直在小幅变，每变一点都去叫显示器，它会反应不过来。到头了的除外。
func worthMoving(from now: Double, to next: Double) -> Bool {
    abs(next - now) >= 0.02 || (next == 0 || next == 1) && abs(next - now) > 0.004
}
func stepped(_ now: Double, up: Bool, fine: Bool) -> Double { min(max(now + (up ? 1 : -1) * (fine ? 1.0 / 64 : 1.0 / 16), 0), 1) }

// MARK: 比最低还暗
/// 一块屏的亮度，和到底以后再用软件压暗几成。
struct Level: Equatable { var light: Double, dark: Double }
/// 这块屏最低能到多少，多低算到底了。
struct Ground {
    let bottom: Double, slack: Double
    /// 内建屏调到零灯就灭了，留最后一格。它的亮度会自己小幅变，差一点也算到底。
    static let inside = Ground(bottom: 1.0 / 16, slack: 0.05)
    static let outside = Ground(bottom: 0, slack: 0.005)
    /// 苹果的外接屏：最低还亮着，也会自己小幅变。
    static let apple = Ground(bottom: 0, slack: 0.05)
    func low(_ light: Double) -> Bool { light <= bottom + slack }
}
/// 压到头画面还剩这么多。灯已经是最暗的，剩得多一些；灯一直是亮的（只能软件调的），可以更低。都还看得见字。
let (deepest, softest) = (0.15, 0.08)
/// 画面要乘上多少。不管给什么，都不会低过上面两个数。
func shade(_ level: Level, soft: Bool) -> Double {
    let part = { (x: Double) in x.isFinite ? min(max(x, 0), 1) : 1 }
    return soft ? softest + (1 - softest) * part(level.light) : 1 - (1 - deepest) * (level.dark.isFinite ? part(level.dark) : 0)
}
/// 亮度离了底，压暗就收掉，不会又亮又压着。
func settled(_ level: Level, _ ground: Ground) -> Level { ground.low(level.light) ? level : Level(light: level.light, dark: 0) }
/// 走一格：往下先到底，再压暗；往上先把压暗收回来。
func stepped(_ now: Level, up: Bool, fine: Bool, _ ground: Ground, soft: Bool) -> Level {
    if soft { return Level(light: stepped(now.light, up: up, fine: fine), dark: 0) }
    let dark = min(max(now.dark + (up ? -1 : 1) * (fine ? 1.0 / 32 : 1.0 / 8), 0), 1)
    if up { return now.dark > 0 ? Level(light: now.light, dark: dark) : Level(light: stepped(now.light, up: true, fine: fine), dark: 0) }
    // 灯已经灭了的，再压也看不出来，还要多按好几下才回得来
    if now.light < ground.bottom - 0.005 { return now }
    return ground.low(now.light) ? Level(light: now.light, dark: dark) : Level(light: max(stepped(now.light, up: false, fine: fine), ground.bottom), dark: 0)
}
/// 马上恢复：压暗全收掉，灯在最低的也抬到看得清。没压过的不动。
func rescued(_ now: Level, soft: Bool) -> Level { soft ? Level(light: 1, dark: 0) : now.dark > 0 ? Level(light: max(now.light, 0.25), dark: 0) : now }
/// 少了哪块屏。少了就把压暗都收掉：接下来看哪块、在哪儿看，都说不准了。
func lost(_ before: [String], _ now: [String]) -> Bool { !Set(before).subtracting(now).isEmpty }

/// 按音量键该调哪块屏。声音不是从显示器出的、系统自己调得了的，都交给系统。
/// 有好几块都对得上就不猜，免得调错。
func speaker(device: String, onDisplay: Bool, systemCan: Bool, _ loud: [(key: String, name: String)]) -> String? {
    guard onDisplay, !systemCan else { return nil }
    let device = device.lowercased()
    let named = loud.filter { !$0.name.isEmpty && !device.isEmpty && (device.contains($0.name.lowercased()) || $0.name.lowercased().contains(device)) }
    if named.count == 1 { return named[0].key }
    return named.isEmpty && loud.count == 1 ? loud[0].key : nil
}

func checkRules() -> [String: Bool] {
    let near = { (a: Double, b: Double) in abs(a - b) < 0.0001 }
    let pair = Pair(inside: 0.5, outside: 0.8)
    var out: [String: Bool] = [:]
    out["一起到头"] = near(pair.outside(when: 1), 1) && near(pair.outside(when: 0), 0) && near(pair.outside(when: 0.5), 0.8)
    out["走几成"] = near(pair.outside(when: 0.75), 0.9) && near(pair.outside(when: 0.25), 0.4)
    out["本来就在头上"] = near(Pair(inside: 1, outside: 0.6).outside(when: 1), 0.6) && near(Pair(inside: 1, outside: 0.6).outside(when: 0.5), 0.3) && near(Pair(inside: 0, outside: 0.3).outside(when: 0), 0.3) && near(Pair(inside: 0, outside: 0.3).outside(when: 1), 1)
    out["小动静不管"] = !worthMoving(from: 0.5, to: 0.51) && worthMoving(from: 0.5, to: 0.53) && worthMoving(from: 0.99, to: 1) && !worthMoving(from: 1, to: 1)
    out["一格"] = near(stepped(0.5, up: true, fine: false), 0.5625) && stepped(0.99, up: true, fine: false) == 1 && stepped(0.01, up: false, fine: true) == 0
    let one = [(key: "a", name: "DELL U2723QE")], two = one + [(key: "b", name: "LG HDR 4K")]
    out["只有一块就是它"] = speaker(device: "HDMI", onDisplay: true, systemCan: false, one) == "a"
    out["按名字认"] = speaker(device: "LG HDR 4K", onDisplay: true, systemCan: false, two) == "b"
    out["分不清就不动"] = speaker(device: "HDMI", onDisplay: true, systemCan: false, two) == nil && speaker(device: "LG", onDisplay: true, systemCan: false, [(key: "a", name: "LG"), (key: "b", name: "LG")]) == nil
    let (ins, ext) = (Ground.inside, Ground.outside)
    var walk = [Level(light: 0.1, dark: 0)]
    for _ in 0..<12 { walk.append(stepped(walk.last!, up: false, fine: false, ext, soft: false)) }
    out["到底接着压"] = walk[1].light > 0 && walk[2] == Level(light: 0, dark: 0) && near(walk[3].dark, 0.125) && walk.last == Level(light: 0, dark: 1)
    for _ in 0..<8 { walk.append(stepped(walk.last!, up: true, fine: false, ext, soft: false)) }
    out["先收压暗再变亮"] = walk.last == Level(light: 0, dark: 0) && near(stepped(walk.last!, up: true, fine: false, ext, soft: false).light, 0.0625)
    out["内建屏不灭灯"] = near(stepped(Level(light: 0.12, dark: 0), up: false, fine: false, ins, soft: false).light, 0.0625) && stepped(Level(light: 0, dark: 0), up: false, fine: false, ins, soft: false) == Level(light: 0, dark: 0) && near(stepped(Level(light: 0.07, dark: 0), up: false, fine: false, ins, soft: false).dark, 0.125)
    out["再低也看得见"] = [-9, 0, 0.5, 1, 9, Double.nan, .infinity].allSatisfy { shade(Level(light: 0, dark: $0), soft: false) >= deepest && shade(Level(light: $0, dark: 0), soft: true) >= softest } && shade(Level(light: 0, dark: 0), soft: false) == 1 && shade(Level(light: 1, dark: 0), soft: true) == 1 && softest < 0.15
    out["亮了就不压"] = settled(Level(light: 0.5, dark: 1), ext).dark == 0 && settled(Level(light: 0, dark: 1), ext).dark == 1 && settled(Level(light: 0.1, dark: 0.5), ins).dark == 0.5
    out["马上恢复"] = rescued(Level(light: 0, dark: 1), soft: false) == Level(light: 0.25, dark: 0) && rescued(Level(light: 0.1, dark: 0), soft: true) == Level(light: 1, dark: 0) && rescued(Level(light: 0.1, dark: 0), soft: false) == Level(light: 0.1, dark: 0)
    out["少了屏"] = lost(["a", "b"], ["a"]) && !lost(["a"], ["a", "b"]) && !lost(["a"], ["a"]) && lost(["a"], ["b"])
    out["该系统管的"] = speaker(device: "DELL U2723QE", onDisplay: true, systemCan: true, one) == nil && speaker(device: "MacBook Pro", onDisplay: false, systemCan: false, one) == nil && speaker(device: "x", onDisplay: true, systemCan: false, []) == nil
    return out
}
