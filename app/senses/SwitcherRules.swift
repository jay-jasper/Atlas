// 换窗口的面板里只判断、不碰系统的那些：哪些是真窗口、排成什么样、鼠标算不算动了、打的字算什么。都能自检，见 `check/CheckSwitcher.swift`。
import AppKit
import Carbon
import CryptoKit

enum Panes {}

// MARK: 别的桌面上的窗口
/// 系统窗口列表里的一条。
struct PaneRaw {
    var id: CGWindowID, pid: pid_t, layer = 0, alpha = 1.0, frame: CGRect, title = "", onscreen = false
}
/// 窗口去了哪。换桌面的那一刻一起不见的，是在别的桌面；平时自己不见的，是关了、收了，应用却没销毁。
struct PanePlaces {
    private(set) var left = Set<CGWindowID>()
    private(set) var gone = Set<CGWindowID>()
    private(set) var seen = Set<CGWindowID>()
    /// 每个窗口上次在最前面是什么时候。
    private(set) var used: [CGWindowID: Date] = [:]
    /// 刚不见、还说不准的。换桌面时系统先说换了应用，过一会儿才说换了桌面。
    private var limbo: [CGWindowID: Date] = [:]
    static let doubt = 3.0
    init(left: Set<CGWindowID> = [], gone: Set<CGWindowID> = []) { (self.left, self.gone) = (left, gone) }
    /// `now` 是现在屏幕上的，从前到后；`moved` 是刚换了桌面。
    mutating func look(_ now: [CGWindowID], exist: Set<CGWindowID>, moved: Bool, at: Date = Date()) {
        let here = Set(now)
        let lost = seen.subtracting(here)
        for id in lost where limbo[id] == nil { limbo[id] = at }
        for (id, since) in limbo {
            if here.contains(id) || !exist.contains(id) { limbo[id] = nil; continue }
            if moved, at.timeIntervalSince(since) < PanePlaces.doubt { left.insert(id); limbo[id] = nil }
            else if at.timeIntervalSince(since) >= PanePlaces.doubt { gone.insert(id); limbo[id] = nil }
        }
        left = left.subtracting(here).intersection(exist)
        gone = gone.subtracting(here).intersection(exist)
        seen = here
        if let first = now.first { used[first] = at }
        used = used.filter { exist.contains($0.key) }
    }
    func skip(_ id: CGWindowID) -> Bool { gone.contains(id) || limbo[id] != nil }
    /// 切过去却没有这个窗口：以后不再列。
    mutating func missing(_ id: CGWindowID) { left.remove(id); gone.insert(id) }
}
extension Panes {
    /// 从不在屏幕上的里面挑出真的在别的桌面、全屏的。`listed` 是应用自己报过的；`apps` 是有程序坞图标、没被用户排除的；`titles` 是读得到标题。
    static func elsewhere(_ all: [PaneRaw], listed: Set<CGWindowID>, apps: Set<pid_t>, places: PanePlaces, screens: [CGSize], titles: Bool) -> [(raw: PaneRaw, full: Bool)] {
        let key = { (one: PaneRaw) in "\(one.pid) \(one.frame)" }
        let real = all.filter { apps.contains($0.pid) && $0.layer == 0 && $0.alpha > 0.1 } // 水印、浮层、透明的不要
        // 一个窗口的几个标签页各是一个窗口，大小位置一模一样，只有一个在屏幕上
        var taken = Set(real.filter { $0.onscreen || listed.contains($0.id) }.map(key))
        let busy = Set(all.filter { listed.contains($0.id) }.map(\.pid))
        var out: [(raw: PaneRaw, full: Bool)] = []
        var spare: [PaneRaw] = []
        for one in real where !one.onscreen && !listed.contains(one.id) && !places.skip(one.id) && one.frame.width >= 160 && one.frame.height >= 120 {
            let full = screens.contains(one.frame.size)
            // 亲眼看着它留在那边的，几个一样大也都是真的
            if places.left.contains(one.id) { taken.insert(key(one)); out.append((one, full)); continue }
            // 盖满屏幕又没有名字的，多半是遮罩
            guard titles ? !one.title.isEmpty : full else { if !titles { spare.append(one) }; continue }
            if taken.insert(key(one)).inserted { out.append((one, full)) }
        }
        // 读不到标题就分不清真假：一个窗口都没列出来的应用，至少留一个，能切到它
        let shown = busy.union(out.map(\.raw.pid)).union(real.filter(\.onscreen).map(\.pid))
        for (pid, some) in Dictionary(grouping: spare, by: \.pid) where !shown.contains(pid) {
            if let biggest = some.max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }) { out.append((biggest, false)) }
        }
        return out
    }
}

