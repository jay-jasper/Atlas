// 挑一个念这种语言的声音。
import AVFoundation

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
