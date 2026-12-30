import CoreGraphics
import Foundation

/// 每条画在哪。窄一点、矮一点都放不下时就排到右边去，滚过去看，不丢下任何一条。
struct Plan: Equatable {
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
    static func make(_ groups: [Int], most: CGSize) -> Plan {
        // 先缩列宽，再缩行高；再小就看不清了
        let tries = [(250, 22), (226, 21), (206, 19)].map { try_(groups, wide: $0.0, line: $0.1, most: most, extra: 0) }
        if let good = tries.first(where: { !$0.more }) { return good }
        return try_(groups, wide: 226, line: 21, most: most, extra: foot)
    }
    private static func try_(_ groups: [Int], wide: CGFloat, line: CGFloat, most: CGSize, extra: CGFloat) -> Plan {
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
    private static func flow(_ groups: [Int], wide: CGFloat, line: CGFloat, height: CGFloat) -> Plan {
        var plan = Plan(line: line, wide: wide)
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

struct Mods: OptionSet {
    let rawValue: Int
    static let command = Mods(rawValue: 1), shift = Mods(rawValue: 2), option = Mods(rawValue: 4), control = Mods(rawValue: 8)
    init(rawValue: Int) { self.rawValue = rawValue }
    init(_ flags: CGEventFlags) {
        self = []
        for (flag, one) in [(CGEventFlags.maskCommand, Mods.command), (.maskShift, .shift), (.maskAlternate, .option), (.maskControl, .control)] where flags.contains(flag) { insert(one) }
    }
    /// 从写出来的快捷键里认，例如 `⌃⌥⌘F`。
    init(_ keys: String) {
        self = []
        for (mark, one) in [("⌘", Mods.command), ("⇧", .shift), ("⌥", .option), ("⌃", .control)] where keys.contains(mark) { insert(one) }
    }
}

/// 什么时候该出来：按住 ⌘，或者连按两下并按住。中间碰了别的就是在用快捷键，不算。
struct Trigger {
    enum Say: Equatable { case nothing, wait(Double), cancel }
    /// 两下之间最多隔多久，按着时多久算是“按住”。
    static let (gap, press) = (0.35, 0.22)
    var double = false
    var hold = 1.0
    private var now: Mods = []
    private var down = -10.0
    /// 刚好好地点了一下 ⌘，是什么时候松开的。
    private var tapped = -10.0
    private var clean = false

    mutating func flags(_ mods: Mods, at time: Double) -> Say {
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

func checkRules() -> [String: Bool] {
    var out: [String: Bool] = [:]
    let big = CGSize(width: 1600, height: 800)
    let little = Plan.make([3, 4], most: big)
    out["少的一列就够"] = little.columns <= 2 && !little.more && little.size.height < 500
    for groups in [[3], [40, 30, 20], [12, 55, 80, 31, 9, 44], [300, 200, 99], Array(repeating: 1, count: 90)] {
        for most in [big, CGSize(width: 900, height: 500), CGSize(width: 300, height: 200)] {
            let plan = Plan.make(groups, most: most)
            let bottom = plan.size.height - Plan.pad * 2 - (plan.more ? Plan.foot : 0)
            let good = plan.rows.count == groups.reduce(0, +) && plan.heads.count == groups.count && Set((plan.rows + plan.heads).map { "\($0)" }).count == plan.rows.count + plan.heads.count
                && plan.rows.allSatisfy { $0.y + plan.line <= bottom + 1 && $0.x < CGFloat(plan.columns) * plan.wide } && plan.size.width <= max(most.width, 226 + Plan.pad * 2) && plan.size.height <= max(most.height, 250)
                && plan.hidden(plan.columns - plan.shown).right == 0 && (plan.more ? plan.hidden(0).right > 0 : plan.hidden(0).right == 0)
            if !good { out["放得下、一条不少 \(groups) \(most)"] = false }
        }
    }
    out["放得下、一条不少"] = true
    out["修饰键"] = Mods("⌃⌥F") == [.control, .option] && Mods([.maskCommand, .maskShift]) == [.command, .shift]
    var hold = Trigger()
    out["按住"] = hold.flags(.command, at: 0) == .wait(1) && hold.flags([], at: 0.3) == .cancel && hold.flags([.command, .shift], at: 1) == .cancel && hold.flags(.command, at: 1.1) == .cancel
    hold.hold = 0
    out["关掉"] = hold.flags([], at: 2) == .cancel && hold.flags(.command, at: 3) == .cancel
    var twice = Trigger(double: true)
    out["连按两下"] = twice.flags(.command, at: 0) == .nothing && twice.flags([], at: 0.1) == .cancel && twice.flags(.command, at: 0.3) == .wait(Trigger.press)
    out["松开以后要重来"] = twice.flags([], at: 1.3) == .cancel && twice.flags(.command, at: 1.4) == .nothing
    _ = twice.flags([], at: 1.5)
    out["隔太久不算"] = twice.flags(.command, at: 2) == .nothing
    _ = twice.other(); _ = twice.flags([], at: 2.1)
    out["用过快捷键不算"] = twice.flags(.command, at: 2.2) == .nothing
    let mine = systemKeys(["64": ["enabled": false], "32": ["enabled": true, "value": ["parameters": [109, 46, 0x140000]]], "163": ["enabled": true, "value": ["parameters": [110, 45, 0x100000]]], "36": ["enabled": true], "79": ["enabled": true, "value": ["parameters": [0xFFFF, 123, 0x840000]]]])
    let keys = Dictionary(uniqueKeysWithValues: mine.map { ($0.id, $0.keys) })
    out["系统的"] = keys[64] == nil && keys[32] == "⌃⌘M" && keys[163] == "⌘N" && keys[36] == "F11" && keys[79] == "⌃←" && keys[160] == nil && keys[28] == "⇧⌘3" && keys[65] == "⌥⌘␣"
    let found = { (name: String, typed: String) in findable(name).split(separator: "\n").contains { $0.contains(typed) } }
    out["拼音"] = found("重做", "chongzuo") && found("重做", "cz") && found("重做", "重做") && !found("重做", "虫") && found("新建窗口", "xjck") && found("还原", "huanyuan") && found("New Folder", "nf")
    return out
}
