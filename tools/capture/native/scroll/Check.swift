// 自检：做几张编的长页面，假装滚动，看接回来是不是一样。不碰屏幕。`scroll check [文件夹]` 把接好的图和小窗画出来看。
import AppKit

/// 一张长页面，和滚到某处时屏幕上的样子。`dress` 画不跟着滚的东西，坐标左上角起。
private struct Fake {
    let w = 480, h = 360
    let page: [UInt8]
    let tall: Int
    var dress: (inout [UInt8], Int) -> Void = { _, _ in }
    /// `ink(第几行字, 横向)` 是这里的墨有多深，空的没有墨。真的字压成格子以后深浅各不相同。
    init(_ tall: Int, _ ink: (Int, Int) -> Int?) {
        self.tall = tall
        var page = [UInt8](repeating: 255, count: 480 * tall * 4)
        for y in 0..<tall where y % 22 < 9 {
            for x in 15..<466 where x % 6 < 5 && (x / 6 + y) % 7 != 0 { if let deep = ink(y / 22, x / 6) { Fake.dot(&page, x, y, deep) } }
        }
        self.page = page
    }
    static func dot(_ out: inout [UInt8], _ x: Int, _ y: Int, _ v: Int, _ part: Double = 1) {
        for c in 0..<3 { let at = (y * 480 + x) * 4 + c; out[at] = UInt8(Double(out[at]) * (1 - part) + Double(v) * part) }
    }
    func frame(_ at: Int, _ tick: Int) -> CGImage {
        var out = Array(page[(at * w * 4)..<((at + h) * w * 4)])
        dress(&out, tick)
        return Fake.image(out, w, h)
    }
    static func image(_ bytes: [UInt8], _ w: Int, _ h: Int) -> CGImage {
        CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: Data(bytes) as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    }
}
/// 编的字：每行长短不一，有词有空。
private func words(_ seed: Int) -> (Int, Int) -> Int? {
    { row, x in
        var n = UInt64(truncatingIfNeeded: row &* 7919 &+ x / 2 &* 104729 &+ seed &* 31)
        n = (n ^ (n >> 30)) &* 0xbf58476d1ce4e5b9
        n = (n ^ (n >> 27)) &* 0x94d049bb133111eb
        n ^= n >> 31
        return n % 4 != 0 && x < 40 + (row &* 37) % 38 && row % 7 != 6 ? 20 + Int((n >> 8) % 150) : nil
    }
}

