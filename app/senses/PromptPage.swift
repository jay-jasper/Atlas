// 提词窗里的字：念过的变淡，正在念的那行停在上面三分之一处。
import AppKit

struct PromptOptions {
    /// `even` 匀速，`voice` 出声才走，`follow` 跟读。
    var mode = "even"
    var (pace, size, gap, align, mirror, back, count) = (1.0, 28.0, 1.4, "left", false, 0.9, true)
    var (language, mic) = ("", "")
    /// 中间在哪、上边在哪、多宽、多高。
    var place: [Double]?
    /// 贴着摄像头，没被拖走。
    var docked = true
    mutating func take(_ m: [String: Any]) {
        func set<T>(_ key: String, _ path: WritableKeyPath<PromptOptions, T>) { if let v = m[key] as? T { self[keyPath: path] = v } }
        set("mode", \.mode); set("pace", \.pace); set("size", \.size); set("gap", \.gap); set("align", \.align); set("mirror", \.mirror); set("back", \.back); set("count", \.count); set("language", \.language); set("mic", \.mic); set("docked", \.docked)
        if let p = m["place"] as? [Double], p.count == 4 { place = p }
        pace = min(2.5, max(0.4, pace))
        size = min(96, max(14, size))
    }
}
let promptAmber = NSColor(red: 1, green: 0.8, blue: 0.35, alpha: 1), promptMint = NSColor(red: 0.42, green: 0.86, blue: 0.76, alpha: 1)

final class PromptPage: NSView {
    static let edge = 26.0
    private let (storage, layout, box) = (NSTextStorage(), NSLayoutManager(), NSTextContainer())
    private(set) var script = PromptScript("")
    private var o = PromptOptions()
    /// 稿子里哪个高度停在正在念的位置上。
    var y = 0.0
    private(set) var read = 0
    /// 倒数到几；没在倒数是空的。
    var count: Int? { didSet { needsDisplay = true } }
    /// 听着的时候有多响，0 到 1；没在听是空的。
    var level: Double? { didSet { needsDisplay = true } }
    /// 点了哪个字；拖和改大小归整个窗口。
    var tap: (Int) -> Void = { _ in }
    var wheel: (Double) -> Void = { _ in }
    var moved: (CGPoint, CGSize, Bool) -> Void = { _, _, _ in }
    private var (down, dragging): (CGPoint, Bool) = (.zero, false)

    override init(frame: NSRect) {
        super.init(frame: frame)
        storage.addLayoutManager(layout)
        layout.addTextContainer(box)
        box.lineFragmentPadding = 0
        setAccessibilityElement(true)
        setAccessibilityRole(.staticText)
    }
    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    override func acceptsFirstMouse(for _: NSEvent?) -> Bool { true }
    var line: Double { o.size * o.gap }

