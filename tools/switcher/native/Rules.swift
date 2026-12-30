// 只判断、不碰系统的那些：哪些是真窗口、排成什么样、鼠标算不算动了。都能自检。
import AppKit

// MARK: 别的桌面上的窗口
/// 系统窗口列表里的一条。
struct Raw {
    var id: CGWindowID, pid: pid_t, layer = 0, alpha = 1.0, frame: CGRect, title = "", onscreen = false
}
/// 窗口去了哪。换桌面的那一刻一起不见的，是在别的桌面；平时自己不见的，是关了、收了，应用却没销毁。
struct Places {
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
            if moved, at.timeIntervalSince(since) < Places.doubt { left.insert(id); limbo[id] = nil }
            else if at.timeIntervalSince(since) >= Places.doubt { gone.insert(id); limbo[id] = nil }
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
/// 从不在屏幕上的里面挑出真的在别的桌面、全屏的。`listed` 是应用自己报过的；`apps` 是有程序坞图标、没被用户排除的；`titles` 是读得到标题。
func elsewhere(_ all: [Raw], listed: Set<CGWindowID>, apps: Set<pid_t>, places: Places, screens: [CGSize], titles: Bool) -> [(raw: Raw, full: Bool)] {
    let key = { (one: Raw) in "\(one.pid) \(one.frame)" }
    let real = all.filter { apps.contains($0.pid) && $0.layer == 0 && $0.alpha > 0.1 } // 水印、浮层、透明的不要
    // 一个窗口的几个标签页各是一个窗口，大小位置一模一样，只有一个在屏幕上
    var taken = Set(real.filter { $0.onscreen || listed.contains($0.id) }.map(key))
    let busy = Set(all.filter { listed.contains($0.id) }.map(\.pid))
    var out: [(raw: Raw, full: Bool)] = []
    var spare: [Raw] = []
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

// MARK: 没有窗口的应用
/// 哪些应用开着却没有窗口，最近用过的在前。`late` 是还没回话、也没有上次的：不知道有没有，先不说它没有。
/// `away` 是窗口都在别的桌面的：用户没让列别的桌面时，也不能说成没有窗口。
func windowless(_ apps: [pid_t], listed: Set<pid_t>, away: Set<pid_t>, late: Set<pid_t>, used: [pid_t: Date]) -> [pid_t] {
    apps.enumerated().filter { !listed.contains($1) && !away.contains($1) && !late.contains($1) }
        .sorted { (used[$0.element] ?? .distantPast, -$0.offset) > (used[$1.element] ?? .distantPast, -$1.offset) }.map(\.element)
}
/// 给没有窗口的应用编的号。系统的窗口编号从小往上长，从最大的往下数碰不到。
func stand(for pid: pid_t) -> CGWindowID { .max - CGWindowID(pid) }

// MARK: 让给远程桌面和虚拟机
/// 有没有一个窗口盖满一整块屏。有刘海的屏上，全屏的窗口从刘海下面开始。
func fills(_ windows: [CGRect], _ screens: [(frame: CGRect, notch: CGFloat)]) -> Bool {
    windows.contains { one in
        screens.contains { screen, notch in
            abs(one.minX - screen.minX) < 1 && abs(one.width - screen.width) < 1 && abs(one.maxY - screen.maxY) < 1 && [0, notch].contains { abs(one.minY - screen.minY - $0) < 1 }
        }
    }
}

// MARK: 再点一次程序坞图标
/// 干干净净点的一下：没带别的键，不是双击的第二下，没拖，也没按住（按住是看菜单）。
struct Click {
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
struct Plan: Equatable {
    enum Tier { case large, small, list }
    var tier: Tier, cell: CGSize, columns: Int, rows: Int
    /// 整个面板多大，和里面的卡片一共多高；放不下就滚。
    var size: CGSize, tall: CGFloat
}
let (gap, pad, noteTall): (CGFloat, CGFloat, CGFloat) = (8, 14, 28)
let (listWide, previewWide, headTall): (CGFloat, CGFloat, CGFloat) = (330, 400, 26)
/// 窗口多了自己变小：12 个以内大图，40 个以内小图，再多是一列字加一张大预览。怎样都不超过屏幕高的八成。`heads` 是一共几个应用。
func planned(_ count: Int, in room: CGSize, note: Bool, heads: Int = 0) -> Plan {
    let most = CGSize(width: room.width * 0.9, height: room.height * 0.8)
    let foot = note ? noteTall : 0
    func grid(_ tier: Plan.Tier, _ cell: CGSize) -> Plan {
        let columns = max(1, min(max(count, 1), Int((most.width - pad * 2 + gap) / (cell.width + gap))))
        let rows = (max(1, count) + columns - 1) / columns
        let tall = CGFloat(rows) * (cell.height + gap) - gap
        let wide = CGFloat(columns) * (cell.width + gap) - gap + pad * 2
        return Plan(tier: tier, cell: cell, columns: columns, rows: rows, size: CGSize(width: max(note ? min(440, most.width) : 0, wide), height: min(most.height, tall + pad * 2 + foot)), tall: tall)
    }
    let large = grid(.large, CGSize(width: 200, height: 170))
    if count <= 12, large.tall + pad * 2 + foot <= most.height { return large }
    if count <= 40 { return grid(.small, CGSize(width: 150, height: 128)) }
    let tall = CGFloat(count) * 28 + CGFloat(heads) * headTall
    return Plan(tier: .list, cell: CGSize(width: listWide, height: 28), columns: 1, rows: count, size: CGSize(width: min(most.width, listWide + previewWide + pad * 3), height: min(most.height, tall + pad * 2 + foot)), tall: tall)
}
enum Way { case left, right, up, down }
/// 方向键：左右是前后一个，上下真的换行。最下面一行短的，落在最后一个；到头了从另一头出来。
func step(_ at: Int, _ way: Way, columns: Int, count: Int) -> Int {
    guard count > 0 else { return 0 }
    if way == .left || (way == .up && columns == 1) { return (at - 1 + count) % count }
    if way == .right || (way == .down && columns == 1) { return (at + 1) % count }
    let (row, column, rows) = (at / columns, at % columns, (count + columns - 1) / columns)
    guard rows > 1 else { return at }
    let next = (row + (way == .up ? -1 : 1) + rows) % rows
    return min(next * columns + column, count - 1)
}
/// 同一个应用的排在一起，应用的先后不变。
func grouped<T, K: Hashable>(_ all: [T], by key: (T) -> K) -> [T] {
    var (order, groups) = ([K](), [K: [T]]())
    for one in all {
        if groups[key(one)] == nil { order.append(key(one)) }
        groups[key(one), default: []].append(one)
    }
    return order.flatMap { groups[$0]! }
}
/// 打过同样的字、上次选了谁，这次它排第一。
func ranked<T>(_ all: [T], habit: String?, app: (T) -> String) -> [T] {
    guard let habit else { return all }
    return all.filter { app($0) == habit } + all.filter { app($0) != habit }
}

// MARK: 鼠标
/// 面板冒到鼠标下面时不能抢：挪过 6 点以上才算指。
struct Nudge {
    private var from: CGPoint?
    private(set) var on = false
    mutating func start(_ at: CGPoint) { (from, on) = (at, false) }
    mutating func moved(_ to: CGPoint) -> Bool {
        if !on, let from { on = hypot(to.x - from.x, to.y - from.y) > 6 }
        return on
    }
}
/// 从 `a` 挪到 `b`，照这个方向走下去会不会进 `box`。
func heading(_ a: CGPoint, _ b: CGPoint, _ box: CGRect) -> Bool {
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

// MARK: 按得比列得快
/// 列表还没好时按的键先记着，好了再算；松手也记着，一好就切。
struct Waiting {
    var steps: Int
    var released = false
    init(back: Bool) { steps = back ? -1 : 1 }
    mutating func tab(back: Bool) { steps += back ? -1 : 1 }
    /// 第一个是现在这个，从它数起。现在的应用没有窗口时（`here` 是假），第一个就是上一个用的，少走一步。
    func chosen(_ count: Int, here: Bool = true) -> Int { count == 0 ? 0 : (((here || steps < 1 ? steps : steps - 1) % count) + count) % count }
}

/// 对不上的写出来，全对是空的。
func checkRules() -> [String] {
    var wrong: [String] = []
    func same<T: Equatable>(_ name: String, _ got: T, _ want: T) { if got != want { wrong.append("\(name)：是 \(got)，该是 \(want)") } }
    let (a, b, wall) = (CGRect(x: 0, y: 0, width: 800, height: 600), CGRect(x: 40, y: 40, width: 700, height: 500), CGRect(x: 0, y: 0, width: 1440, height: 900))
    func find(_ all: [Raw], listed: Set<CGWindowID> = [], places: Places = Places(), titles: Bool = true) -> [CGWindowID] { elsewhere(all, listed: listed, apps: [1, 2], places: places, screens: [wall.size], titles: titles).map(\.raw.id).sorted() }
    same("留下真的，去掉浮层、透明、太小、没名字、不相干的应用", find([
        Raw(id: 1, pid: 1, frame: a, title: "一"), Raw(id: 2, pid: 1, layer: 25, frame: b, title: "水印"), Raw(id: 3, pid: 1, alpha: 0.02, frame: b, title: "透明"),
        Raw(id: 4, pid: 1, frame: CGRect(x: 0, y: 0, width: 90, height: 40), title: "小"), Raw(id: 5, pid: 2, frame: b), Raw(id: 6, pid: 9, frame: b, title: "别的"), Raw(id: 7, pid: 2, frame: wall),
    ]), [1])
    let tabs = [Raw(id: 1, pid: 1, frame: a, title: "页一"), Raw(id: 2, pid: 1, frame: a, title: "页二"), Raw(id: 3, pid: 1, frame: b, title: "另一个")]
    same("标签页只留一个", find(tabs), [1, 3])
    same("在屏幕上那个窗口的标签页不列", find([Raw(id: 9, pid: 1, frame: a, title: "现在这页", onscreen: true)] + tabs), [3])
    same("应用自己报过的不重复列", find(tabs, listed: [3]), [1])
    same("亲眼看着留在那边的，一样大也都列；没名字也列", find([Raw(id: 1, pid: 1, frame: wall), Raw(id: 2, pid: 1, frame: wall)], places: Places(left: [1, 2])), [1, 2])
    same("关了没销毁的不列", find(tabs, places: Places(gone: [1, 2])), [3])
    let blind = [Raw(id: 1, pid: 1, frame: b), Raw(id: 2, pid: 1, frame: a), Raw(id: 3, pid: 2, frame: wall), Raw(id: 4, pid: 2, frame: a)]
    same("读不到标题：全屏的留下，没窗口的应用留最大的", find(blind, titles: false), [2, 3])
    same("读不到标题：已经有窗口的应用不猜", find(blind, listed: [1], titles: false), [3])
    same("全屏认得出", elsewhere([Raw(id: 1, pid: 1, frame: wall, title: "片")], listed: [], apps: [1], places: Places(), screens: [wall.size], titles: true).map(\.full), [true])

    var places = Places()
    let (all, zero) = (Set<CGWindowID>(1...5), Date(timeIntervalSince1970: 0))
    places.look([1, 2, 3], exist: all, moved: false, at: zero)
    places.look([1, 2], exist: all, moved: false, at: zero + 1)
    same("刚不见的先不列", [places.skip(3), places.gone.contains(3)], [true, false])
    places.look([1, 2], exist: all, moved: false, at: zero + 5)
    same("平时不见的是关了", places.gone, [3])
    places.look([4], exist: all, moved: false, at: zero + 10)
    places.look([4], exist: all, moved: true, at: zero + 11)
    same("先换应用、再换桌面，不见的在别处", places.left, [1, 2])
    same("关了的还是关了", places.gone, [3])
    places.look([1, 2], exist: all, moved: true, at: zero + 20)
    same("回来了", [places.left, places.gone], [[4], [3]])
    places.look([1, 2], exist: [1, 2], moved: false, at: zero + 21)
    same("销毁了就忘掉", [places.left, places.gone], [[], []])
    places.look([2], exist: [1, 2], moved: true, at: zero + 30)
    places.missing(1)
    same("切过去没有的，不再列", [places.left, places.gone], [[], [1]])

    let day = Date(timeIntervalSince1970: 100)
    same("没有窗口的应用：有窗口的、窗口在别处的、没回话的不算，最近用的在前", windowless([1, 2, 3, 4, 5, 6], listed: [1], away: [2], late: [3], used: [6: day, 1: day]), [6, 4, 5])
    same("编的号各不相同", Set([1, 2, 99_999].map(stand)).count, 3)
    let (flat, notched) = ((frame: CGRect(x: 1512, y: 0, width: 1920, height: 1080), notch: CGFloat(0)), (frame: CGRect(x: 0, y: 0, width: 1512, height: 982), notch: CGFloat(38)))
    func full(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> Bool { fills([b, CGRect(x: x, y: y, width: w, height: h)], [notched, flat]) }
    same("全屏才让：盖满、刘海下面盖满算；放大的、普通的不算", [full(1512, 0, 1920, 1080), full(0, 38, 1512, 944), full(0, 0, 1512, 982), full(1512, 25, 1920, 1055), full(1512, 25, 1920, 985), full(0, 38, 1512, 860), fills([], [flat])], [true, true, true, false, false, false, false])

    var click = Click()
    let spot = CGPoint(x: 700, y: 880)
    func tapped(_ to: CGPoint, _ long: Double, plain: Bool = true, front: pid_t? = 7) -> pid_t? { _ = click.press(spot, 10, front: front, plain: plain); return click.lift(to, 10 + long) }
    same("点一下才算：拖、按住、双击或带着别的键的不算", [tapped(spot, 0.1), tapped(CGPoint(x: 720, y: 880), 0.1), tapped(spot, 0.6), tapped(spot, 0.1, plain: false), tapped(spot, 0.1, front: nil)], [7, nil, nil, nil, nil])
    same("没按下就松手不算", click.lift(spot, 11), nil)

    let room = CGSize(width: 1440, height: 870)
    same("几档", [1, 12, 13, 40, 41].map { planned($0, in: room, note: true, heads: 5).tier }, [.large, .large, .small, .small, .list])
    for size in [CGSize(width: 1024, height: 640), room, CGSize(width: 3440, height: 1400)] { for n in 1...160 {
        let one = planned(n, in: size, note: true, heads: min(n, 20))
        if one.size.height > size.height * 0.8 + 0.5 || one.size.width > size.width * 0.9 + 0.5 { wrong.append("\(n) 个窗口超出屏幕：\(one.size)") }
    } }
    same("小屏幕上十二个也变小", planned(12, in: CGSize(width: 1024, height: 640), note: true).tier, .small)
    // 三列，一共八个：0 1 2 / 3 4 5 / 6 7
    same("上下换行", [step(1, .down, columns: 3, count: 8), step(5, .down, columns: 3, count: 8), step(7, .down, columns: 3, count: 8), step(1, .up, columns: 3, count: 8), step(7, .right, columns: 3, count: 8), step(0, .left, columns: 3, count: 8)], [4, 7, 1, 7, 0, 7])
    same("一行时上下不动", step(2, .down, columns: 5, count: 5), 2)
    same("一列时上下是前后", [step(0, .up, columns: 1, count: 5), step(4, .down, columns: 1, count: 5)], [4, 0])
    same("同一应用排一起", grouped(["a1", "b1", "a2", "c1", "b2"]) { $0.first! }, ["a1", "a2", "b1", "b2", "c1"])
    same("记得上次选了谁", [ranked(["a", "b", "c"], habit: "b") { $0 }, ranked(["a", "b"], habit: nil) { $0 }, ranked(["a", "b"], habit: "x") { $0 }], [["b", "a", "c"], ["a", "b"], ["a", "b"]])

    var nudge = Nudge()
    nudge.start(CGPoint(x: 100, y: 100))
    same("挪过六点才算", [nudge.moved(CGPoint(x: 103, y: 103)), nudge.moved(CGPoint(x: 106, y: 100)), nudge.moved(CGPoint(x: 107, y: 100)), nudge.moved(CGPoint(x: 100, y: 100))], [false, false, true, true])
    let panel = CGRect(x: 100, y: 100, width: 200, height: 100)
    same("正朝预览去", [heading(CGPoint(x: 200, y: 20), CGPoint(x: 205, y: 30), panel), heading(CGPoint(x: 200, y: 30), CGPoint(x: 200, y: 20), panel), heading(CGPoint(x: 200, y: 20), CGPoint(x: 230, y: 20), panel), heading(CGPoint(x: 0, y: 0), CGPoint(x: 0, y: 0), panel), heading(CGPoint(x: 0, y: 0), CGPoint(x: 150, y: 150), panel)], [true, false, false, false, true])

    var waiting = Waiting(back: false)
    same("点一下是上一个用的", waiting.chosen(5), 1)
    waiting.tab(back: false); waiting.tab(back: false); waiting.tab(back: true)
    same("没列好时按的也算", [waiting.chosen(5), waiting.chosen(2), waiting.chosen(1), waiting.chosen(0)], [2, 0, 0, 0])
    same("往回是最后一个", Waiting(back: true).chosen(5), 4)
    same("现在的应用没有窗口：点一下是第一个，往回还是最后一个", [Waiting(back: false).chosen(5, here: false), Waiting(back: true).chosen(5, here: false)], [0, 4])
    return wrong
}
