// 编辑窗口：左边是图，标注和裁剪用截图时那一套；右边挑背景，给每个编号写一句。
// 背景只在旁边垫着看，做完才真的画上去，所以随时能换、能去掉。
import AppKit

/// 挑过的背景，下次还是这样。
private let styleFile = dataFolder.appendingPathComponent("style.json")
/// 存进记录和文件里的样子。
func noted(_ style: Style) -> String {
    let all: [String: Any] = ["pad": style.pad, "radius": style.radius, "shadow": style.shadow, "back": style.back, "ratio": style.ratio]
    return (try? JSONSerialization.data(withJSONObject: all, options: .sortedKeys)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
}
/// 图四周的空边不去：看到的是多大，做出来就是多大。
func styled(_ text: String?) -> Style? {
    guard let text, let all = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return nil }
    var style = Style(all)
    style.balance = false
    return style
}

/// 图下面垫的那块。透明的画成格子。
private final class Under: NSView {
    var (style, whole, inner): (Style?, CGRect, CGRect) = (nil, .zero, .zero)
    private let sample: CGImage
    init(_ sample: CGImage) { self.sample = sample; super.init(frame: .zero) }
    required init?(coder: NSCoder) { nil }
    override func draw(_: NSRect) {
        NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(white: 0.13, alpha: 1) : NSColor(white: 0.9, alpha: 1) }.setFill()
        bounds.fill()
        guard let style, let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState()
        context.clip(to: whole)
        if style.back == "none" {
            NSColor.white.setFill()
            whole.fill()
            NSColor(white: 0.86, alpha: 1).setFill()
            for y in stride(from: whole.minY, to: whole.maxY, by: 16) { for x in stride(from: whole.minX, to: whole.maxX, by: 16) { CGRect(x: x, y: y, width: 8, height: 8).fill(); CGRect(x: x + 8, y: y + 8, width: 8, height: 8).fill() } }
        }
        context.translateBy(x: whole.minX, y: whole.minY)
        backdrop(context, whole.size, style, sample: sample)
        context.translateBy(x: -whole.minX, y: -whole.minY)
        if style.shadow > 0, style.back != "none" {
            let short = min(inner.width, inner.height)
            context.setShadow(offset: CGSize(width: 0, height: -short * 0.015), blur: short * 0.07 * style.shadow, color: CGColor(gray: 0, alpha: 0.6 * style.shadow + 0.1))
            context.addPath(rounded(inner, style))
            context.setFillColor(gray: 1, alpha: 1)
            context.fillPath()
        }
        context.restoreGState()
    }
}
private func rounded(_ box: CGRect, _ style: Style) -> CGPath {
    let short = min(box.width, box.height), radius = min(short / 2, short * style.radius)
    return CGPath(roundedRect: box, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

final class Bench: NSObject, NSWindowDelegate, NSTextFieldDelegate {
    let window: NSWindow
    let editor: Editor
    /// 图原来一点几个像素。窗口里放大缩小，存出来的不变。
    let real: CGFloat
    /// 空的是不垫背景。
    private(set) var style: Style?
    private var last: Style
    private let (floor, paper, under): (NSView, Paper, Under)
    private let (side, looks, notes, rows) = (NSStackView(), NSStackView(), NSStackView(), NSStackView())
    private var swatches: [(back: String?, button: NSButton)] = []
    /// 右边现在写着的编号，变了才重新排，正在打的字不会断。
    private var listed: [Mark] = []
    private var numbers: [Int] = []
    static let ratios: [(Double, String)] = [(0, say("跟随图片", "Same as image")), (16.0 / 9, "16:9"), (4.0 / 3, "4:3"), (1, "1:1"), (3.0 / 4, "3:4"), (9.0 / 16, "9:16")]

    /// `dressed` 是一打开就垫上背景。
    init(_ picture: CGImage, scale: CGFloat, title: String, marks: [Mark] = [], style: Style? = nil, dressed: Bool = false, room: CGSize = mouseScreen.visibleFrame.size) {
        real = scale
        last = style ?? styled(try? String(contentsOf: styleFile, encoding: .utf8)) ?? styled("{}")!
        self.style = style ?? (dressed ? last : nil)
        let wide = CGFloat(268)
        let size = CGSize(width: min(max(CGFloat(picture.width) / scale + 140 + wide, 900), room.width * 0.9), height: min(max(CGFloat(picture.height) / scale + 160, 580), room.height * 0.88))
        window = NSWindow(contentRect: CGRect(origin: .zero, size: size), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        let left = CGSize(width: size.width - wide, height: size.height)
        floor = NSView(frame: CGRect(origin: .zero, size: left))
        paper = Paper(picture)
        let tiny = min(1, 80 / CGFloat(max(picture.width, picture.height)))
        under = Under((try? small(picture, tiny)) ?? picture)
        editor = Editor(picture, place: CGRect(x: 0, y: 0, width: CGFloat(picture.width) / scale, height: CGFloat(picture.height) / scale), scale: scale, size: left, whole: true)
        super.init()
        (window.title, window.isReleasedWhenClosed, window.delegate, window.contentMinSize, window.acceptsMouseMovedEvents) = (title, false, self, CGSize(width: 820, height: 480), true)
        window.collectionBehavior = [.fullScreenAuxiliary, .moveToActiveSpace]
        let root = NSView(frame: CGRect(origin: .zero, size: size))
        for view in [under, editor] as [NSView] { view.frame = floor.bounds; view.autoresizingMask = [.width, .height] }
        floor.autoresizingMask = [.width, .height]
        floor.clipsToBounds = true
        for view in [under, paper, editor] as [NSView] { floor.addSubview(view) }
        let panel = NSVisualEffectView(frame: CGRect(x: left.width, y: 0, width: wide, height: size.height))
        (panel.material, panel.blendingMode, panel.autoresizingMask) = (.sidebar, .withinWindow, [.minXMargin, .height])
        root.addSubview(floor)
        root.addSubview(panel)
        window.contentView = root
        editor.marks = marks
        editor.docked = true
        editor.moved = { [unowned self] _ in lay() }
        editor.touched = { [unowned self] in lay(); list() }
        fill(panel)
        spread()
        list()
    }
    func show() {
        NSApp.mainMenu = commands()
        window.center()
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        editor.focus()
    }
    func windowShouldClose(_: NSWindow) -> Bool { editor.pressed("close"); return false }

    // MARK: 左边

    /// 垫好背景的整张有多大，图在哪。左上角起。
    func framed(_ box: CGRect) -> CGRect {
        guard let style else { return box }
        let made = canvas(box.size, style)
        return CGRect(x: box.midX - made.size.width / 2, y: box.midY - made.size.height / 2, width: made.size.width, height: made.size.height)
    }
    private func lay() {
        let high = floor.bounds.height
        paper.move(to: editor.place, in: high)
        guard let chosen = editor.chosen else { return }
        let box = editor.grown(from: chosen), whole = framed(box)
        let up = { (r: CGRect) in CGRect(x: r.minX, y: high - r.maxY, width: r.width, height: r.height) }
        // 拉边裁的时候整张都要看见
        let on = style != nil && !editor.cutting
        editor.dressed = on
        (under.style, under.whole, under.inner, under.needsDisplay) = (on ? style : nil, up(whole), up(box), true)
        paper.cut(on ? rounded(up(chosen).offsetBy(dx: -paper.frame.minX, dy: -paper.frame.minY), style!) : nil)
        // 贴在屏幕上时知道原来在哪
        let at = window.convertToScreen(floor.convert(floor.bounds, to: nil))
        editor.origin = flip(at).origin
    }
    /// 背景占了地方，图让一让。
    private func spread() {
        let size = editor.place.size, all = framed(CGRect(origin: .zero, size: size)).size
        editor.spread = CGSize(width: all.width / size.width, height: all.height / size.height)
        lay()
    }

    // MARK: 右边

    private func fill(_ panel: NSView) {
        let title = { (text: String) -> NSTextField in
            let made = NSTextField(labelWithString: text)
            made.font = .systemFont(ofSize: 13, weight: .semibold)
            return made
        }
        (side.orientation, side.alignment, side.spacing, side.edgeInsets) = (.vertical, .leading, 12, NSEdgeInsets(top: 20, left: 20, bottom: 20, right: 20))
        side.addArrangedSubview(title(say("背景", "Background")))
        side.addArrangedSubview(palette())
        (looks.orientation, looks.alignment, looks.spacing) = (.vertical, .leading, 8)
        looks.addArrangedSubview(line(say("留白", "Padding"), 0, 0.2, \.pad))
        looks.addArrangedSubview(line(say("圆角", "Corners"), 0, 0.06, \.radius))
        looks.addArrangedSubview(line(say("阴影", "Shadow"), 0, 1, \.shadow))
        let ratio = NSPopUpButton(frame: .zero, pullsDown: false)
        ratio.addItems(withTitles: Bench.ratios.map(\.1))
        ratio.selectItem(at: Bench.ratios.firstIndex { abs($0.0 - last.ratio) < 0.001 } ?? 0)
        (ratio.target, ratio.action, ratio.refusesFirstResponder) = (self, #selector(shaped(_:)), true)
        looks.addArrangedSubview(pair(say("比例", "Ratio"), ratio))
        looks.isHidden = style == nil
        side.addArrangedSubview(looks)

        (notes.orientation, notes.alignment, notes.spacing) = (.vertical, .leading, 10)
        (rows.orientation, rows.alignment, rows.spacing) = (.vertical, .leading, 8)
        let give = NSButton(title: say("复制给编程助手", "Copy for a coding agent"), image: NSImage(systemSymbolName: "terminal", accessibilityDescription: nil)!, target: self, action: #selector(give))
        (give.bezelStyle, give.imagePosition, give.refusesFirstResponder, give.controlSize) = (.push, .imageLeading, true, .large)
        give.widthAnchor.constraint(equalToConstant: 228).isActive = true
        let tip = NSTextField(wrappingLabelWithString: say("复制的是文字，包括图片的保存位置、每个编号在图中的位置和你写的说明。可粘贴到 Claude Code 或 Codex 中使用。", "Copies text: where the image is saved, where each number sits, and what you wrote. Paste it into Claude Code or Codex."))
        (tip.font, tip.textColor, tip.preferredMaxLayoutWidth) = (.systemFont(ofSize: 11), .secondaryLabelColor, 228)
        let gap = NSBox()
        gap.boxType = .separator
        gap.widthAnchor.constraint(equalToConstant: 228).isActive = true
        for view in [gap, title(say("编号说明", "Number notes")), rows, give, tip] as [NSView] { notes.addArrangedSubview(view) }
        notes.isHidden = true
        side.setCustomSpacing(22, after: looks)
        side.addArrangedSubview(notes)

        let scroll = NSScrollView(frame: panel.bounds)
        (scroll.drawsBackground, scroll.hasVerticalScroller, scroll.autohidesScrollers, scroll.autoresizingMask) = (false, true, true, [.width, .height])
        let page = Page()
        page.translatesAutoresizingMaskIntoConstraints = false
        side.translatesAutoresizingMaskIntoConstraints = false
        page.addSubview(side)
        scroll.documentView = page
        panel.addSubview(scroll)
        NSLayoutConstraint.activate([side.topAnchor.constraint(equalTo: page.topAnchor), side.leadingAnchor.constraint(equalTo: page.leadingAnchor), side.trailingAnchor.constraint(equalTo: page.trailingAnchor), side.bottomAnchor.constraint(equalTo: page.bottomAnchor), page.widthAnchor.constraint(equalToConstant: 268)])
        tick()
    }
    /// 名字在左，东西在右。
    private func pair(_ name: String, _ view: NSView) -> NSView {
        let label = NSTextField(labelWithString: name)
        (label.font, label.textColor) = (.systemFont(ofSize: 12), .secondaryLabelColor)
        label.widthAnchor.constraint(equalToConstant: 56).isActive = true
        view.widthAnchor.constraint(equalToConstant: 164).isActive = true
        view.setAccessibilityLabel(name)
        let row = NSStackView(views: [label, view])
        row.spacing = 8
        return row
    }
    private func line(_ name: String, _ low: Double, _ high: Double, _ key: WritableKeyPath<Style, Double>) -> NSView {
        pair(name, Slide(last[keyPath: key], low, high) { [weak self] value in self?.change { $0[keyPath: key] = value } })
    }
    private func palette() -> NSView {
        let all: [(String?, String)] = [(nil, say("无", "None")), ("auto", say("从图片取色", "From the image")), ("#FFFFFF", say("白", "White")), ("#1E1F22", say("深灰", "Dark gray")), ("none", say("透明", "Transparent")), ("#8EC5FC,#5B7FDB", say("天空", "Sky")), ("#F6D365,#F08A5D", say("落日", "Sunset")), ("#A8E6CF,#3A9188", say("湖水", "Lake")), ("#D9C2F0,#7A5BB5", say("薰衣草", "Lavender"))]
        swatches = all.map { back, name in
            let made = Push { [weak self] in self?.pick(back) }
            (made.isBordered, made.refusesFirstResponder, made.toolTip, made.imagePosition) = (false, true, name, .imageOnly)
            made.image = swatch(back)
            made.setAccessibilityLabel(name)
            made.widthAnchor.constraint(equalToConstant: 40).isActive = true
            made.heightAnchor.constraint(equalToConstant: 36).isActive = true
            return (back, made)
        }
        let grid = NSGridView(views: [Array(swatches.prefix(5).map(\.button)), swatches.dropFirst(5).map(\.button)])
        (grid.rowSpacing, grid.columnSpacing) = (6, 6)
        return grid
    }
    /// 选中的外面多一圈。
    private func swatch(_ back: String?, on: Bool = false) -> NSImage {
        NSImage(size: CGSize(width: 40, height: 36), flipped: false) { box in
            let tile = NSBezierPath(roundedRect: box.insetBy(dx: 4, dy: 4), xRadius: 6, yRadius: 6)
            let colors = (back ?? "").split(separator: ",").compactMap { ink(String($0)) }
            if colors.isEmpty { NSColor.quaternaryLabelColor.setFill(); tile.fill() } else { NSGradient(starting: colors[0], ending: colors.last!)?.draw(in: tile, angle: -45) }
            if colors.isEmpty, let icon = NSImage(systemSymbolName: back == nil ? "slash.circle" : back == "auto" ? "eyedropper" : "checkerboard.rectangle", accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 13, weight: .regular).applying(.init(paletteColors: [.labelColor]))) {
                icon.draw(in: CGRect(x: box.midX - icon.size.width / 2, y: box.midY - icon.size.height / 2, width: icon.size.width, height: icon.size.height))
            }
            (on ? NSColor.controlAccentColor : NSColor.separatorColor).setStroke()
            let ring = on ? NSBezierPath(roundedRect: box.insetBy(dx: 1, dy: 1), xRadius: 9, yRadius: 9) : tile
            ring.lineWidth = on ? 2 : 1
            ring.stroke()
            return true
        }
    }
    private func tick() {
        for one in swatches {
            let on = one.back == style?.back
            one.button.image = swatch(one.back, on: on)
            one.button.setAccessibilityValue(on ? say("已选择", "Selected") : "")
        }
    }
    func pick(_ back: String?) {
        if let back { last.back = back; style = last } else { style = nil }
        looks.isHidden = style == nil
        tick()
        store()
    }
    private func change(_ edit: (inout Style) -> Void) {
        edit(&last)
        if style != nil { style = last }
        store()
    }
    private func store() {
        editor.altered = true
        try? noted(last).write(to: styleFile, atomically: true, encoding: .utf8)
        spread()
    }
    @objc private func shaped(_ button: NSPopUpButton) { change { $0.ratio = Bench.ratios[button.indexOfSelectedItem].0 } }

    // MARK: 编号

    private func list() {
        let now = editor.marks.filter { $0.kind == .number }.sorted { $0.number < $1.number }
        guard now.map(ObjectIdentifier.init) != listed.map(ObjectIdentifier.init) || now.map(\.number) != numbers else { return }
        (listed, numbers) = (now, now.map(\.number))
        rows.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for (n, mark) in now.enumerated() {
            let badge = NSTextField(labelWithString: "\(mark.number)")
            (badge.font, badge.alignment, badge.textColor) = (.monospacedDigitSystemFont(ofSize: 12, weight: .semibold), .center, .secondaryLabelColor)
            badge.widthAnchor.constraint(equalToConstant: 20).isActive = true
            let field = NSTextField(string: mark.text)
            (field.placeholderString, field.tag, field.delegate, field.bezelStyle, field.lineBreakMode) = (say("输入修改说明", "What should change"), n, self, .roundedBezel, .byTruncatingTail)
            field.setAccessibilityLabel(say("编号 \(mark.number) 的说明", "Note for number \(mark.number)"))
            field.widthAnchor.constraint(equalToConstant: 200).isActive = true
            let row = NSStackView(views: [badge, field])
            row.spacing = 8
            rows.addArrangedSubview(row)
        }
        notes.isHidden = now.isEmpty
    }
    func controlTextDidChange(_ note: Notification) {
        guard let field = note.object as? NSTextField, listed.indices.contains(field.tag) else { return }
        editor.write(field.stringValue, on: listed[field.tag])
    }
    func control(_ field: NSControl, textView _: NSTextView, doCommandBy command: Selector) -> Bool {
        guard [#selector(NSResponder.insertNewline(_:)), #selector(NSResponder.cancelOperation(_:))].contains(command) else { return false }
        // 回车去下一个编号，最后一个就回到图上
        let next = command == #selector(NSResponder.insertNewline(_:)) ? (rows.arrangedSubviews.dropFirst(field.tag + 1).first as? NSStackView)?.arrangedSubviews.last : nil
        window.makeFirstResponder(next ?? editor)
        return true
    }
    @objc private func give() { editor.pressed("agent") }
    /// 给编程助手的话：图在哪，每个编号在图上的哪个像素，要改什么。`box` 是编辑器里图的那块，`dots` 是一点几个像素。
    func brief(_ file: String, _ box: CGRect, _ dots: CGFloat) -> String {
        let shift = framed(box)
        let lines = editor.marks.filter { $0.kind == .number }.sorted { $0.number < $1.number }.map { mark -> String in
            let at = mark.tip ?? mark.points[0], x = Int(((at.x - shift.minX) * dots).rounded()), y = Int(((at.y - shift.minY) * dots).rounded())
            let words = mark.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return "\(mark.number). (x \(x), y \(y))\(words.isEmpty ? "" : " " + words)"
        }
        return ([say("请看这张截图：", "Look at this screenshot: ") + file, say("图中标有编号，位置以像素为单位，左上角为 0,0：", "It has numbered marks. Positions are in pixels from the top left (0,0):")] + lines).joined(separator: "\n")
    }

    /// 没有菜单，输入框里的 ⌘C、⌘V 就不灵。
    private func commands() -> NSMenu {
        let (bar, app, edit) = (NSMenu(), NSMenu(), NSMenu(title: say("编辑", "Edit")))
        app.addItem(withTitle: say("关闭", "Close"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        app.addItem(withTitle: say("退出", "Quit"), action: #selector(NSWindow.performClose(_:)), keyEquivalent: "q")
        for (name, action, key) in [(say("撤销", "Undo"), Selector(("undo:")), "z"), (say("剪切", "Cut"), #selector(NSText.cut(_:)), "x"), (say("复制", "Copy"), #selector(NSText.copy(_:)), "c"), (say("粘贴", "Paste"), #selector(NSText.paste(_:)), "v"), (say("全选", "Select All"), #selector(NSText.selectAll(_:)), "a")] { edit.addItem(withTitle: name, action: action, keyEquivalent: key) }
        for menu in [app, edit] { let item = NSMenuItem(); item.submenu = menu; bar.addItem(item) }
        return bar
    }
}
/// 从上往下排的滚动内容。
private final class Page: NSView { override var isFlipped: Bool { true } }
private final class Slide: NSSlider {
    private var run: (Double) -> Void = { _ in }
    convenience init(_ value: Double, _ low: Double, _ high: Double, _ run: @escaping (Double) -> Void) {
        self.init(value: value, minValue: low, maxValue: high, target: nil, action: nil)
        self.run = run
        (target, action, controlSize, refusesFirstResponder) = (self, #selector(go), .small, true)
    }
    @objc private func go() { run(doubleValue) }
}
/// 取颜色用的小图。
private func small(_ image: CGImage, _ by: CGFloat) throws -> CGImage {
    let (w, h) = (max(1, Int(CGFloat(image.width) * by)), max(1, Int(CGFloat(image.height) * by)))
    guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return image }
    context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    return context.makeImage() ?? image
}
