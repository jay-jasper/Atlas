// 自检用：把提词窗的各种样子画成图。不开窗口，不碰麦克风。
import AppKit

private func draw(_ view: NSView, _ url: URL) throws {
    view.layoutSubtreeIfNeeded()
    let size = view.bounds.size
    guard let bits = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { throw Problem("画不出来", "Couldn’t draw it") }
    bits.size = size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bits)
    NSGradient(starting: NSColor(red: 0.45, green: 0.6, blue: 0.75, alpha: 1), ending: NSColor(red: 0.9, green: 0.85, blue: 0.75, alpha: 1))!.draw(in: view.bounds, angle: -60)
    NSGraphicsContext.restoreGraphicsState()
    view.cacheDisplay(in: view.bounds, to: bits)
    try bits.representation(using: .png, properties: [:])?.write(to: url)
}
func faces(_ out: String) throws {
    let text = "大家晚上好，欢迎来到新品发布会。今天我想和大家聊三件事。\n\n第一件，是我们重新做了搜索。以前要等两秒，现在只要 0.3 秒，快得几乎感觉不到。[看镜头]\n\n第二件，是离线也能用。【停】飞机上、地铁里，没有网络的时候，你的资料一样都在。\n\n第三件，是价格。"
    let english = "Good evening, everyone. Tonight I want to show you three things.\n\nFirst, search is ten times faster. We rebuilt the whole index, so results appear before you finish typing. [smile]\n\nSecond, everything works offline."
    let wide = CGSize(width: 560, height: 180)
    func save(_ name: String, _ message: [String: Any], at words: String = "", size: CGSize = wide, docked: Bool = true, hover: Bool = false, count: Int? = nil, level: Double? = nil, state: Ear.State? = nil) throws {
        try draw(Prompt().pose(["text": text].merging(message) { $1 }, at: words, size: size, docked: docked, hover: hover, count: count, level: level, state: state), URL(fileURLWithPath: out).appendingPathComponent("prompter-strip-\(name).png"))
    }
    try save("start", [:])
    try save("follow", ["mode": "follow"], at: "现在只要", level: 0.7)
    try save("follow-hover", ["mode": "follow"], at: "现在只要", hover: true, level: 0.7)
    try save("even-hover", [:], at: "快得", hover: true)
    try save("count", ["mode": "follow"], count: 3)
    try save("float-center", ["align": "center", "back": 0.6, "size": 36.0], at: "你的资料", size: CGSize(width: 640, height: 300), docked: false)
    try save("mirror", ["mirror": true], at: "快得")
    try save("small", ["size": 22.0], at: "以前", size: least, docked: false, hover: true)
    try save("huge", ["size": 64.0, "gap": 1.25], at: "第二件", size: CGSize(width: 1100, height: 520))
    try save("missing", ["mode": "follow"], state: .missing(languageName("zh-CN")))
    try save("denied", ["mode": "follow"], state: .failed(Problem("系统没让 Atlas 用麦克风。到“系统设置 › 隐私与安全性 › 麦克风”里打开", "macOS isn’t letting Atlas use the microphone. Turn it on in System Settings › Privacy & Security › Microphone").text, denied: true))
    try save("denied-small", ["mode": "follow"], size: least, state: .failed(Problem("系统没让 Atlas 用麦克风。到“系统设置 › 隐私与安全性 › 麦克风”里打开", "macOS isn’t letting Atlas use the microphone. Turn it on in System Settings › Privacy & Security › Microphone").text, denied: true))
    try save("loading", ["mode": "follow"], state: .loading(0.42))
    try save("english", ["text": english, "mode": "follow"], at: "We rebuilt", hover: true, level: 0.3)
    try save("end", ["mode": "even"], at: "价格。", hover: true)
}
