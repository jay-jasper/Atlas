// 自检：不碰屏幕、剪贴板和用户的图，图都是现画的。`capture check [文件夹]`，给了文件夹就把界面也画成 PNG 放进去看。
import AppKit

private func canvas(_ w: Int, _ h: Int, _ draw: (CGContext) -> Void) -> CGImage {
    let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    draw(context)
    return context.makeImage()!
}
/// 假桌面：渐变底，一个写着字的窗口。
private func desk(_ w: Int, _ h: Int) -> CGImage {
    canvas(w, h) { context in
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
        NSGradient(starting: NSColor(red: 0.35, green: 0.55, blue: 0.85, alpha: 1), ending: NSColor(red: 0.95, green: 0.7, blue: 0.6, alpha: 1))?.draw(in: CGRect(x: 0, y: 0, width: w, height: h), angle: 60)
        NSColor.white.setFill()
        NSBezierPath(roundedRect: CGRect(x: w / 5, y: h / 5, width: w * 3 / 5, height: h * 3 / 5), xRadius: 20, yRadius: 20).fill()
        for n in 0..<8 { NSAttributedString(string: "第 \(n + 1) 行，电话 000-0000-000\(n)", attributes: [.font: NSFont.systemFont(ofSize: 34), .foregroundColor: NSColor.black]).draw(at: CGPoint(x: w / 5 + 40, y: h * 4 / 5 - 80 - n * 60)) }
        NSGraphicsContext.restoreGraphicsState()
    }
}
private func save(_ view: NSView, _ url: URL, back: CGImage? = nil) throws {
    view.layoutSubtreeIfNeeded()
    let size = view.bounds.size
    let made = canvas(Int(size.width * 2), Int(size.height * 2)) { context in
        context.scaleBy(x: 2, y: 2)
        if let back { context.draw(back, in: CGRect(origin: .zero, size: size)) } else { context.setFillColor(CGColor(gray: 0.6, alpha: 1)); context.fill(CGRect(origin: .zero, size: size)) }
        guard let bits = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: bits)
        if let image = bits.cgImage { context.draw(image, in: CGRect(origin: .zero, size: size)) }
    }
    try writePNG(made, url, scale: 2)
}

