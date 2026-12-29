import AVFoundation
import CoreServices
import Foundation

/// 查系统词典。查不到是空的。
func define(_ word: String) -> String? {
    let text = word as CFString
    return DCSCopyTextDefinition(nil, text, CFRange(location: 0, length: CFStringGetLength(text)))?.takeRetainedValue() as String?
}
func look(_ word: String) -> Any {
    let word = word.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !word.isEmpty else { return NSNull() }
    if let found = define(word) { return found }
    // 系统词典刚醒来时，头一次会说什么都没有。拿一定有的词试，它也没有就等一下
    for _ in 0..<5 where define("a") == nil { usleep(100_000) }
    return define(word) ?? NSNull()
}
/// 念完就退出。Atlas 那边关了，`listen` 会退出，也就不念了。
final class Mouth: NSObject, AVSpeechSynthesizerDelegate {
    private let mouth = AVSpeechSynthesizer()
    override init() { super.init(); mouth.delegate = self }
    func say(_ text: String, _ language: String) {
        let one = AVSpeechUtterance(string: text)
        one.voice = voice(language)
        mouth.speak(one)
    }
    func speechSynthesizer(_: AVSpeechSynthesizer, didFinish _: AVSpeechUtterance) { exit(0) }
}
if CommandLine.arguments.dropFirst().first == "say" {
    let mouth = Mouth()
    listen { mouth.say($0["text"] as? String ?? "", $0["language"] as? String ?? "en") }
    dispatchMain()
}
once(["look": { look($0.first ?? "") }])