// MARK: 没有窗口的应用
extension Panes {
    /// 哪些应用开着却没有窗口，最近用过的在前。`late` 是还没回话、也没有上次的：不知道有没有，先不说它没有。
    /// `away` 是窗口都在别的桌面的：用户没让列别的桌面时，也不能说成没有窗口。
    static func windowless(_ apps: [pid_t], listed: Set<pid_t>, away: Set<pid_t>, late: Set<pid_t>, used: [pid_t: Date]) -> [pid_t] {
        apps.enumerated().filter { !listed.contains($1) && !away.contains($1) && !late.contains($1) }
            .sorted { (used[$0.element] ?? .distantPast, -$0.offset) > (used[$1.element] ?? .distantPast, -$1.offset) }.map(\.element)
    }
    /// 给没有窗口的应用编的号。系统的窗口编号从小往上长，从最大的往下数碰不到。
    static func stand(for pid: pid_t) -> CGWindowID { .max - CGWindowID(pid) }
}

// MARK: 让给远程桌面和虚拟机
extension Panes {
    /// 有没有一个窗口盖满一整块屏。有刘海的屏上，全屏的窗口从刘海下面开始。
    static func fills(_ windows: [CGRect], _ screens: [(frame: CGRect, notch: CGFloat)]) -> Bool {
        windows.contains { one in
            screens.contains { screen, notch in
                abs(one.minX - screen.minX) < 1 && abs(one.width - screen.width) < 1 && abs(one.maxY - screen.maxY) < 1 && [0, notch].contains { abs(one.minY - screen.minY - $0) < 1 }
            }
        }
    }
}

// MARK: 再点一次程序坞图标
/// 干干净净点的一下：没带别的键，不是双击的第二下，没拖，也没按住（按住是看菜单）。
struct DockClick {
    private var down: (at: CGPoint, time: Double, front: pid_t)?
    /// `front` 是按下那一刻在前面的应用：松手以后程序坞自己就换人了，那时再看就晚了。
    mutating func press(_ at: CGPoint, _ time: Double, front: pid_t?, plain: Bool) -> pid_t? {
        down = plain ? front.map { (at, time, $0) } : nil
        return down?.front
    }
    mutating func lift(_ at: CGPoint, _ time: Double) -> pid_t? {
        defer { down = nil }
        guard let down, hypot(at.x - down.at.x, at.y - down.at.y) < 5, time - down.time < 0.4 else { return nil }
        return down.front
    }
}

