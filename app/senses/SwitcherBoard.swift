// 那一排窗口：小图、标题、是谁。换窗口的面板和程序坞预览共用，颜色由工具给，文字跟着工具的语言。
import AppKit

private let (gap, pad, noteTall, listWide, previewWide, headTall) = (Panes.gap, Panes.pad, Panes.noteTall, Panes.listWide, Panes.previewWide, Panes.headTall)

/// 工具现在的颜色，由界面那边传过来。
struct PaneSkin {
    var panel = NSColor.windowBackgroundColor, text = NSColor.labelColor, sub = NSColor.secondaryLabelColor, selected = NSColor.labelColor.withAlphaComponent(0.14), accent = NSColor.controlAccentColor
    var dark: Bool?
    init(_ given: [String: Any]? = nil) {
        guard let given else { return }
        func color(_ name: String) -> NSColor? {
            guard let hex = given[name] as? String, hex.hasPrefix("#"), let n = UInt64(hex.dropFirst(), radix: 16) else { return nil }
            let (rgb, alpha) = hex.count > 7 ? (n >> 8, CGFloat(n & 255) / 255) : (n, 1)
            return NSColor(srgbRed: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: alpha)
        }
        (panel, text, sub) = (color("panel") ?? panel, color("text") ?? text, color("sub") ?? sub)
        (selected, accent, dark) = (color("selected") ?? selected, color("accent") ?? accent, given["dark"] as? Bool)
    }
}
/// 小图只在面板开着时截，收起来就全放掉。重新截时先给旧的，新的来了再换，不闪。
final class PaneShots {
    private var all: [CGWindowID: CGImage] = [:]
    /// 第几次打开。收起以后才截好的不要。
    private var round = 0
    subscript(_ id: CGWindowID) -> CGImage? { all[id] }
    func take(_ ids: [CGWindowID], longest: CGFloat, _ done: @escaping () -> Void) {
        let mine = round
        shots(ids, longest: longest) { [weak self] id, image in
            guard let self, mine == round else { return }
            all[id] = image
            done()
        }
    }
    func put(_ id: CGWindowID, _ image: CGImage) { all[id] = image }
    func clear() { (all, round) = ([:], round + 1) }
}

