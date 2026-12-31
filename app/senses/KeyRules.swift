// 键盘规则里只判断、不碰系统事件的那些：对不对得上、要不要拦、重复的字算不算、修饰键是不是单独按的。
// 按键不等脚本，都在这里当场判断。都能自检，见 `check/CheckInput.swift`。
import AppKit

let fourMods: CGEventFlags = [.maskControl, .maskAlternate, .maskShift, .maskCommand]

/// 一个键加修饰键。有 `letter` 的认打出来的字，没有的认键盘上的位置。
struct KeyCombo: Equatable {
    var key: Int64
    var flags: CGEventFlags
    var letter: Character?
    init(_ key: Int64, _ flags: CGEventFlags, _ letter: Character? = nil) { (self.key, self.flags, self.letter) = (key, flags, letter) }
    init?(_ given: Any?) {
        guard let given = given as? [String: Any], let key = given["key"] as? Int, (0..<256).contains(key) else { return nil }
        self.init(Int64(key), CGEventFlags(rawValue: UInt64(max(given["flags"] as? Int ?? 0, 0))).intersection(fourMods), (given["letter"] as? String)?.first)
    }
    /// `text` 是这个键在现在的键盘布局上打出来的字：法语键盘的 Q 不在同一个地方。
    /// 俄语这类打不出拉丁字母的，系统按键的位置认，这里也一样。
    func fits(_ text: @autoclosure () -> String, code: Int64, flags now: CGEventFlags) -> Bool {
        guard now == flags else { return false }
        guard let letter else { return code == key }
        let word = text().lowercased()
        if word == String(letter) { return true }
        return code == key && word.unicodeScalars.allSatisfy { !$0.isASCII || $0.value < 32 }
    }
    /// 给人看的写法：⇧⌘K。
    var signs: String {
        let mods = [(CGEventFlags.maskControl, "⌃"), (.maskAlternate, "⌥"), (.maskShift, "⇧"), (.maskCommand, "⌘")].filter { flags.contains($0.0) }.map(\.1).joined()
        let event = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: true)
        event?.flags = []
        return mods + (letter.map { String($0).uppercased() } ?? event.flatMap(NSEvent.init(cgEvent:)).flatMap { combo($0, all: true) }?.uppercased() ?? "")
    }
}
/// 在哪些应用里管用。
struct AppScope: Equatable {
    var only: Set<String>?
    var not: Set<String> = []
    init(only: [String]? = nil, not: [String] = []) { (self.only, self.not) = (only.map(Set.init), Set(not)) }
    init(_ given: Any?) {
        let given = given as? [String: Any]
        self.init(only: given?["only"] as? [String], not: given?["not"] as? [String] ?? [])
    }
    func has(_ app: String) -> Bool { only?.contains(app) ?? !not.contains(app) }
}

struct KeyRule {
    enum When: Equatable { case keys(KeyCombo), tap(String), hold(String, Double), button(Int64) }
    enum Then: Equatable { case tell, block, send(KeyCombo), needs(Keeper.How, Double) }
    let id: String
    let when: When
    let apps: AppScope
    let then: Then
    /// 拦下时提示里写的话，`{app}` 换成应用的名字。
    let words: String?
    /// 写得不对就是空的。
    init?(_ given: [String: Any]) {
        guard let id = given["id"] as? String, let when = given["when"] as? [String: Any], let then = given["then"] as? [String: Any] else { return nil }
        if when["keys"] != nil { guard let keys = KeyCombo(when["keys"]) else { return nil }; self.when = .keys(keys) }
        else if let key = when["tap"] as? String, LoneKey.names.contains(key) { self.when = .tap(key) }
        else if let key = when["hold"] as? String, LoneKey.names.contains(key) { self.when = .hold(key, min(max(when["seconds"] as? Double ?? 0.5, 0.1), 5)) }
        else if let button = when["button"] as? Int, (2..<32).contains(button) { self.when = .button(Int64(button)) }
        else { return nil }
        let needs = then["needs"] as? [String: Any]
        if then["tell"] as? Bool == true { self.then = .tell }
        else if then["block"] as? Bool == true { self.then = .block }
        else if then["send"] != nil { guard let keys = KeyCombo(then["send"]) else { return nil }; self.then = .send(keys) }
        else if let seconds = needs?["hold"] as? Double { self.then = .needs(.hold, min(max(seconds, 0.2), 5)) }
        else if let seconds = needs?["twice"] as? Double { self.then = .needs(.twice, min(max(seconds, 0.3), 5)) }
        else { return nil }
        switch (self.when, self.then) {
        case (.keys, _), (.button, .tell), (.button, .block), (.button, .send), (.tap, .tell), (.hold, .tell): break
        // 修饰键只告诉工具，照样放过去：吃掉它，组合键就都没了
        default: return nil
        }
        (self.id, apps, words) = (id, AppScope(when["apps"]), (then["say"] as? String).map { String($0.prefix(120)) })
    }
}

