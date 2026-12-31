// 按住 ⌘ 出来的那张单子：放得下放不下、什么时候该出来、系统的几个键。都不开窗口。
import AppKit

func checkHints() {
    var out: [String: Bool] = [:]
    let words = { (zh: String, _: String) in zh }
    let big = CGSize(width: 1600, height: 800)
    let little = HintPlan.make([3, 4], most: big)
    out["少的一列就够"] = little.columns <= 2 && !little.more && little.size.height < 500
    for groups in [[3], [40, 30, 20], [12, 55, 80, 31, 9, 44], [300, 200, 99], Array(repeating: 1, count: 90)] {
        for most in [big, CGSize(width: 900, height: 500), CGSize(width: 300, height: 200)] {
            let plan = HintPlan.make(groups, most: most)
            let bottom = plan.size.height - HintPlan.pad * 2 - (plan.more ? HintPlan.foot : 0)
            let good = plan.rows.count == groups.reduce(0, +) && plan.heads.count == groups.count && Set((plan.rows + plan.heads).map { "\($0)" }).count == plan.rows.count + plan.heads.count
                && plan.rows.allSatisfy { $0.y + plan.line <= bottom + 1 && $0.x < CGFloat(plan.columns) * plan.wide } && plan.size.width <= max(most.width, 226 + HintPlan.pad * 2) && plan.size.height <= max(most.height, 250)
                && plan.hidden(plan.columns - plan.shown).right == 0 && (plan.more ? plan.hidden(0).right > 0 : plan.hidden(0).right == 0)
            if !good { out["放得下、一条不少 \(groups) \(most)"] = false }
        }
    }
    out["放得下、一条不少"] = true
    out["修饰键"] = HintMods("⌃⌥F") == [.control, .option] && HintMods([.maskCommand, .maskShift]) == [.command, .shift]
    var hold = HintTrigger()
    out["按住"] = hold.flags(.command, at: 0) == .wait(1) && hold.flags([], at: 0.3) == .cancel && hold.flags([.command, .shift], at: 1) == .cancel && hold.flags(.command, at: 1.1) == .cancel
    hold.hold = 0
    out["关掉"] = hold.flags([], at: 2) == .cancel && hold.flags(.command, at: 3) == .cancel
    var twice = HintTrigger(double: true)
    out["连按两下"] = twice.flags(.command, at: 0) == .nothing && twice.flags([], at: 0.1) == .cancel && twice.flags(.command, at: 0.3) == .wait(HintTrigger.press)
    out["松开以后要重来"] = twice.flags([], at: 1.3) == .cancel && twice.flags(.command, at: 1.4) == .nothing
    _ = twice.flags([], at: 1.5)
    out["点了一下还要接着听，过后不用"] = twice.half && !hold.half
    out["隔太久不算"] = twice.flags(.command, at: 2) == .nothing
    _ = twice.other(); _ = twice.flags([], at: 2.1)
    out["用过快捷键不算"] = twice.flags(.command, at: 2.2) == .nothing
    let mine = systemKeys(["64": ["enabled": false], "32": ["enabled": true, "value": ["parameters": [109, 46, 0x140000]]], "163": ["enabled": true, "value": ["parameters": [110, 45, 0x100000]]], "36": ["enabled": true], "79": ["enabled": true, "value": ["parameters": [0xFFFF, 123, 0x840000]]]], words)
    let keys = Dictionary(uniqueKeysWithValues: mine.map { ($0.id, $0.keys) })
    out["系统的"] = keys[64] == nil && keys[32] == "⌃⌘M" && keys[163] == "⌘N" && keys[36] == "F11" && keys[79] == "⌃←" && keys[160] == nil && keys[28] == "⇧⌘3" && keys[65] == "⌥⌘␣"
    let found = { (name: String, typed: String) in Elements.findable(name).split(separator: "\n").contains { $0.contains(typed) } }
    out["拼音"] = found("重做", "chongzuo") && found("重做", "cz") && found("重做", "重做") && !found("重做", "虫") && found("新建窗口", "xjck") && found("还原", "huanyuan") && found("New Folder", "nf")
    expect("切换成英文", systemKeys([:]) { $1 }.first?.name == "Spotlight")
    for (name, ok) in out { expect("快捷键单子：\(name)", ok) }
}

/// 用编的快捷键离屏画几张，自己看样子用。
func drawHints(_ folder: URL) throws {
    try drawHint(folder.appendingPathComponent("hints.png"), 60)
    try drawHint(folder.appendingPathComponent("hints-dark.png"), 60, mods: "⇧⌘", dark: true)
    try drawHint(folder.appendingPathComponent("hints-many.png"), 300, CGSize(width: 1100, height: 600), rolled: 1)
}
private func drawHint(_ file: URL, _ count: Int, _ room: CGSize = CGSize(width: 1500, height: 800), rolled: Int = 0, mods: String = "⌘", dark: Bool = false) throws {
    let say = { (zh: String, _: String) in zh }
    let menus = [say("文件", "File"), say("编辑", "Edit"), say("显示", "View"), say("插入", "Insert"), say("格式", "Format"), say("窗口", "Window")]
    let marks = ["⌘", "⇧⌘", "⌥⌘", "⌃⌘", "⌥⇧⌘"]
    let names = [say("新建窗口", "New Window"), say("打开最近使用的", "Open Recent"), say("存储为网页，包含图片和样式", "Save as Web Page with Images and Styles"), say("粘贴并匹配样式", "Paste and Match Style"), say("放大", "Zoom In"), say("关闭", "Close")]
    let lines = (0..<count).map { n in HintLine(title: names[n * 7 % names.count], group: menus[n * menus.count / count], full: "\(n)", keys: marks[n * 3 % marks.count] + String(UnicodeScalar(65 + n % 26)!), on: n % 9 != 4) {} }
    let system = systemKeys([:], say).map { one in HintLine(title: one.name, group: say("系统", "System"), full: one.name, keys: one.keys, on: true) {} }
    let view = HintBoard()
    view.groups = HintLine.grouped(lines + system, pins: ["1", "8"], say)
    let size = view.arrange(room)
    view.frame = CGRect(origin: .zero, size: size)
    view.roll(-CGFloat(rolled), step: 1)
    view.mods = HintMods(mods)
    view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    try savePicture(view, file, NSColor(white: dark ? 0.16 : 0.93, alpha: 1))
}
