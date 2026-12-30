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
    for (to, mode, keeping, want) in [("x", "area", true, 0), ("x", "edit", true, 0), ("t", "area", true, 1), ("t", "area", false, 0), ("l", "area", false, 0), ("b", "area", false, 0), ("w", "area", true, 0), ("c", "edit", true, 0), ("p", "edit", true, 0), ("s", "edit", true, 1), ("c", "area", true, 1), ("p", "area", true, 1), ("c", "area", false, 0), ("s", "area", false, 1)] {
        try? files.removeItem(at: shotFolder)
        let made = try settle(to, red, 2, mode: mode, keeping: keeping)
        same((try? files.contentsOfDirectory(atPath: shotFolder.path))?.count ?? 0, want, "\(mode) 按 \(to)，留一份=\(keeping)，库里")
        if let made, made.kept, isAstray(made.url) { wrong.append("存对了地方却说没存对：\(made.url.path)") }
        // 打码、滚动、只认字的，哪里都不写；别的要有文件可交
        let none = to == "w" || to == "x" || to == "t" && !keeping
        same(made == nil, none, "\(mode) 按 \(to)，留一份=\(keeping)，没有文件")
        if !none, !files.fileExists(atPath: made?.url.path ?? "") { wrong.append("\(mode) \(to)：没有文件可交") }
    }
    wrong += try secrets(room)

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
    Editor.allow = ["c", "s", "p", "t", "l", "x", "b", "u", "q", "w"]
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
    let bar = editor.subviews.compactMap { $0 as? Bar }.first!
    /// 点工具条上写着这个名字的按钮。
    func click(_ name: String, in root: NSView? = nil) {
        func find(_ view: NSView) -> NSButton? { (view as? NSButton).flatMap { $0.accessibilityLabel() == name ? $0 : nil } ?? view.subviews.lazy.compactMap(find).first }
        if let button = find(root ?? bar) { button.performClick(nil) } else { wrong.append("没有这个按钮：\(name)") }
    }
    try shown("drawing")
    editor.pressed("0")
    try shown("marks")
    if bar.fittingSize.height > 50 || bar.fittingSize.width > 460 { wrong.append("平时的工具条不是一排：\(bar.fittingSize)") }
    click(say("更多去处", "More actions"))
    try shown("more")
    click(say("更多标注", "More marks"))
    click(Kind.oval.name)
    pull(CGPoint(x: 600, y: 140), CGPoint(x: 640, y: 170))
    same(editor.marks.last?.kind, .oval, "从“更多”里拿出来的也能画")
    editor.pressed("undo")
    editor.pressed("0")
    // 标过的图再打开：箭头还在原处，还能挪；去向先定好的，框完就走
    var layers: Layers?
    var made: CGImage?
    Editor.done = { _, image, _, _, more in (made, layers) = (image, more) }
    editor.pressed("c")
    if let made, let layers {
        let url = try keepShot(made, scale: 2)
        try layers.keep(for: url)
        same(layers.marks.map(\.kind), [.oval, .oval, .spot, .arrow], "马赛克画死了，别的还能挪")
        if let old = Layers.open(url, scale: 2) {
            let again = Editor(old.base, place: CGRect(x: 0, y: 0, width: 500, height: 300), scale: 2, size: all.size, whole: true)
            again.marks = old.marks
            let arrow = again.marks[3]
            same(arrow.points.map(\.x), [130, 270], "箭头的位置跟着图走")
            arrow.move(0, -200)
            if let out { try writePNG(render(old.base, scale: 2, crop: CGRect(x: 0, y: 0, width: 500, height: 300), marks: again.marks), URL(fileURLWithPath: out).appendingPathComponent("capture-again.png"), scale: 2) }
        } else { wrong.append("标过的图打不开成能改的") }
    } else { wrong.append("没有交出能再改的标注") }
    editor.reset()
    var gone: [String] = []
    Editor.done = { to, _, _, _, _ in gone.append(to) }
    Editor.preset = goals.first { $0.key == "t" }
    pull(CGPoint(x: 100, y: 100), CGPoint(x: 105, y: 104))
    same([gone.count, editor.chosen == nil ? 0 : 1], [0, 0], "手滑的不算")
    pull(CGPoint(x: 100, y: 100), CGPoint(x: 300, y: 200))
    same(gone, ["t"], "框完直接去认字")
    editor.reset()
    Editor.preset = goals.first { $0.key == "w" }
    pull(CGPoint(x: 100, y: 100), CGPoint(x: 300, y: 130))
    same(gone, ["t"], "太扁的滚不了")
    Editor.preset = nil
    // 框完直接复制：松手就走，按着 ⌥ 才留下来标注；太小的不算
    Editor.quick = true
    editor.reset()
    pull(CGPoint(x: 100, y: 100), CGPoint(x: 105, y: 104))
    pull(CGPoint(x: 100, y: 100), CGPoint(x: 300, y: 200))
    same(gone, ["t", "c"], "松手就复制")
    editor.reset()
    pull(CGPoint(x: 100, y: 100), CGPoint(x: 300, y: 200), .option)
    same([gone.count, editor.chosen == nil ? 0 : 1], [2, 1], "按着 ⌥ 松手就停下来")
    Editor.quick = false
    // 画了东西再关：存成草稿，标注还在；右键不会关；撤销光了就是普通的关
    var ended: [String] = []
    Editor.draft = { image, _, _, layers in ended.append("draft \(image.width) \(layers?.marks.count ?? 0)") }
    Editor.cancel = { ended.append("cancel") }
    func key(_ code: UInt16, _ flags: NSEvent.ModifierFlags = []) {
        let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: 0, context: nil, characters: " ", charactersIgnoringModifiers: " ", isARepeat: false, keyCode: code)!
        if !(flags.contains(.command) && editor.performKeyEquivalent(with: event)) { editor.keyDown(with: event) }
    }
    editor.pressed("3")
    pull(CGPoint(x: 120, y: 120), CGPoint(x: 200, y: 180))
    key(53)
    same(ended, [], "第一下 Esc 只放下工具")
    editor.rightMouseDown(with: NSEvent.mouseEvent(with: .rightMouseDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
    same(ended, [], "画了东西，右键不关")
    editor.recall(1)
    same(editor.marks.count, 1, "画了东西，R 不换地方")
    key(53)
    same(ended, ["draft 400 1"], "再按 Esc 存成草稿")
    editor.pressed("undo")
    key(53)
    same(ended.last, "cancel", "什么都没剩就直接关")
    // 键盘：⌘→ 改宽，Tab 挑标注，画完直接挪，颜色和粗细各记各的
    key(124, [.command, .shift])
    same(editor.chosen, CGRect(x: 100, y: 100, width: 205, height: 100), "⌘⇧→ 宽十个像素")
    editor.pressed("1"); editor.pressed("ink3")
    pull(CGPoint(x: 120, y: 120), CGPoint(x: 160, y: 150))
    editor.pressed("6"); editor.pressed("ink2")
    editor.pressed("1")
    pull(CGPoint(x: 180, y: 120), CGPoint(x: 220, y: 150))
    same(editor.marks.map(\.color), [inks[3], inks[3]], "荧光笔换了颜色，方框还是原来的")
    editor.pressed("ink0")
    key(125, .shift)
    same(editor.marks.map(\.rect.minY), [120, 130], "画完按 ⇧↓ 挪的是刚画的")
    key(48)
    key(125)
    same(editor.marks.map(\.rect.minY), [121, 130], "Tab 挑下一个")
    Editor.draft = nil
    // 收紧：一块白底上的红，四边都收到红的边上
    let small = Editor(red, place: CGRect(x: 0, y: 0, width: 100, height: 60), scale: 2, size: CGSize(width: 100, height: 60), whole: false, shot: try Shot(red, scale: 2))
    small.chosen = CGRect(x: 5, y: 5, width: 60, height: 40)
    small.pressed("g")
    same(small.chosen, CGRect(x: 20, y: 10, width: 10, height: 10), "G 收紧")
    // 被别的窗口压着的才单独拍；上面是菜单就照屏幕上的样子
    let one = { (x: CGFloat, id: CGWindowID, layer: Int) in Open(box: CGRect(x: x, y: 0, width: 100, height: 100), id: id, layer: layer) }
    same(coveredOnes([one(0, 1, 0), one(50, 2, 0), one(300, 3, 25), one(320, 4, 0), one(600, 5, 0)]), [2], "哪几个被压着")
    // 小图上的手势：往边上划收起，往下划收成一条，没划够不算
    same([swipeEnd(80, 10, cancelled: false), swipeEnd(5, 60, cancelled: false), swipeEnd(20, 20, cancelled: false), swipeEnd(-90, 0, cancelled: false), swipeEnd(80, 0, cancelled: true)], [.away, .down, nil, nil, nil], "划到哪算什么")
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
    Editor.done = { to, image, scale, frame, _ in sent = (to, image, scale, frame) }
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
        let strip = StripView(3, open: {}, close: {})
        strip.setFrameOrigin(CGPoint(x: 396, y: 8))
        view.addSubview(strip)
        try save(view, URL(fileURLWithPath: out).appendingPathComponent("capture-card.png"))
    }
    return wrong
}

