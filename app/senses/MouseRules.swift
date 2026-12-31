// 鼠标里只判断、不碰系统事件的那些：侧键怎么发、连点算不算、滚多快。都能自检，见 `check/CheckInput.swift`。
import AppKit

/// `swipe` 是触控板上两指轻扫那种；`raw` 是把侧键原样交给应用；`keys` 是 ⌘[ 和 ⌘]。
enum BackWay: String { case swipe, raw, keys }
/// 一个键按下时就定好整次怎么办，松开以前换了应用也不变。
enum ButtonPlan: Equatable {
    case leave, drag, roam, taught, act(String), swipe(back: Bool), number(Int64)
}

enum MouseRules {
    // MARK: 后退和前进怎么发

    /// 要收到轻扫才会后退的。这份名单来自 LinearMouse（MIT）的 UniversalBackForwardTransformer。
    /// 别的应用多半自己认得侧键；⌘[ 在代码编辑器里是减少缩进，只有用户挑了才用。
    private static let swipers = ["com.apple.", "com.binarynights.ForkLift", "org.mozilla.firefox", "com.operasoftware.Opera"]
    static func way(_ app: String, chosen: [String: String]) -> BackWay {
        chosen[app].flatMap(BackWay.init) ?? (swipers.contains { app.hasPrefix($0) } ? .swipe : .raw)
    }
    /// `under` 是指针下面的应用，`front` 是在最前面的。
    static func plan(_ what: String, under: String, front: String, skip: [String], chosen: [String: String]) -> ButtonPlan {
        guard what != "none", !skip.contains(front) else { return .leave }
        switch what {
        case "drag": return .drag
        case "auto": return .roam
        case "back", "forward":
            let back = what == "back"
            switch way(under, chosen: chosen) {
            case .swipe: return .swipe(back: back)
            // 快捷键只到得了最前面的应用，指着后面的窗口时不能发，免得按错地方
            case .keys where under == front: return .act(what)
            default: return .number(back ? 3 : 4)
            }
        default: return .act(what)
        }
    }
    /// 等着用户按一下要加的键时，这个算不算。左右键、中键和两个侧键本来就在，不用加。
    static func teachable(_ button: Int64, learning: Bool) -> Bool { learning && button >= 5 }

    // MARK: 自动滚动

    /// 离起点多远，每秒滚多少像素。近的时候慢，能读字；远了越来越快。
    static func pace(_ away: Double) -> Double {
        let far = abs(away) - Roam.still
        guard far > 0 else { return 0 }
        return min(4 * far + 0.06 * far * far, 8000) * (away < 0 ? -1 : 1)
    }
    /// 从点到的东西往外数，都是什么。说不准就当成链接，宁可少滚一次，也不吃掉用户的中键。
    static func pressable(_ roles: [String], browser: Bool) -> Bool {
        if roles.isEmpty { return true }
        let hot: Set = ["AXLink", "AXButton", "AXRadioButton", "AXMenuItem", "AXMenuBarItem", "AXMenuButton", "AXPopUpButton", "AXCheckBox", "AXTabGroup", "AXDockItem"]
        let page = roles.firstIndex(of: "AXWebArea")
        if browser, page == nil { return true }
        return roles[..<(page ?? roles.count)].contains { hot.contains($0) }
    }
    private static let browsers = ["com.apple.Safari", "com.google.Chrome", "org.chromium.", "com.microsoft.edgemac", "com.brave.Browser", "company.thebrowser.", "com.vivaldi.", "com.operasoftware.", "org.mozilla."]
    static func isBrowser(_ app: String) -> Bool { browsers.contains { app.hasPrefix($0) } }

    // MARK: 指针速度和按键

