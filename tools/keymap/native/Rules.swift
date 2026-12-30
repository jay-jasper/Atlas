// 只判断、不碰系统事件的那些：⌘Q、⌘W 要不要拦，重复的字算不算。都能自检，见 Check.swift。
import Foundation

// MARK: ⌘Q、⌘W 防误按

enum Guarded: String { case quit, close }
/// 只有 ⌘，没有别的修饰键才算。`text` 是这个键在现在的键盘布局上打出来的字：法语键盘的 Q 不在同一个地方。
/// 俄语这类打不出拉丁字母的，系统按键的位置认，这里也一样。
func guarded(_ text: String, code: Int64, command: Bool) -> Guarded? {
    guard command else { return nil }
    let word = text.lowercased()
    if word == "q" { return .quit }
    if word == "w" { return .close }
    guard word.unicodeScalars.allSatisfy({ !$0.isASCII || $0.value < 32 }) else { return nil }
    return code == 12 ? .quit : code == 13 ? .close : nil
}

struct Keeper {
    enum How: String { case off, hold, twice }
    /// 拦下以后要做什么：显示提示、收起提示、真的按下去。
    enum Next: Equatable { case pass, swallow, ask(Guarded, How), release }
    static let hold = 0.8, twice = 1.5
    var quit = How.off, close = How.off
    /// `all` 是所有应用，`only` 是只在名单里，`except` 是除了名单里的。
    var place = "all"
    var apps: Set<String> = []
    /// 拦着的这一下：原来的键码、哪个应用、什么时候按的、手是不是松了、是不是已经放给应用了。
    /// `how` 是 `off` 就是已经有结果了，只等松手：手还按着，后面重复的要接着吃掉，不然下一个窗口、下一个应用也会被关掉。
    private(set) var now: (what: Guarded, how: How, key: Int64, app: String, at: Double, up: Bool, sent: Bool)?
    var idle: Bool { quit == .off && close == .off }

    func how(_ what: Guarded, in app: String) -> How {
        let here = place == "only" ? apps.contains(app) : place == "except" ? !apps.contains(app) : true
        return here ? (what == .quit ? quit : close) : .off
    }
    mutating func down(_ what: Guarded?, key: Int64, app: String, at time: Double, again: Bool) -> Next {
        // 按着不放时系统一直重复。拦过的那一下，重复的也不能漏过去
        if again { return now?.key == key && now?.up == false ? .swallow : .pass }
        if let old = now, old.how == .twice, old.what == what, old.app == app, old.up, time - old.at <= Keeper.twice {
            now = (old.what, .off, key, app, time, false, true)
            return .release
        }
        now = nil
        guard let what else { return .pass }
        let how = how(what, in: app)
        guard how != .off else { return .pass }
        now = (what, how, key, app, time, false, false)
        return .ask(what, how)
    }
    /// 松开字母键。返回 `true` 是这一下也要吃掉。
    mutating func up(_ key: Int64) -> Bool {
        guard let old = now, old.key == key, !old.up else { return false }
        if old.how == .twice { now?.up = true } else { now = nil }
        return !old.sent
    }
    /// 松开 ⌘：长按的不算了；按两次的可以松开再按。
    mutating func letGo() { if now?.how == .hold { now?.how = .off } }
    /// 按够时间了。返回 `true` 就真的按下去。按着的时候换了应用就不算，免得退错。
    mutating func full(_ app: String, at time: Double) -> Bool {
        guard let old = now, old.how == .hold, !old.up, time - old.at >= Keeper.hold - 0.02 else { return false }
        now?.how = .off
        return old.app == app
    }
    /// 换了应用：前面那一下不算了。
    mutating func leave() { if now?.up == true { now = nil } else { now?.how = .off } }
}

// MARK: 大写锁定加字母

enum Chord: Equatable { case open(String), run, pass }
/// 按住大写锁定时按了一个键：打开应用、运行命令，还是当成 ⌃⌥⇧⌘ 加这个键。当 Control 用时都不算。
func chord(_ key: Int64, hyper: Bool, apps: [String: String], runs: [Int]) -> Chord {
    guard hyper else { return .pass }
    if runs.contains(Int(key)) { return .run }
    return apps["\(key)"].map(Chord.open) ?? .pass
}

// MARK: 旧键盘的重复字

/// 键老了，按一下出两个字：松开以后只隔几毫秒又按下。人打叠字没有这么快。
struct Echo {
    /// 秒。0 是不滤。
    var gap = 0.0
    private var ups: [Int64: Double] = [:]
    private var eaten: Set<Int64> = []
    init(gap: Double = 0) { self.gap = gap }
    /// 返回 `false` 是吃掉。
    mutating func down(_ key: Int64, at now: Double, again: Bool) -> Bool {
        // 吃掉的那下一直按着，系统开始重复了，那就是真按着
        if again { eaten.remove(key); return true }
        guard let up = ups[key], now - up < gap else { eaten.remove(key); return true }
        eaten.insert(key)
        return false
    }
    mutating func up(_ key: Int64, at now: Double) -> Bool {
        ups[key] = now
        return eaten.remove(key) == nil
    }
}
