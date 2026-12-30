import AppKit

struct Line {
    let title: String
    let group: String
    /// 从菜单名写到底，置顶按它认。
    let full: String
    let keys: String
    let on: Bool
    let run: () -> Void
}
func systemLines() -> [Line] {
    let group = say("系统", "System")
    return systemKeys().map { one in Line(title: one.name, group: group, full: "\(group) › \(one.name)", keys: one.keys, on: one.code != 0xFFFF) { one.run() } }
}
/// 置顶的单独一组放最前，别的按菜单分。
func grouped(_ lines: [Line], pins: [String]) -> [(name: String, lines: [Line])] {
    let first = lines.filter { pins.contains($0.full) }
    var groups: [(name: String, lines: [Line])] = []
    for one in lines { if let n = groups.firstIndex(where: { $0.name == one.group }) { groups[n].lines.append(one) } else { groups.append((one.group, [one])) } }
    return (first.isEmpty ? [] : [(say("常用", "Pinned"), first)]) + groups
}

/// 按菜单分组，一列一列排下来。点一条就执行。
final class Board: NSView {
    var groups: [(name: String, lines: [Line])] = []
    var picked: (Line) -> Void = { _ in }
    private(set) var plan = Plan()
    /// 现在按着什么；多按了别的，对不上的就暗下去。
    var mods: Mods = .command { didSet { if mods != oldValue { needsDisplay = true } } }
    private var lines: [Line] { groups.flatMap(\.lines) }
    private var over: Int?
    /// 左边第一列是第几列。
    private var first = 0
    private var rolled: CGFloat = 0
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    func arrange(_ most: CGSize) -> CGSize {
        plan = Plan.make(groups.map(\.lines.count), most: most)
        (over, first, rolled, mods) = (nil, 0, 0, .command)
        return plan.size
    }
    /// 一列一列地过，不停在半列上。竖着滚、横着滚都行。
    func scroll(_ event: CGEvent) {
        let smooth = event.getIntegerValueField(.scrollWheelEventIsContinuous) != 0
        let (y, x) = smooth ? (event.getDoubleValueField(.scrollWheelEventPointDeltaAxis1), event.getDoubleValueField(.scrollWheelEventPointDeltaAxis2)) : (event.getDoubleValueField(.scrollWheelEventDeltaAxis1), event.getDoubleValueField(.scrollWheelEventDeltaAxis2))
        roll(CGFloat(abs(x) > abs(y) ? x : y), step: smooth ? 60 : 1)
    }
    func roll(_ by: CGFloat, step: CGFloat) {
        rolled -= by
        let columns = Int(rolled / step)
        guard columns != 0 else { return }
        rolled = 0
        let next = min(max(first + columns, 0), plan.columns - plan.shown)
        if next != first { (first, over, needsDisplay) = (next, nil, true) }
    }
    private func box(_ n: Int) -> CGRect { CGRect(x: Plan.pad + plan.rows[n].x - CGFloat(first) * plan.wide, y: Plan.pad + plan.rows[n].y, width: plan.wide - 12, height: plan.line) }
    private func visible(_ x: CGFloat) -> Bool { x >= CGFloat(first) * plan.wide - 1 && x < CGFloat(first + plan.shown) * plan.wide - 1 }

