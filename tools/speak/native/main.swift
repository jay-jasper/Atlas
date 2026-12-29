// 念文字：排队、调速、一句一句跳。用系统自带的声音，不联网。
import AVFoundation
import NaturalLanguage

/// 切成一句一句。从 PDF 里复制的，一行没说完就换行，先接起来。
func sentences(_ text: String) -> [String] {
    let whole = text.replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "https?://[^\\s，。、）)]+", with: say("链接", "link"), options: .regularExpression)
        .replacingOccurrences(of: "(?<=\\p{Han}|，|、)\\n(?=\\p{Han})", with: "", options: .regularExpression)
        .replacingOccurrences(of: "(?<=[a-z,])\\n(?=[a-z])", with: " ", options: .regularExpression)
    let cutter = NLTokenizer(unit: .sentence)
    cutter.string = whole
    return cutter.tokens(for: whole.startIndex..<whole.endIndex).map { whole[$0].trimmingCharacters(in: .whitespacesAndNewlines) }.filter { $0.contains { $0.isLetter || $0.isNumber } }
}
/// 整篇是什么语言。
func language(_ text: String) -> String {
    let look = NLLanguageRecognizer()
    look.processString(String(text.prefix(2000)))
    return look.dominantLanguage?.rawValue ?? (chinese ? "zh-Hans" : "en")
}
/// 这一句用什么语言念：中文文章里夹着的整句英文，换英文的声音。
func tongue(_ sentence: String, _ main: String) -> String {
    guard main.hasPrefix("zh") || main == "ja" || main == "ko" else { return main }
    return sentence.range(of: "[\\p{Han}\\p{Hiragana}\\p{Katakana}\\p{Hangul}]", options: .regularExpression) == nil && sentence.split(separator: " ").count > 2 ? "en" : main
}
private var voices: [String: AVSpeechSynthesisVoice] = [:]
/// 这种语言里最好的声音：用户下载过高级的就用高级的，否则用系统默认的。
func voice(_ language: String) -> AVSpeechSynthesisVoice? {
    if let known = voices[language] { return known }
    let code = ["zh-Hans": "zh-CN", "zh-Hant": "zh-TW", "en": Locale.preferredLanguages.first { $0.hasPrefix("en-") } ?? "en-US"][language] ?? language
    let usual = AVSpeechSynthesisVoice(language: code)
    let better = AVSpeechSynthesisVoice.speechVoices().filter { $0.quality != .default && $0.language == (usual?.language ?? code) }.max { $0.quality.rawValue < $1.quality.rawValue }
    voices[language] = better ?? usual
    return better ?? usual
}

struct Piece {
    let id: Int, title: String, language: String, lines: [String]
}
final class Reader: NSObject, AVSpeechSynthesizerDelegate {
    private let mouth = AVSpeechSynthesizer()
    private var queue: [Piece] = []
    private var (at, count, paused) = (0, 0, false)
    /// 正在念的这一句。跳走以后，旧的那句说"完了"就不理。
    private var now: AVSpeechUtterance?
    var speed = 1.0
    override init() { super.init(); mouth.delegate = self }

    func add(_ text: String, first: Bool) {
        let lines = sentences(text)
        guard !lines.isEmpty else { return tell(["problem": say("没有能念的文字", "Nothing to read")]) }
        count += 1
        let piece = Piece(id: count, title: String(lines[0].prefix(60)), language: language(text), lines: lines)
        if first {
            // 马上念：换掉正在念的，后面排着的还在
            if !queue.isEmpty { queue.removeFirst() }
            queue.insert(piece, at: 0)
            (at, paused) = (0, false)
            return speak()
        }
        queue.append(piece)
        tell(["added": queue.count - 1])
        if queue.count == 1 { (at, paused) = (0, false); speak() } else { report() }
    }
    private func hush() {
        now = nil
        mouth.stopSpeaking(at: .immediate)
    }
    private func speak() {
        hush()
        guard let piece = queue.first else { return report() }
        if !paused {
            let line = AVSpeechUtterance(string: piece.lines[at])
            line.voice = voice(tongue(piece.lines[at], piece.language))
            // 量过：0.5 是正常语速，往上每加 0.1 快 0.56 倍
            line.rate = Float(speed >= 1 ? 0.5 + (speed - 1) / 5.6 : 0.4)
            now = line
            mouth.speak(line)
        }
        report()
    }
    func speechSynthesizer(_: AVSpeechSynthesizer, didFinish line: AVSpeechUtterance) {
        DispatchQueue.main.async { [self] in if line === now { skip(1) } }
    }
    func skip(_ step: Int) {
        guard let piece = queue.first else { return }
        at = max(0, at + step)
        if at >= piece.lines.count { return next() }
        speak()
    }
    func jump(_ to: Int) {
        guard let piece = queue.first, piece.lines.indices.contains(to) else { return }
        (at, paused) = (to, false)
        speak()
    }
    func next() {
        if !queue.isEmpty { queue.removeFirst() }
        at = 0
        speak()
    }
    func toggle() {
        guard !queue.isEmpty else { return report() }
        paused.toggle()
        // 接着念时从这一句的开头，听得明白
        if paused { hush(); report() } else { speak() }
    }
    func remove(_ id: Int) {
        if queue.first?.id == id { return next() }
        queue.removeAll { $0.id == id }
        report()
    }
    func stop() {
        (queue, at, paused) = ([], 0, false)
        hush()
        report()
    }
    func change(_ next: Double) {
        guard next != speed else { return }
        speed = next
        if !queue.isEmpty, !paused { speak() }
    }
    func report() {
        guard let piece = queue.first else { return tell(["queue": [] as [Any]]) }
        let near = max(0, at - 4)..<min(piece.lines.count, at + 9)
        tell(["queue": queue.map { ["id": $0.id, "title": $0.title, "count": $0.lines.count] as [String: Any] }, "at": at, "paused": paused, "near": near.map { ["n": $0, "text": piece.lines[$0]] as [String: Any] }])
    }
}

// 自检：不出声，只看怎么切、用什么声音
if CommandLine.arguments.dropFirst().first == "check" {
    let mixed = "今天很好。\nThis is a whole English sentence. 看 https://example.com/a?b=1 就行\n……"
    tell(["cut": sentences(mixed), "joined": sentences("一行没说\n完就换行了。the end of\nthe line."), "main": language(mixed), "tongues": sentences(mixed).map { tongue($0, "zh-Hans") }, "voices": ["zh-Hans", "en"].map { voice($0)?.language ?? "-" }])
    exit(0)
}
let reader = Reader()
listen({ d in
    if let speed = d["speed"] as? Double { reader.change(speed) }
    if let text = d["read"] as? String { reader.add(text, first: true) }
    if let text = d["add"] as? String { reader.add(text, first: false) }
    if d["toggle"] != nil { reader.toggle() }
    if let step = d["skip"] as? Int { reader.skip(step) }
    if let to = d["jump"] as? Int { reader.jump(to) }
    if d["next"] != nil { reader.next() }
    if let id = d["remove"] as? Int { reader.remove(id) }
    if d["stop"] != nil { reader.stop() }
})
stay()