func check(_ out: String?) throws -> Any {
    var wrong: [String] = []
    var told: [String: Any] = [:]
    /// 滚过 `stops`，接好，和原来的页面比 `columns` 里 `rows` 的每个点。`lost` 是该有几次接不上。
    @discardableResult
    func run(_ name: String, _ fake: Fake, _ stops: [Int], rows: Range<Int>? = nil, columns: Range<Int> = 0..<480, lost: Int = 0, far: Int? = nil) throws -> (Joiner, Shot) {
        let joiner = Joiner()
        var (misses, most) = (0, 0.0)
        for (n, at) in stops.enumerated() {
            let frame = fake.frame(at, n), from = Date()
            _ = joiner.add(frame)
            most = max(most, Date().timeIntervalSince(from))
            if joiner.lost { misses += 1 }
        }
        let made = try Shot(joiner.image()!, scale: 1)
        let end = (far ?? stops.max()!) + fake.h
        if made.height != end { wrong.append("\(name)：高 \(made.height)，该是 \(end)") }
        if misses != lost { wrong.append("\(name)：接不上 \(misses) 次，该是 \(lost)") }
        var off = 0
        let look = (rows ?? 0..<end).clamped(to: 0..<min(end, made.height))
        for y in look { for x in stride(from: columns.lowerBound, to: columns.upperBound, by: 3) where abs(made.pixel(x, y).r - Int(fake.page[(y * 480 + x) * 4])) > 8 { off += 1 } }
        if off > 0 { wrong.append("\(name)：有 \(off) 个点和原来不一样") }
        let f = joiner.fixed
        told[name] = "\(made.height) 上\(f.top) 下\(f.bottom) 左\(f.left) 右\(f.right) 最慢 \(Int(most * 1000))ms"
        if let out { try writePNG(made.image, URL(fileURLWithPath: out).appendingPathComponent("scroll-\(name).png"), scale: 1) }
        return (joiner, made)
    }
    let steady = Array(stride(from: 0, through: 1500, by: 75))

    // 普通：往下、停住、往回、再往下
    let plain = Fake(2600, words(1))
    try run("普通", plain, [0, 60, 60, 170, 120, 260, 400, 330, 480])
    // 一下跳太远接不上，回来就好；停下以后滚回很上面的，也认得
    try run("跳太远", plain, [0, 100, 200, 1400, 1400, 260, 330], lost: 2, far: 330)
    let (back, _) = try run("回滚", plain, [0, 200, 400, 600, 800, 1000, 1200, 150, 150, 300, 500, 700, 900, 1100, 1300], lost: 1)
    if back.lost { wrong.append("回滚：最后还是接不上") }
    // 滚得很慢，留下的帧也不多，接出来一样
    try run("很慢", plain, Array(stride(from: 0, through: 900, by: 9)))

    func side(_ out: inout [UInt8], _ width: Int, _ right: Bool = false) {
        let ink = words(5)
        for y in 0..<360 { for x in 0..<width {
            let at = right ? 479 - x : x
            Fake.dot(&out, at, y, y % 30 < 10 && y > 12 && x > 10 && x < width - 14 ? ink(y / 30, x / 6) ?? 236 : 236)
        } }
    }
    for part in [10, 20, 30, 40] {
        var fake = plain
        let width = 480 * part / 100
        fake.dress = { out, _ in side(&out, width) }
        let (_, made) = try run("侧栏 \(part)%", fake, steady, columns: (width + 6)..<480)
        // 侧栏只有第一屏的，下面是底色
        for y in stride(from: 380, to: 1800, by: 7) where made.pixel(20, y).r != 236 { wrong.append("侧栏 \(part)%：第 \(y) 行又出现了侧栏"); break }
    }
    var right = plain
    right.dress = { out, _ in side(&out, 110, true) }
    try run("右侧栏", right, steady, columns: 0..<360)

    func bar(_ out: inout [UInt8], _ rows: Range<Int>, _ part: Double) {
        for y in rows { for x in 0..<480 { Fake.dot(&out, x, y, (y - rows.lowerBound) > 14 && (y - rows.lowerBound) < 26 && x % 40 < 18 ? 30 : 225, part) } }
    }
    for (name, part) in [("顶栏", 1.0), ("半透明顶栏", 0.7)] {
        var fake = plain
        fake.dress = { out, _ in bar(&out, 0..<44, part) }
        // 顶栏只在最上面有
        try run(name, fake, steady, rows: 44..<1860)
    }
    for (name, part) in [("底栏", 1.0), ("半透明底栏", 0.7)] {
        var fake = plain
        fake.dress = { out, _ in bar(&out, 320..<360, part) }
        try run(name, fake, steady, rows: 0..<1820)
    }
    // 右下角悬着的圆按钮
    var float = plain
    float.dress = { out, _ in for y in 290..<330 { for x in 410..<450 where hypot(Double(y - 310), Double(x - 430)) < 20 { Fake.dot(&out, x, y, abs(y - 310) < 4 ? 250 : 90) } } }
    try run("悬浮按钮", float, steady, rows: 0..<1780)
    // 都有：侧栏、半透明顶栏、底栏
    var full = plain
    full.dress = { out, _ in side(&out, 96); bar(&out, 0..<44, 0.75); bar(&out, 330..<360, 1) }
    try run("都有", full, steady, rows: 44..<1820, columns: 104..<480)

    // 每行都差不多，只有编号不同；完全一样的，照刚才的快慢猜
    let rows = Fake(2600) { row, x in x < 10 ? words(3)(row, x) : words(4)(0, x) }
    try run("重复内容", rows, steady)
    let same = Fake(2600) { _, x in words(4)(0, x) }
    try run("完全重复", same, Array(stride(from: 0, through: 200, by: 10)))

    // 动图跟着页面走，自己也一直在变。它不能被切成两半：每一块里只有一帧的颜色
    var gif = plain
    let stops = steady
    gif.dress = { out, tick in
        let at = stops[min(tick, stops.count - 1)]
        for y in 700..<860 where y - at >= 0 && y - at < 360 { for x in 100..<340 { Fake.dot(&out, x, y - at, 60 + (tick * 37) % 160 + ((x / 20 + y / 20 + tick) % 2) * 20) } }
    }
    let (_, moving) = try run("动图", gif, stops, rows: 0..<690)
    let tones = Set(stride(from: 705, to: 855, by: 5).flatMap { y in stride(from: 105, to: 335, by: 20).map { moving.pixel($0, y).r } })
    if tones.count > 2 { wrong.append("动图被切开了：\(tones.sorted())") }

    // 说对原因
    func why(_ stops: [(Fake, Int)]) -> Why? {
        let joiner = Joiner()
        for (n, one) in stops.enumerated() { _ = joiner.add(one.0.frame(one.1, n)) }
        return joiner.why
    }
    if why([(plain, 0), (plain, 80), (plain, 1500), (plain, 1500)]) != .fast { wrong.append("跳太远，原因没说对") }
    let gap = Fake(2600) { row, x in (20..<60).contains(row) ? nil : words(1)(row, x) }
    if why([(gap, 0), (gap, 200), (gap, 420), (gap, 700), (gap, 1300), (gap, 1300)]) != .blank { wrong.append("一片空白，原因没说对") }
    let film = (0..<9).map { (Fake(400, words(100 + $0)), 0) }
    if why(film) != .restless { wrong.append("画面自己在变，原因没说对") }
    // 一角在动，没有滚：不算接不上
    var corner = plain
    corner.dress = { out, tick in for y in 200..<300 { for x in 300..<440 { Fake.dot(&out, x, y, (x / 10 + y / 10 + tick) % 2 * 200) } } }
    if why((0..<6).map { _ in (corner, 0) }) != nil { wrong.append("只是一角在动，却说接不上") }

    // 自动滚：到底自己停；滚不动的说滚不动；页面一下滚太多就退回来，每次少滚些
    func auto(_ limit: Int, times: Double = 1) throws -> (end: Auto.End?, height: Int, looks: Int) {
        let joiner = Joiner()
        var (robot, at, goal) = (Auto(360), 0, 0)
        for n in 0..<900 {
            at += (goal - at + (goal > at ? 1 : 0)) / 2 // 页面有自己的惯性，几帧才停
            _ = joiner.add(plain.frame(at, n))
            switch robot.next(joiner.seen) {
            case .wait: break
            case .scroll(let by): goal = min(max(0, goal + Int(Double(by) * times)), limit)
            case .stop(let end): return (end, joiner.height, n)
            }
        }
        return (nil, joiner.height, 900)
    }
    let all = try auto(2000)
    if case .bottom = all.end, all.height == 2360 {} else { wrong.append("自动滚没有到底就停：\(all)") }
    if case .stuck = try auto(0).end {} else { wrong.append("滚不动的没有说") }
    let wild = try auto(2000, times: 5)
    if case .bottom = wild.end, wild.height == 2360 {} else { wrong.append("滚得太多的没有退回来：\(wild)") }

    // 真屏幕那么大的一块（1920 × 1440），对得上、对不上各要多久
    let large = Joiner()
    var slow = 0.0
    for at in [0, 70, 140, 210, 1500, 1500, 1500, 280] {
        let frame = plain.frame(at, 0)
        let c = CGContext(data: nil, width: 1920, height: 1440, bitsPerComponent: 8, bytesPerRow: 0, space: frame.colorSpace!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        c.interpolationQuality = .none
        c.draw(frame, in: CGRect(x: 0, y: 0, width: 1920, height: 1440))
        let image = c.makeImage()!, from = Date()
        _ = large.add(image)
        slow = max(slow, Date().timeIntervalSince(from))
    }
    if large.height != 1440 + 280 * 4 { wrong.append("大块接错了：\(large.height)") }
    told["大块最慢"] = "\(Int(slow * 1000))ms"

    if let out {
        for (name, text, on) in [("panel", say("当前高度 1860 像素。滚动完成后按“完成”。", "1860 px tall so far. Press Done when finished."), false), ("panel-why", explain(.blank), true)] {
            let view = Panel(auto: {}, cancel: {}, edit: {}, done: {})
            view.frame = CGRect(x: 0, y: 0, width: Panel.width, height: 440)
            view.words.stringValue = text
            view.preview.image = NSImage(contentsOfFile: "\(out)/scroll-都有.png")
            view.running(on)
            view.appearance = NSAppearance(named: on ? .aqua : .darkAqua)
            let window = Cover(view.frame)
            window.contentView = view
            view.layoutSubtreeIfNeeded()
            guard let bits = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
            view.cacheDisplay(in: view.bounds, to: bits)
            if let made = bits.cgImage { try writePNG(made, URL(fileURLWithPath: out).appendingPathComponent("scroll-\(name).png"), scale: 2) }
        }
    }
    return ["wrong": wrong, "told": told]
}