/// 盖住的东西，从哪份文件里都不能找回来。
private func secrets(_ room: URL) throws -> [String] {
    var wrong: [String] = []
    let files = FileManager.default
    let passing = files.temporaryDirectory.appendingPathComponent("atlas-shots")
    func all() -> Set<String> {
        Set([room, passing, dataFolder].flatMap { root in (files.enumerator(at: root, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []).filter { !$0.hasDirectoryPath }.map(\.path) })
    }
    // 一张写着编的号码的图
    let mail = "someone.made.up@example.com"
    let sheet = canvas(1200, 400) { c in
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
        NSColor.white.setFill()
        CGRect(x: 0, y: 0, width: 1200, height: 400).fill()
        NSAttributedString(string: mail, attributes: [.font: NSFont.systemFont(ofSize: 48), .foregroundColor: NSColor.black]).draw(at: CGPoint(x: 60, y: 260))
        NSAttributedString(string: "Meeting at noon", attributes: [.font: NSFont.systemFont(ofSize: 48), .foregroundColor: NSColor.black]).draw(at: CGPoint(x: 60, y: 80))
        NSGraphicsContext.restoreGraphicsState()
    }
    let code = try qr("https://example.com/made-up", side: 300)
    let both = canvas(1200, 800) { c in c.setFillColor(.white); c.fill(CGRect(x: 0, y: 0, width: 1200, height: 800)); c.draw(sheet, in: CGRect(x: 0, y: 400, width: 1200, height: 400)); c.draw(code, in: CGRect(x: 60, y: 60, width: 300, height: 300)) }
    let read = try textOn(both)
    for want in ["example.com", "Meeting", "https://example.com/made-up"] where !read.contains(want) { wrong.append("没认出 \(want)：\(read)") }
    func leaks(_ image: CGImage) throws -> Bool { try see(image, codes: false).lines.contains { $0.text.contains("made") || $0.text.contains("example") } }
    if try !leaks(sheet) { wrong.append("自检的图本来就认不出，下面的都不算数") }

    // 打码：从框好到存好，新写出来的每一个文件都不能有那行字
    for to in ["c", "s"] {
        let before = all()
        if try settle("x", sheet, 2, mode: "area", keeping: true, layers: Layers(base: sheet, marks: [Mark(.box, .zero, .red, 3)], scale: 2, corner: .zero)) != nil { wrong.append("去打码的原图写成了文件") }
        same(all().subtracting(before).count, 0, "交给打码时写出的文件", &wrong)
        let board = NSPasteboard(name: .init("dev.atlas.check.\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        let made = try put(try covered(sheet, try find(sheet, faces: true)), 2, to)
        try copyShot(Picture(made.url).image(), scale: 2, file: made.url, to: board)
        let new = all().subtracting(before)
        if new.isEmpty { wrong.append("打码后的图没有写出来") }
        for path in new { if let picture = try? Picture(URL(fileURLWithPath: path)), try leaks(picture.image()) { wrong.append("打码以后还读得出来：\(path)") } }
        if let data = board.data(forType: .png), try leaks(bitmap(data)) { wrong.append("剪贴板里还读得出来") }
        same(made.kept, to == "s", "打码后按 \(to) 进不进库", &wrong)
    }

    // 标注能再改，盖住的不能：先写了字，再连着图上的一起遮住；另一处打马赛克；还有一句有一半在框外
    func mark(_ kind: Kind, _ box: CGRect, _ text: String = "") -> Mark {
        let m = Mark(kind, box.origin, .systemRed, 3)
        (m.points[1], m.text) = (CGPoint(x: box.maxX, y: box.maxY), text)
        return m
    }
    let crop = CGRect(x: 10, y: 0, width: 580, height: 190)
    let marks = [mark(.text, CGRect(x: 40, y: 20, width: 0, height: 0), "UNDERNEATH"), mark(.arrow, CGRect(x: 400, y: 130, width: 100, height: 30)), mark(.text, CGRect(x: 560, y: 130, width: 0, height: 0), "HALFOUTSIDE"),
                 mark(.hide, CGRect(x: 20, y: 10, width: 540, height: 70)), mark(.mosaic, CGRect(x: 20, y: 120, width: 220, height: 60)), mark(.text, CGRect(x: 300, y: 110, width: 0, height: 0), "VISIBLE")]
    let whole = try render(sheet, scale: 2, crop: crop, marks: marks)
    let (baked, loose) = settled(marks, in: crop)
    same(loose.map(\.kind), [.arrow, .text], "还能挪的", &wrong)
    let layers = Layers(base: try render(sheet, scale: 2, crop: crop, marks: baked), marks: loose, scale: 2, corner: crop.origin)
    let kept = try keepShot(whole, scale: 2)
    try layers.keep(for: kept)
    let saved = (try? files.contentsOfDirectory(at: Layers.folder, includingPropertiesForKeys: nil)) ?? []
    let words = try saved.filter { $0.pathExtension == "json" }.map { try String(contentsOf: $0, encoding: .utf8) }.joined()
    for secret in ["UNDERNEATH", "HALFOUTSIDE"] where words.contains(secret) { wrong.append("记录里还写着 \(secret)") }
    if !words.contains("VISIBLE") { wrong.append("看得见的字没有记下来") }
    for file in saved where file.pathExtension == "png" { if try leaks(Picture(file).image()) { wrong.append("底图里还读得出被遮住的") } }
    /// 每一千个点里有几个明显不同。
    func far(_ a: CGImage, _ b: CGImage) throws -> Int {
        let (x, y) = (try Shot(a, scale: 1), try Shot(b, scale: 1))
        guard x.width == y.width, x.height == y.height else { return 1000 }
        var (off, count) = (0, 0)
        for v in stride(from: 0, to: x.height, by: 3) { for u in stride(from: 0, to: x.width, by: 3) { let (p, q) = (x.pixel(u, v), y.pixel(u, v)); count += 1; if max(abs(p.r - q.r), abs(p.g - q.g), abs(p.b - q.b)) > 40 { off += 1 } } }
        return off * 1000 / count
    }
    // 底图加上标注，和当时存下的一样；一点对的像素不同（屏幕放不下时）也一样
    for scale in [CGFloat(2), 3.2] {
        guard let old = Layers.open(kept, scale: scale) else { wrong.append("能再改的那份打不开"); continue }
        let made = try render(old.base, scale: scale, crop: CGRect(x: 0, y: 0, width: CGFloat(old.base.width) / scale, height: CGFloat(old.base.height) / scale), marks: old.marks)
        let off = try far(made, whole)
        if off > (scale == 2 ? 0 : 3) { wrong.append("再打开时和存下的不一样，一点 \(scale) 像素，每千点差 \(off)") }
    }
    // 图被别的应用改过，旧底图就不能再用；图删了，底图也跟着走
    try writePNG(sheet, kept, scale: 2)
    if Layers.open(kept, scale: 2) != nil { wrong.append("改过的图还用旧底图") }
    let two = try keepShot(whole, scale: 2)
    try layers.keep(for: two)
    try files.removeItem(at: two)
    Layers.sweep()
    same((try? files.contentsOfDirectory(atPath: Layers.folder.path))?.count ?? 0, 0, "图没了以后还留着的底图", &wrong)
    // 用户不让留的，能改的那份也不留
    _ = try settle("c", whole, 2, mode: "area", keeping: false, layers: layers)
    same((try? files.contentsOfDirectory(atPath: Layers.folder.path))?.count ?? 0, 0, "不留一份时留下的底图", &wrong)
    // 找号码的规则
    same(kinds("a@b.co 4111 1111 1111 1111 4111 1111 1111 1112 192.168.1.20 password: hunter2").map(\.0).sorted(), ["card", "email", "ip", "secret"], "找到的号码", &wrong)
    return wrong
}
private func same<T: Equatable>(_ got: T, _ want: T, _ what: String, _ wrong: inout [String]) { if got != want { wrong.append("\(what)：是 \(got)，该是 \(want)") } }