    /// 系统的“分辨率”，16.16 的定点数，越小指针越快。能用的范围是 10 到 1995。
    static func resolution(_ usual: Int, times: Double) -> Int { Int(min(max(Double(usual) / max(times, 0.1), 10 * 65536), 1995 * 65536)) }
    /// 方向键、F 键这些，真的键盘按出来会多带一个记号，有的快捷键要认它。
    static func extra(_ key: Int) -> UInt64 {
        let fn: UInt64 = 1 << 23, pad: UInt64 = 1 << 21
        if (123...126).contains(key) { return fn | pad }
        return [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90, 115, 116, 117, 119, 121].contains(key) ? fn : 0
    }
    /// 音量、播放这些键不走键码，编号是系统头文件 `ev_keymap.h` 里的。
    static let media = ["louder": 0, "quieter": 1, "mute": 7, "play": 16, "next": 17, "previous": 18]
    static func mediaData(_ key: Int, down: Bool) -> Int { key << 16 | (down ? 0x0A : 0x0B) << 8 }
}

// MARK: 旧鼠标的连点

/// 按键的弹片老了，按一下会松开又弹回来，只隔几毫秒。松开以后太快又按下的那次不算。
struct Bounce {
    /// 秒。0 是不滤。
    var gap = 0.0
    private struct One { var up = -Double.infinity, eaten: Double?, extra: Int64 = 0, count: Int64 = 1 }
    private var all: [Int64: One] = [:]
    init(gap: Double = 0) { self.gap = gap }
    /// 返回应该是第几连击，`nil` 是吃掉。系统把吃掉的也数进去了，要减回来，不然双击会变成三击。
    mutating func down(_ button: Int64, at now: Double, count: Int64) -> Int64? {
        var one = all[button] ?? One()
        defer { all[button] = one }
        if count <= 1 { one.extra = 0 }
        guard now - one.up >= gap else { (one.eaten, one.count) = (now, count); one.extra += 1; return nil }
        one.eaten = nil
        return fix(count, one.extra)
    }
    mutating func up(_ button: Int64, at now: Double, count: Int64) -> Int64? {
        var one = all[button] ?? One()
        defer { all[button] = one }
        one.up = now
        if one.eaten != nil { one.eaten = nil; return nil }
        return fix(count, one.extra)
    }
    /// `since` 那次吃掉以后一直没松开，那就是真按着，要还给应用。返回第几连击。
    mutating func real(_ button: Int64, since: Double) -> Int64? {
        guard var one = all[button], one.eaten == since else { return nil }
        one.eaten = nil
        one.extra -= 1
        all[button] = one
        return fix(one.count, one.extra)
    }
    /// 拖动完松开时系统写的是 0，不能动。
    private func fix(_ count: Int64, _ extra: Int64) -> Int64 { count == 0 || extra == 0 ? count : max(1, count - extra) }
}

/// 中键：按住推开就滚，松手停；点一下也开始滚，再点一下停。点在链接上还是普通的中键。
struct Roam: Equatable {
    enum State: Equatable { case idle, pressed(CGPoint), asking(CGPoint), rolling(CGPoint, held: Bool) }
    private(set) var state = State.idle
    static let still = 10.0
    var anchor: CGPoint? { if case .rolling(let at, _) = state { at } else { nil } }
    /// 正在滚时再按，只是停下。
    mutating func down(_ at: CGPoint) { if case .rolling = state { state = .idle } else { state = .pressed(at) } }
    /// 返回 `true` 是刚开始滚。
    mutating func move(_ to: CGPoint) -> Bool {
        guard case .pressed(let at) = state, max(abs(to.x - at.x), abs(to.y - at.y)) > Roam.still else { return false }
        state = .rolling(at, held: true)
        return true
    }
    /// 返回一个点，是要去看看那里是不是链接。
    mutating func up() -> CGPoint? {
        switch state {
        case .pressed(let at): state = .asking(at); return at
        case .rolling(_, held: true): state = .idle
        default: break
        }
        return nil
    }
    /// 看完了。返回 `true` 是把刚才那一下中键还给应用。
    mutating func answer(link: Bool) -> Bool {
        guard case .asking(let at) = state else { return false }
        state = link ? .idle : .rolling(at, held: false)
        return link
    }
    mutating func stop() { state = .idle }
}
