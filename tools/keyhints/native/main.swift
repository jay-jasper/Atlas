import AppKit

if CommandLine.arguments.dropFirst().first != "stay" { once(menuJobs) }

var options: [String: Any] = [:]
var pid: pid_t = 0

/// 按菜单分组，一列一列排下来。点一条就执行。
final class Board: NSView {
    var groups: [(name: String, items: [MenuItem])] = []
    private var rows: [(CGRect, MenuItem)] = []
    private var over: Int?
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    private let (line, wide, pad): (CGFloat, CGFloat, CGFloat) = (22, 250, 24)
    /// 几列、多高。放不下的就不画，总比字小得看不清好。
    func size(_ most: CGSize) -> CGSize {
        let count = groups.reduce(0) { $0 + $1.items.count + 2 }
        let columns = max(1, Int((most.width - pad * 2) / wide))
        let height = min(most.height, max(CGFloat(count) * line / CGFloat(columns) * 1.12, 180) + pad * 2)
        let used = min(columns, Int((CGFloat(count) * line / (height - pad * 2)).rounded(.up)) + 1)
        return CGSize(width: CGFloat(used) * wide + pad * 2, height: height)
    }
    override func draw(_: NSRect) {
        rows = []
        var at = CGPoint(x: pad, y: pad)
        let text = { (string: String, size: CGFloat, weight: NSFont.Weight, color: NSColor, box: CGRect, right: Bool) in
            let style = NSMutableParagraphStyle()
            (style.lineBreakMode, style.alignment) = (.byTruncatingTail, right ? .right : .left)
            (string as NSString).draw(in: box, withAttributes: [.font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: style])
        }
        func next(_ need: CGFloat) -> Bool {
            if at.y + need > bounds.height - pad { at = CGPoint(x: at.x + wide, y: pad) }
            return at.x + wide <= bounds.width - pad + 1
        }
        for (name, items) in groups {
            guard next(line * 2.4) else { return }
            text(name, 13, .semibold, .labelColor, CGRect(x: at.x + 8, y: at.y + 3, width: wide - 24, height: line), false)
            at.y += line
            for item in items {
                guard next(line) else { return }
                let box = CGRect(x: at.x, y: at.y, width: wide - 12, height: line)
                if over == rows.count {
                    NSColor.labelColor.withAlphaComponent(0.12).setFill()
                    NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
                }
                let color = item.on ? NSColor.labelColor : .tertiaryLabelColor
                text(item.keys, 13, .medium, color, CGRect(x: box.maxX - 78, y: at.y + 3, width: 70, height: line), true)
                text(item.title, 13, .regular, item.on ? .secondaryLabelColor : .tertiaryLabelColor, CGRect(x: at.x + 8, y: at.y + 3, width: box.width - 92, height: line), false)
                rows.append((box, item))
                at.y += line
            }
            at.y += line * 0.6
        }
    }
    private func row(_ event: NSEvent) -> Int? {
        let point = convert(event.locationInWindow, from: nil)
        return rows.firstIndex { $0.0.contains(point) }
    }
    override func updateTrackingAreas() {
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseMoved(with event: NSEvent) {
        let now = row(event)
        if now != over { (over, needsDisplay) = (now, true) }
    }
    override func mouseUp(with event: NSEvent) {
        guard let n = row(event) else { return }
        let item = rows[n].1
        hide()
        if item.on { item.element.act(kAXPressAction) }
    }
    func reset() { over = nil }
}
let board = Board()
let window = Cover(.zero, level: .statusBar)
let glass = NSVisualEffectView()
(glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
glass.layer?.cornerRadius = 18
glass.layer?.masksToBounds = true
board.autoresizingMask = [.width, .height]
glass.addSubview(board)
window.contentView = glass
window.hasShadow = true

func hide() { window.orderOut(nil) }
func show(_ app: NSRunningApplication, _ items: [MenuItem]) {
    guard !items.isEmpty else { return }
    let pins = (options["pins"] as? [String: [String]])?[app.bundleIdentifier ?? ""] ?? []
    let first = items.filter { pins.contains($0.titles.joined(separator: " › ")) }
    var groups: [(name: String, items: [MenuItem])] = first.isEmpty ? [] : [(say("常用", "Pinned"), first)]
    for item in items {
        if let n = groups.lastIndex(where: { $0.name == item.titles[0] }), n >= (first.isEmpty ? 0 : 1) { groups[n].items.append(item) } else { groups.append((item.titles[0], [item])) }
    }
    board.groups = groups
    board.reset()
    let screen = mouseScreen.visibleFrame
    let size = board.size(CGSize(width: screen.width * 0.92, height: screen.height * 0.86))
    window.setFrame(CGRect(x: screen.midX - size.width / 2, y: screen.midY - size.height / 2, width: size.width, height: size.height), display: true)
    board.frame = glass.bounds
    board.needsDisplay = true
    window.orderFrontRegardless()
}

/// 只按着 ⌘ 够久才出现。中间按了别的键或点了鼠标，就是在用快捷键，不出来。
var round = 0
var waiting = false
func cancel() {
    round += 1
    waiting = false
}
func flags(_ event: NSEvent) {
    let now = event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting([.capsLock, .numericPad, .function])
    guard now == .command, let hold = options["hold"] as? Double, hold > 0 else {
        cancel()
        return hide()
    }
    guard !waiting, let app = front.app else { return }
    waiting = true
    round += 1
    let mine = round
    DispatchQueue.main.asyncAfter(deadline: .now() + hold * 0.6) {
        guard mine == round else { return }
        DispatchQueue.global(qos: .userInteractive).async {
            let from = Date()
            let items = menus(app, only: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + max(0, hold * 0.4 - Date().timeIntervalSince(from))) { if mine == round { show(app, items) } }
        }
    }
}
listen { message in
    options = message
    allowed {
        guard !started else { return }
        started = true
        NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged, handler: flags)
        NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .rightMouseDown, .scrollWheel]) { _ in cancel(); hide() }
    }
}
var started = false
front.changed.append { cancel(); hide() }
stay()
