// 按住 ⌘ 出来的那张单子里只判断的：每条画在哪、什么时候该出来。都能自检，见 `check/CheckHints.swift`。
import CoreGraphics
import Foundation

/// 每条画在哪。窄一点、矮一点都放不下时就排到右边去，滚过去看，不丢下任何一条。
struct HintPlan: Equatable {
    var line: CGFloat = 22, wide: CGFloat = 250
    /// 每组标题和每条的左上角。
    var heads: [CGPoint] = []
    var rows: [CGPoint] = []
    var columns = 1
    /// 一眼能看到几列。
    var shown = 1
    var size = CGSize.zero
    static let pad: CGFloat = 24
    /// 有看不到的时候，底下留一行说还有几条。
    static let foot: CGFloat = 26
    var more: Bool { columns > shown }

    /// `groups` 是每组几条。
    static func make(_ groups: [Int], most: CGSize) -> HintPlan {
        // 先缩列宽，再缩行高；再小就看不清了
        let tries = [(250, 22), (226, 21), (206, 19)].map { try_(groups, wide: $0.0, line: $0.1, most: most, extra: 0) }
        if let good = tries.first(where: { !$0.more }) { return good }
        return try_(groups, wide: 226, line: 21, most: most, extra: foot)
    }
    private static func try_(_ groups: [Int], wide: CGFloat, line: CGFloat, most: CGSize, extra: CGFloat) -> HintPlan {
        let can = max(1, Int((most.width - pad * 2) / wide))
        let full = max(line * 4, most.height - pad * 2 - extra)
        // 内容少就矮一点，几列差不多齐
        let total = groups.reduce(CGFloat(0)) { $0 + (CGFloat($1) + 1.6) * line }
        var height = min(full, max(180, total / CGFloat(can) * 1.12))
        var plan = flow(groups, wide: wide, line: line, height: height)
        while plan.columns > can, height < full {
            height = min(full, height + line)
            plan = flow(groups, wide: wide, line: line, height: height)
        }
        plan.shown = min(can, plan.columns)
        plan.size = CGSize(width: CGFloat(plan.shown) * wide + pad * 2, height: height + pad * 2 + extra)
        return plan
    }
    private static func flow(_ groups: [Int], wide: CGFloat, line: CGFloat, height: CGFloat) -> HintPlan {
        var plan = HintPlan(line: line, wide: wide)
        var (column, y): (Int, CGFloat) = (0, 0)
        func room(_ need: CGFloat) { if y > 0, y + need > height + 0.5 { (column, y) = (column + 1, 0) } }
        for count in groups {
            room(line * 2) // 标题不单独留在最底下
            plan.heads.append(CGPoint(x: CGFloat(column) * wide, y: y))
            y += line
            for _ in 0..<count {
                room(line)
                plan.rows.append(CGPoint(x: CGFloat(column) * wide, y: y))
                y += line
            }
            y += line * 0.6
        }
        plan.columns = column + 1
        return plan
    }
    /// 滚到第几列时，左右各还有几条没露出来。
    func hidden(_ first: Int) -> (left: Int, right: Int) {
        (rows.filter { $0.x < CGFloat(first) * wide - 1 }.count, rows.filter { $0.x > CGFloat(first + shown) * wide - 1 }.count)
    }
}

struct HintMods: OptionSet {
    let rawValue: Int
    static let command = HintMods(rawValue: 1), shift = HintMods(rawValue: 2), option = HintMods(rawValue: 4), control = HintMods(rawValue: 8)
    init(rawValue: Int) { self.rawValue = rawValue }
    init(_ flags: CGEventFlags) {
        self = []
        for (flag, one) in [(CGEventFlags.maskCommand, HintMods.command), (.maskShift, .shift), (.maskAlternate, .option), (.maskControl, .control)] where flags.contains(flag) { insert(one) }
    }
    /// 从写出来的快捷键里认，例如 `⌃⌥⌘F`。
    init(_ keys: String) {
        self = []
        for (mark, one) in [("⌘", HintMods.command), ("⇧", .shift), ("⌥", .option), ("⌃", .control)] where keys.contains(mark) { insert(one) }
    }
}

/// 什么时候该出来：按住 ⌘，或者连按两下并按住。中间碰了别的就是在用快捷键，不算。
struct HintTrigger {
    enum Say: Equatable { case nothing, wait(Double), cancel }
    /// 两下之间最多隔多久，按着时多久算是“按住”。
    static let (gap, press) = (0.35, 0.22)
    var double: Bool
    var hold: Double
    private var now: HintMods = []
    private var down = -10.0
    /// 刚好好地点了一下 ⌘，是什么时候松开的。
    private var tapped = -10.0
    private var clean = false
    // 旧一点的 Swift 里，有 `private` 的就不给现成的
    init(double: Bool = false, hold: Double = 1) { (self.double, self.hold) = (double, hold) }
    /// 刚点了一下，也许还有第二下。
    var half: Bool { double && tapped > 0 }

    mutating func flags(_ mods: HintMods, at time: Double) -> Say {
        let was = now
        now = mods
        guard hold > 0 else { return .cancel }
        if mods == .command, was.isEmpty {
            let second = time - tapped <= Self.gap
            (down, clean, tapped) = (time, true, -10)
            return double ? (second ? .wait(Self.press) : .nothing) : .wait(hold)
        }
        if mods.isEmpty, was == .command, clean, time - down <= Self.gap { tapped = time } else { tapped = -10 }
        if !mods.isEmpty { clean = false }
        return .cancel
    }
    /// 按了别的键、点了鼠标、滚了一下。
    mutating func other() -> Say {
        (clean, tapped) = (false, -10)
        return .cancel
    }
}