    override func draw(_: NSRect) {
        let small: CGFloat = plan.line < 21 ? 12 : 13
        let text = { (string: String, weight: NSFont.Weight, color: NSColor, box: CGRect, side: NSTextAlignment) in
            let style = NSMutableParagraphStyle()
            (style.lineBreakMode, style.alignment) = (.byTruncatingTail, side)
            (string as NSString).draw(in: box, withAttributes: [.font: NSFont.systemFont(ofSize: small, weight: weight), .foregroundColor: color, .paragraphStyle: style])
        }
        for (n, at) in plan.heads.enumerated() where visible(at.x) {
            text(groups[n].name, .semibold, .labelColor, CGRect(x: Plan.pad + at.x - CGFloat(first) * plan.wide + 8, y: Plan.pad + at.y + 3, width: plan.wide - 24, height: plan.line), .left)
        }
        for (n, one) in lines.enumerated() where visible(plan.rows[n].x) {
            let box = box(n)
            if over == n {
                NSColor.labelColor.withAlphaComponent(0.12).setFill()
                NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
            }
            let fits = mods == .command || Mods(one.keys) == mods
            let (key, name): (NSColor, NSColor) = !fits ? (.quaternaryLabelColor, .quaternaryLabelColor) : mods != .command ? (.labelColor, .labelColor) : one.on ? (.labelColor, .secondaryLabelColor) : (.tertiaryLabelColor, .tertiaryLabelColor)
            text(one.keys, .medium, key, CGRect(x: box.maxX - 78, y: box.minY + 3, width: 70, height: plan.line), .right)
            text(one.title, .regular, name, CGRect(x: box.minX + 8, y: box.minY + 3, width: box.width - 92, height: plan.line), .left)
        }
        guard plan.more else { return }
        let hidden = plan.hidden(first)
        let foot = CGRect(x: Plan.pad + 8, y: bounds.maxY - Plan.pad - 14, width: bounds.width - Plan.pad * 2 - 16, height: 20)
        if hidden.left > 0 { text(say("左边还有 \(hidden.left) 条", "\(hidden.left) more on the left"), .medium, .secondaryLabelColor, foot, .left) }
        text(hidden.right > 0 ? say("右边还有 \(hidden.right) 条，滚一下看", "\(hidden.right) more on the right. Scroll to see them") : say("到头了", "That’s all"), .medium, .secondaryLabelColor, foot, .right)
    }
    private func row(_ event: NSEvent) -> Int? {
        let point = convert(event.locationInWindow, from: nil)
        return plan.rows.indices.first { visible(plan.rows[$0].x) && box($0).contains(point) }
    }
    override func updateTrackingAreas() {
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseMoved(with event: NSEvent) {
        let now = row(event)
        if now != over { (over, needsDisplay) = (now, true) }
    }
    override func mouseUp(with event: NSEvent) { if let n = row(event) { picked(lines[n]) } }
}

/// 用编的快捷键离屏画一张，自己看样子用：`draw 图.png 条数 宽 高 滚几列 按着什么 dark`。
func draw(_ args: [String]) -> Never {
    let number = { (n: Int, or: Int) in args.count > n ? Int(args[n]) ?? or : or }
    let menus = [say("文件", "File"), say("编辑", "Edit"), say("显示", "View"), say("插入", "Insert"), say("格式", "Format"), say("窗口", "Window")]
    let marks = ["⌘", "⇧⌘", "⌥⌘", "⌃⌘", "⌥⇧⌘"]
    let names = [say("新建窗口", "New Window"), say("打开最近使用的", "Open Recent"), say("存储为网页，包含图片和样式", "Save as Web Page with Images and Styles"), say("粘贴并匹配样式", "Paste and Match Style"), say("放大", "Zoom In"), say("关闭", "Close")]
    let count = number(1, 60)
    let lines = (0..<count).map { n in Line(title: names[n * 7 % names.count], group: menus[n * menus.count / count], full: "\(n)", keys: marks[n * 3 % marks.count] + String(UnicodeScalar(65 + n % 26)!), on: n % 9 != 4) {} }
    let system = systemKeys([:]).map { one in Line(title: one.name, group: say("系统", "System"), full: one.name, keys: one.keys, on: true) {} }
    let view = Board()
    view.groups = grouped(lines + system, pins: ["1", "8"])
    let size = view.arrange(CGSize(width: number(2, 1500), height: number(3, 800)))
    view.frame = CGRect(origin: .zero, size: size)
    view.roll(-CGFloat(number(4, 0)), step: 1)
    if args.count > 5 { view.mods = Mods(args[5]) }
    let dark = args.last == "dark"
    view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    view.wantsLayer = true
    view.layer?.backgroundColor = NSColor(white: dark ? 0.16 : 0.93, alpha: 1).cgColor
    let image = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
    view.cacheDisplay(in: view.bounds, to: image)
    try? image.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: args[0]))
    exit(0)
}