func check(_ out: String?) throws -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ got: T, _ want: T, _ what: String) { if got != want { wrong.append("\(what)：是 \(got)，该是 \(want)") } }
    let files = FileManager.default
    let room = files.temporaryDirectory.appendingPathComponent("atlas-check-\(UUID().uuidString)")
    try files.createDirectory(at: room, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: room) }
    (usualFolder, shotFolder) = (room.appendingPathComponent("平常"), room.appendingPathComponent("库"))
    let red = canvas(200, 120) { c in
        c.setFillColor(.white); c.fill(CGRect(x: 0, y: 0, width: 200, height: 120))
        c.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1)); c.fill(CGRect(x: 40, y: 80, width: 20, height: 20)) // 左上角起是 (40,20)
    }
    let at = { (shot: Shot, x: Int, y: Int) -> [Int] in let p = shot.pixel(x, y); return [p.r, p.g, p.b] }

    // 裁剪和遮住：裁掉 (20,10) 个像素，遮住的从 (20,10) 到 (30,30)，剩下的红从 x=30 到 40
    let hide = Mark(.hide, CGPoint(x: 20, y: 10), .black, 3)
    hide.points[1] = CGPoint(x: 25, y: 20)
    let cut = try Shot(render(red, scale: 2, crop: CGRect(x: 10, y: 5, width: 60, height: 40), marks: [hide]), scale: 2)
    same([cut.width, cut.height], [120, 80], "裁出来的大小")
    same([at(cut, 25, 15), at(cut, 35, 15), at(cut, 45, 15)], [[0, 0, 0], [255, 0, 0], [255, 255, 255]], "遮住的、红的、白的")

    // 马赛克：红白混成一片，框外不动；聚光灯：框里不变，两块叠着也不变，框外变暗
    let blur = Mark(.mosaic, CGPoint(x: 15, y: 5), .black, 10), spots = [CGFloat(5), 15].map { x in let m = Mark(.spot, CGPoint(x: x, y: 5), .black, 3); m.points[1] = CGPoint(x: x + 20, y: 25); return m }
    blur.points[1] = CGPoint(x: 40, y: 30)
    let mixed = try Shot(render(red, scale: 2, crop: CGRect(x: 0, y: 0, width: 100, height: 60), marks: [blur]), scale: 2)
    let inside = at(mixed, 50, 30)
    if !(inside[0] > 250 && (20...235).contains(inside[1])) { wrong.append("马赛克没有混色：\(inside)") }
    same(at(mixed, 90, 30), [255, 255, 255], "马赛克外面")
    let lit = try Shot(render(red, scale: 2, crop: CGRect(x: 0, y: 0, width: 100, height: 60), marks: spots), scale: 2)
    same([at(lit, 20, 20), at(lit, 36, 30)], [[255, 255, 255], [255, 255, 255]], "聚光灯里面")
    if at(lit, 150, 90)[0] > 130 { wrong.append("聚光灯外面没有变暗") }
    for kind in Kind.allCases where NSImage(systemSymbolName: kind.symbol, accessibilityDescription: nil) == nil { wrong.append("没有这个图标：\(kind.symbol)") }
    same(Set(Kind.allCases.map(\.key) + goals.map(\.key) + ["r", "o", "a"]).count, Kind.allCases.count + goals.count + 3, "键重了")

    // 去哪里、留几张。去打码的原图、滚动截图、改已有的图，库里都不该多一张
    for (to, mode, keeping, want) in [("x", "area", true, 0), ("w", "area", true, 0), ("c", "edit", true, 0), ("p", "edit", true, 0), ("s", "edit", true, 1), ("c", "area", true, 1), ("p", "area", true, 1), ("c", "area", false, 0), ("s", "area", false, 1)] {
        try? files.removeItem(at: shotFolder)
        let made = try settle(to, red, 2, mode: mode, keeping: keeping)
        same((try? files.contentsOfDirectory(atPath: shotFolder.path))?.count ?? 0, want, "\(mode) 按 \(to)，留一份=\(keeping)，库里")
        if let made, made.kept, isAstray(made.url) { wrong.append("存对了地方却说没存对：\(made.url.path)") }
        if to != "w", !files.fileExists(atPath: made?.url.path ?? "") { wrong.append("\(mode) \(to)：没有文件可交") }
    }
    // 格式、倍率、名字；写不进去的文件夹退回平常的地方
    shotName = "a/b:c"
    for type in ["png", "jpg", "heic"] {
        shotType = type
        let url = try keepShot(red, scale: 2)
        same([url.pathExtension, "\(scaleOf(url))", url.deletingLastPathComponent().lastPathComponent, String(url.lastPathComponent.prefix(5))], [type, "2.0", "库", "a-b-c"], "存成 \(type)")
    }
    shotFolder = URL(fileURLWithPath: "/dev/null/没有")
    let astray = try keepShot(red, scale: 2)
    same([astray.deletingLastPathComponent().lastPathComponent, "\(isAstray(astray))"], ["平常", "true"], "写不进去时存到")
    (shotFolder, shotName) = (room.appendingPathComponent("库"), "")
    // 剪贴板同时有图和文件。用自己的一块，不碰用户的
    let board = NSPasteboard(name: .init("dev.atlas.check.\(UUID().uuidString)"))
    defer { board.releaseGlobally() }
    let kept = try keepShot(red, scale: 2)
    try copyShot(red, scale: 2, file: kept, to: board)
    same(board.pasteboardItems?.count, 1, "剪贴板里几件")
    same((board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL])?.first?.standardizedFileURL, kept.standardizedFileURL, "剪贴板里的文件")
    same(board.data(forType: .png).flatMap { NSBitmapImageRep(data: $0)?.pixelsWide }, 200, "剪贴板里的图")
    shotType = "png"

    // 比例、工具条、卡片的位置
    let all = CGRect(x: 0, y: 0, width: 1000, height: 600)
    same(locked(CGPoint(x: 900, y: 100), CGPoint(x: 990, y: 500), 16 / 9, in: all), CGRect(x: 900, y: 100, width: 100, height: 56.25), "锁比例，到边就停")
    same(locked(CGPoint(x: 500, y: 300), CGPoint(x: 400, y: 250), 1, in: all), CGRect(x: 400, y: 200, width: 100, height: 100), "往左上拉")
    for box in [all, CGRect(x: 0, y: 0, width: 40, height: 30), CGRect(x: 900, y: 540, width: 90, height: 50), CGRect(x: 100, y: 60, width: 300, height: 500), CGRect(x: 300, y: 200, width: 200, height: 100)] {
        let (bar, sizes) = barPlaces(box, in: all, bar: CGSize(width: 480, height: 90), sizes: CGSize(width: 330, height: 30))
        if bar.intersects(sizes) || !all.contains(bar) || !all.contains(sizes) { wrong.append("工具条叠住或出界：\(box) \(bar) \(sizes)") }
    }
    let cards = cardPlaces([CGSize(width: 224, height: 140), CGSize(width: 224, height: 120), CGSize(width: 224, height: 168), CGSize(width: 224, height: 168)], corner: "tr", in: all)
    same(cards, [CGRect(x: 760, y: 444, width: 224, height: 140), CGRect(x: 760, y: 314, width: 224, height: 120), CGRect(x: 760, y: 136, width: 224, height: 168)], "右上角叠三张，第四张放不下")
    same(cardPlaces([CGSize(width: 224, height: 140)], corner: "bl", in: all), [CGRect(x: 16, y: 16, width: 224, height: 140)], "左下角")
    let codes = letterCodes()
    for key in ["c", "s", "a", "p", "u"] where codes[key] == nil { wrong.append("键盘上找不到 \(key)") }

    // 编辑器：窗口不放出来，直接给它鼠标和键
    let picture = desk(2000, 1200)
    let cover = Cover(all)
    let editor = Editor(picture, place: all, scale: 2, size: all.size, whole: false)
    cover.contentView = editor
    Editor.allow = ["c", "s", "p", "t", "l", "x", "b", "u", "w"]
    func mouse(_ type: NSEvent.EventType, _ x: CGFloat, _ y: CGFloat, _ flags: NSEvent.ModifierFlags = []) {
        let event = NSEvent.mouseEvent(with: type, location: CGPoint(x: x, y: all.height - y), modifierFlags: flags, timestamp: 0, windowNumber: cover.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        switch type { case .leftMouseDown: editor.mouseDown(with: event); case .leftMouseDragged: editor.mouseDragged(with: event); case .leftMouseUp: editor.mouseUp(with: event); default: editor.mouseMoved(with: event) }
    }
    func pull(_ a: CGPoint, _ b: CGPoint, _ flags: NSEvent.ModifierFlags = []) { mouse(.leftMouseDown, a.x, a.y, flags); mouse(.leftMouseDragged, b.x, b.y, flags); mouse(.leftMouseUp, b.x, b.y, flags) }
    func shown(_ name: String) throws { if let out { try save(editor, URL(fileURLWithPath: out).appendingPathComponent("capture-\(name).png"), back: picture) } }

    pull(CGPoint(x: 200, y: 120), CGPoint(x: 700, y: 420))
    same(editor.chosen, CGRect(x: 200, y: 120, width: 500, height: 300), "拖出来的框")
    editor.resize(CGSize(width: 1280, height: 720))
    same(editor.chosen, CGRect(x: 200, y: 120, width: 640, height: 360), "输入 1280 × 720")
    editor.lock(1)
    same(editor.chosen, CGRect(x: 200, y: 120, width: 480, height: 480), "锁成 1:1，高到底了就缩")
    editor.lock(nil)
    editor.resize(CGSize(width: 1000, height: 600))
    editor.pressed("2")
    pull(CGPoint(x: 240, y: 160), CGPoint(x: 340, y: 220))
    editor.pressed("0")
    pull(CGPoint(x: 240, y: 190), CGPoint(x: 440, y: 190), .option)
    same(editor.marks.map(\.rect.minX), [240, 440], "⌥ 拖出一个新的，原来的不动")
    editor.pressed("]")
    editor.pressed("]")
    let thick = editor.marks[1].width
    for _ in 0..<30 { editor.pressed("[") }
    same([thick - editor.marks[0].width, editor.marks[1].width], [2, 1], "[ ] 调粗细，最细是 1")
    editor.pressed("width3")
    editor.pressed("m")
    pull(CGPoint(x: 220, y: 240), CGPoint(x: 460, y: 300))
    try shown("mosaic")
    editor.pressed("f")
    pull(CGPoint(x: 480, y: 250), CGPoint(x: 680, y: 400))
    editor.pressed("3")
    pull(CGPoint(x: 330, y: 390), CGPoint(x: 470, y: 330))
    editor.pressed("0")
    try shown("marks")
    // 换以前的地方
    editor.reset()
    editor.origin = CGPoint(x: 1000, y: 0)
    Editor.regions = [CGRect(x: 1010, y: 20, width: 100, height: 80), CGRect(x: 1300, y: 200, width: 60, height: 60)]
    editor.recall(1); same(editor.chosen, CGRect(x: 10, y: 20, width: 100, height: 80), "R 是最近那块")
    editor.recall(1); same(editor.chosen, CGRect(x: 300, y: 200, width: 60, height: 60), "再按是更早的")
    editor.recall(-1); same(editor.chosen, CGRect(x: 10, y: 20, width: 100, height: 80), "⇧R 往回")
    // 单独拍一个有一截在屏幕外的窗口：给的是完整的窗口，外面透明；还没拍到就按了复制，要等它
    editor.reset()
    editor.origin = .zero
    editor.snaps = [(CGRect(x: -100, y: 100, width: 600, height: 400), 7)]
    let window = canvas(1200, 800) { c in c.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 1200, height: 800), cornerWidth: 40, cornerHeight: 40, transform: nil)); c.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 1, alpha: 1)); c.fillPath() }
    var give: ((CGImage?) -> Void)?
    var sent: (String, CGImage, CGFloat, CGRect)?
    Editor.grab = { _, then in give = then }
    Editor.done = { sent = ($0, $1, $2, $3) }
    Editor.single = true
    mouse(.mouseMoved, 300, 300); mouse(.leftMouseDown, 300, 300); mouse(.leftMouseUp, 300, 300)
    editor.pressed("c")
    same(sent == nil, true, "没拍到以前先不交出去")
    give?(window)
    same(sent.map { [$0.1.width, $0.1.height, Int($0.2)] }, [1200, 800, 2], "整个窗口")
    if let made = sent?.1 {
        let bits = NSBitmapImageRep(cgImage: made)
        same([bits.colorAt(x: 0, y: 0)?.alphaComponent, bits.colorAt(x: 600, y: 400)?.alphaComponent], [0, 1], "角上透明，中间不透明")
    }
    try shown("window")
    pull(CGPoint(x: 300, y: 300), CGPoint(x: 340, y: 320))
    same(editor.alone == nil && all.contains(editor.chosen ?? .null), true, "一挪就回到屏幕上的样子，不出屏幕")

    // 卡片：平时没有按钮，停上去才有
    if let out {
        let view = NSView(frame: CGRect(x: 0, y: 0, width: 520, height: 400))
        let long = canvas(300, 2400) { c in c.setFillColor(CGColor(srgbRed: 0.3, green: 0.6, blue: 0.5, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: 300, height: 2400)) }
        for (n, (image, said, aimed)) in [(picture, "已复制", false), (picture, "已存好", true), (long, "", false), (long, "没能写进剪贴板，再试一次，这句话特别长", true)].enumerated() {
            let card = CardView(image, said: said, file: { kept }) { _ in }
            card.put([("c", "doc.on.doc", "复制"), ("s", "folder", "在访达显示"), ("a", "pencil.tip.crop.circle", "标注"), ("p", "pin", "贴住"), ("u", "icloud.and.arrow.up", "上传"), ("d", "trash", "删")]) { _ in }
            (card.aimed, card.wrong) = (aimed, n == 3)
            card.setFrameOrigin(CGPoint(x: 20 + (n % 2) * 250, y: 210 - (n / 2) * 190))
            view.addSubview(card)
        }
        try save(view, URL(fileURLWithPath: out).appendingPathComponent("capture-card.png"))
    }
    return wrong
}
