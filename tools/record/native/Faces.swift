// 自检用：把开录前的样子和各条控制条画成图，算法也走一遍。不碰屏幕，不录东西。
import AppKit

private func draw(_ view: NSView, _ url: URL, on back: NSColor = NSColor(white: 0.2, alpha: 1)) throws {
    view.layoutSubtreeIfNeeded()
    let size = view.bounds.size
    guard let bits = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { throw Problem("无法绘制画面", "Couldn’t draw the picture") }
    bits.size = size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bits)
    back.setFill()
    view.bounds.fill()
    NSGraphicsContext.restoreGraphicsState()
    view.cacheDisplay(in: view.bounds, to: bits)
    try bits.representation(using: .png, properties: [:])?.write(to: url)
}
func faces(_ out: String) throws -> Never {
    let folder = URL(fileURLWithPath: out)
    var wrong: [String] = []
    func same<T: Equatable>(_ got: T, _ want: T, _ what: String) { if got != want { wrong.append("\(what)：是 \(got)，该是 \(want)") } }
    let room = CGRect(x: 0, y: 0, width: 1000, height: 700), box = CGRect(x: 100, y: 100, width: 400, height: 300)
    same(grip(CGPoint(x: 101, y: 399), box), Grip(x: -1, y: 1), "左上角")
    same(grip(CGPoint(x: 300, y: 250), box), Grip(x: 0, y: 0), "中间")
    same(grip(CGPoint(x: 700, y: 250), box), nil, "外面")
    same(dragged(box, Grip(x: 0, y: 0), CGSize(width: 9999, height: -9999), in: room), CGRect(x: 600, y: 0, width: 400, height: 300), "挪不出屏幕")
    same(dragged(box, Grip(x: 1, y: 0), CGSize(width: -9999, height: 50), in: room), CGRect(x: 100, y: 100, width: 60, height: 300), "不小于最小")
    same(dragged(box, Grip(x: -1, y: 1), CGSize(width: -50, height: 50), in: room), CGRect(x: 50, y: 100, width: 450, height: 350), "拖角")
    same(sized(box, CGSize(width: 960, height: 540), in: room), CGRect(x: 0, y: 0, width: 960, height: 540), "换大小往里挪")
    same(minutesLeft(60_000_000_000, 2880 * 1800, 60), 285, "还能录多久")
    let screen = mouseScreen.frame
    let last = CGRect(x: screen.midX - 480, y: screen.midY - 200, width: 960, height: 540)
    let windows = [OpenWindow(id: 1, frame: CGRect(x: screen.midX - 300, y: screen.midY - 220, width: 700, height: 460), name: "一")]
    for (kind, options) in [(Scope.area, ["area": [last.minX, last.minY, last.width, last.height].map { Double($0) }, "mic": "", "sound": true]), (.window, ["mic": "没有的", "camera": "没有的", "sound": false]), (.screen, [:]), (.area, [:])] as [(Scope, [String: Any])] {
        let ready = Ready(kind, options, windows: windows) { _, _ in }
        if kind == .window { ready.hover(CGPoint(x: screen.midX, y: screen.midY)) }
        same(ready.shown == nil, kind == .area && options.isEmpty, "\(kind) 有没有框")
        let name = kind.rawValue + (options.isEmpty && kind == .area ? "-none" : "")
        let aim = Aim(ready, screen)
        aim.refresh()
        try draw(aim, folder.appendingPathComponent("record-aim-\(name).png"), on: NSColor(red: 0.45, green: 0.6, blue: 0.75, alpha: 1))
        try draw(ready.makeBar(), folder.appendingPathComponent("record-bar-\(name).png"))
    }
    let going = Controls(mic: true, bar: true, on: mouseScreen)
    going.window.orderOut(nil)
    try draw(going.window.contentView!, folder.appendingPathComponent("record-going.png"))
    try draw(Countdown().face(3).0, folder.appendingPathComponent("record-count.png"))
    let c = CGContext(data: nil, width: 640, height: 400, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    c.setFillColor(CGColor(red: 0.95, green: 0.6, blue: 0.35, alpha: 1))
    c.fill(CGRect(x: 0, y: 0, width: 640, height: 400))
    for (n, aimed) in [false, true].enumerated() {
        let card = CardView(c.makeImage()!, said: "1:24", file: { folder }) { _ in }
        card.put([("c", "doc.on.doc", ""), ("s", "folder", ""), ("a", "slider.horizontal.below.rectangle", ""), ("d", "trash", "")]) { _ in }
        card.aimed = aimed
        try draw(card, folder.appendingPathComponent("record-card-\(n).png"))
    }
    tell(["wrong": wrong])
    exit(0)
}
