// 把一帧帧接成长图。顶栏、底栏、侧栏、悬着的按钮不跟着滚，每接上一次就投一次票认出来，不拿它们比，长图里也只留一份。
import AppKit

/// 一帧，留着灰度的行，用来找重叠。
struct Page {
    let image: CGImage
    let (width, height): (Int, Int)
    /// 每行 `Page.columns` 个亮度。
    let rows: [UInt8]
    /// 和上一行差得多的格子。空白到处都一样，只有这些能拿来对。
    let edges: [Bool]
    static let columns = 96
    init?(_ image: CGImage) {
        (self.image, width, height) = (image, image.width, image.height)
        // 横向压成 96 格，纵向不动：比起来快，小字也还分得开
        var small = [UInt8](repeating: 0, count: Page.columns * image.height)
        guard let context = CGContext(data: &small, width: Page.columns, height: image.height, bitsPerComponent: 8, bytesPerRow: Page.columns, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
        context.interpolationQuality = .low
        context.draw(image, in: CGRect(x: 0, y: 0, width: Page.columns, height: image.height))
        rows = small
        edges = small.indices.map { $0 >= Page.columns && abs(Int(small[$0]) - Int(small[$0 - Page.columns])) > 8 }
    }
}
/// 接不上的原因：滚过头了，上一帧是一片空白，画面自己一直在变。
enum Why { case fast, blank, restless }
enum Match { case same, moved(Int), lost(Why) }

/// 从 `old` 到 `new`，内容往上走了几行。`skip` 是不跟着滚的格子，`expect` 是大概会走多少，几处一样像时用。
///
/// 只比同一个位置上变了的格子：没变的不是空白就是不动的栏，拿来比只会把分数拖低。
/// `strict` 用在隔得远的两帧，要更像才算。
func compare(_ old: Page, _ new: Page, skip: [Bool], expect: Int = 0, strict: Bool = false) -> Match {
    let (w, h) = (Page.columns, old.height)
    return old.rows.withUnsafeBufferPointer { a in new.rows.withUnsafeBufferPointer { b in skip.withUnsafeBufferPointer { skip in
        var (live, starts, rows) = ([Int](), [Int](), [Int]())
        var (changed, still, full, fresh) = (0, 0, 0, 0)
        for y in 0..<h {
            let start = live.count
            var (had, has) = (false, false)
            for c in (y * w)..<((y + 1) * w) where !skip[c] {
                let moved = abs(Int(a[c]) - Int(b[c])) > 6
                if moved { changed += 1 }
                if old.edges[c] { had = true }
                if new.edges[c] { has = true; if moved { live.append(c) } else { still += 1 } }
            }
            // 前后各有几行有东西
            (full, fresh) = (full + (had ? 1 : 0), fresh + (has ? 1 : 0))
            if live.count > start { rows.append(y); starts.append(start) }
        }
        starts.append(live.count)
        if changed == 0 { return .same }
        let resting = Double(still) / Double(max(1, still + live.count))
        let step = max(1, rows.count / 160)
        var best = (score: -1.0, share: 0.0, by: 0)
        var shares: [(by: Int, share: Double)] = []
        // 至少要有八分之一重叠，不然对上了也可能是碰巧
        let most = h * 7 / 8
        if live.count >= 12 {
            for by in -most...most where by != 0 {
                var (good, count, lines) = (0, 0, 0)
                for n in stride(from: 0, to: rows.count, by: step) {
                    guard rows[n] + by >= 0, rows[n] + by < h else { continue }
                    lines += 1
                    for k in starts[n]..<starts[n + 1] {
                        let c = live[k], from = c + by * w
                        if skip[from] { continue }
                        count += 1
                        if abs(Int(b[c]) - Int(a[from])) <= 4 { good += 1 }
                    }
                    // 已经比最好的差很多，不用算完
                    if count > 300, Double(good) / Double(count) < best.share - 0.25 { break }
                }
                guard count >= 12, lines >= 6 else { continue }
                let share = Double(good) / Double(count)
                shares.append((by, share))
                // 比的格子少，碰巧对上的可能就大
                let score = share - 0.5 / Double(count).squareRoot() - 0.03 * Double(abs(by - expect)) / Double(h)
                if score > best.score { best = (score, share, by) }
            }
        }
        // 有动图、半透明的栏时分数会低，但仍然比别的位置高出一大截。一行行的字隔几行也有些像，光看分数会认错
        let next = shares.reduce(0) { abs($1.by - best.by) > 3 ? max($0, $1.share) : $0 }
        if best.share >= 0.9 || !strict && best.share >= 0.5 && best.share > next * 1.15 { return .moved(best.by) }
        if resting >= 0.75 { return .same }
        return .lost(min(full, fresh) < h / 8 ? .blank : .fast)
    } } }
}

/// 边滚边接。往回滚就接着对，不重复加。
final class Joiner {
    private struct Frame {
        var page: Page
        /// 上边在长图的哪里。
        var at: Int
    }
    /// 隔三分之一屏留一帧，最后才接：滚得再慢也不会攒下几千张，两帧重叠得多，才找得到不切开东西的地方换。
    private var keys: [Frame] = []
    /// 到过最远的那一帧。
    private var tip: Frame?
    private var (last, before): (Frame?, Page?)
    private var expect = 0
    /// 每个格子跟着滚的、不跟着滚的各几次。
    private var (flow, stay): ([UInt16], [UInt16]) = ([], [])
    private var skip: [Bool] = []
    private var rounds = 0
    private var restless = 0
    /// 停在这里已经和留着的帧都对过了，画面没变就不再对一遍。
    private var tried = false
    /// 刚加的那一帧怎么样。
    private(set) var seen = Match.same
    var why: Why? { if case .lost(let why) = seen { why } else { nil } }
    var lost: Bool { why != nil }
    var width: Int { last?.page.width ?? 0 }
    var height: Int { tip.map { $0.at + $0.page.height } ?? 0 }
    /// 滚过、接上过。
    var grown: Bool { (tip?.at ?? 0) > 0 }

