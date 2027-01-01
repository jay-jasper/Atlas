// 显示器的亮度怎么算：跟着内建屏走多少、到底以后压几成、音量键该调哪块。只管算，不碰显示器。
// 都能自检，见 `check/CheckDisplays.swift`。
import Foundation

enum LightRules {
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
    static func worthMoving(from now: Double, to next: Double) -> Bool {
        let gap = abs(next - now)
        return gap >= 0.02 || (next == 0 || next == 1) && gap > 0.004
    }
    static func stepped(_ now: Double, up: Bool, fine: Bool) -> Double {
        let step = fine ? 1.0 / 64 : 1.0 / 16
        return min(max(now + (up ? step : -step), 0), 1)
    }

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
    static let (deepest, softest) = (0.15, 0.08)
    /// 画面要乘上多少。不管给什么，都不会低过上面两个数。
    static func shade(_ level: Level, soft: Bool) -> Double {
        let part = { (x: Double, other: Double) -> Double in x.isFinite ? min(max(x, 0), 1) : other }
        if soft { return softest + (1 - softest) * part(level.light, 1) }
        return 1 - (1 - deepest) * part(level.dark, 0)
    }
    /// 亮度离了底，压暗就收掉，不会又亮又压着。
    static func settled(_ level: Level, _ ground: Ground) -> Level { ground.low(level.light) ? level : Level(light: level.light, dark: 0) }
    /// 走一格：往下先到底，再压暗；往上先把压暗收回来。
    static func stepped(_ now: Level, up: Bool, fine: Bool, _ ground: Ground, soft: Bool) -> Level {
        if soft { return Level(light: stepped(now.light, up: up, fine: fine), dark: 0) }
        let step = fine ? 1.0 / 32 : 1.0 / 8
        let dark = min(max(now.dark + (up ? -step : step), 0), 1)
        if up { return now.dark > 0 ? Level(light: now.light, dark: dark) : Level(light: stepped(now.light, up: true, fine: fine), dark: 0) }
        // 灯已经灭了的，再压也看不出来，还要多按好几下才回得来
        if now.light < ground.bottom - 0.005 { return now }
        return ground.low(now.light) ? Level(light: now.light, dark: dark) : Level(light: max(stepped(now.light, up: false, fine: fine), ground.bottom), dark: 0)
    }
    /// 马上恢复：压暗全收掉，灯在最低的也抬到看得清。没压过的不动。
    static func rescued(_ now: Level, soft: Bool) -> Level {
        if soft { return Level(light: 1, dark: 0) }
        return now.dark > 0 ? Level(light: max(now.light, 0.25), dark: 0) : now
    }
    /// 少了哪块屏。少了就把压暗都收掉：接下来看哪块、在哪儿看，都说不准了。
    static func lost(_ before: [String], _ now: [String]) -> Bool { !Set(before).subtracting(now).isEmpty }

    /// 按音量键该调哪块屏。声音不是从显示器出的、系统自己调得了的，都交给系统。
    /// 有好几块都对得上就不猜，免得调错。
    static func speaker(device: String, onDisplay: Bool, systemCan: Bool, _ loud: [(key: String, name: String)]) -> String? {
        guard onDisplay, !systemCan else { return nil }
        let device = device.lowercased()
        let named = loud.filter { one in
            let name = one.name.lowercased()
            return !name.isEmpty && !device.isEmpty && (device.contains(name) || name.contains(device))
        }
        if named.count == 1 { return named[0].key }
        return named.isEmpty && loud.count == 1 ? loud[0].key : nil
    }
}