// MARK: 要按住、再按一次才放行

/// 一条要按住或再按一次的规则。
struct Guarding: Equatable {
    let id: String
    let how: Keeper.How
    let seconds: Double
}
struct Keeper {
    enum How: String { case off, hold, twice }
    /// 拦下以后要做什么：显示提示、收起提示、真的按下去。
    enum Next: Equatable { case pass, swallow, ask(Guarding), release }
    /// 拦着的这一下：原来的键码、哪个应用、什么时候按的、手是不是松了、是不是已经放给应用了。
    /// `how` 是 `off` 就是已经有结果了，只等松手：手还按着，后面重复的要接着吃掉，不然下一个窗口、下一个应用也会被关掉。
    private(set) var now: (what: Guarding, how: How, key: Int64, app: String, at: Double, up: Bool, sent: Bool)?

    mutating func down(_ what: Guarding?, key: Int64, app: String, at time: Double, again: Bool) -> Next {
        // 按着不放时系统一直重复。拦过的那一下，重复的也不能漏过去
        if again { return now?.key == key && now?.up == false ? .swallow : .pass }
        if let old = now, old.how == .twice, old.what == what, old.app == app, old.up, time - old.at <= old.what.seconds {
            now = (old.what, .off, key, app, time, false, true)
            return .release
        }
        now = nil
        guard let what, what.how != .off else { return .pass }
        now = (what, what.how, key, app, time, false, false)
        return .ask(what)
    }
    /// 松开字母键。返回 `true` 是这一下也要吃掉。
    mutating func up(_ key: Int64) -> Bool {
        guard let old = now, old.key == key, !old.up else { return false }
        if old.how == .twice { now?.up = true } else { now = nil }
        return !old.sent
    }
    /// 松开修饰键：长按的不算了；按两次的可以松开再按。
    mutating func letGo() { if now?.how == .hold { now?.how = .off } }
    /// 按够时间了。返回 `true` 就真的按下去。按着的时候换了应用就不算，免得退错。
    mutating func full(_ app: String, at time: Double) -> Bool {
        guard let old = now, old.how == .hold, !old.up, time - old.at >= old.what.seconds - 0.02 else { return false }
        now?.how = .off
        return old.app == app
    }
    /// 换了应用：前面那一下不算了。
    mutating func leave() { if now?.up == true { now = nil } else { now?.how = .off } }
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

// MARK: 大写锁定加字母

/// 按住大写锁定时按了一个键：工具登记过的告诉它，别的当成 ⌃⌥⇧⌘ 加这个键。当 Control 用时都不算。
func capsChord(_ key: Int64, hyper: Bool, keys: Set<Int64>) -> Bool { hyper && keys.contains(key) }

// MARK: 单独按一个修饰键

/// 单独点一下、单独按住一个修饰键。中间按了别的键、点了鼠标，就是在用快捷键，不算。
struct LoneKey {
    static let kinds: [Int64: (name: String, side: String, flag: CGEventFlags)] = [
        55: ("cmd", "cmd-left", .maskCommand), 54: ("cmd", "cmd-right", .maskCommand), 58: ("alt", "alt-left", .maskAlternate), 61: ("alt", "alt-right", .maskAlternate),
        59: ("ctrl", "ctrl-left", .maskControl), 62: ("ctrl", "ctrl-right", .maskControl), 56: ("shift", "shift-left", .maskShift), 60: ("shift", "shift-right", .maskShift), 63: ("fn", "fn", .maskSecondaryFn),
    ]
    static let names = Set(kinds.values.flatMap { [$0.name, $0.side] })
    static let quick = 0.35
    enum Said: Equatable { case tap(Int64), up(Int64) }
    /// 正单独按着的：哪个键、什么时候按的、那时点过几次鼠标、是不是已经算按住了。
    private(set) var now: (key: Int64, at: Double, clicks: UInt32, held: Bool)?
    static func fits(_ name: String, _ key: Int64) -> Bool { kinds[key].map { $0.name == name || $0.side == name } ?? false }

