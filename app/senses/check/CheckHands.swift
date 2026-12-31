// 跟手的几样里不用屏幕就能查的：量得准不准、连着量、按键怎么接着写、画板打字、演示改过的能不能还原。
import AppKit

private func canvas(_ width: Int, _ height: Int, _ draw: (CGContext) -> Void) -> CGImage {
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(CGColor(gray: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    draw(context)
    return context.makeImage()!
}
func checkMeasuring(_ picture: String) throws {
    let shot = try Shot(canvas(100, 60) { context in
        context.setFillColor(CGColor(gray: 0, alpha: 1))
        context.fill(CGRect(x: 10, y: 0, width: 5, height: 60))
        context.fill(CGRect(x: 40, y: 0, width: 5, height: 60))
        context.fill(CGRect(x: 60, y: 30, width: 20, height: 10)) // 从下往上算，从上往下是 20 到 30
        context.setFillColor(CGColor(gray: 0.96, alpha: 1)) // 很淡的一条，灵敏时才算边
        context.fill(CGRect(x: 30, y: 0, width: 1, height: 60))
    }, scale: 2)
    expect("空当的四条边", shot.gap(20, 30, slack: 20) == (15, 0, 40, 60))
    expect("灵敏时淡的线也算边", shot.gap(20, 30).right == 30)
    expect("框贴紧里面的东西", shot.shrink(CGRect(x: 50, y: 5, width: 40, height: 50)) == CGRect(x: 60, y: 20, width: 20, height: 10))

    // 连着量：留下、换单位、去掉上一段、一下清掉再退出；两块屏幕的排在一起
    var answers: [[String: Any]?] = []
    let now = Measuring(points: true, words: { zh, _ in zh }) { answers.append($0) }
    let (one, two) = (Ruler(shot, CGSize(width: 50, height: 30), now), Ruler(shot, CGSize(width: 50, height: 30), now))
    let other = Measuring(points: true, words: { zh, _ in zh }) { _ in }
    let sizes = { (now.answer["sizes"] as! [[String: CGFloat]]).map { [$0["width"]!, $0["height"]!] } }
    now.slack = 20
    now.keep(one.gap(CGPoint(x: 20, y: 30)), on: one)
    now.keep(Measured(area: CGRect(x: 60, y: 20, width: 20, height: 10), point: nil), on: two)
    expect("按点量", sizes() == [[12.5, 30], [10, 5]] && now.text(CGSize(width: 25, height: 60), 2) == "12.5 × 30")
    one.typed("p")
    expect("换成像素", sizes() == [[25, 60], [20, 10]] && now.answer["unit"] as? String == "pixels")
    one.typed("\u{7f}")
    expect("去掉上一段", sizes() == [[25, 60]])
    expect("另一次量的不受影响", other.points && other.kept.isEmpty)
    one.choose(.zero)
    expect("回车交出留着的", (answers.last as? [String: Any])?["unit"] as? String == "pixels")
    two.finish()
    expect("先清掉，不退出", now.kept.isEmpty && answers.count == 1)
    two.finish()
    expect("再按才退出", answers.count == 2 && answers[1] == nil)
    now.letGo()

    // 画一张样子出来，看着对
    let page = try Shot(canvas(1800, 1100) { context in
        func block(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ gray: CGFloat) {
            context.setFillColor(CGColor(gray: gray, alpha: 1))
            context.fill(CGRect(x: x, y: 1100 - y - h, width: w, height: h))
        }
        block(0, 0, 360, 1100, 0.93)
        for n in 0..<3 { block(440 + CGFloat(n) * 440, 200, 400, 300, 0.82) }
        block(440, 580, 1280, 90, 0.88)
        block(440, 740, 620, 220, 0.88)
    }, scale: 2)
    let shown = Measuring(points: true, words: { zh, _ in zh }) { _ in }
    let view = Ruler(page, CGSize(width: 900, height: 550), shown)
    shown.keep(view.gap(CGPoint(x: 860, y: 350)), on: view)
    shown.keep(view.gap(CGPoint(x: 700, y: 540)), on: view)
    shown.keep(Measured(area: CGRect(x: 440, y: 740, width: 620, height: 220), point: nil), on: view)
    view.mouse = CGPoint(x: 1300, y: 850)
    draw(view, picture + "-ruler.png")
    let guide = Guide(frame: CGRect(x: 0, y: 0, width: 800, height: 500))
    (guide.ratio, guide.lines) = (16.0 / 9, "thirds")
    draw(guide, picture + "-guide.png")
    shown.letGo()
}
private func draw(_ view: NSView, _ file: String) {
    let picture = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
    view.cacheDisplay(in: view.bounds, to: picture)
    try? picture.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: file))
}

