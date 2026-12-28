import CoreServices
import Foundation

/// 查系统词典。查不到是空的。
func look(_ word: String) -> Any {
    let text = word.trimmingCharacters(in: .whitespacesAndNewlines) as CFString
    let range = CFRange(location: 0, length: CFStringGetLength(text))
    guard range.length > 0, let found = DCSCopyTextDefinition(nil, text, range) else { return NSNull() }
    return found.takeRetainedValue() as String
}
once(["look": { look($0.first ?? "") }])
