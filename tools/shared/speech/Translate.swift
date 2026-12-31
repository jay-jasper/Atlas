// 认是哪种语言。翻译在 `app/senses/Translating.swift`。
import NaturalLanguage

/// 这段话是什么语言。认不出来是空的。
func languageOf(_ text: String) -> String? {
    let guess = NLLanguageRecognizer()
    guess.processString(String(text.prefix(2000)))
    guard let found = guess.dominantLanguage, found != .undetermined else { return nil }
    return found.rawValue
}