    func show(_ script: PromptScript, _ o: PromptOptions) {
        (self.script, self.o) = (script, o)
        let font = NSFont.systemFont(ofSize: o.size, weight: .medium)
        let style = NSMutableParagraphStyle()
        (style.minimumLineHeight, style.maximumLineHeight, style.alignment) = (line, line, o.align == "center" ? .center : .left)
        let gap = style.mutableCopy() as! NSMutableParagraphStyle
        (gap.minimumLineHeight, gap.maximumLineHeight) = (line * 0.4, line * 0.4)
        let all = script.text as NSString
        storage.setAttributedString(NSAttributedString(string: script.text, attributes: [.font: font, .foregroundColor: NSColor.white, .paragraphStyle: style, .baselineOffset: (line - (font.ascender - font.descender)) / 2]))
        for mark in script.marks { storage.addAttributes([.font: NSFont.systemFont(ofSize: o.size * 0.62, weight: .medium), .foregroundColor: promptAmber], range: mark) }
        // 空行只留一点缝，不然一屏看不到几句
        all.enumerateSubstrings(in: NSRange(location: 0, length: all.length), options: .byParagraphs) { text, _, whole, _ in
            if text?.trimmingCharacters(in: .whitespaces).isEmpty != false { self.storage.addAttributes([.paragraphStyle: gap, .font: NSFont.systemFont(ofSize: 4)], range: whole) }
        }
        setAccessibilityLabel(script.text)
        read = 0
        resize()
    }
    func resize() {
        box.size = CGSize(width: max(60, bounds.width - PromptPage.edge * 2), height: .greatestFiniteMagnitude)
        needsDisplay = true
    }
    /// 念到哪个字了，前面的变淡。
    func dim(_ to: Int) {
        guard to != read else { return }
        let (from, end) = (min(to, read), max(to, read)), range = NSRange(location: from, length: end - from)
        storage.addAttribute(.foregroundColor, value: NSColor.white.withAlphaComponent(to > read ? 0.36 : 1), range: range)
        for mark in script.marks { if let part = mark.intersection(range) { storage.addAttribute(.foregroundColor, value: promptAmber.withAlphaComponent(to > read ? 0.4 : 1), range: part) } }
        read = to
        needsDisplay = true
    }
    /// 这个字所在的那行：中间多高，字在行里走了几成。
    func row(_ offset: Int) -> (y: Double, part: Double) {
        guard storage.length > 0 else { return (0, 0) }
        let glyph = layout.glyphIndexForCharacter(at: min(offset, storage.length - 1))
        let rect = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil), used = layout.lineFragmentUsedRect(forGlyphAt: glyph, effectiveRange: nil)
        let x = offset >= storage.length ? used.maxX : rect.minX + layout.location(forGlyphAt: glyph).x
        return (rect.midY, used.width > 0 ? min(1, max(0, (x - used.minX) / used.width)) : 0)
    }
    private var origin: CGPoint { CGPoint(x: PromptPage.edge, y: (bounds.height / 3 - y).rounded(.toNearestOrAwayFromZero)) }
    /// 窗口里这一点是哪个字。
    func offset(at p: CGPoint) -> Int? {
        guard storage.length > 0 else { return nil }
        let inside = CGPoint(x: (o.mirror ? bounds.width - p.x : p.x) - origin.x, y: p.y - origin.y)
        guard inside.y > -line, inside.y < layout.usedRect(for: box).maxY + line else { return nil }
        return layout.characterIndex(for: inside, in: box, fractionOfDistanceBetweenInsertionPoints: nil)
    }

    override func draw(_: NSRect) {
        guard let c = NSGraphicsContext.current?.cgContext else { return }
        c.saveGState()
        if o.mirror { c.translateBy(x: bounds.width, y: 0); c.scaleBy(x: -1, y: 1) }
        let at = origin
        layout.ensureLayout(for: box)
        let glyphs = layout.glyphRange(forBoundingRect: CGRect(x: 0, y: -at.y, width: bounds.width, height: bounds.height), in: box)
        layout.enumerateLineFragments(forGlyphRange: glyphs) { rect, _, _, range, _ in
            // 露半行很难看，靠边的行淡进淡出
            let mid = rect.midY + at.y, near = min(mid, self.bounds.height - mid)
            c.setAlpha(min(1, max(0, near / (self.line * 0.5) - 0.35)) * (self.count == nil ? 1 : 0.25))
            self.layout.drawGlyphs(forGlyphRange: range, at: at)
        }
        c.setAlpha(1)
        // 眼睛该看的那行，左边一个小三角
        let mark = NSBezierPath(), third = bounds.height / 3
        mark.move(to: CGPoint(x: 9, y: third - 5)); mark.line(to: CGPoint(x: 16, y: third)); mark.line(to: CGPoint(x: 9, y: third + 5)); mark.close()
        NSColor.white.withAlphaComponent(0.45).setFill()
        mark.fill()
        c.restoreGState()
        if let count {
            let text = NSAttributedString(string: "\(count)", attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: min(96, bounds.height * 0.55), weight: .bold), .foregroundColor: NSColor.white])
            let size = text.size()
            text.draw(at: CGPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2))
        }
        // 听着的时候右下角三根小柱跟着声音动，一眼知道没断
        if let level {
            promptMint.setFill()
            for n in 0 ..< 3 {
                let high = 3 + level * [8.0, 13, 6][n]
                NSBezierPath(roundedRect: CGRect(x: bounds.width - 24 + Double(n) * 5, y: bounds.height - 14 - high / 2, width: 3, height: high), xRadius: 1.5, yRadius: 1.5).fill()
            }
        }
    }

    override func mouseDown(with event: NSEvent) { (down, dragging) = (convert(event.locationInWindow, from: nil), false) }
    override func mouseDragged(with event: NSEvent) {
        let by = CGSize(width: event.deltaX, height: event.deltaY)
        let now = convert(event.locationInWindow, from: nil)
        if !dragging, hypot(now.x - down.x, now.y - down.y) < 4, promptGrip(down, bounds.size) == .zero { return }
        dragging = true
        moved(down, by, false)
    }
    override func mouseUp(with event: NSEvent) {
        if dragging { return moved(down, .zero, true) }
        if let n = offset(at: convert(event.locationInWindow, from: nil)) { tap(n) }
    }
    override func scrollWheel(with event: NSEvent) { wheel(event.hasPreciseScrollingDeltas ? event.scrollingDeltaY : event.scrollingDeltaY * line / 2) }
    override func resetCursorRects() {
        let (w, h) = (bounds.width, bounds.height)
        addCursorRect(CGRect(x: 0, y: 0, width: 7, height: h - 16), cursor: .resizeLeftRight)
        addCursorRect(CGRect(x: w - 7, y: 0, width: 7, height: h - 16), cursor: .resizeLeftRight)
        addCursorRect(CGRect(x: 16, y: h - 7, width: w - 32, height: 7), cursor: .resizeUpDown)
    }
}