    /// 修饰键有变化。`flags` 是变完以后按着的。
    mutating func change(_ key: Int64, flags: CGEventFlags, at time: Double, clicks: UInt32) -> Said? {
        let down = flags.intersection(fourMods.union(.maskSecondaryFn))
        guard let kind = LoneKey.kinds[key] else { return drop() }
        if now == nil {
            if down == kind.flag { now = (key, time, clicks, false) }
            return nil
        }
        guard let old = now, old.key == key, down.isEmpty else { return drop() }
        now = nil
        if old.held { return .up(key) }
        return time - old.at < LoneKey.quick && old.clicks == clicks ? .tap(key) : nil
    }
    /// 按了别的键，或者换了应用。已经算按住的，要说一声松开了。
    mutating func drop() -> Said? {
        defer { now = nil }
        return now.flatMap { $0.held ? .up($0.key) : nil }
    }
    /// 到时间了还单独按着。`since` 是哪一次。
    mutating func full(since: Double, clicks: UInt32) -> Int64? {
        guard let old = now, old.at == since, old.clicks == clicks else { return nil }
        now?.held = true
        return old.key
    }
}

// MARK: 访达里的键

enum FinderDoes: Equatable { case cut, paste, rename, forget, nothing }

/// 键盘现在归谁：正在选文件，还是在打字、在回答问话。
struct FinderPlace {
    /// 键盘真的在访达里。搜索面板浮在访达上面时，最前的应用还是访达，字却打在面板里。
    var finder = true
    var role: String?
    var subrole: String?
    /// 它在哪种窗口里。桌面没有窗口，是空的。
    var top: String?
    var topKind: String?

    /// 读不出来就当不在选文件：宁可没反应，也不能在改名时抢键，更不能替用户按下问话里的按钮。
    var choosing: Bool {
        guard finder, let role else { return false }
        if ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(role) || subrole == "AXSearchField" { return false }
        if ["AXButton", "AXMenu", "AXMenuItem", "AXMenuBarItem", "AXPopUpButton", "AXSheet"].contains(role) { return false }
        return top != "AXSheet" && !["AXDialog", "AXSystemDialog"].contains(topKind ?? "")
    }
}

struct FinderWants: Equatable { var cut = false, rename = false }

/// `place` 要问访达，慢，所以先看键对不对再问。
func finderDoes(letter: Character?, f2: Bool, command: Bool, others: Bool, wants: FinderWants, holding: Bool, place: () -> FinderPlace) -> FinderDoes {
    if others { return .nothing }
    if f2 { return wants.rename && !command && place().choosing ? .rename : .nothing }
    guard command, wants.cut else { return .nothing }
    switch letter {
    case "x": return place().choosing ? .cut : .nothing
    case "v": return holding && place().choosing ? .paste : .nothing
    case "c": return .forget
    default: return .nothing
    }
}

/// 剪下的还算不算数。剪贴板每变一次，系统的编号就加，所以别处又复制了东西就能看出来。
struct FinderCut {
    private var before: (count: Int, at: Double)?
    private var count: Int?
    /// 等访达把文件放上剪贴板。
    var waiting: Bool { before != nil }
    mutating func start(_ now: Int, at: Double) { (before, count) = ((now, at), nil) }
    /// 放上去了返回 `true`。没选中文件时访达什么也不放，等一会儿就算了。
    mutating func look(_ now: Int, files: Bool, at: Double) -> Bool {
        guard let old = before else { return false }
        if now != old.count {
            before = nil
            count = files ? now : nil
            return files
        }
        if at - old.at > 1.5 { before = nil }
        return false
    }
    func holds(_ now: Int) -> Bool { count == now }
    mutating func clear() { (before, count) = (nil, nil) }
}
