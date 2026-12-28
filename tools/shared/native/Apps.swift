import AppKit

/// 装了的应用，正在运行的排前面。
func appList() -> [[String: Any]] {
    let running = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.compactMap(\.bundleURL)
    let folders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", NSHomeDirectory() + "/Applications"]
    var found = running
    for folder in folders { found += ((try? FileManager.default.contentsOfDirectory(atPath: folder)) ?? []).filter { $0.hasSuffix(".app") }.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.map { URL(fileURLWithPath: folder).appendingPathComponent($0) } }
    var seen = Set<String>()
    return found.compactMap { url in
        guard let id = Bundle(url: url)?.bundleIdentifier, seen.insert(id).inserted else { return nil }
        return ["id": id, "name": appTitle(url), "icon": picture(NSWorkspace.shared.icon(forFile: url.path), 32) ?? ""]
    }
}
func appTitle(_ url: URL) -> String { FileManager.default.displayName(atPath: url.path).replacingOccurrences(of: ".app", with: "") }
/// 打开，已经开着就叫到前面。
func openApp(_ id: String) {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { return tell(["problem": say("没有找到这个应用", "That app isn’t installed")]) }
    NSWorkspace.shared.openApplication(at: url, configuration: .init())
}
