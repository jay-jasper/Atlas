// 按住 ⌥ 或 ⌘ 时打的字：是在找窗口，还是 W、M、H、Q 要做的事。只判断，不碰系统。
import Carbon

/// 这个键在用户键盘上是哪个字。不看修饰键：⌥ 加字母出来的是特殊字符。
func character(_ key: Int64) -> Character? {
    guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
          let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    var (dead, length, out) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
    let done = data.withUnsafeBytes { UCKeyTranslate($0.bindMemory(to: UCKeyboardLayout.self).baseAddress!, UInt16(key), UInt16(kUCKeyActionDown), 0, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &length, &out) }
    guard done == noErr, length > 0, let one = String(utf16CodeUnits: out, count: length).lowercased().first, one.isLetter || one.isNumber || "/-._".contains(one) else { return nil }
    return one
}

struct Typing {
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
        if let (letter, at) = held, now.timeIntervalSince(at) < Typing.pause {
            // 连打 QQ，有叫这个的窗口就是在找它，没有才是退出
            if letter != one || matches(String([letter, one])) {
                (text, held, asked) = (String([letter, one]), nil, nil)
                return .filter
            }
            held = one == "q" ? nil : (one, now)
            return Typing.job(one)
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
        return Typing.job(one)
    }
    /// 换了一张，问过的退出就不算了。
    mutating func moved() { (held, asked) = (nil, nil) }
    mutating func erase() { if text.isEmpty { finding = false } else { text.removeLast() } }
    mutating func clear() { self = Typing() }

    private static func job(_ one: Character) -> Step { one == "w" ? .close : one == "m" ? .minimize : one == "h" ? .hide : .quit }
}

/// 对不上的说明写出来，全对是空的。
func checkTyping() -> [String] {
    var wrong: [String] = []
    func expect(_ name: String, _ ok: Bool) { if !ok { wrong.append(name) } }
    let start = Date(timeIntervalSince1970: 0)
    /// 每个字隔多久按下，最后是什么结果、打了什么。
    func run(_ keys: [(Character, Double)], names: [String] = []) -> (steps: [Typing.Step], text: String, pending: Bool) {
        var (typing, at, steps) = (Typing(), start, [Typing.Step]())
        for (key, wait) in keys {
            at += wait
            steps.append(typing.type(key, now: at) { text in names.contains { searchable($0).contains(text) } })
        }
        return (steps, typing.text, typing.pending)
    }
    expect("打字就过滤", run([("b", 0), ("w", 0.1), ("l", 0.1)]).text == "bwl")
    expect("单按 W 先等着", run([("w", 0)]).steps == [.wait] && run([("w", 0)]).pending)
    expect("W 后面马上有字是在找", run([("w", 0), ("x", 0.2)]).text == "wx")
    expect("连关两个", run([("w", 0), ("w", 0.2)]).steps == [.wait, .close])
    expect("Q 按两下才退", run([("q", 0), ("q", 1)]).steps == [.ask, .quit])
    expect("很快按两下也退", run([("q", 0), ("q", 0.2)]).steps == [.ask, .quit])
    expect("有 QQ 时是在找它", run([("q", 0), ("q", 0.2)], names: ["QQ"]).text == "qq")
    expect("隔太久要重新问", run([("q", 0), ("q", 5)]).steps == [.ask, .ask])
    expect("斜杠以后 W 只是字", run([("/", 0), ("w", 1), ("m", 1)]).text == "wm")
    var one = Typing()
    _ = one.type("w", now: start) { _ in false }
    expect("等够了就关", one.settle() == .close && one.settle() == nil)
    _ = one.type("q", now: start) { _ in false }
    one.moved()
    expect("换一张以后重新问", one.type("q", now: start + 1) { _ in false } == .ask)
    for (name, find) in [("备忘录", "beiwang"), ("备忘录", "bwl"), ("备忘录", "忘"), ("Pages 文稿", "wengao"), ("Pages 文稿", "pwg"), ("微信", "wx"), ("Safari", "faR".lowercased())] {
        expect("\(name) 用 \(find) 找得到", searchable(name).contains(find))
    }
    expect("不相干的找不到", !searchable("备忘录").contains("wx"))
    expect("键位认得出字母", character(0) != nil && character(53) == nil)
    return wrong
}
