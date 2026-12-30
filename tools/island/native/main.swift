import AppKit

@_silgen_name("CGSMainConnectionID") private func connection() -> Int32
@_silgen_name("CGSCopyManagedDisplaySpaces") private func managed(_ connection: Int32, _ display: CFString?) -> Unmanaged<CFArray>?

struct Item {
    struct Button { let id: String, title: String, symbol: String? }
    let id: String, source: String, tool: String, title: String, note: String
    let progress: Double?, until: Double?, since: Double?
    let waiting: Bool, quiet: Bool
    let image: NSImage?
    let buttons: [Button]
    init(_ d: [String: Any]) {
        (id, source, tool, title, note) = (d["id"] as? String ?? "", d["tool"] as? String ?? "", d["name"] as? String ?? "", d["title"] as? String ?? "", d["note"] as? String ?? "")
        (progress, until, since) = (d["progress"] as? Double, d["until"] as? Double, d["since"] as? Double)
        (waiting, quiet) = (d["waiting"] as? Bool ?? false, d["quiet"] as? Bool ?? false)
        image = (d["image"] as? String).flatMap(Item.decode)
        buttons = (d["buttons"] as? [[String: Any]] ?? []).map { Button(id: $0["id"] as? String ?? "", title: $0["title"] as? String ?? "", symbol: ($0["symbol"] as? String).flatMap { name in NSImage(systemSymbolName: name, accessibilityDescription: nil) == nil ? nil : name }) }
    }
    /// 别的事一变，整份都会重新发来，图不用每次重新解。
    private static var seen: (text: String, image: NSImage)?
    private static func decode(_ text: String) -> NSImage? {
        if let seen, seen.text == text { return seen.image }
        guard let comma = text.firstIndex(of: ","), let data = Data(base64Encoded: String(text[text.index(after: comma)...])), let image = NSImage(data: data) else { return nil }
        seen = (text, image)
        return image
    }
    var key: String { source + "\n" + id }
    var rank: Int { waiting ? 0 : quiet ? 2 : 1 }
    var timed: Bool { until != nil || since != nil || progress != nil }
    /// 右边写的：倒数、正数、百分之几。
    var side: String {
        let now = Date().timeIntervalSince1970 * 1000
        if let until { return clock(max(0, until - now)) }
        if let since { return clock(max(0, now - since)) }
        if let progress { return "\(Int(progress * 100))%" }
        return ""
    }
    /// 有图的写谁唱的就够了，不再写是哪个工具。
    var line: String { [image == nil ? tool : "", note].filter { !$0.isEmpty }.joined(separator: "  ") }
    /// 给旁白的一句。
    var spoken: String { [waiting ? say("在等你", "Waiting for you") : "", title, tool, note, side].filter { !$0.isEmpty }.joined(separator: say("，", ", ")) }
    private func clock(_ ms: Double) -> String {
        let s = Int(ms / 1000)
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }
}
/// 旁白能读、能按的一样东西。
final class Spot: NSAccessibilityElement {
    private let words: () -> String, act: () -> Void
    init(_ parent: NSView, _ frame: CGRect, _ words: @escaping () -> String, _ act: @escaping () -> Void) {
        (self.words, self.act) = (words, act)
        super.init()
        setAccessibilityParent(parent)
        setAccessibilityRole(.button)
        setAccessibilityFrameInParentSpace(CGRect(x: frame.minX, y: parent.bounds.height - frame.maxY, width: frame.width, height: frame.height))
    }
    override func accessibilityLabel() -> String? { words() }
    override func accessibilityPerformPress() -> Bool { act(); return true }
}