final class PaneBoard: NSView {
    var cards: [Pane] = [] { didSet { lay() } }
    var chosen: Int? { didSet { if chosen != oldValue { reveal(); needsDisplay = true } } }
    var note = ""
    var skin = PaneSkin()
    var words: (String, String) -> String = { zh, _ in zh }
    /// 现在在哪块屏上看，别的屏上的窗口标出来。
    var screen: CGRect?
    let images = PaneShots()
    var pick: (Int) -> Void = { _ in }
    var hover: (Int) -> Void = { _ in }
    var exited: () -> Void = {}
    /// 滚轮转了几格。没写就滚内容。
    var wheel: ((Int) -> Void)?
    var close: ((Int) -> Void)?
    private(set) var plan = PanePlan(tier: .large, cell: .zero, columns: 1, rows: 1, size: .zero, tall: 0)
    private var top: CGFloat = 0
    private var turned: CGFloat = 0
    /// 一列字时，每一行从哪开始；前面是应用名的那几行。
    private var lines: [CGFloat] = []
    private var heads: [(y: CGFloat, card: Int)] = []
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }

    func size(_ room: CGSize) -> CGSize {
        plan = Panes.planned(cards.count, in: room, note: !note.isEmpty, heads: Set(cards.map(\.pid)).count)
        lay()
        return plan.size
    }
    private var view: CGRect { CGRect(x: 0, y: pad, width: bounds.width, height: bounds.height - pad * 2 - (note.isEmpty ? 0 : noteTall)) }
    private func lay() {
        (lines, heads) = ([], [])
        guard plan.tier == .list else { return }
        var y: CGFloat = 0
        for (n, one) in cards.enumerated() {
            if n == 0 || cards[n - 1].pid != one.pid { heads.append((y, n)); y += headTall }
            lines.append(y)
            y += plan.cell.height
        }
    }
    /// 选中的滚到看得见的地方。
    func reveal() {
        guard bounds.height > 0 else { return }
        top = min(top, max(0, plan.tall - view.height))
        guard let chosen, cards.indices.contains(chosen) else { return }
        let box = self.box(chosen).offsetBy(dx: 0, dy: top)
        let first = plan.tier == .list && heads.contains { $0.card == chosen } ? box.minY - headTall : box.minY
        if first - view.minY < top { top = max(0, first - view.minY) } else if box.maxY - view.maxY > top { top = box.maxY - view.maxY }
    }
    override func setFrameSize(_ size: NSSize) { super.setFrameSize(size); reveal() }
    func box(_ n: Int) -> CGRect {
        if plan.tier == .list { return CGRect(x: pad, y: view.minY + (lines.indices.contains(n) ? lines[n] : 0) - top, width: listWide, height: plan.cell.height) }
        let wide = CGFloat(plan.columns) * (plan.cell.width + gap) - gap
        return CGRect(x: max(pad, (bounds.width - wide) / 2) + CGFloat(n % plan.columns) * (plan.cell.width + gap), y: view.minY + CGFloat(n / plan.columns) * (plan.cell.height + gap) - top, width: plan.cell.width, height: plan.cell.height)
    }
    /// 关闭按钮在图的左上角，和系统窗口一样。
    func cross(_ n: Int) -> CGRect { plan.tier == .list ? CGRect(x: box(n).maxX - 25, y: box(n).midY - 9, width: 18, height: 18) : CGRect(x: box(n).minX + 5, y: box(n).minY + 5, width: 21, height: 21) }
    private func closable(_ n: Int) -> Bool { close != nil && n == chosen && cards[n].window != nil }

    private func write(_ text: String, _ box: CGRect, _ size: CGFloat, _ color: NSColor, weight: NSFont.Weight = .regular, center: Bool = false) {
        let style = NSMutableParagraphStyle()
        (style.lineBreakMode, style.alignment) = (.byTruncatingTail, center ? .center : .natural)
        (text as NSString).draw(in: box, withAttributes: [.font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: style])
    }
    private func symbol(_ name: String, _ at: CGPoint, _ size: CGFloat, _ color: NSColor) {
        guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: size, weight: .medium).applying(.init(paletteColors: [color]))) else { return }
        image.draw(in: CGRect(x: at.x - image.size.width / 2, y: at.y - image.size.height / 2, width: image.size.width, height: image.size.height), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
    /// 它在哪、什么状态，用小图标说。
    private func marks(_ one: Pane) -> [(symbol: String, said: String)] {
        var all: [(String, String)] = []
        switch one.spot {
        case .minimized: all.append(("arrow.down.right.and.arrow.up.left", words("已最小化", "Minimized")))
        case .hidden: all.append(("eye.slash", words("已隐藏", "Hidden")))
        case .away: all.append(("square.on.square", words("在其他桌面", "On another desktop")))
        case .full: all.append(("arrow.up.left.and.arrow.down.right", words("全屏", "Full screen")))
        case .empty: all.append(("app.dashed", words("没有窗口", "No windows")))
        case .here: if let screen, !screen.intersects(one.frame) { all.append(("display", words("在另一个屏幕", "On another display"))) }
        }
        return all
    }
    private func title(_ one: Pane) -> String { one.title.isEmpty ? one.name : one.title }
    /// 标题里已经有应用名的，不再写一遍。
    private func under(_ one: Pane) -> String { one.spot == .empty ? words("没有窗口", "No windows") : one.title.isEmpty || one.title.localizedCaseInsensitiveContains(one.name) ? "" : one.name }

    private func mark(_ box: CGRect) {
        let path = NSBezierPath(roundedRect: box.insetBy(dx: 1, dy: 1), xRadius: plan.tier == .list ? 7 : 10, yRadius: plan.tier == .list ? 7 : 10)
        skin.selected.setFill()
        path.fill()
        skin.accent.setStroke()
        path.lineWidth = 2
        path.stroke()
    }
    private func picture(_ one: Pane, _ area: CGRect, icon: CGFloat) {
        let faint: CGFloat = one.stale ? 0.45 : one.spot == .minimized || one.spot == .hidden ? 0.6 : 1
        guard let image = images[one.id] else {
            one.icon?.draw(in: CGRect(x: area.midX - icon / 2, y: area.midY - icon / 2, width: icon, height: icon), from: .zero, operation: .sourceOver, fraction: faint, respectFlipped: true, hints: nil)
            return
        }
        let scale = min(area.width / CGFloat(image.width), area.height / CGFloat(image.height))
        let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
        let box = CGRect(x: area.midX - size.width / 2, y: area.midY - size.height / 2, width: size.width, height: size.height)
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(roundedRect: box, xRadius: 5, yRadius: 5).addClip()
        NSImage(cgImage: image, size: size).draw(in: box, from: .zero, operation: .sourceOver, fraction: faint, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
        NSGraphicsContext.restoreGraphicsState()
    }
    private func card(_ n: Int) {
        let (one, box, small) = (cards[n], box(n), plan.tier == .small)
        if n == chosen { mark(box) }
        let (side, foot): (CGFloat, CGFloat) = (small ? 8 : 10, small ? 36 : 46)
        picture(one, CGRect(x: box.minX + side, y: box.minY + side, width: box.width - side * 2, height: box.height - foot - side), icon: small ? 44 : 64)
        let (icon, y, under): (CGFloat, CGFloat, String) = (small ? 15 : 18, box.maxY - foot + 5, under(one))
        one.icon?.draw(in: CGRect(x: box.minX + side, y: y + (under.isEmpty ? 1 : small ? 7 : 8), width: icon, height: icon), from: .zero, operation: .sourceOver, fraction: one.stale ? 0.5 : 1, respectFlipped: true, hints: nil)
        let marks = one.spot == .empty ? [] : self.marks(one)
        var right = box.maxX - side
        for each in marks { symbol(each.symbol, CGPoint(x: right - 6, y: y + (small ? 8 : 9)), small ? 9 : 10, skin.sub); right -= 16 }
        let left = box.minX + side + icon + 6
        write(title(one), CGRect(x: left, y: y, width: right - left, height: 17), small ? 11.5 : 12.5, one.stale ? skin.sub : skin.text, weight: .medium)
        if !under.isEmpty { write(under, CGRect(x: left, y: y + (small ? 14 : 16), width: box.maxX - side - left, height: 15), small ? 10 : 11, skin.sub) }
    }
    private func line(_ n: Int) {
        let (one, box) = (cards[n], box(n))
        if n == chosen { mark(box) }
        var right = box.maxX - (closable(n) ? 32 : 10)
        for each in one.spot == .empty ? [] : marks(one) { symbol(each.symbol, CGPoint(x: right - 6, y: box.midY), 10, skin.sub); right -= 16 }
        // 上面那行已经是应用的名字
        write(one.spot == .empty ? words("没有窗口，选择后打开", "No windows. Choose to open") : title(one), CGRect(x: box.minX + 32, y: box.minY + 6, width: right - box.minX - 32, height: 17), 12.5, one.stale ? skin.sub : skin.text)
    }
    private func preview(_ one: Pane) {
        let area = CGRect(x: pad * 2 + listWide, y: view.minY, width: bounds.width - listWide - pad * 3, height: view.height)
        picture(one, CGRect(x: area.minX, y: area.minY, width: area.width, height: area.height - 52), icon: 96)
        write(title(one), CGRect(x: area.minX, y: area.maxY - 42, width: area.width, height: 19), 14, skin.text, weight: .semibold, center: true)
        write(((one.title.isEmpty ? [] : [one.name]) + marks(one).map(\.said)).joined(separator: words("，", ", ")), CGRect(x: area.minX, y: area.maxY - 21, width: area.width, height: 17), 12, skin.sub, center: true)
    }
    override func draw(_: NSRect) {
        NSGraphicsContext.saveGraphicsState()
        // 滚着的时候不盖住下面那行字
        NSBezierPath(rect: view.insetBy(dx: 0, dy: -3)).addClip()
        let seen = cards.indices.filter { box($0).intersects(view.insetBy(dx: 0, dy: -4)) }
        if plan.tier == .list {
            for (y, n) in heads {
                let at = view.minY + y - top
                guard at + headTall > view.minY, at < view.maxY else { continue }
                cards[n].icon?.draw(in: CGRect(x: pad + 8, y: at + 6, width: 16, height: 16), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                write(cards[n].name, CGRect(x: pad + 32, y: at + 7, width: listWide - 40, height: 16), 11.5, skin.sub, weight: .semibold)
            }
            seen.forEach(line)
            if let chosen, cards.indices.contains(chosen) { preview(cards[chosen]) }
        } else { seen.forEach(card) }
        if let chosen, cards.indices.contains(chosen), closable(chosen) {
            let spot = cross(chosen)
            NSColor.black.withAlphaComponent(0.66).setFill()
            NSBezierPath(ovalIn: spot).fill()
            symbol("xmark", CGPoint(x: spot.midX, y: spot.midY), 8.5, .white)
        }
        // 还有没露出来的：右边一条细线说明在哪一段
        if plan.tall > view.height + 1 {
            let long = max(28, view.height * view.height / plan.tall)
            let x = plan.tier == .list ? pad + listWide + 5 : bounds.width - 7
            skin.sub.withAlphaComponent(0.5).setFill()
            NSBezierPath(roundedRect: CGRect(x: x, y: view.minY + (view.height - long) * top / (plan.tall - view.height), width: 3, height: long), xRadius: 1.5, yRadius: 1.5).fill()
        }
        NSGraphicsContext.restoreGraphicsState()
        if !note.isEmpty { write(note, CGRect(x: pad, y: bounds.maxY - 32, width: bounds.width - pad * 2, height: 19), 12.5, skin.sub, weight: .medium, center: true) }
    }

    private func at(_ event: NSEvent) -> Int? {
        let point = convert(event.locationInWindow, from: nil)
        return view.contains(point) ? cards.indices.first { box($0).contains(point) } : nil
    }
    override func updateTrackingAreas() {
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseExited(with _: NSEvent) { exited() }
    override func mouseMoved(with event: NSEvent) { if let n = at(event) { hover(n) } }
    override func mouseUp(with event: NSEvent) {
        guard let n = at(event) else { return }
        if closable(n), cross(n).contains(convert(event.locationInWindow, from: nil)) { close?(n) } else { pick(n) }
    }
    override func otherMouseUp(with event: NSEvent) { if event.buttonNumber == 2, let n = at(event) { close?(n) } }
    override func scrollWheel(with event: NSEvent) {
        let by = event.scrollingDeltaY * (event.hasPreciseScrollingDeltas ? 1 : 24)
        guard let wheel else {
            top = min(max(0, top - by), max(0, plan.tall - view.height))
            return needsDisplay = true
        }
        // 惯性不算，不然手停了还在跳
        guard event.momentumPhase == [] else { return }
        if event.phase.contains(.began) { turned = 0 }
        turned -= by
        let steps = Int(turned / 24)
        if steps != 0 { turned -= CGFloat(steps) * 24; wheel(steps) }
    }
    /// 读屏软件按窗口一个个读，也能直接按。
    override func accessibilityChildren() -> [Any]? {
        cards.indices.map { n in
            let one = Element { [weak self] in self?.pick(n) }
            one.setAccessibilityParent(self)
            one.setAccessibilityRole(.button)
            one.setAccessibilityLabel(([cards[n].name, cards[n].title] + marks(cards[n]).map(\.said)).filter { !$0.isEmpty }.joined(separator: words("，", ", ")))
            let frame = box(n)
            one.setAccessibilityFrameInParentSpace(CGRect(x: frame.minX, y: bounds.height - frame.maxY, width: frame.width, height: frame.height))
            return one
        }
    }
    private final class Element: NSAccessibilityElement {
        private let act: () -> Void
        init(_ act: @escaping () -> Void) { self.act = act }
        override func accessibilityPerformPress() -> Bool { act(); return true }
    }
}
/// 盖在毛玻璃上的一层底色，透一点。
private final class Tint: NSView {
    var color = NSColor.clear { didSet { needsDisplay = true } }
    override func draw(_: NSRect) { color.setFill(); bounds.fill() }
}
final class PaneWindow {
    let board = PaneBoard()
    let window = Cover(.zero, level: .popUpMenu)
    private let tint = Tint()
    private let glass = NSVisualEffectView()
    init(_ words: @escaping (String, String) -> String) {
        board.words = words
        (glass.material, glass.state, glass.wantsLayer) = (.hudWindow, .active, true)
        glass.layer?.cornerRadius = 18
        glass.layer?.cornerCurve = .continuous
        glass.layer?.masksToBounds = true
        for one in [tint, board] { one.autoresizingMask = [.width, .height]; glass.addSubview(one) }
        (window.contentView, window.hasShadow) = (glass, true)
    }
    var shown: Bool { window.isVisible }
    func wear(_ skin: PaneSkin) {
        board.skin = skin
        tint.color = skin.panel.withAlphaComponent(0.82)
        glass.appearance = skin.dark.map { NSAppearance(named: $0 ? .darkAqua : .aqua)! }
        board.needsDisplay = true
    }
    /// 摆好但不露面。`place` 按大小算出左下角放哪。
    func fill(_ panes: [Pane], chosen: Int?, note: String = "", on screen: NSScreen, place: (CGSize) -> CGPoint) {
        board.note = note
        board.cards = panes
        let size = board.size(screen.visibleFrame.size)
        board.screen = flip(screen.frame)
        window.setFrame(CGRect(origin: place(size), size: size), display: false)
        for one in [tint, board] { one.frame = glass.bounds }
        board.chosen = chosen
        board.reveal()
        board.needsDisplay = true
    }
    func show() {
        window.orderFrontRegardless()
        shoot()
    }
    /// 旧图先看着，新图来了再换。一列字时只要选中的那张，要大的。
    func shoot() {
        let list = board.plan.tier == .list
        let ids = list ? board.chosen.flatMap { board.cards.indices.contains($0) ? [board.cards[$0].id] : nil } ?? [] : board.cards.filter { $0.spot != .empty }.map(\.id)
        board.images.take(ids, longest: list ? previewWide : 190) { [weak self] in self?.board.needsDisplay = true }
    }
    /// 图、标题都不留着。
    func hide() {
        window.orderOut(nil)
        board.images.clear()
        (board.chosen, board.cards) = (nil, [])
    }
}
/// 切不过去时说一声，带一个去打开的按钮。五秒后自己走。
final class PaneRefused {
    private(set) var view = NSVisualEffectView()
    private let window = Cover(.zero, level: .statusBar)
    private var timer: Timer?
    private let words: (String, String) -> String
    init(_ words: @escaping (String, String) -> String) { self.words = words }
    func fill(_ name: String) {
        view = NSVisualEffectView()
        (view.material, view.state, view.wantsLayer) = (.hudWindow, .active, true)
        view.layer?.cornerRadius = 14
        view.layer?.masksToBounds = true
        let text = NSTextField(labelWithString: words("系统不允许 Atlas 切换到 \(name)", "macOS didn’t let Atlas switch to \(name)"))
        text.font = .systemFont(ofSize: 14, weight: .medium)
        text.lineBreakMode = .byTruncatingTail
        let button = NSButton(title: words("打开设置", "Open Settings"), target: self, action: #selector(open))
        (button.bezelStyle, button.controlSize) = (.rounded, .large)
        button.refusesFirstResponder = true
        let row = NSStackView(views: [text, button])
        (row.spacing, row.edgeInsets, row.translatesAutoresizingMaskIntoConstraints) = (16, NSEdgeInsets(top: 12, left: 18, bottom: 12, right: 14), false)
        view.addSubview(row)
        NSLayoutConstraint.activate([row.leadingAnchor.constraint(equalTo: view.leadingAnchor), row.trailingAnchor.constraint(equalTo: view.trailingAnchor), row.topAnchor.constraint(equalTo: view.topAnchor), row.bottomAnchor.constraint(equalTo: view.bottomAnchor), text.widthAnchor.constraint(lessThanOrEqualToConstant: 420)])
        view.frame.size = view.fittingSize
    }
    func show(_ name: String) {
        fill(name)
        window.contentView = view
        let (room, size) = (mouseScreen.visibleFrame, view.fittingSize)
        window.hasShadow = true
        window.setFrame(CGRect(x: room.midX - size.width / 2, y: room.midY - size.height / 2, width: size.width, height: size.height), display: true)
        window.orderFrontRegardless()
        timer?.invalidate()
        timer = .scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in self?.hide() }
    }
    func hide() {
        timer?.invalidate()
        window.orderOut(nil)
    }
    @objc private func open() {
        hide()
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
}