// MARK: 排成什么样
struct PanePlan: Equatable {
    enum Tier { case large, small, list }
    var tier: Tier, cell: CGSize, columns: Int, rows: Int
    /// 整个面板多大，和里面的卡片一共多高；放不下就滚。
    var size: CGSize, tall: CGFloat
}
extension Panes {
    static let (gap, pad, noteTall): (CGFloat, CGFloat, CGFloat) = (8, 14, 28)
    static let (listWide, previewWide, headTall): (CGFloat, CGFloat, CGFloat) = (330, 400, 26)
    /// 窗口多了自己变小：12 个以内大图，40 个以内小图，再多是一列字加一张大预览。怎样都不超过屏幕高的八成。`heads` 是一共几个应用。
    static func planned(_ count: Int, in room: CGSize, note: Bool, heads: Int = 0) -> PanePlan {
        let most = CGSize(width: room.width * 0.9, height: room.height * 0.8)
        let foot = note ? noteTall : 0
        func grid(_ tier: PanePlan.Tier, _ cell: CGSize) -> PanePlan {
            let columns = max(1, min(max(count, 1), Int((most.width - pad * 2 + gap) / (cell.width + gap))))
            let rows = (max(1, count) + columns - 1) / columns
            let tall = CGFloat(rows) * (cell.height + gap) - gap
            let wide = CGFloat(columns) * (cell.width + gap) - gap + pad * 2
            return PanePlan(tier: tier, cell: cell, columns: columns, rows: rows, size: CGSize(width: max(note ? min(440, most.width) : 0, wide), height: min(most.height, tall + pad * 2 + foot)), tall: tall)
        }
        let large = grid(.large, CGSize(width: 200, height: 170))
        if count <= 12, large.tall + pad * 2 + foot <= most.height { return large }
        if count <= 40 { return grid(.small, CGSize(width: 150, height: 128)) }
        let tall = CGFloat(count) * 28 + CGFloat(heads) * headTall
        return PanePlan(tier: .list, cell: CGSize(width: listWide, height: 28), columns: 1, rows: count, size: CGSize(width: min(most.width, listWide + previewWide + pad * 3), height: min(most.height, tall + pad * 2 + foot)), tall: tall)
    }
}
enum PaneWay { case left, right, up, down }
extension Panes {
    /// 方向键：左右是前后一个，上下真的换行。最下面一行短的，落在最后一个；到头了从另一头出来。
    static func step(_ at: Int, _ way: PaneWay, columns: Int, count: Int) -> Int {
        guard count > 0 else { return 0 }
        if way == .left || (way == .up && columns == 1) { return (at - 1 + count) % count }
        if way == .right || (way == .down && columns == 1) { return (at + 1) % count }
        let (row, column, rows) = (at / columns, at % columns, (count + columns - 1) / columns)
        guard rows > 1 else { return at }
        let next = (row + (way == .up ? -1 : 1) + rows) % rows
        return min(next * columns + column, count - 1)
    }
    /// 同一个应用的排在一起，应用的先后不变。
    static func grouped<T, K: Hashable>(_ all: [T], by key: (T) -> K) -> [T] {
        var (order, groups) = ([K](), [K: [T]]())
        for one in all {
            if groups[key(one)] == nil { order.append(key(one)) }
            groups[key(one), default: []].append(one)
        }
        return order.flatMap { groups[$0]! }
    }
    /// 打过同样的字、上次选了谁，这次它排第一。
    static func ranked<T>(_ all: [T], habit: String?, app: (T) -> String) -> [T] {
        guard let habit else { return all }
        return all.filter { app($0) == habit } + all.filter { app($0) != habit }
    }
}

// MARK: 鼠标
/// 面板冒到鼠标下面时不能抢：挪过 6 点以上才算指。
struct PaneNudge {
    private var from: CGPoint?
    private(set) var on = false
    mutating func start(_ at: CGPoint) { (from, on) = (at, false) }
    mutating func moved(_ to: CGPoint) -> Bool {
        if !on, let from { on = hypot(to.x - from.x, to.y - from.y) > 6 }
        return on
    }
}
extension Panes {
    /// 从 `a` 挪到 `b`，照这个方向走下去会不会进 `box`。
    static func heading(_ a: CGPoint, _ b: CGPoint, _ box: CGRect) -> Bool {
        if box.contains(b) { return true }
        let (dx, dy) = (b.x - a.x, b.y - a.y)
        guard hypot(dx, dy) > 1 else { return false }
        var (near, far): (CGFloat, CGFloat) = (0, .infinity)
        for (from, by, low, high) in [(b.x, dx, box.minX, box.maxX), (b.y, dy, box.minY, box.maxY)] {
            if abs(by) < 0.001 { if from < low || from > high { return false }; continue }
            let (one, two) = ((low - from) / by, (high - from) / by)
            (near, far) = (max(near, min(one, two)), min(far, max(one, two)))
        }
        return near <= far
    }
}

// MARK: 按得比列得快
/// 列表还没好时按的键先记着，好了再算；松手也记着，一好就切。
struct PaneWaiting {
    var steps: Int
    var released = false
    init(back: Bool) { steps = back ? -1 : 1 }
    mutating func tab(back: Bool) { steps += back ? -1 : 1 }
    /// 第一个是现在这个，从它数起。现在的应用没有窗口时（`here` 是假），第一个就是上一个用的，少走一步。
    func chosen(_ count: Int, here: Bool = true) -> Int { count == 0 ? 0 : (((here || steps < 1 ? steps : steps - 1) % count) + count) % count }
}

