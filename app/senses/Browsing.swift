// 最前面的浏览器正开着哪一页。系统会问用户让不让 Atlas 控制它。
import AppKit

/// 火狐没有给别的程序问网址的办法。
func pageScript(_ id: String) -> String? {
    let chromes = ["com.google.Chrome", "com.microsoft.edgemac", "com.brave.Browser", "com.vivaldi.Vivaldi", "company.thebrowser.Browser", "org.chromium.Chromium"]
    let safari = id.hasPrefix("com.apple.Safari")
    guard safari || chromes.contains(where: id.hasPrefix), id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || ".-_".contains($0)) }) else { return nil }
    return "tell application id \"\(id)\"\nset t to \(safari ? "current tab" : "active tab") of front window\nreturn (URL of t) & linefeed & (\(safari ? "name" : "title") of t)\nend tell"
}
/// 最前面的不是浏览器，或者没开着网页，是空的。
func browserTab(_ job: Job) throws -> Any? {
    guard let id = NSWorkspace.shared.frontmostApplication?.bundleIdentifier, let script = pageScript(id) else { return nil }
    let done = try run("/usr/bin/osascript", ["-e", script])
    if done.err.contains("-1743") { throw Trouble("denied:automation") }
    let lines = done.out.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .newlines) }
    guard done.code == 0, let url = lines.first, url.hasPrefix("http") else { return nil }
    return ["url": url, "title": lines.count > 1 && !lines[1].isEmpty ? lines[1] : url, "browser": id]
}