/// 黑色的一条。收着时和刘海一样高，两边露出图标和数字；鼠标停一下往下展开，列出全部。
final class Island: NSView {
    struct Target: Equatable { var row: Int, button: Int? }
    private(set) var items: [Item] = []
    var door = Door()
    var notch: CGRect?
    /// 鼠标指着的，和按方向键选的。刚打开时都没有。
    private var pointed: Target?, chosen: Target?
    private var spots: [Spot] = []
    private var tips: [NSString] = []
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    // MARK: 放哪
    /// 收着时有多高：有刘海就和刘海一样。
    var bar: CGFloat { notch?.height ?? 30 }
    private var top: CGFloat { notch == nil ? 8 : bar + 2 }
    var size: CGSize {
        guard door.open else { return CGSize(width: notch.map { $0.width + 116 } ?? 240, height: bar) }
        let width = max(items.contains { !$0.buttons.isEmpty } ? 410 : 360, (notch?.width ?? 0) + 160)
        return CGSize(width: width, height: (rows(width).last?.box.maxY ?? top) + 8)
    }
    private func rows(_ width: CGFloat) -> [Row] { place(items.map { item in (item.image != nil, item.timed, item.buttons.map { wide($0, item.buttons.count > 2 ? 76 : 96) }) }, width: width, top: top) }
    private func wide(_ button: Item.Button, _ most: CGFloat) -> CGFloat {
        button.symbol != nil ? 32 : min(most, ceil((button.title as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium)]).width) + 20)
    }
    private func hit(_ at: CGPoint) -> Target? {
        guard door.open, let n = rows(bounds.width).firstIndex(where: { $0.box.contains(at) }) else { return nil }
        return Target(row: n, button: rows(bounds.width)[n].buttons.firstIndex { $0.insetBy(dx: -2, dy: -6).contains(at) })
    }

    // MARK: 画
    override func draw(_: NSRect) {
        let r: CGFloat = door.open ? 20 : 11
        NSColor.black.setFill()
        // 贴着屏幕上边，只有下面两个角是圆的
        NSBezierPath(roundedRect: CGRect(x: 0, y: notch == nil ? 0 : -r * 2, width: bounds.width, height: bounds.height + (notch == nil ? 0 : r * 2)), xRadius: r, yRadius: r).fill()
        door.open ? drawRows() : drawBar()
    }
    private func drawBar() {
        guard let n = lead(items.map(\.rank)) else { return }
        let first = items[n]
        // 停着的歌没有时间，写“暂停了”
        let brief = first.note.components(separatedBy: "  ")[0]
        let words = !first.side.isEmpty ? first.side : items.count > 1 ? "\(items.count)" : brief.count <= 6 ? brief : ""
        guard let notch else {
            let left: CGFloat = first.image == nil ? 14 : 36
            if first.image != nil { mark(CGRect(x: 10, y: 5, width: 20, height: 20), first) }
            text(first.title, CGRect(x: left, y: 6, width: bounds.width - left - 78, height: 18), 13, .medium, .white)
            return text(words, CGRect(x: bounds.width - 76, y: 6, width: 62, height: 18), 13, .medium, color(first), .right)
        }
        let side = (bounds.width - notch.width) / 2
        let big: CGFloat = first.image == nil ? 14 : 22
        mark(CGRect(x: (side - big) / 2, y: (bar - big) / 2, width: big, height: big), first)
        text(words, CGRect(x: side + notch.width, y: bar / 2 - 8, width: side - 6, height: 17), 12, .semibold, color(first), .center)
    }
    private func drawRows() {
        for (n, (item, row)) in zip(items, rows(bounds.width)).enumerated() {
            let here = pointed?.row == n ? pointed : nil
            if let here, here.button == nil { NSColor(white: 1, alpha: 0.09).setFill(); NSBezierPath(roundedRect: row.box, xRadius: 10, yRadius: 10).fill() }
            if chosen == Target(row: n, button: nil) { outline(row.box, 10) }
            mark(row.mark, item)
            text(item.title, CGRect(x: row.words.minX, y: row.words.minY, width: row.words.width, height: 18), 13, .medium, .white)
            text(item.line, CGRect(x: row.words.minX, y: row.words.minY + 18, width: row.words.width, height: 16), 11.5, .regular, NSColor(white: 0.68, alpha: 1))
            if row.side != .zero { text(item.side, row.side, 14, .semibold, color(item), .right) }
            for (b, (button, box)) in zip(item.buttons, row.buttons).enumerated() {
                NSColor(white: 1, alpha: here?.button == b ? 0.26 : button.symbol == nil ? 0.15 : 0).setFill()
                NSBezierPath(roundedRect: box, xRadius: 14, yRadius: 14).fill()
                if chosen == Target(row: n, button: b) { outline(box, 14) }
                if let symbol = button.symbol, let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 14, weight: .semibold).applying(.init(paletteColors: [.white]))) {
                    image.draw(in: CGRect(x: box.midX - image.size.width / 2, y: box.midY - image.size.height / 2, width: image.size.width, height: image.size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                } else { text(button.title, CGRect(x: box.minX + 6, y: box.midY - 8, width: box.width - 12, height: 17), 12, .medium, .white, .center) }
            }
        }
    }
    private func outline(_ box: CGRect, _ r: CGFloat) {
        let path = NSBezierPath(roundedRect: box.insetBy(dx: 1, dy: 1), xRadius: r - 1, yRadius: r - 1)
        path.lineWidth = 2
        NSColor.white.setStroke()
        path.stroke()
    }
    private func color(_ item: Item) -> NSColor { item.waiting ? .systemOrange : .white }
    private func mark(_ box: CGRect, _ item: Item) {
        if let image = item.image {
            NSGraphicsContext.saveGraphicsState()
            NSBezierPath(roundedRect: box, xRadius: box.width / 5, yRadius: box.width / 5).addClip()
            image.draw(in: box, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
            return NSGraphicsContext.restoreGraphicsState()
        }
        let ring = NSBezierPath(ovalIn: box)
        ring.lineWidth = 2.5
        NSColor(white: 0.35, alpha: 1).setStroke()
        ring.stroke()
        let arc = NSBezierPath()
        arc.lineWidth = 2.5
        arc.lineCapStyle = .round
        color(item).setStroke()
        arc.appendArc(withCenter: CGPoint(x: box.midX, y: box.midY), radius: box.width / 2, startAngle: -90, endAngle: -90 + 360 * (item.progress ?? 1))
        arc.stroke()
    }
    private func text(_ string: String, _ box: CGRect, _ size: CGFloat, _ weight: NSFont.Weight, _ color: NSColor, _ side: NSTextAlignment = .left) {
        let style = NSMutableParagraphStyle()
        (style.lineBreakMode, style.alignment) = (.byTruncatingTail, side)
        (string as NSString).draw(in: box, withAttributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: style])
    }

    // MARK: 鼠标
    override func updateTrackingAreas() {
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with _: NSEvent) { door.enter(ProcessInfo.processInfo.systemUptime); wake() }
    override func mouseExited(with _: NSEvent) { point(nil); door.leave(ProcessInfo.processInfo.systemUptime); wake() }
    override func mouseMoved(with event: NSEvent) { point(hit(convert(event.locationInWindow, from: nil))) }
    override func mouseUp(with event: NSEvent) {
        let at = convert(event.locationInWindow, from: nil)
        guard bounds.contains(at) else { return }
        if let target = hit(at) { return act(target) }
        guard !door.open else { return }
        // 只有一件、又没有按钮可按，就不用先展开
        if items.count == 1, items[0].buttons.isEmpty { act(Target(row: 0, button: nil)) } else { change { $0.tap() } }
    }
    private func point(_ next: Target?) { if next != pointed { pointed = next; needsDisplay = true } }
    /// 到点了再看一眼鼠标在不在。
    private func wake() {
        guard let due = door.due else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, due - ProcessInfo.processInfo.systemUptime)) { [weak self] in
            guard let self, let window = self.window else { return }
            self.change { $0.look(ProcessInfo.processInfo.systemUptime, inside: window.frame.contains(NSEvent.mouseLocation)) }
        }
    }
    private func act(_ target: Target) {
        guard items.indices.contains(target.row) else { return }
        let item = items[target.row]
        if let n = target.button {
            guard item.buttons.indices.contains(n) else { return }
            return tell(["of": item.source, "id": item.id, "button": item.buttons[n].id])
        }
        change { $0.shut() }
        tell(["of": item.source, "id": item.id])
    }

    // MARK: 键盘
    override func keyDown(with event: NSEvent) {
        switch event.keyCode {
        case 53: change { $0.shut() }
        case 125, 126: choose(row: event.keyCode == 125 ? 1 : -1)
        case 123, 124: choose(button: event.keyCode == 124 ? 1 : -1)
        case 36, 76, 49: if let chosen { act(chosen) }
        default: super.keyDown(with: event)
        }
    }
    private func choose(row step: Int) {
        guard !items.isEmpty else { return }
        let next = chosen.map { min(max($0.row + step, 0), items.count - 1) } ?? (step > 0 ? 0 : items.count - 1)
        pick(Target(row: next, button: nil))
    }
    private func choose(button step: Int) {
        guard let now = chosen else { return }
        let next = (now.button ?? -1) + step
        pick(Target(row: now.row, button: next < 0 ? nil : min(next, items[now.row].buttons.count - 1)))
    }
    private func pick(_ target: Target) {
        var target = target
        if let n = target.button, n < 0 { target.button = nil }
        chosen = target
        needsDisplay = true
        announce(target.button.map { items[target.row].buttons[$0].title } ?? items[target.row].spoken)
    }
    private func announce(_ words: String) {
        guard let window else { return }
        NSAccessibility.post(element: window, notification: .announcementRequested, userInfo: [.announcement: words, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }

    // MARK: 旁白
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .group }
    override func accessibilityLabel() -> String? { say("刘海岛", "Notch island") }
    override func accessibilityChildren() -> [Any]? { spots }
    /// 位置变了以后重新摆。字是读的时候才算，时间不会旧。
    private func describe() {
        removeAllToolTips()
        tips = []
        if door.open {
            spots = zip(items, rows(bounds.width)).enumerated().flatMap { n, pair in
                let (item, row) = pair
                return [Spot(self, row.box, { item.spoken }, { [weak self] in self?.act(Target(row: n, button: nil)) })] + zip(item.buttons, row.buttons).enumerated().map { b, one in
                    if one.0.symbol != nil { tips.append(one.0.title as NSString); addToolTip(one.1, owner: tips.last!, userData: nil) }
                    return Spot(self, one.1, { say("\(one.0.title)，\(item.title)", "\(one.0.title), \(item.title)") }, { [weak self] in self?.act(Target(row: n, button: b)) })
                }
            }
        } else {
            spots = lead(items.map(\.rank)).map { n in
                let (item, count) = (items[n], items.count)
                return [Spot(self, bounds, { item.spoken + (count > 1 ? say("，一共 \(count) 件，按下展开", ", \(count) in all. Press to expand") : say("，按下展开", ". Press to expand")) }, { [weak self] in self?.change { $0.toggle() } })]
            } ?? []
        }
        NSAccessibility.post(element: self, notification: .layoutChanged)
    }

    // MARK: 开合
    func show(_ next: [Item]) {
        let held = chosen.flatMap { items.indices.contains($0.row) ? items[$0.row].key : nil }
        items = arrange(next, after: items, key: \.key, rank: \.rank)
        // 选着的那一行挪了、没了，跟着走
        if let old = chosen { chosen = items.firstIndex { $0.key == held }.map { Target(row: $0, button: old.button.flatMap { b in items.first { $0.key == held }!.buttons.indices.contains(b) ? b : nil }) } }
        pointed = nil
        layoutWindow(window?.isVisible == true)
    }
    func change(_ step: (inout Door) -> Void) {
        let before = door.state
        step(&door)
        guard door.state != before else { return }
        (pointed, chosen) = (nil, nil)
        // 用快捷键打开时才拿键盘；收起时先收掉窗口，键盘才会回到原来的应用
        if before == .held { window?.orderOut(nil) }
        layoutWindow(before != .held)
        guard door.state == .held, let window, window.isVisible else { return }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(self)
        announce(items.map(\.spoken).joined(separator: say("。", ". ")))
    }
    /// 有刘海放刘海上，没有就在屏幕上边中间放一小条。
    func layoutWindow(_ animated: Bool) {
        guard let window, let screen = NSScreen.screens.first(where: { $0.safeAreaInsets.top > 0 }) ?? NSScreen.screens.first else { return }
        // 全屏时用户自己按了快捷键，还是给他看
        guard !items.isEmpty, door.state == .held || !full(screen) else { door.shut(); return window.orderOut(nil) }
        if screen.safeAreaInsets.top > 0, let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea {
            notch = CGRect(x: left.maxX, y: screen.frame.maxY - screen.safeAreaInsets.top, width: right.minX - left.maxX, height: screen.safeAreaInsets.top)
        } else { notch = nil }
        let top = notch == nil ? screen.visibleFrame.maxY - 6 : screen.frame.maxY
        let frame = CGRect(x: (notch?.midX ?? screen.frame.midX) - size.width / 2, y: top - size.height, width: size.width, height: size.height)
        window.orderFrontRegardless()
        if animated, frame != window.frame, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.22
                context.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1)
                window.animator().setFrame(frame, display: true)
            } completionHandler: { [weak self] in self?.describe() }
        } else {
            window.setFrame(frame, display: true)
            describe()
        }
        needsDisplay = true
    }
    private func full(_ screen: NSScreen) -> Bool {
        let id = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID).flatMap { CGDisplayCreateUUIDFromDisplayID($0)?.takeRetainedValue() }.flatMap { CFUUIDCreateString(nil, $0) as String? }
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let boxes = list.filter { $0[kCGWindowLayer as String] as? Int == 0 }.compactMap { ($0[kCGWindowBounds as String] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) } }
        return covered(space: kind(managed(connection(), nil)?.takeRetainedValue() as? [[String: Any]] ?? [], of: id), windows: boxes, screen: flip(screen.frame))
    }
}
let island = Island()
if let first = CommandLine.arguments.dropFirst().first, first == "check" || first == "draw" { try inspect(first, Array(CommandLine.arguments.dropFirst(2))) }

let window = Cover(.zero, level: .init(NSWindow.Level.mainMenu.rawValue + 2))
// 用鼠标点它不拿走键盘，用户正在打的字不断
(window.contentView, window.becomesKeyOnlyIfNeeded, window.allowsToolTipsWhenApplicationIsInactive) = (island, true, true)
listen { message in
    if let wait = message["wait"] as? String { island.door.wait = Double(wait) }
    if let items = message["items"] as? [[String: Any]] { island.show(items.map(Item.init)) }
    if message["toggle"] != nil { island.change { $0.toggle() } }
}
NotificationCenter.default.addObserver(forName: NSWindow.didResignKeyNotification, object: window, queue: .main) { _ in if island.door.state == .held { island.change { $0.shut() } } }
NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in island.layoutWindow(false) }
for name in [NSWorkspace.activeSpaceDidChangeNotification, NSWorkspace.didActivateApplicationNotification] {
    NSWorkspace.shared.notificationCenter.addObserver(forName: name, object: nil, queue: .main) { _ in DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { island.layoutWindow(false) } }
}
// 数字要跟着走。没有东西时什么都不做
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in if window.isVisible { island.needsDisplay = true } }
stay()
