// 系统设置有哪些页，直接读系统自己的清单，换了系统版本也跟得上。
import AppKit
import UniformTypeIdentifiers

/// 系统自己没写名字的几页，和不是给人看的。
let named = ["com.apple.Battery-Settings.extension": say("电池", "Battery"), "com.apple.HeadphoneSettings": say("耳机", "Headphones")]
let hidden: Set = ["com.apple.FollowUpSettings.FollowUpSettingsExtension", "com.apple.SecurityImprovements-Settings.extension"]
let folders = ["/System/Library/ExtensionKit/Extensions", "/System/Library/PrivateFrameworks/PreferencePanesSupport.framework/PlugIns"]
let language = chinese ? "zh_CN" : "en"
func plist(_ url: URL) -> [String: Any]? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    return try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
}
/// 一页里面的小项：定位用的名字、标题、关键词。
func items(_ resources: URL) -> [[String: Any]] {
    let place = [language, "zh-Hans", "en"].map { resources.appendingPathComponent("\($0).lproj") }.first { FileManager.default.fileExists(atPath: $0.path) }
    guard let place, let files = try? FileManager.default.contentsOfDirectory(at: place, includingPropertiesForKeys: nil) else { return [] }
    return files.filter { $0.pathExtension == "searchTerms" }.flatMap { file in
        (plist(file) ?? [:]).flatMap { anchor, value -> [[String: Any]] in
            let strings = (value as? [String: Any])?["localizableStrings"] as? [[String: String]] ?? []
            return strings.compactMap { one in one["title"].map { ["anchor": anchor, "title": $0, "words": one["index"] ?? ""] } }
        }
    }
}
func pages() -> [[String: Any]] {
    folders.flatMap { folder in
        ((try? FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: folder), includingPropertiesForKeys: nil)) ?? []).compactMap { app -> [String: Any]? in
            let resources = app.appendingPathComponent("Contents/Resources")
            guard app.pathExtension == "appex", let info = plist(app.appendingPathComponent("Contents/Info.plist")), let id = info["CFBundleIdentifier"] as? String, !hidden.contains(id),
                  let more = info["EXAppExtensionAttributes"] as? [String: Any], more["EXExtensionPointIdentifier"] as? String == "com.apple.Settings.extension.ui" else { return nil }
            let names = plist(resources.appendingPathComponent("InfoPlist.loctable"))
            func name(_ code: String) -> String? {
                let table = names?[code] as? [String: String] ?? plist(resources.appendingPathComponent("\(code).lproj/InfoPlist.strings")) as? [String: String]
                return table?["CFBundleDisplayName"] ?? table?["CFBundleName"]
            }
            let english = name("en") ?? info["CFBundleDisplayName"] as? String ?? info["CFBundleName"] as? String ?? id
            let drawn = ((info["CFBundleIcons"] as? [String: Any])?["ISGraphicIconConfiguration"] as? [String: Any])?["ISTypeIdentifier"] as? String
            let icon = drawn.flatMap { UTType($0) }.map { NSWorkspace.shared.icon(for: $0) } ?? NSWorkspace.shared.icon(forFile: app.path)
            return ["id": id, "name": named[id] ?? name(language) ?? english, "en": english, "icon": picture(icon, 48) ?? "", "items": items(resources)]
        }
    }
}
once(["pages": { _ in
    let all = pages()
    guard !all.isEmpty else { throw Problem("读不到系统设置的清单", "Couldn’t read the list of settings pages") }
    return all
}, "open": { args in
    let link = "x-apple.systempreferences:\(args[0])" + (args.count > 1 && !args[1].isEmpty ? "?\(args[1])" : "")
    guard let url = URL(string: link), NSWorkspace.shared.open(url) else { throw Problem("打不开这一页", "Couldn’t open that page") }
    return true
}])
