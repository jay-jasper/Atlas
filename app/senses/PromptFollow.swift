// 跟读的脑子：稿子切成词，听到的往当前位置附近对。不碰麦克风，自检用编的话跑一遍。
import Foundation
import NaturalLanguage

/// 要念出来的一个词：中文、日文、韩文一个字算一个，别的按空格分，数字一位一个。
struct PromptToken {
    let key: String
    /// 在原文里的位置，UTF-16。
    let range: NSRange
    /// 对上它有多可信：长词比“的”“a”可信。
    let weight: Double
    /// 不快不慢念它要几秒：中文一分钟 240 字，英文 140 词。
    let seconds: Double
    /// 汉字的拼音，同音字也算对上。
    let sound: String
}

private var sounds: [Character: String] = [:]
private func pinyin(_ one: Character) -> String {
    if let known = sounds[one] { return known }
    let latin = NSMutableString(string: String(one))
    CFStringTransform(latin, nil, kCFStringTransformMandarinLatin, false)
    CFStringTransform(latin, nil, kCFStringTransformStripCombiningMarks, false)
    let made = latin as String == String(one) ? "" : latin as String
    sounds[one] = made
    return made
}
private let digits: [Character: Int] = ["〇": 0, "零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9]
private let units: [Character: Int] = ["十": 10, "百": 100, "千": 1000, "万": 10000, "亿": 100_000_000]
private let small: [String: Int] = ["zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19]
private let tens: [String: Int] = ["twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90]
/// “二〇二六”照着念，“两千零二十六”算出来，都是 2026。
private func number(_ run: [Character]) -> String {
    guard run.contains(where: { units[$0] != nil }) else { return run.map { String(digits[$0]!) }.joined() }
    var (total, part, one, any) = (0, 0, 0, false)
    for c in run {
        if let d = digits[c] { (one, any) = (d, true); continue }
        let unit = units[c]!
        if unit >= 10000 {
            total = (total + part + one == 0 ? 1 : total + part + one) &* unit
            (part, one, any) = (0, 0, false)
        } else {
            part += (any ? one : 1) * unit
            (one, any) = (0, false)
        }
    }
    return String(max(0, total &+ part &+ one))
}
/// 词和词之间有空格的文字。
private func spaced(_ c: Character) -> Bool {
    guard c.isLetter, let v = c.unicodeScalars.first?.value else { return false }
    return v < 0x0E00 || (0x1E00 ... 0x2000).contains(v) || (0xFF21 ... 0xFF5A).contains(v)
}
func isHan(_ c: Character) -> Bool { c.unicodeScalars.first?.properties.isIdeographic ?? false }

func tokenise(_ text: String) -> [PromptToken] {
    var all: [(c: Character, at: Int, size: Int)] = []
    var place = 0
    for c in text { let size = c.utf16.count; all.append((c, place, size)); place += size }
    var out: [PromptToken] = []
    var i = 0
    func span(_ from: Int, _ to: Int) -> NSRange { NSRange(location: all[from].at, length: all[to - 1].at + all[to - 1].size - all[from].at) }
    func numeral(_ c: Character) -> Bool { digits[c] != nil || units[c] != nil }
    func arabic(_ c: Character) -> Bool { c.isWholeNumber && !numeral(c) && c.wholeNumberValue.map { $0 < 10 } == true }
    /// 长数字一位一个，加起来最多当三个字信。
    func add(_ value: String, _ range: NSRange) { for d in value { out.append(PromptToken(key: String(d), range: range, weight: min(1, 3 / Double(value.count)), seconds: 0.25, sound: "")) } }
    func word(_ from: Int) -> (key: String, end: Int) {
        var (key, end) = ("", from)
        while end < all.count {
            let c = all[end].c
            if spaced(c) { key.append(c) } else if !("'’".contains(c) && end + 1 < all.count && spaced(all[end + 1].c)) { break }
            end += 1
        }
        return (key.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil).lowercased(), end)
    }
    while i < all.count {
        let (c, from) = (all[i].c, i)
        if c == "百", i + 3 < all.count, all[i + 1].c == "分", all[i + 2].c == "之", numeral(all[i + 3].c) || arabic(all[i + 3].c) { i += 3; continue } // “百分之二十”就是 20%
        if arabic(c) {
            var value = ""
            while i < all.count {
                if arabic(all[i].c) { value += String(all[i].c.wholeNumberValue!) } else if !(all[i].c == "," && i + 1 < all.count && arabic(all[i + 1].c)) { break }
                i += 1
            }
            if i < all.count, let unit = units[all[i].c], unit >= 100, let n = Int(value), n < 1_000_000 { value = String(n * unit); i += 1 } // 3万
            add(value, span(from, i))
        } else if numeral(c) {
            while i < all.count, numeral(all[i].c) { i += 1 }
            add(number(all[from ..< min(i, from + 24)].map(\.c)), span(from, i))
        } else if spaced(c) {
            var (key, end) = word(i)
            i = max(end, i + 1)
            if var n = small[key] ?? tens[key] {
                if tens[key] != nil {
                    var next = i
                    while next < all.count, " -".contains(all[next].c) { next += 1 }
                    let more = next < all.count ? word(next) : ("", next)
                    if let one = small[more.0], (1 ... 9).contains(one) { n += one; (key, end) = (more.0, more.1); i = end }
                }
                add(String(n), span(from, i))
            } else { out.append(PromptToken(key: key, range: span(from, i), weight: key.count >= 4 ? 1.5 : key.count > 1 ? 0.8 : 0.4, seconds: 60 / 140, sound: "")) }
        } else {
            i += 1
            if c.isLetter { out.append(PromptToken(key: String(c), range: span(from, i), weight: 1, seconds: 0.25, sound: isHan(c) ? pinyin(c) : "")) }
        }
    }
    return out
}

/// 一份稿子。方括号里的是给自己看的，不念；写“停”的，匀速走到那里等一会儿。
struct PromptScript {
    static let rest = 2.0
    let text: String
    let tokens: [PromptToken]
    let marks: [NSRange]
    /// 念第几个词以前停几秒。
    let pauses: [Int: Double]
    /// 从第几个词念到最后还要几秒，语速按 1 算。
    let left: [Double]
    init(_ text: String) {
        self.text = text
        let all = text as NSString
        let find = try! NSRegularExpression(pattern: "[\\[【][^\\[\\]【】\\n]*[\\]】]")
        marks = find.matches(in: text, range: NSRange(location: 0, length: all.length)).map(\.range)
        let plain = NSMutableString(string: text)
        for mark in marks { plain.replaceCharacters(in: mark, with: String(repeating: " ", count: mark.length)) }
        let tokens = tokenise(plain as String)
        var pauses: [Int: Double] = [:]
        for mark in marks where ["停", "停顿", "pause"].contains(all.substring(with: NSRange(location: mark.location + 1, length: mark.length - 2)).trimmingCharacters(in: .whitespaces).lowercased()) {
            pauses[tokens.firstIndex { $0.range.location > mark.location } ?? tokens.count, default: 0] += PromptScript.rest
        }
        var left = [Double](repeating: 0, count: tokens.count + 1)
        for n in tokens.indices.reversed() { left[n] = left[n + 1] + tokens[n].seconds + (pauses[n + 1] ?? 0) }
        (self.tokens, self.pauses, self.left) = (tokens, pauses, left)
    }
    /// 第几个词从哪个字开始；念完了就是末尾。
    func offset(_ token: Int) -> Int { token < tokens.count ? tokens[max(0, token)].range.location : (text as NSString).length }
    /// 从这个字往后的第一个词。
    func token(from offset: Int) -> Int { tokens.firstIndex { NSMaxRange($0.range) > offset } ?? tokens.count }
    /// 匀速往前走。`hold` 是还要停几秒。
    func advance(_ at: Double, _ seconds: Double, pace: Double, hold: inout Double) -> Double {
        var (at, rest) = (at, seconds)
        while rest > 0, Int(at) < tokens.count {
            if hold > 0 { let used = min(hold, rest); hold -= used; rest -= used; continue }
            let n = Int(at), need = (Double(n + 1) - at) * tokens[n].seconds / pace
            if need > rest { return at + rest * pace / tokens[n].seconds }
            rest -= need
            at = Double(n + 1)
            hold += pauses[n + 1] ?? 0
        }
        return at
    }
    /// 稿子里的专有名词，识别时往上靠。
    var hints: [String] {
        var seen = Set<String>()
        return tokens.filter { $0.key.count >= 4 && seen.insert($0.key).inserted }.prefix(100).map { (text as NSString).substring(with: $0.range) }
    }
}

/// 两个外文词差几个字母。
private func apart(_ a: [Character], _ b: [Character]) -> Int {
    var row = Array(0 ... b.count)
    for i in a.indices {
        var before = row[0]
        row[0] = i + 1
        for j in b.indices { (before, row[j + 1]) = (row[j + 1], a[i] == b[j] ? before : min(before, row[j], row[j + 1]) + 1) }
    }
    return row[b.count]
}
/// 听到的和稿子上的有多像，0 是不像。
private func like(_ heard: PromptToken, _ key: String, _ sound: String) -> Double {
    if heard.key == key { return 1 }
    if !sound.isEmpty { return heard.sound == sound ? 0.85 : 0 }
    guard heard.key.count >= 4, key.count >= 4, heard.sound.isEmpty else { return 0 }
    if heard.key.hasPrefix(key) || key.hasPrefix(heard.key) { return 0.8 }
    return apart(Array(heard.key), Array(key)) <= max(heard.key.count, key.count) / 4 ? 0.7 : 0
}

/// 念到第几个词了。小步直接跟，大步要连着三次都指向同一处，对上得特别多的两次。
struct PromptFollower {
    let script: PromptScript
    /// 已经念过几个词。
    private(set) var at = 0
    /// 只看最近听到的这么多。
    private static let memory = 12
    /// 往前这么多以内算小步。
    private static let near = 14
    private var kept: [PromptToken] = []
    /// 这半句里前几个词是跳走以前说的，不算。
    private var cut = 0
    private var last: [String] = []
    private var halfway = 0
    private var pending: (end: Int, times: Int)?
    /// 稿子里不重样的词，和每个位置是哪一个。
    private let ids: [Int], words: [PromptToken]
    private var known: [String: [Double]] = [:]

    init(_ script: PromptScript, at: Int = 0) {
        self.script = script
        var (book, words): ([String: Int], [PromptToken]) = ([:], [])
        ids = script.tokens.map { one in
            if let id = book[one.key] { return id }
            book[one.key] = words.count
            words.append(one)
            return words.count - 1
        }
        self.words = words
        self.at = min(max(0, at), script.tokens.count)
    }
    /// 用户自己挪了地方，以前听到的都不算了。
    mutating func jump(_ to: Int) {
        at = min(max(0, to), script.tokens.count)
        (kept, cut, pending, last) = ([], halfway, nil, [])
    }

    private struct Cell { var score = 0.0, fresh = 0.0 }
    private struct Found { var (end, value, score, fresh) = (0, -Double.infinity, 0.0, 0.0); var stale = 0 }
    /// 听到了一截：`sure` 是定下来的一句，不然是还会变的半句，每次都从这一句的头给起。
    mutating func hear(_ text: String, sure: Bool) {
        let now = tokenise(text)
        if now.count < cut { cut = 0 } // 识别自己重新开头了
        let part = kept + now.dropFirst(cut)
        let tail = Array(part.suffix(PromptFollower.memory))
        if sure { (kept, cut, halfway) = (tail, 0, 0) } else { halfway = now.count }
        let keys = tail.map(\.key)
        guard !tail.isEmpty, keys != last else { return }
        last = keys
        let (step, leap) = match(tail)
        // 大步：几个字不够，离得越远要对上越多，还得比原地强得多
        if let leap, leap.stale <= 2, leap.value > (step?.value ?? 0) + 1.5 {
            let far = leap.end - at
            if leap.score >= (abs(far) <= 60 ? 4 : far > 0 ? 7 : 8) {
                let same = pending.map { (-1 ... 6).contains(leap.end - $0.end) } ?? false
                pending = (leap.end, same ? pending!.times + 1 : 1)
                if pending!.times >= (leap.score >= 7 ? 2 : 3) { (at, pending) = (leap.end, nil) }
                return
            }
        }
        pending = nil
        // 小步：跨过去的字越多，要新对上的越多，免得一个“的”字就带跑
        if let step, step.end > at, step.fresh >= max(0.8, Double(step.end - at) * 0.4) { at = step.end }
    }
    /// 听到的最后一截落在稿子哪里：附近最像的，和别处最像的。允许漏字、错字、多出来的字。
    private mutating func match(_ tail: [PromptToken]) -> (Found?, Found?) {
        let n = ids.count
        var (step, leap) = (Found(), Found())
        var before = [Cell](repeating: Cell(), count: n + 1)
        var waits = tail.map(\.weight).reduce(0, +)
        for (i, one) in tail.enumerated() {
            waits -= one.weight
            if known[one.key] == nil { known[one.key] = words.map { like(one, $0.key, $0.sound) } }
            let alike = known[one.key]!
            var row = [Cell](repeating: Cell(), count: n + 1)
            for j in 0 ..< n {
                let fit = alike[ids[j]]
                var best = before[j]
                if fit > 0 {
                    let gain = fit * min(one.weight, words[ids[j]].weight)
                    best.score += gain
                    if j >= at { best.fresh += gain }
                } else { best.score -= 0.8 }
                if before[j + 1].score - 0.5 > best.score { best = before[j + 1]; best.score -= 0.5 }
                if row[j].score - 0.45 > best.score { best = row[j]; best.score -= 0.45 }
                if best.score <= 0 { best = Cell() }
                row[j + 1] = best
                guard fit > 0, best.score > 0 else { continue }
                let far = j + 1 - at
                let value = best.score - waits - (far >= 0 ? min(2, Double(far) * 0.01) : min(2.5, 0.3 - Double(far) * 0.012))
                let found = Found(end: j + 1, value: value, score: best.score, fresh: best.fresh, stale: tail.count - 1 - i)
                if (0 ... PromptFollower.near).contains(far) { if value > step.value { step = found } } else if value > leap.value { leap = found }
            }
            before = row
        }
        return (step.score > 0 ? step : nil, leap.score > 0 ? leap : nil)
    }
}

/// 有没有人在说话。安静时有多响自己学，停下来超过半秒多才算停。
struct PromptVoice {
    private var (floor, quiet) = (-50.0, 9.0)
    var speaking: Bool { quiet < 0.6 }
    mutating func hear(_ db: Double, _ seconds: Double) {
        let db = max(-90, db)
        floor += db < floor ? (db - floor) * 0.3 : min(db - floor, 0.5 * seconds)
        quiet = db > max(floor + 10, -52) ? 0 : quiet + seconds
    }
}

/// 没选语言时看稿子是哪种。
func spoken(_ text: String) -> String {
    var (han, kana, hangul, words) = (0, 0, 0, 0)
    for one in PromptScript(text).tokens {
        guard let c = one.key.first, let v = c.unicodeScalars.first?.value else { continue }
        if (0x3040 ... 0x30FF).contains(v) { kana += 1 } else if (0xAC00 ... 0xD7AF).contains(v) { hangul += 1 } else if isHan(c) { han += 1 } else if c.isLetter { words += 1 }
    }
    if kana * 10 > han { return "ja-JP" }
    if hangul > han, hangul > words { return "ko-KR" }
    if han * 3 >= words, han > 0 { return "zh-CN" }
    let guess = NLLanguageRecognizer()
    guess.processString(String(text.prefix(2000)))
    return ["fr": "fr-FR", "de": "de-DE", "es": "es-ES", "it": "it-IT", "pt": "pt-BR"][guess.dominantLanguage?.rawValue ?? ""] ?? "en-US"
}