    /// 加一帧，长图变长了是 `true`。
    func add(_ image: CGImage) -> Bool {
        guard let page = Page(image) else { return false }
        guard let old = last else {
            let first = Frame(page: page, at: 0)
            (last, tip, keys, before) = (first, first, [first], page)
            (flow, stay, skip) = ([UInt16](repeating: 0, count: page.rows.count), [UInt16](repeating: 0, count: page.rows.count), [Bool](repeating: false, count: page.rows.count))
            return true
        }
        guard page.width == old.page.width, page.height == old.page.height else { return false }
        defer { before = page }
        seen = compare(old.page, page, skip: skip, expect: expect)
        switch seen {
        case .same: (expect, restless) = (0, 0); return false
        case .moved(let by):
            (expect, restless, tried) = (by, 0, false)
            vote(old.page, page, by)
            return reach(Frame(page: page, at: old.at + by))
        case .lost(let why):
            // 留着上一帧，往回滚一点就能接上
            guard let before else { return false }
            guard case .same = compare(before, page, skip: skip) else {
                restless += 1
                tried = false
                if restless > 4, why == .fast { seen = .lost(.restless) }
                return false
            }
            restless = 0
            guard !tried else { return false }
            tried = true
            // 停下来了：一下滚回很上面的，和以前留的帧对
            for key in keys.reversed() {
                switch compare(key.page, page, skip: skip, strict: true) {
                case .moved(let by): seen = .moved(by); return reach(Frame(page: page, at: key.at + by))
                case .same: seen = .moved(0); return reach(Frame(page: page, at: key.at))
                case .lost: continue
                }
            }
            return false
        }
    }
    private func reach(_ now: Frame) -> Bool {
        last = now
        guard let old = tip, now.at > old.at else { return false }
        if old.at > keys.last!.at, now.at - keys.last!.at > now.page.height / 3 { keys.append(old) }
        tip = now
        return true
    }
    /// 接上以后回头看：哪些格子照着位移走了，哪些没有。正着看一遍，再从旧的那帧看一遍，底下新露出来的几行也能认。
    private func vote(_ old: Page, _ new: Page, _ by: Int) {
        guard abs(by) > 1 else { return }
        let (w, h) = (Page.columns, new.height)
        func look(_ here: Page, _ there: Page, _ by: Int) {
            for y in max(0, -by)..<min(h, h - by) {
                for c in (y * w)..<((y + 1) * w) {
                    let from = c + by * w
                    guard here.edges[c] || there.edges[from], !skip[from] else { continue }
                    let off = abs(Int(here.rows[c]) - Int(there.rows[from]))
                    let still = abs(Int(here.rows[c]) - Int(there.rows[c])) <= 6
                    if off <= 10 { if !still { flow[c] &+= 1 }; continue }
                    // 对不上也可能是来的那一格不动，不怪这一格；自己有东西又没变，才肯定是它不动
                    let fault = still && here.edges[c] || abs(Int(here.rows[from]) - Int(there.rows[from])) > 6
                    if off > 12, fault { stay[c] &+= 1 }
                }
            }
        }
        rounds += 1
        look(new, old, by)
        look(old, new, -by)
        for c in skip.indices { skip[c] = stay[c] > 2 * flow[c] }
    }

