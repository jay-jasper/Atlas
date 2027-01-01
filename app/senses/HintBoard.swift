// 按住 ⌘ 出来的那张单子：按菜单分组，一列一列。
import AppKit

struct HintLine {
    let title: String
    let group: String
    /// 从菜单名写到底，置顶按它认。
    let full: String
    let keys: String
    let on: Bool
    let run: () -> Void
}
extension HintLine {
    static func system(_ words: (String, String) -> String) -> [HintLine] {
        let group = words("系统", "System")
        return systemKeys(words).map { one in HintLine(title: one.name, group: group, full: "\(group) › \(one.name)", keys: one.keys, on: one.code != 0xFFFF) { one.run() } }
    }
    /// 置顶的单独一组放最前，别的按菜单分。
    static func grouped(_ lines: [HintLine], pins: [String], _ words: (String, String) -> String) -> [(name: String, lines: [HintLine])] {
        let first = lines.filter { pins.contains($0.full) }
        var groups: [(name: String, lines: [HintLine])] = []
        for one in lines { if let n = groups.firstIndex(where: { $0.name == one.group }) { groups[n].lines.append(one) } else { groups.append((one.group, [one])) } }
        return (first.isEmpty ? [] : [(words("常用", "Pinned"), first)]) + groups
    }
}

/// 按菜单分组，一列一列排下来。点一条就执行。
final class HintBoard: NSView {
    var groups: [(name: String, lines: [HintLine])] = []
    var picked: (HintLine) -> Void = { _ in }
    var scrolled: () -> Void = {}
    var words: (String, String) -> String = { zh, _ in zh }
    private(set) var plan = HintPlan()
    /// 现在按着什么；多按了别的，对不上的就暗下去。
    var mods: HintMods = .command { didSet { if mods != oldValue { needsDisplay = true } } }
    private var lines: [HintLine] { groups.flatMap(\.lines) }
    private var over: Int?
    /// 左边第一列是第几列。
    private var first = 0
    private var rolled: CGFloat = 0
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    func arrange(_ most: CGSize) -> CGSize {
        plan = HintPlan.make(groups.map(\.lines.count), most: most)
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
    private func box(_ n: Int) -> CGRect { CGRect(x: HintPlan.pad + plan.rows[n].x - CGFloat(first) * plan.wide, y: HintPlan.pad + plan.rows[n].y, width: plan.wide - 12, height: plan.line) }
    private func visible(_ x: CGFloat) -> Bool { x >= CGFloat(first) * plan.wide - 1 && x < CGFloat(first + plan.shown) * plan.wide - 1 }

    override func draw(_: NSRect) {
        let small: CGFloat = plan.line < 21 ? 12 : 13
        let text = { (string: String, weight: NSFont.Weight, color: NSColor, box: CGRect, side: NSTextAlignment) in
            let style = NSMutableParagraphStyle()
            (style.lineBreakMode, style.alignment) = (.byTruncatingTail, side)
            (string as NSString).draw(in: box, withAttributes: [.font: NSFont.systemFont(ofSize: small, weight: weight), .foregroundColor: color, .paragraphStyle: style])
        }
        for (n, at) in plan.heads.enumerated() where visible(at.x) {
            text(groups[n].name, .semibold, .labelColor, CGRect(x: HintPlan.pad + at.x - CGFloat(first) * plan.wide + 8, y: HintPlan.pad + at.y + 3, width: plan.wide - 24, height: plan.line), .left)
        }
        for (n, one) in lines.enumerated() where visible(plan.rows[n].x) {
            let box = self.box(n)
            if over == n {
                NSColor.labelColor.withAlphaComponent(0.12).setFill()
                NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
            }
            let fits = mods == .command || HintMods(one.keys) == mods
            let (key, name): (NSColor, NSColor) = !fits ? (.quaternaryLabelColor, .quaternaryLabelColor) : mods != .command ? (.labelColor, .labelColor) : one.on ? (.labelColor, .secondaryLabelColor) : (.tertiaryLabelColor, .tertiaryLabelColor)
            text(one.keys, .medium, key, CGRect(x: box.maxX - 78, y: box.minY + 3, width: 70, height: plan.line), .right)
            text(one.title, .regular, name, CGRect(x: box.minX + 8, y: box.minY + 3, width: box.width - 92, height: plan.line), .left)
        }
        guard plan.more else { return }
        let hidden = plan.hidden(first)
        let foot = CGRect(x: HintPlan.pad + 8, y: bounds.maxY - HintPlan.pad - 14, width: bounds.width - HintPlan.pad * 2 - 16, height: 20)
        if hidden.left > 0 { text(words("左侧还有 \(hidden.left) 条", "\(hidden.left) more on the left"), .medium, .secondaryLabelColor, foot, .left) }
        text(hidden.right > 0 ? words("右侧还有 \(hidden.right) 条，滚动查看", "\(hidden.right) more on the right. Scroll to see them") : words("已显示全部", "That’s all"), .medium, .secondaryLabelColor, foot, .right)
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
    /// 放得下时没得滚。放不下时滚轮在 `ShortcutHints` 那边先收走了，到不了这里。
    override func scrollWheel(with _: NSEvent) { scrolled() }
    override func mouseUp(with event: NSEvent) { if let n = row(event) { picked(lines[n]) } }
}
