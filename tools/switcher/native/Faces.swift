// 自检用：把几种样子的那一排画成图。窗口都是编的，不碰屏幕，也不读真的窗口。
import AppKit

private func block(_ color: NSColor, _ size: CGSize, _ draw: (CGContext) -> Void = { _ in }) -> CGImage {
    let c = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.setFillColor(color.cgColor)
    c.fill(CGRect(origin: .zero, size: size))
    draw(c)
    return c.makeImage()!
}
private func icon(_ color: NSColor) -> NSImage {
    NSImage(size: CGSize(width: 64, height: 64), flipped: false) { box in
        color.setFill()
        NSBezierPath(roundedRect: box.insetBy(dx: 5, dy: 5), xRadius: 14, yRadius: 14).fill()
        return true
    }
}
private func page(_ n: Int, _ color: NSColor) -> CGImage {
    let size = n % 3 == 2 ? CGSize(width: 260, height: 320) : CGSize(width: 380, height: 240)
    return block(NSColor(white: 0.97, alpha: 1), size) { c in
        c.setFillColor(NSColor(white: 0.88, alpha: 1).cgColor)
        c.fill(CGRect(x: 0, y: size.height - 22, width: size.width, height: 22))
        c.setFillColor(color.cgColor)
        c.fill(CGRect(x: 20, y: size.height - 62, width: size.width * 0.4, height: 16))
        c.setFillColor(NSColor(white: 0.8, alpha: 1).cgColor)
        for row in 0..<Int((size.height - 90) / 20) { c.fill(CGRect(x: 20, y: size.height - 90 - CGFloat(row) * 20, width: size.width * (row % 3 == 2 ? 0.6 : 0.85), height: 7)) }
    }
}
private func save(_ view: NSView, _ url: URL, _ back: NSColor) throws {
    view.layoutSubtreeIfNeeded()
    let size = view.bounds.size
    guard let bits = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { throw Problem("画不出来", "Couldn’t draw it") }
    bits.size = size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bits)
    back.setFill()
    view.bounds.fill()
    NSGraphicsContext.restoreGraphicsState()
    view.cacheDisplay(in: view.bounds, to: bits)
    try bits.representation(using: .png, properties: [:])?.write(to: url)
}
func faces(_ out: String) throws -> [String] {
    let folder = URL(fileURLWithPath: out)
    let looks: [(String, [String: Any])] = [
        ("window", ["panel": "#0b1a1d", "text": "#e8f4f6", "sub": "#9ab1b6", "selected": "#1b373d", "accent": "#4cc3cf", "dark": true]),
        ("window-light", ["panel": "#f3fafb", "text": "#14292d", "sub": "#4a6369", "selected": "#cfe8ec", "accent": "#0b7c87", "dark": false]),
        ("theatre", ["panel": "#fff7f6", "text": "#33201e", "sub": "#6d5653", "selected": "#f8dcd8", "accent": "#b8403a", "dark": false]),
        ("moss", ["panel": "#151a10", "text": "#f0f4ec", "sub": "#a7b09e", "selected": "#2c3623", "accent": "#93c65a", "dark": true]),
    ]
    let apps: [(String, NSColor)] = [("浏览器", .systemBlue), ("备忘录", .systemYellow), ("邮件", .systemTeal), ("绘图板", .systemOrange), ("终端", .darkGray), ("日历", .systemRed), ("音乐盒", .systemPink), ("代码本", .systemPurple)]
    let titles = ["城市漫步路线", "第三章 初稿", "收件箱", "", "一个特别特别长的标题，用来看看写不下的时候怎么截断", "三月 日历", "购物清单", "封面 第二版"]
    let spots: [Pane.Spot] = [.here, .here, .away, .full, .here, .minimized, .hidden, .here]
    let screen = NSScreen.screens[0]
    var wrong: [String] = []
    let holder = BoardWindow()
    func shoot(_ name: String, _ count: Int, _ skin: [String: Any], chosen: Int?, note: String, pictures: Bool = true, stale: Bool = false, bare: Int = 0) throws {
        var panes = (0..<count).map { n in
            let app = apps[n % apps.count]
            return Pane(id: CGWindowID(n + 1), pid: pid_t(n % apps.count + 1), name: app.0, title: n < 8 ? titles[n] : "\(titles[n % 8]) \(n)", frame: CGRect(x: n == 1 ? 90_000 : 0, y: 0, width: 800, height: 600), spot: spots[n % 8], icon: icon(app.1), stale: stale && n % 3 == 0)
        }
        for n in 0..<bare { let app = [("计算器", NSColor.brown), ("聊天", .systemGreen), ("一个名字特别特别长的后台同步应用", .systemIndigo)][n % 3]; panes.append(Pane(id: stand(for: pid_t(100 + n)), pid: pid_t(100 + n), name: app.0, title: "", frame: .zero, spot: .empty, icon: icon(app.1))) }
        if panes.count > 12 { panes = grouped(panes) { $0.pid } }
        if pictures { for one in panes where one.spot != .minimized && one.spot != .empty { holder.board.images.put(one.id, page(Int(one.id), apps[Int(one.pid) - 1].1)) } }
        holder.wear(Skin(skin))
        holder.fill(panes, chosen: chosen, note: note, on: screen) { _ in .zero }
        let size = holder.window.frame.size
        if size.height > screen.visibleFrame.height * 0.8 + 1 { wrong.append("\(name) 太高") }
        if let chosen { let box = holder.board.box(chosen); if box.minY < 0 || box.maxY > size.height { wrong.append("\(name) 选中的看不见") } }
        try save(holder.window.contentView!, folder.appendingPathComponent("switcher-\(name).png"), (Skin(skin)).panel)
    }
    let hint = say("打字就能找　　W 关窗口　　M 最小化　　H 隐藏　　Q 退出", "Type to find     W close     M minimize     H hide     Q quit")
    try shoot("no-pictures", 5, looks[1].1, chosen: 1, note: hint, pictures: false)
    try shoot("one", 1, looks[0].1, chosen: 0, note: hint)
    for (name, skin) in looks { try shoot("large-\(name)", 8, skin, chosen: 2, note: hint) }
    try shoot("stale", 6, looks[1].1, chosen: 1, note: hint, stale: true)
    try shoot("bare", 4, looks[1].1, chosen: 5, note: hint, bare: 3)
    try shoot("bare-small", 14, looks[0].1, chosen: 15, note: hint, bare: 3)
    try shoot("bare-list", 44, looks[2].1, chosen: 45, note: hint, bare: 3)
    try shoot("small", 30, looks[1].1, chosen: 17, note: hint)
    try shoot("small-full", 40, looks[3].1, chosen: 39, note: hint)
    try shoot("list", 64, looks[0].1, chosen: 41, note: say("窗口很多，直接打字更快　　W 关窗口　　Q 退出", "Lots of windows. Typing is quicker     W close     Q quit"))
    try shoot("list-light", 64, looks[2].1, chosen: 0, note: say("找：bwl", "Find: bwl"))
    try shoot("peek", 3, looks[1].1, chosen: nil, note: "")
    let trouble = Refused()
    trouble.fill("备忘录")
    try save(trouble.view, folder.appendingPathComponent("switcher-refused.png"), NSColor(white: 0.9, alpha: 1))
    return wrong
}