// MARK: 按住 ⌥ 或 ⌘ 时打的字
extension Panes {
    /// 这个键在用户键盘上是哪个字。不看修饰键：⌥ 加字母出来的是特殊字符。
    static func character(_ key: Int64) -> Character? {
        guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
              let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
        let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
        var (dead, length, out) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
        let done = data.withUnsafeBytes { UCKeyTranslate($0.bindMemory(to: UCKeyboardLayout.self).baseAddress!, UInt16(key), UInt16(kUCKeyActionDown), 0, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &length, &out) }
        guard done == noErr, length > 0, let one = String(utf16CodeUnits: out, count: length).lowercased().first, one.isLetter || one.isNumber || "/-._".contains(one) else { return nil }
        return one
    }
}

/// 是在找窗口，还是 W、M、H、Q 要做的事。
struct PaneTyping {
    enum Step { case filter, close, minimize, hide, ask, quit, wait }
    /// 连着打字最多隔这么久。单按 W 要等这一会儿，才知道后面还有没有字。
    static let pause = 0.4
    private(set) var text = ""
    /// 按过 `/`：从头就是在找，W 也只是字。
    private(set) var finding = false
    private var held: (letter: Character, at: Date)?
    private var asked: Date?

    var busy: Bool { finding || !text.isEmpty }
    /// 等着的 W、M、H 还没做。
    var pending: Bool { held.map { $0.letter != "q" } ?? false }

    mutating func type(_ one: Character, now: Date = Date(), matches: (String) -> Bool) -> Step {
        if busy { text.append(one); return .filter }
        if one == "/" { finding = true; return .filter }
        if let (letter, at) = held, now.timeIntervalSince(at) < PaneTyping.pause {
            // 连打 QQ，有叫这个的窗口就是在找它，没有才是退出
            if letter != one || matches(String([letter, one])) {
                (text, held, asked) = (String([letter, one]), nil, nil)
                return .filter
            }
            held = one == "q" ? nil : (one, now)
            return PaneTyping.job(one)
        }
        held = nil
        guard "wmhq".contains(one) else { asked = nil; text = String(one); return .filter }
        if one == "q", let at = asked, now.timeIntervalSince(at) < 4 { asked = nil; return .quit }
        asked = one == "q" ? now : nil
        held = (one, now)
        return one == "q" ? .ask : .wait
    }
    /// 等够了，或者按了别的键：把等着的那件事做掉。
    mutating func settle() -> Step? {
        guard pending, let one = held?.letter else { return nil }
        held = nil
        return PaneTyping.job(one)
    }
    /// 换了一张，问过的退出就不算了。
    mutating func moved() { (held, asked) = (nil, nil) }
    mutating func erase() { if text.isEmpty { finding = false } else { text.removeLast() } }
    mutating func clear() { self = PaneTyping() }

    private static func job(_ one: Character) -> Step { one == "w" ? .close : one == "m" ? .minimize : one == "h" ? .hide : .quit }
}

// MARK: 记得上次选了谁
/// 找窗口时打过的字，下次先给上次选的那个应用。只记字和应用的编号，不记窗口标题；留在 Atlas 这边，工具拿不到。
/// 存在硬盘上的是加密的，没给密钥就只记在内存里。
struct PaneHabits {
    private static let most = 200
    private let file: URL?
    private let key: SymmetricKey?
    private(set) var all: [[String]]
    init(_ file: URL?, _ key: Data?) {
        (self.file, self.key) = (file, key.flatMap { $0.count == 32 ? SymmetricKey(data: $0) : nil })
        all = []
        guard let file, let locked = try? Data(contentsOf: file) else { return }
        guard let key = self.key, let box = try? AES.GCM.SealedBox(combined: locked), let open = try? AES.GCM.open(box, using: key), let kept = try? JSONDecoder().decode([[String]].self, from: open) else {
            // 打不开的留着没用，里面可能还是没加密的
            if self.key != nil { try? FileManager.default.removeItem(at: file) }
            return
        }
        all = kept.filter { $0.count == 2 }
    }
    subscript(_ text: String) -> String? { all.last { $0[0] == text }?[1] }
    /// 新的放最后，太多了丢最旧的。
    mutating func learn(_ text: String, _ app: String) {
        all = Array((all.filter { $0[0] != text } + [[text, app]]).suffix(PaneHabits.most))
        guard let file, let key, let plain = try? JSONEncoder().encode(all), let locked = try? AES.GCM.seal(plain, using: key).combined, (try? locked.write(to: file, options: .atomic)) != nil else { return }
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
}
