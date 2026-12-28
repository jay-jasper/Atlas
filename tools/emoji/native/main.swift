// 表情的名字、关键词和顺序都读系统自带的，跟着系统更新，也不用自己带字库。
import Foundation

let core = "/System/Library/PrivateFrameworks/CoreEmoji.framework"
func plist(_ path: String) -> Any? {
    guard let data = FileManager.default.contents(atPath: "\(core)/Resources/\(path)") else { return nil }
    return try? PropertyListSerialization.propertyList(from: data, format: nil)
}
func symbol<T>(_ library: UnsafeMutableRawPointer?, _ name: String, _: T.Type) -> T? { dlsym(library, name).map { unsafeBitCast($0, to: T.self) } }

/// 系统表情面板里的分类和顺序。
func groups() -> [(name: String, all: [String], tones: Set<String>)] {
    _ = dlopen("/System/Library/PrivateFrameworks/EmojiFoundation.framework/EmojiFoundation", RTLD_LAZY)
    guard let Category = NSClassFromString("EMFEmojiCategory") as? NSObject.Type, let Locale = NSClassFromString("EMFEmojiLocaleData") as? NSObject.Type,
          let data = Locale.perform(NSSelectorFromString("emojiLocaleDataWithLocaleIdentifier:"), with: chinese ? "zh_CN" : "en")?.takeUnretainedValue() else { return [] }
    guard Category.responds(to: NSSelectorFromString("categoryIdentifierList")), Category.responds(to: NSSelectorFromString("categoryWithIdentifier:")),
          let names = Category.perform(NSSelectorFromString("categoryIdentifierList"))?.takeUnretainedValue() as? [String] else { return [] }
    return names.filter { !$0.hasSuffix("Recents") }.compactMap { name in
        guard let category = Category.perform(NSSelectorFromString("categoryWithIdentifier:"), with: name)?.takeUnretainedValue() as? NSObject,
              let tokens = category.perform(NSSelectorFromString("emojiTokensForLocaleData:"), with: data)?.takeUnretainedValue() as? [NSObject] else { return nil }
        let title = category.perform(NSSelectorFromString("localizedName"))?.takeUnretainedValue() as? String ?? name
        let all = tokens.compactMap { $0.value(forKey: "string") as? String }
        let tones = tokens.filter { ($0.value(forKey: "supportsSkinToneVariants") as? Bool) == true }.compactMap { $0.value(forKey: "string") as? String }
        return (title, all, Set(tones))
    }
}
/// 每个表情的关键词。关键词表里用的是编号，要系统帮着对上。
func words(_ language: String, _ all: [String]) -> [String: [String]] {
    let library = dlopen("\(core)/CoreEmoji", RTLD_LAZY)
    guard let index = plist("\(language).lproj/document_index.plist") as? [String: [String: Any]],
          let makeData = symbol(library, "CEMCreateEmojiLocaleData", (@convention(c) (CFString) -> Unmanaged<CFTypeRef>?).self),
          let make = symbol(library, "CEMEmojiTokenCreateWithString", (@convention(c) (CFString, CFTypeRef) -> Unmanaged<CFTypeRef>?).self),
          let number = symbol(library, "CEMEmojiTokenGetIndex", (@convention(c) (CFTypeRef) -> Int32).self),
          let data = makeData(language as CFString)?.takeRetainedValue() else { return [:] }
    var found: [String: [String]] = [:]
    for one in all {
        guard let token = make(one as CFString, data)?.takeRetainedValue(), let terms = index["\(number(token))"] else { continue }
        found[one] = Array(terms.keys)
    }
    return found
}

once(["all": { _ in
    let groups = groups()
    let names = ["zh_CN", "en"].map { plist("\($0).lproj/AppleName.strings") as? [String: String] ?? [:] }
    // 拿不到系统的顺序，至少名字表里的都能找
    let sorted = groups.isEmpty ? [("", names[1].keys.sorted(), Set<String>())] : groups
    guard !names[1].isEmpty || !groups.isEmpty else { throw Problem("读不到系统的表情表", "Couldn’t read the system emoji list") }
    let every = sorted.flatMap(\.1)
    let more = ["zh_CN", "en"].map { words($0, every) }
    var seen = Set<String>()
    return sorted.map { group in
        ["name": group.0, "all": group.1.filter { seen.insert($0).inserted }.map { one in
            // 名字表里的写法可能不带"用图形显示"的记号
            let bare = one.replacingOccurrences(of: "\u{FE0F}", with: "")
            let name = names.map { $0[one] ?? $0[bare] ?? "" }
            return [one, name[0], name[1], more.compactMap { $0[one]?.joined(separator: " ") }.joined(separator: " "), group.2.contains(one)] as [Any]
        }] as [String: Any]
    }
}])
