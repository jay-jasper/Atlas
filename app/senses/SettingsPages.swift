// 系统设置有哪些页，直接读系统自己的清单，换了系统版本也跟得上。
import AppKit
import UniformTypeIdentifiers

enum SettingsPages {
    /// 系统自己没写名字的几页，和不是给人看的。
    private static let named = ["com.apple.Battery-Settings.extension": ("电池", "Battery"), "com.apple.HeadphoneSettings": ("耳机", "Headphones")]
    private static let hidden: Set = ["com.apple.FollowUpSettings.FollowUpSettingsExtension", "com.apple.SecurityImprovements-Settings.extension"]
    private static let folders = ["/System/Library/ExtensionKit/Extensions", "/System/Library/PrivateFrameworks/PreferencePanesSupport.framework/PlugIns"]

    private static func plist(_ url: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
    }
    /// 一页里面的小项：定位用的名字、标题、关键词。
    private static func items(_ resources: URL, _ language: String) -> [[String: Any]] {
        let place = [language, "zh-Hans", "en"].map { resources.appendingPathComponent("\($0).lproj") }.first { FileManager.default.fileExists(atPath: $0.path) }
        guard let place, let files = try? FileManager.default.contentsOfDirectory(at: place, includingPropertiesForKeys: nil) else { return [] }
        return files.filter { $0.pathExtension == "searchTerms" }.flatMap { file in
            (plist(file) ?? [:]).flatMap { anchor, value -> [[String: Any]] in
                let strings = (value as? [String: Any])?["localizableStrings"] as? [[String: String]] ?? []
                return strings.compactMap { one in one["title"].map { ["anchor": anchor, "title": $0, "words": one["index"] ?? ""] } }
            }
        }
    }
    static func all(_ job: Job) -> [[String: Any]] {
        let language = job.words("zh_CN", "en")
        return folders.flatMap { folder in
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
                return ["id": id, "name": named[id].map { job.words($0.0, $0.1) } ?? name(language) ?? english, "en": english, "icon": picture(icon, 48) ?? "", "items": items(resources, language)]
            }
        }
    }
    /// 开头是写死的，编号和小项里没有 `?`、`&`、`:`，所以只打得开系统设置。
    static func link(_ id: String, _ anchor: String) -> URL? {
        // 有的小项写成 `path=downtime`，或者夹着空格和斜线
        let plain = { (text: String, like: String) in text.range(of: "^[\(like)-]+$", options: .regularExpression) == text.startIndex..<text.endIndex }
        guard plain(id, "A-Za-z0-9._"), anchor.isEmpty || plain(anchor, "A-Za-z0-9._=/ ") else { return nil }
        return URL(string: "x-apple.systempreferences:\(id)" + (anchor.isEmpty ? "" : "?\(anchor)"))
    }
}
func settingsPages(_ job: Job) throws -> Any {
    let all = SettingsPages.all(job)
    guard !all.isEmpty else { throw Trouble("failed:pages") }
    return all
}
func openSettingsPage(_ job: Job) throws -> Any {
    guard let link = SettingsPages.link(try job.text("id"), job.data["anchor"] as? String ?? ""), NSWorkspace.shared.open(link) else { throw Trouble("failed:page") }
    return true
}
