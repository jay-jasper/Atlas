// 输入法：有哪些、现在是哪个、换。
import Carbon

struct Source {
    let ref: TISInputSource
    func text(_ key: CFString) -> String? {
        TISGetInputSourceProperty(ref, key).map { Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String }
    }
    var id: String { text(kTISPropertyInputSourceID) ?? "" }
    var name: String { text(kTISPropertyLocalizedName) ?? id }
    var language: String {
        let all = TISGetInputSourceProperty(ref, kTISPropertyInputSourceLanguages).map { Unmanaged<CFArray>.fromOpaque($0).takeUnretainedValue() as? [String] ?? [] }
        return all?.first ?? ""
    }
    /// 提示里写的短名字。
    var short: String {
        switch language.prefix(2) {
        case "zh": "中"
        case "ja": "あ"
        case "ko": "한"
        default: language.isEmpty ? name : language.prefix(2).uppercased()
        }
    }
    static var now: Source { Source(ref: TISCopyCurrentKeyboardInputSource().takeRetainedValue()) }
    /// 能选的，不含表情、手写那些。
    static var all: [Source] {
        let want = [kTISPropertyInputSourceCategory: kTISCategoryKeyboardInputSource as Any, kTISPropertyInputSourceIsSelectCapable: true] as CFDictionary
        return (TISCreateInputSourceList(want, false)?.takeRetainedValue() as? [TISInputSource] ?? []).map(Source.init)
    }
}