    /// 不动的有多大：上下各几行，左右各几格。上下宁可多算，多算的那几行别的帧里有。
    var fixed: (top: Int, bottom: Int, left: Int, right: Int) {
        guard let h = last?.page.height, grown else { return (0, 0, 0, 0) }
        let w = Page.columns
        let moving = (0..<w).map { x in (0..<h).reduce(0) { $0 + Int(flow[$1 * w + x]) } }
        let most = moving.max() ?? 0
        let flows = moving.map { $0 * 50 > most }
        // 每次都在那里的：悬着的按钮，几格就算。一整行大多不动的：可能是栏，也可能只是动图路过，要连着好几行才算
        var (sure, likely) = ([Bool](repeating: false, count: h), [Bool](repeating: false, count: h))
        for y in 0..<h {
            var (stays, goes, always) = (0, 0, 0)
            for x in 0..<w where flows[x] {
                let c = y * w + x
                if skip[c] { stays += 1; if stay[c] > 5, Int(stay[c]) * 10 > rounds * 7 { always += 1 } } else if flow[c] > 0 { goes += 1 }
            }
            (sure[y], likely[y]) = (always > 1, stays > 0 && stays >= goes)
        }
        let stuck = (0..<h).map { y in sure[y] || likely[y] && likely[max(0, y - 6)...min(h - 1, y + 6)].count { $0 } > 4 }
        let third = h * 35 / 100
        let top = (0..<third).last { stuck[$0] }.map { min($0 + 9, third) } ?? 0
        let bottom = (0..<third).last { stuck[h - 1 - $0] }.map { min($0 + 9, third) } ?? 0
        // 侧栏：靠边的几格里有东西，却从来没动过
        let still = (0..<w).map { (x: Int) -> Bool in
            if flows[x] { return false }
            var all = 0
            for y in top..<(h - bottom) { all += Int(stay[y * w + x]) }
            return all > 3 + Int(moving[x]) * 8
        }
        // 字的边可能只占了下一格的一点点，那一格没在滚就也算上
        let side = { (at: (Int) -> Int) -> Int in
            let quiet = (0..<(w * 45 / 100)).prefix { !flows[at($0)] }
            return quiet.last { still[at($0)] }.map { min($0 + 2, quiet.count) } ?? 0
        }
        let (left, right) = (side { $0 }, side { w - 1 - $0 })
        return (top, bottom, left, right)
    }
    /// 两帧在哪一行换：重叠的地方里最像的那一行，靠近中间。动图、录像就不会被切成两半。
    private func seam(_ a: Frame, _ b: Frame, _ f: (top: Int, bottom: Int, left: Int, right: Int)) -> Int {
        let (w, h) = (Page.columns, a.page.height)
        let (low, high) = (b.at + f.top, a.at + h - f.bottom)
        guard high - low > 8 else { return min(max((b.at + a.at + h) / 2, b.at), a.at + h) }
        let off = (low..<high).map { y -> Int in
            let (one, two) = ((y - a.at) * w, (y - b.at) * w)
            var all = 0
            for x in f.left..<(w - f.right) { all += abs(Int(a.page.rows[one + x]) - Int(b.page.rows[two + x])) }
            return all
        }
        let cost = { (n: Int) -> Double in
            let near: Int = off[max(0, n - 3)...min(off.count - 1, n + 3)].reduce(0, +)
            return Double(near) + Double(abs(n - off.count / 2)) * 0.2
        }
        return low + off.indices.min { cost($0) < cost($1) }!
    }
    func image(longest: Int? = nil) -> CGImage? {
        guard let first = keys.first, let tip else { return nil }
        let all = tip.at > keys.last!.at ? keys + [tip] : keys
        let (f, width, tall) = (fixed, first.page.width, first.page.height)
        let scale = longest.map { min(1, CGFloat($0) / CGFloat(max(height, 1))) } ?? 1
        guard let context = CGContext(data: nil, width: max(1, Int(CGFloat(width) * scale)), height: max(1, Int(CGFloat(height) * scale)), bitsPerComponent: 8, bytesPerRow: 0, space: first.page.image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        /// 长图里的一块，左上角起，换成画布上的。
        let spot = { [height] (x: Int, y: Int, w: Int, h: Int) in CGRect(x: CGFloat(x) * scale, y: CGFloat(height - y - h) * scale, width: CGFloat(w) * scale, height: CGFloat(h) * scale) }
        var from = 0
        for (n, one) in all.enumerated() {
            let to = n + 1 < all.count ? max(from, seam(one, all[n + 1], f)) : height
            if let part = one.page.image.cropping(to: CGRect(x: 0, y: from - one.at, width: width, height: to - from)) { context.draw(part, in: spot(0, from, width, to - from)) }
            from = to
        }
        guard all.count > 1 else { return context.makeImage() }
        // 侧栏只留第一屏的，下面接着它的底色
        for (x, w) in [(0, f.left), (Page.columns - f.right, f.right)] where w > 0 {
            let (x0, x1) = (x * width / Page.columns, (x + w) * width / Page.columns)
            guard let part = first.page.image.cropping(to: CGRect(x: x0, y: 0, width: x1 - x0, height: tall - f.bottom)) else { continue }
            context.setFillColor(common(part))
            context.fill(spot(x0, tall - f.bottom, x1 - x0, height - tall))
            context.draw(part, in: spot(x0, 0, x1 - x0, tall - f.bottom))
        }
        return context.makeImage()
    }
}
/// 用得最多的颜色，就是底色。
private func common(_ image: CGImage) -> CGColor {
    let (w, h) = (min(image.width, 60), min(image.height, 200))
    var bytes = [UInt8](repeating: 255, count: w * h * 4)
    let space = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
    guard let context = CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return .white }
    context.interpolationQuality = .none
    context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    var counts: [UInt32: Int] = [:]
    for n in stride(from: 0, to: bytes.count, by: 4) { counts[UInt32(bytes[n]) << 16 | UInt32(bytes[n + 1]) << 8 | UInt32(bytes[n + 2]), default: 0] += 1 }
    let best = counts.max { ($0.value, $0.key) < ($1.value, $1.key) }!.key
    return CGColor(colorSpace: space, components: [CGFloat(best >> 16) / 255, CGFloat(best >> 8 & 255) / 255, CGFloat(best & 255) / 255, 1]) ?? .white
}
