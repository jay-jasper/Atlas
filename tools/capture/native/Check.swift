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
    // 数字跟着摆的位置走；换了摆法也不重、不漏，字母不变
    let usual = Bar.tools
    same(Bar.tools.compactMap { key in Kind.allCases.first { $0.key == String(key) }?.typed }, ["1", "2", "3", "4", "5"], "摆出来的五样是 1 到 5")
    for tools in ["31789", "", "m31", "987654321mfz"] {
        Bar.tools = tools
        same(Set(Kind.allCases.map(\.typed)), Set("123456789mfz".map(String.init)), "工具条摆 \(tools) 时的键")
    }
    Bar.tools = usual
    same(Set(Kind.allCases.map(\.key) + goals.map(\.key) + ["r", "o", "a", "g", "d", "v"]).count, Kind.allCases.count + goals.count + 6, "键重了")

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
    Editor.allow = ["c", "s", "e", "p", "t", "l", "x", "b", "u", "q", "w"]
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
    click(say("更多操作", "More actions"))
    try shown("more")
    click(say("更多标注工具", "More annotation tools"))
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
    // 下面那条：没框时才亮；先挑认字再框，框完直接去；再按一次放下，Esc 也先放下
    gone = []
    var (delayed, recorded) = (0, 0)
    (Editor.modes, Editor.later, Editor.record) = (true, { delayed += 1 }, { recorded += 1 })
    editor.reset()
    editor.offer(lift: 40)
    let strip = editor.strip!
    try shown("strip")
    func letter(_ key: String) { editor.keyDown(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: 200)!) }
    mouse(.mouseMoved, strip.frame.midX, strip.frame.midY)
    letter("t"); letter("t")
    same(Editor.preset?.key, nil, "再按一次就放下")
    click(say("识别文字", "Read text"), in: strip)
    try shown("strip-text")
    mouse(.leftMouseDown, 100, 100)
    same(strip.on, false, "一开始拖就收起来")
    mouse(.leftMouseDragged, 300, 200); mouse(.leftMouseUp, 300, 200)
    same(gone, ["t"], "先挑认字，框完直接去")
    editor.reset()
    same(strip.on, true, "没框了又回来")
    editor.rightMouseDown(with: NSEvent.mouseEvent(with: .rightMouseDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
    same(Editor.preset?.key, nil, "先放下挑好的去处，不关")
    letter("d"); click(say("录屏", "Record"), in: strip)
    same([delayed, recorded], [1, 1], "延时和录屏")
    click(say("全屏", "Screen"), in: strip)
    same(editor.chosen, all, "整屏")
    // 框好以后，数字按位置：2 是第二个，方框
    letter("2")
    pull(CGPoint(x: 120, y: 120), CGPoint(x: 200, y: 180))
    same(editor.marks.last?.kind, .box, "按 2 是工具条上第二个")
    strip.removeFromSuperview()
    editor.reset()
    (Editor.modes, Editor.record) = (false, nil)
    pull(CGPoint(x: 100, y: 100), CGPoint(x: 300, y: 200))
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

    wrong += try marking(out)
    wrong += try editing(out)
    wrong += pieces()

    // 卡片：平时没有按钮，停上去才有
    if let out {
        let view = NSView(frame: CGRect(x: 0, y: 0, width: 520, height: 400))
        let long = canvas(300, 2400) { c in c.setFillColor(CGColor(srgbRed: 0.3, green: 0.6, blue: 0.5, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: 300, height: 2400)) }
        for (n, (image, said, aimed)) in [(picture, "已复制", false), (picture, "已存好", true), (long, "", false), (long, "没能写进剪贴板，再试一次，这句话特别长", true)].enumerated() {
            let card = CardView(image, said: said, file: { kept }) { _ in }
            card.put([("a", "pencil.tip.crop.circle", "标注"), ("p", "pin", "贴住"), ("s", "folder", "在访达显示")] + (n == 3 ? [("c", "doc.on.doc", "复制"), ("u", "icloud.and.arrow.up", "上传"), ("d", "trash", "删")] : [])) { _ in }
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

/// 新的几样标注，已有的图里滚、放大、裁、画到图外。
private func marking(_ out: String?) throws -> [String] {
    var wrong: [String] = []
    let all = CGRect(x: 0, y: 0, width: 1200, height: 760)
    /// 一张长图：每 100 行一条，颜色说得出是第几条，旁边写着字。
    let (w, h) = (1600, 12000)
    let tone = { (n: Int) in CGColor(srgbRed: CGFloat(n % 10) * 0.1, green: CGFloat(n / 10 % 10) * 0.1, blue: 0.5, alpha: 1) }
    let long = canvas(w, h) { c in
        c.setFillColor(.white); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
        for n in 0..<120 {
            c.setFillColor(tone(n)); c.fill(CGRect(x: 100, y: h - n * 100 - 70, width: 60, height: 40))
            NSAttributedString(string: "Row \(n)  made-up words for a long page", attributes: [.font: NSFont.systemFont(ofSize: 34), .foregroundColor: NSColor.darkGray]).draw(at: CGPoint(x: 200, y: h - n * 100 - 70))
        }
        NSGraphicsContext.restoreGraphicsState()
    }
    func open(_ image: CGImage, _ scale: CGFloat) -> (Editor, Cover) {
        let scale = opening(image.width, image.height, scale: scale, in: all.size)
        let size = CGSize(width: CGFloat(image.width) / scale, height: CGFloat(image.height) / scale)
        let editor = Editor(image, place: CGRect(x: (all.width - size.width) / 2, y: max(44, (all.height - size.height) / 2 - 30), width: size.width, height: size.height), scale: scale, size: all.size, whole: true)
        let cover = Cover(all)
        cover.contentView = editor
        return (editor, cover)
    }
    func mouse(_ editor: Editor, _ type: NSEvent.EventType, _ p: CGPoint) {
        let event = NSEvent.mouseEvent(with: type, location: CGPoint(x: p.x, y: all.height - p.y), modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
        switch type { case .leftMouseDown: editor.mouseDown(with: event); case .leftMouseDragged: editor.mouseDragged(with: event); default: editor.mouseUp(with: event) }
    }
    func pull(_ editor: Editor, _ a: CGPoint, _ b: CGPoint) { mouse(editor, .leftMouseDown, a); mouse(editor, .leftMouseDragged, b); mouse(editor, .leftMouseUp, b) }
    func press(_ editor: Editor, _ code: UInt16, _ letter: String = " ", _ flags: NSEvent.ModifierFlags = []) {
        let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: 0, context: nil, characters: letter, charactersIgnoringModifiers: letter, isARepeat: false, keyCode: code)!
        if !(flags.contains(.command) && editor.performKeyEquivalent(with: event)) { editor.keyDown(with: event) }
    }
    func shown(_ editor: Editor, _ image: CGImage, _ name: String) throws {
        guard let out else { return }
        let back = canvas(Int(all.width * 2), Int(all.height * 2)) { c in
            c.setFillColor(CGColor(gray: 0.22, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: all.width * 2, height: all.height * 2))
            c.scaleBy(x: 2, y: 2)
            c.draw(image, in: CGRect(x: editor.place.minX, y: all.height - editor.place.maxY, width: editor.place.width, height: editor.place.height))
        }
        try save(editor, URL(fileURLWithPath: out).appendingPathComponent("capture-\(name).png"), back: back)
    }
    var made: (image: CGImage, layers: Layers?)?
    let (oldDone, oldCancel, oldQuick, oldPreset) = (Editor.done, Editor.cancel, Editor.quick, Editor.preset)
    (Editor.quick, Editor.preset) = (false, nil)
    Editor.done = { _, image, _, _, layers in made = (image, layers) }
    defer { (Editor.done, Editor.cancel, Editor.quick, Editor.preset) = (oldDone, oldCancel, oldQuick, oldPreset) }

    // 长图：按宽打开，从头看起；翻到下面画的，落在图上对的地方；裁掉上面
    let (editor, cover) = open(long, 2)
    same([editor.scale, editor.place.minY, editor.place.width], [2, 44, 800], "长图打开时的大小", &wrong)
    try shown(editor, long, "long")
    if !editor.subviews.contains(where: { $0 is Bar && !$0.isHidden }) { wrong.append("刚打开没有工具条") }
    for _ in 0..<3 { press(editor, 121) }
    let shift = 44 - editor.place.minY
    if shift < 1000 { wrong.append("翻页没有往下走：\(shift)") }
    editor.pressed("1")
    let y = editor.place.minY + 40 * 50 // 第 40 条
    if !(60...650).contains(y) { wrong.append("自检的位置不对：\(y)") }
    pull(editor, CGPoint(x: editor.place.minX + 40, y: y), CGPoint(x: editor.place.minX + 500, y: y + 45))
    editor.pressed("0")
    // 放大再缩回来，标注还在原处
    let before = editor.marks[0].rect.offsetBy(dx: -editor.place.minX, dy: -editor.place.minY)
    press(editor, 24, "=", .command)
    if editor.scale >= 2 { wrong.append("⌘+ 没有放大") }
    try shown(editor, long, "long-zoomed")
    press(editor, 27, "-", .command)
    let after = editor.marks[0].rect.offsetBy(dx: -editor.place.minX, dy: -editor.place.minY)
    if abs(before.minY - after.minY) + abs(before.width - after.width) > 0.01 { wrong.append("放大再缩回来，标注挪了：\(before) \(after)") }
    try shown(editor, long, "long-marked")
    // 从上边往下拉，一直拉到第 38 条：先回到顶上，抓住上边，拖到屏幕下边它自己滚
    press(editor, 115)
    let top = CGPoint(x: all.width / 2, y: editor.place.minY)
    mouse(editor, .leftMouseDown, top)
    mouse(editor, .leftMouseDragged, CGPoint(x: all.width / 2, y: all.height - 2))
    let limit = Date().addingTimeInterval(8)
    while editor.place.minY + 38 * 50 > all.height - 2, Date() < limit { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
    mouse(editor, .leftMouseDragged, CGPoint(x: all.width / 2, y: editor.place.minY + 38 * 50))
    mouse(editor, .leftMouseUp, CGPoint(x: all.width / 2, y: editor.place.minY + 38 * 50))
    try shown(editor, long, "long-cropped")
    editor.pressed("c")
    if let made {
        same([made.image.width, made.image.height], [w, h - 3800], "裁掉上面以后", &wrong)
        let shot = try Shot(made.image, scale: 1)
        let (p, want) = (shot.pixel(120, 45), tone(38).components!)
        if abs(p.r - Int(want[0] * 255)) > 4 || abs(p.g - Int(want[1] * 255)) > 4 { wrong.append("裁完最上面不是第 38 条：\(p)") }
        same(made.layers?.marks.count, 1, "裁过的长图，标注还能挪", &wrong)
        same(made.layers.map { Int($0.marks[0].rect.minY - $0.corner.y) }, 100, "标注跟着裁", &wrong)
    } else { wrong.append("裁好的长图没有交出来") }
    withExtendedLifetime(cover) {}

    // 平常大小的图：拉边裁，点里面不会把裁好的弄没
    let small = canvas(1200, 800) { c in c.setFillColor(CGColor(srgbRed: 0.9, green: 0.95, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: 1200, height: 800)); c.setFillColor(CGColor(srgbRed: 0.2, green: 0.4, blue: 0.8, alpha: 1)); for n in 0..<9 { c.fill(CGRect(x: 80, y: 80 + n * 75, width: 300 + n * 60, height: 16)) } }
    let (flat, window) = open(small, 2)
    let place = flat.place
    pull(flat, CGPoint(x: place.maxX, y: place.midY), CGPoint(x: place.maxX - 100, y: place.midY))
    same(flat.chosen.map { Int($0.width) }, 500, "拉右边裁掉 100 点", &wrong)
    mouse(flat, .leftMouseDown, CGPoint(x: place.minX - 60, y: place.midY)); mouse(flat, .leftMouseUp, CGPoint(x: place.minX - 60, y: place.midY))
    same(flat.chosen.map { Int($0.width) }, 500, "点外面不丢", &wrong)
    try shown(flat, small, "crop")
    pull(flat, CGPoint(x: place.maxX - 100, y: place.midY), CGPoint(x: place.maxX + 40, y: place.midY))
    same(flat.chosen.map { Int($0.width) }, 600, "拉回来就是整张", &wrong)

    // 画到图外：那一边加一条，颜色和图的底一样；刚出去一点的拉回边上，不加
    flat.pressed("1")
    pull(flat, CGPoint(x: place.minX + 30, y: place.minY + 30), CGPoint(x: place.minX + 200, y: place.maxY + 6))
    made = nil
    flat.pressed("c")
    same(made.map { [$0.image.width, $0.image.height] }, [1200, 800], "贴着边画的不加边", &wrong)
    flat.pressed("undo")
    flat.pressed("3")
    pull(flat, CGPoint(x: place.maxX + 120, y: place.minY + 100), CGPoint(x: place.midX, y: place.minY + 160))
    flat.pressed("8")
    pull(flat, CGPoint(x: place.minX + 180, y: place.minY - 50), CGPoint(x: place.minX + 120, y: place.minY + 60))
    flat.pressed("8")
    flat.pressed("8")
    mouse(flat, .leftMouseDown, CGPoint(x: place.minX + 60, y: place.maxY - 60)); mouse(flat, .leftMouseUp, CGPoint(x: place.minX + 60, y: place.maxY - 60))
    same(flat.marks.map { $0.tip != nil }, [false, true, false], "拖出去的编号有箭头，点一下的没有", &wrong)
    same(flat.marks.suffix(2).map(\.number), [1, 2], "编号接着数", &wrong)
    flat.pressed("z")
    pull(flat, CGPoint(x: place.minX + 300, y: place.minY + 220), CGPoint(x: place.minX + 460, y: place.minY + 340))
    flat.pressed("0")
    try shown(flat, small, "outside")
    made = nil
    flat.pressed("c")
    if let made {
        let shot = try Shot(made.image, scale: 1)
        if made.image.width < 1420 || made.image.width > 1500 || made.image.height < 880 || made.image.height > 960 { wrong.append("加边以后的大小：\(made.image.width) × \(made.image.height)") }
        same([shot.pixel(made.image.width - 5, 700).r, shot.pixel(5, 5).b], [230, 255], "加的边和图的底一样", &wrong)
        same(made.layers?.marks.count, 4, "加了边，标注都还能挪", &wrong)
        if let out { try writePNG(made.image, URL(fileURLWithPath: out).appendingPathComponent("capture-outside-made.png"), scale: 2) }
    }
    // 裁过的那边，超出去的就是不要的
    let outer = flat.grown(from: flat.chosen!)
    pull(flat, CGPoint(x: outer.maxX, y: outer.midY), CGPoint(x: place.maxX - 200, y: outer.midY))
    made = nil
    flat.pressed("c")
    same(made.map { $0.image.width }, 800, "裁过的边不再加", &wrong)
    withExtendedLifetime(window) {}

    // 放大镜：放大的是框中间；被遮住、打了马赛克的，镜子里也是盖着的，不管先画哪个
    let secret = canvas(400, 400) { c in
        c.setFillColor(.white); c.fill(CGRect(x: 0, y: 0, width: 400, height: 400))
        c.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1)); c.fill(CGRect(x: 180, y: 180, width: 40, height: 40))
    }
    func box(_ kind: Kind, _ r: CGRect) -> Mark { let m = Mark(kind, r.origin, .black, 3); m.points[1] = CGPoint(x: r.maxX, y: r.maxY); return m }
    let glass = box(.loupe, CGRect(x: 100, y: 100, width: 200, height: 200)), full = CGRect(x: 0, y: 0, width: 400, height: 400)
    let seen = try Shot(render(secret, scale: 1, crop: full, marks: [glass]), scale: 1)
    same([seen.pixel(165, 200).g, seen.pixel(235, 200).g, seen.pixel(150, 200).g], [0, 0, 255], "放大两倍", &wrong)
    for marks in [[box(.hide, CGRect(x: 170, y: 170, width: 60, height: 60)), glass], [glass, { let m = box(.mosaic, CGRect(x: 100, y: 100, width: 200, height: 200)); m.width = 20; return m }()]] {
        let shot = try Shot(render(secret, scale: 1, crop: full, marks: marks), scale: 1)
        var bare = 0
        for v in 0..<400 { for u in 0..<400 { let p = shot.pixel(u, v); if p.r > 240, p.g < 12, p.b < 12 { bare += 1 } } }
        if marks[0].kind == .hide, bare > 0 { wrong.append("遮住的从放大镜里露出来了：\(bare) 个点") }
        if marks[1].kind == .mosaic, shot.pixel(165, 200).g < 12 { wrong.append("马赛克从放大镜里露出来了") }
    }

    // 文字底色：底是选的颜色，字自己换黑白；关掉工具再开还记得，存下再打开也在
    let word = Mark(.text, CGPoint(x: 100, y: 100), .systemYellow, 6)
    (word.text, word.plate) = ("Note", true)
    same(word.inked, .black, "黄底上是黑字", &wrong)
    let plated = try Shot(render(secret, scale: 1, crop: full, marks: [word]), scale: 1)
    let corner = plated.pixel(98, 112)
    if !(corner.r > 200 && corner.b < 120) { wrong.append("文字没有底色：\(corner)") }
    let room = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-check-\(UUID().uuidString).png")
    try writePNG(secret, room, scale: 1)
    defer { try? FileManager.default.removeItem(at: room); Layers.drop(for: room) }
    try Layers(base: secret, marks: [word], scale: 1, corner: .zero).keep(for: room)
    same(Layers.open(room, scale: 1)?.marks.first?.plate, true, "底色存下来了", &wrong)

    if let out {
        // 几样新标注放在一起看
        let sheet = canvas(1600, 900) { c in
            c.setFillColor(CGColor(srgbRed: 0.97, green: 0.97, blue: 0.98, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: 1600, height: 900))
            NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
            for n in 0..<14 { NSAttributedString(string: "第 \(n + 1) 行，一些编的内容，看放大以后清不清楚 0\(n)", attributes: [.font: NSFont.systemFont(ofSize: 30), .foregroundColor: NSColor.darkGray]).draw(at: CGPoint(x: 80, y: 820 - n * 58)) }
            NSGraphicsContext.restoreGraphicsState()
        }
        let (view, held) = open(sheet, 2)
        let o = view.place.origin
        func add(_ kind: Kind, _ a: CGPoint, _ b: CGPoint, _ color: NSColor, _ width: CGFloat, _ change: (Mark) -> Void = { _ in }) { let m = Mark(kind, CGPoint(x: o.x + a.x, y: o.y + a.y), color, width); m.points[1] = CGPoint(x: o.x + b.x, y: o.y + b.y); change(m); view.marks.append(m) }
        add(.loupe, CGPoint(x: 90, y: 90), CGPoint(x: 330, y: 210), .systemBlue, 3)
        add(.number, CGPoint(x: 650, y: 90), CGPoint(x: 540, y: 60), .systemRed, 3) { $0.number = 1 }
        add(.number, CGPoint(x: 650, y: 180), CGPoint(x: 650, y: 180), .systemYellow, 3) { $0.number = 2 }
        for (n, color) in [NSColor.systemRed, .systemYellow, .systemBlue, .white, .black].enumerated() { add(.text, CGPoint(x: 520, y: 250 + CGFloat(n) * 36), .zero, color, 3) { ($0.text, $0.plate) = (say("先点这里", "Click here first"), true) } }
        view.pressed("7")
        if !Editor.plate { view.pressed("d") }
        try shown(view, sheet, "plate")
        view.pressed("d")
        view.pressed("0")
        withExtendedLifetime(held) {}
    }
    return wrong
}
/// 吸附界面元素：卡住的应用不拖住截图；滚轮换层；Tab 不和“选下一个标注”打架；没权限只说一句。
/// 编辑窗口：背景、编号的说明、给编程助手的话，存下再打开还能改。
private func editing(_ out: String?) throws -> [String] {
    var wrong: [String] = []
    let room = FileManager.default.temporaryDirectory.appendingPathComponent("atlas-check-\(UUID().uuidString).png")
    defer { try? FileManager.default.removeItem(at: room); Layers.drop(for: room) }
    let picture = desk(1200, 800)
    func open(_ image: CGImage, _ marks: [Mark] = [], _ style: Style? = nil, dressed: Bool = false) -> Bench { Bench(image, scale: 2, title: "截图", marks: marks, style: style, dressed: dressed, room: CGSize(width: 1440, height: 900)) }
    func shown(_ bench: Bench, _ name: String) throws { if let out { RunLoop.main.run(until: Date().addingTimeInterval(0.05)); try save(bench.window.contentView!, URL(fileURLWithPath: out).appendingPathComponent("capture-\(name).png")) } }
    func number(_ n: Int, _ x: CGFloat, _ y: CGFloat, _ text: String = "", tip: CGPoint? = nil) -> Mark { let m = Mark(.number, CGPoint(x: x, y: y), .systemRed, 4); m.number = n; m.text = text; m.points[1] = tip ?? m.points[0]; return m }
    let (oldDone, oldCancel, oldDraft, oldAllow) = (Editor.done, Editor.cancel, Editor.draft, Editor.allow)
    defer { (Editor.done, Editor.cancel, Editor.draft, Editor.allow) = (oldDone, oldCancel, oldDraft, oldAllow) }
    Editor.allow = ["c", "s", "p", "t", "x", "l", "u", "q", "agent"]
    let first = open(picture)
    try shown(first, "bench-plain")
    same(first.style == nil, true, "平常打开不加背景", &wrong)
    first.pick("#8EC5FC,#5B7FDB")
    let p = first.editor.place
    first.editor.marks = [number(1, p.minX + 180, p.minY + 120, say("标题再大一点", "Make the title larger")), number(2, p.minX + 400, p.minY + 210, tip: CGPoint(x: p.minX + 300, y: p.minY + 180))]
    first.editor.touched()
    try shown(first, "bench")
    let box = first.framed(p)
    if box.minY < 60 || box.maxY > first.editor.bounds.height || box.minX < 0 || box.maxX > first.editor.bounds.width { wrong.append("背景出界：\(box) \(first.editor.bounds)") }
    // 说明里的位置，就是成品图上的位置
    var made: (CGImage, CGRect, Layers?)?
    Editor.done = { _, image, _, frame, layers in made = (image, frame, layers) }
    first.editor.pressed("agent")
    guard let (bare, _, layers) = made, let style = first.style else { return wrong + ["编辑窗口没有交出图"] }
    let whole = try dress(bare, style), words = first.brief("/a.png", p, CGFloat(bare.width) / p.width)
    let dots = CGFloat(bare.width) / p.width, margin = (whole.width - bare.width) / 2, top = (whole.height - bare.height) / 2
    let lines = words.split(separator: "\n").map(String.init)
    same(lines.count, 4, "给编程助手的话有几行", &wrong)
    for (line, want) in zip(lines.suffix(2), [(180, 120), (300, 180)].map { (margin + Int(CGFloat($0.0) * dots), top + Int(CGFloat($0.1) * dots)) }) {
        let got = line.split { !$0.isNumber }.compactMap { Int($0) }
        if got.count < 3 || abs(got[1] - want.0) > 2 || abs(got[2] - want.1) > 2 { wrong.append("编号的位置不对：\(line)，该是 \(want)") }
    }
    if !lines[2].hasSuffix(say("标题再大一点", "Make the title larger")) { wrong.append("说明没带上：\(lines[2])") }
    // 存下再打开：底图不带背景，编号、说明、背景都在
    var kept = layers
    kept?.dress = noted(style)
    try writePNG(whole, room, scale: 2)
    try kept?.keep(for: room)
    let again = Layers.open(room, scale: 2)
    same([again?.base.width ?? 0, again?.marks.count ?? 0], [1200, 2], "再打开的底图和标注", &wrong)
    same(again?.marks.first?.text, say("标题再大一点", "Make the title larger"), "再打开的说明", &wrong)
    same(again?.dress.flatMap { styled($0)?.back }, style.back, "再打开的背景", &wrong)
    // 只换了背景就关窗口，也要留住
    let second = open(picture, dressed: true)
    var (drafts, cancels) = (0, 0)
    (Editor.draft, Editor.cancel) = ({ _, _, _, _ in drafts += 1 }, { cancels += 1 })
    second.editor.pressed("close")
    same([drafts, cancels], [0, 1], "什么都没动就关", &wrong)
    second.pick("none")
    try shown(second, "bench-clear")
    second.editor.pressed("close")
    same([drafts, cancels], [1, 1], "换过背景再关", &wrong)
    // 编号：删一个后面的补上来，选着一个再加就插在它后面
    let third = open(picture, [number(1, 300, 200), number(2, 350, 200), number(3, 400, 200)])
    third.editor.pick(third.editor.marks[1])
    third.editor.keyDown(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: "\u{7f}", charactersIgnoringModifiers: "\u{7f}", isARepeat: false, keyCode: 51)!)
    same(third.editor.marks.map(\.number), [1, 2], "删掉中间的编号", &wrong)
    third.editor.pick(third.editor.marks[0])
    third.editor.pressed(Kind.number.key)
    let spot = CGPoint(x: third.editor.place.midX, y: third.editor.place.midY)
    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] { let event = NSEvent.mouseEvent(with: type, location: CGPoint(x: spot.x, y: third.editor.bounds.height - spot.y), modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!; type == .leftMouseDown ? third.editor.mouseDown(with: event) : third.editor.mouseUp(with: event) }
    same(third.editor.marks.map(\.number), [1, 3, 2], "插在第一个后面", &wrong)
    // 遮住一处，图里同样的字先画出来，回车才遮
    let sheet = canvas(1200, 800) { c in
        c.setFillColor(.white); c.fill(CGRect(x: 0, y: 0, width: 1200, height: 800))
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
        for (n, text) in ["Customer: ORCHID-LAKE", "Invoice for ORCHID-LAKE", "Paid by someone else", "orchid-lake signed"].enumerated() { NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 44), .foregroundColor: NSColor.black]).draw(at: CGPoint(x: 100, y: 640 - n * 150)) }
        NSGraphicsContext.restoreGraphicsState()
    }
    let fourth = open(sheet)
    let (o, k) = (fourth.editor.place.origin, fourth.editor.place.width / 1200)
    let block = Mark(.hide, CGPoint(x: o.x + 315 * k, y: o.y + 105 * k), .black, 3)
    block.points[1] = CGPoint(x: o.x + 720 * k, y: o.y + 170 * k)
    fourth.editor.marks = [block]
    fourth.editor.pick(block)
    fourth.editor.pressed("v")
    same([fourth.editor.twins.count, fourth.editor.marks.count], [2, 1], "找到同样的字，还没遮", &wrong)
    try shown(fourth, "bench-twins")
    fourth.editor.pressed("v")
    same([fourth.editor.twins.count, fourth.editor.marks.count], [0, 3], "遮住同样的字", &wrong)
    // 长图照样按宽放，从头看起
    let long = open(desk(1600, 9000), dressed: true)
    if long.framed(long.editor.place).minY < 40 { wrong.append("长图没有从头看起：\(long.editor.place)") }
    if long.editor.place.width < 400 { wrong.append("长图在窗口里太窄：\(long.editor.place)") }
    try shown(long, "bench-long")
    return wrong
}
private func pieces() -> [String] {
    var wrong: [String] = []
    func wait(_ seconds: Double, until done: () -> Bool = { false }) { let end = Date().addingTimeInterval(seconds); while !done(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) } }
    let all = CGRect(x: 0, y: 0, width: 1000, height: 600)
    let editor = Editor(canvas(1000, 600) { _ in }, place: all, scale: 1, size: all.size, whole: false)
    editor.origin = CGPoint(x: 500, y: 0)
    editor.snaps = [(CGRect(x: 100, y: 100, width: 400, height: 300), 1), (CGRect(x: 600, y: 100, width: 300, height: 300), 2)]
    var asked: [pid_t] = []
    let lock = NSLock()
    let parts = Parts([1: 11, 2: 22]) { pid, _ in
        lock.withLock { asked.append(pid) }
        if pid == 22 { Thread.sleep(forTimeInterval: 0.8); return nil }
        return [CGRect(x: 640, y: 140, width: 60, height: 20), CGRect(x: 620, y: 120, width: 200, height: 100), CGRect(x: 0, y: 0, width: 3000, height: 3000)]
    }
    let (oldParts, oldAll) = (Editor.parts, Editor.all)
    defer { (Editor.parts, Editor.all) = (oldParts, oldAll) }
    Editor.all = []
    func move(_ x: CGFloat, _ y: CGFloat) { editor.mouseMoved(with: NSEvent.mouseEvent(with: .mouseMoved, location: CGPoint(x: x, y: editor.bounds.height - y), modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 0, pressure: 0)!) }
    func click(_ x: CGFloat, _ y: CGFloat) { for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] { let event = NSEvent.mouseEvent(with: type, location: CGPoint(x: x, y: editor.bounds.height - y), modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!; type == .leftMouseDown ? editor.mouseDown(with: event) : editor.mouseUp(with: event) } }
    func tab() { editor.keyDown(with: NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: "\t", charactersIgnoringModifiers: "\t", isARepeat: false, keyCode: 48)!) }
    func roll(_ by: Int32) { if let event = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: by, wheel2: 0, wheel3: 0).flatMap(NSEvent.init(cgEvent:)) { editor.scrollWheel(with: event) } }
    Editor.parts = nil
    move(150, 150); tab(); click(150, 150)
    same(editor.chosen, CGRect(x: 100, y: 100, width: 400, height: 300), "没有权限，按了 Tab 还是吸整个窗口", &wrong)
    editor.reset()
    Editor.parts = parts.find
    move(150, 150); wait(0.05); click(150, 150)
    same([asked.count, Int(editor.chosen?.width ?? 0)], [0, 400], "没按 Tab 不问别的应用", &wrong)
    editor.reset()
    move(150, 150); tab(); wait(0.3); click(150, 150)
    same(editor.chosen, CGRect(x: 140, y: 140, width: 60, height: 20), "吸到最里面那个", &wrong)
    editor.reset()
    move(150, 150); tab(); wait(0.3); roll(1); click(150, 150)
    same(editor.chosen, CGRect(x: 120, y: 120, width: 200, height: 100), "滚轮换到外面一层", &wrong)
    editor.reset()
    // 卡住的应用：按键、移动都马上回来，吸的是整个窗口；别的应用照样能吸
    let from = Date()
    move(700, 200); tab(); move(705, 205); click(705, 205)
    if Date().timeIntervalSince(from) > 0.1 { wrong.append("卡住的应用拖住了截图") }
    same(editor.chosen, CGRect(x: 600, y: 100, width: 300, height: 300), "问不到就吸整个窗口", &wrong)
    // 框好以后 Tab 还是挑标注
    let two = [CGFloat(620), 700].map { x in let m = Mark(.box, CGPoint(x: x, y: 150), .systemRed, 3); m.points[1] = CGPoint(x: x + 40, y: 190); return m }
    editor.marks = two
    tab()
    editor.pressed("ink4")
    same(editor.marks.map { $0.color == inks[4] }, [true, false], "框好以后 Tab 挑标注", &wrong)
    wait(1.2)
    editor.reset()
    move(700, 200); tab(); wait(0.2); move(150, 150); wait(0.5); click(150, 150)
    same(editor.chosen?.width, 60, "别的应用照样能吸", &wrong)
    same(asked.count { $0 == 22 }, 1, "没反应的只问一次", &wrong)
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
