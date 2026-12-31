// 念文字：切成一句一句，按每句的语言换声音。都是系统自带的声音，不联网。
import AVFoundation
import NaturalLanguage

/// 切成一句一句。从 PDF 里复制的，一行没说完就换行，先接起来；网址念成“链接”。
func sentences(_ text: String, link: String) -> [String] {
    let whole = text.replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "https?://[^\\s，。、）)]+", with: link, options: .regularExpression)
        .replacingOccurrences(of: "(?<=\\p{Han}|，|、)\\n(?=\\p{Han})", with: "", options: .regularExpression)
        .replacingOccurrences(of: "(?<=[a-z,])\\n(?=[a-z])", with: " ", options: .regularExpression)
    let cutter = NLTokenizer(unit: .sentence)
    cutter.string = whole
    return cutter.tokens(for: whole.startIndex..<whole.endIndex).map { whole[$0].trimmingCharacters(in: .whitespacesAndNewlines) }.filter { $0.contains { $0.isLetter || $0.isNumber } }
}
/// 这一句用什么语言念：中文文章里夹着的整句英文，换英文的声音；英文文章里夹着的中文也换。
func tongue(_ sentence: String, _ main: String) -> String {
    let has = { (letters: String) in sentence.range(of: "[\(letters)]", options: .regularExpression) != nil }
    let (kana, hangul) = (has("\\u3041-\\u30FA"), has("\\uAC00-\\uD7AF"))
    let eastern = kana || hangul || has("\\u4E00-\\u9FFF")
    // 一句话太短，系统认语言会认错，看是哪种字（写范围，`\p{Hangul}` 连句号也算）
    guard main.hasPrefix("zh") || main == "ja" || main == "ko" else { return kana ? "ja" : hangul ? "ko" : eastern ? "zh-Hans" : main }
    return !eastern && sentence.split(separator: " ").count > 2 ? "en" : main
}
func spokenLines(_ text: String, chinese: Bool) -> [[String: String]] {
    let main = languageOf(text) ?? (chinese ? "zh-Hans" : "en")
    return sentences(text, link: chinese ? "链接" : "link").map { ["text": $0, "language": tongue($0, main)] }
}

/// 一个工具一张嘴：又叫它念，前一段就停。只在主线程上用。
private final class Mouth: NSObject, AVSpeechSynthesizerDelegate {
    static var all: [String: Mouth] = [:]
    private let voicebox = AVSpeechSynthesizer()
    private var job: Job?
    private var (lines, at, rate): ([[String: String]], Int, Float) = ([], 0, 0.5)
    /// 正在念的这一句。停掉以后，旧的那句说“完了”就不理。
    private var now: AVSpeechUtterance?
    override init() { super.init(); voicebox.delegate = self }
    func start(_ job: Job, _ lines: [[String: String]]) {
        self.job?.fail("failed:stopped")
        (self.job, self.lines, at) = (job, lines, min(max(job.data["from"] as? Int ?? 0, 0), lines.count))
        let speed = min(max(job.data["speed"] as? Double ?? 1, 0.5), 3)
        // 量过：0.5 是正常语速，往上每加 0.1 快 0.56 倍
        rate = Float(speed >= 1 ? 0.5 + (speed - 1) / 5.6 : 0.5 - (1 - speed))
        job.onStop = { [weak self] in self?.hush() }
        next()
    }
    private func hush() {
        (now, job) = (nil, nil)
        voicebox.stopSpeaking(at: .immediate)
    }
    private func next() {
        guard let job else { return }
        guard at < lines.count else { return job.finish(true) }
        job.say(["at": at])
        let line = AVSpeechUtterance(string: lines[at]["text"] ?? "")
        line.voice = (job.data["voice"] as? String).flatMap(AVSpeechSynthesisVoice.init(identifier:)) ?? voice(lines[at]["language"] ?? "en")
        line.rate = rate
        now = line
        voicebox.speak(line)
    }
    func speechSynthesizer(_: AVSpeechSynthesizer, didFinish line: AVSpeechUtterance) {
        DispatchQueue.main.async { [self] in if line === now { at += 1; next() } }
    }
}
/// `lines` 是切好的几句，从第 `from` 句念起；念到哪句说一声。
func speak(_ job: Job) throws {
    guard let lines = job.data["lines"] as? [[String: String]], !lines.isEmpty else { throw Trouble("failed:lines") }
    let mouth = Mouth.all[job.tool] ?? Mouth()
    Mouth.all[job.tool] = mouth
    mouth.start(job, lines)
}