func checkTyping() {
    let start = Date()
    let write = { (all: Bool, keys: [(String, Double)]) -> [String] in
        var pressed = Pressed()
        return keys.map { pressed.add($0.0, all: all, now: start.addingTimeInterval($0.1)) }
    }
    expect("一样的连着按写成次数", write(false, [("⌘C", 0), ("⌘C", 0.5), ("⌘C", 1)]).last == "⌘C  ×3")
    expect("隔久了另起", write(false, [("⌘C", 0), ("⌘C", 2)]).last == "⌘C")
    expect("打字接着写", write(true, [("a", 0), ("t", 0.2), ("t", 0.4), ("a", 0.6)]).last == "atta")
    expect("快捷键后面打字另起", write(true, [("⌘C", 0), ("a", 0.2)]).last == "a")
}

/// 用假的鼠标事件画一笔、打一段字。
func checkDrawing(_ picture: String) {
    let board = Board(CGSize(width: 400, height: 300), image: nil, nil)
    let mouse = { (kind: NSEvent.EventType, x: CGFloat, y: CGFloat) in
        NSEvent.mouseEvent(with: kind, location: CGPoint(x: x, y: y), modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
    }
    let key = { (text: String, code: UInt16) in NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code)! }
    let owner = Drawing(Job(0, ["language": "en"]))
    board.owner = owner
    board.keyDown(with: key("r", 15))
    board.mouseDown(with: mouse(.leftMouseDown, 40, 40))
    board.mouseDragged(with: mouse(.leftMouseDragged, 200, 120))
    board.mouseUp(with: mouse(.leftMouseUp, 200, 120))
    board.keyDown(with: key("t", 17))
    board.mouseDown(with: mouse(.leftMouseDown, 60, 200))
    board.mouseUp(with: mouse(.leftMouseUp, 60, 200))
    let field = board.subviews.compactMap { $0 as? NSTextField }.first
    field?.stringValue = "讲到这里"
    if let field { _ = board.control(field, textView: NSTextView(), doCommandBy: #selector(NSResponder.insertNewline(_:))) }
    expect("画了一个框，写了一段字", board.marks.map(\.kind) == [.box, .text] && board.marks.last?.text == "讲到这里" && board.subviews.isEmpty)
    draw(board, picture + "-board.png")
}

/// 系统的开关换成假的，真的一个都不碰。
func checkStaging(_ place: String) {
    var (hidden, quiet, ready) = (false, false, true)
    Staging.levers = .init(hidden: { hidden }, hide: { hidden = $0; return true }, ready: { _ in ready }, focus: { quiet = $0; return true })
    let folder = URL(fileURLWithPath: place)
    let (one, two) = (folder.appendingPathComponent("one.json"), folder.appendingPathComponent("two.json"))
    let there = { FileManager.default.fileExists(atPath: $0) }

    var said = Staging.begin(one, icons: true, focus: true)
    expect("藏图标、开勿扰，先记下来", hidden && quiet && said["done"] == ["icons", "focus"] && there(one.path))
    // 崩了、断电了再来：看着已经藏着，仍然算我们藏的
    said = Staging.begin(one, icons: true, focus: true)
    expect("重来一遍还算我们改的", said["done"] == ["icons", "focus"])
    // 第二个工具也要藏：第一个先结束，不能放回来
    _ = Staging.begin(two, icons: true, focus: false)
    expect("别人还要，先不放回来", Staging.restore(one).isEmpty && hidden && !quiet)
    expect("都结束才放回来", Staging.restore(two).isEmpty && !hidden && !there(one.path) && !there(two.path))
    // 用户自己藏的不动
    hidden = true
    expect("本来就藏着", Staging.begin(one, icons: true, focus: false)["done"] == ["iconsAlready"] && !there(one.path))
    expect("不去放回来", Staging.restore(one).isEmpty && hidden)
    (hidden, ready) = (false, false)
    expect("勿扰没设好就不开", Staging.begin(one, icons: false, focus: true)["failed"] == ["focusSetup"] && !quiet && !there(one.path))
    // Atlas 一打开就还原
    ready = true
    _ = Staging.begin(one, icons: true, focus: false)
    _ = try? Staging.recover(Job(0, ["data": ["folder": place]]))
    expect("上次没来得及的，打开时还原", !hidden && !there(one.path))
    // 记不下来就不改
    _ = Staging.begin(URL(fileURLWithPath: "/dev/null/x/one.json"), icons: true, focus: false)
    expect("记不下来就不改", !hidden)
}
